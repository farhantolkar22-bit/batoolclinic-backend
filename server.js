const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const CLINIC = require('./config/clinic');
const { initDB } = require('./lib/db');
const publicRoutes = require('./routes/public');
const adminRoutes = require('./routes/admin');

const app = express();

// Security Hardening
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false, // Allows flexible media, google maps iframe, fonts
    crossOriginEmbedderPolicy: false
  })
);

app.use(express.json({ limit: '150kb' }));
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

// API Rate Limiting for general endpoints
const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many requests. Please slow down.' }
});

app.use('/api', generalLimiter);

// Public and Admin API Routes
app.use('/api', publicRoutes);
app.use('/api/admin', adminRoutes);

// Static hosting for built React frontend
const publicPath = path.join(__dirname, 'public');
app.use(express.static(publicPath));

// Fallback all other client requests to React index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(publicPath, 'index.html'), (err) => {
    if (err) {
      res.status(200).send(`
        <!DOCTYPE html>
        <html>
        <head><title>${CLINIC.name}</title></head>
        <body style="font-family:sans-serif;text-align:center;padding:50px;">
          <h2>${CLINIC.name} — ${CLINIC.tagline}</h2>
          <p>${CLINIC.doctor.name} (${CLINIC.doctor.qualification})</p>
          <p>Server is running on port ${process.env.PORT || 5000}. Run Vite frontend or build to view client.</p>
        </body>
        </html>
      `);
    }
  });
});

// Centralized error handler
app.use((err, req, res, next) => {
  console.error('[Server Error]', err.message);
  res.status(err.status || 500).json({
    ok: false,
    error: 'An internal error occurred. Please try again or call Batool Clinic directly.'
  });
});

const PORT = Number(process.env.PORT) || 5000;

async function start() {
  await initDB();

  const server = app.listen(PORT, () => {
    console.log(`==================================================================`);
    console.log(`🏥 ${CLINIC.name} Server active on: http://localhost:${PORT}`);
    console.log(`👨‍⚕️ Doctor: ${CLINIC.doctor.name} (${CLINIC.doctor.qualification})`);
    console.log(`🔑 Admin Login: Email: ${CLINIC.contact.email} | Pass: batoolclinic`);
    console.log(`==================================================================`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`⚠️ Port ${PORT} is temporarily busy. Retrying in 1.5s...`);
      setTimeout(() => {
        try {
          server.close();
        } catch {}
        server.listen(PORT);
      }, 1500);
    } else {
      console.error('Server error:', err.message);
    }
  });

  const shutdown = () => {
    try {
      server.close(() => process.exit(0));
    } catch {
      process.exit(0);
    }
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Unhandled Rejection]', reason);
});

start();

