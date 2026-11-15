// Template editor, document issuance, online requests and permits.
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const docs = require('../lib/docs');
const { placeholders } = require('../lib/defaults');

const residentOptions = () =>
  db.q("SELECT id, first_name, middle_name, last_name, suffix, address FROM residents WHERE status='active' ORDER BY last_name, first_name LIMIT 5000");

/* ---------- Templates ---------- */

router.get('/templates', async (req, res) => {
  res.render('templates/list', { title: 'Templates', rows: await db.q('SELECT * FROM templates ORDER BY category, name') });
});

router.get('/templates/new', u.requireAdmin, (req, res) => {
  res.render('templates/form', { title: 'New template', t: { category: 'certificate', fee: 0, body: '<p><b>TO WHOM IT MAY CONCERN:</b></p><p>This is to certify that <b>{{full_name}}</b> ...</p>', active: true }, placeholders });
});

router.get('/templates/:id/edit', u.requireAdmin, async (req, res, next) => {
  const t = await db.one('SELECT * FROM templates WHERE id=$1', [u.toInt(req.params.id)]);
  if (!t) return next();
  res.render('templates/form', { title: 'Edit template', t, placeholders });
});

async function saveTemplate(req, res, id) {
  const b = req.body;
  const data = {
    name: u.clean(b.name),
    category: b.category === 'permit' ? 'permit' : 'certificate',
    fee: u.toNum(b.fee),
    body: u.sanitizeHtml(b.body),
    active: !!b.active,
    updated_at: new Date(),
  };
  const back = id ? `/templates/${id}/edit` : '/templates/new';
  if (!data.name || !u.clean(data.body)) {
    u.flash(req, 'danger', 'Template name and content are required.');
    return res.redirect(back);
  }
  if (await db.one('SELECT id FROM templates WHERE lower(name)=lower($1) AND id<>$2', [data.name, id || 0])) {
    u.flash(req, 'danger', 'Another template already uses that name.');
    return res.redirect(back);
  }
  const t = id ? await db.upd('templates', id, data) : await db.ins('templates', data);
  await u.audit(req, id ? 'updated' : 'added', 'template', t.id, t.name);
  u.flash(req, 'success', 'Template saved.');
  res.redirect('/templates');
}

router.post('/templates', u.requireAdmin, (req, res) => saveTemplate(req, res, null));
router.post('/templates/:id', u.requireAdmin, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  if (!(await db.one('SELECT id FROM templates WHERE id=$1', [id]))) return next();
  return saveTemplate(req, res, id);
});

/* ---------- Documents ---------- */

router.get('/documents', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const rows = await db.q(
    `SELECT d.*, r.first_name, r.middle_name, r.last_name, r.suffix, us.username AS issuer
     FROM documents d JOIN residents r ON r.id=d.resident_id LEFT JOIN users us ON us.id=d.issued_by
     WHERE $1='' OR (r.first_name||' '||r.last_name) ILIKE '%'||$1||'%' OR coalesce(d.control_no,'') ILIKE '%'||$1||'%' OR coalesce(d.template_name,'') ILIKE '%'||$1||'%'
     ORDER BY d.id DESC LIMIT 300`,
    [search]
  );
  res.render('documents/list', { title: 'Documents', rows, search });
});

router.get('/documents/new', async (req, res) => {
  res.render('documents/new', {
    title: 'Issue document',
    residents: await residentOptions(),
    templates: await db.q("SELECT id, name, fee FROM templates WHERE active AND category='certificate' ORDER BY name"),
    selected: u.toInt(req.query.resident),
  });
});

router.post('/documents', async (req, res) => {
  const b = req.body;
  const resident = await db.one("SELECT * FROM residents WHERE id=$1 AND status='active'", [u.toInt(b.resident_id)]);
  const template = await db.one("SELECT * FROM templates WHERE id=$1 AND active AND category='certificate'", [u.toInt(b.template_id)]);
  if (!resident || !template || !u.clean(b.purpose)) {
    u.flash(req, 'danger', 'Please choose a resident and a document, and state the purpose.');
    return res.redirect('/documents/new');
  }
  const cases = await docs.unsettledCases(resident.id);
  if (cases.length && !b.override) {
    u.flash(req, 'danger', `${u.fullName(resident)} has an unsettled case (${cases.map((c) => c.case_no).join(', ')}). Tick "Issue despite unsettled case" to continue.`);
    return res.redirect('/documents/new?resident=' + resident.id);
  }
  const doc = await docs.issueDocument(req, { resident, template, purpose: u.clean(b.purpose), or_no: u.clean(b.or_no), ctc_no: u.clean(b.ctc_no) });
  res.redirect(`/documents/${doc.id}/print`);
});

router.get('/documents/:id/print', async (req, res, next) => {
  const d = await db.one('SELECT * FROM documents WHERE id=$1', [u.toInt(req.params.id)]);
  if (!d) return next();
  res.render('print', {
    title: d.template_name,
    body: d.body,
    back: '/documents',
    meta: [['Control No.', d.control_no], ['O.R. No.', d.or_no], ['CTC No.', d.ctc_no], ['Amount paid', 'PHP ' + Number(d.amount).toFixed(2)], ['Date issued', u.fmtDate(d.issued_at)]],
    applicantSignature: true,
  });
});

/* ---------- Online requests ---------- */

router.get('/requests', async (req, res) => {
  const status = ['pending', 'approved', 'released', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  const rows = await db.q(
    `SELECT q.*, t.name AS template_name, t.fee, r.first_name, r.middle_name, r.last_name, r.suffix
     FROM requests q JOIN templates t ON t.id=q.template_id JOIN residents r ON r.id=q.resident_id
     WHERE q.status=$1 ORDER BY q.id DESC LIMIT 300`,
    [status]
  );
  res.render('requests/list', { title: 'Online requests', rows, status });
});

router.post('/requests/:id/:action', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const action = req.params.action;
  const r = await db.one('SELECT * FROM requests WHERE id=$1', [id]);
  if (!r || !['approve', 'reject', 'release'].includes(action)) return next();
  const template = await db.one('SELECT * FROM templates WHERE id=$1', [r.template_id]);
  const handled = { handled_by: req.user.id, handled_at: new Date() };

  if (action === 'approve' && r.status === 'pending') {
    const resident = await db.one('SELECT * FROM residents WHERE id=$1', [r.resident_id]);
    const cases = await docs.unsettledCases(resident.id);
    if (cases.length && !req.body.override) {
      u.flash(req, 'danger', `${u.fullName(resident)} has an unsettled case (${cases.map((c) => c.case_no).join(', ')}). Tick the override box to approve anyway.`);
      return res.redirect('/requests');
    }
    const doc = await docs.issueDocument(req, { resident, template, purpose: r.purpose, or_no: u.clean(req.body.or_no), ctc_no: u.clean(req.body.ctc_no) });
    await db.upd('requests', id, { status: 'approved', document_id: doc.id, ...handled });
    await u.notifyResident(r.resident_id, `Your ${template.name} is ready for pickup at the barangay hall. Fee: PHP ${Number(template.fee).toFixed(2)}.`);
    u.flash(req, 'success', 'Request approved and document prepared.');
    return res.redirect('/requests?status=approved');
  }
  if (action === 'reject' && r.status === 'pending') {
    const memo = u.clean(req.body.memo) || 'No reason given';
    await db.upd('requests', id, { status: 'rejected', memo, ...handled });
    await u.audit(req, 'rejected', 'request', id, memo);
    await u.notifyResident(r.resident_id, `Your request for ${template.name} was not approved: ${memo}`);
    u.flash(req, 'success', 'Request rejected.');
  }
  if (action === 'release' && r.status === 'approved') {
    await db.upd('requests', id, { status: 'released', ...handled });
    await u.audit(req, 'released', 'request', id, template.name);
    u.flash(req, 'success', 'Marked as released.');
    return res.redirect('/requests?status=approved');
  }
  res.redirect('/requests');
});

/* ---------- Permits ---------- */

const PERMIT_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'revoked'];

router.get('/permits', async (req, res) => {
  const status = PERMIT_STATUSES.includes(req.query.status) ? req.query.status : '';
  const search = String(req.query.q || '').trim();
  // Approved permits past their validity date are shown as expired.
  await db.q("UPDATE permits SET status='expired' WHERE status='approved' AND valid_until IS NOT NULL AND valid_until < $1", [u.today()]);
  const rows = await db.q(
    `SELECT * FROM permits WHERE ($1='' OR status=$1)
       AND ($2='' OR applicant_name ILIKE '%'||$2||'%' OR coalesce(business_name,'') ILIKE '%'||$2||'%' OR coalesce(permit_no,'') ILIKE '%'||$2||'%')
     ORDER BY id DESC LIMIT 300`,
    [status, search]
  );
  res.render('permits/list', { title: 'Permits', rows, status, search, statuses: PERMIT_STATUSES });
});

router.get('/permits/new', async (req, res) => {
  res.render('permits/form', {
    title: 'New permit application',
    residents: await residentOptions(),
    templates: await db.q("SELECT id, name, fee FROM templates WHERE active AND category='permit' ORDER BY name"),
  });
});

router.post('/permits', async (req, res) => {
  const b = req.body;
  const template = await db.one("SELECT * FROM templates WHERE id=$1 AND active AND category='permit'", [u.toInt(b.template_id)]);
  const resident = u.toInt(b.resident_id) ? await db.one('SELECT * FROM residents WHERE id=$1', [u.toInt(b.resident_id)]) : null;
  const applicant = u.clean(b.applicant_name) || (resident ? u.fullName(resident) : null);
  if (!template || !applicant) {
    u.flash(req, 'danger', 'Permit type and applicant are required.');
    return res.redirect('/permits/new');
  }
  const p = await db.ins('permits', {
    template_id: template.id,
    type: template.name,
    applicant_name: applicant,
    resident_id: resident ? resident.id : null,
    business_name: u.clean(b.business_name),
    address: u.clean(b.address),
    details: u.clean(b.details),
    fee: template.fee,
    created_by: req.user.id,
  });
  await db.ins('permit_logs', { permit_id: p.id, action: 'applied', note: 'Application encoded by staff', username: req.user.username });
  await u.audit(req, 'added', 'permit', p.id, `${template.name} for ${applicant}`);
  u.flash(req, 'success', 'Permit application recorded.');
  res.redirect('/permits/' + p.id);
});

router.get('/permits/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const p = await db.one('SELECT * FROM permits WHERE id=$1', [id]);
  if (!p) return next();
  const logs = await db.q('SELECT * FROM permit_logs WHERE permit_id=$1 ORDER BY id', [id]);
  const defaultValid = `${u.today().slice(0, 4)}-12-31`;
  res.render('permits/view', { title: `${p.type} — ${p.applicant_name}`, p, logs, defaultValid });
});

router.post('/permits/:id/action', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const p = await db.one('SELECT * FROM permits WHERE id=$1', [id]);
  if (!p) return next();
  const action = req.body.action;
  const note = u.clean(req.body.note);
  const changes = {};
  let label = 'note';
  if (action === 'approve' && ['pending', 'expired'].includes(p.status)) {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(req.body.valid_until || '') ? req.body.valid_until : null;
    if (!valid || valid < u.today()) {
      u.flash(req, 'danger', 'Please give a validity date that is today or later.');
      return res.redirect('/permits/' + id);
    }
    Object.assign(changes, { status: 'approved', valid_until: valid, or_no: u.clean(req.body.or_no), permit_no: p.permit_no || `PMT-${docs.year()}-${docs.pad(id)}` });
    label = p.status === 'expired' ? 'renewed' : 'approved';
    await u.notifyResident(p.resident_id, `Your ${p.type} application was approved. Valid until ${u.fmtDate(valid)}.`);
  } else if (action === 'reject' && p.status === 'pending') {
    changes.status = 'rejected';
    label = 'rejected';
    await u.notifyResident(p.resident_id, `Your ${p.type} application was not approved${note ? ': ' + note : '.'}`);
  } else if (action === 'revoke' && p.status === 'approved') {
    changes.status = 'revoked';
    label = 'revoked';
    await u.notifyResident(p.resident_id, `Your ${p.type} has been revoked${note ? ': ' + note : '.'}`);
  } else if (action !== 'note' || !note) {
    u.flash(req, 'danger', 'That action is not available for this permit.');
    return res.redirect('/permits/' + id);
  }
  if (Object.keys(changes).length) await db.upd('permits', id, changes);
  await db.ins('permit_logs', { permit_id: id, action: label, note, username: req.user.username });
  await u.audit(req, label, 'permit', id, `${p.type} for ${p.applicant_name}`);
  u.flash(req, 'success', 'Permit updated.');
  res.redirect('/permits/' + id);
});

router.get('/permits/:id/print', async (req, res, next) => {
  const p = await db.one('SELECT * FROM permits WHERE id=$1', [u.toInt(req.params.id)]);
  if (!p) return next();
  const template = p.template_id ? await db.one('SELECT * FROM templates WHERE id=$1', [p.template_id]) : null;
  if (p.status !== 'approved' || !template) {
    u.flash(req, 'danger', 'Only approved permits can be printed.');
    return res.redirect('/permits/' + p.id);
  }
  res.render('print', {
    title: p.type,
    body: await docs.permitBody(p, template),
    back: '/permits/' + p.id,
    meta: [['Permit No.', p.permit_no], ['O.R. No.', p.or_no], ['Amount paid', 'PHP ' + Number(p.fee).toFixed(2)], ['Valid until', u.fmtDate(p.valid_until)]],
    applicantSignature: false,
  });
});

module.exports = router;
