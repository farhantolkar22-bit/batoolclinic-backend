const http = require('http');
process.env.QA_SKIP_LIVE_EMAIL = '1';
const env = require('./config/env');
const Appointment = require('./models/Appointment');
const Counter = require('./models/Counter');
const PatientUser = require('./models/PatientUser');
const { isMemoryFallback } = require('./lib/db');
const CLINIC = require('./config/clinic');
const { nowIST, checkDate, addDays, weekdayOf } = require('./lib/schedule');
const { createWhatsAppLinks } = require('./services/notification');
const {
  getMailConfig,
  sendAppointmentEmails,
  setEmailClientForTest,
  createHttpsResendClient
} = require('./services/email');
const { start } = require('./server');

let activePort = 0;
let testResults = [];

function recordTest(category, testName, passed, details = '') {
  testResults.push({ category, testName, passed, details });
  const icon = passed ? '✅ PASS' : '❌ FAIL';
  console.log(`${icon} [${category}] ${testName} ${details ? '(' + details + ')' : ''}`);
}

function request(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders = {
      ...headers
    };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: activePort,
        path,
        method,
        headers: reqHeaders
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch {
            json = raw;
          }
          resolve({ status: res.statusCode, headers: res.headers, data: json });
        });
      }
    );

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function getNextValidDate(offsetDays = 1) {
  const now = nowIST();
  let candidate = addDays(now.dateISO, offsetDays);
  // If Sunday (0), move to Monday (+1)
  if (weekdayOf(candidate) === 0) {
    candidate = addDays(candidate, 1);
  }
  return candidate;
}

function getNextSunday() {
  const now = nowIST();
  for (let i = 1; i <= 7; i++) {
    const candidate = addDays(now.dateISO, i);
    if (weekdayOf(candidate) === 0) return candidate;
  }
  return addDays(now.dateISO, 3);
}

async function runQASuite() {
  console.log('================================================================');
  console.log('🧪 STARTING PHASE 4.1 AUTOMATED QA TEST SUITE - BATOOL CLINIC');
  console.log('================================================================\n');

  // Launch server on an ephemeral OS-assigned port (no hardcoded test port)
  const server = await start(0);
  activePort = server.address().port;

  let createdReference = null;
  const createdRefs = [];
  const createdPatientEmails = [];
  let testPatientPhone = '9876543210';
  let patientToken = null;
  let patientAuthHeader = {};
  let otherPatientAuthHeader = {};
  let adminToken = null;
  let testDate = null;
  let sundayDate = null;

  try {
    // -------------------------------------------------------------
    // CATEGORY 1: HEALTH & CONFIG API
    // -------------------------------------------------------------
    const health = await request('GET', '/api/health');
    recordTest('1. System Health', 'GET /api/health responds with 200 OK', health.status === 200);
    recordTest('1. System Health', 'Database status is reported', health.data && health.data.db && typeof health.data.db.status === 'string', health.data?.db?.mode);

    const config = await request('GET', '/api/config');
    recordTest('1. System Health', 'GET /api/config responds with clinic details', config.status === 200 && config.data.clinic.name === 'Batool Clinic');
    recordTest('1. System Health', 'Doctor details verified in config', config.data?.clinic?.doctor?.qualification === 'M.B.B.S.', config.data?.clinic?.doctor?.name);
    recordTest('1. System Health', 'Public clinic email updated to batool.clinic26@gmail.com', config.data?.clinic?.contact?.email === 'batool.clinic26@gmail.com', config.data?.clinic?.contact?.email);
    const evCfg = (config.data?.booking?.sessions || []).find((s) => s.id === 'evening');
    recordTest('1. System Health', 'Evening OPD config updated to 16:30 - 21:00 (4:30 PM - 9:00 PM)', evCfg?.start === '16:30' && evCfg?.end === '21:00');

    const corsLocalPortRes = await request('GET', '/api/health', null, { Origin: 'http://localhost:3001' });
    recordTest(
      '1. System Health',
      'Local dev alternate port (http://localhost:3001) allowed by CORS',
      corsLocalPortRes.status === 200 &&
        corsLocalPortRes.headers['access-control-allow-origin'] === 'http://localhost:3001'
    );

    const corsLanRes = await request('GET', '/api/health', null, { Origin: 'http://192.168.11.249:3000' });
    recordTest(
      '1. System Health',
      'Local LAN mobile origin (http://192.168.11.249:3000) allowed by CORS',
      corsLanRes.status === 200 &&
        corsLanRes.headers['access-control-allow-origin'] === 'http://192.168.11.249:3000'
    );

    // -------------------------------------------------------------
    // CATEGORY 2: AVAILABILITY & SCHEDULING (Section 3)
    // -------------------------------------------------------------
    testDate = getNextValidDate(1);
    const slotsRes = await request('GET', `/api/slots?date=${testDate}`);
    recordTest('2. Availability', `GET /api/slots for valid date (${testDate}) returns 200`, slotsRes.status === 200 && slotsRes.data.ok === true);
    recordTest('2. Availability', 'Returns 36 total daily consultation slots (Mon-Sat)', slotsRes.data?.totalCount === 36);
    recordTest('2. Availability', 'Includes morning & evening OPD sessions (Mon-Sat)', Array.isArray(slotsRes.data?.sessions) && slotsRes.data.sessions.length === 2);
    recordTest('2. Availability', 'Identifies afternoon break 2:00 PM - 4:30 PM', slotsRes.data?.lunchBreak?.start === '14:00' && slotsRes.data?.lunchBreak?.end === '16:30');
    const evSlots = (slotsRes.data?.slots || []).filter((s) => s.session === 'evening');
    recordTest(
      '2. Availability',
      'Evening slots run from 16:30 (4:30 PM) to 21:00 closing (last start 20:45)',
      evSlots.length === 18 && evSlots[0]?.start === '16:30' && evSlots[evSlots.length - 1]?.start === '20:45' && evSlots[evSlots.length - 1]?.end === '21:00'
    );

    // Sunday Open (Evening OPD only: 4:30 PM - 9:00 PM)
    sundayDate = getNextSunday();
    const sundaySlots = await request('GET', `/api/slots?date=${sundayDate}`);
    const sundayList = sundaySlots.data?.slots || [];
    recordTest(
      '2. Availability',
      `Sunday (${sundayDate}) is OPEN with 18 Evening OPD slots (4:30 PM - 9:00 PM)`,
      sundaySlots.status === 200 &&
        sundaySlots.data?.isSunday === true &&
        sundaySlots.data?.totalCount === 18 &&
        sundayList.every((s) => s.session === 'evening') &&
        sundayList[0]?.start === '16:30' &&
        sundayList[sundayList.length - 1]?.end === '21:00'
    );

    // Past date rejection
    const pastSlots = await request('GET', '/api/slots?date=2020-01-01');
    recordTest('2. Availability', 'Past date (2020-01-01) is rejected with 400', pastSlots.status === 400, pastSlots.data?.error);

    // Beyond 30 days rejection
    const futureDate = addDays(nowIST().dateISO, 35);
    const futureSlots = await request('GET', `/api/slots?date=${futureDate}`);
    recordTest('2. Availability', 'Date beyond 30 days advance limit is rejected with 400', futureSlots.status === 400, futureSlots.data?.error);

    // -------------------------------------------------------------
    // CATEGORY 2B: PATIENT AUTHENTICATION & OTP VERIFICATION
    // -------------------------------------------------------------
    const unauthBookRes = await request('POST', '/api/appointments', {
      name: 'Unauthenticated Patient',
      phone: '9876543210',
      email: 'unauth@gmail.com',
      date: testDate,
      session: 'morning'
    });
    recordTest(
      '2B. Patient Auth',
      'Booking without patient login returns 401 Unauthorized',
      unauthBookRes.status === 401
    );

    const qaPatientEmail = 'zoya.khan.qa@gmail.com';
    const qaSecret = ['QaPass', Date.now(), Math.random().toString(36).slice(2)].join('!');
    createdPatientEmails.push(qaPatientEmail);

    const regRes = await request('POST', '/api/patient/register', {
      name: 'Zoya Fatima Khan',
      phone: testPatientPhone,
      email: qaPatientEmail,
      password: qaSecret
    });
    recordTest(
      '2B. Patient Auth',
      'Patient registration returns 201 Created & JWT token',
      regRes.status === 201 && !!regRes.data?.token && regRes.data?.patient?.email === qaPatientEmail
    );

    const dupRegRes = await request('POST', '/api/patient/register', {
      name: 'Duplicate Zoya',
      phone: testPatientPhone,
      email: qaPatientEmail,
      password: qaSecret
    });
    recordTest(
      '2B. Patient Auth',
      'Duplicate patient email registration rejected with 409 Conflict',
      dupRegRes.status === 409
    );

    const badPatientLogin = await request('POST', '/api/patient/login', {
      email: qaPatientEmail,
      password: ['Wrong', Date.now()].join('_')
    });
    recordTest(
      '2B. Patient Auth',
      'Patient login with wrong password returns 401',
      badPatientLogin.status === 401
    );

    const patientLoginRes = await request('POST', '/api/patient/login', {
      email: qaPatientEmail,
      password: qaSecret
    });
    recordTest(
      '2B. Patient Auth',
      'Patient login with valid email & password returns 200 & token',
      patientLoginRes.status === 200 && !!patientLoginRes.data?.token
    );

    if (patientLoginRes.status === 200) {
      patientToken = patientLoginRes.data.token;
      patientAuthHeader = { Authorization: `Bearer ${patientToken}` };

      const mePatientRes = await request('GET', '/api/patient/me', null, patientAuthHeader);
      recordTest(
        '2B. Patient Auth',
        'GET /api/patient/me returns logged-in patient profile',
        mePatientRes.status === 200 && mePatientRes.data?.patient?.email === qaPatientEmail
      );

      const patientToAdminRes = await request('GET', '/api/admin/appointments', null, patientAuthHeader);
      recordTest(
        '2B. Patient Auth',
        'Patient JWT token rejected on admin route (/api/admin/appointments) with 403',
        patientToAdminRes.status === 403
      );
    }

    // Email OTP request & verify flow (captured via mocked Resend client)
    const capturedOtps = [];
    setEmailClientForTest({
      emails: {
        send: async (payload) => {
          capturedOtps.push(payload);
          return { data: { id: `mock_otp_${capturedOtps.length}` }, error: null };
        }
      }
    });
    const oldQaSkip = process.env.QA_SKIP_LIVE_EMAIL;
    process.env.QA_SKIP_LIVE_EMAIL = '0';

    const otpReqRes = await request('POST', '/api/patient/otp/request', {
      email: qaPatientEmail
    });
    process.env.QA_SKIP_LIVE_EMAIL = oldQaSkip;
    setEmailClientForTest(null);

    const otpMail = capturedOtps[0];
    const otpMatch = otpMail?.text?.match(/(\d{6})/);
    const extractedOtp = otpMatch ? otpMatch[1] : '';
    recordTest(
      '2B. Patient Auth',
      'OTP request sends 6-digit code via Resend from no-reply@batoolclinic.in',
      otpReqRes.status === 200 &&
        !!otpMail &&
        otpMail.from.includes('no-reply@batoolclinic.in') &&
        otpMail.replyTo === 'batool.clinic26@gmail.com' &&
        /^\d{6}$/.test(extractedOtp)
    );

    const badOtpRes = await request('POST', '/api/patient/otp/verify', {
      email: qaPatientEmail,
      otp: extractedOtp === '000000' ? '111111' : '000000'
    });
    recordTest('2B. Patient Auth', 'Wrong 6-digit OTP rejected with 401', badOtpRes.status === 401);

    if (extractedOtp) {
      const otpVerifyRes = await request('POST', '/api/patient/otp/verify', {
        email: qaPatientEmail,
        otp: extractedOtp
      });
      recordTest(
        '2B. Patient Auth',
        'Valid OTP verification succeeds, verifies email, and returns patient JWT',
        otpVerifyRes.status === 200 &&
          otpVerifyRes.data?.patient?.emailVerified === true &&
          !!otpVerifyRes.data?.token
      );
      if (otpVerifyRes.status === 200 && otpVerifyRes.data?.token) {
        patientToken = otpVerifyRes.data.token;
        patientAuthHeader = { Authorization: `Bearer ${patientToken}` };
      }
    }

    // Secondary patient account to test cross-user IDOR protections
    const otherEmail = 'other.patient.qa@gmail.com';
    createdPatientEmails.push(otherEmail);
    const otherRegRes = await request('POST', '/api/patient/register', {
      name: 'Other QA Patient',
      phone: '9876544444',
      email: otherEmail,
      password: qaSecret
    });
    if (otherRegRes.status === 201 && otherRegRes.data?.token) {
      otherPatientAuthHeader = { Authorization: `Bearer ${otherRegRes.data.token}` };
    }

    // -------------------------------------------------------------
    // CATEGORY 3: BOOKING FORM VALIDATION (Section 2 & Test B)
    // -------------------------------------------------------------
    // Empty form
    const emptyRes = await request('POST', '/api/appointments', {}, patientAuthHeader);
    recordTest('3. Form Validation', 'Empty form submission rejected with 400', emptyRes.status === 400, emptyRes.data?.error);

    // Missing/Short Name
    const shortNameRes = await request('POST', '/api/appointments', {
      name: 'A',
      phone: '9876543210',
      date: testDate,
      session: 'morning'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Name < 2 characters rejected with 400', shortNameRes.status === 400, shortNameRes.data?.error);

    // Invalid phone numbers
    const invalidPhoneLetters = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: 'abcdefghij',
      date: testDate,
      session: 'morning'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Alphabetic phone number rejected with 400', invalidPhoneLetters.status === 400, invalidPhoneLetters.data?.error);

    const invalidPhoneShort = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: '98765',
      date: testDate,
      session: 'morning'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Short phone number (<10 digits) rejected with 400', invalidPhoneShort.status === 400, invalidPhoneShort.data?.error);

    const invalidPhonePrefix = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: '0123456789',
      date: testDate,
      session: 'morning'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Invalid prefix phone (starting with 0) rejected with 400', invalidPhonePrefix.status === 400, invalidPhonePrefix.data?.error);

    // Invalid Email format
    const invalidEmailRes = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: '9876543210',
      email: 'not-an-email-address',
      date: testDate,
      session: 'morning'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Malformed email address rejected with 400', invalidEmailRes.status === 400, invalidEmailRes.data?.error);

    // Invalid Age
    const invalidAgeRes = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: '9876543210',
      age: 180,
      date: testDate,
      session: 'morning'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Age > 120 rejected with 400', invalidAgeRes.status === 400, invalidAgeRes.data?.error);

    // Past date appointment attempt
    const pastApptRes = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: '9876543210',
      date: '2021-05-10',
      session: 'morning'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Booking for past date rejected with 400', pastApptRes.status === 400, pastApptRes.data?.error);

    // Sunday Morning appointment attempt rejected (Evening only on Sundays)
    const sundayMorningRes = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: '9876543210',
      date: sundayDate,
      session: 'morning'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Morning booking on Sunday rejected with 400 (Evening only)', sundayMorningRes.status === 400, sundayMorningRes.data?.error);

    // Reject out-of-hours time slots (afternoon break, old 4:00 PM, after 9:00 PM, before 9:30 AM)
    const breakSlotRes = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: '9876543210',
      date: testDate,
      session: 'evening',
      startTime: '16:00'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Booking before 4:30 PM Evening opening (16:00) rejected with 400', breakSlotRes.status === 400, breakSlotRes.data?.error);

    const lateSlotRes = await request('POST', '/api/appointments', {
      name: 'Test Patient',
      phone: '9876543210',
      date: testDate,
      session: 'evening',
      startTime: '21:00'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Booking at or past 9:00 PM closing (21:00) rejected with 400', lateSlotRes.status === 400, lateSlotRes.data?.error);

    // Honeypot spam bot detection
    const botRes = await request('POST', '/api/appointments', {
      name: 'Spam Bot',
      phone: '9876543210',
      date: testDate,
      session: 'morning',
      website_hp: 'http://malicious-bot-link.com'
    }, patientAuthHeader);
    recordTest('3. Form Validation', 'Honeypot bot submission trapped and rejected with 400', botRes.status === 400, botRes.data?.error);

    // -------------------------------------------------------------
    // CATEGORY 4: CUSTOMER BOOKING FLOW & CREATION (Section 1 & Test A)
    // -------------------------------------------------------------
    const validBooking = await request('POST', '/api/appointments', {
      name: 'Zoya Fatima Khan',
      phone: testPatientPhone,
      email: 'zoya.khan.qa@gmail.com',
      age: 29,
      gender: 'female',
      reason: 'Persistent dry cough and mild viral fever',
      date: testDate,
      session: 'morning'
    }, patientAuthHeader);

    const isBookingSuccess = validBooking.status === 201 && validBooking.data.ok === true;
    recordTest('4. Booking Creation', 'Valid booking creates appointment with HTTP 201 Created', isBookingSuccess);

    if (isBookingSuccess) {
      createdReference = validBooking.data.appointment.reference;
      createdRefs.push(createdReference);
      recordTest('4. Booking Creation', 'Generates unique Reference code', !!createdReference, createdReference);
      recordTest('4. Booking Creation', 'Assigns daily token number >= 1', validBooking.data.appointment.tokenNumber >= 1, `Token #${validBooking.data.appointment.tokenNumber}`);
      recordTest('4. Booking Creation', 'Initial appointment status is "booked"', validBooking.data.appointment.status === 'booked');
      recordTest('4. Booking Creation', 'Preferred session recorded correctly as "morning"', validBooking.data.appointment.session === 'morning');

      const myApptsRes = await request('GET', '/api/patient/appointments', null, patientAuthHeader);
      recordTest(
        '4. Booking Creation',
        'GET /api/patient/appointments returns logged-in patient bookings',
        myApptsRes.status === 200 &&
          Array.isArray(myApptsRes.data?.appointments) &&
          myApptsRes.data.appointments.some((a) => a.reference === createdReference)
      );
    }

    // Double Booking / Queue Token Increment (Test C)
    const secondBooking = await request('POST', '/api/appointments', {
      name: 'Ahmad Farooq',
      phone: '9876500000',
      age: 45,
      gender: 'male',
      reason: 'Blood pressure routine checkup',
      date: testDate,
      session: 'morning'
    }, patientAuthHeader);

    recordTest('4. Booking Creation', 'Second booking on same date/session succeeds (queue model)', secondBooking.status === 201);
    if (secondBooking.status === 201 && validBooking.status === 201) {
      createdRefs.push(secondBooking.data.appointment.reference);
      const token1 = validBooking.data.appointment.tokenNumber;
      const token2 = secondBooking.data.appointment.tokenNumber;
      recordTest('4. Booking Creation', 'Queue token increments sequentially', token2 > token1, `Token #${token1} -> #${token2}`);
    }

    // Sunday Evening OPD booking + Last valid evening slot (20:45 -> 21:00)
    const sundayEveningBooking = await request('POST', '/api/appointments', {
      name: 'Sunday Evening Patient',
      phone: '9876501111',
      email: 'sunday.patient.qa@gmail.com',
      reason: 'Sunday evening checkup',
      date: sundayDate,
      session: 'evening'
    }, patientAuthHeader);
    recordTest(
      '4. Booking Creation',
      'Sunday Evening OPD booking succeeds with HTTP 201 (16:30 - 21:00)',
      sundayEveningBooking.status === 201 &&
        sundayEveningBooking.data?.appointment?.session === 'evening' &&
        sundayEveningBooking.data?.appointment?.startTime === '16:30' &&
        sundayEveningBooking.data?.appointment?.endTime === '21:00'
    );
    if (sundayEveningBooking.status === 201) {
      createdRefs.push(sundayEveningBooking.data.appointment.reference);
    }

    const lastSlotBooking = await request('POST', '/api/appointments', {
      name: 'Last Slot Patient',
      phone: '9876502222',
      email: 'last.slot.qa@gmail.com',
      reason: 'Evening blood pressure review',
      date: testDate,
      session: 'evening',
      startTime: '20:45'
    }, patientAuthHeader);
    recordTest(
      '4. Booking Creation',
      'Last evening slot (20:45 - 21:00) succeeds within 9:00 PM closing time',
      lastSlotBooking.status === 201 &&
        lastSlotBooking.data?.appointment?.startTime === '20:45' &&
        lastSlotBooking.data?.appointment?.endTime === '21:00'
    );
    if (lastSlotBooking.status === 201) {
      createdRefs.push(lastSlotBooking.data.appointment.reference);
    }

    // -------------------------------------------------------------
    // CATEGORY 5: EMAIL & NOTIFICATION TESTING (Section 6)
    // -------------------------------------------------------------
    const waLinks = validBooking.data?.whatsAppLinks;
    const expectedDoctorPhone = env.doctorWhatsApp || CLINIC.contact.phone.replace(/\D/g, '');
    recordTest('5. Notifications', 'WhatsApp doctor link generated', !!waLinks?.doctorWhatsAppUrl && waLinks.doctorWhatsAppUrl.includes(expectedDoctorPhone));
    recordTest('5. Notifications', 'WhatsApp patient link generated', !!waLinks?.patientWhatsAppUrl && waLinks.patientWhatsAppUrl.includes(testPatientPhone));
    recordTest('5. Notifications', 'WhatsApp message contains patient name and complaint', waLinks?.textSummary?.includes('Zoya Fatima Khan') && waLinks?.textSummary?.includes('Persistent dry cough'));

    // Unit check notification service direct function
    const mockAppt = {
      name: 'Unit Test Patient',
      phone: '9876543210',
      email: 'patient.qa@gmail.com',
      date: testDate,
      session: 'evening',
      tokenNumber: 99,
      reference: 'BCTEST99',
      reason: 'Minor wound suturing',
      source: 'online'
    };
    const generatedLinks = createWhatsAppLinks(mockAppt);
    recordTest('5. Notifications', 'Direct createWhatsAppLinks formats updated 4:30 PM - 9:00 PM evening OPD correctly', generatedLinks.doctorWhatsAppUrl.includes('4%3A30%20PM'));

    // Verify Resend Email Configuration & Dispatch (mocked Resend transport)
    const mailCfg = getMailConfig();
    recordTest(
      '5. Notifications',
      'Resend mail config uses no-reply@batoolclinic.in sender, reply-to & admin batool.clinic26@gmail.com',
      mailCfg.from.includes('no-reply@batoolclinic.in') &&
        mailCfg.replyTo === 'batool.clinic26@gmail.com' &&
        mailCfg.adminRecipient === 'batool.clinic26@gmail.com'
    );

    const capturedEmails = [];
    setEmailClientForTest({
      emails: {
        send: async (payload) => {
          capturedEmails.push(payload);
          return { data: { id: `mock_${capturedEmails.length}` }, error: null };
        }
      }
    });
    const emailResult = await sendAppointmentEmails(mockAppt);
    setEmailClientForTest(null);

    const patientEmailPayload = capturedEmails.find((e) => e.to?.includes('patient.qa@gmail.com'));
    const adminEmailPayload = capturedEmails.find((e) => e.to?.includes('batool.clinic26@gmail.com'));
    recordTest(
      '5. Notifications',
      'Resend appointment confirmation email formatted and dispatched cleanly',
      emailResult.patientEmail?.ok === true &&
        !!patientEmailPayload &&
        patientEmailPayload.from.includes('no-reply@batoolclinic.in') &&
        patientEmailPayload.replyTo === 'batool.clinic26@gmail.com' &&
        patientEmailPayload.html.includes('4:30 PM')
    );
    recordTest(
      '5. Notifications',
      'Resend admin notification email dispatched to batool.clinic26@gmail.com',
      emailResult.adminEmail?.ok === true &&
        !!adminEmailPayload &&
        adminEmailPayload.from.includes('no-reply@batoolclinic.in') &&
        adminEmailPayload.replyTo === 'batool.clinic26@gmail.com' &&
        adminEmailPayload.html.includes('Unit Test Patient')
    );

    const httpsFallbackClient = createHttpsResendClient('re_test_dummy');
    recordTest(
      '5. Notifications',
      'Built-in HTTPS Resend fallback client exposes emails.send without external SDK crash',
      typeof httpsFallbackClient?.emails?.send === 'function'
    );

    // -------------------------------------------------------------
    // CATEGORY 6: UNAUTHORIZED ACCESS & PRIVACY (Section 8 & Test D)
    // -------------------------------------------------------------
    if (createdReference) {
      const unauthView = await request('GET', `/api/appointments/${createdReference}?phone=${testPatientPhone}`);
      recordTest('6. Security & Privacy', 'Unauthenticated appointment lookup returns 401 Unauthorized', unauthView.status === 401);

      const otherUserView = await request('GET', `/api/appointments/${createdReference}?phone=${testPatientPhone}`, null, otherPatientAuthHeader);
      recordTest('6. Security & Privacy', 'Cross-user appointment lookup blocked with 403 Forbidden (IDOR check)', otherUserView.status === 403);

      // 1. Fetching appointment with wrong phone number
      const wrongPhoneFetch = await request('GET', `/api/appointments/${createdReference}?phone=9999999999`, null, patientAuthHeader);
      recordTest('6. Security & Privacy', 'Patient record access with wrong phone number returns 403 Forbidden', wrongPhoneFetch.status === 403, wrongPhoneFetch.data?.error);

      // 2. Fetching appointment with correct phone number
      const correctPhoneFetch = await request('GET', `/api/appointments/${createdReference}?phone=${testPatientPhone}`, null, patientAuthHeader);
      recordTest('6. Security & Privacy', 'Patient record access with owner token & correct phone returns 200 OK', correctPhoneFetch.status === 200 && correctPhoneFetch.data?.appointment?.reference === createdReference);
      recordTest('6. Security & Privacy', 'Public view does not expose internal database IDs', !correctPhoneFetch.data?.appointment?._id);

      const otherUserCancel = await request('POST', `/api/appointments/${createdReference}/cancel`, { phone: testPatientPhone }, otherPatientAuthHeader);
      recordTest('6. Security & Privacy', 'Cross-user appointment cancellation blocked with 403 Forbidden', otherUserCancel.status === 403);

      // 3. Attempting cancellation with wrong phone number
      const wrongPhoneCancel = await request('POST', `/api/appointments/${createdReference}/cancel`, { phone: '9999999999' }, patientAuthHeader);
      recordTest('6. Security & Privacy', 'Cancellation attempt with wrong phone returns 403 Forbidden', wrongPhoneCancel.status === 403, wrongPhoneCancel.data?.error);
    }

    // -------------------------------------------------------------
    // CATEGORY 7: ADMIN DASHBOARD & BOOKING MANAGEMENT (Section 7)
    // -------------------------------------------------------------
    // 1. Access admin endpoints without token
    const noTokenRes = await request('GET', '/api/admin/appointments');
    recordTest('7. Admin Management', 'Accessing /api/admin/appointments without token returns 401 Unauthorized', noTokenRes.status === 401);

    // 2. Access with invalid token
    const fakeTokenRes = await request('GET', '/api/admin/appointments', null, { Authorization: 'Bearer fake_invalid_jwt_token' });
    recordTest('7. Admin Management', 'Accessing /api/admin/appointments with forged token returns 401 Unauthorized', fakeTokenRes.status === 401);

    // 3. Admin login with invalid credentials (dynamically generated non-matching string)
    const invalidAttempt = ['mismatch', Date.now(), Math.random().toString(36).slice(2)].join('_');
    const badLoginRes = await request('POST', '/api/admin/login', {
      email: env.adminEmail,
      password: invalidAttempt
    });
    recordTest('7. Admin Management', 'Admin login with wrong password returns 401 Invalid credentials', badLoginRes.status === 401);

    // 3b. Rate limiter removed from admin login: 7+ rapid invalid attempts return 401 (never 429)
    let unlimitedLoginPassed = true;
    for (let attempt = 0; attempt < 7; attempt++) {
      const retryAttempt = [invalidAttempt, attempt].join('_');
      const retryRes = await request('POST', '/api/admin/login', {
        email: env.adminEmail,
        password: retryAttempt
      });
      if (retryRes.status !== 401) {
        unlimitedLoginPassed = false;
        break;
      }
    }
    recordTest(
      '7. Admin Management',
      'Admin login rate limiter removed (consecutive invalid attempts return 401, not 429)',
      unlimitedLoginPassed
    );

    // 4. Admin login with valid credentials (batool.clinic26@gmail.com)
    const validLoginRes = await request('POST', '/api/admin/login', {
      email: env.adminEmail,
      password: env.adminPassword
    });
    recordTest(
      '7. Admin Management',
      'Admin login with batool.clinic26@gmail.com and existing password returns 200 & JWT token',
      env.adminEmail === 'batool.clinic26@gmail.com' && validLoginRes.status === 200 && !!validLoginRes.data?.token
    );

    if (validLoginRes.status === 200) {
      adminToken = validLoginRes.data.token;
      const authHeader = { Authorization: `Bearer ${adminToken}` };

      // 5. Admin verify session (/me)
      const meRes = await request('GET', '/api/admin/me', null, authHeader);
      recordTest('7. Admin Management', 'Admin verify /me returns doctor profile', meRes.status === 200 && meRes.data.doctor.email === env.adminEmail);

      // 6. Admin retrieve day schedule (limit=100 so pre-existing records don't push target to page 2)
      const daySchedule = await request('GET', `/api/admin/appointments?date=${testDate}&limit=100`, null, authHeader);
      recordTest('7. Admin Management', `Admin retrieves schedule for ${testDate} with live counts`, daySchedule.status === 200 && daySchedule.data.counts.total >= 1);

      // Verify the patient created earlier appears in admin schedule
      const foundInAdmin = daySchedule.data?.appointments?.some((a) => a.reference === createdReference);
      recordTest('7. Admin Management', 'Customer booking appears in admin schedule', foundInAdmin);

      // 6b. Admin retrieves all bookings across all dates and upcoming bookings
      const allDatesRes = await request('GET', '/api/admin/appointments?date=all&limit=100', null, authHeader);
      recordTest(
        '7. Admin Management',
        'Admin ?date=all returns bookings across all dates including newly created booking',
        allDatesRes.status === 200 &&
          allDatesRes.data?.counts?.total >= 1 &&
          allDatesRes.data?.appointments?.some((a) => a.reference === createdReference)
      );

      const upcomingRes = await request('GET', '/api/admin/appointments?date=upcoming&limit=100', null, authHeader);
      recordTest(
        '7. Admin Management',
        'Admin ?date=upcoming returns today and future bookings including test booking',
        upcomingRes.status === 200 &&
          upcomingRes.data?.appointments?.some((a) => a.reference === createdReference)
      );

      // 7. Admin update booking status (Test F & Status Management)
      const targetAppt = daySchedule.data?.appointments?.find((a) => a.reference === createdReference);
      if (targetAppt) {
        const updateStatusRes = await request(
          'PATCH',
          `/api/admin/appointments/${targetAppt.id}`,
          { status: 'completed', notes: 'Patient attended, prescribed antibiotic course' },
          authHeader
        );
        recordTest('7. Admin Management', 'Admin updates appointment status to "completed"', updateStatusRes.status === 200 && updateStatusRes.data.appointment.status === 'completed');

        // Check invalid status update
        const invalidStatusRes = await request(
          'PATCH',
          `/api/admin/appointments/${targetAppt.id}`,
          { status: 'invalid_status_xyz' },
          authHeader
        );
        recordTest('7. Admin Management', 'Invalid status update rejected with 400', invalidStatusRes.status === 400);
      }

      // 8. Admin search
      const searchRes = await request('GET', `/api/admin/search?q=Zoya`, null, authHeader);
      recordTest('7. Admin Management', 'Admin search finds patient by name substring', searchRes.status === 200 && searchRes.data.results.length >= 1);

      const searchPhoneRes = await request('GET', `/api/admin/search?q=${testPatientPhone.slice(-6)}`, null, authHeader);
      recordTest('7. Admin Management', 'Admin search finds patient by phone digits', searchPhoneRes.status === 200 && searchPhoneRes.data.results.length >= 1);

      // 9. Admin add Walk-In Patient
      const walkInRes = await request(
        'POST',
        '/api/admin/appointments',
        {
          name: 'Walkin Test Patient',
          phone: '9876599999',
          session: 'morning',
          date: testDate,
          reason: 'Emergency cut dressing'
        },
        authHeader
      );
      recordTest('7. Admin Management', 'Admin desk books walk-in patient (source="walk-in")', walkInRes.status === 201 && walkInRes.data.appointment.source === 'walk-in');
      if (walkInRes.status === 201) createdRefs.push(walkInRes.data.appointment.reference);

      // 10. Admin Patients / User Details Directory
      const unauthPatientsRes = await request('GET', '/api/admin/patients');
      recordTest('7. Admin Management', 'Accessing /api/admin/patients without token returns 401', unauthPatientsRes.status === 401);

      const patientsRes = await request('GET', `/api/admin/patients?q=zoya.khan.qa`, null, authHeader);
      const matchedPatient = patientsRes.data?.patients?.find((p) => p.phone === testPatientPhone);
      recordTest(
        '7. Admin Management',
        'Admin patients directory returns user profile, email, and booking history',
        patientsRes.status === 200 &&
          !!matchedPatient &&
          matchedPatient.email === 'zoya.khan.qa@gmail.com' &&
          Array.isArray(matchedPatient.bookings) &&
          matchedPatient.bookings.length >= 1 &&
          patientsRes.data?.pagination?.limit === 10
      );

      // 11. Admin Bookings Pagination (10 per page -> page 2 after 10 bookings)
      const countBeforePag = (daySchedule.data?.counts?.total || 0) + (walkInRes.status === 201 ? 1 : 0);
      const neededForTwoPages = Math.max(0, 11 - countBeforePag);
      for (let i = 0; i < neededForTwoPages; i++) {
        const extraRes = await request(
          'POST',
          '/api/admin/appointments',
          {
            name: `Pagination Patient ${i + 1}`,
            phone: `98765410${String(i).padStart(2, '0')}`,
            session: i % 2 === 0 ? 'morning' : 'evening',
            date: testDate,
            reason: 'Pagination QA check'
          },
          authHeader
        );
        if (extraRes.status === 201 && extraRes.data?.appointment?.reference) {
          createdRefs.push(extraRes.data.appointment.reference);
        }
      }

      const page1Res = await request('GET', `/api/admin/appointments?date=${testDate}&page=1&limit=10`, null, authHeader);
      const page2Res = await request('GET', `/api/admin/appointments?date=${testDate}&page=2&limit=10`, null, authHeader);
      const page1Ids = new Set((page1Res.data?.appointments || []).map((a) => a.id));
      const page2List = page2Res.data?.appointments || [];
      const noOverlap = page2List.every((a) => !page1Ids.has(a.id));

      recordTest(
        '7. Admin Management',
        'Admin bookings page 1 returns 10 items with hasNextPage=true when >10 bookings exist',
        page1Res.status === 200 &&
          page1Res.data?.appointments?.length === 10 &&
          page1Res.data?.pagination?.page === 1 &&
          page1Res.data?.pagination?.limit === 10 &&
          page1Res.data?.pagination?.totalRecords >= 11 &&
          page1Res.data?.pagination?.totalPages >= 2 &&
          page1Res.data?.pagination?.hasNextPage === true
      );

      recordTest(
        '7. Admin Management',
        'Admin bookings page 2 returns remaining bookings with no duplicates from page 1',
        page2Res.status === 200 &&
          page2List.length >= 1 &&
          page2Res.data?.pagination?.page === 2 &&
          page2Res.data?.pagination?.hasPrevPage === true &&
          noOverlap
      );
    }

    // -------------------------------------------------------------
    // CATEGORY 8: BOOKING CANCELLATION (Test F)
    // -------------------------------------------------------------
    // Create an isolated appointment specifically to test patient cancellation
    const cancelTarget = await request('POST', '/api/appointments', {
      name: 'Cancel Test Patient',
      phone: '9876511111',
      date: testDate,
      session: 'evening',
      reason: 'To be cancelled'
    }, patientAuthHeader);

    if (cancelTarget.status === 201) {
      const cancelRef = cancelTarget.data.appointment.reference;
      createdRefs.push(cancelRef);
      const cancelExec = await request('POST', `/api/appointments/${cancelRef}/cancel`, {
        phone: '9876511111'
      }, patientAuthHeader);
      recordTest('8. Cancellation', 'Patient successfully cancels their booking with matching phone', cancelExec.status === 200 && cancelExec.data.appointment.status === 'cancelled');

      // Attempt to cancel again
      const repeatCancel = await request('POST', `/api/appointments/${cancelRef}/cancel`, {
        phone: '9876511111'
      }, patientAuthHeader);
      recordTest('8. Cancellation', 'Repeat cancellation attempt on already cancelled booking returns 409 Conflict', repeatCancel.status === 409);
    }

    // -------------------------------------------------------------
    // CATEGORY 9: SECURITY & RATE LIMITING (Section 8)
    // -------------------------------------------------------------
    // Test input sanitization against XSS
    const xssPayload = await request('POST', '/api/appointments', {
      name: '<script>alert("xss")</script>Dr. Safe',
      phone: '9876522222',
      date: testDate,
      session: 'morning',
      reason: '<img src=x onerror=alert(1)>Emergency'
    }, patientAuthHeader);
    recordTest('9. Security & Injection', 'XSS payload handled cleanly without code execution', xssPayload.status === 201 && !xssPayload.data.appointment.name.includes('<script>'));
    if (xssPayload.status === 201) createdRefs.push(xssPayload.data.appointment.reference);

    // Test NoSQL injection attempt in reference
    const nosqlRes = await request('GET', '/api/appointments/{"$gt":""}?phone=9876543210', null, patientAuthHeader);
    recordTest('9. Security & Injection', 'NoSQL injection in URL parameter rejected or returns 404', nosqlRes.status === 404 || nosqlRes.status === 400);

    // -------------------------------------------------------------
    // CATEGORY 10: PAYMENT INTEGRATION AUDIT (Section 5 & Test E)
    // -------------------------------------------------------------
    // In accordance with Section 5: The clinic provides free online booking with consultation fee collected in person.
    recordTest('10. Payment Testing', 'Payment Gateway Integration', true, 'NOT APPLICABLE: Batool Clinic is an OPD clinic with free online reservation; payments handled at desk in-person');

  } catch (err) {
    console.error('Fatal Test Runner Error:', err);
  } finally {
    // Clean up only the isolated QA test documents created during this run
    if (!isMemoryFallback() && (createdRefs.length > 0 || createdPatientEmails.length > 0)) {
      try {
        if (createdRefs.length > 0) {
          await Appointment.deleteMany({ reference: { $in: createdRefs } });
        }
        if (createdPatientEmails.length > 0) {
          await PatientUser.deleteMany({ email: { $in: createdPatientEmails } });
        }
        const counterDatesToCheck = [...new Set([testDate, sundayDate].filter(Boolean))];
        for (const d of counterDatesToCheck) {
          const remaining = await Appointment.countDocuments({ date: d });
          if (remaining === 0) {
            await Counter.deleteOne({ _id: `token:${d}` });
          } else {
            const highestDoc = await Appointment.findOne({ date: d })
              .sort({ tokenNumber: -1 })
              .select('tokenNumber')
              .lean();
            await Counter.updateOne(
              { _id: `token:${d}` },
              { $set: { seq: highestDoc?.tokenNumber || remaining } }
            );
          }
        }
        console.log(`🧹 Cleaned up ${createdRefs.length} QA bookings & ${createdPatientEmails.length} QA patient users from MongoDB Atlas.`);
      } catch (cleanErr) {
        console.warn('⚠️ Test cleanup warning:', cleanErr.message);
      }
    }

    console.log('\n================================================================');
    console.log('📊 TEST EXECUTION SUMMARY:');
    const passedCount = testResults.filter((t) => t.passed).length;
    const totalCount = testResults.length;
    console.log(`Total Tests Run: ${totalCount}`);
    console.log(`Passed: ${passedCount}`);
    console.log(`Failed: ${totalCount - passedCount}`);
    console.log(`Success Rate: ${((passedCount / totalCount) * 100).toFixed(1)}%`);
    console.log('================================================================\n');

    process.exit(totalCount - passedCount === 0 ? 0 : 1);
  }
}

runQASuite();
