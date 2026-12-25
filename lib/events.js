// Event attendance shared by the online scanner and the offline sync.
const db = require('../db');
const u = require('./util');

// What a QR code holds: a verify link (".../verify?no=MAN-01-003&sig=...") or just the ID number.
function codeFromScan(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  try {
    const url = new URL(t);
    const no = url.searchParams.get('no') || url.searchParams.get('id') || url.searchParams.get('code');
    if (no) return no.trim().toUpperCase();
  } catch (e) { /* not a link */ }
  return t.toUpperCase();
}

async function findResident({ code, residentId }) {
  const id = Number(residentId) || 0;
  if (id) return db.one('SELECT id, first_name, middle_name, last_name, suffix, phone, sitio_id, barangay_id_no, status FROM residents WHERE id=$1', [id]);
  const c = codeFromScan(code);
  if (!c) return null;
  return db.one('SELECT id, first_name, middle_name, last_name, suffix, phone, sitio_id, barangay_id_no, status FROM residents WHERE upper(barangay_id_no)=$1 LIMIT 1', [c]);
}

// Records one attendee. Scanning or adding the same person again for the same event is not counted twice.
async function record({ eventId, code, residentId, scannedAt, userId, user = null, method }) {
  const ev = await db.one('SELECT id, title, active, event_date, venue, scan_sms, scan_sms_lang, scan_sms_text FROM events WHERE id=$1', [Number(eventId) || 0]);
  if (!ev) return { ok: false, error: 'Event not found.' };
  if (ev.active === false) return { ok:false, error:'Attendance is closed for this event. Review the scan with the event organizer.' };
  const r = await findResident({ code, residentId });
  if (!r) return { ok: false, error: `No resident has the ID "${codeFromScan(code)}".` };
  const actor = user || (userId ? await db.one('SELECT id, role, sitio_ids, permissions FROM users WHERE id=$1', [userId]) : null);
  if (actor && !u.canScanAllSitios(actor)) {
    const allowedSitios = u.getUserSitioIds(actor);
    if (Array.isArray(allowedSitios) && (!r.sitio_id || !allowedSitios.includes(Number(r.sitio_id)))) {
      return { ok: false, error: `${u.fullName(r)} belongs to another sitio. Your account can only scan attendance for your assigned sitio(s).` };
    }
  }
  const when = scannedAt && !Number.isNaN(Date.parse(scannedAt)) ? new Date(scannedAt) : new Date();
  const row = await db.one(
    `INSERT INTO event_attendance (event_id, resident_id, scanned_at, method, recorded_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (event_id, resident_id) DO NOTHING RETURNING id`,
    [ev.id, r.id, when, method === 'manual' ? 'manual' : 'qr', userId || null]
  );
  // Thank-you text when the event has "Text each attendee" on, or when added manually by name.
  if (row && (ev.scan_sms || method === 'manual')) {
    textAttendee(ev, r, when).catch((e) => console.error('Attendance text: ' + e.message));
  }
  return { ok: true, duplicate: !row, resident: r, event: ev };
}

const SCAN_TEXTS = {
  en: 'Thank you for attending, {name}! Your attendance at {event} ({date}, {time}) has been recorded.',
  fil: 'Salamat sa pagdalo, {name}! Naitala ang inyong attendance sa {event} ({date}, {time}).',
  ceb: 'Salamat sa pagtambong, {name}! Narekord ang imong attendance sa {event} ({date}, {time}).',
};
const SCAN_TEXT = SCAN_TEXTS.en;

async function textAttendee(ev, r, when) {
  const sms = require('./sms');
  const settings = await u.getSettings();
  const lang = ['en', 'fil', 'ceb'].includes(ev.scan_sms_lang)
    ? ev.scan_sms_lang
    : (['en', 'fil', 'ceb'].includes(settings.default_lang) ? settings.default_lang : 'en');
  const phone = r.phone || (await db.one('SELECT phone FROM residents WHERE id=$1', [r.id]) || {}).phone;
  if (!sms.normalize(phone)) return;
  const ph = new Date(new Date(when).getTime());
  const fill = {
    name: r.first_name || u.fullName(r),
    event: ev.title,
    venue: ev.venue || '',
    date: u.fmtDate(ev.event_date || ph),
    time: ph.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }),
  };
  const fallback = SCAN_TEXTS[lang] || SCAN_TEXTS.en;
  const text = String(ev.scan_sms_text || fallback).replace(/\{(\w+)\}/g, (m, k) => (k in fill ? fill[k] : m));
  await sms.queue({ text, recipients: [phone], kind: 'attendance', ref: 'event:' + ev.id, residentId: r.id });
}

module.exports = { codeFromScan, findResident, record, SCAN_TEXT, SCAN_TEXTS };