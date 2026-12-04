const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const env = require('../config/env');
const CLINIC = require('../config/clinic');
const Appointment = require('../models/Appointment');
const { ACTIVE_STATUSES, createAppointment, BookingError } = require('../lib/booking');
const { checkDate, nowIST, buildSlots, format12 } = require('../lib/schedule');
const { isMemoryFallback, memoryStore } = require('../lib/db');
const { createWhatsAppLinks } = require('../services/notification');

const router = express.Router();

const JWT_SECRET = env.jwtSecret;
const ADMIN_EMAIL = env.adminEmail;
const ADMIN_PASSWORD = env.adminPassword;

const ALLOWED_LIMITS = new Set([10, 20, 50, 100]);

function parsePagination(query = {}) {
  const parsedPage = Number.parseInt(query.page, 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const parsedLimit = Number.parseInt(query.limit, 10);
  const limit = ALLOWED_LIMITS.has(parsedLimit) ? parsedLimit : 10;

  return { page, limit, skip: (page - 1) * limit };
}

function buildPaginationMeta(totalRecords, page, limit) {
  const totalPages = Math.max(Math.ceil(totalRecords / limit), 1);
  return {
    page,
    limit,
    totalRecords,
    totalPages,
    hasPrevPage: page > 1,
    hasNextPage: page < totalPages
  };
}

/**
 * Authentication Middleware
 */
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ ok: false, error: 'Authorization token missing. Please sign in.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded?.role !== 'doctor_admin') {
      return res.status(403).json({ ok: false, error: 'Doctor admin authorization required.' });
    }
    req.admin = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ ok: false, error: 'Session expired or invalid key. Please sign in again.' });
  }
}

/**
 * Admin Login (no rate limiter)
 */
router.post('/login', (req, res) => {
  const { email, password } = req.body || {};

  const inputEmail = String(email || '').trim().toLowerCase();
  const inputPassword = String(password || '').trim();

  if (inputEmail !== ADMIN_EMAIL || inputPassword !== ADMIN_PASSWORD) {
    return res.status(401).json({ ok: false, error: 'Invalid email address or password.' });
  }

  const token = jwt.sign(
    { email: ADMIN_EMAIL, role: 'doctor_admin', clinic: CLINIC.name },
    JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.json({
    ok: true,
    message: 'Welcome back, Dr. Rahatwilkar.',
    token,
    doctor: {
      name: CLINIC.doctor.name,
      email: ADMIN_EMAIL,
      phone: CLINIC.contact.phoneDisplay,
      regNo: CLINIC.doctor.regNo
    }
  });
});

/**
 * Verify active session
 */
router.get('/me', authMiddleware, (req, res) => {
  res.json({
    ok: true,
    admin: req.admin,
    doctor: {
      name: CLINIC.doctor.name,
      email: ADMIN_EMAIL,
      phone: CLINIC.contact.phoneDisplay,
      regNo: CLINIC.doctor.regNo
    }
  });
});

/**
 * Appointments list with All / Upcoming / Single-Date modes, pagination & live counters
 */
router.get('/appointments', authMiddleware, async (req, res, next) => {
  try {
    const rawDate = String(req.query.date || nowIST().dateISO).trim().toLowerCase();
    const todayISO = nowIST().dateISO;
    const isAllMode = rawDate === 'all';
    const isUpcomingMode = rawDate === 'upcoming';

    if (!isAllMode && !isUpcomingMode) {
      const dateCheck = checkDate(rawDate);
      if (!dateCheck.ok && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        return res.status(400).json({ ok: false, error: 'Invalid date parameter.' });
      }
    }

    const statusParam = String(req.query.status || 'all').trim();
    const validFilterStatus = ['booked', 'completed', 'cancelled', 'no-show'].includes(statusParam)
      ? statusParam
      : 'all';

    const { page, limit, skip } = parsePagination(req.query);
    const counts = { total: 0, booked: 0, completed: 0, cancelled: 0, noShow: 0 };
    let paginatedRows = [];
    let filteredTotal = 0;

    if (isMemoryFallback()) {
      const scopeRows = [];
      for (const appt of memoryStore.appointments.values()) {
        if (isAllMode || (isUpcomingMode && appt.date >= todayISO) || (!isAllMode && !isUpcomingMode && appt.date === rawDate)) {
          scopeRows.push({ ...appt });
        }
      }
      scopeRows.sort((a, b) => {
        if (isAllMode) {
          const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
          if (dCmp !== 0) return dCmp;
          return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        }
        const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
        if (dCmp !== 0) return dCmp;
        return (
          (a.tokenNumber || 0) - (b.tokenNumber || 0) ||
          String(a.startTime || '').localeCompare(String(b.startTime || ''))
        );
      });

      counts.total = scopeRows.length;
      for (const r of scopeRows) {
        if (r.status === 'booked') counts.booked += 1;
        if (r.status === 'completed') counts.completed += 1;
        if (r.status === 'cancelled') counts.cancelled += 1;
        if (r.status === 'no-show') counts.noShow += 1;
      }

      const matching =
        validFilterStatus === 'all'
          ? scopeRows
          : scopeRows.filter((r) => r.status === validFilterStatus);
      filteredTotal = matching.length;
      paginatedRows = matching.slice(skip, skip + limit);
    } else {
      const baseMatch = isAllMode
        ? {}
        : isUpcomingMode
        ? { date: { $gte: todayISO } }
        : { date: rawDate };

      const statusCounts = await Appointment.aggregate([
        { $match: baseMatch },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]);
      for (const item of statusCounts) {
        counts.total += item.count;
        if (item._id === 'booked') counts.booked = item.count;
        if (item._id === 'completed') counts.completed = item.count;
        if (item._id === 'cancelled') counts.cancelled = item.count;
        if (item._id === 'no-show') counts.noShow = item.count;
      }

      const dbFilter = validFilterStatus === 'all' ? baseMatch : { ...baseMatch, status: validFilterStatus };
      const dbSort = isAllMode
        ? { date: -1, createdAt: -1, tokenNumber: 1 }
        : isUpcomingMode
        ? { date: 1, tokenNumber: 1, startTime: 1, createdAt: 1 }
        : { tokenNumber: 1, startTime: 1, createdAt: 1 };

      [filteredTotal, paginatedRows] = await Promise.all([
        Appointment.countDocuments(dbFilter),
        Appointment.find(dbFilter)
          .sort(dbSort)
          .skip(skip)
          .limit(limit)
          .lean()
      ]);
    }

    const totalSlots = buildSlots().length;
    const occupied = counts.booked + counts.completed + counts.noShow;
    const freeSlots = Math.max(totalSlots - occupied, 0);
    const pagination = buildPaginationMeta(filteredTotal, page, limit);

    res.json({
      ok: true,
      date: rawDate,
      counts,
      freeSlots,
      totalDailySlots: totalSlots,
      pagination,
      appointments: paginatedRows.map((r) => {
        const id = String(r._id || r.reference);
        const wa = createWhatsAppLinks(r);
        return {
          id,
          reference: r.reference,
          name: r.name,
          phone: r.phone,
          email: r.email || '',
          age: r.age,
          gender: r.gender,
          reason: r.reason || '',
          date: r.date,
          startTime: r.startTime,
          endTime: r.endTime,
          timeLabel: format12(r.startTime),
          session: r.session,
          tokenNumber: r.tokenNumber,
          status: r.status,
          source: r.source || 'online',
          notes: r.notes || '',
          patientWhatsAppUrl: wa.patientWhatsAppUrl,
          createdAt: r.createdAt
        };
      })
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Update appointment status (Done, No-show, Cancelled, Restored)
 */
router.patch('/appointments/:id', authMiddleware, async (req, res, next) => {
  try {
    const { status, notes } = req.body || {};
    if (!['booked', 'completed', 'cancelled', 'no-show'].includes(status)) {
      return res.status(400).json({ ok: false, error: 'Invalid appointment status requested.' });
    }

    const id = req.params.id;

    if (isMemoryFallback()) {
      let found = null;
      for (const [key, appt] of memoryStore.appointments.entries()) {
        if (String(appt._id) === id || appt.reference === id) {
          appt.status = status;
          if (typeof notes === 'string') appt.notes = notes.slice(0, 500);
          memoryStore.appointments.set(key, appt);
          found = appt;
          break;
        }
      }
      if (!found) {
        return res.status(404).json({ ok: false, error: 'Appointment not found.' });
      }
      return res.json({ ok: true, appointment: { id, status: found.status } });
    }

    const update = { status };
    if (typeof notes === 'string') update.notes = notes.slice(0, 500);

    const updated = mongoose.isValidObjectId(id)
      ? await Appointment.findByIdAndUpdate(id, { $set: update }, { new: true }).lean()
      : await Appointment.findOneAndUpdate({ reference: id }, { $set: update }, { new: true }).lean();
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Appointment not found in database.' });
    }

    res.json({ ok: true, appointment: { id: String(updated._id), status: updated.status } });
  } catch (err) {
    next(err);
  }
});

/**
 * Delete appointment permanently
 */
router.delete('/appointments/:id', authMiddleware, async (req, res, next) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ ok: false, error: 'Appointment ID is required.' });
    }

    if (isMemoryFallback()) {
      let deletedKey = null;
      let deletedAppt = null;
      for (const [key, appt] of memoryStore.appointments.entries()) {
        if (String(appt._id) === id || appt.reference === id) {
          deletedKey = key;
          deletedAppt = appt;
          break;
        }
      }
      if (!deletedKey) {
        return res.status(404).json({ ok: false, error: 'Appointment not found.' });
      }
      memoryStore.appointments.delete(deletedKey);
      return res.json({
        ok: true,
        message: 'Appointment deleted permanently.',
        deletedId: String(deletedAppt._id || deletedAppt.reference),
        reference: deletedAppt.reference
      });
    }

    const deleted = mongoose.isValidObjectId(id)
      ? await Appointment.findByIdAndDelete(id).lean()
      : await Appointment.findOneAndDelete({ reference: id.toUpperCase() }).lean();

    if (!deleted) {
      return res.status(404).json({ ok: false, error: 'Appointment not found in database.' });
    }

    res.json({
      ok: true,
      message: 'Appointment deleted permanently.',
      deletedId: String(deleted._id),
      reference: deleted.reference
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Add Walk-In Patient Appointment from Desk
 */
router.post('/appointments', authMiddleware, async (req, res, next) => {
  try {
    const appt = await createAppointment({ ...(req.body || {}), source: 'walk-in' });
    res.status(201).json({ ok: true, message: 'Walk-in appointment booked.', appointment: appt });
  } catch (err) {
    if (err instanceof BookingError) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

/**
 * Search active patient records by name or mobile number
 */
router.get('/search', authMiddleware, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 3) {
      return res.status(400).json({ ok: false, error: 'Type at least 3 characters to search.' });
    }

    let results = [];

    if (isMemoryFallback()) {
      const qLower = q.toLowerCase();
      const digits = q.replace(/\D/g, '');
      for (const appt of memoryStore.appointments.values()) {
        if (!ACTIVE_STATUSES.includes(appt.status)) continue;
        const matchesName = appt.name.toLowerCase().includes(qLower);
        const matchesPhone = digits.length >= 4 && appt.phone.includes(digits.slice(-10));
        const matchesRef = appt.reference.toLowerCase().includes(qLower);
        const matchesEmail = String(appt.email || '').toLowerCase().includes(qLower);
        if (matchesName || matchesPhone || matchesRef || matchesEmail) {
          results.push(appt);
        }
      }
      results.sort((a, b) => b.date.localeCompare(a.date));
      results = results.slice(0, 25);
    } else {
      const digits = q.replace(/\D/g, '');
      const escaped = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const orClauses = [{ name: escaped }, { reference: escaped }, { email: escaped }];
      if (digits.length >= 4) {
        orClauses.push({ phone: new RegExp(digits.slice(-10)) });
      }

      results = await Appointment.find({ $or: orClauses, status: { $in: ACTIVE_STATUSES } })
        .sort({ date: -1, startTime: -1 })
        .limit(25)
        .lean();
    }

    res.json({
      ok: true,
      results: results.map((r) => ({
        id: String(r._id || r.reference),
        reference: r.reference,
        name: r.name,
        phone: r.phone,
        date: r.date,
        startTime: r.startTime,
        timeLabel: format12(r.startTime),
        status: r.status,
        tokenNumber: r.tokenNumber,
        reason: r.reason || ''
      }))
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Patient / User Directory with complete booking details & history
 */
router.get('/patients', authMiddleware, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    let rows = [];

    if (isMemoryFallback()) {
      rows = Array.from(memoryStore.appointments.values());
    } else {
      rows = await Appointment.find({}).sort({ date: -1, createdAt: -1 }).lean();
    }

    rows.sort((a, b) => {
      const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
      if (dateCmp !== 0) return dateCmp;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

    const patientMap = new Map();

    for (const r of rows) {
      const key = String(r.phone || r.reference);
      const wa = createWhatsAppLinks(r);

      if (!patientMap.has(key)) {
        patientMap.set(key, {
          phone: r.phone,
          name: r.name,
          email: r.email || '',
          age: r.age ?? null,
          gender: r.gender || '',
          totalBookings: 0,
          activeBookings: 0,
          completedVisits: 0,
          cancelledBookings: 0,
          firstVisitDate: r.date,
          lastVisitDate: r.date,
          lastReason: r.reason || '',
          patientWhatsAppUrl: wa.patientWhatsAppUrl,
          bookings: []
        });
      }

      const entry = patientMap.get(key);
      if (!entry.email && r.email) entry.email = r.email;
      if (entry.age === null && r.age !== null && r.age !== undefined) entry.age = r.age;
      if (!entry.gender && r.gender) entry.gender = r.gender;
      if (!entry.lastReason && r.reason) entry.lastReason = r.reason;
      if (r.date && r.date < entry.firstVisitDate) entry.firstVisitDate = r.date;
      if (r.date && r.date > entry.lastVisitDate) entry.lastVisitDate = r.date;

      entry.totalBookings += 1;
      if (r.status === 'booked') entry.activeBookings += 1;
      if (r.status === 'completed') entry.completedVisits += 1;
      if (r.status === 'cancelled') entry.cancelledBookings += 1;

      entry.bookings.push({
        id: String(r._id || r.reference),
        reference: r.reference,
        date: r.date,
        session: r.session,
        tokenNumber: r.tokenNumber,
        reason: r.reason || '',
        status: r.status,
        source: r.source || 'online',
        notes: r.notes || '',
        createdAt: r.createdAt
      });
    }

    let patients = Array.from(patientMap.values());
    if (q) {
      patients = patients.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          String(p.phone).includes(q) ||
          p.email.toLowerCase().includes(q) ||
          p.bookings.some((b) => b.reference.toLowerCase().includes(q))
      );
    }

    const { page, limit, skip } = parsePagination(req.query);
    const totalFiltered = patients.length;
    const totalAllBookings = patients.reduce((acc, p) => acc + p.totalBookings, 0);
    const paginatedPatients = patients.slice(skip, skip + limit);

    res.json({
      ok: true,
      totalPatients: totalFiltered,
      totalBookings: totalAllBookings,
      pagination: buildPaginationMeta(totalFiltered, page, limit),
      patients: paginatedPatients
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

