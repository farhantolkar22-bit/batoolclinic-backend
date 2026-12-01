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

const corsOriginRaw = String(process.env.CORS_ORIGIN || '').trim();
const corsOrigins = corsOriginRaw === '*' || !corsOriginRaw
  ? '*'
  : corsOriginRaw.split(',').map((origin) => origin.trim()).filter(Boolean);

module.exports = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port,
  appUrl: String(process.env.APP_URL || '').trim().replace(/\/+$/, ''),
  mongodbUri: String(process.env.MONGODB_URI).trim(),
  corsOrigins,
  jwtSecret: String(process.env.JWT_SECRET).trim(),
  adminEmail: String(process.env.ADMIN_EMAIL).trim().toLowerCase(),
  adminPassword: String(process.env.ADMIN_PASSWORD).trim(),
  doctorWhatsApp: String(process.env.DOCTOR_WHATSAPP || '').replace(/\D/g, ''),
  resend: {
    apiKey: String(process.env.RESEND_API_KEY || '').trim(),
    from: String(process.env.RESEND_FROM || '').trim()
  },
  smtp: {
    host: String(process.env.SMTP_HOST || '').trim(),
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: String(process.env.SMTP_USER || '').trim(),
    pass: String(process.env.SMTP_PASS || '').trim(),
    from: String(process.env.SMTP_FROM || '').trim()
  }
};
