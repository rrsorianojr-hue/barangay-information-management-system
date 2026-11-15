// Pages for residents who log in: request documents, apply for permits, follow status.
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');

async function myResident(req) {
  return req.user.resident_id ? db.one('SELECT * FROM residents WHERE id=$1', [req.user.resident_id]) : null;
}

router.get('/', async (req, res) => {
  const resident = await myResident(req);
  const rid = resident ? resident.id : 0;
  const [requests, permits, notifications, templates] = await Promise.all([
    db.q('SELECT r.*, t.name AS template_name, t.fee FROM requests r JOIN templates t ON t.id=r.template_id WHERE r.resident_id=$1 ORDER BY r.id DESC', [rid]),
    db.q('SELECT * FROM permits WHERE resident_id=$1 ORDER BY id DESC', [rid]),
    db.q('SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 20', [req.user.id]),
    db.q('SELECT id, name, category, fee FROM templates WHERE active ORDER BY name'),
  ]);
  res.render('portal', { title: 'Resident portal', resident, requests, permits, notifications, templates });
});

router.post('/requests', async (req, res) => {
  const resident = await myResident(req);
  const template = await db.one("SELECT * FROM templates WHERE id=$1 AND active AND category='certificate'", [u.toInt(req.body.template_id)]);
  if (!resident || resident.status !== 'active') u.flash(req, 'danger', 'Your resident record must be verified by the barangay before you can request documents.');
  else if (!template || !u.clean(req.body.purpose)) u.flash(req, 'danger', 'Please choose a document and state its purpose.');
  else {
    const r = await db.ins('requests', { resident_id: resident.id, template_id: template.id, purpose: u.clean(req.body.purpose) });
    await u.audit(req, 'requested', 'request', r.id, template.name);
    u.flash(req, 'success', 'Request submitted. You will be notified here once it is processed.');
  }
  res.redirect('/portal');
});

router.post('/permits', async (req, res) => {
  const resident = await myResident(req);
  const template = await db.one("SELECT * FROM templates WHERE id=$1 AND active AND category='permit'", [u.toInt(req.body.template_id)]);
  if (!resident || resident.status !== 'active') u.flash(req, 'danger', 'Your resident record must be verified by the barangay before you can apply for permits.');
  else if (!template || !u.clean(req.body.address)) u.flash(req, 'danger', 'Please choose a permit type and give the location.');
  else {
    const p = await db.ins('permits', {
      template_id: template.id,
      type: template.name,
      applicant_name: u.fullName(resident),
      resident_id: resident.id,
      business_name: u.clean(req.body.business_name),
      address: u.clean(req.body.address),
      details: u.clean(req.body.details),
      fee: template.fee,
      created_by: req.user.id,
    });
    await db.ins('permit_logs', { permit_id: p.id, action: 'applied', note: 'Submitted online by the resident', username: req.user.username });
    await u.audit(req, 'applied', 'permit', p.id, template.name);
    u.flash(req, 'success', 'Permit application submitted.');
  }
  res.redirect('/portal');
});

router.post('/notifications/read', async (req, res) => {
  await db.q('UPDATE notifications SET is_read=true WHERE user_id=$1', [req.user.id]);
  res.redirect('/portal');
});

module.exports = router;
