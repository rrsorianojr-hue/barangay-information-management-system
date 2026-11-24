// Help & user guide for signed-in users. Staff see the whole guide; residents see the parts meant for them.
// The text comes from tools/guide/content.js (built into lib/guide.json); the Word and PDF files are in docs/guide.
const path = require('path');
const router = require('express').Router();

const FILES = {
  full: 'Mandaug-BIMS-User-Guide',
  residents: 'Mandaug-BIMS-Guide-for-Residents',
};
const isStaff = (user) => user && user.role !== 'resident';
const needLogin = (req, res, next) => (req.user ? next() : res.redirect('/login?next=' + encodeURIComponent(req.originalUrl)));

router.get('/help', needLogin, (req, res) => {
  const staff = isStaff(req.user);
  const guide = require('../lib/guide.json');
  const blocks = guide.blocks.filter((b) => staff || b.aud === 'all');
  res.render('help', { title: 'Help & user guide', blocks, DEV: guide.DEV, staff });
});

// /help/guide.pdf or /help/guide.docx: the staff edition for staff, the residents' edition for residents.
router.get('/help/guide.:ext', needLogin, (req, res, next) => {
  if (!['pdf', 'docx'].includes(req.params.ext)) return next();
  const name = FILES[isStaff(req.user) ? 'full' : 'residents'];
  res.set('Cache-Control', 'private, max-age=300');
  res.download(path.join(__dirname, '..', 'docs', 'guide', `${name}.${req.params.ext}`), `${name}.${req.params.ext}`);
});

module.exports = router;
