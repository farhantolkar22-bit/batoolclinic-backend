const https = require('https');
const env = require('../config/env');
const CLINIC = require('../config/clinic');

let cachedClient = null;
let cachedKey = '';
let testClientOverride = null;
let warnedMissingResendPkg = false;

function loadResendConstructor() {
  try {
    const mod = require('resend');
    return typeof mod?.Resend === 'function' ? mod.Resend : null;
  } catch {
    return null;
  }
}

function createHttpsResendClient(apiKey) {
  return {
    emails: {
      send: (payload) =>
        new Promise((resolve) => {
          const body = JSON.stringify({
            from: payload.from,
            to: payload.to,
            reply_to: payload.replyTo,
            subject: payload.subject,
            html: payload.html,
            text: payload.text
          });

          const req = https.request(
            {
              hostname: 'api.resend.com',
              path: '/emails',
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(body)
              },
              timeout: 10000
            },
            (res) => {
              let raw = '';
              res.on('data', (chunk) => {
                raw += chunk;
              });
              res.on('end', () => {
                let parsed = {};
                try {
                  parsed = raw ? JSON.parse(raw) : {};
                } catch {}

                if (res.statusCode >= 200 && res.statusCode < 300) {
                  return resolve({ data: parsed, error: null });
                }
                return resolve({
                  data: null,
                  error: {
                    message: parsed?.message || parsed?.error || `Resend HTTP ${res.statusCode}`
                  }
                });
              });
            }
          );

          req.on('timeout', () => {
            req.destroy(new Error('Resend API request timed out.'));
          });
          req.on('error', (err) => {
            resolve({ data: null, error: { message: err?.message || 'Resend network failure.' } });
          });
          req.write(body);
          req.end();
        })
    }
  };
}

function setEmailClientForTest(mockClient) {
  testClientOverride = mockClient || null;
}

function getResendClient() {
  if (testClientOverride) return testClientOverride;
  const apiKey = String(process.env.RESEND_API_KEY || env.resendApiKey || '').trim();
  if (!apiKey || apiKey.startsWith('<') || apiKey.toLowerCase().includes('placeholder')) {
    return null;
  }
  if (!cachedClient || cachedKey !== apiKey) {
    const ResendCtor = loadResendConstructor();
    if (ResendCtor) {
      cachedClient = new ResendCtor(apiKey);
    } else {
      if (!warnedMissingResendPkg) {
        warnedMissingResendPkg = true;
        console.warn('[Email] "resend" npm package unavailable; using built-in HTTPS Resend client.');
      }
      cachedClient = createHttpsResendClient(apiKey);
    }
    cachedKey = apiKey;
  }
  return cachedClient;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSessionDisplay(session) {
  return session === 'evening'
    ? 'Evening OPD (4:30 PM – 9:00 PM)'
    : 'Morning OPD (9:30 AM – 2:00 PM)';
}

function getMailConfig() {
  const from = String(process.env.RESEND_FROM || env.resendFrom || 'Batool Clinic <no-reply@batoolclinic.in>').trim();
  const replyTo = String(process.env.RESEND_REPLY_TO || env.resendReplyTo || 'batool.clinic26@gmail.com')
    .trim()
    .toLowerCase();
  const adminRecipient = String(
    process.env.ADMIN_NOTIFICATION_EMAIL || env.adminNotificationEmail || 'batool.clinic26@gmail.com'
  )
    .trim()
    .toLowerCase();

  return { from, replyTo, adminRecipient };
}

function buildPatientConfirmationEmail(appointment) {
  const { from, replyTo } = getMailConfig();
  const sessionLabel = getSessionDisplay(appointment.session);
  const complaint = appointment.reason || 'General Consultation';

  const html = `
    <div style="font-family: Arial, sans-serif; color: #1f2937; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
      <div style="background: #0B2B22; color: #ffffff; padding: 20px 24px;">
        <h2 style="margin: 0; font-size: 20px;">Batool Clinic &bull; Appointment Confirmed</h2>
        <p style="margin: 6px 0 0; font-size: 13px; color: #DAF1DE;">${escapeHtml(CLINIC.doctor.name)} (${escapeHtml(CLINIC.doctor.qualification)})</p>
      </div>
      <div style="padding: 24px; background: #ffffff;">
        <p style="margin-top: 0;">Hello <strong>${escapeHtml(appointment.name)}</strong>,</p>
        <p>Your OPD appointment at <strong>${escapeHtml(CLINIC.name)}</strong> has been confirmed.</p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #F7FAF8; border-radius: 8px;">
          <tr><td style="padding: 10px 14px; font-weight: bold; width: 40%;">Reference Code</td><td style="padding: 10px 14px; font-family: monospace;">${escapeHtml(appointment.reference)}</td></tr>
          <tr><td style="padding: 10px 14px; font-weight: bold;">Queue Token</td><td style="padding: 10px 14px; font-weight: bold; color: #235347;">#${escapeHtml(appointment.tokenNumber)}</td></tr>
          <tr><td style="padding: 10px 14px; font-weight: bold;">Consultation Date</td><td style="padding: 10px 14px;">${escapeHtml(appointment.date)}</td></tr>
          <tr><td style="padding: 10px 14px; font-weight: bold;">OPD Session</td><td style="padding: 10px 14px;">${escapeHtml(sessionLabel)}</td></tr>
          <tr><td style="padding: 10px 14px; font-weight: bold;">Complaint / Reason</td><td style="padding: 10px 14px;">${escapeHtml(complaint)}</td></tr>
        </table>
        <p style="font-size: 13px; color: #4b5563; line-height: 1.5;">
          <strong>Clinic Address:</strong> ${escapeHtml(CLINIC.address.full)}<br />
          <strong>Helpline:</strong> ${escapeHtml(CLINIC.contact.phoneDisplay)} &bull; <strong>Email:</strong> ${escapeHtml(replyTo)}
        </p>
        <p style="font-size: 12px; color: #6b7280; margin-bottom: 0;">Please arrive during your selected OPD session with any previous medical reports.</p>
      </div>
    </div>
  `.trim();

  const text = [
    `Batool Clinic - Appointment Confirmed`,
    `Doctor: ${CLINIC.doctor.name} (${CLINIC.doctor.qualification})`,
    ``,
    `Hello ${appointment.name},`,
    `Reference: ${appointment.reference}`,
    `Queue Token: #${appointment.tokenNumber}`,
    `Date: ${appointment.date}`,
    `Session: ${sessionLabel}`,
    `Complaint: ${complaint}`,
    ``,
    `Address: ${CLINIC.address.full}`,
    `Helpline: ${CLINIC.contact.phoneDisplay}`,
    `Email: ${replyTo}`
  ].join('\n');

  return {
    from,
    to: [appointment.email],
    replyTo,
    subject: `Appointment Confirmed (Token #${appointment.tokenNumber}) — Batool Clinic (${appointment.date})`,
    html,
    text
  };
}

function buildAdminNotificationEmail(appointment) {
  const { from, replyTo, adminRecipient } = getMailConfig();
  const sessionLabel = getSessionDisplay(appointment.session);
  const complaint = appointment.reason || 'General Consultation';
  const sourceLabel = appointment.source === 'walk-in' ? 'Walk-In Desk' : 'Online Website';

  const html = `
    <div style="font-family: Arial, sans-serif; color: #1f2937; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
      <div style="background: #235347; color: #ffffff; padding: 18px 24px;">
        <h2 style="margin: 0; font-size: 18px;">New ${escapeHtml(sourceLabel)} Booking &bull; Token #${escapeHtml(appointment.tokenNumber)}</h2>
        <p style="margin: 4px 0 0; font-size: 13px; color: #DAF1DE;">Ref: ${escapeHtml(appointment.reference)} &bull; Date: ${escapeHtml(appointment.date)}</p>
      </div>
      <div style="padding: 20px 24px; background: #ffffff;">
        <table style="width: 100%; border-collapse: collapse; background: #F7FAF8;">
          <tr><td style="padding: 8px 12px; font-weight: bold; width: 38%;">Patient Name</td><td style="padding: 8px 12px;">${escapeHtml(appointment.name)}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: bold;">Mobile</td><td style="padding: 8px 12px;">+91 ${escapeHtml(appointment.phone)}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: bold;">Email</td><td style="padding: 8px 12px;">${escapeHtml(appointment.email || 'Not provided')}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: bold;">Age / Gender</td><td style="padding: 8px 12px;">${appointment.age !== null && appointment.age !== undefined ? `${escapeHtml(appointment.age)} yrs` : '—'} / ${escapeHtml(appointment.gender || '—')}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: bold;">OPD Date</td><td style="padding: 8px 12px;">${escapeHtml(appointment.date)}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: bold;">OPD Session</td><td style="padding: 8px 12px;">${escapeHtml(sessionLabel)}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: bold;">Queue Token</td><td style="padding: 8px 12px; font-weight: bold;">#${escapeHtml(appointment.tokenNumber)}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: bold;">Complaint</td><td style="padding: 8px 12px;">${escapeHtml(complaint)}</td></tr>
        </table>
      </div>
    </div>
  `.trim();

  const text = [
    `NEW ${sourceLabel.toUpperCase()} BOOKING - BATOOL CLINIC`,
    `Reference: ${appointment.reference}`,
    `Token: #${appointment.tokenNumber}`,
    `Patient: ${appointment.name}`,
    `Mobile: +91 ${appointment.phone}`,
    `Email: ${appointment.email || 'Not provided'}`,
    `Date: ${appointment.date}`,
    `Session: ${sessionLabel}`,
    `Complaint: ${complaint}`
  ].join('\n');

  return {
    from,
    to: [adminRecipient],
    replyTo,
    subject: `[Batool Clinic] New Booking #${appointment.tokenNumber} — ${appointment.name} (${appointment.date})`,
    html,
    text
  };
}

async function dispatchEmail(payload) {
  if (process.env.QA_SKIP_LIVE_EMAIL === '1' && !testClientOverride) {
    return { ok: false, skipped: true, reason: 'QA_SKIP_LIVE_EMAIL enabled' };
  }

  const client = getResendClient();
  if (!client) {
    return { ok: false, skipped: true, reason: 'RESEND_API_KEY not configured' };
  }

  try {
    const response = await client.emails.send(payload);
    if (response && response.error) {
      return { ok: false, error: response.error.message || 'Resend rejected email request.' };
    }
    return {
      ok: true,
      id: response?.data?.id || response?.id || null,
      to: payload.to,
      from: payload.from,
      replyTo: payload.replyTo
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to send email via Resend.' };
  }
}

async function sendPatientConfirmationEmail(appointment) {
  if (!appointment || !appointment.email) {
    return { ok: false, skipped: true, reason: 'No patient email provided' };
  }
  const payload = buildPatientConfirmationEmail(appointment);
  return dispatchEmail(payload);
}

async function sendAdminNotificationEmail(appointment) {
  if (!appointment) {
    return { ok: false, skipped: true, reason: 'Missing appointment details' };
  }
  const payload = buildAdminNotificationEmail(appointment);
  return dispatchEmail(payload);
}

async function sendAppointmentEmails(appointment) {
  const [patientEmail, adminEmail] = await Promise.all([
    sendPatientConfirmationEmail(appointment),
    sendAdminNotificationEmail(appointment)
  ]);

  if (patientEmail.error) {
    console.warn('⚠️ Patient confirmation email error:', patientEmail.error);
  }
  if (adminEmail.error) {
    console.warn('⚠️ Admin notification email error:', adminEmail.error);
  }

  return { patientEmail, adminEmail };
}

function buildOtpEmail({ email, name, otp }) {
  const { from, replyTo } = getMailConfig();
  const displayName = name || 'Patient';

  const html = `
    <div style="font-family: Arial, sans-serif; color: #1f2937; max-width: 560px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
      <div style="background: #0B2B22; color: #ffffff; padding: 20px 24px;">
        <h2 style="margin: 0; font-size: 20px;">Batool Clinic &bull; Verification Code</h2>
        <p style="margin: 6px 0 0; font-size: 13px; color: #DAF1DE;">${escapeHtml(CLINIC.doctor.name)} (${escapeHtml(CLINIC.doctor.qualification)})</p>
      </div>
      <div style="padding: 24px; background: #ffffff;">
        <p style="margin-top: 0;">Hello <strong>${escapeHtml(displayName)}</strong>,</p>
        <p>Use the 6-digit verification code below to sign in to your Batool Clinic patient account:</p>
        <div style="margin: 20px 0; padding: 16px; text-align: center; background: #F7FAF8; border: 1px dashed #8EB69B; border-radius: 10px;">
          <span style="font-family: monospace; font-size: 30px; font-weight: bold; letter-spacing: 8px; color: #0B2B22;">${escapeHtml(otp)}</span>
        </div>
        <p style="font-size: 13px; color: #4b5563;">This code expires in <strong>10 minutes</strong>. Do not share this code with anyone.</p>
        <p style="font-size: 12px; color: #6b7280; margin-bottom: 0;">
          Need help? Reply to ${escapeHtml(replyTo)} or call ${escapeHtml(CLINIC.contact.phoneDisplay)}.
        </p>
      </div>
    </div>
  `.trim();

  const text = [
    `Batool Clinic - Verification Code`,
    `Hello ${displayName},`,
    ``,
    `Your 6-digit verification code is: ${otp}`,
    `This code expires in 10 minutes.`,
    ``,
    `Helpline: ${CLINIC.contact.phoneDisplay} | Email: ${replyTo}`
  ].join('\n');

  return {
    from,
    to: [email],
    replyTo,
    subject: `${otp} is your Batool Clinic verification code`,
    html,
    text
  };
}

async function sendOtpEmail({ email, name, otp }) {
  if (!email || !otp) {
    return { ok: false, skipped: true, reason: 'Missing email or OTP' };
  }
  const payload = buildOtpEmail({ email, name, otp });
  return dispatchEmail(payload);
}

module.exports = {
  getMailConfig,
  buildPatientConfirmationEmail,
  buildAdminNotificationEmail,
  buildOtpEmail,
  sendPatientConfirmationEmail,
  sendAdminNotificationEmail,
  sendAppointmentEmails,
  sendOtpEmail,
  setEmailClientForTest,
  createHttpsResendClient
};
