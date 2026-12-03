const mongoose = require('mongoose');

const patientUserSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, index: true },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      maxlength: 120,
      index: true
    },
    passwordHash: { type: String, required: true },
    emailVerified: { type: Boolean, default: false },
    otpCodeHash: { type: String, default: '' },
    otpExpiresAt: { type: Date, default: null },
    otpAttempts: { type: Number, default: 0 },
    role: { type: String, enum: ['patient'], default: 'patient' },
    lastLoginAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model('PatientUser', patientUserSchema);
