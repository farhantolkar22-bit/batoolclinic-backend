const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const env = require('./config/env');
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
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
  })
);

app.use(express.json({ limit: '150kb' }));

// CORS restricted to origins configured in CORS_ORIGIN (.env)
app.use(
  cors({
    origin: (origin, callback) => {
      const cleanOrigin = String(origin || '').replace(/\/+$/, '');
      if (!cleanOrigin || env.corsOrigins === '*' || env.corsOrigins.includes(cleanOrigin)) {
        return callback(null, true);
      }
      const corsErr = new Error(`Origin not allowed by CORS: ${cleanOrigin}`);
      corsErr.status = 403;
      return callback(corsErr);
    },
    credentials: true
  })
);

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

// Root service metadata
app.get('/', (req, res) => {
  res.json({
    ok: true,
    service: `${CLINIC.name} API`,
    doctor: `${CLINIC.doctor.name} (${CLINIC.doctor.qualification})`,
    env: env.nodeEnv,
    health: '/api/health'
  });
});

// Unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: 'API endpoint not found.' });
});

// Centralized error handler
app.use((err, req, res, next) => {
  console.error('[Server Error]', err.message);
  const status = err.status || (err.message?.startsWith('Origin not allowed by CORS') ? 403 : 500);
  res.status(status).json({
    ok: false,
    error: status === 403 ? err.message : 'An internal error occurred. Please try again or call Batool Clinic directly.'
  });
});

async function start(listenPort = env.port) {
  await initDB();

  const server = await new Promise((resolve) => {
    const srv = app.listen(listenPort, () => resolve(srv));
    srv.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.warn(`⚠️ Port ${listenPort} is temporarily busy. Retrying in 1.5s...`);
        setTimeout(() => {
          try {
            srv.close();
          } catch {}
          srv.listen(listenPort);
        }, 1500);
      } else {
        console.error('Server error:', err.message);
      }
    });
  });

  const activePort = server.address().port;
  const displayEndpoint = env.appUrl && listenPort === env.port ? env.appUrl : `port ${activePort}`;

  console.log(`==================================================================`);
  console.log(`🏥 ${CLINIC.name} API active on ${displayEndpoint} (port ${activePort})`);
  console.log(`👨‍⚕️ Doctor: ${CLINIC.doctor.name} (${CLINIC.doctor.qualification})`);
  console.log(`==================================================================`);

  const shutdown = () => {
    try {
      server.close(() => process.exit(0));
    } catch {
      process.exit(0);
    }
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Unhandled Rejection]', reason);
});

if (require.main === module) {
  start();
}

module.exports = { app, start };
