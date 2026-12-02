const nodemailer = require('nodemailer');
const env = require('../config/env');
const CLINIC = require('../config/clinic');

// Configure Nodemailer SMTP transporter from environment variables
let transporter = null;
if (
  env.smtp.host &&
  env.smtp.user &&
  env.smtp.pass &&
  !env.smtp.pass.includes('your_16_digit')
) {
  transporter = nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.secure,
    auth: {
      user: env.smtp.user,
      pass: env.smtp.pass
    }
  });
}

/**
 * Verify SMTP connectivity at server startup without blocking boot
 */
async function verifyMailer() {
  if (!transporter) {
    console.log('📌 NOTE: Nodemailer SMTP_PASS is not set in backend/.env — email delivery disabled until configured.');
    return false;
  }
  try {
    await transporter.verify();
    console.log(`✅ Nodemailer SMTP ready (${env.smtp.host}:${env.smtp.port})`);
    return true;
  } catch (err) {
    console.warn(`⚠️ Nodemailer SMTP verification warning: ${err.message}`);
    return false;
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generate formatted WhatsApp message and direct Click-to-Chat URL
 */
function createWhatsAppLinks(appointment) {
  const doctorPhone = env.doctorWhatsApp || CLINIC.contact.phone.replace(/\D/g, '');
  const patientPhone = appointment.phone.startsWith('91') ? appointment.phone : `91${appointment.phone}`;
  const sessionLabel =
    appointment.session === 'evening'
      ? 'Evening OPD (4:00 PM – 8:30 PM)'
      : 'Morning OPD (9:30 AM – 2:00 PM)';

  const messageForDoctor = `*NEW PATIENT APPOINTMENT - BATOOL CLINIC*
Patient Name: ${appointment.name}
Mobile: +91 ${appointment.phone}
${appointment.email ? `Email: ${appointment.email}\n` : ''}${appointment.age ? `Age: ${appointment.age} yrs` : ''}${appointment.gender ? ` | Gender: ${appointment.gender}` : ''}
Date: ${appointment.date}
Session: ${sessionLabel}
Problem / Complaint: ${appointment.reason || 'General Consultation'}
Queue Token: #${appointment.tokenNumber}`;

  const messageForPatient = `*Batool Clinic - Appointment Confirmed*
Hello ${appointment.name}, your consultation with Dr. Mohammad Amanulla Rahatwilkar (M.B.B.S.) is confirmed.

*Date:* ${appointment.date}
*Session:* ${sessionLabel}
*Queue Token:* #${appointment.tokenNumber}
*Address:* ${CLINIC.address.full}
*Helpline:* ${CLINIC.contact.phoneDisplay}

Please arrive during your selected OPD session with any previous medical reports.`;

  return {
    doctorWhatsAppUrl: `https://wa.me/${doctorPhone}?text=${encodeURIComponent(messageForDoctor)}`,
    patientWhatsAppUrl: `https://wa.me/${patientPhone}?text=${encodeURIComponent(messageForPatient)}`,
    textSummary: messageForDoctor
  };
}

/**
 * Send booking alert to admin email and direct confirmation to patient email via Nodemailer
 */
async function sendBookingEmail(appointment) {
  const sessionLabel =
    appointment.session === 'evening'
      ? 'Evening OPD (4:00 PM – 8:30 PM)'
      : 'Morning OPD (9:30 AM – 2:00 PM)';
  const waLinks = createWhatsAppLinks(appointment);
  const emailStatus = {
    configured: Boolean(transporter),
    adminSent: false,
    patientSent: false
  };

  const safeName = escapeHtml(appointment.name);
  const safePhone = escapeHtml(appointment.phone);
  const safeEmail = escapeHtml(appointment.email || '');
  const safeAgeGender = `${appointment.age ? `${escapeHtml(appointment.age)} yrs` : 'Not specified'} / ${escapeHtml(appointment.gender || 'Not specified')}`;
  const safeReason = escapeHtml(appointment.reason || 'General checkup');
  const safeSource = escapeHtml(appointment.source || 'online');
  const safeReference = escapeHtml(appointment.reference);
  const safeDate = escapeHtml(appointment.date);

  const directReplySubject = encodeURIComponent(
    `Batool Clinic Appointment #${appointment.tokenNumber} (${appointment.date})`
  );
  const directMailHref = appointment.email
    ? `mailto:${safeEmail}?subject=${directReplySubject}`
    : '';

  const doctorSubject = `🔔 New Appointment #${appointment.tokenNumber}: ${appointment.name} (${appointment.date} - ${sessionLabel})`;
  const doctorHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden;">
      <div style="background-color: #235347; color: #ffffff; padding: 24px; text-align: center;">
        <h1 style="margin: 0; font-size: 22px;">${escapeHtml(CLINIC.name)} — New Patient Booking</h1>
        <p style="margin: 6px 0 0; opacity: 0.9; font-size: 14px;">${escapeHtml(CLINIC.doctor.name)} (${escapeHtml(CLINIC.doctor.qualification)})</p>
      </div>
      <div style="padding: 24px; background: #ffffff;">
        <div style="background: #DAF1DE; border-left: 4px solid #235347; padding: 14px 18px; border-radius: 6px; margin-bottom: 20px;">
          <p style="margin: 0; font-size: 18px; font-weight: bold; color: #0B2B22;">Queue Token #${appointment.tokenNumber} &bull; Ref: ${safeReference}</p>
          <p style="margin: 4px 0 0; color: #235347;"><strong>${safeDate}</strong> &bull; <strong>${sessionLabel}</strong></p>
        </div>
        
        <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 20px;">
          <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Patient Name:</td><td style="padding: 10px 0; font-weight: bold; color: #111;">${safeName}</td></tr>
          <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Mobile:</td><td style="padding: 10px 0;"><a href="tel:+91${safePhone}">+91 ${safePhone}</a></td></tr>
          <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Patient Email:</td><td style="padding: 10px 0;">${safeEmail ? `<a href="${directMailHref}">${safeEmail}</a>` : 'Not provided'}</td></tr>
          <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Age / Gender:</td><td style="padding: 10px 0;">${safeAgeGender}</td></tr>
          <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Consultation Reason:</td><td style="padding: 10px 0; color: #d62a2a; font-weight: bold;">${safeReason}</td></tr>
          <tr><td style="padding: 10px 0; color: #666;">Booking Source:</td><td style="padding: 10px 0;">${safeSource}</td></tr>
        </table>

        <div style="text-align: center; margin-top: 24px;">
          <a href="${waLinks.patientWhatsAppUrl}" style="background-color: #25D366; color: white; padding: 12px 20px; text-decoration: none; border-radius: 30px; font-weight: bold; display: inline-block; margin: 4px;">
            💬 Chat on WhatsApp
          </a>
          ${directMailHref ? `
          <a href="${directMailHref}" style="background-color: #235347; color: white; padding: 12px 20px; text-decoration: none; border-radius: 30px; font-weight: bold; display: inline-block; margin: 4px;">
            ✉️ Email Patient Directly
          </a>
          ` : ''}
        </div>
      </div>
      <div style="background-color: #f8faf8; padding: 14px; text-align: center; font-size: 12px; color: #777; border-top: 1px solid #eee;">
        ${escapeHtml(CLINIC.name)} &bull; ${escapeHtml(CLINIC.address.full)} &bull; Phone: ${escapeHtml(CLINIC.contact.phoneDisplay)}
      </div>
    </div>
  `;

  const patientSubject = `Your Appointment is Confirmed: Token #${appointment.tokenNumber} (${CLINIC.name})`;
  const patientHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; padding: 24px;">
      <h2 style="color: #235347; margin-top: 0;">Appointment Confirmed!</h2>
      <p>Dear ${safeName},</p>
      <p>Your appointment with <strong>${escapeHtml(CLINIC.doctor.name)}</strong> has been scheduled successfully.</p>
      <ul>
        <li><strong>Token Number:</strong> #${appointment.tokenNumber}</li>
        <li><strong>Reference ID:</strong> ${safeReference}</li>
        <li><strong>Date:</strong> ${safeDate}</li>
        <li><strong>Session:</strong> ${sessionLabel}</li>
        <li><strong>Address:</strong> ${escapeHtml(CLINIC.address.full)}</li>
      </ul>
      <p>If you have questions or need to reschedule, reply to this email or call <strong>${escapeHtml(CLINIC.contact.phoneDisplay)}</strong>.</p>
    </div>
  `;

  if (transporter) {
    const smtpEmail = env.smtp.user || env.adminEmail;
    const defaultFrom = env.smtp.from || `"${CLINIC.name} System" <${smtpEmail}>`;
    const adminFrom = appointment.email
      ? `"${String(appointment.name || 'Patient').replace(/"/g, '')} via ${CLINIC.name}" <${smtpEmail}>`
      : defaultFrom;

    try {
      await transporter.sendMail({
        from: adminFrom,
        to: env.adminEmail,
        subject: doctorSubject,
        html: doctorHtml,
        ...(appointment.email ? { replyTo: appointment.email } : {})
      });
      emailStatus.adminSent = true;
      console.log(`[Nodemailer] Admin email alert dispatched for booking ${appointment.reference}.`);

      if (appointment.email) {
        try {
          await transporter.sendMail({
            from: defaultFrom,
            to: appointment.email,
            replyTo: env.adminEmail,
            subject: patientSubject,
            html: patientHtml
          });
          emailStatus.patientSent = true;
        } catch (patientErr) {
          console.warn('[Nodemailer Warning] Patient confirmation email failed:', patientErr.message);
        }
      }
    } catch (err) {
      console.warn('[Nodemailer Warning] Could not dispatch email via SMTP:', err.message);
    }
  }

  return {
    ...waLinks,
    emailStatus
  };
}

module.exports = {
  verifyMailer,
  createWhatsAppLinks,
  sendBookingEmail
};
