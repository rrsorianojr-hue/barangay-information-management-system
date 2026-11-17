// Katarungang Pambarangay (RA 7160, Book III, Title I, Chapter 7) Official Forms & CFA Generator
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');

const KP_FORMS = {
  summons: {
    code: 'KP Form No. 9',
    title: 'SUMMONS',
    subtitle: 'Office of the Punong Barangay',
  },
  hearing: {
    code: 'KP Form No. 8',
    title: 'NOTICE OF HEARING (MEDIATION PROCEEDINGS)',
    subtitle: 'Office of the Punong Barangay',
  },
  settlement: {
    code: 'KP Form No. 16',
    title: 'AMICABLE SETTLEMENT',
    subtitle: 'Office of the Lupong Tagapamayapa',
  },
  cfa: {
    code: 'KP Form No. 20 / 20-A',
    title: 'CERTIFICATION TO FILE ACTION (CFA)',
    subtitle: 'Office of the Lupong Tagapamayapa',
  },
};

router.get('/incidents/:id/kp/:form', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const formKey = String(req.params.form || '').toLowerCase();
  const form = KP_FORMS[formKey];
  if (!id || !form) return next();

  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();

  const hearingDate = /^\d{4}-\d{2}-\d{2}$/.test(req.query.hearing_date || '') ? req.query.hearing_date : u.today();
  const hearingTime = String(req.query.hearing_time || '9:00 AM').trim().slice(0, 40);
  const cfaReason = String(req.query.cfa_reason || 'No settlement or conciliation was reached within the prescribed period under RA 7160.').trim().slice(0, 500);
  const luponSecretary = String(req.query.lupon_secretary || '').trim().slice(0, 120);

  await db.ins('incident_logs', {
    incident_id: id,
    action: `generated ${form.code}`,
    note: `${form.title}${formKey === 'summons' || formKey === 'hearing' ? ` (Hearing: ${u.fmtDate(hearingDate)} at ${hearingTime})` : ''}`,
    username: req.user.username,
  });
  await u.audit(req, 'printed', 'katarungang pambarangay', id, `${inc.case_no} — ${form.code} (${form.title})`);

  res.render('incidents/kp-print', {
    title: `${form.code} — ${inc.case_no}`,
    inc,
    formKey,
    form,
    hearingDate,
    hearingTime,
    cfaReason,
    luponSecretary,
    issuedDate: u.today(),
  });
});

module.exports = router;