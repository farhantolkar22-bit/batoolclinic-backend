const express = require('express');
const rateLimit = require('express-rate-limit');
const CLINIC = require('../config/clinic');
const {
  checkDate,
  availabilityFor,
  nowIST,
  addDays,
  buildSlots,
  getSessionsForDate,
  weekdayOf
} = require('../lib/schedule');
const {
  BookingError,
  cleanText,
  canAccessAppointment,
  createAppointment,
  findByReference,
  cancelByReference,
  takenSlots,
  publicView
} = require('../lib/booking');
const { patientAuthMiddleware, patientOrAdminAuthMiddleware } = require('../lib/patientAuth');
const { getStatus } = require('../lib/db');

const router = express.Router();

// Rate limiter for appointment creation (security against automated spam)
const bookingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many booking attempts from this network. Please wait a few moments or call the clinic.' }
});

router.get('/health', (req, res) => {
  const dbStatus = getStatus();
  res.json({
    ok: true,
    service: `${CLINIC.name} API`,
    db: dbStatus,
    time: new Date().toISOString()
  });
});

router.get('/config', (req, res) => {
  const now = nowIST();
  res.json({
    ok: true,
    clinic: {
      name: CLINIC.name,
      tagline: CLINIC.tagline,
      doctor: CLINIC.doctor,
      contact: CLINIC.contact,
      address: CLINIC.address,
      mapCoordinates: CLINIC.mapCoordinates,
      specialties: CLINIC.specialties
    },
    booking: {
      slotMinutes: CLINIC.slotMinutes,
      sessions: CLINIC.sessions,
      lunchBreak: CLINIC.lunchBreak,
      closedWeekdays: CLINIC.closedWeekdays,
      maxAdvanceDays: CLINIC.maxAdvanceDays,
      leadTimeMinutes: CLINIC.leadTimeMinutes,
      holidays: CLINIC.holidays,
      today: now.dateISO,
      minDate: now.dateISO,
      maxDate: addDays(now.dateISO, CLINIC.maxAdvanceDays),
      totalDailySlots: buildSlots().length
    }
  });
});

router.get('/slots', async (req, res, next) => {
  try {
    const date = String(req.query.date || nowIST().dateISO);

    const dateCheck = checkDate(date);
    if (!dateCheck.ok) {
      return res.status(400).json({ ok: false, error: dateCheck.message });
    }

    const taken = await takenSlots(date);
    const slots = availabilityFor(date, taken);
    const sessionsForDate = getSessionsForDate(date);
    const isSunday = weekdayOf(date) === 0;

    res.json({
      ok: true,
      date,
      isSunday,
      slotMinutes: CLINIC.slotMinutes,
      sessions: sessionsForDate,
      lunchBreak: isSunday ? null : CLINIC.lunchBreak,
      slots,
      availableCount: slots.filter((s) => s.available).length,
      totalCount: slots.length
    });
  } catch (err) {
    next(err);
  }
});

router.post('/appointments', patientAuthMiddleware, bookingLimiter, async (req, res, next) => {
  try {
    const body = req.body || {};
    const fallbackEmail = cleanText(body.email, 120).toLowerCase() || req.patient.email;
    const result = await createAppointment({
      ...body,
      email: fallbackEmail,
      patientUserId: req.patient.id
    });
    res.status(201).json({
      ok: true,
      message: 'Appointment successfully confirmed at Batool Clinic.',
      appointment: result,
      whatsAppLinks: result.whatsAppLinks,
      emailStatus: result.emailStatus
    });
  } catch (err) {
    if (err instanceof BookingError) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

router.get('/appointments/:reference', patientOrAdminAuthMiddleware, async (req, res, next) => {
  try {
    const appt = await findByReference(req.params.reference);
    if (!appt) {
      return res.status(404).json({ ok: false, error: 'No appointment found with reference: ' + req.params.reference });
    }

    if (req.patient && !canAccessAppointment(appt, req.patient)) {
      return res.status(403).json({ ok: false, error: 'You do not have permission to view this appointment.' });
    }

    const inputPhone = String(req.query.phone || '').replace(/\D/g, '').slice(-10);
    const savedPhone = String(appt.phone || '').replace(/\D/g, '').slice(-10);

    if (inputPhone && inputPhone !== savedPhone) {
      return res.status(403).json({ ok: false, error: 'Mobile number does not match this appointment reference.' });
    }
    if (!inputPhone && !req.patient && !req.admin) {
      return res.status(403).json({ ok: false, error: 'Mobile number does not match this appointment reference.' });
    }

    res.json({ ok: true, appointment: publicView(appt) });
  } catch (err) {
    next(err);
  }
});

router.post('/appointments/:reference/cancel', patientOrAdminAuthMiddleware, async (req, res, next) => {
  try {
    const appt = await cancelByReference(req.params.reference, (req.body || {}).phone, {
      patient: req.patient || null,
      isAdmin: Boolean(req.admin)
    });
    res.json({
      ok: true,
      message: 'Appointment cancelled. The time slot has been reopened for other patients.',
      appointment: publicView(appt)
    });
  } catch (err) {
    if (err instanceof BookingError) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

module.exports = router;

