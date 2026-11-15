// Dashboard, residents, households and incidents.
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const { pad, year } = require('../lib/docs');

const count = async (sql, params) => (await db.one(sql, params)).n;

router.get('/dashboard', async (req, res) => {
  const seniorCutoff = `${Number(u.today().slice(0, 4)) - 60}${u.today().slice(4)}`;
  const stats = {
    residents: await count("SELECT count(*)::int n FROM residents WHERE status='active'"),
    households: await count('SELECT count(*)::int n FROM households'),
    documents: await count('SELECT count(*)::int n FROM documents'),
    pendingRequests: await count("SELECT count(*)::int n FROM requests WHERE status='pending'"),
    pendingPermits: await count("SELECT count(*)::int n FROM permits WHERE status='pending'"),
    openIncidents: await count("SELECT count(*)::int n FROM incidents WHERE status NOT IN ('resolved','dismissed')"),
    pendingResidents: await count("SELECT count(*)::int n FROM residents WHERE status='pending'"),
    male: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND sex='Male'"),
    female: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND sex='Female'"),
    voters: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND voter"),
    seniors: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND birthdate IS NOT NULL AND birthdate <= $1", [seniorCutoff]),
    pwd: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND is_pwd"),
    fourPs: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND is_4ps"),
  };
  const activity = await db.q('SELECT * FROM audit_log ORDER BY id DESC LIMIT 12');
  res.render('dashboard', { title: 'Dashboard', stats, activity });
});

/* ---------- Residents ---------- */

const PER_PAGE = 50;

function residentFromBody(b) {
  return {
    first_name: u.clean(b.first_name),
    middle_name: u.clean(b.middle_name),
    last_name: u.clean(b.last_name),
    suffix: u.clean(b.suffix),
    birthdate: /^\d{4}-\d{2}-\d{2}$/.test(b.birthdate || '') ? b.birthdate : null,
    sex: u.clean(b.sex),
    civil_status: u.clean(b.civil_status),
    citizenship: u.clean(b.citizenship),
    occupation: u.clean(b.occupation),
    phone: u.clean(b.phone),
    email: u.clean(b.email),
    address: u.clean(b.address),
    purok: u.clean(b.purok),
    household_id: u.toInt(b.household_id),
    relation_to_head: u.clean(b.relation_to_head),
    voter: !!b.voter,
    is_pwd: !!b.is_pwd,
    is_4ps: !!b.is_4ps,
    remarks: u.clean(b.remarks),
  };
}

const householdOptions = () => db.q('SELECT id, household_no, address FROM households ORDER BY household_no');

router.get('/residents', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const status = ['active', 'pending', 'archived'].includes(req.query.status) ? req.query.status : 'active';
  const page = Math.max(1, u.toInt(req.query.page) || 1);
  const where = `r.status=$1 AND ($2='' OR (r.first_name||' '||coalesce(r.middle_name,'')||' '||r.last_name) ILIKE '%'||$2||'%'
    OR (r.first_name||' '||r.last_name) ILIKE '%'||$2||'%' OR (r.last_name||', '||r.first_name) ILIKE '%'||$2||'%'
    OR coalesce(r.address,'') ILIKE '%'||$2||'%' OR coalesce(r.purok,'') ILIKE '%'||$2||'%')`;
  const total = await count(`SELECT count(*)::int n FROM residents r WHERE ${where}`, [status, search]);
  const rows = await db.q(
    `SELECT r.*, h.household_no FROM residents r LEFT JOIN households h ON h.id=r.household_id
     WHERE ${where} ORDER BY r.last_name, r.first_name LIMIT ${PER_PAGE} OFFSET $3`,
    [status, search, (page - 1) * PER_PAGE]
  );
  res.render('residents/list', { title: 'Residents', rows, search, status, page, pages: Math.max(1, Math.ceil(total / PER_PAGE)), total });
});

router.get('/residents/new', async (req, res) => {
  res.render('residents/form', { title: 'Add resident', r: { citizenship: 'Filipino', household_id: u.toInt(req.query.household) }, households: await householdOptions() });
});

router.post('/residents', async (req, res) => {
  const data = residentFromBody(req.body);
  if (!data.first_name || !data.last_name) {
    return res.status(400).render('residents/form', { title: 'Add resident', r: req.body, households: await householdOptions(), flash: { type: 'danger', message: 'First name and last name are required.' } });
  }
  const r = await db.ins('residents', data);
  await u.audit(req, 'added', 'resident', r.id, u.fullName(r));
  u.flash(req, 'success', 'Resident added.');
  res.redirect('/residents/' + r.id);
});

router.get('/residents/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT r.*, h.household_no FROM residents r LEFT JOIN households h ON h.id=r.household_id WHERE r.id=$1', [id]);
  if (!r) return next();
  const [documents, permits, incidents, history, account] = await Promise.all([
    db.q('SELECT id, control_no, template_name, purpose, issued_at FROM documents WHERE resident_id=$1 ORDER BY id DESC', [id]),
    db.q('SELECT id, permit_no, type, status, applied_at FROM permits WHERE resident_id=$1 ORDER BY id DESC', [id]),
    db.q('SELECT id, case_no, type, status, incident_date FROM incidents WHERE respondent_resident_id=$1 ORDER BY id DESC', [id]),
    db.q("SELECT * FROM audit_log WHERE entity='resident' AND entity_id=$1 ORDER BY id DESC LIMIT 30", [id]),
    db.one("SELECT username FROM users WHERE resident_id=$1 AND role='resident'", [id]),
  ]);
  res.render('residents/view', { title: u.fullName(r), r, documents, permits, incidents, history, account });
});

router.get('/residents/:id/edit', async (req, res, next) => {
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [u.toInt(req.params.id)]);
  if (!r) return next();
  res.render('residents/form', { title: 'Edit resident', r, households: await householdOptions() });
});

router.post('/residents/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const data = residentFromBody(req.body);
  if (!(await db.one('SELECT id FROM residents WHERE id=$1', [id]))) return next();
  if (!data.first_name || !data.last_name) {
    u.flash(req, 'danger', 'First name and last name are required.');
    return res.redirect(`/residents/${id}/edit`);
  }
  data.updated_at = new Date();
  const r = await db.upd('residents', id, data);
  await db.q("UPDATE users SET full_name=$1 WHERE resident_id=$2 AND role='resident'", [u.fullName(r), id]);
  await u.audit(req, 'updated', 'resident', id, u.fullName(r));
  u.flash(req, 'success', 'Resident record updated.');
  res.redirect('/residents/' + id);
});

router.post('/residents/:id/status', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const status = req.body.status;
  if (!['active', 'archived'].includes(status)) return next();
  const before = await db.one('SELECT status FROM residents WHERE id=$1', [id]);
  if (!before) return next();
  const r = await db.upd('residents', id, { status, updated_at: new Date() });
  if (status === 'archived') await db.q('UPDATE households SET head_resident_id=NULL WHERE head_resident_id=$1', [id]);
  const action = status === 'archived' ? 'archived' : before.status === 'pending' ? 'verified' : 'restored';
  await u.audit(req, action, 'resident', id, u.fullName(r));
  if (action === 'verified') await u.notifyResident(id, 'Your resident record has been verified. You can now request documents and apply for permits.');
  u.flash(req, 'success', `Resident ${action}.`);
  res.redirect('/residents/' + id);
});

/* ---------- Households ---------- */

const householdFromBody = (b) => ({
  household_no: u.clean(b.household_no),
  address: u.clean(b.address),
  purok: u.clean(b.purok),
  notes: u.clean(b.notes),
});

router.get('/households', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const rows = await db.q(
    `SELECT h.*, (SELECT count(*)::int FROM residents r WHERE r.household_id=h.id AND r.status<>'archived') AS members,
       hd.first_name, hd.middle_name, hd.last_name, hd.suffix
     FROM households h LEFT JOIN residents hd ON hd.id=h.head_resident_id
     WHERE $1='' OR h.household_no ILIKE '%'||$1||'%' OR coalesce(h.address,'') ILIKE '%'||$1||'%' OR coalesce(h.purok,'') ILIKE '%'||$1||'%'
       OR (coalesce(hd.first_name,'')||' '||coalesce(hd.last_name,'')) ILIKE '%'||$1||'%'
     ORDER BY h.household_no LIMIT 300`,
    [search]
  );
  res.render('households/list', { title: 'Households', rows, search });
});

router.get('/households/new', async (req, res) => {
  const n = await count('SELECT coalesce(max(id),0)::int + 1 n FROM households');
  res.render('households/form', { title: 'Add household', h: { household_no: `HH-${pad(n)}` } });
});

async function saveHousehold(req, res, id) {
  const data = householdFromBody(req.body);
  const back = id ? `/households/${id}/edit` : '/households/new';
  if (!data.household_no) {
    u.flash(req, 'danger', 'Household number is required.');
    return res.redirect(back);
  }
  const clash = await db.one('SELECT id FROM households WHERE household_no=$1 AND id<>$2', [data.household_no, id || 0]);
  if (clash) {
    u.flash(req, 'danger', 'That household number is already in use.');
    return res.redirect(back);
  }
  const h = id ? await db.upd('households', id, data) : await db.ins('households', data);
  await u.audit(req, id ? 'updated' : 'added', 'household', h.id, h.household_no);
  u.flash(req, 'success', 'Household saved.');
  res.redirect('/households/' + h.id);
}

router.post('/households', (req, res) => saveHousehold(req, res, null));

router.get('/households/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const h = await db.one('SELECT * FROM households WHERE id=$1', [id]);
  if (!h) return next();
  const members = await db.q("SELECT * FROM residents WHERE household_id=$1 AND status<>'archived' ORDER BY (id=$2) DESC, birthdate", [id, h.head_resident_id || 0]);
  const candidates = await db.q("SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE status='active' AND household_id IS NULL ORDER BY last_name, first_name LIMIT 2000");
  res.render('households/view', { title: 'Household ' + h.household_no, h, members, candidates });
});

router.get('/households/:id/edit', async (req, res, next) => {
  const h = await db.one('SELECT * FROM households WHERE id=$1', [u.toInt(req.params.id)]);
  if (!h) return next();
  res.render('households/form', { title: 'Edit household', h });
});

router.post('/households/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  if (!(await db.one('SELECT id FROM households WHERE id=$1', [id]))) return next();
  return saveHousehold(req, res, id);
});

router.post('/households/:id/members', async (req, res) => {
  const id = u.toInt(req.params.id);
  const rid = u.toInt(req.body.resident_id);
  const h = await db.one('SELECT * FROM households WHERE id=$1', [id]);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [rid]);
  if (h && r) {
    await db.upd('residents', rid, { household_id: id, relation_to_head: u.clean(req.body.relation_to_head) });
    await u.audit(req, 'added member', 'household', id, `${u.fullName(r)} to ${h.household_no}`);
    u.flash(req, 'success', 'Member added to household.');
  }
  res.redirect('/households/' + id);
});

router.post('/households/:id/members/:rid/remove', async (req, res) => {
  const id = u.toInt(req.params.id);
  const rid = u.toInt(req.params.rid);
  await db.q('UPDATE residents SET household_id=NULL, relation_to_head=NULL WHERE id=$1 AND household_id=$2', [rid, id]);
  await db.q('UPDATE households SET head_resident_id=NULL WHERE id=$1 AND head_resident_id=$2', [id, rid]);
  await u.audit(req, 'removed member', 'household', id, 'Resident #' + rid);
  u.flash(req, 'success', 'Member removed from household.');
  res.redirect('/households/' + id);
});

router.post('/households/:id/head', async (req, res) => {
  const id = u.toInt(req.params.id);
  const rid = u.toInt(req.body.resident_id);
  const member = await db.one('SELECT * FROM residents WHERE id=$1 AND household_id=$2', [rid, id]);
  if (member) {
    await db.upd('households', id, { head_resident_id: rid });
    await db.upd('residents', rid, { relation_to_head: 'Head' });
    await u.audit(req, 'set head', 'household', id, u.fullName(member));
    u.flash(req, 'success', 'Household head updated.');
  }
  res.redirect('/households/' + id);
});

router.post('/households/:id/delete', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const h = await db.one('SELECT * FROM households WHERE id=$1', [id]);
  if (h) {
    await db.q('UPDATE residents SET household_id=NULL, relation_to_head=NULL WHERE household_id=$1', [id]);
    await db.q('DELETE FROM households WHERE id=$1', [id]);
    await u.audit(req, 'deleted', 'household', id, h.household_no);
    u.flash(req, 'success', 'Household deleted. Its members were kept as residents.');
  }
  res.redirect('/households');
});

/* ---------- Incidents ---------- */

const INCIDENT_STATUSES = ['open', 'under mediation', 'resolved', 'dismissed'];
const INCIDENT_TYPES = ['Complaint', 'Dispute', 'Noise / disturbance', 'Theft', 'Physical injury', 'Property damage', 'Domestic', 'Other'];

router.get('/incidents', async (req, res) => {
  const status = INCIDENT_STATUSES.includes(req.query.status) ? req.query.status : '';
  const search = String(req.query.q || '').trim();
  const rows = await db.q(
    `SELECT * FROM incidents WHERE ($1='' OR status=$1)
       AND ($2='' OR coalesce(complainant,'') ILIKE '%'||$2||'%' OR coalesce(respondent,'') ILIKE '%'||$2||'%' OR coalesce(case_no,'') ILIKE '%'||$2||'%')
     ORDER BY id DESC LIMIT 300`,
    [status, search]
  );
  res.render('incidents/list', { title: 'Incidents', rows, status, search, statuses: INCIDENT_STATUSES });
});

router.get('/incidents/new', async (req, res) => {
  const residents = await db.q("SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE status='active' ORDER BY last_name, first_name LIMIT 5000");
  res.render('incidents/form', { title: 'Log incident', residents, types: INCIDENT_TYPES, today: u.today() });
});

router.post('/incidents', async (req, res) => {
  const b = req.body;
  if (!u.clean(b.complainant) || !u.clean(b.details)) {
    u.flash(req, 'danger', 'Complainant and details are required.');
    return res.redirect('/incidents/new');
  }
  const rid = u.toInt(b.respondent_resident_id);
  const linked = rid ? await db.one('SELECT * FROM residents WHERE id=$1', [rid]) : null;
  let inc = await db.ins('incidents', {
    type: u.clean(b.type),
    complainant: u.clean(b.complainant),
    respondent: u.clean(b.respondent) || (linked ? u.fullName(linked) : null),
    respondent_resident_id: linked ? linked.id : null,
    location: u.clean(b.location),
    incident_date: u.clean(b.incident_date),
    incident_time: u.clean(b.incident_time),
    details: u.clean(b.details),
    created_by: req.user.id,
  });
  inc = await db.upd('incidents', inc.id, { case_no: `CASE-${year()}-${pad(inc.id)}` });
  await db.ins('incident_logs', { incident_id: inc.id, action: 'logged', note: 'Incident recorded', username: req.user.username });
  await u.audit(req, 'logged', 'incident', inc.id, inc.case_no);
  u.flash(req, 'success', 'Incident logged.');
  res.redirect('/incidents/' + inc.id);
});

router.get('/incidents/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  const logs = await db.q('SELECT * FROM incident_logs WHERE incident_id=$1 ORDER BY id', [id]);
  res.render('incidents/view', { title: inc.case_no, inc, logs, statuses: INCIDENT_STATUSES });
});

router.post('/incidents/:id/update', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  const status = INCIDENT_STATUSES.includes(req.body.status) ? req.body.status : inc.status;
  const note = u.clean(req.body.note);
  const resolution = u.clean(req.body.resolution);
  if (status === 'resolved' && !resolution && !inc.resolution) {
    u.flash(req, 'danger', 'Please describe the resolution before marking the case resolved.');
    return res.redirect('/incidents/' + id);
  }
  await db.upd('incidents', id, { status, resolution: resolution || inc.resolution });
  const action = status !== inc.status ? `status: ${inc.status} → ${status}` : 'note';
  await db.ins('incident_logs', { incident_id: id, action, note: [note, resolution && 'Resolution: ' + resolution].filter(Boolean).join(' — ') || null, username: req.user.username });
  await u.audit(req, 'updated', 'incident', id, `${inc.case_no} ${action}`);
  u.flash(req, 'success', 'Incident updated.');
  res.redirect('/incidents/' + id);
});

module.exports = router;
