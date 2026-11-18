require('dotenv').config();
const path = require('path');
const express = require('express');
const cookieSession = require('cookie-session');
const db = require('./db');
const u = require('./lib/util');

const prod = process.env.NODE_ENV === 'production';

async function main() {
  await db.init();
  const app = express();

  app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.disable('x-powered-by');

  app.use(express.static(path.join(__dirname, 'public')));
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));
  app.use(cookieSession({
    name: 'bims',
    keys: [await db.sessionSecret()],
    maxAge: 8 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: prod,
  }));

  app.use((req, res, next) => {
    res.set('X-Frame-Options', 'DENY');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    // Reject form posts coming from other websites.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.get('origin');
      if (origin) {
        let host = null;
        try { host = new URL(origin).host; } catch (e) { /* invalid origin */ }
        if (host !== req.get('host')) return res.status(403).send('Request blocked.');
      }
    }
    next();
  });

  app.use(async (req, res, next) => {
    req.user = null;
    if (req.session.uid) {
      req.user = await db.one('SELECT id, username, full_name, role, role_label, resident_id, sitio_ids, permissions FROM users WHERE id=$1 AND active', [req.session.uid]);
      if (!req.user) req.session = null;
    }
    res.locals.user = req.user;
    res.locals.settings = await u.getSettings();
    res.locals.path = req.path;
    res.locals.flash = req.session && req.session.flash;
    if (req.session && req.session.flash) delete req.session.flash;
    Object.assign(res.locals, {
      fmtDate: u.fmtDate,
      age: u.age,
      fullName: u.fullName,
      badge: u.badge,
      escapeHtml: u.esc,
      canEdit: (sitioId) => u.canEditSitio(req.user, sitioId),
      canEditModule: (mod) => u.canEditModule(req.user, mod),
      canAccessSensitiveModule: (mod) => u.canAccessSensitiveModule(req.user, mod),
    });
    // Brand new site with no accounts yet: everything leads to the first-run setup page.
    if (db.state.needsSetup && req.path !== '/setup') return res.redirect('/setup');
    next();
  });

  app.use(require('./lib/letterhead').middleware);

  app.use(require('./lib/files').router);
  app.use(require('./routes/site'));
  app.use(require('./routes/public'));
  app.use('/portal', u.requireResident, require('./routes/portal'));
  app.use(u.requireStaff, require('./routes/printing'));
  app.use(u.requireStaff, require('./routes/report-builder'));
  app.use(u.requireStaff, require('./routes/kp'));
  app.use(u.requireStaff, require('./routes/offline-sync'));
  app.use(u.requireStaff, require('./routes/records'));
  app.use(u.requireStaff, require('./routes/services'));
  app.use(u.requireStaff, require('./routes/health'));
  app.use(u.requireStaff, require('./routes/inventory'));
  app.use(u.requireStaff, require('./routes/cms'));
  app.use(u.requireStaff, require('./routes/admin'));

  app.use((req, res) => res.status(404).render('error', { title: 'Page not found', message: 'The page you are looking for does not exist.' }));
  app.use((err, req, res, next) => {
    if (err instanceof u.UserError) {
      u.flash(req, 'danger', err.message);
      return res.redirect(req.get('referer') || '/');
    }
    console.error(err);
    const detail = (req.user && req.user.role === 'admin')
      ? `${err.message}\n\n${err.stack || ''}`
      : 'An unexpected error occurred. Please try again.';
    res.status(500).render('error', { title: 'Something went wrong', message: detail });
  });

  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Barangay system running at http://localhost:${port}`));
}

main().catch((e) => {
  console.error('Could not start: ' + e.message);
  process.exit(1);
});