// Blotter / Katarungang Pambarangay notices to the complainant and the respondent, in English, Filipino or
// Cebuano. Sent when a case is recorded, when a hearing is set or moved, and when its status changes (not when
// a form is printed). Each party gets its own wording; the texts can be changed in Blotter › Notice texts.
// (Texts already start with the barangay prefix, e.g. "Brgy Mandaug:", so the wording does not repeat it.)
const db = require('../db');
const u = require('./util');

const EVENTS = {
  filed: 'Case recorded',
  hearing: 'Hearing scheduled',
  status: 'Status or update',
};
const LANGS = { en: 'English', fil: 'Tagalog (Filipino)', ceb: 'Bisaya (Cebuano)' };
const CHANNELS = { both: 'SMS & Email', sms: 'SMS only', email: 'Email only' };
const KEYS = ['filed_complainant', 'filed_respondent', 'hearing_complainant', 'hearing_respondent', 'status_complainant', 'status_respondent'];

const DEFAULTS = {
  en: {
    filed_complainant: 'Your complaint against {respondent} has been received and recorded (Case No. {case_no}). We will inform you of the hearing date.',
    filed_respondent: 'A complaint has been filed against you by {complainant} (Case No. {case_no}, {type}). You will receive a notice for the hearing. You may visit the Barangay Hall for details.',
    hearing_complainant: 'The hearing of your complaint (Case No. {case_no}) against {respondent} is on {hearing_date}, {hearing_time} at {hearing_venue}. Please attend and bring your evidence or witnesses.',
    hearing_respondent: 'You are summoned to the hearing of Case No. {case_no} filed by {complainant} on {hearing_date}, {hearing_time} at {hearing_venue}. Failure to appear may have consequences under the Katarungang Pambarangay law.',
    status_complainant: 'Update on your complaint (Case No. {case_no}): {status}.{note}',
    status_respondent: 'Update on Case No. {case_no} (complaint of {complainant}): {status}.{note}',
  },
  fil: {
    filed_complainant: 'Natanggap at naitala na ang inyong reklamo laban kay {respondent} (Kaso Blg. {case_no}). Ipapaalam namin sa inyo ang petsa ng pagdinig.',
    filed_respondent: 'May reklamong isinampa laban sa inyo si {complainant} (Kaso Blg. {case_no}, {type}). Makakatanggap kayo ng abiso para sa pagdinig. Maaari kayong pumunta sa Barangay Hall para sa detalye.',
    hearing_complainant: 'Ang pagdinig ng inyong reklamo (Kaso Blg. {case_no}) laban kay {respondent} ay sa {hearing_date}, {hearing_time} sa {hearing_venue}. Mangyaring dumalo at dalhin ang inyong ebidensya o saksi.',
    hearing_respondent: 'Kayo ay ipinatatawag sa pagdinig ng Kaso Blg. {case_no} na isinampa ni {complainant} sa {hearing_date}, {hearing_time} sa {hearing_venue}. Ang hindi pagdalo ay maaaring may kaukulang hakbang sa ilalim ng Katarungang Pambarangay.',
    status_complainant: 'Update sa inyong reklamo (Kaso Blg. {case_no}): {status}.{note}',
    status_respondent: 'Update sa Kaso Blg. {case_no} (reklamo ni {complainant}): {status}.{note}',
  },
  ceb: {
    filed_complainant: 'Nadawat ug narekord na ang imong reklamo batok kang {respondent} (Kaso No. {case_no}). Pahibaw-on ka namo sa petsa sa hearing.',
    filed_respondent: 'Adunay reklamo nga gipasaka batok kanimo ni {complainant} (Kaso No. {case_no}, {type}). Makadawat ka og pahibalo alang sa hearing. Mahimo kang moadto sa Barangay Hall para sa detalye.',
    hearing_complainant: 'Ang hearing sa imong reklamo (Kaso No. {case_no}) batok kang {respondent} kay sa {hearing_date}, {hearing_time} sa {hearing_venue}. Palihug tambong ug dad-a ang imong ebidensya o mga saksi.',
    hearing_respondent: 'Gipatawag ka sa hearing sa Kaso No. {case_no} nga gipasaka ni {complainant} sa {hearing_date}, {hearing_time} sa {hearing_venue}. Ang dili pagtambong mahimong adunay katugbang nga lakang ubos sa Katarungang Pambarangay.',
    status_complainant: 'Update sa imong reklamo (Kaso No. {case_no}): {status}.{note}',
    status_respondent: 'Update sa Kaso No. {case_no} (reklamo ni {complainant}): {status}.{note}',
  },
};
const STATUS_WORDS = {
  en: { reported: 'report received', open: 'the case is open', 'under mediation': 'under mediation', resolved: 'resolved', dismissed: 'dismissed' },
  fil: { reported: 'natanggap ang ulat', open: 'bukas ang kaso', 'under mediation': 'nasa pamamagitan (mediation)', resolved: 'naayos na (resolved)', dismissed: 'ibinasura (dismissed)' },
  ceb: { reported: 'nadawat ang report', open: 'bukas ang kaso', 'under mediation': 'naa sa mediation', resolved: 'nasulbad na (resolved)', dismissed: 'gi-dismiss' },
};
const BLANKS = {
  en: { complainant: 'the complainant', respondent: 'the respondent', type: 'complaint', date: '(date)', time: '(time)' },
  fil: { complainant: 'ang nagrereklamo', respondent: 'ang inirereklamo', type: 'reklamo', date: '(petsa)', time: '(oras)' },
  ceb: { complainant: 'ang nagreklamo', respondent: 'ang gireklamo', type: 'reklamo', date: '(petsa)', time: '(oras)' },
};
const SUBJECTS = {
  en: { filed: 'Blotter case {case_no}', hearing: 'Hearing notice: case {case_no}', status: 'Update: case {case_no}' },
  fil: { filed: 'Kaso sa Blotter {case_no}', hearing: 'Abiso ng pagdinig: kaso {case_no}', status: 'Update: kaso {case_no}' },
  ceb: { filed: 'Kaso sa Blotter {case_no}', hearing: 'Pahibalo sa hearing: kaso {case_no}', status: 'Update: kaso {case_no}' },
};

const langOk = (l) => (LANGS[l] ? l : null);
const channelOk = (c) => (CHANNELS[c] ? c : 'both');
function channelFlags(channel) {
  const c = channelOk(channel);
  return { sms: c === 'both' || c === 'sms', email: c === 'both' || c === 'email' };
}

async function defaultLang() {
  const s = await u.getSettings();
  return langOk(s.default_lang || s.kp_lang) || 'en';
}
// Older saved Filipino texts (before languages) were stored as kp_msg_<key>, and started with "Brgy. {barangay}: ".
const tidy = (v) => String(v || '').replace(/^\s*Brgy\.?\s*\{barangay\}\s*:\s*/i, '');

// All texts: { en: {key: text}, fil: {...}, ceb: {...} } (saved wording, or the standard one).
async function templates() {
  const rows = await db.q("SELECT key, value FROM settings WHERE key LIKE 'kp_msg_%'");
  const saved = Object.fromEntries(rows.map((r) => [r.key.slice(7), r.value]));
  const out = {};
  for (const lang of Object.keys(LANGS)) {
    out[lang] = {};
    for (const k of KEYS) {
      const v = saved[`${lang}_${k}`] || (lang === 'fil' ? saved[k] : '');
      out[lang][k] = v && v.trim() ? tidy(v) : DEFAULTS[lang][k];
    }
  }
  return out;
}
const enabled = async () => ((await u.getSettings()).kp_notify || '1') === '1';

function fmtTime(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return t || '';
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

// The two parties with their contact details (typed on the case, or from their resident records).
// Only the resident linked on the case, or the number / email typed for that party. A name alone is never
// matched to a resident record (two people can have the same name), so nobody else gets the notice.
async function parties(inc) {
  return {
    complainant: { residentId: inc.complainant_resident_id || null, phone: inc.complainant_phone || '', email: inc.complainant_email || '', name: inc.complainant || '' },
    respondent: { residentId: inc.respondent_resident_id || null, phone: inc.respondent_phone || '', email: inc.respondent_email || '', name: inc.respondent || '' },
  };
}

// The text one party gets (also used for the preview on the Notice texts page).
function render(template, inc, settings, lang, note = '') {
  const l = langOk(lang) || 'en';
  const b = BLANKS[l] || BLANKS.en;
  const fill = {
    barangay: settings.barangay || '', case_no: inc.case_no || `#${inc.id}`, type: inc.type || b.type,
    complainant: inc.complainant || b.complainant, respondent: inc.respondent || b.respondent,
    hearing_date: inc.hearing_date ? u.fmtDate(inc.hearing_date) : b.date, hearing_time: fmtTime(inc.hearing_time) || b.time,
    hearing_venue: inc.hearing_venue || 'Barangay Hall', status: (STATUS_WORDS[l] || STATUS_WORDS.en)[inc.status] || inc.status || '',
    note: note ? ` ${note}` : '',
  };
  return String(template).replace(/\{(\w+)\}/g, (m, k) => (k in fill ? fill[k] : m));
}

// event: 'filed' | 'hearing' | 'status'. Returns a log line like "Notified complainant (text, email); respondent (text)".
async function send(inc, event, { note = '' } = {}) {
  if (!(await enabled()) || inc.notify_parties === false) return '';
  const lang = langOk(inc.notice_lang) || await defaultLang();
  const { sms, email } = channelFlags(inc.notify_channel);
  const t = (await templates())[lang];
  const subjMap = SUBJECTS[lang] || SUBJECTS.en;
  const settings = await u.getSettings();
  const who = await parties(inc);
  const notify = require('./notify');
  const parts = [];
  for (const side of ['complainant', 'respondent']) {
    const p = who[side];
    if (!p.residentId && !p.phone && !p.email) continue;
    const ways = await notify.person(p, { text: render(t[`${event}_${side}`], inc, settings, lang, note), subject: render(subjMap[event], inc, settings, lang), kind: 'kp', ref: 'incident:' + inc.id, sms, email, lang });
    parts.push(`${side} (${ways.length ? ways.join(', ') : 'no phone or email on record'})`);
  }
  const line = parts.length ? `Notified ${parts.join('; ')} in ${LANGS[lang]} [${CHANNELS[channelOk(inc.notify_channel)]}]` : 'No contact details for either party; nobody was notified';
  await db.ins('incident_logs', { incident_id: inc.id, action: `notice: ${EVENTS[event].toLowerCase()}`, note: line, username: 'system' });
  return line;
}

module.exports = { EVENTS, LANGS, CHANNELS, KEYS, DEFAULTS, templates, send, enabled, parties, render, defaultLang, langOk, channelOk, channelFlags };