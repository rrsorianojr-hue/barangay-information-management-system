const crypto = require('crypto');
const QRCode = require('qrcode');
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

// Tamper-evident "secret code" for QR-coded certificates, permits, Barangay IDs and attendance.
// It is made with the server's private key, so it cannot be guessed from the record number.
const LEGACY_VERIFY_KEY = 'barangay-ims-verify-key';
let verifySecret = process.env.SESSION_SECRET || '';
function setVerifySecret(s) { if (s) verifySecret = String(s); }
const hmac12 = (secret, kind, id, controlNo) => crypto
  .createHmac('sha256', secret)
  .update(`${kind}:${id}:${controlNo || ''}`)
  .digest('hex')
  .slice(0, 12)
  .toUpperCase();
function signVerifyCode(kind, id, controlNo) {
  return hmac12(verifySecret || LEGACY_VERIFY_KEY, kind, id, controlNo);
}
// The secret code as people read it: ABCD-EF12-3456. Typing accepts any spacing, dashes or case.
const fmtSecret = (sig) => String(sig || '').replace(/(.{4})(?=.)/g, '$1-');
const normSecret = (s) => String(s || '').toUpperCase().replace(/[^0-9A-F]/g, '');
// 'ok' (current code), 'legacy' (code printed before the private key was used), or false.
function checkVerifyCode(kind, id, controlNo, typed) {
  const t = normSecret(typed);
  if (!t) return false;
  if (t === signVerifyCode(kind, id, controlNo)) return 'ok';
  if (verifySecret && t === hmac12(LEGACY_VERIFY_KEY, kind, id, controlNo)) return 'legacy';
  return false;
}

// Offline PNG Data URI QR Code generator (no external QR API dependency)
async function qrDataUrl(text, opts = {}) {
  try {
    return await QRCode.toDataURL(String(text || ''), {
      width: opts.width || 240,
      margin: opts.margin !== undefined ? opts.margin : 1,
      errorCorrectionLevel: opts.errorCorrectionLevel || 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });
  } catch (e) {
    const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#fff" stroke="#0f172a"/><text x="60" y="64" font-size="11" text-anchor="middle" fill="#0f172a">QR CODE</text></svg>`;
    return 'data:image/svg+xml;base64,' + Buffer.from(fallbackSvg).toString('base64');
  }
}

// Standardized Resident ID / Digital Pass QR Code generator
async function generateResidentQrDataUrl(resident, baseUrl = '', opts = {}) {
  const idCode = (resident && (resident.barangay_id_no || resident.resident_code))
    || `BRGY-ID-${String((resident && resident.id) || 0).padStart(6, '0')}`;
  const sig = resident && resident.id ? signVerifyCode('resident', resident.id, idCode) : '';
  const prefix = String(baseUrl || '').replace(/\/+$/, '');
  const verifyUrl = `${prefix}/verify?id=${encodeURIComponent(idCode)}&no=${encodeURIComponent(idCode)}${sig ? `&sig=${encodeURIComponent(sig)}` : ''}`;
  return qrDataUrl(verifyUrl, {
    width: opts.width || 260,
    margin: opts.margin !== undefined ? opts.margin : 1,
    errorCorrectionLevel: opts.errorCorrectionLevel || 'H',
  });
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

function pickLangText(msg, lang) {
  if (msg && typeof msg === 'object') {
    return String(msg[lang] || msg.en || msg.fil || msg.ceb || '').trim();
  }
  return String(msg || '').trim();
}

async function notifyResident(residentId, message, opts = {}) {
  if (!residentId) return;
  const settings = await getSettings();
  const greet = require('./greet');
  const lang = greet.langOf(opts.lang || settings.default_lang || settings.kp_lang);
  const text = pickLangText(message, lang);
  if (!text) return;

  const users = await db.q("SELECT id FROM users WHERE resident_id=$1 AND role='resident'", [residentId]);
  for (const u of users) await db.ins('notifications', { user_id: u.id, message: text });
  // Also by text message when "Text residents about request updates" is on.
  await require('./sms').notifyResident(residentId, text, { lang }).catch(() => {});
  // And by email (from the Gmail of the resident's sitio) when "Email residents about updates" is on.
  try {
    if (settings.email_notify_requests === '1') {
      const r = await db.one('SELECT first_name, last_name, email, sitio_id FROM residents WHERE id=$1', [residentId]);
      if (r && r.email) {
        const subjPrefix = { en: 'Update from Barangay', fil: 'Update mula sa Barangay', ceb: 'Update gikan sa Barangay' }[lang] || 'Update from Barangay';
        await require('./notify').emailOne({
          email: r.email,
          sitioId: r.sitio_id,
          subject: `${subjPrefix} ${settings.barangay || ''}`.trim(),
          text,
          source: 'notice',
          residentId,
          name: greet.shortName(r),
          lang,
        });
      }
    }
  } catch (e) { console.error('Email notice: ' + e.message); }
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
  { key: 'residents', label: 'Residents Directory & Profiles' },
  { key: 'pending_residents', label: 'New Resident Registration Approvals' },
  { key: 'households', label: 'Households & Multi-Family Links' },
  { key: 'documents', label: 'Issued Certificates & Barangay IDs' },
  { key: 'requests', label: 'Pending Document Requests' },
  { key: 'permits', label: 'Business & Barangay Permits' },
  { key: 'incidents', label: 'Barangay Blotter & KP Forms' },
  { key: 'health', label: 'Confidential Health Registry' },
  { key: 'inventory', label: 'Supplies & Equipment Inventory' },
  { key: 'events', label: 'Events & Attendance' },
  { key: 'events_all_sitios', label: 'Events: Scan & Record Attendance Across Any Sitio' },
  { key: 'messages', label: 'Text & Email Messages (Send to Residents)' },
  { key: 'schedules', label: 'Scheduled & Recurring Messages' },
  { key: 'inbox', label: 'SMS & Email Inbox (Read & Reply)' },
  { key: 'concerns', label: 'Community Concerns & Feedback' },
  { key: 'printing', label: 'Centralized Printing & Reports' },
  { key: 'cms', label: 'Website & Announcements CMS' },
  { key: 'committees', label: 'Committees & Organizational Charts' },
  { key: 'resident_fields', label: 'Custom Resident Fields, Sectors & Orgs' },
  { key: 'audit', label: 'System Audit Trail & Activity Logs' },
];

// Parses granular permission matrix { subsection: { view, edit, print } } or legacy array
function parsePermissionMatrix(raw) {
  if (raw == null) return null; // null = unrestricted
  if (Array.isArray(raw)) {
    const out = {};
    for (const k of raw) out[String(k).trim()] = { view: true, edit: true, print: true };
    return out;
  }
  if (typeof raw === 'object') return raw;
  const str = String(raw).trim();
  if (!str) return {};
  if (str.startsWith('[') || str.startsWith('{')) {
    try {
      return parsePermissionMatrix(JSON.parse(str));
    } catch (e) { /* fall back to CSV */ }
  }
  const out = {};
  for (const k of str.split(',').map((s) => s.trim()).filter(Boolean)) {
    out[k] = { view: true, edit: true, print: true };
  }
  return out;
}

function parsePermissions(raw) {
  const matrix = parsePermissionMatrix(raw);
  if (matrix === null) return null;
  return Object.entries(matrix)
    .filter(([, v]) => v && (v.view || v.edit || v.print))
    .map(([k]) => k);
}

// Legacy module alias map so older route checks ('services') map cleanly to new subsections
const LEGACY_ALIASES = {
  services: ['documents', 'requests', 'permits'],
};

function hasSubsectionAction(user, moduleKey, action = 'edit') {
  if (!user || user.role === 'resident') return false;
  if (user.role === 'admin') return true;
  // Community concerns are strictly Admin-only
  if (moduleKey === 'concerns') return false;

  const matrix = parsePermissionMatrix(user.permissions);
  if (matrix === null) return true;

  const keysToCheck = LEGACY_ALIASES[moduleKey] || [moduleKey];
  for (const k of keysToCheck) {
    const entry = matrix[k];
    if (!entry) continue;
    if (action === 'view') {
      if (entry.view || entry.edit || entry.print) return true;
    } else if (action === 'edit') {
      if (entry.edit) return true;
    } else if (action === 'print') {
      if (entry.print) return true;
    }
  }
  return false;
}

function canViewModule(user, moduleKey) {
  return hasSubsectionAction(user, moduleKey, 'view');
}

function canEditModule(user, moduleKey) {
  return hasSubsectionAction(user, moduleKey, 'edit');
}

function canScanAllSitios(user) {
  if (!user || user.role === 'resident') return false;
  if (user.role === 'admin') return true;
  if (getUserSitioIds(user) === null) return true;
  return hasSubsectionAction(user, 'events_all_sitios', 'view');
}

function canPrintModule(user, moduleKey) {
  return hasSubsectionAction(user, moduleKey, 'print');
}

function canAccessSensitiveModule(user, moduleKey) {
  return hasSubsectionAction(user, moduleKey, 'view');
}

const MODULE_DENIED = 'Your role does not have permission for this action or sub-section. Ask an administrator to update your permissions under Users.';

const requireModule = (moduleKey, action = 'edit') => (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role === 'resident') return res.redirect('/portal');
  if (!hasSubsectionAction(req.user, moduleKey, action)) {
    return res.status(403).render('error', { title: 'Access Restricted', message: MODULE_DENIED });
  }
  next();
};

// Central access guard for staff accounts with limited permissions. Each staff page is
// mapped to a permission module; opening a page needs "view", saving needs "edit", and
// print/export pages need "print". Admins and unrestricted staff pass straight through.
const PAGE_MODULES = [
  [/^\/print-report\/health/, 'health', 'print'],
  [/^\/print-report\/inventory/, 'inventory', 'print'],
  [/^\/(print-report|residents\/print|residents\/form-fill|forms\/autofill)(\/|$)/, ['printing', 'residents'], 'print'],
  [/^\/residents\/\d+\/barangay-id/, ['printing', 'documents', 'residents'], 'print'],
  [/^\/residents\/export/, ['printing', 'residents'], 'print'],
  [/^\/templates(\/|$)/, 'documents'],
  [/^\/forms-library\/layout\/\d+\/print/, ['documents', 'printing'], 'print'],
  [/^\/forms-library(\/|$)/, 'documents'],
  [/^\/events(\/|$)/, 'events'],
  [/^\/documents\/\d+\/print/, 'documents', 'print'],
  [/^\/documents(\/|$)/, 'documents'],
  [/^\/requests(\/|$)/, 'requests'],
  [/^\/permits\/\d+\/print/, 'permits', 'print'],
  [/^\/permits(\/|$)/, 'permits'],
  [/^\/(barangay-forms|incidents\/\d+\/kp)(\/|$)/, 'incidents', 'print'],
  [/^\/health(\/|$)/, 'health'],
  [/^\/inventory(\/|$)/, 'inventory'],
  [/^\/concerns(\/|$)/, 'concerns'],
  [/^\/website(\/|$)/, 'cms'],
  [/^\/(committees|org-charts)(\/|$)/, ['committees', 'cms']],
  [/^\/inbox(\/|$)/, 'inbox'],
  [/^\/schedules(\/|$)/, ['schedules', 'messages']],
  [/^\/(resident-fields|resident-orgs)(\/|$)/, 'resident_fields'],
  [/^\/audit(\/|$)/, 'audit'],
  [/^\/residents\/\d+\/approve/, 'pending_residents', 'edit'],
  [/^\/residents\/\d+\/flag-transfer/, ['residents', 'households'], 'view'],
  [/^\/residents\/(new|import)(\/|$)/, 'residents', 'edit'],
  [/^\/residents\/\d+\/edit/, 'residents', 'edit'],
  [/^\/residents(\/|$)/, (req) => (req.method === 'GET' ? ['residents', 'pending_residents'] : 'residents')],
  [/^\/households\/\d+\/edit/, 'households', 'edit'],
  [/^\/households(\/|$)/, 'households'],
  [/^\/sitios(\/|$)/, (req) => (req.method === 'GET' ? ['residents', 'households'] : 'residents')],
  [/^\/incidents\/\d+\/(print|service\/\d+\/return)(\/|$)/, 'incidents', 'print'],
  [/^\/bdrrmc\/.*print(\/|$)/, 'bdrrmc', 'print'],
  [/^\/bdrrmc(\/|$)/, 'bdrrmc'],
  [/^\/incidents(\/|$)/, 'incidents'],
];

function moduleGuard(req, res, next) {
  const user = req.user;
  if (!user || user.role !== 'staff' || parsePermissionMatrix(user.permissions) === null) return next();
  const hit = PAGE_MODULES.find(([re]) => re.test(req.path));
  if (!hit) return next();
  const [, modSpec, forced] = hit;
  const mods = typeof modSpec === 'function' ? modSpec(req) : modSpec;
  const action = forced || (req.method === 'GET' || req.method === 'HEAD' ? 'view' : 'edit');
  // AI helper calls made from a print page only need view access to that page.
  const aiHelper = req.method === 'POST' && /\/ai[-/]/.test(req.path);
  const allowed = [].concat(mods).some((m) => hasSubsectionAction(user, m, action)
    || (aiHelper && hasSubsectionAction(user, m, 'view')));
  if (allowed) return next();
  if (req.xhr || (req.get('accept') || '').includes('application/json')) {
    return res.status(403).json({ ok: false, error: MODULE_DENIED });
  }
  return res.status(403).render('error', { title: 'Access Restricted', message: MODULE_DENIED });
}

function getUserSitioIds(user) {
  if (!user || user.role === 'admin' || user.sitio_ids == null) return null;
  return String(user.sitio_ids).split(',').map(Number).filter(Boolean);
}

function canEditSitio(user, sitioId) {
  if (!user || user.role === 'resident') return false;
  if (user.role === 'admin' || user.sitio_ids == null) return true;
  if (!sitioId) return false;
  return getUserSitioIds(user).includes(Number(sitioId));
}

function canPrintSitio(user, sitioId) {
  if (!user || user.role === 'resident') return false;
  if (user.role === 'admin') return true;
  if (!canPrintModule(user, 'printing') && !canPrintModule(user, 'residents')) return false;
  if (user.sitio_ids == null) return true;
  if (!sitioId) return false;
  return getUserSitioIds(user).includes(Number(sitioId));
}

const SITIO_DENIED = 'You are not assigned to manage records in this sitio. Ask an administrator to assign it to you under Users.';

function sanitizeHtml(html) {
  return String(html || '')
    .replace(/<\s*(script|style|iframe|object|embed|form|link|meta)[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')?\s*javascript:[^"'>\s]*("|')?/gi, '');
}

function fill(body, data) {
  return String(body || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in data ? esc(data[k]) : m));
}

// A birthdate must be a real date between 1900-01-01 and today. Returns 'YYYY-MM-DD' or null.
// With strict=true a filled-in but impossible date is refused with a clear message.
function checkBirthdate(v, strict = false) {
  const s = String(v || '').trim();
  if (!s) return null;
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))
    && s >= '1900-01-01' && s <= today();
  if (ok) return s;
  if (strict) throw new UserError('Please enter a valid birthdate (from 1900 up to today).');
  return null;
}

module.exports = {
  esc, clean, toInt, toNum, today, fmtDate, age, ageParts, ageMonths, ageDetailed, fullName,
  maskName, maskPhone, maskEmail, signVerifyCode, setVerifySecret, fmtSecret, normSecret, checkVerifyCode, qrDataUrl, generateResidentQrDataUrl,
  flash, audit, notifyResident, pickLangText,
  getSettings, clearSettingsCache, requireLogin, requireStaff, requireAdmin, requireResident,
  sanitizeHtml, fill, badge, UserError, getUserSitioIds, canEditSitio, canPrintSitio, SITIO_DENIED,
  PERMISSION_MODULES, parsePermissionMatrix, parsePermissions,
  canViewModule, canEditModule, canScanAllSitios, canPrintModule, canAccessSensitiveModule, requireModule, MODULE_DENIED,
  moduleGuard, checkBirthdate,
};