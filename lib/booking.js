const Appointment = require('../models/Appointment');
const Counter = require('../models/Counter');
const CLINIC = require('../config/clinic');
const { checkDate, findSlot, getSessionsForDate, weekdayOf, toMinutes, nowIST } = require('./schedule');
const { isMemoryFallback, memoryStore } = require('./db');
const { createWhatsAppLinks } = require('../services/notification');
const { sendAppointmentEmails } = require('../services/email');

class BookingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const ACTIVE_STATUSES = ['booked', 'completed', 'no-show'];

function cleanText(value, max = 300) {
  if (typeof value !== 'string') return '';
  // Strip HTML tags and markup to prevent Stored XSS
  const sanitized = value.replace(/<[^>]*>?/gm, '').replace(/[<>]/g, '');
  return sanitized.replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizePhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

function isValidPhone(phone) {
  return /^[6-9]\d{9}$/.test(phone);
}

function makeReference() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `BC${out}`;
}

async function nextToken(dateISO) {
  if (isMemoryFallback()) {
    const key = `token:${dateISO}`;
    const current = memoryStore.counters.get(key) || 0;
    const next = current + 1;
    memoryStore.counters.set(key, next);
    return next;
  }

  const counter = await Counter.findOneAndUpdate(
    { _id: `token:${dateISO}` },
    { $inc: { seq: 1 } },
    { upsert: true, new: true }
  );
  return counter.seq;
}

async function takenSlots(dateISO) {
  if (isMemoryFallback()) {
    const taken = new Set();
    for (const appt of memoryStore.appointments.values()) {
      if (appt.date === dateISO && ACTIVE_STATUSES.includes(appt.status)) {
        taken.add(appt.startTime);
      }
    }
    return taken;
  }

  const rows = await Appointment.find({ date: dateISO, status: { $in: ACTIVE_STATUSES } })
    .select('startTime -_id')
    .lean();
  return new Set(rows.map((r) => r.startTime));
}

async function createAppointment(input = {}) {
  // Honeypot bot protection
  if (input.website_hp) {
    throw new BookingError(400, 'Spam detection triggered.');
  }

  const name = cleanText(input.name, 80);
  const phone = normalizePhone(input.phone);
  const email = cleanText(input.email, 120).toLowerCase();
  const reason = cleanText(input.reason, 300);
  const date = cleanText(input.date, 10);
  
  // Preferred session: 'morning' or 'evening'
  if (input.session && !['morning', 'evening'].includes(input.session)) {
    throw new BookingError(400, 'Please select a valid OPD session (Morning OPD or Evening OPD).');
  }
  const session = input.session === 'evening' ? 'evening' : 'morning';

  if (name.length < 2) {
    throw new BookingError(400, "Please enter the patient's full name (at least 2 letters).");
  }
  if (!isValidPhone(phone)) {
    throw new BookingError(400, 'Please enter a valid 10-digit Indian mobile number (starting with 6-9).');
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new BookingError(400, 'Please provide a valid email address.');
  }

  let age = null;
  if (input.age !== undefined && input.age !== null && input.age !== '') {
    age = Number(input.age);
    if (!Number.isFinite(age) || age < 0 || age > 120) {
      throw new BookingError(400, 'Please enter an age between 0 and 120.');
    }
  }

  const gender = ['male', 'female', 'other'].includes(input.gender) ? input.gender : '';

  const dateCheck = checkDate(date);
  if (!dateCheck.ok) throw new BookingError(400, dateCheck.message);

  const openSessions = getSessionsForDate(date);
  const sessionMeta = openSessions.find((s) => s.id === session);
  if (!sessionMeta) {
    throw new BookingError(
      400,
      weekdayOf(date) === 0
        ? 'Morning OPD is closed on Sundays. Please select Evening OPD (4:30 PM – 9:00 PM).'
        : 'Selected OPD session is not available on this date.'
    );
  }

  let startTime = sessionMeta.start;
  let endTime = sessionMeta.end;
  if (input.startTime) {
    const requestedStart = cleanText(input.startTime, 5);
    const matchedSlot = findSlot(requestedStart, date);
    if (!matchedSlot) {
      throw new BookingError(
        400,
        `Time ${requestedStart} is outside clinic operating hours.`
      );
    }
    if (matchedSlot.session !== session) {
      throw new BookingError(
        400,
        `Time slot ${requestedStart} does not match ${sessionMeta.label}.`
      );
    }
    startTime = matchedSlot.start;
    endTime = matchedSlot.end;
  }

  // Prevent online bookings outside active clinic operating hours on today's date
  if (input.source !== 'walk-in') {
    const now = nowIST();
    if (date === now.dateISO) {
      if (input.startTime && toMinutes(startTime) < now.minutes) {
        throw new BookingError(
          400,
          'Selected consultation time has already passed for today. Please choose a later slot or future date.'
        );
      }
      if (now.minutes >= toMinutes(sessionMeta.end)) {
        throw new BookingError(
          400,
          session === 'evening'
            ? 'Clinic evening hours have closed for today (closes at 9:00 PM). Please book for tomorrow or a future date.'
            : 'Morning OPD (9:30 AM – 2:00 PM) has ended for today. Please choose Evening OPD (4:30 PM – 9:00 PM) or a future date.'
        );
      }
    }
  }

  const tokenNumber = await nextToken(date);
  const reference = makeReference();

  const patientUserId =
    input.patientUserId && (isMemoryFallback() || /^[a-f\d]{24}$/i.test(String(input.patientUserId)))
      ? input.patientUserId
      : null;

  const appointmentData = {
    _id: isMemoryFallback() ? `mem_${Date.now()}_${Math.random().toString(36).substr(2, 5)}` : undefined,
    reference,
    ...(patientUserId ? { patientUserId } : {}),
    name,
    phone,
    email,
    age,
    gender,
    reason,
    date,
    startTime,
    endTime,
    session,
    tokenNumber,
    source: input.source === 'walk-in' ? 'walk-in' : 'online',
    status: 'booked',
    createdAt: new Date().toISOString()
  };

  let savedDoc = null;

  if (isMemoryFallback()) {
    memoryStore.appointments.set(reference, appointmentData);
    savedDoc = appointmentData;
  } else {
    const doc = new Appointment(appointmentData);
    await doc.save();
    savedDoc = doc.toObject();
  }

  const waLinks = createWhatsAppLinks(savedDoc);
  let emailStatus = {
    patientEmail: { ok: false, skipped: true },
    adminEmail: { ok: false, skipped: true }
  };
  try {
    emailStatus = await sendAppointmentEmails(savedDoc);
  } catch (emailErr) {
    console.warn('⚠️ Appointment email dispatch skipped:', emailErr?.message || emailErr);
  }

  return {
    ...publicView(savedDoc),
    whatsAppLinks: waLinks,
    emailStatus
  };
}

async function findByReference(reference) {
  const ref = cleanText(reference, 12).toUpperCase();
  if (!ref) return null;

  if (isMemoryFallback()) {
    return memoryStore.appointments.get(ref) || null;
  }

  return Appointment.findOne({ reference: ref }).lean();
}

function canAccessAppointment(appt, patient) {
  if (!appt || !patient) return false;
  if (appt.patientUserId && String(appt.patientUserId) === String(patient.id)) return true;
  if (appt.email && patient.email && appt.email.toLowerCase() === patient.email.toLowerCase()) return true;
  if (appt.phone && patient.phone && normalizePhone(appt.phone) === normalizePhone(patient.phone)) return true;
  return false;
}

async function cancelByReference(reference, phone, options = {}) {
  const appt = await findByReference(reference);
  if (!appt) throw new BookingError(404, 'No appointment found with reference code ' + reference);

  if (options.patient && !canAccessAppointment(appt, options.patient)) {
    throw new BookingError(403, 'You do not have permission to cancel this appointment.');
  }

  const hasExplicitPhone = phone !== undefined && phone !== null && String(phone).trim() !== '';
  if (hasExplicitPhone) {
    if (normalizePhone(phone) !== normalizePhone(appt.phone)) {
      throw new BookingError(403, 'Mobile number does not match the registered phone for this booking.');
    }
  } else if (!options.patient && !options.isAdmin) {
    throw new BookingError(403, 'Mobile number does not match the registered phone for this booking.');
  }

  if (appt.status === 'cancelled') {
    throw new BookingError(409, 'This appointment is already cancelled.');
  }
  if (appt.status === 'completed') {
    throw new BookingError(409, 'Completed appointments cannot be cancelled.');
  }

  if (isMemoryFallback()) {
    appt.status = 'cancelled';
    memoryStore.appointments.set(appt.reference, appt);
    return appt;
  }

  await Appointment.updateOne({ _id: appt._id }, { $set: { status: 'cancelled' } });
  return { ...appt, status: 'cancelled' };
}

function publicView(appt) {
  return {
    id: String(appt._id || appt.reference),
    reference: appt.reference,
    name: appt.name,
    phone: appt.phone,
    email: appt.email,
    age: appt.age,
    gender: appt.gender,
    date: appt.date,
    startTime: appt.startTime,
    endTime: appt.endTime,
    session: appt.session,
    tokenNumber: appt.tokenNumber,
    source: appt.source || 'online',
    status: appt.status,
    reason: appt.reason || '',
    createdAt: appt.createdAt
  };
}

module.exports = {
  BookingError,
  ACTIVE_STATUSES,
  cleanText,
  normalizePhone,
  isValidPhone,
  canAccessAppointment,
  createAppointment,
  findByReference,
  cancelByReference,
  takenSlots,
  publicView
};

