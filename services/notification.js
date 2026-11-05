const nodemailer = require('nodemailer');
const CLINIC = require('../config/clinic');
const { format12 } = require('../lib/schedule');

// Configure transporter
let transporter = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

/**
 * Generate formatted WhatsApp message and direct Click-to-Chat URL
 */
function createWhatsAppLinks(appointment) {
  const doctorPhone = '918779622311';
  const patientPhone = appointment.phone.startsWith('91') ? appointment.phone : `91${appointment.phone}`;
  const sessionLabel = appointment.session === 'evening' 
    ? 'Evening OPD (4:00 PM – 8:30 PM)' 
    : 'Morning OPD (9:30 AM – 2:00 PM)';

  const messageForDoctor = 
`*NEW PATIENT APPOINTMENT - BATOOL CLINIC*
Patient Name: ${appointment.name}
Mobile: +91 ${appointment.phone}
${appointment.age ? `Age: ${appointment.age} yrs` : ''}${appointment.gender ? ` | Gender: ${appointment.gender}` : ''}
Date: ${appointment.date}
Session: ${sessionLabel}
Problem / Complaint: ${appointment.reason || 'General Consultation'}
Queue Token: #${appointment.tokenNumber}`;

  const messageForPatient = 
`*Batool Clinic - Appointment Confirmed*
Hello ${appointment.name}, your consultation with Dr. Mohammad Amanulla Rahatwilkar (M.B.B.S.) is confirmed.

*Date:* ${appointment.date}
*Session:* ${sessionLabel}
*Queue Token:* #${appointment.tokenNumber}
*Address:* Near Apla Bazaar, beside Sangeeta Milk Dairy, Gandhi Chowk, Nagothane.
*Helpline:* +91 87796 22311

Please arrive during your selected OPD session with any previous medical reports.`;

  return {
    doctorWhatsAppUrl: `https://wa.me/${doctorPhone}?text=${encodeURIComponent(messageForDoctor)}`,
    patientWhatsAppUrl: `https://wa.me/${patientPhone}?text=${encodeURIComponent(messageForPatient)}`,
    textSummary: messageForDoctor
  };
}

/**
 * Send email alerts to doctor and optionally patient
 */
async function sendBookingEmail(appointment) {
  const sessionLabel = appointment.session === 'evening' 
    ? 'Evening OPD (4:00 PM – 8:30 PM)' 
    : 'Morning OPD (9:30 AM – 2:00 PM)';
  const waLinks = createWhatsAppLinks(appointment);

  const doctorMailContent = {
    from: `"Batool Clinic System" <${process.env.SMTP_USER || 'no-reply@batoolclinic.in'}>`,
    to: CLINIC.contact.email,
    subject: `🔔 New Appointment #${appointment.tokenNumber}: ${appointment.name} (${appointment.date} - ${sessionLabel})`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden;">
        <div style="background-color: #235347; color: #ffffff; padding: 24px; text-align: center;">
          <h1 style="margin: 0; font-size: 22px;">Batool Clinic — New Patient Booking</h1>
          <p style="margin: 6px 0 0; opacity: 0.9; font-size: 14px;">Dr. Mohammad Amanulla Rahatwilkar (M.B.B.S.)</p>
        </div>
        <div style="padding: 24px; background: #ffffff;">
          <div style="background: #DAF1DE; border-left: 4px solid #235347; padding: 14px 18px; border-radius: 6px; margin-bottom: 20px;">
            <p style="margin: 0; font-size: 18px; font-weight: bold; color: #0B2B22;">Queue Token #${appointment.tokenNumber}</p>
            <p style="margin: 4px 0 0; color: #235347;"><strong>${appointment.date}</strong> &bull; <strong>${sessionLabel}</strong></p>
          </div>
          
          <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 20px;">
            <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Patient Name:</td><td style="padding: 10px 0; font-weight: bold; color: #111;">${appointment.name}</td></tr>
            <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Mobile:</td><td style="padding: 10px 0;"><a href="tel:+91${appointment.phone}">+91 ${appointment.phone}</a></td></tr>
            <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Age / Gender:</td><td style="padding: 10px 0;">${appointment.age ? `${appointment.age} yrs` : 'Not specified'} / ${appointment.gender || 'Not specified'}</td></tr>
            <tr style="border-bottom: 1px solid #f0f0f0;"><td style="padding: 10px 0; color: #666;">Consultation Reason:</td><td style="padding: 10px 0; color: #d62a2a; font-weight: bold;">${appointment.reason || 'General checkup'}</td></tr>
            <tr><td style="padding: 10px 0; color: #666;">Booking Source:</td><td style="padding: 10px 0;">${appointment.source}</td></tr>
          </table>

          <div style="text-align: center; margin-top: 24px;">
            <a href="${waLinks.patientWhatsAppUrl}" style="background-color: #25D366; color: white; padding: 12px 24px; text-decoration: none; border-radius: 30px; font-weight: bold; display: inline-block;">
              💬 Chat with Patient on WhatsApp
            </a>
          </div>
        </div>
        <div style="background-color: #f8faf8; padding: 14px; text-align: center; font-size: 12px; color: #777; border-top: 1px solid #eee;">
          Batool Clinic &bull; Near Apla Bazaar, Beside Sangeeta Milk Dairy, Gandhi Chowk, Nagothane &bull; Phone: +91 87796 22311
        </div>
      </div>
    `
  };

  if (transporter) {
    try {
      await transporter.sendMail(doctorMailContent);
      console.log(`[Email] Notification sent to ${CLINIC.contact.email}`);

      if (appointment.email) {
        await transporter.sendMail({
          from: `"Batool Clinic" <${process.env.SMTP_USER}>`,
          to: appointment.email,
          subject: `Your Appointment is Confirmed: Token #${appointment.tokenNumber} (Batool Clinic)`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; padding: 24px;">
              <h2 style="color: #235347; margin-top: 0;">Appointment Confirmed!</h2>
              <p>Dear ${appointment.name},</p>
              <p>Your appointment with <strong>Dr. Mohammad Amanulla Rahatwilkar</strong> has been scheduled successfully.</p>
              <ul>
                <li><strong>Token Number:</strong> #${appointment.tokenNumber}</li>
                <li><strong>Reference ID:</strong> ${appointment.reference}</li>
                <li><strong>Date:</strong> ${appointment.date}</li>
                <li><strong>Time:</strong> ${timeFormatted}</li>
                <li><strong>Address:</strong> Near Apla Bazaar, beside Sangeeta Milk Dairy, Gandhi Chowk, Nagothane</li>
              </ul>
              <p>If you have questions or need to reschedule, please call <strong>+91 87796 22311</strong>.</p>
            </div>
          `
        });
      }
    } catch (err) {
      console.warn('[Email Warning] Could not dispatch email via SMTP:', err.message);
    }
  } else {
    console.log('[Notification] SMTP not configured. Notification details logged for doctor:');
    console.log(waLinks.textSummary);
  }

  return waLinks;
}

module.exports = {
  createWhatsAppLinks,
  sendBookingEmail
};

