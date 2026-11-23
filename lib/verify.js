// Public verification of anything the barangay prints with a QR code: Barangay IDs and QR cards,
// certificates/clearances, permits, event attendance lists and individual attendance, household stickers.
// Without the secret code only "this number exists" is shown; the details need the secret code
// (it is inside the QR code and printed beside it), so numbers cannot be guessed to read personal data.
const db = require('../db');
const u = require('./util');

const person = (r) => ({
  photoId: r.photo_id || null,
  name: r.first_name ? u.fullName(r) : null,
  birthdate: r.birthdate ? u.fmtDate(r.birthdate) : null,
});

// Returns null (no such number) or { kind, label, id, controlNo, active, statusNote, publicRows, details }.
async function find(codeRaw) {
  const code = String(codeRaw || '').trim().toUpperCase();
  if (!code) return null;

  let m = code.match(/^ATT-(\d+)$/);
  if (m) {
    const a = await db.one(
      `SELECT a.id, a.scanned_at, e.title, e.event_date, e.venue, r.photo_id, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate
       FROM event_attendance a JOIN events e ON e.id=a.event_id JOIN residents r ON r.id=a.resident_id WHERE a.id=$1`, [u.toInt(m[1])]);
    if (!a) return null;
    return {
      kind: 'attendance', label: 'Event attendance', id: a.id, controlNo: code, active: true,
      publicRows: [['Record', 'Attendance at a barangay event']],
      details: { ...person(a), rows: [['Event', a.title], ['Event date', a.event_date ? u.fmtDate(a.event_date) : '—'], ['Venue', a.venue || '—'], ['Time recorded', u.fmtDate(a.scanned_at, true)]] },
    };
  }

  m = code.match(/^EVT-(\d+)$/);
  if (m) {
    const e = await db.one(`SELECT e.*, (SELECT count(*)::int FROM event_attendance a WHERE a.event_id=e.id) AS n FROM events e WHERE e.id=$1`, [u.toInt(m[1])]);
    if (!e) return null;
    return {
      kind: 'event', label: 'Event attendance list', id: e.id, controlNo: code, active: true,
      publicRows: [['Record', 'Official attendance list of a barangay event']],
      details: { rows: [['Event', e.title], ['Date', e.event_date ? u.fmtDate(e.event_date) : '—'], ['Venue', e.venue || '—'], ['Number of attendees (now)', String(e.n)]] },
    };
  }

  const doc = await db.one(
    `SELECT d.id, d.control_no, d.template_name, d.purpose, d.issued_at, r.photo_id, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate
     FROM documents d LEFT JOIN residents r ON r.id = d.resident_id WHERE upper(d.control_no) = $1 LIMIT 1`, [code]);
  if (doc) {
    return {
      kind: 'doc', label: 'Barangay document', id: doc.id, controlNo: doc.control_no, active: true,
      publicRows: [['Document', doc.template_name || 'Barangay document'], ['Issued', u.fmtDate(doc.issued_at)]],
      details: { ...person(doc), rows: [['Document', doc.template_name || '—'], ['Purpose', doc.purpose || '—'], ['Date issued', u.fmtDate(doc.issued_at)]] },
    };
  }

  const p = await db.one(
    `SELECT p.id, p.permit_no, p.type, p.applicant_name, p.status, p.valid_until, r.photo_id, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate
     FROM permits p LEFT JOIN residents r ON r.id = p.resident_id WHERE upper(p.permit_no) = $1 LIMIT 1`, [code]);
  if (p) {
    const active = ['approved', 'released'].includes(p.status) && (!p.valid_until || p.valid_until >= u.today());
    const pd = person(p);
    if (!pd.name) pd.name = p.applicant_name || null;
    return {
      kind: 'permit', label: 'Barangay permit', id: p.id, controlNo: p.permit_no, active,
      statusNote: active ? null : (p.valid_until && p.valid_until < u.today() ? 'This permit has expired.' : `This permit is not active (status: ${p.status}).`),
      publicRows: [['Permit', p.type || 'Barangay permit']],
      details: { ...pd, rows: [['Permit', p.type || '—'], ['Status', p.status], ['Valid until', p.valid_until ? u.fmtDate(p.valid_until) : '—']] },
    };
  }

  // Barangay ID / resident QR card: the ID number (MAN-01-003) or the older BRGY-ID-000123 / RES-123 forms.
  let r = await db.one(
    `SELECT r.id, r.status, r.barangay_id_no, r.photo_id, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate, s.name AS sitio
     FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE upper(r.barangay_id_no)=$1 LIMIT 1`, [code]);
  m = code.match(/^(?:BRGY-?ID-?|RES-?)(\d+)$/);
  if (!r && m) {
    r = await db.one(
      `SELECT r.id, r.status, r.barangay_id_no, r.photo_id, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate, s.name AS sitio
       FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.id=$1`, [u.toInt(m[1])]);
  }
  if (r) {
    const active = r.status === 'active';
    return {
      kind: 'resident', label: 'Barangay ID', id: r.id, controlNo: code, active,
      statusNote: active ? null : `This person is no longer an active resident (status: ${r.status}).`,
      publicRows: [['Record', 'Barangay ID / resident record']],
      details: { ...person(r), rows: [['ID number', code], ['Sitio', r.sitio || '—']] },
    };
  }

  // Household sticker: only the household number and sitio, no personal data, so no secret code needed.
  const h = await db.one(
    `SELECT h.id, h.household_no, s.name AS sitio, (SELECT count(*)::int FROM residents m WHERE m.household_id=h.id AND m.status='active') AS members
     FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id WHERE upper(h.household_no)=$1 LIMIT 1`, [code]);
  if (h) {
    return {
      kind: 'household', label: 'Registered household', id: h.id, controlNo: h.household_no, active: true, noSecret: true,
      publicRows: [['Household No.', h.household_no], ['Sitio', h.sitio || '—'], ['Members on record', String(h.members)]],
      details: null,
    };
  }
  return null;
}

// code + typed secret → { found, record, unlocked, legacy, wrongSecret }
async function check(code, secret) {
  const rec = await find(code);
  if (!rec) return { found: false };
  if (rec.noSecret) return { found: true, record: rec, unlocked: true };
  const ok = secret ? u.checkVerifyCode(rec.kind, rec.id, rec.controlNo, secret) : false;
  return { found: true, record: rec, unlocked: !!ok, legacy: ok === 'legacy', wrongSecret: !!secret && !ok };
}

module.exports = { find, check };
