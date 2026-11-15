// Dashboard, sitios, residents, households, families and incidents (blotter).
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const files = require('../lib/files');
const { pad, year } = require('../lib/docs');

const count = async (sql, params) => (await db.one(sql, params)).n;
// Sorts household numbers by their digits, so HH-2 comes before HH-10.
const HH_ORDER = "coalesce(nullif(regexp_replace(h.household_no, '\\D', '', 'g'), ''), '0')::numeric, h.household_no";
const sitioOptions = () => db.q('SELECT id, name FROM sitios ORDER BY name');

router.get('/dashboard', async (req, res) => {
  const seniorCutoff = `${Number(u.today().slice(0, 4)) - 60}${u.today().slice(4)}`;
  const stats = {
    residents: await count("SELECT count(*)::int n FROM residents WHERE status='active'"),
    households: await count('SELECT count(*)::int n FROM households'),
    families: await count('SELECT count(*)::int n FROM families'),
    pendingCerts: await count("SELECT count(*)::int n FROM requests WHERE status='pending'"),
    pendingPermits: await count("SELECT count(*)::int n FROM permits WHERE status='pending'"),
    openIncidents: await count("SELECT count(*)::int n FROM incidents WHERE status NOT IN ('resolved','dismissed')"),
    pendingResidents: await count("SELECT count(*)::int n FROM residents WHERE status='pending'"),
    newConcerns: await count("SELECT count(*)::int n FROM feedback WHERE status='received'"),
    male: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND sex='Male'"),
    female: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND sex='Female'"),
    voters: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND voter"),
    seniors: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND birthdate IS NOT NULL AND birthdate <= $1", [seniorCutoff]),
    pwd: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND is_pwd"),
    fourPs: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND is_4ps"),
  };
  const sitios = await db.q(`SELECT s.id, s.name,
      (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active') AS residents,
      (SELECT count(*)::int FROM households h WHERE h.sitio_id=s.id) AS households
    FROM sitios s ORDER BY s.name`);
  res.render('dashboard', { title: 'Dashboard', stats, sitios });
});

/* ---------- Sitios ---------- */

router.get('/sitios', async (req, res) => {
  const rows = await db.q(`SELECT s.*,
      (SELECT count(*)::int FROM households h WHERE h.sitio_id=s.id) AS households,
      (SELECT count(*)::int FROM families f JOIN households h ON h.id=f.household_id WHERE h.sitio_id=s.id) AS families,
      (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active') AS residents
    FROM sitios s ORDER BY s.name`);
  res.render('sitios', { title: 'Sitios', rows });
});

router.post('/sitios', async (req, res) => {
  const name = u.clean(req.body.name);
  if (!name) u.flash(req, 'danger', 'Please enter the sitio name.');
  else if (await db.one('SELECT id FROM sitios WHERE lower(name)=lower($1)', [name])) u.flash(req, 'danger', 'That sitio already exists.');
  else {
    const s = await db.ins('sitios', { name, notes: u.clean(req.body.notes) });
    await u.audit(req, 'added', 'sitio', s.id, name);
    u.flash(req, 'success', `Sitio ${name} added.`);
  }
  res.redirect('/sitios');
});

router.post('/sitios/:id', async (req, res) => {
  const id = u.toInt(req.params.id);
  const name = u.clean(req.body.name);
  if (name && !(await db.one('SELECT id FROM sitios WHERE lower(name)=lower($1) AND id<>$2', [name, id]))) {
    await db.upd('sitios', id, { name, notes: u.clean(req.body.notes) });
    await u.audit(req, 'updated', 'sitio', id, name);
    u.flash(req, 'success', 'Sitio updated.');
  } else u.flash(req, 'danger', 'Please enter a sitio name that is not already used.');
  res.redirect('/sitios');
});

router.post('/sitios/:id/delete', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const s = await db.one('SELECT * FROM sitios WHERE id=$1', [id]);
  if (s) {
    await db.q('DELETE FROM sitios WHERE id=$1', [id]);
    await u.audit(req, 'deleted', 'sitio', id, s.name);
    u.flash(req, 'success', `Sitio ${s.name} deleted. Its households and residents were kept without a sitio.`);
  }
  res.redirect('/sitios');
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
    sitio_id: u.toInt(b.sitio_id),
    household_id: u.toInt(b.household_id),
    relation_to_head: u.clean(b.relation_to_head),
    voter: !!b.voter,
    is_pwd: !!b.is_pwd,
    is_4ps: !!b.is_4ps,
    remarks: u.clean(b.remarks),
  };
}

const householdOptions = () => db.q(`SELECT h.id, h.household_no, h.address, s.name AS sitio FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id ORDER BY ${HH_ORDER}`);

// Keeps a resident's sitio and family consistent with the household they belong to.
async function placeResident(data, residentId) {
  if (data.household_id) {
    const h = await db.one('SELECT id, sitio_id FROM households WHERE id=$1', [data.household_id]);
    if (!h) data.household_id = null;
    else if (h.sitio_id) data.sitio_id = h.sitio_id;
  }
  if (residentId) {
    const cur = await db.one('SELECT household_id, family_id FROM residents WHERE id=$1', [residentId]);
    if (cur && cur.household_id !== data.household_id) {
      data.family_id = null;
      await db.q('UPDATE families SET head_resident_id=NULL WHERE head_resident_id=$1', [residentId]);
      await db.q('UPDATE households SET head_resident_id=NULL WHERE head_resident_id=$1', [residentId]);
    }
  }
  return data;
}

async function savePhoto(req, residentId) {
  const up = (req.files || []).find((f) => f.fieldname === 'photo');
  const old = await db.one('SELECT photo_id FROM residents WHERE id=$1', [residentId]);
  if (up) {
    const id = await files.save(up, { kind: 'image', isPublic: false });
    await db.upd('residents', residentId, { photo_id: id });
    if (old && old.photo_id) await files.remove(old.photo_id);
  } else if (req.body.photo_remove && old && old.photo_id) {
    await db.upd('residents', residentId, { photo_id: null });
    await files.remove(old.photo_id);
  }
}

router.get('/residents', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const status = ['active', 'pending', 'archived'].includes(req.query.status) ? req.query.status : 'active';
  const sitio = u.toInt(req.query.sitio) || 0;
  const page = Math.max(1, u.toInt(req.query.page) || 1);
  const where = `r.status=$1 AND ($3=0 OR r.sitio_id=$3) AND ($2='' OR (r.first_name||' '||coalesce(r.middle_name,'')||' '||r.last_name) ILIKE '%'||$2||'%'
    OR (r.first_name||' '||r.last_name) ILIKE '%'||$2||'%' OR (r.last_name||', '||r.first_name) ILIKE '%'||$2||'%'
    OR coalesce(r.address,'') ILIKE '%'||$2||'%')`;
  const total = await count(`SELECT count(*)::int n FROM residents r WHERE ${where}`, [status, search, sitio]);
  const rows = await db.q(
    `SELECT r.*, h.household_no, s.name AS sitio FROM residents r
     LEFT JOIN households h ON h.id=r.household_id LEFT JOIN sitios s ON s.id=r.sitio_id
     WHERE ${where} ORDER BY r.last_name, r.first_name LIMIT ${PER_PAGE} OFFSET $4`,
    [status, search, sitio, (page - 1) * PER_PAGE]
  );
  res.render('residents/list', { title: 'Residents', rows, search, status, sitio, sitios: await sitioOptions(), page, pages: Math.max(1, Math.ceil(total / PER_PAGE)), total });
});

router.get('/residents/new', async (req, res) => {
  const hid = u.toInt(req.query.household);
  const h = hid ? await db.one('SELECT sitio_id FROM households WHERE id=$1', [hid]) : null;
  res.render('residents/form', {
    title: 'Add resident',
    r: { citizenship: 'Filipino', household_id: hid, sitio_id: h ? h.sitio_id : u.toInt(req.query.sitio) },
    households: await householdOptions(), sitios: await sitioOptions(),
  });
});

router.post('/residents', files.upload, async (req, res) => {
  const data = await placeResident(residentFromBody(req.body));
  if (!data.first_name || !data.last_name) {
    return res.status(400).render('residents/form', { title: 'Add resident', r: req.body, households: await householdOptions(), sitios: await sitioOptions(), flash: { type: 'danger', message: 'First name and last name are required.' } });
  }
  const r = await db.ins('residents', data);
  try { await savePhoto(req, r.id); } catch (e) { if (e instanceof u.UserError) u.flash(req, 'warning', 'Resident saved, but the photo was not: ' + e.message); else throw e; }
  await u.audit(req, 'added', 'resident', r.id, u.fullName(r));
  if (!req.session.flash) u.flash(req, 'success', 'Resident added.');
  res.redirect('/residents/' + r.id);
});

router.get('/residents/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one(`SELECT r.*, h.household_no, s.name AS sitio, fh.first_name AS fh_first, fh.middle_name AS fh_middle, fh.last_name AS fh_last, fh.suffix AS fh_suffix
    FROM residents r LEFT JOIN households h ON h.id=r.household_id LEFT JOIN sitios s ON s.id=r.sitio_id
    LEFT JOIN families f ON f.id=r.family_id LEFT JOIN residents fh ON fh.id=f.head_resident_id WHERE r.id=$1`, [id]);
  if (!r) return next();
  const [documents, permits, incidents, history, account] = await Promise.all([
    db.q('SELECT id, control_no, template_name, purpose, issued_at FROM documents WHERE resident_id=$1 ORDER BY id DESC', [id]),
    db.q('SELECT id, permit_no, type, status, applied_at FROM permits WHERE resident_id=$1 ORDER BY id DESC', [id]),
    db.q('SELECT id, case_no, type, status, incident_date FROM incidents WHERE respondent_resident_id=$1 ORDER BY id DESC', [id]),
    db.q("SELECT * FROM audit_log WHERE entity='resident' AND entity_id=$1 ORDER BY id DESC LIMIT 30", [id]),
    db.one("SELECT username FROM users WHERE resident_id=$1 AND role='resident'", [id]),
  ]);
  const familyHead = r.fh_first ? u.fullName({ first_name: r.fh_first, middle_name: r.fh_middle, last_name: r.fh_last, suffix: r.fh_suffix }) : null;
  res.render('residents/view', { title: u.fullName(r), r, familyHead, documents, permits, incidents, history, account });
});

router.get('/residents/:id/edit', async (req, res, next) => {
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [u.toInt(req.params.id)]);
  if (!r) return next();
  res.render('residents/form', { title: 'Edit resident', r, households: await householdOptions(), sitios: await sitioOptions() });
});

router.post('/residents/:id', files.upload, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  if (!(await db.one('SELECT id FROM residents WHERE id=$1', [id]))) return next();
  const data = await placeResident(residentFromBody(req.body), id);
  if (!data.first_name || !data.last_name) {
    u.flash(req, 'danger', 'First name and last name are required.');
    return res.redirect(`/residents/${id}/edit`);
  }
  data.updated_at = new Date();
  const r = await db.upd('residents', id, data);
  try { await savePhoto(req, id); } catch (e) { if (e instanceof u.UserError) u.flash(req, 'warning', 'Record saved, but the photo was not: ' + e.message); else throw e; }
  await db.q("UPDATE users SET full_name=$1 WHERE resident_id=$2 AND role='resident'", [u.fullName(r), id]);
  await u.audit(req, 'updated', 'resident', id, u.fullName(r));
  if (!req.session.flash) u.flash(req, 'success', 'Resident record updated.');
  res.redirect('/residents/' + id);
});

router.post('/residents/:id/status', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const status = req.body.status;
  if (!['active', 'archived'].includes(status)) return next();
  const before = await db.one('SELECT status FROM residents WHERE id=$1', [id]);
  if (!before) return next();
  const r = await db.upd('residents', id, { status, updated_at: new Date() });
  if (status === 'archived') {
    await db.q('UPDATE households SET head_resident_id=NULL WHERE head_resident_id=$1', [id]);
    await db.q('UPDATE families SET head_resident_id=NULL WHERE head_resident_id=$1', [id]);
  }
  const action = status === 'archived' ? 'archived' : before.status === 'pending' ? 'verified' : 'restored';
  await u.audit(req, action, 'resident', id, u.fullName(r));
  if (action === 'verified') await u.notifyResident(id, 'Your resident record has been verified. You can now request documents and apply for permits.');
  u.flash(req, 'success', `Resident ${action}.`);
  res.redirect('/residents/' + id);
});

/* ---------- Households and families ---------- */

const householdFromBody = (b) => ({
  household_no: u.clean(b.household_no),
  sitio_id: u.toInt(b.sitio_id),
  address: u.clean(b.address),
  notes: u.clean(b.notes),
});

router.get('/households', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const sitio = u.toInt(req.query.sitio) || 0;
  const rows = await db.q(
    `SELECT h.*, s.name AS sitio,
       (SELECT count(*)::int FROM residents r WHERE r.household_id=h.id AND r.status<>'archived') AS members,
       (SELECT count(*)::int FROM families f WHERE f.household_id=h.id) AS families,
       hd.first_name, hd.middle_name, hd.last_name, hd.suffix
     FROM households h LEFT JOIN residents hd ON hd.id=h.head_resident_id LEFT JOIN sitios s ON s.id=h.sitio_id
     WHERE ($2=0 OR h.sitio_id=$2) AND ($1='' OR h.household_no ILIKE '%'||$1||'%' OR coalesce(h.address,'') ILIKE '%'||$1||'%'
       OR (coalesce(hd.first_name,'')||' '||coalesce(hd.last_name,'')) ILIKE '%'||$1||'%')
     ORDER BY s.name NULLS LAST, ${HH_ORDER} LIMIT 500`,
    [search, sitio]
  );
  res.render('households/list', { title: 'Households', rows, search, sitio, sitios: await sitioOptions() });
});

router.get('/households/new', async (req, res) => {
  const n = await count('SELECT coalesce(max(id),0)::int + 1 n FROM households');
  res.render('households/form', { title: 'Add household', h: { household_no: `HH-${pad(n)}`, sitio_id: u.toInt(req.query.sitio) }, sitios: await sitioOptions() });
});

// Printable name lists ordered by sitio and household number.
router.get('/households/print', async (req, res) => {
  const sitio = u.toInt(req.query.sitio) || 0;
  const scope = ['heads', 'members', 'all'].includes(req.query.scope) ? req.query.scope : 'all';
  const rows = await db.q(
    `SELECT h.id AS hid, h.household_no, h.address AS h_address, h.head_resident_id, s.name AS sitio,
       r.id, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate, r.sex, r.civil_status, r.relation_to_head,
       r.family_id, f.head_resident_id AS family_head
     FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id
     JOIN residents r ON r.household_id=h.id AND r.status='active'
     LEFT JOIN families f ON f.id=r.family_id
     WHERE ($1=0 OR h.sitio_id=$1)
     ORDER BY s.name NULLS LAST, ${HH_ORDER}, f.id NULLS LAST, (r.id=f.head_resident_id) DESC, r.birthdate NULLS LAST`,
    [sitio]
  );
  const list = rows.filter((r) => scope === 'all' || (scope === 'heads' ? r.id === r.head_resident_id : r.id !== r.head_resident_id));
  const sitioName = sitio ? (await db.one('SELECT name FROM sitios WHERE id=$1', [sitio]) || {}).name : null;
  res.render('households/print', { title: 'Household list', rows: list, scope, sitioName });
});

async function saveHousehold(req, res, id) {
  const data = householdFromBody(req.body);
  const back = id ? `/households/${id}/edit` : '/households/new';
  if (!data.household_no) {
    u.flash(req, 'danger', 'Household number is required.');
    return res.redirect(back);
  }
  if (await db.one('SELECT id FROM households WHERE household_no=$1 AND id<>$2', [data.household_no, id || 0])) {
    u.flash(req, 'danger', 'That household number is already in use.');
    return res.redirect(back);
  }
  const h = id ? await db.upd('households', id, data) : await db.ins('households', data);
  if (id) await db.q('UPDATE residents SET sitio_id=$1 WHERE household_id=$2', [h.sitio_id, id]);
  await u.audit(req, id ? 'updated' : 'added', 'household', h.id, h.household_no);
  u.flash(req, 'success', 'Household saved.');
  res.redirect('/households/' + h.id);
}

router.post('/households', (req, res) => saveHousehold(req, res, null));

router.get('/households/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const h = await db.one('SELECT h.*, s.name AS sitio FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id WHERE h.id=$1', [id]);
  if (!h) return next();
  const members = await db.q("SELECT * FROM residents WHERE household_id=$1 AND status<>'archived' ORDER BY birthdate NULLS LAST", [id]);
  const families = await db.q('SELECT * FROM families WHERE household_id=$1 ORDER BY id', [id]);
  for (const f of families) {
    f.members = members.filter((m) => m.family_id === f.id).sort((a, b) => (b.id === f.head_resident_id) - (a.id === f.head_resident_id));
    f.head = members.find((m) => m.id === f.head_resident_id) || null;
  }
  const others = members.filter((m) => !m.family_id || !families.some((f) => f.id === m.family_id));
  const candidates = await db.q("SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE status='active' AND household_id IS NULL ORDER BY last_name, first_name LIMIT 3000");
  res.render('households/view', { title: 'Household ' + h.household_no, h, members, families, others, candidates });
});

router.get('/households/:id/edit', async (req, res, next) => {
  const h = await db.one('SELECT * FROM households WHERE id=$1', [u.toInt(req.params.id)]);
  if (!h) return next();
  res.render('households/form', { title: 'Edit household', h, sitios: await sitioOptions() });
});

router.post('/households/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  if (!(await db.one('SELECT id FROM households WHERE id=$1', [id]))) return next();
  return saveHousehold(req, res, id);
});

// Puts a resident into this household (and optionally a family) with a relationship.
async function joinHousehold(h, rid, familyId, relation) {
  await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=$3, sitio_id=coalesce($4, sitio_id) WHERE id=$5',
    [h.id, familyId, relation, h.sitio_id, rid]);
}

router.post('/households/:id/families', async (req, res) => {
  const id = u.toInt(req.params.id);
  const h = await db.one('SELECT * FROM households WHERE id=$1', [id]);
  const rid = u.toInt(req.body.head_resident_id);
  const r = rid ? await db.one("SELECT * FROM residents WHERE id=$1 AND (household_id IS NULL OR household_id=$2)", [rid, id]) : null;
  if (h && r) {
    if (r.family_id) await db.q('UPDATE families SET head_resident_id=NULL WHERE head_resident_id=$1', [rid]);
    const f = await db.ins('families', { household_id: id, head_resident_id: rid, notes: u.clean(req.body.notes) });
    await joinHousehold(h, rid, f.id, 'Head');
    if (!h.head_resident_id) await db.upd('households', id, { head_resident_id: rid });
    await u.audit(req, 'added family', 'household', id, `${u.fullName(r)} as family head in ${h.household_no}`);
    u.flash(req, 'success', 'Family added.');
  } else u.flash(req, 'danger', 'Please choose the head of the family.');
  res.redirect('/households/' + id);
});

router.post('/households/:id/families/:fid/members', async (req, res) => {
  const id = u.toInt(req.params.id);
  const fid = u.toInt(req.params.fid);
  const h = await db.one('SELECT * FROM households WHERE id=$1', [id]);
  const f = await db.one('SELECT * FROM families WHERE id=$1 AND household_id=$2', [fid, id]);
  const rid = u.toInt(req.body.resident_id);
  const r = rid ? await db.one('SELECT * FROM residents WHERE id=$1 AND (household_id IS NULL OR household_id=$2)', [rid, id]) : null;
  if (h && f && r) {
    await joinHousehold(h, rid, fid, u.clean(req.body.relation_to_head));
    await u.audit(req, 'added member', 'household', id, `${u.fullName(r)} to family #${fid}`);
    u.flash(req, 'success', 'Member added to the family.');
  } else u.flash(req, 'danger', 'Please choose a resident to add.');
  res.redirect('/households/' + id);
});

router.post('/households/:id/families/:fid/head', async (req, res) => {
  const id = u.toInt(req.params.id);
  const fid = u.toInt(req.params.fid);
  const rid = u.toInt(req.body.resident_id);
  const m = await db.one('SELECT * FROM residents WHERE id=$1 AND family_id=$2 AND household_id=$3', [rid, fid, id]);
  const f = await db.one('SELECT * FROM families WHERE id=$1', [fid]);
  if (m && f) {
    if (f.head_resident_id && f.head_resident_id !== rid) await db.q("UPDATE residents SET relation_to_head=NULL WHERE id=$1 AND relation_to_head='Head'", [f.head_resident_id]);
    await db.upd('families', fid, { head_resident_id: rid });
    await db.upd('residents', rid, { relation_to_head: 'Head' });
    await db.q('UPDATE households SET head_resident_id=$1 WHERE id=$2 AND head_resident_id=$3', [rid, id, f.head_resident_id || 0]);
    await u.audit(req, 'set family head', 'household', id, u.fullName(m));
    u.flash(req, 'success', 'Family head updated. Please review the relationships of the other members.');
  }
  res.redirect('/households/' + id);
});

router.post('/households/:id/families/:fid/delete', async (req, res) => {
  const id = u.toInt(req.params.id);
  const fid = u.toInt(req.params.fid);
  const f = await db.one('SELECT * FROM families WHERE id=$1 AND household_id=$2', [fid, id]);
  if (f) {
    await db.q('UPDATE residents SET family_id=NULL WHERE family_id=$1', [fid]);
    await db.q('DELETE FROM families WHERE id=$1', [fid]);
    await u.audit(req, 'removed family', 'household', id, 'Family #' + fid);
    u.flash(req, 'success', 'Family removed. Its members stay in the household under "Other members".');
  }
  res.redirect('/households/' + id);
});

router.post('/households/:id/members', async (req, res) => {
  const id = u.toInt(req.params.id);
  const h = await db.one('SELECT * FROM households WHERE id=$1', [id]);
  const rid = u.toInt(req.body.resident_id);
  const r = rid ? await db.one('SELECT * FROM residents WHERE id=$1 AND household_id IS NULL', [rid]) : null;
  if (h && r) {
    await joinHousehold(h, rid, null, u.clean(req.body.relation_to_head));
    await u.audit(req, 'added member', 'household', id, `${u.fullName(r)} to ${h.household_no}`);
    u.flash(req, 'success', 'Member added to the household.');
  }
  res.redirect('/households/' + id);
});

router.post('/households/:id/members/:rid/remove', async (req, res) => {
  const id = u.toInt(req.params.id);
  const rid = u.toInt(req.params.rid);
  await db.q('UPDATE residents SET household_id=NULL, family_id=NULL, relation_to_head=NULL WHERE id=$1 AND household_id=$2', [rid, id]);
  await db.q('UPDATE households SET head_resident_id=NULL WHERE id=$1 AND head_resident_id=$2', [id, rid]);
  await db.q('UPDATE families SET head_resident_id=NULL WHERE household_id=$1 AND head_resident_id=$2', [id, rid]);
  await u.audit(req, 'removed member', 'household', id, 'Resident #' + rid);
  u.flash(req, 'success', 'Member removed from the household.');
  res.redirect('/households/' + id);
});

router.post('/households/:id/head', async (req, res) => {
  const id = u.toInt(req.params.id);
  const rid = u.toInt(req.body.resident_id);
  const member = await db.one('SELECT * FROM residents WHERE id=$1 AND household_id=$2', [rid, id]);
  if (member) {
    await db.upd('households', id, { head_resident_id: rid });
    await u.audit(req, 'set household head', 'household', id, u.fullName(member));
    u.flash(req, 'success', 'Household head updated.');
  }
  res.redirect('/households/' + id);
});

router.post('/households/:id/delete', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const h = await db.one('SELECT * FROM households WHERE id=$1', [id]);
  if (h) {
    await db.q('UPDATE residents SET household_id=NULL, family_id=NULL, relation_to_head=NULL WHERE household_id=$1', [id]);
    await db.q('DELETE FROM households WHERE id=$1', [id]);
    await u.audit(req, 'deleted', 'household', id, h.household_no);
    u.flash(req, 'success', 'Household deleted. Its members were kept as residents.');
  }
  res.redirect('/households');
});

/* ---------- Incidents and blotter ---------- */

const INCIDENT_STATUSES = ['reported', 'open', 'under mediation', 'resolved', 'dismissed'];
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
  res.render('incidents/list', { title: 'Blotter and incidents', rows, status, search, statuses: INCIDENT_STATUSES, today: u.today() });
});

router.get('/incidents/new', async (req, res) => {
  const residents = await db.q("SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE status='active' ORDER BY last_name, first_name LIMIT 5000");
  res.render('incidents/form', { title: 'Record blotter entry', residents, types: INCIDENT_TYPES, today: u.today() });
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
    status: 'open',
    source: 'staff',
    created_by: req.user.id,
  });
  inc = await db.upd('incidents', inc.id, { case_no: `CASE-${year()}-${pad(inc.id)}` });
  await db.ins('incident_logs', { incident_id: inc.id, action: 'recorded', note: 'Entered in the barangay blotter', username: req.user.username });
  await u.audit(req, 'logged', 'incident', inc.id, inc.case_no);
  u.flash(req, 'success', 'Blotter entry recorded.');
  res.redirect('/incidents/' + inc.id);
});

// Printable blotter report for a date range.
router.get('/incidents/report', async (req, res) => {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : `${year()}-01-01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : u.today();
  const status = INCIDENT_STATUSES.includes(req.query.status) ? req.query.status : '';
  const rows = await db.q(
    `SELECT * FROM incidents WHERE coalesce(incident_date, to_char(created_at,'YYYY-MM-DD')) BETWEEN $1 AND $2 AND ($3='' OR status=$3)
     ORDER BY coalesce(incident_date, to_char(created_at,'YYYY-MM-DD')), id`,
    [from, to, status]
  );
  res.render('incidents/report', { title: 'Blotter report', rows, from, to, status });
});

router.get('/incidents/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT i.*, us.username AS reporter FROM incidents i LEFT JOIN users us ON us.id=i.reported_by WHERE i.id=$1', [id]);
  if (!inc) return next();
  const logs = await db.q('SELECT * FROM incident_logs WHERE incident_id=$1 ORDER BY id', [id]);
  res.render('incidents/view', { title: inc.case_no, inc, logs, statuses: INCIDENT_STATUSES });
});

router.get('/incidents/:id/print', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  const logs = await db.q('SELECT * FROM incident_logs WHERE incident_id=$1 ORDER BY id', [id]);
  res.render('incidents/print', { title: 'Blotter entry ' + inc.case_no, inc, logs });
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
  if (inc.reported_by && status !== inc.status) {
    await db.ins('notifications', { user_id: inc.reported_by, message: `Your incident report ${inc.case_no} is now "${status}".` });
  }
  u.flash(req, 'success', 'Incident updated.');
  res.redirect('/incidents/' + id);
});

module.exports = router;
