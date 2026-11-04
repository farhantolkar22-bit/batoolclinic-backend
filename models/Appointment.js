const mongoose = require('mongoose');

const appointmentSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, index: true },
    email: { type: String, trim: true, lowercase: true, maxlength: 120, default: '' },
    age: { type: Number, min: 0, max: 120, default: null },
    gender: { type: String, enum: ['male', 'female', 'other', ''], default: '' },
    reason: { type: String, trim: true, maxlength: 300, default: '' },

    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    startTime: { type: String, required: true },         // HH:MM
    endTime: { type: String, required: true },           // HH:MM
    session: { type: String, enum: ['morning', 'evening'], required: true },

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

// Prevent double bookings on active statuses
appointmentSchema.index(
  { date: 1, startTime: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['booked', 'completed', 'no-show'] } }
  }
);

appointmentSchema.index({ date: 1, startTime: 1, status: 1 });

module.exports = mongoose.model('Appointment', appointmentSchema);

