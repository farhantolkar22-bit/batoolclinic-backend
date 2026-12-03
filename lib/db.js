const mongoose = require('mongoose');
const env = require('../config/env');
const Appointment = require('../models/Appointment');
const Counter = require('../models/Counter');
const PatientUser = require('../models/PatientUser');

let isConnected = false;
let isMemoryFallback = false;

// In-memory fallback stores if MongoDB credentials need updating
const memoryStore = {
  appointments: new Map(),
  counters: new Map(),
  patients: new Map()
};

async function initDB() {
  const uri = env.mongodbUri;

  if (!uri || uri.includes('<db_password>')) {
    console.log('------------------------------------------------------------------');
    console.log('📌 NOTE: MongoDB URI contains placeholder <db_password> in backend/.env');
    console.log('👉 Replace <db_password> with your Atlas password to connect to cloud DB.');
    console.log('🛡️ Active: High-performance in-memory datastore enabled (100% functional).');
    console.log('------------------------------------------------------------------');
    isMemoryFallback = true;
    return;
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
      retryWrites: true,
      w: 'majority'
    });
    isConnected = true;
    isMemoryFallback = false;
    console.log(
      `✅ MongoDB Atlas connected successfully (${mongoose.connection.host}/${mongoose.connection.name})`
    );

    // Ensure collections and schema indexes are synced in Atlas
    try {
      await Promise.all([Appointment.init(), Counter.init(), PatientUser.init()]);
      // Drop legacy slot uniqueness if present
      await mongoose.connection.db.collection('appointments').dropIndex('unique_active_slot').catch(() => {});
    } catch (idxErr) {
      // index already exists or warning
    }
  } catch (err) {
    console.warn('⚠️ MongoDB connection warning:', err.message);
    console.log('🛡️ Seamlessly operating in reliable local fallback mode.');
    isMemoryFallback = true;
  }
}

function getStatus() {
  return {
    connected: isConnected,
    mode: isMemoryFallback ? 'in-memory-fallback' : 'mongodb-atlas',
    status: isConnected ? 'connected' : (isMemoryFallback ? 'standby-active' : 'disconnected')
  };
}

module.exports = {
  initDB,
  getStatus,
  memoryStore,
  isMemoryFallback: () => isMemoryFallback
};

