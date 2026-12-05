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

const flag = (value) => ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());

// Classification and ID issuance are separate. A hidden or omitted field does not erase a recorded ID.
function classificationExtras(body, resident, existing) {
  const result = { ...existing };
  const assign = (name, key, allowed) => {
    if (!allowed || !Object.hasOwn(body, name)) return;
    const value = u.clean(body[name]);
    if (value) result[key] = value.slice(0, name === 'disability_information' ? 300 : 100);
    else delete result[key];
  };
  if (Object.hasOwn(body, 'is_osy')) {
    if (flag(body.is_osy)) result._is_osy = true;
    else delete result._is_osy;
  }
  assign('pwd_id_no', '_pwd_id_no', resident.is_pwd || result._pwd_id_no);
  assign('disability_information', '_disability_information', resident.is_pwd || result._disability_information);
  assign('four_ps_hh_no', '_four_ps_hh_no', resident.is_4ps || result._four_ps_hh_no);
  assign('senior_id_no', '_senior_id_no', result._senior_id_no || (resident.birthdate && u.age(resident.birthdate) >= 60));
  return result;
}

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

/**
 * Validate a resident field value against its field definition.
 * Returns { valid: boolean, message?: string, value?: any }
 */
const validateFieldValue = (f, v) => {
  if (v == null || v === '') {
    // Empty values are valid if the field is not required
    // (required-ness is admin-defined; here we just do basic type checking)
    return { valid: true };
  }

  switch (f.type) {
    case 'text':
    case 'textarea':
      if (typeof v !== 'string') return { valid: false, message: 'Must be text' };
      if (f.maxLength && v.length > f.maxLength) {
        return { valid: false, message: `Maximum ${f.maxLength} characters` };
      }
      return { valid: true };

    case 'number':
      if (typeof v !== 'number' && isNaN(Number(v))) {
        return { valid: false, message: 'Must be a number' };
      }
      if (f.min !== undefined && Number(v) < f.min) {
        return { valid: false, message: `Minimum ${f.min}` };
      }
      if (f.max !== undefined && Number(v) > f.max) {
        return { valid: false, message: `Maximum ${f.max}` };
      }
      return { valid: true };

    case 'date':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) {
        return { valid: false, message: 'Must be YYYY-MM-DD format' };
      }
      const d = new Date(v);
      if (isNaN(d)) return { valid: false, message: 'Invalid date' };
      if (f.min && new Date(v) < new Date(f.min)) {
        return { valid: false, message: `Date must be on or after ${f.min}` };
      }
      if (f.max && new Date(v) > new Date(f.max)) {
        return { valid: false, message: `Date must be on or before ${f.max}` };
      }
      return { valid: true };

    case 'select':
      if (!f.optionList || f.optionList.includes(String(v))) {
        return { valid: true };
      }
      return { valid: false, message: `Choose from: ${f.optionList.join(', ')}` };

    case 'yesno':
      if (['Yes', 'No'].includes(String(v))) return { valid: true };
      return { valid: false, message: 'Must be Yes or No' };

    default:
      return { valid: true };
  }
};

module.exports = { TYPES, GROUPS, all, active, extraOf, flag, classificationExtras, fromForm, display, parseOptions, validateFieldValue };
