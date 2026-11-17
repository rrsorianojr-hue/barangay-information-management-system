const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const u = require('../lib/util');
const rf = require('../lib/resident-fields');

async function sitioAccess(b) {
  if (b.all_sitios) return null;
  const ids = Array.isArray(b.sitio_ids) ? b.sitio_ids : [b.sitio_ids];
  const cleaned = ids.map(Number).filter(Boolean);
  return cleaned.length ? cleaned.join(',') : '';
}

// User Accounts Management
router.get('/users', u.requireAdmin, async (req, res) => {
  const [rows, sitios, residentCount] = await Promise.all([
    db.q('SELECT * FROM users ORDER BY role DESC, username'),
    db.q('SELECT id, name FROM sitios ORDER BY name'),
    db.one("SELECT count(*)::int n FROM users WHERE role='resident'"),
  ]);
  res.render('users', { title: 'User accounts', rows, sitios, residentAccounts: residentCount.n });
});

router.post('/users', u.requireAdmin, async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const role = String(req.body.role || 'staff').trim().toLowerCase();

  const permissions = {
    residents: !!req.body.perm_residents,
    households: !!req.body.perm_households,
    documents: !!req.body.perm_documents,
    permits: !!req.body.perm_permits,
    incidents: !!req.body.perm_incidents,
    cms: !!req.body.perm_cms,
    printing: !!req.body.perm_printing,
  };

  let error = null;
  if (!/^[a-z0-9._]{4,30}$/.test(username)) error = 'Username must be 4-30 characters: letters, numbers, dot or underscore.';
  else if (password.length < 8) error = 'Password must be at least 8 characters.';
  else if (await db.one('SELECT id FROM users WHERE username=$1', [username])) error = 'That username is already taken.';

  if (error) {
    u.flash(req, 'danger', error);
    return res.redirect('/users');
  }

  const user = await db.ins('users', {
    username,
    password_hash: bcrypt.hashSync(password, 10),
    full_name: u.clean(req.body.full_name),
    role: role === 'admin' ? 'admin' : role,
    sitio_ids: role === 'admin' ? null : await sitioAccess(req.body),
    permissions: JSON.stringify(permissions),
  });

  await u.audit(req, 'added', 'user', user.id, `${username} (${role})`);
  u.flash(req, 'success', `User account ${username} created.`);
  res.redirect('/users');
});

router.post('/users/:id/password', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const password = String(req.body.password || '');
  if (password.length < 8) {
    u.flash(req, 'danger', 'Password must be at least 8 characters.');
    return res.redirect('/users');
  }
  const target = await db.one('SELECT username FROM users WHERE id=$1', [id]);
  if (!target) return res.redirect('/users');

  await db.upd('users', id, { password_hash: bcrypt.hashSync(password, 10) });
  await u.audit(req, 'reset password', 'user', id, target.username);
  u.flash(req, 'success', `Password reset for ${target.username}.`);
  res.redirect('/users');
});

router.post('/users/:id/toggle', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  if (id === req.user.id) {
    u.flash(req, 'danger', 'You cannot disable your own account.');
    return res.redirect('/users');
  }
  const target = await db.one('SELECT * FROM users WHERE id=$1', [id]);
  if (!target) return res.redirect('/users');

  const nextActive = !target.active;
  await db.upd('users', id, { active: nextActive });
  await u.audit(req, nextActive ? 'enabled' : 'disabled', 'user', id, target.username);
  u.flash(req, 'success', `User ${target.username} ${nextActive ? 'enabled' : 'disabled'}.`);
  res.redirect('/users');
});

router.post('/users/:id/sitios', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const target = await db.one('SELECT * FROM users WHERE id=$1', [id]);
  if (!target) return res.redirect('/users');

  const sitio_ids = await sitioAccess(req.body);
  await db.upd('users', id, { sitio_ids });
  await u.audit(req, 'updated sitio access', 'user', id, target.username);
  u.flash(req, 'success', `Sitio access updated for ${target.username}.`);
  res.redirect('/users');
});

router.post('/users/:id/permissions', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const target = await db.one('SELECT * FROM users WHERE id=$1', [id]);
  if (!target) return res.redirect('/users');

  const permissions = {
    residents: !!req.body.perm_residents,
    households: !!req.body.perm_households,
    documents: !!req.body.perm_documents,
    permits: !!req.body.perm_permits,
    incidents: !!req.body.perm_incidents,
    cms: !!req.body.perm_cms,
    printing: !!req.body.perm_printing,
  };

  await db.upd('users', id, { permissions: JSON.stringify(permissions) });
  await u.audit(req, 'updated permissions', 'user', id, target.username);
  u.flash(req, 'success', `Module permissions updated for ${target.username}.`);
  res.redirect('/users');
});

router.post('/users/:id/delete', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  if (id === req.user.id) {
    u.flash(req, 'danger', 'You cannot delete your own account.');
    return res.redirect('/users');
  }
  const target = await db.one('SELECT * FROM users WHERE id=$1', [id]);
  if (!target) return res.redirect('/users');

  await db.q('DELETE FROM users WHERE id=$1', [id]);
  await u.audit(req, 'deleted', 'user', id, target.username);
  u.flash(req, 'success', `User account ${target.username} deleted.`);
  res.redirect('/users');
});

// Barangay Settings
router.get('/settings', u.requireAdmin, async (req, res) => {
  const controlNext = (await db.one("SELECT value FROM settings WHERE key='control_next'"))?.value || '1';
  const sampleFormat = (await db.one("SELECT value FROM settings WHERE key='control_format'"))?.value || '{YYYY}-{NNNNN}';
  const controlSample = sampleFormat.replace('{YYYY}', new Date().getFullYear()).replace('{MM}', '01').replace(/\{N+\}/, '00001');
  res.render('settings', { title: 'Barangay settings', controlNext, controlSample });
});

router.post('/settings', u.requireAdmin, async (req, res) => {
  for (const [key, val] of Object.entries(req.body)) {
    if (key.startsWith('_')) continue;
    const cleanVal = String(val ?? '').trim();
    const exists = await db.one('SELECT key FROM settings WHERE key=$1', [key]);
    if (exists) {
      await db.q('UPDATE settings SET value=$1 WHERE key=$2', [cleanVal, key]);
    } else {
      await db.q('INSERT INTO settings (key, value) VALUES ($1, $2)', [key, cleanVal]);
    }
  }
  u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, 'Barangay configuration settings');
  u.flash(req, 'success', 'Settings saved.');
  res.redirect('/settings');
});

// Custom Resident Fields Customizer
router.get('/resident-fields', u.requireAdmin, async (req, res) => {
  res.render('settings/resident-fields', { title: 'Resident Fields', fields: await rf.all() });
});

router.post('/resident-fields', u.requireAdmin, async (req, res) => {
  await rf.saveFromPost(req.body);
  await u.audit(req, 'updated', 'resident_fields', null, 'Custom resident profile fields configuration');
  u.flash(req, 'success', 'Resident fields updated.');
  res.redirect('/resident-fields');
});

// Audit Log
router.get('/audit', u.requireAdmin, async (req, res) => {
  const logs = await db.q('SELECT * FROM audit_log ORDER BY id DESC LIMIT 500');
  res.render('audit', { title: 'Audit log', logs });
});

module.exports = router;