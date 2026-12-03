const CLINIC = require('../config/clinic');

const pad = (n) => String(n).padStart(2, '0');

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function toHHMM(minutes) {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

function format12(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad(m)} ${suffix}`;
}

function nowIST(when = new Date()) {
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: CLINIC.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    });

    const parts = {};
    for (const p of fmt.formatToParts(when)) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }

    return {
      dateISO: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: Number(parts.hour) * 60 + Number(parts.minute)
    };
  } catch {
    const d = new Date();
    return {
      dateISO: d.toISOString().slice(0, 10),
      minutes: d.getHours() * 60 + d.getMinutes()
    };
  }
}

function isValidDateString(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function weekdayOf(dateISO) {
  return new Date(`${dateISO}T12:00:00Z`).getUTCDay();
}

function addDays(dateISO, n) {
  const d = new Date(`${dateISO}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function getSessionsForDate(dateISO = null) {
  if (!dateISO || !isValidDateString(dateISO)) {
    return CLINIC.sessions;
  }
  const day = weekdayOf(dateISO);
  return CLINIC.sessions.filter(
    (s) => !Array.isArray(s.weekdays) || s.weekdays.includes(day)
  );
}

function checkDate(dateISO) {
  if (!isValidDateString(dateISO)) {
    return { ok: false, message: 'Please choose a valid date format (YYYY-MM-DD).' };
  }

  const now = nowIST();

  if (dateISO < now.dateISO) {
    return { ok: false, message: 'Appointments cannot be booked for past dates.' };
  }
  if (dateISO > addDays(now.dateISO, CLINIC.maxAdvanceDays)) {
    return {
      ok: false,
      message: `Appointments open up to ${CLINIC.maxAdvanceDays} days in advance. Please select an earlier date.`
    };
  }
  if (CLINIC.closedWeekdays.includes(weekdayOf(dateISO)) || getSessionsForDate(dateISO).length === 0) {
    return { ok: false, message: 'The clinic is closed on the selected day.' };
  }
  if (CLINIC.holidays.includes(dateISO)) {
    return { ok: false, message: 'The clinic is closed on this scheduled holiday.' };
  }

  return { ok: true };
}

function buildSlots(dateISO = null) {
  const slots = [];
  for (const session of getSessionsForDate(dateISO)) {
    const sessionStart = toMinutes(session.start);
    const sessionEnd = toMinutes(session.end);
    for (let t = sessionStart; t + CLINIC.slotMinutes <= sessionEnd; t += CLINIC.slotMinutes) {
      slots.push({
        start: toHHMM(t),
        end: toHHMM(t + CLINIC.slotMinutes),
        label: format12(toHHMM(t)),
        session: session.id,
        sessionLabel: session.label
      });
    }
  }
  return slots;
}

function availabilityFor(dateISO, taken = new Set()) {
  const now = nowIST();
  const isToday = dateISO === now.dateISO;

  return buildSlots(dateISO).map((slot) => {
    let available = true;
    let reason = null;

    if (taken.has(slot.start)) {
      available = false;
      reason = 'Booked';
    } else if (isToday && toMinutes(slot.start) < now.minutes + CLINIC.leadTimeMinutes) {
      available = false;
      reason = 'Time passed';
    }

    return { ...slot, available, reason };
  });
}

function findSlot(startTime, dateISO = null) {
  return buildSlots(dateISO).find((s) => s.start === startTime) || null;
}

module.exports = {
  toMinutes,
  toHHMM,
  format12,
  nowIST,
  isValidDateString,
  weekdayOf,
  addDays,
  getSessionsForDate,
  checkDate,
  buildSlots,
  availabilityFor,
  findSlot
};

