const router = require('express').Router();
const bcrypt = require('bcryptjs');
const sessions = require('../lib/sessions');
const db = require('../db');
const u = require('../lib/util');

const homeFor = (user) => (user.role === 'resident' ? '/portal' : '/dashboard');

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

/* ---------- Public verification: anyone can check IDs, documents, permits and attendance ---------- */
/* The number alone only confirms that a record exists; details need the secret code (in the QR / printed beside it). */

router.get("/verify/:code", async (req, res) => {
  const code = u.clean(req.params.code, 120), secret = u.clean(req.query.sig || req.query.secret || "", 64);
  const result = code ? await require("../lib/verify").check(code, secret) : null;
  res.render("site/verify", { title: "Verify a barangay record", code, secret: u.fmtSecret(u.normSecret(secret)), result });
});
router.get('/verify', async (req, res) => {
  const code = String(req.query.no || req.query.code || req.query.id || '').trim().toUpperCase();
  const secret = String(req.query.sig || req.query.secret || '').trim();
  let result = null;
  if (code) {
    if (secret && blocked(req.ip)) {
      result = { found: false, tooMany: true };
    } else {
      result = await require('../lib/verify').check(code, secret);
      if (result.wrongSecret) failed(req.ip);
    }
  }
  res.locals.site = true;
  res.render('site/verify', { title: 'Verify a barangay record', code, secret: u.fmtSecret(u.normSecret(secret)), result });
});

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
  const passwordHash = await bcrypt.hash(password, 10);
  const user = await db.transaction(async () => {
    const claim = await db.one("INSERT INTO settings (key, value) VALUES ('_initial_admin_created','1') ON CONFLICT (key) DO NOTHING RETURNING key");
    if (!claim || await db.one('SELECT id FROM users LIMIT 1')) return null;
    const admin = await db.ins('users', {
      username, password_hash: passwordHash, full_name: u.clean(req.body.full_name) || 'System Administrator', role: 'admin',
    });
    await db.ins('audit_log', { username, action: 'created', entity: 'user', entity_id: admin.id, detail: 'First administrator account' });
    return admin;
  });
  db.state.needsSetup = false;
  if (!user) return res.redirect('/login');
  await sessions.start(req, user);
  u.flash(req, 'success', 'Administrator account created. Next, fill in your barangay details under Settings.');
  res.redirect('/settings');
});

// Only same-site paths are allowed as a return address after signing in.
const safeNext = (v) => {
  const s = String(v || '');
  return /^\/(?![/\\])/.test(s) ? s.slice(0, 300) : '';
};

// The Android app: download page (the app file is built in the cloud and placed in public/downloads).
router.get('/download-app', async (req, res) => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '..', 'public', 'downloads');
  let version = null;
  try { version = JSON.parse(fs.readFileSync(path.join(dir, 'app-version.json'), 'utf8')); } catch (e) { version = null; }
  let apk = null;
  try { apk = (fs.statSync(path.join(dir, 'MandaugBIMS.apk')).size / 1048576).toFixed(1); } catch (e) { apk = null; }
  const pageUrl = `${req.protocol}://${req.get('host')}/download-app`;
  const qr = await u.qrDataUrl(pageUrl, { width: 400, margin: 1 }).catch(() => null);
  res.render('site/download-app', { title: 'Mandaug BIMS app', version, apk, qr, pageUrl });
});

router.get('/login', (req, res) => {
  const next = safeNext(req.query.next);
  if (req.user) return res.redirect(next || homeFor(req.user));
  res.render('login', { title: 'Sign in', next });
});

router.post('/login', async (req, res) => {
  if (blocked(req.ip)) {
    u.flash(req, 'danger', 'Too many failed attempts. Please try again in a few minutes.');
    return res.redirect('/login');
  }
  const username = String(req.body.username || '').trim().toLowerCase();
  const user = await db.one('SELECT * FROM users WHERE username=$1 AND active', [username]);
  if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.password_hash))) {
    failed(req.ip);
    u.flash(req, 'danger', 'Incorrect username or password.');
    return res.redirect('/login');
  }
  attempts.delete(req.ip);
  await sessions.start(req, user);
  const next = safeNext(req.body.next);
  const allowed = next && (user.role !== 'resident' || next.startsWith('/portal'));
  res.redirect(allowed ? next : homeFor(user));
});

router.post('/logout', async (req, res) => {
  await sessions.end(req);
  res.redirect('/');
});

router.get('/register', async (req, res) => {
  if (req.user) return res.redirect(homeFor(req.user));
  res.render('register', { title: 'Resident registration', form: {}, sitios: await db.q('SELECT id, name FROM sitios ORDER BY name') });
});

router.post('/register', async (req, res) => {
  const b = req.body;
  const username = String(b.username || '').trim().toLowerCase();
  const password = String(b.password || '');
  const firstName = u.clean(b.first_name);
  const middleName = u.clean(b.middle_name);
  const lastName = u.clean(b.last_name);
  const suffix = u.clean(b.suffix);
  const birthdate = u.checkBirthdate(b.birthdate);
  const sitioId = u.toInt(b.sitio_id) || 0;
  const sitioRow = sitioId ? await db.one('SELECT id, name FROM sitios WHERE id=$1', [sitioId]) : null;
  const privacyConsent = String(b.privacy_consent || '') === '1';

  let error = null;
  if (!firstName || !lastName) error = 'Please fill in all required personal information fields.';
  else if (!birthdate) error = 'Please enter a valid birthdate (from 1900 up to today).';
  else if (!sitioRow) error = 'Please select your Sitio.';
  else if (!/^[a-z0-9._]{4,30}$/.test(username)) error = 'Username must be 4-30 characters: letters, numbers, dot or underscore.';
  else if (password.length < 8) error = 'Password must be at least 8 characters.';
  else if (password !== b.password2) error = 'The two passwords do not match.';
  else if (await db.one('SELECT id FROM users WHERE username=$1', [username])) error = 'That username is already taken.';
  else if (!privacyConsent) error = 'You must read and accept the Data Privacy Disclosure & Consent notice before creating your account.';

  let existingMatch = null;
  if (!error) {
    existingMatch = await db.one(
      `SELECT r.id, r.first_name, r.last_name, r.suffix, u.username AS account_username
       FROM residents r
       LEFT JOIN users u ON u.resident_id = r.id AND u.role = 'resident'
       WHERE lower(r.first_name) = lower($1)
         AND lower(r.last_name) = lower($2)
         AND coalesce(lower(r.suffix), '') = coalesce(lower($3), '')
         AND r.birthdate = $4
       ORDER BY (u.id IS NOT NULL) DESC, r.id ASC LIMIT 1`,
      [firstName, lastName, suffix || '', birthdate]
    );

    if (existingMatch && existingMatch.account_username) {
      const settings = await u.getSettings();
      const hallInfo = settings.address ? ` at ${settings.address}` : ' at the Barangay Hall';
      error = `You already have an existing online account (username: "${existingMatch.account_username}"). Please visit the Sign In page (/login) to log in, or visit the Barangay Hall${hallInfo} if you forgot your password.`;
    }
  }

  if (error) {
    return res.status(400).render('register', {
      title: 'Resident registration',
      form: b,
      flash: { type: 'danger', message: error },
      sitios: await db.q('SELECT id, name FROM sitios ORDER BY name'),
    });
  }

  const consentTag = `Self-registered online (RA 10173 Data Privacy Consent accepted on ${u.today()})`;
  const remarks = existingMatch
    ? `${consentTag} — POSSIBLE MATCH with existing Record #${existingMatch.id} (${u.fullName(existingMatch)}). Staff verification/merge required.`
    : consentTag;

  const passwordHash = await bcrypt.hash(password, 10);
  let user;
  try {
    user = await db.transaction(async () => {
      const resident = await db.ins('residents', {
        first_name: firstName,
        middle_name: middleName,
        last_name: lastName,
        suffix,
        birthdate,
        sex: u.clean(b.sex),
        civil_status: u.clean(b.civil_status),
        citizenship: 'Filipino',
        phone: u.clean(b.phone),
        address: u.clean(b.address) || `Sitio ${sitioRow.name}`,
        sitio_id: sitioRow.id,
        status: 'pending',
        remarks,
      });

      const user = await db.ins('users', {
        username,
        password_hash: passwordHash,
        full_name: u.fullName(resident),
        role: 'resident',
        resident_id: resident.id,
      });

      await db.ins('audit_log', {
        username,
        action: 'registered',
        entity: 'resident',
        entity_id: resident.id,
        detail: existingMatch
          ? `${u.fullName(resident)} [Sitio ${sitioRow.name}] (possible match with #${existingMatch.id})`
          : `${u.fullName(resident)} [Sitio ${sitioRow.name}]`,
      });
      return user;
    });
  } catch (error) {
    if (error.code !== '23505' || error.constraint !== 'users_username_key') throw error;
    u.flash(req, 'danger', 'That username is unavailable. Choose another username.');
    return res.redirect('/register');
  }

  await sessions.start(req, user);
  if (existingMatch) {
    u.flash(req, 'warning', 'Account created! We found an existing resident profile with your details — barangay staff will verify and link your records shortly.');
  }
  res.redirect('/portal');
});

router.get('/account', u.requireLogin, (req, res) => res.render('account', { title: 'My account' }));

// First sign-in with a one-time password from the barangay: the resident chooses their own password.
router.get('/account/new-password', u.requireLogin, (req, res) => {
  if (!req.user.must_change_password) return res.redirect('/account');
  res.render('account-new-password', { title: 'Choose your password' });
});
router.post('/account/new-password', u.requireLogin, async (req, res) => {
  const next = String(req.body.new_password || '');
  if (next.length < 8) u.flash(req, 'danger', 'Your password must be at least 8 characters.');
  else if (next !== req.body.new_password2) u.flash(req, 'danger', 'The two passwords do not match.');
  else if (bcrypt.compareSync(next, (await db.one('SELECT password_hash FROM users WHERE id=$1', [req.user.id])).password_hash)) u.flash(req, 'danger', 'Please choose a new password, not the one-time password.');
  else {
    const user = await db.upd('users', req.user.id, { password_hash: await bcrypt.hash(next, 10), must_change_password: false });
    await sessions.start(req, user);
    await u.audit(req, 'set own password', 'user', req.user.id);
    u.flash(req, 'success', 'Your password is set. Welcome!');
    return res.redirect(req.user.role === 'resident' ? '/portal' : '/dashboard');
  }
  res.redirect('/account/new-password');
});

router.post('/account', u.requireLogin, async (req, res) => {
  const row = await db.one('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
  const next = String(req.body.new_password || '');
  if (!bcrypt.compareSync(String(req.body.current_password || ''), row.password_hash)) u.flash(req, 'danger', 'Current password is incorrect.');
  else if (next.length < 8) u.flash(req, 'danger', 'New password must be at least 8 characters.');
  else if (next !== req.body.new_password2) u.flash(req, 'danger', 'The two new passwords do not match.');
  else {
    const user = await db.upd('users', req.user.id, { password_hash: await bcrypt.hash(next, 10) });
    await sessions.start(req, user);
    await u.audit(req, 'changed password', 'user', req.user.id);
    u.flash(req, 'success', 'Password changed.');
  }
  res.redirect('/account');
});

module.exports = router;