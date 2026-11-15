// Administrator pages: user accounts, barangay settings and the audit log.
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const u = require('../lib/util');

router.use(['/users', '/settings', '/audit'], u.requireAdmin);

router.get('/users', async (req, res) => {
  res.render('users', {
    title: 'User accounts',
    rows: await db.q("SELECT id, username, full_name, role, active, sitio_ids, created_at FROM users WHERE role <> 'resident' ORDER BY role, username"),
    residentAccounts: (await db.one("SELECT count(*)::int n FROM users WHERE role='resident'")).n,
    sitios: await db.q('SELECT id, name FROM sitios ORDER BY name'),
  });
});

// Sitio access from the checkboxes: "all" = every sitio (NULL), otherwise the chosen ids ('' = none).
async function sitioAccess(body) {
  if (body.all_sitios) return null;
  const valid = (await db.q('SELECT id FROM sitios')).map((s) => s.id);
  return [].concat(body.sitio_ids || []).map(Number).filter((id) => valid.includes(id)).join(',');
}

router.post('/users/:id/sitios', async (req, res) => {
  const id = u.toInt(req.params.id);
  const row = await db.one("SELECT * FROM users WHERE id=$1 AND role='staff'", [id]);
  if (!row) u.flash(req, 'danger', 'Sitio access applies to staff accounts only. Administrators can edit every sitio.');
  else {
    const access = await sitioAccess(req.body);
    await db.upd('users', id, { sitio_ids: access });
    await u.audit(req, 'set sitio access', 'user', id, `${row.username}: ${access === null ? 'all sitios' : access || 'none'}`);
    u.flash(req, 'success', `Sitio access updated for ${row.username}.`);
  }
  res.redirect('/users');
});

router.post('/users', async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const role = req.body.role === 'admin' ? 'admin' : 'staff';
  if (!/^[a-z0-9._]{4,30}$/.test(username)) u.flash(req, 'danger', 'Username must be 4-30 characters: letters, numbers, dot or underscore.');
  else if (password.length < 8) u.flash(req, 'danger', 'Password must be at least 8 characters.');
  else if (await db.one('SELECT id FROM users WHERE username=$1', [username])) u.flash(req, 'danger', 'That username is already taken.');
  else {
    const row = await db.ins('users', { username, password_hash: bcrypt.hashSync(password, 10), full_name: u.clean(req.body.full_name), role, sitio_ids: role === 'staff' ? await sitioAccess(req.body) : null });
    await u.audit(req, 'added', 'user', row.id, `${username} (${role})`);
    u.flash(req, 'success', 'Account created.');
  }
  res.redirect('/users');
});

router.post('/users/:id/toggle', async (req, res) => {
  const id = u.toInt(req.params.id);
  const row = await db.one('SELECT * FROM users WHERE id=$1', [id]);
  if (!row || row.id === req.user.id) u.flash(req, 'danger', 'You cannot disable your own account.');
  else {
    await db.upd('users', id, { active: !row.active });
    await u.audit(req, row.active ? 'disabled' : 'enabled', 'user', id, row.username);
    u.flash(req, 'success', `Account ${row.active ? 'disabled' : 'enabled'}.`);
  }
  res.redirect('/users');
});

router.post('/users/:id/password', async (req, res) => {
  const id = u.toInt(req.params.id);
  const row = await db.one('SELECT * FROM users WHERE id=$1', [id]);
  const password = String(req.body.password || '');
  if (!row) u.flash(req, 'danger', 'Account not found.');
  else if (password.length < 8) u.flash(req, 'danger', 'Password must be at least 8 characters.');
  else {
    await db.upd('users', id, { password_hash: bcrypt.hashSync(password, 10) });
    await u.audit(req, 'reset password', 'user', id, row.username);
    u.flash(req, 'success', `Password reset for ${row.username}.`);
  }
  res.redirect('/users');
});

const TEXT_KEYS = ['barangay', 'municipality', 'province', 'captain', 'secretary', 'treasurer', 'contact',
  'tagline', 'address', 'hotline', 'email', 'office_hours'];
const LOGO_KEYS = ['logo_barangay', 'logo_municipal'];

router.get('/settings', async (req, res) => {
  const next = Number((await db.one("SELECT value FROM settings WHERE key='control_next'") || {}).value) || 1;
  const { formatControl } = require('../lib/docs');
  res.render('settings', { title: 'Barangay settings', controlNext: next, controlSample: formatControl(res.locals.settings.control_format, next) });
});

router.post('/settings', async (req, res) => {
  const save = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);
  for (const key of TEXT_KEYS) await save(key, String(req.body[key] || '').trim());
  for (const key of LOGO_KEYS) {
    // The hidden field and the "Remove logo" button share a name, so the value may be a list.
    const v = String([].concat(req.body[key] || '').pop());
    if (v === 'remove') await save(key, '');
    else if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 700000) await save(key, v);
  }
  const format = String(req.body.control_format || '').trim();
  if (format) {
    if (/\{N+\}/.test(format) && format.length <= 40) await save('control_format', format);
    else u.flash(req, 'warning', 'The control number format was not changed: it must contain {NNNNN} for the running number.');
  }
  u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, 'Barangay settings');
  if (!req.session.flash) u.flash(req, 'success', 'Settings saved.');
  res.redirect('/settings');
});

// Sets where the control number sequence continues, e.g. back to 1 at the start of a year.
router.post('/settings/control-number', async (req, res) => {
  // The "Reset to 1" button sends a second value after the typed one.
  const n = u.toInt([].concat(req.body.next).pop());
  if (!n || n < 1) u.flash(req, 'danger', 'Please enter a number of 1 or more.');
  else {
    await db.q("INSERT INTO settings (key, value) VALUES ('control_next',$1) ON CONFLICT (key) DO UPDATE SET value=$1", [String(n)]);
    u.clearSettingsCache();
    await u.audit(req, 'reset', 'control number', null, 'Next number set to ' + n);
    u.flash(req, 'success', `The next control number will use ${n}.`);
  }
  res.redirect('/settings#control');
});

router.get('/audit', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const rows = await db.q(
    `SELECT * FROM audit_log WHERE $1='' OR coalesce(username,'') ILIKE '%'||$1||'%' OR coalesce(entity,'') ILIKE '%'||$1||'%'
       OR coalesce(action,'') ILIKE '%'||$1||'%' OR coalesce(detail,'') ILIKE '%'||$1||'%'
     ORDER BY id DESC LIMIT 500`,
    [search]
  );
  res.render('audit', { title: 'Audit log', rows, search });
});

module.exports = router;
