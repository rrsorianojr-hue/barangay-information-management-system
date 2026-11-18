const crypto = require('crypto');
const db = require('../db');

const TZ = 'Asia/Manila';

class UserError extends Error {}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const clean = (v) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};
const toInt = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};
const toNum = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });

function fmtDate(d, withTime) {
  if (!d) return '';
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) d = new Date(d + 'T00:00:00+08:00');
  const date = new Date(d);
  if (isNaN(date)) return String(d);
  const opts = { timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric' };
  if (withTime) Object.assign(opts, { month: 'short', hour: 'numeric', minute: '2-digit' });
  return date.toLocaleString('en-PH', opts);
}

function ageParts(birthdate) {
  if (!birthdate) return null;
  let bStr = birthdate;
  if (birthdate instanceof Date && !Number.isNaN(birthdate.getTime())) {
    bStr = birthdate.toISOString().slice(0, 10);
  }
  if (typeof bStr !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(bStr)) return null;
  const [y, m, d] = bStr.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = today().split('-').map(Number);

  let years = ty - y;
  let months = tm - m;
  if (td < d) months--;
  if (months < 0) {
    years--;
    months += 12;
  }
  if (years < 0) return null;
  return {
    years,
    months,
    totalMonths: years * 12 + months,
  };
}

function age(birthdate) {
  const p = ageParts(birthdate);
  return p ? p.years : '';
}

function ageMonths(birthdate) {
  const p = ageParts(birthdate);
  return p ? p.totalMonths : '';
}

function ageDetailed(birthdate, mode = 'years') {
  const p = ageParts(birthdate);
  if (!p) return '';
  if (mode === 'months') {
    return `${p.totalMonths} mo${p.totalMonths === 1 ? '' : 's'}`;
  }
  if (mode === 'ym' || mode === 'years_months') {
    if (p.years === 0) return `${p.months} mo${p.months === 1 ? '' : 's'}`;
    if (p.months === 0) return `${p.years} yr${p.years === 1 ? '' : 's'}`;
    return `${p.years} yr${p.years === 1 ? '' : 's'}, ${p.months} mo${p.months === 1 ? '' : 's'}`;
  }
  return p.years;
}

const fullName = (r) =>
  r ? [r.first_name, r.middle_name, r.last_name, r.suffix].filter(Boolean).join(' ') : '';

// RA 10173 Data Privacy PII Masking Helpers
function maskName(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => (part.length <= 2 ? part[0] + '*' : part[0] + '*'.repeat(Math.min(part.length - 1, 5))))
    .join(' ');
}

function maskPhone(phone) {
  const s = String(phone || '').replace(/\s+/g, '');
  if (!s) return '';
  if (s.length <= 4) return '****';
  return s.slice(0, 4) + '****' + s.slice(-2);
}

function maskEmail(email) {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 1) return s ? '***' : '';
  return s[0] + '***' + s.slice(at);
}

// Tamper-evident verification code for QR-coded certificates & permits
function signVerifyCode(kind, id, controlNo) {
  const secret = process.env.SESSION_SECRET || 'barangay-ims-verify-key';
  return crypto
    .createHmac('sha256', secret)
    .update(`${kind}:${id}:${controlNo || ''}`)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
}

const BADGE = {
  active: 'success', approved: 'success', resolved: 'success', settled: 'success', released: 'primary', pending: 'warning',
  open: 'danger', 'under mediation': 'info', 'cfa issued': 'dark', rejected: 'secondary', dismissed: 'secondary',
  expired: 'secondary', revoked: 'dark', archived: 'secondary', reported: 'warning', deceased: 'dark', transferred: 'secondary',
  received: 'warning', 'in progress': 'info', closed: 'secondary', referred: 'info',
  Ongoing: 'primary', Planned: 'secondary', Completed: 'success',
  recovered: 'success', 'under treatment': 'warning', monitoring: 'info',
};
const badge = (s) => `<span class="badge text-bg-${BADGE[s] || 'secondary'}">${esc(s)}</span>`;

function flash(req, type, message) {
  req.session.flash = { type, message };
}

async function audit(req, action, entity, entityId, detail) {
  await db.ins('audit_log', {
    username: req.user ? req.user.username : 'system',
    action,
    entity,
    entity_id: entityId || null,
    detail: detail || null,
  });
}

async function notifyResident(residentId, message) {
  if (!residentId) return;
  const users = await db.q("SELECT id FROM users WHERE resident_id=$1 AND role='resident'", [residentId]);
  for (const u of users) await db.ins('notifications', { user_id: u.id, message });
}

let settingsCache = null;
async function getSettings() {
  if (!settingsCache) {
    settingsCache = {};
    for (const r of await db.q("SELECT key, value FROM settings WHERE key NOT LIKE '\\_%'")) settingsCache[r.key] = r.value || '';
  }
  return settingsCache;
}
const clearSettingsCache = () => { settingsCache = null; };

// Access control (RBAC)
const requireLogin = (req, res, next) => (req.user ? next() : res.redirect('/login'));
const requireStaff = (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role === 'resident') return res.redirect('/portal');
  next();
};
const requireAdmin = (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role !== 'admin') return res.status(403).render('error', { title: 'Not allowed', message: 'Only administrators can open this page.' });
  next();
};
const requireResident = (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role !== 'resident') return res.redirect('/dashboard');
  next();
};

const PERMISSION_MODULES = [
  { key: 'residents', label: 'Residents (Add, Edit, Verify, Merge)' },
  { key: 'households', label: 'Households & Families' },
  { key: 'incidents', label: 'Katarungang Pambarangay & Blotter' },
  { key: 'services', label: 'Documents, Requests & Permits' },
  { key: 'concerns', label: 'Community Concerns & Resident Feedback' },
  { key: 'health', label: 'Confidential Health & Disease Cases (BHW / Focal)' },
  { key: 'inventory', label: 'Barangay Supplies, Gadgets & Equipment Inventory' },
  { key: 'cms', label: 'Website Content & Announcements' },
];

function parsePermissions(raw) {
  if (raw == null) return null;
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  if (typeof raw === 'object') {
    return Object.entries(raw).filter(([, v]) => Boolean(v)).map(([k]) => k.trim());
  }
  const str = String(raw).trim();
  if (!str) return [];
  if (str.startsWith('[') || str.startsWith('{')) {
    try {
      return parsePermissions(JSON.parse(str));
    } catch (e) { /* fall back to CSV */ }
  }
  return str.split(',').map((s) => s.trim()).filter(Boolean);
}

function canEditModule(user, moduleKey) {
  if (!user || user.role === 'resident') return false;
  if (user.role === 'admin') return true;
  const list = parsePermissions(user.permissions);
  if (list === null) return true;
  return list.includes(moduleKey);
}

function canAccessSensitiveModule(user, moduleKey) {
  if (!user || user.role === 'resident') return false;
  if (user.role === 'admin') return true;
  const list = parsePermissions(user.permissions);
  if (list === null) return true;
  return list.includes(moduleKey);
}

const MODULE_DENIED = 'Your role does not have permission to access or edit this section. Ask an administrator to update your permissions under Users.';

const requireModule = (moduleKey) => (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role === 'resident') return res.redirect('/portal');
  if (!canEditModule(req.user, moduleKey)) {
    return res.status(403).render('error', { title: 'Access Restricted', message: MODULE_DENIED });
  }
  next();
};

function canEditSitio(user, sitioId) {
  if (!user || user.role === 'resident') return false;
  if (user.role === 'admin' || user.sitio_ids == null) return true;
  return String(user.sitio_ids).split(',').map(Number).filter(Boolean).includes(Number(sitioId));
}
const SITIO_DENIED = 'You are not assigned to edit records in this sitio. Ask an administrator to assign it to you under Users.';

function sanitizeHtml(html) {
  return String(html || '')
    .replace(/<\s*(script|style|iframe|object|embed|form|link|meta)[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')?\s*javascript:[^"'>\s]*("|')?/gi, '');
}

function fill(body, data) {
  return String(body || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in data ? esc(data[k]) : m));
}

module.exports = {
  esc, clean, toInt, toNum, today, fmtDate, age, ageParts, ageMonths, ageDetailed, fullName,
  maskName, maskPhone, maskEmail, signVerifyCode,
  flash, audit, notifyResident,
  getSettings, clearSettingsCache, requireLogin, requireStaff, requireAdmin, requireResident,
  sanitizeHtml, fill, badge, UserError, canEditSitio, SITIO_DENIED,
  PERMISSION_MODULES, parsePermissions, canEditModule, canAccessSensitiveModule, requireModule, MODULE_DENIED,
};