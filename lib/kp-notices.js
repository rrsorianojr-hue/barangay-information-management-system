// Blotter / Katarungang Pambarangay notices to the complainant and the respondent.
// Sent when a case is recorded, when a hearing is set or moved, and when its status changes (not when a
// form is printed). Each party gets its own wording; the texts can be changed in Blotter › Notice texts.
const db = require('../db');
const u = require('./util');

const EVENTS = {
  filed: 'Case recorded',
  hearing: 'Hearing scheduled',
  status: 'Status or update',
};
const DEFAULTS = {
  filed_complainant: 'Brgy. {barangay}: Natanggap at naitala na ang inyong reklamo laban kay {respondent} (Kaso Blg. {case_no}). Ipapaalam namin sa inyo ang petsa ng pagdinig.',
  filed_respondent: 'Brgy. {barangay}: May reklamong isinampa laban sa inyo si {complainant} (Kaso Blg. {case_no}, {type}). Makakatanggap kayo ng abiso para sa pagdinig. Maaari kayong pumunta sa Barangay Hall para sa detalye.',
  hearing_complainant: 'Brgy. {barangay}: Ang pagdinig ng inyong reklamo (Kaso Blg. {case_no}) laban kay {respondent} ay sa {hearing_date}, {hearing_time} sa {hearing_venue}. Mangyaring dumalo at dalhin ang inyong ebidensya o saksi.',
  hearing_respondent: 'Brgy. {barangay}: Kayo ay ipinatatawag sa pagdinig ng Kaso Blg. {case_no} na isinampa ni {complainant} sa {hearing_date}, {hearing_time} sa {hearing_venue}. Ang hindi pagdalo ay maaaring may kaukulang hakbang sa ilalim ng Katarungang Pambarangay.',
  status_complainant: 'Brgy. {barangay}: Update sa inyong reklamo (Kaso Blg. {case_no}): {status}.{note}',
  status_respondent: 'Brgy. {barangay}: Update sa Kaso Blg. {case_no} (reklamo ni {complainant}): {status}.{note}',
};
const STATUS_WORDS = { reported: 'natanggap ang ulat', open: 'bukas ang kaso', 'under mediation': 'nasa pamamagitan (mediation)', resolved: 'naayos na (resolved)', dismissed: 'ibinasura (dismissed)' };
const SUBJECTS = { filed: 'Blotter case {case_no}', hearing: 'Hearing notice: case {case_no}', status: 'Update: case {case_no}' };

async function templates() {
  const rows = await db.q("SELECT key, value FROM settings WHERE key LIKE 'kp_msg_%'");
  const saved = Object.fromEntries(rows.map((r) => [r.key.slice(7), r.value]));
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = saved[k] && saved[k].trim() ? saved[k] : DEFAULTS[k];
  return out;
}
const enabled = async () => ((await u.getSettings()).kp_notify || '1') === '1';

const fmtTime = (t) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return t || '';
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};

// The two parties with their contact details (from the case, or from their resident records).
async function parties(inc) {
  const byName = async (name) => (name ? db.one(`SELECT id, phone, email FROM residents WHERE status <> 'archived'
    AND lower(trim(first_name || ' ' || last_name)) = lower(trim($1)) LIMIT 1`, [name]) : null);
  const c = inc.complainant_resident_id ? { id: inc.complainant_resident_id } : await byName(inc.complainant);
  const r = inc.respondent_resident_id ? { id: inc.respondent_resident_id } : await byName(inc.respondent);
  return {
    complainant: { residentId: c ? c.id : null, phone: inc.complainant_phone || '', email: inc.complainant_email || '' },
    respondent: { residentId: r ? r.id : null, phone: inc.respondent_phone || '', email: inc.respondent_email || '' },
  };
}

// event: 'filed' | 'hearing' | 'status'. Returns a log line like "Notified complainant (text, email), respondent (text)".
async function send(inc, event, { note = '' } = {}) {
  if (!(await enabled()) || inc.notify_parties === false) return '';
  const t = await templates();
  const settings = await u.getSettings();
  const fill = {
    barangay: settings.barangay || '', case_no: inc.case_no || `#${inc.id}`, type: inc.type || 'reklamo',
    complainant: inc.complainant || 'ang nagrereklamo', respondent: inc.respondent || 'ang inirereklamo',
    hearing_date: inc.hearing_date ? u.fmtDate(inc.hearing_date) : '(petsa)', hearing_time: fmtTime(inc.hearing_time) || '(oras)',
    hearing_venue: inc.hearing_venue || 'Barangay Hall', status: STATUS_WORDS[inc.status] || inc.status || '',
    note: note ? ` ${note}` : '',
  };
  const fillIn = (s) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in fill ? fill[k] : m));
  const who = await parties(inc);
  const notify = require('./notify');
  const parts = [];
  for (const side of ['complainant', 'respondent']) {
    const p = who[side];
    if (!p.residentId && !p.phone && !p.email) continue;
    const ways = await notify.person(p, { text: fillIn(t[`${event}_${side}`]), subject: fillIn(SUBJECTS[event]), kind: 'kp', ref: 'incident:' + inc.id });
    parts.push(`${side} (${ways.length ? ways.join(', ') : 'no phone or email on record'})`);
  }
  const line = parts.length ? `Notified ${parts.join('; ')}` : 'No contact details for either party; nobody was notified';
  await db.ins('incident_logs', { incident_id: inc.id, action: `notice: ${EVENTS[event].toLowerCase()}`, note: line, username: 'system' });
  return line;
}

module.exports = { EVENTS, DEFAULTS, templates, send, enabled, parties };
