// Public verification of anything the barangay prints with a QR code: Barangay IDs and QR cards,
// certificates/clearances, permits, event attendance lists and individual attendance, household stickers.
// Without the secret code only "this number exists" is shown. With it, only what is needed to confirm the
// record is genuine (Data Privacy Act of 2012, RA 10173: proportionality): name, document, number,
// date issued, valid until and status. No birthdate, address, purpose or other personal details.
const db = require('../db');
const u = require('./util');
const validity = require('./validity');

const nameOf = (r) => (r && r.first_name ? u.fullName(r) : null);

// Returns null (no such number) or { kind, label, id, controlNo, status, publicRows, details }.
async function find(codeRaw) {
  const code = String(codeRaw || '').trim().toUpperCase();
  if (!code) return null;

  let m = code.match(/^ATT-(\d+)$/);
  if (m) {
    const a = await db.one(
      `SELECT a.id, a.scanned_at, e.title, e.event_date, r.first_name, r.middle_name, r.last_name, r.suffix
       FROM event_attendance a JOIN events e ON e.id=a.event_id JOIN residents r ON r.id=a.resident_id WHERE a.id=$1`, [u.toInt(m[1])]);
    if (!a) return null;
    return {
      kind: 'attendance', label: 'Event attendance', id: a.id, controlNo: code,
      status: { state: 'valid', label: 'Attendance recorded', valid: true },
      publicRows: [['Record', 'Attendance at a barangay event']],
      details: { name: nameOf(a), rows: [['Event', a.title], ['Event date', a.event_date ? u.fmtDate(a.event_date) : '—'], ['Time recorded', u.fmtDate(a.scanned_at, true)]] },
    };
  }

  m = code.match(/^EVT-(\d+)$/);
  if (m) {
    const e = await db.one(`SELECT e.*, (SELECT count(*)::int FROM event_attendance a WHERE a.event_id=e.id) AS n FROM events e WHERE e.id=$1`, [u.toInt(m[1])]);
    if (!e) return null;
    return {
      kind: 'event', label: 'Event attendance list', id: e.id, controlNo: code,
      status: { state: 'valid', label: 'Official attendance list', valid: true },
      publicRows: [['Record', 'Official attendance list of a barangay event']],
      details: { rows: [['Event', e.title], ['Date', e.event_date ? u.fmtDate(e.event_date) : '—'], ['Venue', e.venue || '—'], ['Number of attendees', String(e.n)]] },
    };
  }

  const doc = await db.one(
    `SELECT d.id, d.control_no, d.template_name, d.issued_at, d.valid_until, d.status, r.first_name, r.middle_name, r.last_name, r.suffix
     FROM documents d LEFT JOIN residents r ON r.id = d.resident_id WHERE upper(d.control_no) = $1 AND coalesce(d.doc_kind,'') <> 'barangay_id' LIMIT 1`, [code]);
  if (doc) {
    const status = validity.statusOf({ validUntil: doc.valid_until, revoked: doc.status === 'revoked' });
    return {
      kind: 'doc', label: doc.template_name || 'Barangay document', id: doc.id, controlNo: doc.control_no, status,
      publicRows: [['Document', doc.template_name || 'Barangay document']],
      details: {
        name: nameOf(doc),
        rows: [['Document', doc.template_name || '—'], ['Control number', doc.control_no], ['Date issued', u.fmtDate(doc.issued_at)],
          ['Valid until', doc.valid_until ? u.fmtDate(doc.valid_until) : 'No expiry date'], ['Status', status.label]],
      },
    };
  }

  const p = await db.one(
    `SELECT p.id, p.permit_no, p.type, p.applicant_name, p.status, p.valid_until, p.applied_at, r.first_name, r.middle_name, r.last_name, r.suffix,
       (SELECT min(l.created_at) FROM permit_logs l WHERE l.permit_id=p.id AND l.action ILIKE 'approved%') AS approved_at
     FROM permits p LEFT JOIN residents r ON r.id = p.resident_id WHERE upper(p.permit_no) = $1 LIMIT 1`, [code]);
  if (p) {
    const notActive = !['approved', 'released', 'expired'].includes(p.status) ? `Not valid (status: ${p.status})` : null;
    const status = validity.statusOf({ validUntil: p.valid_until, revoked: p.status === 'revoked', inactiveReason: notActive });
    return {
      kind: 'permit', label: p.type || 'Barangay permit', id: p.id, controlNo: p.permit_no, status,
      publicRows: [['Permit', p.type || 'Barangay permit']],
      details: {
        name: nameOf(p) || p.applicant_name || null,
        rows: [['Permit', p.type || '—'], ['Permit number', p.permit_no], ['Date issued', u.fmtDate(p.approved_at || p.applied_at)],
          ['Valid until', p.valid_until ? u.fmtDate(p.valid_until) : 'No expiry date'], ['Status', status.label]],
      },
    };
  }

  // Barangay ID / resident QR card: the ID number (MAN-01-003) or the older BRGY-ID-000123 / RES-123 forms.
  const sel = `SELECT r.id, r.status, r.barangay_id_no, r.photo_id, r.first_name, r.middle_name, r.last_name, r.suffix, r.id_issued_on, r.id_valid_until
     FROM residents r`;
  const matchingResidents = await db.q(`${sel} WHERE upper(r.barangay_id_no)=$1 LIMIT 2`, [code]);
  if (matchingResidents.length > 1) return null;
  let [r] = matchingResidents;
  m = code.match(/^(?:BRGY-?ID-?|RES-?)(\d+)$/);
  if (!r && m) r = await db.one(`${sel} WHERE r.id=$1`, [u.toInt(m[1])]);
  if (r) {
    const inactive = r.status !== 'active'
      ? ({ deceased: 'Not valid: holder is deceased', transferred: 'Not valid: holder transferred out of the barangay', archived: 'Not valid: record archived', pending: 'Not yet valid: record awaiting verification' }[r.status] || `Not valid (status: ${r.status})`)
      : null;
    const status = validity.statusOf({ validUntil: r.id_valid_until, inactiveReason: inactive });
    return {
      kind: 'resident', label: 'Barangay ID', id: r.id, controlNo: r.barangay_id_no || code, altCodes: [code, r.barangay_id_no, `BRGY-ID-${String(r.id).padStart(6, '0')}`, `RES-${r.id}`, String(r.id)].filter(Boolean), status,
      publicRows: [['Record', 'Barangay ID']],
      details: {
        name: nameOf(r), photoId: r.photo_id || null,
        rows: [['ID number', code], ['Date issued', r.id_issued_on ? u.fmtDate(r.id_issued_on) : '—'],
          ['Valid until', r.id_valid_until ? u.fmtDate(r.id_valid_until) : '—'], ['Status', status.label]],
      },
    };
  }

  // Household sticker: only the household number and sitio, no personal data, so no secret code needed.
  const h = await db.one(
    `SELECT h.id, h.household_no, h.head_name, s.name AS sitio, r.first_name, r.middle_name, r.last_name, r.suffix, (SELECT count(*)::int FROM families f WHERE f.household_id=h.id) AS family_count, (SELECT count(*)::int FROM residents m WHERE m.household_id=h.id AND m.status='active') AS member_count FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=h.head_resident_id WHERE upper(h.household_no)=$1 LIMIT 1`, [code]);
  if (h) {
    return {
      kind: 'household', label: 'Registered household', id: h.id, controlNo: h.household_no, noSecret: true,
      status: { state: 'valid', label: 'Registered household', valid: true },
      publicRows: [['Household No.', h.household_no], ['Sitio', h.sitio || '—'], ['Household Head', nameOf(h) || h.head_name || 'Unassigned'], ['Families', String(h.family_count || 0)], ['Members', String(h.member_count || 0)]],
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
  const codes = rec.altCodes && rec.altCodes.length ? rec.altCodes : [rec.controlNo]; let ok = false; if (secret) { for (const c of codes) { const m = u.checkVerifyCode(rec.kind, rec.id, c, secret); if (m) { ok = m; break; } } }
  return { found: true, record: rec, unlocked: !!ok, legacy: ok === 'legacy', wrongSecret: !!secret && !ok };
}

module.exports = { find, check };
