// Formal, personal messages: "Good day, Ana Santos. … Thank you." (English / Filipino / Cebuano), and
// one text per mobile number. When several residents share a number (a family phone), that one text names
// all of them, so nobody gets duplicates and everyone knows it is for them.
const db = require('../db');

const DEFAULT_LANG = 'en';
const LANGS = ['en', 'fil', 'ceb'];
const LANG_LABELS = {
  en: 'English',
  fil: 'Tagalog (Filipino)',
  ceb: 'Bisaya (Cebuano)',
};
const W = {
  en: { hi: 'Good day', and: 'and', thanks: 'Thank you.', dear: 'Dear', regards: 'Respectfully,' },
  fil: { hi: 'Magandang araw', and: 'at', thanks: 'Salamat po.', dear: 'Mahal na', regards: 'Lubos na gumagalang,' },
  ceb: { hi: 'Maayong adlaw', and: 'ug', thanks: 'Salamat.', dear: 'Minahal nga', regards: 'Matinahuron,' },
};
const GROUP = {
  en: 'Residents of Barangay',
  fil: 'mga Residente ng Barangay',
  ceb: 'mga Residente sa Barangay',
};

const langOf = (l) => (LANGS.includes(l) ? l : DEFAULT_LANG);
const defaultLang = (settings) => langOf(settings && (settings.default_lang || settings.kp_lang));

// "Ana Santos", "Ana Santos and Ben Santos", "Ana, Ben and Carlo Santos"
function names(list, lang) {
  const n = [...new Set((list || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!n.length) return '';
  if (n.length === 1) return n[0];
  return `${n.slice(0, -1).join(', ')} ${W[langOf(lang)].and} ${n[n.length - 1]}`;
}
const shortName = (r) => [r.first_name, r.last_name].filter(Boolean).join(' ').trim();

// Text message: greeting + message + thanks (the barangay prefix "Brgy …:" is added when it is sent).
function sms(text, who, lang) {
  const w = W[langOf(lang)];
  const body = String(text || '').trim();
  const n = names([].concat(who || []), lang);
  if (!body || new RegExp(`^(${W.fil.hi}|${W.en.hi}|${W.ceb.hi}|Hi\\b|Dear\\b)`, 'i').test(body)) return body;
  const end = /[.!?]$/.test(body) ? '' : '.';
  const thanks = new RegExp(`(${W.fil.thanks}|${W.en.thanks}|${W.ceb.thanks}|salamat|thank you)[.!]?$`, 'i').test(body) ? '' : ` ${w.thanks}`;
  return n ? `${w.hi}, ${n}. ${body}${end}${thanks}` : `${w.hi}! ${body}${end}${thanks}`;
}

// Email: "Dear …," + message + "Respectfully, / Office of the Punong Barangay / Barangay …"
function email(text, who, lang, settings) {
  const w = W[langOf(lang)];
  const n = names([].concat(who || []), lang);
  const top = n ? `${w.dear} ${n},\n\n` : '';
  const sign = `\n\n${w.regards}\nOffice of the Punong Barangay\nBarangay ${(settings && settings.barangay) || ''}`;
  return `${top}${String(text || '').trim()}${sign}`;
}

// Email to many (blind copies): "Dear Residents of Barangay …," + message + "Respectfully, …"
function emailGroup(text, lang, settings) {
  const l = langOf(lang);
  return email(text, `${GROUP[l]} ${(settings && settings.barangay) || ''}`.trim(), l, settings);
}

// Typed numbers -> who they belong to (residents with that number; a number nobody has stays nameless).
async function rowsForNumbers(numbers) {
  const sms = require('./sms');
  const list = [...new Set((numbers || []).map(sms.normalize).filter(Boolean))];
  if (!list.length) return [];
  const digits = list.map((n) => n.slice(-10));
  const found = await db.q(`SELECT id, first_name, last_name, phone FROM residents WHERE status <> 'archived'
    AND right(regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g'), 10) = ANY($1::text[])`, [digits]);
  const out = [];
  for (const n of list) {
    const people = found.filter((r) => sms.normalize(r.phone) === n);
    if (people.length) out.push(...people); else out.push({ id: null, first_name: '', last_name: '', phone: n });
  }
  return out;
}

// Rows of residents (id, first_name, last_name, phone) -> one entry per mobile number.
function byNumber(rows) {
  const sms = require('./sms');
  const map = new Map();
  for (const r of rows || []) {
    const n = sms.normalize(r.phone);
    if (!n) continue;
    if (!map.has(n)) map.set(n, { number: n, people: [] });
    map.get(n).people.push(r);
  }
  return [...map.values()];
}

// Sends one personal text per number (shared numbers: one text naming everyone on it). The first batch goes
// out now; the rest keep sending in the background. Returns { total, sent, queued, shared }.
let draining = false;
async function drain() {
  if (draining) return;
  draining = true;
  try {
    const sms = require('./sms');
    for (let i = 0; i < 400; i++) {
      const left = (await db.one('SELECT count(*)::int n FROM sms_queue WHERE done_at IS NULL AND last_error IS NULL')).n;
      if (!left) break;
      const out = await sms.run();
      if (!out.length || out.some((x) => x.error)) break;
    }
  } catch (e) {
    console.error('Personal texts: ' + e.message);
  } finally {
    draining = false;
  }
}

async function sendPersonal({ rows, text, lang, kind = 'manual', ref = null, userId = null, deferDelivery = false }) {
  const sms = require('./sms');
  if (!(await sms.config())) return { total: 0, sent: 0, queued: 0, shared: 0, error: 'Text messages are not connected yet.' };
  const groups = byNumber(rows);
  let shared = 0;
  for (const g of groups) {
    if (g.people.length > 1) shared++;
    await sms.queue({
      text: sms_(text, g.people.map(shortName).filter(Boolean), lang), recipients: [g.number], kind, ref, userId, sendNow: false,
      residentId: g.people.length === 1 && g.people[0].id ? g.people[0].id : null,
    });
  }
  if (deferDelivery) return { total: groups.length, sent: 0, queued: groups.length, shared };
  const first = await sms.run();
  const sentNow = first.reduce((n, x) => n + (x.sent || 0), 0);
  setImmediate(() => { drain(); });
  return { total: groups.length, sent: sentNow, queued: Math.max(0, groups.length - sentNow), shared };
}

const sms_ = sms;
const summary = (r) => (r.error ? r.error : `Personal text to ${r.total} number(s)${r.shared ? ` (${r.shared} shared by more than one resident, sent once naming each)` : ''}: ${r.sent} sent now${r.queued ? `, ${r.queued} sending in the background` : ''}.`);

module.exports = { DEFAULT_LANG, LANGS, LANG_LABELS, W, GROUP, names, shortName, sms, email, emailGroup, rowsForNumbers, byNumber, sendPersonal, summary, langOf, defaultLang };