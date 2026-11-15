// Pages for residents who log in: request documents and permits, file complaints
// and incident reports, see notifications and their own record (read-only).
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const feedback = require('../lib/feedback');
const { FEEDBACK_TYPES } = require('../lib/content');
const { pad, year } = require('../lib/docs');

const INCIDENT_TYPES = ['Complaint', 'Dispute', 'Noise / disturbance', 'Theft', 'Physical injury', 'Property damage', 'Domestic', 'Other'];

async function myResident(req) {
  if (!req.user.resident_id) return null;
  return db.one(`SELECT r.*, h.household_no, s.name AS sitio, fh.first_name AS fh_first, fh.middle_name AS fh_middle, fh.last_name AS fh_last, fh.suffix AS fh_suffix
    FROM residents r LEFT JOIN households h ON h.id=r.household_id LEFT JOIN sitios s ON s.id=r.sitio_id
    LEFT JOIN families f ON f.id=r.family_id LEFT JOIN residents fh ON fh.id=f.head_resident_id WHERE r.id=$1`, [req.user.resident_id]);
}

const notVerified = (req, resident) => {
  if (resident && resident.status === 'active') return false;
  u.flash(req, 'danger', 'Your resident record must be verified by the barangay first.');
  return true;
};

router.get('/', async (req, res) => {
  const resident = await myResident(req);
  const rid = resident ? resident.id : 0;
  const [requests, permits, notifications, templates, concerns, incidents] = await Promise.all([
    db.q('SELECT r.*, t.name AS template_name, t.fee FROM requests r JOIN templates t ON t.id=r.template_id WHERE r.resident_id=$1 ORDER BY r.id DESC', [rid]),
    db.q('SELECT * FROM permits WHERE resident_id=$1 ORDER BY id DESC', [rid]),
    db.q('SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 30', [req.user.id]),
    db.q('SELECT id, name, category, fee FROM templates WHERE active ORDER BY category, name'),
    db.q('SELECT tracking_no, type, subject, status, anonymous, created_at FROM feedback WHERE user_id=$1 ORDER BY id DESC', [req.user.id]),
    db.q('SELECT id, case_no, type, status, incident_date FROM incidents WHERE reported_by=$1 ORDER BY id DESC', [req.user.id]),
  ]);
  const familyHead = resident && resident.fh_first ? u.fullName({ first_name: resident.fh_first, middle_name: resident.fh_middle, last_name: resident.fh_last, suffix: resident.fh_suffix }) : null;
  res.render('portal', {
    title: 'Resident portal', resident, familyHead, requests, permits, notifications, templates, concerns, incidents,
    types: FEEDBACK_TYPES, incidentTypes: INCIDENT_TYPES, today: u.today(), tab: String(req.query.tab || ''),
  });
});

// One form for both certificates and permits.
router.post('/requests', async (req, res) => {
  const resident = await myResident(req);
  if (notVerified(req, resident)) return res.redirect('/portal');
  const template = await db.one('SELECT * FROM templates WHERE id=$1 AND active', [u.toInt(req.body.template_id)]);
  if (!template) {
    u.flash(req, 'danger', 'Please choose a document or permit.');
    return res.redirect('/portal?tab=request');
  }
  if (template.category === 'certificate') {
    if (!u.clean(req.body.purpose)) {
      u.flash(req, 'danger', 'Please state the purpose of the document.');
      return res.redirect('/portal?tab=request');
    }
    const r = await db.ins('requests', { resident_id: resident.id, template_id: template.id, purpose: u.clean(req.body.purpose) });
    await u.audit(req, 'requested', 'request', r.id, template.name);
    u.flash(req, 'success', `Your request for ${template.name} was submitted. You will be notified here once it is ready.`);
  } else {
    if (!u.clean(req.body.address)) {
      u.flash(req, 'danger', 'Please give the location for the permit.');
      return res.redirect('/portal?tab=request');
    }
    const p = await db.ins('permits', {
      template_id: template.id, type: template.name, applicant_name: u.fullName(resident), resident_id: resident.id,
      business_name: u.clean(req.body.business_name), address: u.clean(req.body.address), details: u.clean(req.body.details || req.body.purpose),
      fee: template.fee, created_by: req.user.id,
    });
    await db.ins('permit_logs', { permit_id: p.id, action: 'applied', note: 'Submitted online by the resident', username: req.user.username });
    await u.audit(req, 'applied', 'permit', p.id, template.name);
    u.flash(req, 'success', `Your ${template.name} application was submitted.`);
  }
  res.redirect('/portal?tab=request');
});

router.post('/complaints', async (req, res) => {
  try {
    const no = await feedback.create(req, req.body, { userId: req.user.id });
    u.flash(req, 'success', `Submitted. Your tracking number is ${no}.` + (req.body.anonymous ? ' Barangay staff will not see your name.' : ''));
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  res.redirect('/portal?tab=complaint');
});

router.post('/incidents', async (req, res) => {
  const resident = await myResident(req);
  if (notVerified(req, resident)) return res.redirect('/portal?tab=incident');
  const b = req.body;
  if (!u.clean(b.details) || !u.clean(b.location)) {
    u.flash(req, 'danger', 'Please give the location and describe what happened.');
    return res.redirect('/portal?tab=incident');
  }
  let inc = await db.ins('incidents', {
    type: INCIDENT_TYPES.includes(b.type) ? b.type : 'Other',
    complainant: u.fullName(resident),
    respondent: u.clean(b.respondent),
    location: u.clean(b.location),
    incident_date: /^\d{4}-\d{2}-\d{2}$/.test(b.incident_date || '') ? b.incident_date : null,
    incident_time: u.clean(b.incident_time),
    details: u.clean(b.details),
    status: 'reported',
    source: 'online',
    reported_by: req.user.id,
  });
  inc = await db.upd('incidents', inc.id, { case_no: `CASE-${year()}-${pad(inc.id)}` });
  await db.ins('incident_logs', { incident_id: inc.id, action: 'reported online', note: null, username: req.user.username });
  await u.audit(req, 'reported', 'incident', inc.id, inc.case_no);
  u.flash(req, 'success', `Incident report ${inc.case_no} submitted. The barangay will review it and may contact you.`);
  res.redirect('/portal?tab=incident');
});

router.post('/notifications/read', async (req, res) => {
  await db.q('UPDATE notifications SET is_read=true WHERE user_id=$1', [req.user.id]);
  res.redirect('/portal?tab=notifications');
});

module.exports = router;
