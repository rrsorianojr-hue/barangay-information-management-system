require('dotenv').config();
const path = require('path');
const express = require('express');
const cookieSession = require('cookie-session');
const db = require('./db');
const u = require('./lib/util');

const useSecureCookie = process.env.HTTPS === 'true';

async function main() {
  await db.init();
  await require('./lib/official-links').initialize();
  // One-time switch of existing residents to MAN-01-003 ID numbers (order added, per sitio).
  if (!(await db.one("SELECT value FROM settings WHERE key='_resident_ids_v3'"))) {
    const n = await require('./lib/numbering').renumberAll();
    await db.q("INSERT INTO settings (key, value) VALUES ('_resident_ids_v3','1') ON CONFLICT (key) DO NOTHING");
    console.log(`Resident ID numbers organized (${n} updated).`);
  }
  const app = express();

  app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
app.locals.buildNavSections = require('./lib/nav-sections');
  app.set('views', path.join(__dirname, 'views'));
  app.disable('x-powered-by');

  // Cheap readiness check without a session or per-request database query.
  app.get('/bims-ready', (req,res)=>res.set({'X-BIMS-Ready':'1','Cache-Control':'no-store'}).status(204).end());
  app.get('/bims-start', async (req,res)=>{
    const s=await u.getSettings();
    res.set({'X-BIMS-Start':'1','Cache-Control':'no-store'}).render('start',{
      name:s.barangay,place:[s.municipality,s.province].filter(Boolean).join(', '),
      stamp:new Date().toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium'})
    });
  });
  app.use((req,res,next)=>{res.set('X-BIMS-Page','1');next();});
  app.get('/field-assets/bootstrap.min.css',(req,res)=>res.sendFile(path.join(__dirname,'node_modules','bootstrap/dist/css/bootstrap.min.css')));
  app.get('/field-assets/bootstrap.bundle.min.js',(req,res)=>res.sendFile(path.join(__dirname,'node_modules','bootstrap/dist/js/bootstrap.bundle.min.js')));
  app.get('/field-assets/html5-qrcode.min.js',(req,res)=>res.sendFile(path.join(__dirname,'node_modules','html5-qrcode/html5-qrcode.min.js')));
  require('./lib/barangay-app').mount(app,u);
  app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, file) => {
      // The Android app file and its version note are never cached, so phones get the newest one.
      if (file.endsWith('.apk')) { res.setHeader('Content-Type', 'application/vnd.android.package-archive'); res.setHeader('Cache-Control', 'no-store'); }
      if (file.endsWith('app-version.json')) res.setHeader('Cache-Control', 'no-store');
    },
  }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));

  const secret = await db.sessionSecret();
  u.setVerifySecret(secret); // QR "secret codes" use the same private key
  app.use(cookieSession({
    name: 'bims',
    keys: [secret],
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: useSecureCookie,
  }));

  // The "AI writes in" choice (cookie / header) applies to every AI request made while handling this request.
  app.use(require('./lib/ai').languageMiddleware);

  app.use((req, res, next) => {
    res.set('X-Frame-Options', 'SAMEORIGIN');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.get('origin');
      if (origin) {
        let host = null;
        try { host = new URL(origin).host; } catch (e) { /* invalid origin */ }
        if (host && host !== req.get('host')) {
          if (req.path.startsWith('/api/')) {
            return res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' });
          }
          return res.status(403).send('Request blocked.');
        }
      }
    }
    next();
  });

  app.use(async (req, res, next) => {
    req.user = null;
    if (req.session && req.session.uid) {
      req.user = await db.one(
        'SELECT id, username, full_name, role, role_label, resident_id, sitio_ids, permissions, must_change_password FROM users WHERE id=$1 AND active',
        [req.session.uid]
      );
      if (!req.user) req.session = null;
    }
    // Only regular GET documents can be refreshed safely on history traversal.
    // Keep the downloadable field shells and their offline navigation independent.
    res.locals.refreshHistory = req.method === 'GET' &&
      !/^\/(offline-app|events\/scan)\/?$/i.test(req.path);
    if (res.locals.refreshHistory && (req.get('Sec-Fetch-Dest') === 'document' ||
        /text\/html/i.test(req.get('Accept') || ''))) {
      res.set('Cache-Control', req.user ? 'private, no-store' : 'private, no-cache');
    }
    res.locals.user = req.user;
    res.locals.settings = await u.getSettings();
    const socLib = require('./lib/socials');
    res.locals.SOCIAL_PLATFORMS = socLib.SOCIAL_PLATFORMS;
    res.locals.socialLinks = socLib.getSocialLinks(res.locals.settings);
    res.locals.path = req.path;
    res.locals.query = req.query;
    res.locals.flash = req.session && req.session.flash;
    if (req.session && req.session.flash) delete req.session.flash;
    Object.assign(res.locals, {
      fmtDate: u.fmtDate,
      age: u.age,
      fullName: u.fullName,
      badge: u.badge,
      escapeHtml: u.esc,
      canEdit: (sitioId) => u.canEditSitio(req.user, sitioId),
      canPrintSitio: (sitioId) => u.canPrintSitio(req.user, sitioId),
      canViewModule: (mod) => u.canViewModule(req.user, mod),
      // Opened inside the BIMS Android app (or ?app=1 for trying the app layout in a browser).
      inApp: /BIMSApp/.test(req.get('user-agent') || '') || req.cookies?.bims_app === '1' || /(^|;\s*)bims_app=1/.test(req.get('cookie') || ''),
      canMessage: () => require('./lib/messaging').canSend(req.user),
      canEditModule: (mod) => u.canEditModule(req.user, mod),
      canPrintModule: (mod) => u.canPrintModule(req.user, mod),
      canAccessSensitiveModule: (mod) => u.canAccessSensitiveModule(req.user, mod),
    });
    if (db.state.needsSetup && req.path !== '/setup') return res.redirect('/setup');
    next();
  });

  // An account made by staff with a one-time password: choose your own password before anything else.
  app.use((req, res, next) => {
    if (!req.user || !req.user.must_change_password) return next();
    if (/^\/(account\/new-password|logout|app)(\/|$)/.test(req.path) || req.method === 'GET' && /\.(css|js|svg|png|jpg|ico|json|webmanifest)$/.test(req.path)) return next();
    if (req.method !== 'GET' || /application\/json/.test(req.get('accept') || '')) return res.status(403).json({ ok: false, error: 'Please set your own password first.' });
    return res.redirect('/account/new-password');
  });

  app.use(require('./lib/letterhead').middleware);

  app.use(require('./lib/files').router);
  app.use(require('./routes/site'));
  app.use(require('./routes/public'));
  app.use(require('./routes/calls').publicApiRouter);
  app.use(require('./routes/help'));
  app.use('/portal', u.requireResident, require('./routes/portal'));

  // Incoming texts from the SMS Gateway phone app (no sign-in; the address has a private token).
  // Signature pictures: an official's (for printing documents, KP forms and IDs) to any signed-in account;
  // a resident's own to staff and to that resident. Never public, never cached by shared caches.
  app.get('/signature/:id', async (req, res, next) => {
    if (!req.user) return res.status(404).end();
    const s = await db.one('SELECT file_id FROM signatures WHERE id=$1', [u.toInt(req.params.id)]);
    if (!s || !s.file_id) return next();
    const f = await db.one('SELECT mime, data FROM files WHERE id=$1', [s.file_id]);
    if (!f) return next();
    res.set('Content-Type', f.mime);
    res.set('Cache-Control', 'private, max-age=300');
    res.send(Buffer.from(f.data));
  });
  app.get('/resident-signature/:rid', async (req, res, next) => {
    const user = req.user;
    const rid = u.toInt(req.params.rid);
    if (!user || (user.role === 'resident' && user.resident_id !== rid)) return res.status(404).end();
    const pending = req.query.pending === '1';
    const r = await db.one(`SELECT sitio_id, ${pending ? 'signature_pending_id' : 'signature_id'} AS f FROM residents WHERE id=$1`, [rid]);
    if (!r || !r.f) return next();
    if (user.role === 'staff') {
      const canUseSignature = ['residents', 'documents', 'requests', 'permits', 'printing']
        .some((module) => u.canViewModule(user, module));
      if (!canUseSignature || !u.canEditSitio(user, r.sitio_id)) return next();
    }
    const f = await db.one('SELECT mime, data FROM files WHERE id=$1', [r.f]);
    if (!f) return next();
    res.set('Content-Type', f.mime);
    res.set('Cache-Control', 'private, no-store');
    res.send(Buffer.from(f.data));
  });

  // Where the Android app opens: the right home page for whoever is signed in.
  app.get('/app', (req, res) => {
    if (req.query.preview !== '0') res.cookie('bims_app', '1', { maxAge: 30 * 86400000, httpOnly: false, sameSite: 'lax' });
    if (req.query.preview === '0') { res.clearCookie('bims_app'); return res.redirect('/'); }
    if (!req.user) return res.redirect('/login');
    return res.redirect(req.user.role === 'resident' ? '/portal' : '/dashboard');
  });

  app.post('/hooks/sms/:token', async (req, res) => {
    const inbox = require('./lib/inbox');
    if (req.params.token !== await inbox.hookToken()) return res.status(404).json({ ok: false });
    try { await inbox.receiveSms(req.body); } catch (e) { console.error('SMS webhook: ' + e.message); }
    res.json({ ok: true });
  });

  // New replies badge for admins (sidebar and top bar).
  app.use(async (req, res, next) => {
    if (req.user && req.user.role === 'admin' && req.method === 'GET' && !req.path.startsWith('/api/') && !/\.\w+$/.test(req.path)) {
      try { res.locals.inboxUnread = await require('./lib/inbox').unreadCount(); } catch (e) { res.locals.inboxUnread = 0; }
    }
    next();
  });

  app.use('/api', (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: 'Session expired. Please sign in while online first.' });
    }
    next();
  });

  // Limit staff to the modules and actions their account allows.
  app.use(u.moduleGuard);

  // Keep resident ID numbers in step with households after any change to records.
  const numbering = require('./lib/numbering');
  app.use((req, res, next) => {
    if (req.method === 'POST' && /^\/(residents|households|sitios|api\/offline|portal|register)/.test(req.path)) {
      res.on('finish', () => { if (res.statusCode < 400) numbering.scheduleSync(); });
    }
    next();
  });

  app.use(u.requireStaff, require('./routes/printing'));
  app.use(u.requireStaff, require('./routes/forms'));
  app.use(u.requireStaff, require('./routes/events'));
  app.use(u.requireStaff, require('./routes/sms').router);
  app.use(u.requireStaff, require('./routes/calls').staffRouter);
  app.use(u.requireStaff, require('./routes/report-builder'));
  app.use(u.requireStaff, require('./routes/kp'));
  app.use(u.requireStaff, require('./routes/bdrrmc'));
  app.use(u.requireStaff, require('./routes/offline-sync'));
  app.use(u.requireStaff, require('./routes/records'));
  app.use(u.requireStaff, require('./routes/demographics'));
  app.use(u.requireStaff, require('./routes/services'));
  app.use(u.requireStaff, require('./routes/health'));
  app.use(u.requireStaff, require('./routes/inventory'));
  app.use(u.requireStaff, require('./routes/cms'));
  app.use(u.requireStaff, require('./routes/admin'));

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ ok: false, error: 'API endpoint not found.' });
    }
    res.status(404).render('error', { title: 'Page not found', message: 'The page you are looking for does not exist.' });
  });

  app.use((err, req, res, next) => {
    if (req.path.startsWith('/api/')) {
      console.error('API Error:', err);
      return res.status(err.status || 500).json({ ok: false, error: err.message || 'Server error occurred.' });
    }
    if (err instanceof u.UserError) {
      u.flash(req, 'danger', err.message);
      return res.redirect(req.get('referer') || '/');
    }
    console.error(err);
    // The error page uses the normal layout; make sure it has what it needs even when
    // the error happened before the usual page setup ran.
    res.locals.user = res.locals.user !== undefined ? res.locals.user : (req.user || null);
    res.locals.settings = res.locals.settings || {}; res.locals.SOCIAL_PLATFORMS = res.locals.SOCIAL_PLATFORMS || []; res.locals.socialLinks = res.locals.socialLinks || [];
    res.locals.path = res.locals.path || req.path;
    const detail = (req.user && req.user.role === 'admin')
      ? `${err.message}\n\n${err.stack || ''}`
      : 'An unexpected error occurred. Please try again.';
    res.status(500).render('error', { title: 'Something went wrong', message: detail });
  });

  const port = process.env.PORT || 3000;
  require('./lib/email-queue').start(); // sends waiting newsletter emails as the daily allowance allows
  require('./lib/sms').start(); // sends waiting text messages
  require('./lib/schedule').start(); // scheduled and recurring texts / emails (checked every minute)
  require('./lib/inbox').start();
  require('./lib/birthdays').start();
  require('./lib/governance-alerts').start(); // sends automatic daily birthday greetings via SMS and/or Email // checks the barangay Gmail for email replies every 5 minutes
  app.listen(port, '0.0.0.0', () => console.log(`Barangay system running at http://localhost:${port}`));
}

main().catch((e) => {
  console.error('Could not start: ' + e.message);
  process.exit(1);
});
