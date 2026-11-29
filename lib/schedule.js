// Scheduled and recurring text messages / emails (once, daily, weekly, monthly), in Philippine time.
// Checked every minute. The person who created it must still be allowed to send, and limited staff
// only reach residents of their assigned sitios (checked again at every run).
const db = require('../db');
const u = require('./util');

const FREQ = { once: 'Once', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
const PH = '+08:00';

// "2026-12-01" + "08:00" (Philippine time) -> Date
const at = (date, time) => new Date(`${date}T${/^\d{2}:\d{2}$/.test(time || '') ? time : '08:00'}:00${PH}`);
const phDate = (d) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);

function step(date, freq, startDay) {
  const d = new Date(date.getTime());
  if (freq === 'daily') d.setUTCDate(d.getUTCDate() + 1);
  else if (freq === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
  else if (freq === 'monthly') {
    // Same day of the month as the start (the last day when the month is shorter).
    const ph = new Date(d.getTime() + 8 * 3600000);
    const y = ph.getUTCFullYear();
    const m = ph.getUTCMonth() + 1;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const day = Math.min(startDay, last);
    const target = new Date(Date.UTC(y, m, day, ph.getUTCHours(), ph.getUTCMinutes()));
    return new Date(target.getTime() - 8 * 3600000);
  }
  return d;
}

// The first run at or after "now".
function firstRun(s, now = new Date()) {
  let next = at(s.start_date, s.send_time);
  if (s.frequency === 'once') return next; // a past one-time message is sent right away
  const startDay = Number(String(s.start_date).slice(8, 10));
  let guard = 0;
  while (next < now && guard++ < 5000) next = step(next, s.frequency, startDay);
  return next;
}

// Recipients at run time (residents of the chosen sitios, plus typed numbers / addresses),
// limited to what the creator may reach now.
async function recipients(s, creator) {
  const messaging = require('./messaging');
  const sitioIds = String(s.sitio_ids || '').split(',').map(Number).filter(Boolean);
  const scoped = messaging.scopeSitios(creator, sitioIds);
  const out = { numbers: [], emails: [], rows: [] };
  if (s.audience === 'residents') {
    let f = null;
    try { f = s.filters ? JSON.parse(s.filters) : null; } catch (e) { f = null; }
    const rows = await require('./audience').find(scoped, f);
    out.rows = rows;
    out.numbers.push(...rows.map((r) => r.phone).filter(Boolean));
    out.emails.push(...rows.map((r) => r.email).filter(Boolean));
  }
  const typed = String(s.contacts || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  out.numbers.push(...typed.filter((x) => !x.includes('@')));
  out.emails.push(...typed.filter((x) => x.includes('@')));
  out.numbers = (await messaging.allowedNumbers(creator, out.numbers)).allowed;
  out.emails = (await messaging.allowedEmails(creator, out.emails)).allowed;
  return out;
}

async function runOne(s) {
  const creator = await db.one('SELECT id, username, role, permissions, sitio_ids FROM users WHERE id=$1 AND active', [s.created_by]);
  const parts = [];
  if (!creator || !require('./messaging').canSend(creator)) {
    parts.push('Not sent: the person who scheduled it can no longer send messages.');
  } else {
    const settings = await u.getSettings();
    const greet = require('./greet');
    const lang = greet.langOf(s.greet_lang || greet.defaultLang(settings));
    const to = await recipients(s, creator);
    if (s.channel === 'sms' || s.channel === 'both') {
      if (to.numbers.length) {
        // one formal text per number, by name (shared numbers: one text naming everyone on it)
        const rows = [...to.rows.filter((r) => to.numbers.includes(require('./sms').normalize(r.phone))),
          ...(await greet.rowsForNumbers(to.numbers.filter((n) => !to.rows.some((r) => require('./sms').normalize(r.phone) === n))))];
        const r = await greet.sendPersonal({ rows, text: s.body, lang, kind: 'scheduled', ref: 'schedule:' + s.id, userId: creator.id, deferDelivery: true });
        parts.push(greet.summary(r));
      } else parts.push('Text: no mobile numbers.');
    }
    if (s.channel === 'email' || s.channel === 'both') {
      if (to.emails.length) {
        const r = await require('./messaging').emailMany(creator, { subject: s.subject || s.title, body: s.body, emails: to.emails, lang, deferDelivery: true });
        parts.push(require('./messaging').emailSummary(r));
      } else parts.push('Email: no email addresses.');
    }
  }
  // Next time (skipping times that were missed while the website was asleep).
  let next = null;
  if (s.frequency !== 'once') {
    const startDay = Number(String(s.start_date).slice(8, 10));
    next = step(new Date(s.next_run_at), s.frequency, startDay);
    let guard = 0;
    while (next <= new Date() && guard++ < 5000) next = step(next, s.frequency, startDay);
    if (s.end_date && phDate(next) > s.end_date) next = null;
  }
  await db.q('UPDATE scheduled_messages SET last_run_at=now(), last_result=$1, next_run_at=$2, active=$3, run_count=coalesce(run_count,0)+1 WHERE id=$4',
    [parts.join(' ').slice(0, 500), next, !!next, s.id]);
}

let running = false;
async function runDue() {
  if (running) return;
  running = true;
  try {
    const due = await db.q('SELECT * FROM scheduled_messages WHERE active AND next_run_at <= now() ORDER BY next_run_at LIMIT 20');
    for (const s of due) {
      try {
        await db.transaction(async () => {
          const claim = await db.one(
            'SELECT * FROM scheduled_messages WHERE id=$1 AND active AND next_run_at=$2 AND next_run_at <= now() FOR UPDATE SKIP LOCKED',
            [s.id, s.next_run_at],
          );
          if (claim) await runOne(claim);
        });
      } catch (error) {
        console.error('Scheduled message could not be queued', { id: s.id, code: error.code });
      }
    }
  } finally {
    running = false;
  }
}

function start() {
  setInterval(() => { runDue().catch(() => {}); }, 60 * 1000);
}

module.exports = { FREQ, firstRun, runOne, runDue, start, phDate };