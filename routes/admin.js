// Administrator pages: user accounts, barangay settings and the audit log.
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const u = require('../lib/util');

router.use(['/users', '/settings', '/audit'], u.requireAdmin);

router.get('/users', async (req, res) => {
  res.render('users', { title: 'User accounts', rows: await db.q('SELECT id, username, full_name, role, active, created_at FROM users ORDER BY role, username') });
});

router.post('/users', async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const role = req.body.role === 'admin' ? 'admin' : 'staff';
  if (!/^[a-z0-9._]{4,30}$/.test(username)) u.flash(req, 'danger', 'Username must be 4-30 characters: letters, numbers, dot or underscore.');
  else if (password.length < 8) u.flash(req, 'danger', 'Password must be at least 8 characters.');
  else if (await db.one('SELECT id FROM users WHERE username=$1', [username])) u.flash(req, 'danger', 'That username is already taken.');
  else {
    const row = await db.ins('users', { username, password_hash: bcrypt.hashSync(password, 10), full_name: u.clean(req.body.full_name), role });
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
  'tagline', 'address', 'hotline', 'email', 'office_hours', 'officials'];
const LOGO_KEYS = ['logo_barangay', 'logo_municipal'];

router.get('/settings', (req, res) => res.render('settings', { title: 'Barangay settings' }));

router.post('/settings', async (req, res) => {
  const save = (key, value) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value]);
  for (const key of TEXT_KEYS) await save(key, String(req.body[key] || '').trim());
  for (const key of LOGO_KEYS) {
    // The hidden field and the "Remove logo" button share a name, so the value may be a list.
    const v = String([].concat(req.body[key] || '').pop());
    if (v === 'remove') await save(key, '');
    else if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 700000) await save(key, v);
  }
  u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, 'Barangay settings');
  u.flash(req, 'success', 'Settings saved.');
  res.redirect('/settings');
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
