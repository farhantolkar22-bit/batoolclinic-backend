const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const env = require('../config/env');
const PatientUser = require('../models/PatientUser');
const { isMemoryFallback, memoryStore } = require('./db');
const { cleanText, normalizePhone, isValidPhone, BookingError } = require('./booking');
const { sendOtpEmail } = require('../services/email');

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function hashPassword(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plainPassword), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(plainPassword, storedHash) {
  if (!storedHash || !String(storedHash).includes(':')) return false;
  const [salt, keyHex] = String(storedHash).split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(String(plainPassword), salt, 64);
    const storedBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

function hashOtpCode(otp, email) {
  const salt = crypto.randomBytes(8).toString('hex');
  const digest = crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`${salt}:${String(email).toLowerCase()}:${String(otp)}`)
    .digest('hex');
  return `${salt}:${digest}`;
}

function verifyOtpHash(otp, email, storedHash) {
  if (!storedHash || !String(storedHash).includes(':')) return false;
  const [salt, digestHex] = String(storedHash).split(':');
  if (!salt || !digestHex) return false;
  try {
    const computed = crypto
      .createHmac('sha256', env.jwtSecret)
      .update(`${salt}:${String(email).toLowerCase()}:${String(otp)}`)
      .digest();
    const expected = Buffer.from(digestHex, 'hex');
    if (computed.length !== expected.length) return false;
    return crypto.timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

function publicPatientView(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id || doc.id),
    name: doc.name,
    phone: doc.phone,
    email: doc.email,
    emailVerified: Boolean(doc.emailVerified),
    role: 'patient'
  };
}

function signPatientToken(patient) {
  const view = publicPatientView(patient);
  return jwt.sign(
    {
      sub: view.id,
      email: view.email,
      phone: view.phone,
      name: view.name,
      role: 'patient'
    },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

async function findPatientByEmail(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;

  if (isMemoryFallback()) {
    return memoryStore.patients.get(cleanEmail) || null;
  }

  return PatientUser.findOne({ email: cleanEmail }).lean();
}

async function findPatientById(id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;

  if (isMemoryFallback()) {
    for (const p of memoryStore.patients.values()) {
      if (String(p._id) === cleanId) return p;
    }
    return null;
  }

  if (!mongoose.isValidObjectId(cleanId)) return null;
  return PatientUser.findById(cleanId).lean();
}

async function updatePatientRecord(patient, patch) {
  if (isMemoryFallback()) {
    const next = { ...patient, ...patch };
    memoryStore.patients.set(next.email, next);
    return next;
  }

  return PatientUser.findByIdAndUpdate(patient._id, { $set: patch }, { new: true }).lean();
}

async function registerPatient(input = {}) {
  const name = cleanText(input.name, 80);
  const phone = normalizePhone(input.phone);
  const email = cleanText(input.email, 120).toLowerCase();
  const password = String(input.password || '').trim();

  if (name.length < 2) {
    throw new BookingError(400, 'Please enter your full name (at least 2 letters).');
  }
  if (!isValidPhone(phone)) {
    throw new BookingError(400, 'Please enter a valid 10-digit Indian mobile number (starting with 6-9).');
  }
  if (!isValidEmail(email)) {
    throw new BookingError(400, 'Please enter a valid email address.');
  }
  if (password.length < 6) {
    throw new BookingError(400, 'Password must be at least 6 characters long.');
  }

  const existing = await findPatientByEmail(email);
  if (existing) {
    throw new BookingError(409, 'An account with this email already exists. Please sign in or use Email OTP.');
  }

  const passwordHash = hashPassword(password);
  const now = new Date();
  let saved = null;

  if (isMemoryFallback()) {
    saved = {
      _id: `pat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      phone,
      email,
      passwordHash,
      emailVerified: false,
      otpCodeHash: '',
      otpExpiresAt: null,
      otpAttempts: 0,
      role: 'patient',
      lastLoginAt: now,
      createdAt: now.toISOString()
    };
    memoryStore.patients.set(email, saved);
  } else {
    const doc = new PatientUser({
      name,
      phone,
      email,
      passwordHash,
      emailVerified: false,
      role: 'patient',
      lastLoginAt: now
    });
    await doc.save();
    saved = doc.toObject();
  }

  const patient = publicPatientView(saved);
  const token = signPatientToken(saved);
  return { patient, token };
}

async function loginPatientWithPassword(input = {}) {
  const email = cleanText(input.email, 120).toLowerCase();
  const password = String(input.password || '').trim();

  if (!isValidEmail(email) || !password) {
    throw new BookingError(400, 'Please enter your email address and password.');
  }

  const record = await findPatientByEmail(email);
  if (!record || !verifyPassword(password, record.passwordHash)) {
    throw new BookingError(401, 'Invalid email address or password.');
  }

  const updated = await updatePatientRecord(record, { lastLoginAt: new Date() });
  const patient = publicPatientView(updated || record);
  const token = signPatientToken(updated || record);
  return { patient, token };
}

async function requestPatientOtp(input = {}) {
  const email = cleanText(input.email, 120).toLowerCase();
  if (!isValidEmail(email)) {
    throw new BookingError(400, 'Please enter a valid email address.');
  }

  let record = await findPatientByEmail(email);

  // Allow new patient account bootstrap directly during OTP flow when name + phone are supplied
  if (!record) {
    const name = cleanText(input.name, 80);
    const phone = normalizePhone(input.phone);

    if (name.length < 2 || !isValidPhone(phone)) {
      const err = new BookingError(
        404,
        'No patient account found for this email. Enter your Name & 10-digit Mobile below to create your account and receive an OTP.'
      );
      err.needsRegistration = true;
      throw err;
    }

    const tempSecret = crypto.randomBytes(24).toString('hex');
    const passwordHash = hashPassword(tempSecret);
    if (isMemoryFallback()) {
      record = {
        _id: `pat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        phone,
        email,
        passwordHash,
        emailVerified: false,
        otpCodeHash: '',
        otpExpiresAt: null,
        otpAttempts: 0,
        role: 'patient',
        lastLoginAt: null,
        createdAt: new Date().toISOString()
      };
      memoryStore.patients.set(email, record);
    } else {
      const doc = new PatientUser({
        name,
        phone,
        email,
        passwordHash,
        emailVerified: false,
        role: 'patient'
      });
      await doc.save();
      record = doc.toObject();
    }
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpCodeHash = hashOtpCode(otp, email);
  const otpExpiresAt = new Date(Date.now() + OTP_TTL_MS);

  await updatePatientRecord(record, {
    otpCodeHash,
    otpExpiresAt,
    otpAttempts: 0
  });

  const dispatch = await sendOtpEmail({
    email,
    name: record.name,
    otp
  });

  if (!dispatch.ok) {
    // Clear unused OTP if delivery failed or Resend key is absent
    await updatePatientRecord(record, { otpCodeHash: '', otpExpiresAt: null, otpAttempts: 0 });
    if (dispatch.skipped) {
      throw new BookingError(
        503,
        'Email OTP delivery is temporarily unavailable (RESEND_API_KEY not configured on server). Please use Email & Password login.'
      );
    }
    throw new BookingError(502, `Could not send OTP email: ${dispatch.error || 'Email service unavailable.'}`);
  }

  return {
    ok: true,
    email,
    expiresInMinutes: 10
  };
}

async function verifyPatientOtp(input = {}) {
  const email = cleanText(input.email, 120).toLowerCase();
  const otp = String(input.otp || '').replace(/\D/g, '').trim();

  if (!isValidEmail(email)) {
    throw new BookingError(400, 'Please enter a valid email address.');
  }
  if (!/^\d{6}$/.test(otp)) {
    throw new BookingError(400, 'Please enter the 6-digit verification code sent to your email.');
  }

  const record = await findPatientByEmail(email);
  if (!record || !record.otpCodeHash || !record.otpExpiresAt) {
    throw new BookingError(401, 'No active OTP found. Please request a new verification code.');
  }

  if (new Date(record.otpExpiresAt).getTime() < Date.now()) {
    await updatePatientRecord(record, { otpCodeHash: '', otpExpiresAt: null, otpAttempts: 0 });
    throw new BookingError(401, 'Verification code has expired. Please request a new code.');
  }

  if ((record.otpAttempts || 0) >= MAX_OTP_ATTEMPTS) {
    await updatePatientRecord(record, { otpCodeHash: '', otpExpiresAt: null, otpAttempts: 0 });
    throw new BookingError(429, 'Too many wrong OTP attempts. Please request a fresh verification code.');
  }

  const valid = verifyOtpHash(otp, email, record.otpCodeHash);
  if (!valid) {
    const nextAttempts = (record.otpAttempts || 0) + 1;
    if (nextAttempts >= MAX_OTP_ATTEMPTS) {
      await updatePatientRecord(record, { otpCodeHash: '', otpExpiresAt: null, otpAttempts: nextAttempts });
      throw new BookingError(429, 'Too many wrong OTP attempts. Please request a fresh verification code.');
    }
    await updatePatientRecord(record, { otpAttempts: nextAttempts });
    throw new BookingError(401, 'Incorrect verification code. Please check your email and try again.');
  }

  const updated = await updatePatientRecord(record, {
    emailVerified: true,
    otpCodeHash: '',
    otpExpiresAt: null,
    otpAttempts: 0,
    lastLoginAt: new Date()
  });

  const patient = publicPatientView(updated || record);
  const token = signPatientToken(updated || record);
  return { patient, token };
}

async function patientAuthMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ ok: false, error: 'Please sign in to continue.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, env.jwtSecret);
    if (!decoded || decoded.role !== 'patient' || !decoded.sub) {
      return res.status(401).json({ ok: false, error: 'Invalid patient session. Please sign in again.' });
    }

    const record = await findPatientById(decoded.sub);
    if (!record) {
      return res.status(401).json({ ok: false, error: 'Patient account session no longer exists. Please sign in again.' });
    }

    req.patient = publicPatientView(record);
    next();
  } catch {
    return res.status(401).json({ ok: false, error: 'Session expired or invalid. Please sign in again.' });
  }
}

async function patientOrAdminAuthMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ ok: false, error: 'Authentication required. Please sign in.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, env.jwtSecret);
    if (decoded?.role === 'doctor_admin') {
      req.admin = decoded;
      return next();
    }
    if (decoded?.role === 'patient' && decoded.sub) {
      const record = await findPatientById(decoded.sub);
      if (!record) {
        return res.status(401).json({ ok: false, error: 'Patient session invalid. Please sign in again.' });
      }
      req.patient = publicPatientView(record);
      return next();
    }
    return res.status(401).json({ ok: false, error: 'Invalid authentication token.' });
  } catch {
    return res.status(401).json({ ok: false, error: 'Session expired or invalid. Please sign in again.' });
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
  publicPatientView,
  signPatientToken,
  findPatientByEmail,
  findPatientById,
  registerPatient,
  loginPatientWithPassword,
  requestPatientOtp,
  verifyPatientOtp,
  patientAuthMiddleware,
  patientOrAdminAuthMiddleware
};
