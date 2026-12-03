const express = require('express');
const rateLimit = require('express-rate-limit');
const Appointment = require('../models/Appointment');
const { isMemoryFallback, memoryStore } = require('../lib/db');
const { BookingError, publicView } = require('../lib/booking');
const { createWhatsAppLinks } = require('../services/notification');
const {
  registerPatient,
  loginPatientWithPassword,
  requestPatientOtp,
  verifyPatientOtp,
  patientAuthMiddleware
} = require('../lib/patientAuth');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many authentication attempts. Please try again in a few minutes.' }
});

const otpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many OTP requests. Please wait a few minutes before retrying.' }
});

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const result = await registerPatient(req.body || {});
    res.status(201).json({
      ok: true,
      message: 'Patient account created successfully.',
      ...result
    });
  } catch (err) {
    if (err instanceof BookingError) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const result = await loginPatientWithPassword(req.body || {});
    res.json({
      ok: true,
      message: 'Signed in successfully.',
      ...result
    });
  } catch (err) {
    if (err instanceof BookingError) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

router.post('/otp/request', otpRequestLimiter, async (req, res, next) => {
  try {
    const result = await requestPatientOtp(req.body || {});
    res.json({
      ok: true,
      message: `A 6-digit verification code has been sent to ${result.email}.`,
      ...result
    });
  } catch (err) {
    if (err instanceof BookingError) {
      return res.status(err.status).json({
        ok: false,
        error: err.message,
        ...(err.needsRegistration ? { needsRegistration: true } : {})
      });
    }
    next(err);
  }
});

router.post('/otp/verify', authLimiter, async (req, res, next) => {
  try {
    const result = await verifyPatientOtp(req.body || {});
    res.json({
      ok: true,
      message: 'Email verified and signed in successfully.',
      ...result
    });
  } catch (err) {
    if (err instanceof BookingError) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

router.get('/me', patientAuthMiddleware, (req, res) => {
  res.json({ ok: true, patient: req.patient });
});

router.get('/appointments', patientAuthMiddleware, async (req, res, next) => {
  try {
    const { id: patientId, email, phone } = req.patient;
    let rows = [];

    if (isMemoryFallback()) {
      for (const appt of memoryStore.appointments.values()) {
        const matchesUser =
          (appt.patientUserId && String(appt.patientUserId) === patientId) ||
          (email && appt.email && appt.email.toLowerCase() === email) ||
          (phone && appt.phone && appt.phone === phone);
        if (matchesUser) rows.push(appt);
      }
      rows.sort((a, b) => {
        const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
        if (dCmp !== 0) return dCmp;
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      });
    } else {
      const orClauses = [{ email }, { phone }];
      if (/^[a-f\d]{24}$/i.test(patientId)) {
        orClauses.unshift({ patientUserId: patientId });
      }
      rows = await Appointment.find({ $or: orClauses })
        .sort({ date: -1, createdAt: -1 })
        .lean();
    }

    res.json({
      ok: true,
      appointments: rows.map((appt) => ({
        ...publicView(appt),
        whatsAppLinks: createWhatsAppLinks(appt)
      }))
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
