const db = require('../db');

const TZ = 'Asia/Manila';

// An error whose message is safe to show to the person using the site.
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

function age(birthdate) {
  if (!birthdate || !/^\d{4}-\d{2}-\d{2}$/.test(birthdate)) return '';
  const [y, m, d] = birthdate.split('-').map(Number);
  const [ty, tm, td] = today().split('-').map(Number);
  let a = ty - y;
  if (tm < m || (tm === m && td < d)) a--;
  return a < 0 ? '' : a;
}

const fullName = (r) =>
  r ? [r.first_name, r.middle_name, r.last_name, r.suffix].filter(Boolean).join(' ') : '';

const BADGE = {
  active: 'success', approved: 'success', resolved: 'success', released: 'primary', pending: 'warning',
  open: 'danger', 'under mediation': 'info', rejected: 'secondary', dismissed: 'secondary',
  expired: 'secondary', revoked: 'dark', archived: 'secondary', reported: 'warning', deceased: 'dark', transferred: 'secondary',
  received: 'warning', 'in progress': 'info', closed: 'secondary',
  Ongoing: 'primary', Planned: 'secondary', Completed: 'success',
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

// Access control middleware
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

// Module permission check (e.g. requireEdit('residents'))
function canEditModule(user, moduleKey) {
  if (!user || user.role === 'resident') return false;
  if (user.role === 'admin') return true;
  let perms = {};
  try { perms = typeof user.permissions === 'object' && user.permissions !== null ? user.permissions : JSON.parse(user.permissions || '{}'); } catch(e) {}
  return perms[moduleKey] !== false; // defaults to true unless explicitly disabled
}

function requireEdit(moduleKey) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/login');
    if (req.user.role === 'resident') return res.redirect('/portal');
    if (req.user.role === 'admin' || canEditModule(req.user, moduleKey)) return next();
    flash(req, 'danger', `Your role (${req.user.role}) does not have permission to edit ${moduleKey}. Contact an administrator.`);
    res.redirect(req.get('referer') || '/dashboard');
  };
}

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
  esc, clean, toInt, toNum, today, fmtDate, age, fullName, flash, audit, notifyResident,
  getSettings, clearSettingsCache, requireLogin, requireStaff, requireAdmin, requireResident,
  canEditModule, requireEdit, sanitizeHtml, fill, badge, UserError, canEditSitio, SITIO_DENIED,
};