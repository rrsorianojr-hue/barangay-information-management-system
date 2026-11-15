const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const u = require('../lib/util');

const homeFor = (user) => (user.role === 'resident' ? '/portal' : '/dashboard');

// Simple protection against password guessing: 8 failed tries locks an address for 10 minutes.
const attempts = new Map();
const blocked = (ip) => {
  const a = attempts.get(ip);
  return a && a.count >= 8 && Date.now() - a.first < 10 * 60 * 1000;
};
const failed = (ip) => {
  const a = attempts.get(ip);
  if (!a || Date.now() - a.first > 10 * 60 * 1000) attempts.set(ip, { count: 1, first: Date.now() });
  else a.count++;
};

router.get('/', async (req, res) => {
  const s = res.locals.settings;
  const officials = [
    ['Punong Barangay', s.captain],
    ...String(s.officials || '').split('\n').map((line) => line.split('|').map((x) => x.trim())).filter((p) => p.length >= 2 && p[1]),
    ['Barangay Secretary', s.secretary],
    ['Barangay Treasurer', s.treasurer],
  ].filter(([, name]) => name);
  const services = await db.q('SELECT name, category, fee FROM templates WHERE active ORDER BY category, name');
  res.render('home', { title: 'Home', officials, services, landing: true });
});

// First-run setup: available only while the system has no accounts at all.
router.get('/setup', (req, res) => {
  if (!db.state.needsSetup) return res.redirect('/login');
  res.render('setup', { title: 'First-time setup' });
});

router.post('/setup', async (req, res) => {
  if (!db.state.needsSetup) return res.redirect('/login');
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  let error = null;
  if (!/^[a-z0-9._]{4,30}$/.test(username)) error = 'Username must be 4-30 characters: letters, numbers, dot or underscore.';
  else if (password.length < 10) error = 'Password must be at least 10 characters.';
  else if (password !== req.body.password2) error = 'The two passwords do not match.';
  if (error) return res.status(400).render('setup', { title: 'First-time setup', flash: { type: 'danger', message: error } });
  // Claim the flag before saving so two simultaneous submissions cannot both create an admin.
  db.state.needsSetup = false;
  if (await db.one('SELECT id FROM users LIMIT 1')) return res.redirect('/login');
  const user = await db.ins('users', {
    username,
    password_hash: bcrypt.hashSync(password, 10),
    full_name: u.clean(req.body.full_name) || 'System Administrator',
    role: 'admin',
  });
  await db.ins('audit_log', { username, action: 'created', entity: 'user', entity_id: user.id, detail: 'First administrator account' });
  req.session.uid = user.id;
  u.flash(req, 'success', 'Administrator account created. Next, fill in your barangay details under Settings.');
  res.redirect('/settings');
});

router.get('/login', (req, res) => {
  if (req.user) return res.redirect(homeFor(req.user));
  res.render('login', { title: 'Sign in' });
});

router.post('/login', async (req, res) => {
  if (blocked(req.ip)) {
    u.flash(req, 'danger', 'Too many failed attempts. Please try again in a few minutes.');
    return res.redirect('/login');
  }
  const username = String(req.body.username || '').trim().toLowerCase();
  const user = await db.one('SELECT * FROM users WHERE username=$1 AND active', [username]);
  if (!user || !bcrypt.compareSync(String(req.body.password || ''), user.password_hash)) {
    failed(req.ip);
    u.flash(req, 'danger', 'Incorrect username or password.');
    return res.redirect('/login');
  }
  attempts.delete(req.ip);
  req.session.uid = user.id;
  res.redirect(homeFor(user));
});

router.post('/logout', (req, res) => {
  req.session = null;
  res.redirect('/');
});

router.get('/register', (req, res) => {
  if (req.user) return res.redirect(homeFor(req.user));
  res.render('register', { title: 'Resident registration', form: {} });
});

router.post('/register', async (req, res) => {
  const b = req.body;
  const username = String(b.username || '').trim().toLowerCase();
  const password = String(b.password || '');
  let error = null;
  if (!u.clean(b.first_name) || !u.clean(b.last_name) || !u.clean(b.birthdate) || !u.clean(b.address)) error = 'Please fill in all required fields.';
  else if (!/^[a-z0-9._]{4,30}$/.test(username)) error = 'Username must be 4-30 characters: letters, numbers, dot or underscore.';
  else if (password.length < 8) error = 'Password must be at least 8 characters.';
  else if (password !== b.password2) error = 'The two passwords do not match.';
  else if (await db.one('SELECT id FROM users WHERE username=$1', [username])) error = 'That username is already taken.';
  if (error) {
    return res.status(400).render('register', { title: 'Resident registration', form: b, flash: { type: 'danger', message: error } });
  }
  const resident = await db.ins('residents', {
    first_name: u.clean(b.first_name),
    middle_name: u.clean(b.middle_name),
    last_name: u.clean(b.last_name),
    birthdate: u.clean(b.birthdate),
    sex: u.clean(b.sex),
    civil_status: u.clean(b.civil_status),
    citizenship: 'Filipino',
    phone: u.clean(b.phone),
    address: u.clean(b.address),
    purok: u.clean(b.purok),
    status: 'pending',
    remarks: 'Self-registered online',
  });
  const user = await db.ins('users', {
    username,
    password_hash: bcrypt.hashSync(password, 10),
    full_name: u.fullName(resident),
    role: 'resident',
    resident_id: resident.id,
  });
  await db.ins('audit_log', { username, action: 'registered', entity: 'resident', entity_id: resident.id, detail: u.fullName(resident) });
  req.session.uid = user.id;
  res.redirect('/portal');
});

router.get('/account', u.requireLogin, (req, res) => res.render('account', { title: 'My account' }));

router.post('/account', u.requireLogin, async (req, res) => {
  const row = await db.one('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
  const next = String(req.body.new_password || '');
  if (!bcrypt.compareSync(String(req.body.current_password || ''), row.password_hash)) u.flash(req, 'danger', 'Current password is incorrect.');
  else if (next.length < 8) u.flash(req, 'danger', 'New password must be at least 8 characters.');
  else if (next !== req.body.new_password2) u.flash(req, 'danger', 'The two new passwords do not match.');
  else {
    await db.upd('users', req.user.id, { password_hash: bcrypt.hashSync(next, 10) });
    await u.audit(req, 'changed password', 'user', req.user.id);
    u.flash(req, 'success', 'Password changed.');
  }
  res.redirect('/account');
});

module.exports = router;
