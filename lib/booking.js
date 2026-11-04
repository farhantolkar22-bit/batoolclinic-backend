const Appointment = require('../models/Appointment');
const Counter = require('../models/Counter');
const CLINIC = require('../config/clinic');
const { checkDate, findSlot, toMinutes, nowIST } = require('./schedule');
const { isMemoryFallback, memoryStore } = require('./db');
const { sendBookingEmail, createWhatsAppLinks } = require('../services/notification');

class BookingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const ACTIVE_STATUSES = ['booked', 'completed', 'no-show'];

function cleanText(value, max = 300) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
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
  const name = cleanText(input.name, 80);
  const phone = normalizePhone(input.phone);
  const email = cleanText(input.email, 120).toLowerCase();
  const reason = cleanText(input.reason, 300);
  const date = cleanText(input.date, 10);
  const startTime = cleanText(input.startTime, 5);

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

  const slot = findSlot(startTime);
  if (!slot) {
    throw new BookingError(400, 'Selected time is outside the regular OPD consultation slots.');
  }

  const now = nowIST();
  if (date === now.dateISO && toMinutes(slot.start) < now.minutes + CLINIC.leadTimeMinutes) {
    throw new BookingError(
      400,
      `That time slot has passed. Same-day appointments close ${CLINIC.leadTimeMinutes} minutes before the slot starts.`
    );
  }

  // Double booking check
  if (isMemoryFallback()) {
    for (const appt of memoryStore.appointments.values()) {
      if (appt.date === date && appt.startTime === slot.start && ACTIVE_STATUSES.includes(appt.status)) {
        throw new BookingError(409, 'That slot was just booked by another patient. Please choose another slot.');
      }
    }
  } else {
    const already = await Appointment.findOne({
      date,
      startTime: slot.start,
      status: { $in: ACTIVE_STATUSES }
    }).lean();
    if (already) {
      throw new BookingError(409, 'That slot was just booked by another patient. Please choose another slot.');
    }
  }

  const tokenNumber = await nextToken(date);
  const reference = makeReference();

  const appointmentData = {
    _id: isMemoryFallback() ? `mem_${Date.now()}_${Math.random().toString(36).substr(2, 5)}` : undefined,
    reference,
    name,
    phone,
    email,
    age,
    gender,
    reason,
    date,
    startTime: slot.start,
    endTime: slot.end,
    session: slot.session,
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
    try {
      const doc = new Appointment(appointmentData);
      await doc.save();
      savedDoc = doc.toObject();
    } catch (err) {
      if (err && err.code === 11000) {
        throw new BookingError(409, 'That slot was just reserved. Please choose an adjacent open slot.');
      }
      throw err;
    }
  }

  // Trigger Notifications (Email + WhatsApp Link Generation)
  const waLinks = await sendBookingEmail(savedDoc);

  return {
    ...publicView(savedDoc),
    whatsAppLinks: waLinks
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

async function cancelByReference(reference, phone) {
  const appt = await findByReference(reference);
  if (!appt) throw new BookingError(404, 'No appointment found with reference code ' + reference);

  if (normalizePhone(phone) !== normalizePhone(appt.phone)) {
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
    memoryStore.appointments.set(reference, appt);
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
    status: appt.status,
    reason: appt.reason || '',
    createdAt: appt.createdAt
  };
}

module.exports = {
  BookingError,
  ACTIVE_STATUSES,
  normalizePhone,
  isValidPhone,
  createAppointment,
  findByReference,
  cancelByReference,
  takenSlots,
  publicView
};

