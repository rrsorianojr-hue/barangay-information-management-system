require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieSession = require('cookie-session');
const db = require('./db');
const u = require('./lib/util');

const app = express();
const prod = process.env.NODE_ENV === 'production';

if (prod && !process.env.SESSION_SECRET) {
  console.error('SESSION_SECRET must be set when NODE_ENV=production.');
  process.exit(1);
}

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false, limit: '2mb' }));
app.use(cookieSession({
  name: 'bims',
  keys: [process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex')],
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
    req.user = await db.one('SELECT id, username, full_name, role, resident_id FROM users WHERE id=$1 AND active', [req.session.uid]);
    if (!req.user) req.session = null;
  }
  res.locals.user = req.user;
  res.locals.settings = await u.getSettings();
  res.locals.path = req.path;
  res.locals.flash = req.session && req.session.flash;
  if (req.session && req.session.flash) delete req.session.flash;
  Object.assign(res.locals, { fmtDate: u.fmtDate, age: u.age, fullName: u.fullName, badge: u.badge });
  next();
});

app.use(require('./routes/public'));
app.use('/portal', u.requireResident, require('./routes/portal'));
app.use(u.requireStaff, require('./routes/records'));
app.use(u.requireStaff, require('./routes/services'));
app.use(u.requireStaff, require('./routes/admin'));

app.use((req, res) => res.status(404).render('error', { title: 'Page not found', message: 'The page you are looking for does not exist.' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Something went wrong', message: 'An unexpected error occurred. Please try again.' });
});

const port = process.env.PORT || 3000;
db.init().then(() => {
  app.listen(port, () => console.log(`Barangay system running at http://localhost:${port}`));
}).catch((e) => {
  console.error('Could not start:', e);
  process.exit(1);
});
