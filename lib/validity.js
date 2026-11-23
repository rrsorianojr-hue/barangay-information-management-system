// Validity of issued documents and Barangay IDs: "valid until" dates and status (valid / expired / revoked).
const u = require('./util');

const UNITS = { none: 'No expiry', days: 'Days', weeks: 'Weeks', months: 'Months', years: 'Years', pick: 'Pick a date when issuing' };

// dateStr (YYYY-MM-DD) + n units, as YYYY-MM-DD. Month/year steps keep the day (Jan 31 + 1 month = Feb 28/29).
function addPeriod(dateStr, value, unit) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  if (!n || !['days', 'weeks', 'months', 'years'].includes(unit)) return null;
  const [y, m, d] = String(dateStr || u.today()).slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (unit === 'days') dt.setUTCDate(dt.getUTCDate() + n);
  if (unit === 'weeks') dt.setUTCDate(dt.getUTCDate() + n * 7);
  if (unit === 'months' || unit === 'years') {
    const months = unit === 'years' ? n * 12 : n;
    const target = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + months, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(d, lastDay));
    return target.toISOString().slice(0, 10);
  }
  return dt.toISOString().slice(0, 10);
}

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

// The template's validity setting.
const templateValidity = (t) => ({
  value: Math.max(0, Number(t && t.validity_value) || 0),
  unit: UNITS[t && t.validity_unit] ? t.validity_unit : 'none',
});

// "Valid until" for a document issued today (or on issuedOn) from its template; a picked date wins.
function validUntilFor(template, issuedOn, picked) {
  if (isDate(picked)) return picked;
  const v = templateValidity(template);
  if (v.unit === 'none' || v.unit === 'pick') return null;
  return addPeriod(issuedOn || u.today(), v.value, v.unit);
}

// Status shown on the verification page and in lists.
function statusOf({ validUntil, revoked, inactiveReason } = {}) {
  if (revoked) return { state: 'revoked', label: 'Revoked / cancelled', valid: false };
  if (inactiveReason) return { state: 'inactive', label: inactiveReason, valid: false };
  if (isDate(validUntil) && validUntil < u.today()) return { state: 'expired', label: `Expired on ${u.fmtDate(validUntil)}`, valid: false };
  if (isDate(validUntil)) return { state: 'valid', label: `Valid until ${u.fmtDate(validUntil)}`, valid: true };
  return { state: 'valid', label: 'Valid (no expiry date)', valid: true };
}

// Barangay ID validity from Settings (default 3 years).
function idValidity(settings) {
  const value = Number(settings && settings.id_validity_value) || 3;
  const unit = UNITS[settings && settings.id_validity_unit] && !['none', 'pick'].includes(settings.id_validity_unit) ? settings.id_validity_unit : 'years';
  return { value, unit };
}

module.exports = { UNITS, addPeriod, isDate, templateValidity, validUntilFor, statusOf, idValidity };
