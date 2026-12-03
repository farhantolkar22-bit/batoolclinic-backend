const mongoose = require('mongoose');

const appointmentSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    patientUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'PatientUser', default: null, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, index: true },
    email: { type: String, trim: true, lowercase: true, maxlength: 120, default: '' },
    age: { type: Number, min: 0, max: 120, default: null },
    gender: { type: String, enum: ['male', 'female', 'other', ''], default: '' },
    reason: { type: String, trim: true, maxlength: 300, default: '' },

    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    startTime: { type: String, default: '09:30' },       // HH:MM
    endTime: { type: String, default: '14:00' },         // HH:MM
    session: { type: String, enum: ['morning', 'evening'], default: 'morning', required: true, index: true },

    tokenNumber: { type: Number, required: true },

    status: {
      type: String,
      enum: ['booked', 'completed', 'cancelled', 'no-show'],
      default: 'booked',
      index: true
    },

    source: { type: String, enum: ['online', 'walk-in'], default: 'online' },
    notes: { type: String, maxlength: 500, default: '' }
  },
  { timestamps: true, versionKey: false }
);

// Indexes for fast querying by date and session
appointmentSchema.index({ date: 1, session: 1, status: 1 });
appointmentSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Appointment', appointmentSchema);

