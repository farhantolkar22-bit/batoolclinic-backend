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

const nodeEnv = String(process.env.NODE_ENV || 'development').trim().toLowerCase();
const appUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
const isLocalServer =
  nodeEnv !== 'production' ||
  !appUrl ||
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(
    appUrl
  );

function expandCorsOriginVariants(originList) {
  const expanded = new Set();
  for (const raw of originList) {
    const clean = raw.trim().replace(/\/+$/, '');
    if (!clean) continue;
    expanded.add(clean);
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const portSuffix = parsed.port ? `:${parsed.port}` : '';
        if (parsed.hostname.startsWith('www.')) {
          expanded.add(`${parsed.protocol}//${parsed.hostname.slice(4)}${portSuffix}`);
        } else if (parsed.hostname.includes('.') && !/^\d+\.\d+\.\d+\.\d+$/.test(parsed.hostname)) {
          expanded.add(`${parsed.protocol}//www.${parsed.hostname}${portSuffix}`);
        }
      }
    } catch {}
  }
  return [...expanded];
}

const OFFICIAL_CLINIC_ORIGINS = [
  'https://batoolclinic.in',
  'https://www.batoolclinic.in'
];

function deriveFrontendOriginsFromAppUrl(rawAppUrl) {
  try {
    const parsed = new URL(rawAppUrl);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.startsWith('api.')) {
      const rootHost = parsed.hostname.slice(4);
      return [`https://${rootHost}`, `https://www.${rootHost}`];
    }
  } catch {}
  return [];
}

const corsOriginRaw = String(process.env.CORS_ORIGIN || '').trim();
let corsOrigins;
if (corsOriginRaw === '*' || !corsOriginRaw) {
  corsOrigins = '*';
} else {
  const seedOrigins = [
    ...corsOriginRaw.split(','),
    ...OFFICIAL_CLINIC_ORIGINS,
    ...deriveFrontendOriginsFromAppUrl(appUrl)
  ];
  const normalized = expandCorsOriginVariants(seedOrigins);

  if (isLocalServer) {
    for (const localOrigin of ['http://localhost:3000', 'http://127.0.0.1:3000']) {
      if (!normalized.includes(localOrigin)) normalized.push(localOrigin);
    }
  }
  corsOrigins = normalized;
}

module.exports = {
  nodeEnv,
  isLocalServer,
  port,
  appUrl,
  mongodbUri: String(process.env.MONGODB_URI).trim(),
  corsOrigins,
  jwtSecret: String(process.env.JWT_SECRET).trim(),
  adminEmail: String(process.env.ADMIN_EMAIL).trim().toLowerCase(),
  adminPassword: String(process.env.ADMIN_PASSWORD).trim(),
  doctorWhatsApp: String(process.env.DOCTOR_WHATSAPP || '').replace(/\D/g, ''),
  resendApiKey: String(process.env.RESEND_API_KEY || '').trim(),
  resendFrom: String(process.env.RESEND_FROM || 'Batool Clinic <no-reply@batoolclinic.in>').trim(),
  resendReplyTo: String(process.env.RESEND_REPLY_TO || 'batool.clinic26@gmail.com').trim().toLowerCase(),
  adminNotificationEmail: String(
    process.env.ADMIN_NOTIFICATION_EMAIL || process.env.ADMIN_EMAIL || 'batool.clinic26@gmail.com'
  )
    .trim()
    .toLowerCase()
};
