const router = require('express').Router();
const bcrypt = require('bcryptjs');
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

/* ---------- QR-Coded Certificate & Permit Verification ---------- */

router.get('/verify', async (req, res) => {
  const code = String(req.query.no || req.query.code || '').trim().toUpperCase();
  const sig = String(req.query.sig || '').trim().toUpperCase();
  let result = null;

  if (code) {
    const doc = await db.one(
      `SELECT d.id, d.control_no, d.template_name, d.purpose, d.issued_at, r.first_name, r.middle_name, r.last_name, r.suffix
       FROM documents d LEFT JOIN residents r ON r.id = d.resident_id
       WHERE upper(d.control_no) = $1 LIMIT 1`,
      [code]
    );
    if (doc) {
      const expectedSig = u.signVerifyCode('doc', doc.id, doc.control_no);
      const validSig = !sig || sig === expectedSig;
      result = {
        valid: validSig,
        kind: 'Barangay Certificate / Clearance',
        controlNo: doc.control_no,
        title: doc.template_name,
        holderMasked: doc.first_name ? u.maskName(u.fullName(doc)) : 'Registered Resident',
        purpose: doc.purpose || 'Official Purpose',
        issuedAt: u.fmtDate(doc.issued_at),
        status: 'Valid / Issued',
      };
    } else {
      const permit = await db.one(
        `SELECT id, permit_no, type, applicant_name, business_name, status, valid_until, applied_at
         FROM permits WHERE upper(permit_no) = $1 LIMIT 1`,
        [code]
      );
      if (permit) {
        const expectedSig = u.signVerifyCode('permit', permit.id, permit.permit_no);
        const validSig = !sig || sig === expectedSig;
        result = {
          valid: validSig && ['approved', 'released'].includes(permit.status),
          kind: 'Barangay Permit',
          controlNo: permit.permit_no,
          title: permit.type,
          holderMasked: u.maskName(permit.applicant_name),
          businessName: permit.business_name || null,
          validUntil: permit.valid_until ? u.fmtDate(permit.valid_until) : null,
          issuedAt: u.fmtDate(permit.applied_at),
          status: permit.status,
        };
      } else {
        result = { valid: false, controlNo: code };
      }
    }
  }

  res.locals.site = true;
  res.render('site/verify', { title: 'Verify Document / Certificate', code, sig, result });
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
  const birthdate = u.clean(b.birthdate);
  const sitioId = u.toInt(b.sitio_id) || 0;
  const sitioRow = sitioId ? await db.one('SELECT id, name FROM sitios WHERE id=$1', [sitioId]) : null;
  const privacyConsent = String(b.privacy_consent || '') === '1';

  let error = null;
  if (!firstName || !lastName || !birthdate) error = 'Please fill in all required personal information fields.';
  else if (!sitioRow) error = 'Please select your Sitio.';
  else if (!/^[a-z0-9._]{4,30}$/.test(username)) error = 'Username must be 4-30 characters: letters, numbers, dot or underscore.';
  else if (password.length < 8) error = 'Password must be at least 8 characters.';
  else if (password !== b.password2) error = 'The two passwords do not match.';
  else if (await db.one('SELECT id FROM users WHERE username=$1', [username])) error = 'That username is already taken.';
  else if (!privacyConsent) error = 'You must read and accept the Data Privacy Disclosure & Consent notice before creating your account.';

  // Check for existing resident record with same name & birthdate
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
    password_hash: bcrypt.hashSync(password, 10),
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

  req.session.uid = user.id;
  if (existingMatch) {
    u.flash(req, 'warning', 'Account created! We found an existing resident profile with your details — barangay staff will verify and link your records shortly.');
  }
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