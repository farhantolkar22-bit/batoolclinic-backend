const env = require('../config/env');
const CLINIC = require('../config/clinic');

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

module.exports = {
  createWhatsAppLinks
};
