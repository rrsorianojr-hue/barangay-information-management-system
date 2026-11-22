// Extra resident information defined by administrators (e.g. weight, blood type).
// Values are kept per resident in residents.extra as JSON: { "<field id>": value }.
const db = require('../db');
const u = require('./util');

const TYPES = { text: 'Text', number: 'Number', date: 'Date', select: 'Choice list', yesno: 'Yes / No' };
// Field groups (the admin page saves fields in "general"; kept so saving never fails).
const GROUPS = { general: 'General' };

const parseOptions = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
const decorate = (f) => ({ ...f, key: 'x' + f.id, optionList: parseOptions(f.options) });

const all = async () => (await db.q('SELECT * FROM resident_fields ORDER BY sort, id')).map(decorate);
const active = async () => (await all()).filter((f) => f.active);

const extraOf = (r) => { try { return JSON.parse((r && r.extra) || '{}') || {}; } catch (e) { return {}; } };

// Reads the extra fields from a submitted form, keeping values of hidden (inactive) fields.
function fromForm(fields, body, existing) {
  const out = { ...existing };
  for (const f of fields) {
    const raw = body[f.key];
    if (raw === undefined && f.type !== 'yesno') continue;
    let v = String(raw == null ? '' : raw).trim();
    if (f.type === 'number') { const n = parseFloat(v); v = Number.isFinite(n) ? String(n) : ''; }
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) v = '';
    if (f.type === 'select' && !f.optionList.includes(v)) v = '';
    if (f.type === 'yesno') v = ['Yes', 'No'].includes(v) ? v : '';
    if (v) out[f.id] = v.slice(0, 500); else delete out[f.id];
  }
  return out;
}

// How a value is shown on screen and on printouts.
function display(f, v) {
  if (v == null || v === '') return '';
  if (f.type === 'date') return u.fmtDate(v);
  return f.unit ? `${v} ${f.unit}` : String(v);
}

module.exports = { TYPES, GROUPS, all, active, extraOf, fromForm, display, parseOptions };
