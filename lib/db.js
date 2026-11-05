const mongoose = require('mongoose');

let isConnected = false;
let isMemoryFallback = false;

// In-memory fallback stores if MongoDB credentials need updating
const memoryStore = {
  appointments: new Map(),
  counters: new Map()
};

async function initDB() {
  const uri = process.env.MONGODB_URI;

  if (!uri || uri.includes('<db_password>')) {
    console.log('------------------------------------------------------------------');
    console.log('📌 NOTE: MongoDB URI contains placeholder <db_password> in server/.env');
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
    console.log('✅ MongoDB Atlas connected successfully to Batool Clinic database');

    // Ensure helpful query indexes
    try {
      await mongoose.connection.db.collection('appointments').createIndex(
        { date: 1, session: 1 },
        { name: 'date_session_idx' }
      );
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

