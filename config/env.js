const path = require('path');
const dotenv = require('dotenv');

// Always load backend/.env regardless of the current working directory
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const REQUIRED_VARS = ['PORT', 'MONGODB_URI', 'JWT_SECRET', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'];

const missing = REQUIRED_VARS.filter((key) => !process.env[key] || !String(process.env[key]).trim());
if (missing.length > 0) {
  console.error(`❌ Missing required environment variables in backend/.env: ${missing.join(', ')}`);
  process.exit(1);
}

const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`❌ Invalid PORT value in backend/.env: "${process.env.PORT}"`);
  process.exit(1);
}

const nodeEnv = process.env.NODE_ENV || 'development';
const appUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
const isLocalServer =
  nodeEnv !== 'production' ||
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(appUrl);

const corsOriginRaw = String(process.env.CORS_ORIGIN || '').trim();
let corsOrigins;
if (corsOriginRaw === '*' || !corsOriginRaw) {
  corsOrigins = '*';
} else {
  const normalized = corsOriginRaw
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (isLocalServer) {
    for (const localOrigin of ['http://localhost:3000', 'http://127.0.0.1:3000']) {
      if (!normalized.includes(localOrigin)) normalized.push(localOrigin);
    }
  }
  corsOrigins = normalized;
}

module.exports = {
  nodeEnv,
  port,
  appUrl,
  mongodbUri: String(process.env.MONGODB_URI).trim(),
  corsOrigins,
  jwtSecret: String(process.env.JWT_SECRET).trim(),
  adminEmail: String(process.env.ADMIN_EMAIL).trim().toLowerCase(),
  adminPassword: String(process.env.ADMIN_PASSWORD).trim(),
  doctorWhatsApp: String(process.env.DOCTOR_WHATSAPP || '').replace(/\D/g, '')
};
