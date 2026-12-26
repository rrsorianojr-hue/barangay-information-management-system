// Dashboard, sitios, residents, households, families and incidents (blotter).
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const files = require('../lib/files');
const { pad, year } = require('../lib/docs');
const rf = require('../lib/resident-fields');
const crypto = require('crypto');
const multer = require('multer');
const XLSX = require('xlsx');
const ExcelJS = require('exceljs');
const bcrypt = require('bcryptjs');

const count = async (sql, params) => (await db.one(sql, params)).n;
const SITIO_ORDER = "coalesce(nullif(regexp_replace(s.sitio_no, '\\D', '', 'g'), ''), '999999')::numeric, s.sitio_no NULLS LAST, s.name";
const HH_ORDER = "coalesce(nullif(regexp_replace(h.household_no, '\\D', '', 'g'), ''), '0')::numeric, h.household_no";

// Letter is ONLY shown when there are 2 or more families in the same household (A, B, C, D...).
// Single-family households do not display 'A'.
const FAMILY_LETTER = `CASE WHEN (SELECT count(*) FROM families f3 WHERE f3.household_id=f.household_id) > 1
  THEN chr(64 + (SELECT count(*) FROM families f2 WHERE f2.household_id=f.household_id AND f2.id<=f.id)::int)
  ELSE NULL END`;

const LIVING = "('active','pending')";
const sitioOptions = () => db.q(`SELECT s.id, s.name, s.sitio_no FROM sitios s ORDER BY ${SITIO_ORDER}`);
const residentOptions = () => db.q("SELECT id, first_name, middle_name, last_name, suffix, phone, email FROM residents WHERE status='active' ORDER BY last_name, first_name LIMIT 5000");
const editableSitios = async (user) => (await sitioOptions()).filter((s) => u.canEditSitio(user, s.id));

function deny(req, res, back) {
  u.flash(req, 'danger', u.SITIO_DENIED);
  res.redirect(back);
}

function denyModule(req, res, back) {
  u.flash(req, 'danger', u.MODULE_DENIED);
  res.redirect(back);
}

router.get('/dashboard', async (req, res) => {
  const seniorCutoff = `${Number(u.today().slice(0, 4)) - 60}${u.today().slice(4)}`;
  const assignedSitios = u.getUserSitioIds(req.user); // null = all sitios; [] = none
  const hasSitioScope = assignedSitios !== null;
  const scopeList = assignedSitios && assignedSitios.length ? assignedSitios : [0];

  const pendingResidentsSql = hasSitioScope
    ? "SELECT count(*)::int n FROM residents WHERE status='pending' AND sitio_id = ANY($1::int[])"
    : "SELECT count(*)::int n FROM residents WHERE status='pending'";
  const pendingResidentsParams = hasSitioScope ? [scopeList] : [];

  const activeHealthSql = hasSitioScope
    ? "SELECT count(*)::int n FROM health_cases WHERE status <> 'recovered' AND sitio_id = ANY($1::int[])"
    : "SELECT count(*)::int n FROM health_cases WHERE status <> 'recovered'";
  const activeHealthParams = hasSitioScope ? [scopeList] : [];

  const stats = {
    residents: await count("SELECT count(*)::int n FROM residents WHERE status='active'"),
    households: await count('SELECT count(*)::int n FROM households'),
    families: await count('SELECT count(*)::int n FROM families'),
    pendingCerts: u.canViewModule(req.user, 'requests') ? await count("SELECT count(*)::int n FROM requests WHERE status='pending'") : 0,
    pendingPermits: u.canViewModule(req.user, 'permits') ? await count("SELECT count(*)::int n FROM permits WHERE status='pending'") : 0,
    openIncidents: u.canViewModule(req.user, 'incidents') ? await count("SELECT count(*)::int n FROM incidents WHERE status NOT IN ('resolved','dismissed')") : 0,
    pendingResidents: u.canViewModule(req.user, 'pending_residents') ? await count(pendingResidentsSql, pendingResidentsParams) : 0,
    newConcerns: req.user.role === 'admin' ? await count("SELECT count(*)::int n FROM feedback WHERE status='received'") : 0,
    activeHealthCases: u.canViewModule(req.user, 'health') ? await count(activeHealthSql, activeHealthParams) : 0,
    male: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND sex='Male'"),
    female: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND sex='Female'"),
    voters: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND voter"),
    seniors: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND birthdate IS NOT NULL AND birthdate <= $1", [seniorCutoff]),
    pwd: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND is_pwd"),
    fourPs: await count("SELECT count(*)::int n FROM residents WHERE status='active' AND is_4ps"),
  };
  // Age groups for the chart (same groups as the public website).
  const yr = Number(u.today().slice(0, 4));
  const md = u.today().slice(4);
  const cut = (age) => `${yr - age}${md}`;
  Object.assign(stats, await db.one(`SELECT
      count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate > $1)::int AS children,
      count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $1 AND birthdate > $2)::int AS youth,
      count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $2 AND birthdate > $3)::int AS adults
    FROM residents WHERE status='active'`, [cut(15), cut(30), cut(60)]));
  const orgStats = await require('../lib/stats').organizationStats(res.locals.settings || {});

  const sitios = await db.q(`SELECT s.id, s.name, s.sitio_no,
      (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active') AS residents,
      (SELECT count(*)::int FROM households h WHERE h.sitio_id=s.id) AS households,
      (SELECT count(*)::int FROM families f JOIN households h ON h.id=f.household_id WHERE h.sitio_id=s.id) AS families
    FROM sitios s ORDER BY ${SITIO_ORDER}`);
  // Households still without a proper number (e.g. synced from the offline app before numbering).
  const unnumbered = await db.q(
    `SELECT h.id, h.household_no, h.sitio_id FROM households h
     WHERE (coalesce(trim(h.household_no), '') = '' OR h.household_no LIKE 'HH-TEMP-%' OR h.household_no ~ '^HH-[0-9]{6}$')
       ${hasSitioScope ? 'AND h.sitio_id = ANY($1::int[])' : ''}`,
    hasSitioScope ? [scopeList] : []
  );
  const allBirthdays = await require('../lib/birthdays').todaysCelebrants();
  const todayBirthdays = hasSitioScope ? allBirthdays.filter((b) => scopeList.includes(b.sitio_id)) : allBirthdays;
  const gov = require("../lib/governance-alerts"); await gov.ensureSchema();
  const [kpDeadlines, seniorCandidates, sitSex, monRev, incCat, unret] = await Promise.all([
    gov.getKpDeadlines(8), gov.getSeniorCandidates(8),
    db.q("SELECT COALESCE(s.name,r.purok,'Unassigned') AS sitio, COUNT(*) FILTER (WHERE lower(COALESCE(r.sex,'')) LIKE 'm%')::int AS male, COUNT(*) FILTER (WHERE lower(COALESCE(r.sex,'')) LIKE 'f%')::int AS female FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.status='active' GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 12"),
    db.q("SELECT to_char(m,'Mon YY') AS label, COALESCE((SELECT SUM(amount) FROM documents WHERE date_trunc('month',issued_at)=m AND COALESCE(status,'active')<>'revoked'),0)::numeric AS docs, COALESCE((SELECT SUM(fee) FROM permits WHERE date_trunc('month',applied_at)=m AND status='approved'),0)::numeric AS permits FROM generate_series(date_trunc('month',(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date)-INTERVAL '5 months',date_trunc('month',(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date),INTERVAL '1 month') m ORDER BY m ASC"),
    db.q("SELECT COALESCE(NULLIF(trim(type),''),'Unspecified') AS type, COUNT(*)::int AS count FROM incidents GROUP BY 1 ORDER BY 2 DESC LIMIT 8"),
    db.q("SELECT COUNT(*)::int AS n FROM inventory_items WHERE lower(COALESCE(condition,'')) IN ('borrowed','for repair')").then(r=>(r[0]&&r[0].n)||0).catch(()=>0),
  ]);
  const pendVer = await count("SELECT COUNT(*)::int n FROM residents WHERE status=$1", ["pending"]);
  const actionQueue = { pendingVerifications: pendVer, unreadInbox: res.locals.inboxUnread || 0, unreturnedItems: unret, urgentKp: kpDeadlines.filter(k=>k.days_left<=3).length, seniorCandidates: seniorCandidates.length };
  const execCharts = { sitioSex: sitSex, monthlyRev: monRev.map(r=>({label:r.label,docs:Number(r.docs||0),permits:Number(r.permits||0)})), incidentCats: incCat };
  const upcomingBirthdays = await db.q("WITH b AS (SELECT r.id, r.first_name, r.last_name, r.phone, COALESCE(s.name,r.purok,'Unassigned') AS sitio_name, CASE WHEN r.birthdate ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN r.birthdate::date ELSE NULL END AS bd FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.status='active') SELECT id, first_name, last_name, phone, sitio_name, (EXTRACT(YEAR FROM AGE((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date + INTERVAL '30 days', bd)))::int AS turning_age, to_char(bd,'Mon DD') AS bday_label FROM b WHERE bd IS NOT NULL AND ((EXTRACT(MONTH FROM bd)*100 + EXTRACT(DAY FROM bd)) BETWEEN (EXTRACT(MONTH FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date)*100 + EXTRACT(DAY FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date)) AND (EXTRACT(MONTH FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date + INTERVAL '30 days')*100 + EXTRACT(DAY FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date + INTERVAL '30 days'))) ORDER BY EXTRACT(MONTH FROM bd), EXTRACT(DAY FROM bd) LIMIT 12").catch(()=>[]);
  const sexBreakdown = await require('../lib/stats').sexBreakdown(res.locals.settings || {}); const execData = await require('../lib/dashboard-exec')(res.locals.inboxUnread);
  const recentActivities = await db.q('SELECT action, entity, details, username, created_at FROM audit_log ORDER BY id DESC LIMIT 10').catch(() => []);
  const dashPrefs = await db.one('SELECT value FROM settings WHERE key=$1', ['dash_prefs_' + req.user.id]).then(x => JSON.parse(x.value)).catch(() => null);
  res.render('dashboard', { ...execData, kpDeadlines, seniorCandidates, actionQueue, execCharts, title: 'Dashboard', stats, sitios, unnumbered, orgStats, todayBirthdays, upcomingBirthdays, sexBreakdown, recentActivities, dashPrefs });
});


router.post('/dashboard/prefs', u.requireStaff, async (req, res) => {
  const k = 'dash_prefs_' + req.user.id;
  if (req.body.reset) { await db.q('DELETE FROM settings WHERE key=$1', [k]); return res.json({ ok: true }); }
  await db.q('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, JSON.stringify(req.body.prefs || {})]);
  res.json({ ok: true });
});

/* ---------- Sitios ---------- */

// Give proper numbers to households that do not have one yet.
router.post('/households/assign-numbers', async (req, res) => {
  if (!u.canEditModule(req.user, 'households') && !u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/dashboard');
  const rows = await db.q(
    `SELECT id, household_no, sitio_id FROM households
     WHERE (coalesce(trim(household_no), '') = '' OR household_no LIKE 'HH-TEMP-%' OR household_no ~ '^HH-[0-9]{6}$') AND sitio_id IS NOT NULL
     ORDER BY id`
  );
  let n = 0;
  for (const h of rows) {
    if (!u.canEditSitio(req.user, h.sitio_id)) continue;
    const no = await nextHouseholdNo(h.sitio_id);
    await db.q('UPDATE households SET household_no=$1 WHERE id=$2', [no, h.id]);
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req, 'numbered', 'household', h.id, `${h.household_no || '(none)'} -> ${no}`);
    n += 1;
  }
  u.flash(req, 'success', n ? `${n} household(s) numbered.` : 'All households already have numbers.');
  res.redirect('/dashboard');
});

router.get('/sitios', async (req, res) => {
  const rows = await db.q(`SELECT s.*,
      (SELECT count(*)::int FROM households h WHERE h.sitio_id=s.id) AS households,
      (SELECT count(*)::int FROM families f JOIN households h ON h.id=f.household_id WHERE h.sitio_id=s.id) AS families,
      (SELECT count(*)::int FROM residents r WHERE r.sitio_id=s.id AND r.status='active') AS residents
    FROM sitios s ORDER BY ${SITIO_ORDER}`);
  const totals = await db.one("SELECT (SELECT count(*)::int FROM sitios) AS sitios, (SELECT count(*)::int FROM households) AS households, (SELECT count(*)::int FROM families) AS families, (SELECT count(*)::int FROM residents WHERE status='active') AS residents");
  res.render('sitios', { title: 'Sitios', rows, totals });
});

router.get('/sitios/:id/next-hh', async (req, res) => {
  const sitioId = u.toInt(req.params.id) || 0;
  const nextHh = await nextHouseholdNo(sitioId);
  res.json({ nextHh });
});

router.get('/sitios/:id', async (req, res, next) => {
  const all = req.params.id === 'all';
  const sitio = all ? null : await db.one('SELECT * FROM sitios WHERE id=$1', [u.toInt(req.params.id)]);
  if (!all && !sitio) return next();
  const view = ['heads', 'families', 'residents'].includes(req.query.view) ? req.query.view : 'heads';
  const sid = sitio ? sitio.id : 0;
  const search = String(req.query.q || '').trim();
  const nameMatch = (a) => `($2='' OR (${a}.first_name||' '||coalesce(${a}.middle_name,'')||' '||${a}.last_name) ILIKE '%'||$2||'%' OR (${a}.first_name||' '||${a}.last_name) ILIKE '%'||$2||'%')`;
  let rows;
  if (view === 'heads') {
    rows = await db.q(`SELECT h.*, s.name AS sitio, s.sitio_no, r.id AS rid, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate, r.sex,
        (SELECT count(*)::int FROM families f WHERE f.household_id=h.id) AS families, (SELECT count(*)::int FROM residents m WHERE m.household_id=h.id AND m.status='active') AS members, h.address,
        (SELECT count(*)::int FROM residents m WHERE m.household_id=h.id AND m.status IN ${LIVING}) AS members
      FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=h.head_resident_id
      WHERE ($1=0 OR h.sitio_id=$1) AND ($2='' OR h.household_no ILIKE '%'||$2||'%' OR ${nameMatch('r')})
      ORDER BY ${SITIO_ORDER} NULLS LAST, ${HH_ORDER} LIMIT 3000`, [sid, search]);
  } else if (view === 'families') {
    rows = await db.q(`SELECT f.id, h.id AS hid, h.household_no, s.name AS sitio, s.sitio_no, ${FAMILY_LETTER} AS letter,
        r.id AS rid, r.first_name, r.middle_name, r.last_name, r.suffix, (r.id = h.head_resident_id) AS is_hh_head,
        (SELECT count(*)::int FROM residents m WHERE m.family_id=f.id AND m.status IN ${LIVING}) AS members
      FROM families f JOIN households h ON h.id=f.household_id LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=f.head_resident_id
      WHERE ($1=0 OR h.sitio_id=$1) AND ($2='' OR h.household_no ILIKE '%'||$2||'%' OR ${nameMatch('r')})
      ORDER BY ${SITIO_ORDER} NULLS LAST, ${HH_ORDER}, f.id LIMIT 5000`, [sid, search]);
  } else {
    rows = await db.q(`SELECT r.*, h.household_no, h.head_resident_id AS hh_head, f.head_resident_id AS fam_head, s.name AS sitio, s.sitio_no,
        CASE WHEN f.id IS NULL THEN NULL ELSE ${FAMILY_LETTER} END AS letter
      FROM residents r LEFT JOIN households h ON h.id=r.household_id LEFT JOIN families f ON f.id=r.family_id LEFT JOIN sitios s ON s.id=r.sitio_id
      WHERE r.status='active' AND ($1=0 OR r.sitio_id=$1) AND ${nameMatch('r')}
      ORDER BY ${SITIO_ORDER} NULLS LAST, h.household_no IS NULL, ${HH_ORDER.replace(/h\.household_no/g, "coalesce(h.household_no,'')")}, f.id NULLS LAST, (r.id=f.head_resident_id) DESC, r.birthdate NULLS LAST LIMIT 5000`, [sid, search]);
  }
  res.render('sitio', { title: sitio ? 'Sitio ' + sitio.name : 'All sitios', sitio, all, view, rows, search, sitios: await sitioOptions() });
});

router.post('/sitios', u.requireAdmin, async (req, res) => {
  const name = u.clean(req.body.name);
  const sitioNo = u.clean(req.body.sitio_no);
  if (!name) u.flash(req, 'danger', 'Please enter the sitio name.');
  else if (await db.one('SELECT id FROM sitios WHERE lower(name)=lower($1)', [name])) u.flash(req, 'danger', `Sitio ${name} already exists.`);
  else if (sitioNo && await db.one('SELECT id FROM sitios WHERE lower(sitio_no)=lower($1)', [sitioNo])) u.flash(req, 'danger', `Sitio number ${sitioNo} is already assigned.`);
  else {
    const s = await db.ins('sitios', {
      name: name.slice(0, 60),
      sitio_no: sitioNo ? sitioNo.slice(0, 20) : null,
      notes: u.clean(req.body.notes),
    });
    await u.audit(req, 'added', 'sitio', s.id, `${s.sitio_no ? `[${s.sitio_no}] ` : ''}${s.name}`);
    u.flash(req, 'success', `Sitio ${s.name} added. Remember to give staff access to it under Users.`);
  }
  res.redirect('/sitios');
});

router.post('/sitios/:id', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const s = await db.one('SELECT * FROM sitios WHERE id=$1', [id]);
  const name = u.clean(req.body.name) || (s && s.name);
  const sitioNo = u.clean(req.body.sitio_no);
  if (!s) return res.redirect('/sitios');
  if (await db.one('SELECT id FROM sitios WHERE lower(name)=lower($1) AND id<>$2', [name, id])) {
    u.flash(req, 'danger', `Another sitio is already named ${name}.`);
    return res.redirect('/sitios');
  }
  if (sitioNo && await db.one('SELECT id FROM sitios WHERE lower(sitio_no)=lower($1) AND id<>$2', [sitioNo, id])) {
    u.flash(req, 'danger', `Sitio number ${sitioNo} is already assigned to another sitio.`);
    return res.redirect('/sitios');
  }
  await db.upd('sitios', id, {
    name: name.slice(0, 60),
    sitio_no: sitioNo ? sitioNo.slice(0, 20) : null,
    notes: u.clean(req.body.notes),
  });
  await u.audit(req, 'updated', 'sitio', id, s.name === name ? name : `${s.name} → ${name}`);
  u.flash(req, 'success', 'Sitio saved.');
  res.redirect('/sitios');
});

router.post('/sitios/:id/delete', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  const s = await db.one(`SELECT s.*, (SELECT count(*)::int FROM households WHERE sitio_id=s.id) + (SELECT count(*)::int FROM residents WHERE sitio_id=s.id) AS used
    FROM sitios s WHERE s.id=$1`, [id]);
  if (s && s.used > 0) u.flash(req, 'danger', `Sitio ${s.name} still has households or residents. Move them to another sitio first.`);
  else if (s) {
    await db.q('DELETE FROM sitios WHERE id=$1', [id]);
    const ids = await db.q("SELECT id, sitio_ids FROM users WHERE sitio_ids IS NOT NULL AND sitio_ids <> ''");
    for (const usr of ids) await db.upd('users', usr.id, { sitio_ids: usr.sitio_ids.split(',').filter((x) => Number(x) !== id).join(',') });
    await u.audit(req, 'deleted', 'sitio', id, s.name);
    u.flash(req, 'success', `Sitio ${s.name} deleted.`);
  }
  res.redirect('/sitios');
});

/* ---------- Residents ---------- */

const perPage = 50;
const RESIDENT_STATUSES = ['active', 'pending', 'deceased', 'transferred', 'archived'];

function parseBoolInput(val) {
  if (val === true || val === 1) return true;
  const s = String(val ?? '').trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(s);
}

function syncLegacyFlagsFromExtra(data, extraObj) {
  const vals = Object.entries(extraObj || {})
    .filter(([k]) => !k.startsWith('_'))
    .flatMap(([, v]) => (Array.isArray(v) ? v : [v]))
    .map((v) => String(v).toLowerCase());
  if (vals.some((v) => v.includes('pwd') || v.includes('disability'))) data.is_pwd = true;
  if (vals.some((v) => v.includes('4ps') || v.includes('pantawid'))) data.is_4ps = true;
  if (vals.some((v) => v.includes('out of school') || v === 'osy')) extraObj._is_osy = true;
}

function applyStructuredExtra(b, data, extraObj) {
  const out = require('../lib/resident-fields').classificationExtras(b, data, extraObj);

  const rawOrgs = Array.isArray(b.org_memberships)
    ? b.org_memberships
    : b.org_memberships ? [b.org_memberships] : [];
  const orgList = [...new Set(rawOrgs.map((x) => u.clean(x)).filter(Boolean))];
  if (orgList.length) out._orgs = orgList;
  else delete out._orgs;

  const orgRoles = {};
  for (const orgName of orgList) {
    const roleVal = u.clean(b[`org_role_${orgName}`] || (b.org_roles && b.org_roles[orgName]));
    if (roleVal) orgRoles[orgName] = roleVal.slice(0, 120);
  }
  if (Object.keys(orgRoles).length) out._org_roles = orgRoles;
  else delete out._org_roles;

  const orgOther = u.clean(b.org_other_specify);
  if (orgList.includes('Other') && orgOther) out._org_other = orgOther;
  else delete out._org_other;

  // Emergency contact for the Barangay ID (name, relationship, phone).
  if (b.ec_name !== undefined || b.ec_phone !== undefined) {
    return require('../lib/emergency').setContact(out, { name: b.ec_name, relationship: b.ec_relationship, phone: b.ec_phone, residentId: b.ec_resident_id });
  }
  return out;
}

function residentFromBody(b) {
  return {
    first_name: u.clean(b.first_name),
    middle_name: u.clean(b.middle_name),
    last_name: u.clean(b.last_name),
    suffix: u.clean(b.suffix),
    birthdate: u.checkBirthdate(b.birthdate, true),
    place_of_birth: u.clean(b.place_of_birth),
    sex: u.clean(b.sex),
    civil_status: u.clean(b.civil_status),
    citizenship: u.clean(b.citizenship),
    occupation: u.clean(b.occupation),
    blood_type: require('../lib/emergency').cleanBloodType(b.blood_type),
    phone: u.clean(b.phone),
    email: u.clean(b.email),
    address: u.clean(b.address),
    sitio_id: u.toInt(b.sitio_id),
    voter: parseBoolInput(b.voter),
    is_pwd: parseBoolInput(b.is_pwd),
    is_4ps: parseBoolInput(b.is_4ps),
    remarks: u.clean(b.remarks),
  };
}

async function placementOptions(user) {
  const households = (await db.q(`SELECT h.id, h.household_no, h.sitio_id, h.head_resident_id,
      s.name AS sitio, s.sitio_no, r.first_name, r.middle_name, r.last_name, r.suffix,
      (SELECT count(*)::int FROM families f WHERE f.household_id=h.id) AS families
    FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=h.head_resident_id
    ORDER BY ${SITIO_ORDER} NULLS LAST, ${HH_ORDER}`))
    .filter((h) => u.canEditSitio(user, h.sitio_id));

  const families = (await db.q(`SELECT f.id, f.head_resident_id, h.id AS hid, h.household_no, h.sitio_id,
      s.name AS sitio, s.sitio_no, ${FAMILY_LETTER} AS letter,
      r.first_name, r.middle_name, r.last_name, r.suffix, (SELECT count(*)::int FROM residents m WHERE m.family_id=f.id AND m.status='active') AS members
    FROM families f JOIN households h ON h.id=f.household_id LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=f.head_resident_id
    ORDER BY ${SITIO_ORDER} NULLS LAST, ${HH_ORDER}, f.id`))
    .filter((f) => u.canEditSitio(user, f.sitio_id));

  return { households, families };
}

const householdsLib = require('../lib/households');
const nextHouseholdNo = (sitioId) => householdsLib.nextNo(sitioId);
const syncHouseholdFamilyLabels = (householdId) => householdsLib.syncLabels(householdId);

async function planPlacement(req, b) {
  const role = String(b.hh_role ?? '').trim();
  if (role === 'keep') {
    const rel = Array.isArray(b.relation_to_head) ? b.relation_to_head.find(Boolean) : b.relation_to_head;
    return { role: 'keep', relation: u.clean(rel) };
  }
  if (role === '' || role === 'none') return { role: 'none' };
  if (role === 'new_head') {
    const sitio = u.toInt(b.sitio_id);
    if (!sitio) return { error: 'Sitio is required for the new household.' };
    // Household numbers are automatic; a typed number is still accepted if staff entered one.
    const no = u.clean(b.new_household_no) || await nextHouseholdNo(sitio);
    if (!u.canEditSitio(req.user, sitio)) return { error: u.SITIO_DENIED };
    if (await db.one('SELECT id FROM households WHERE household_no=$1', [no])) {
      return { error: `Household number ${no} is already used.` };
    }
    return { role: 'new_head', no, sitio };
  }
  if (role === 'family_head') {
    const hhId = u.toInt(b.household_id);
    const h = hhId ? await db.one('SELECT * FROM households WHERE id=$1', [hhId]) : null;
    if (!h) return { error: 'Choose the main household head to connect this second family to.' };
    if (!u.canEditSitio(req.user, h.sitio_id)) return { error: u.SITIO_DENIED };
    return { role: 'family_head', h };
  }
  if (role === 'member') {
    const famId = u.toInt(b.family_id);
    const f = famId
      ? await db.one('SELECT f.*, h.sitio_id FROM families f JOIN households h ON h.id=f.household_id WHERE f.id=$1', [famId])
      : null;
    const rawRel = Array.isArray(b.relation_to_head) ? b.relation_to_head.find(Boolean) : b.relation_to_head;
    const relation = u.clean(rawRel);
    if (!f) return { error: 'Choose the family head this resident is a member of.' };
    if (!relation) return { error: 'Select the relationship to the family head.' };
    if (!u.canEditSitio(req.user, f.sitio_id)) return { error: u.SITIO_DENIED };
    return { role: 'member', f, relation };
  }
  return { error: 'Please choose a valid household option.' };
}

async function releaseHeadship(rid) {
  const prev = await db.one('SELECT household_id FROM residents WHERE id=$1', [rid]);
  const wasHead = await db.one(`SELECT
      (SELECT count(*)::int FROM households WHERE head_resident_id=$1) AS hh,
      (SELECT count(*)::int FROM families WHERE head_resident_id=$1) AS fam`, [rid]);
  await db.q('UPDATE households SET head_resident_id=NULL WHERE head_resident_id=$1', [rid]);
  await db.q('UPDATE families SET head_resident_id=NULL WHERE head_resident_id=$1', [rid]);
  if (prev && prev.household_id) await syncHouseholdFamilyLabels(prev.household_id);
  return wasHead.hh > 0 || wasHead.fam > 0;
}

// Moving a resident who belongs to a household to another sitio.
//   scope 'household': the whole household moves; it gets a household number in the new sitio.
//   scope 'family':    the resident's family moves; if other families stay, it becomes its own
//                      household in the new sitio (the family head becomes the household head).
//   scope 'self':      only this resident moves and leaves the household.
// Addresses that only named the old sitio are updated; resident ID numbers follow automatically.
async function moveToSitio(req, rid, newSitioId, scope) {
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [rid]);
  if (!r || !r.household_id || Number(r.sitio_id) === Number(newSitioId)) return null;
  const oldSitio = await db.one('SELECT name FROM sitios WHERE id=$1', [r.sitio_id]);
  const newSitio = await db.one('SELECT name FROM sitios WHERE id=$1', [newSitioId]);
  const fixAddress = async (ids) => {
    if (!oldSitio || !newSitio || !ids.length) return;
    await db.q(
      `UPDATE residents SET address = regexp_replace(address, $1, $2, 'i')
       WHERE id = ANY($3::int[]) AND address ~* $1`,
      ['(^|\\m)(sitio\\s+)?' + oldSitio.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\M', '\\1Sitio ' + newSitio.name, ids]
    );
  };
  const families = await db.q('SELECT id FROM families WHERE household_id=$1', [r.household_id]);
  if (scope === 'family' && families.length <= 1) scope = 'household';

  if (scope === 'household') {
    const h = await db.one('SELECT * FROM households WHERE id=$1', [r.household_id]);
    const members = (await db.q('SELECT id FROM residents WHERE household_id=$1', [h.id])).map((x) => x.id);
    const no = await nextHouseholdNo(newSitioId);
    await db.q('UPDATE households SET sitio_id=$1, household_no=$2 WHERE id=$3', [newSitioId, no, h.id]);
    await db.q('UPDATE residents SET sitio_id=$1, updated_at=now() WHERE household_id=$2', [newSitioId, h.id]);
    await fixAddress(members);
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req, 'moved household', 'household', h.id, `${h.household_no} -> ${no} (Sitio ${newSitio ? newSitio.name : newSitioId}), ${members.length} member(s)`);
    return { scope, count: members.length, household_no: no };
  }

  if (scope === 'family' && r.family_id) {
    const f = await db.one('SELECT * FROM families WHERE id=$1', [r.family_id]);
    const members = (await db.q('SELECT id FROM residents WHERE family_id=$1', [f.id])).map((x) => x.id);
    const oldHid = f.household_id;
    const no = await nextHouseholdNo(newSitioId);
    const h = await db.ins('households', { household_no: no, sitio_id: newSitioId, head_resident_id: f.head_resident_id || rid });
    await db.q('UPDATE families SET household_id=$1 WHERE id=$2', [h.id, f.id]);
    await db.q('UPDATE residents SET household_id=$1, sitio_id=$2, updated_at=now() WHERE family_id=$3', [h.id, newSitioId, f.id]);
    await db.q('UPDATE households SET head_resident_id=NULL WHERE id=$1 AND head_resident_id = ANY($2::int[])', [oldHid, members]);
    await fixAddress(members);
    await syncHouseholdFamilyLabels(oldHid);
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req, 'moved family', 'household', h.id, `${members.length} member(s) to new household ${no}`);
    return { scope, count: members.length, household_no: no };
  }

  await releaseHeadship(rid);
  await db.q('UPDATE residents SET household_id=NULL, family_id=NULL, relation_to_head=NULL, sitio_id=$1, updated_at=now() WHERE id=$2', [newSitioId, rid]);
  await fixAddress([rid]);
  return { scope: 'self', count: 1 };
}

async function applyPlacement(req, rid, plan, address) {
  if (plan.role === 'keep') {
    const r = await db.one('SELECT r.family_id, f.head_resident_id FROM residents r LEFT JOIN families f ON f.id=r.family_id WHERE r.id=$1', [rid]);
    if (r && r.family_id && r.head_resident_id !== rid && plan.relation) {
      await db.upd('residents', rid, { relation_to_head: plan.relation });
    }
    return;
  }
  await releaseHeadship(rid);
  if (plan.role === 'none') {
    await db.q('UPDATE residents SET household_id=NULL, family_id=NULL, relation_to_head=NULL WHERE id=$1', [rid]);
    return;
  }
  if (plan.role === 'new_head') {
    const h = await db.ins('households', { household_no: plan.no, sitio_id: plan.sitio, address, head_resident_id: rid });
    const f = await db.ins('families', { household_id: h.id, head_resident_id: rid });
    await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=NULL, sitio_id=$3 WHERE id=$4', [h.id, f.id, plan.sitio, rid]);
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req, 'added', 'household', h.id, `${h.household_no} (household head)`);
    return;
  }
  if (plan.role === 'family_head') {
    const f = await db.ins('families', { household_id: plan.h.id, head_resident_id: rid });
    await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=NULL, sitio_id=coalesce($3, sitio_id) WHERE id=$4', [plan.h.id, f.id, plan.h.sitio_id, rid]);
    if (!plan.h.head_resident_id) await db.upd('households', plan.h.id, { head_resident_id: rid });
    await syncHouseholdFamilyLabels(plan.h.id);
    await u.audit(req, 'added family', 'household', plan.h.id, `${plan.h.household_no}`);
    return;
  }
  await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=$3, sitio_id=coalesce($4, sitio_id) WHERE id=$5',
    [plan.f.household_id, plan.f.id, plan.relation, plan.f.sitio_id, rid]);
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

async function placementOf(r) {
  if (!r.household_id) return null;
  const row = await db.one(`SELECT h.id AS hid, h.household_no, h.head_resident_id AS hh_head, f.id AS fid, f.head_resident_id AS fam_head,
      CASE WHEN f.id IS NULL THEN NULL ELSE ${FAMILY_LETTER} END AS letter,
      fh.first_name, fh.middle_name, fh.last_name, fh.suffix,
      hh.first_name AS hh_first, hh.middle_name AS hh_middle, hh.last_name AS hh_last, hh.suffix AS hh_suffix
    FROM households h
    LEFT JOIN families f ON f.id=$2
    LEFT JOIN residents fh ON fh.id=f.head_resident_id
    LEFT JOIN residents hh ON hh.id=h.head_resident_id
    WHERE h.id=$1`, [r.household_id, r.family_id || 0]);
  if (!row) return null;
  const hhDisplay = row.letter ? `${row.household_no}-${row.letter}` : row.household_no;
  const fam = row.letter ? ` (Family ${row.letter})` : '';
  const mainHeadName = row.hh_first ? u.fullName({ first_name: row.hh_first, middle_name: row.hh_middle, last_name: row.hh_last, suffix: row.hh_suffix }) : 'Unassigned';
  if (row.hh_head === r.id) {
    return {
      text: `Household head of ${hhDisplay}${fam}`,
      isHead: true,
      roleType: 'new_head',
      household_no: hhDisplay,
      base_household_no: row.household_no,
      letter: row.letter,
      mainHeadName,
    };
  }
  if (row.fam_head === r.id) {
    return {
      text: `Head of Family ${row.letter || 'B'} in ${hhDisplay} (Main Household Head: ${mainHeadName})`,
      isHead: true,
      roleType: 'family_head',
      household_no: hhDisplay,
      base_household_no: row.household_no,
      letter: row.letter,
      mainHeadName,
    };
  }
  const head = row.first_name ? u.fullName(row) : 'no head set';
  return {
    text: `${r.relation_to_head || 'Member'} of ${head} — ${hhDisplay}${fam}`,
    isHead: false,
    roleType: 'member',
    household_no: hhDisplay,
    base_household_no: row.household_no,
    letter: row.letter,
    mainHeadName,
  };
}

db.q("ALTER TABLE residents ADD COLUMN IF NOT EXISTS place_of_birth TEXT").catch(()=>{});
router.get('/residents', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const status = RESIDENT_STATUSES.includes(req.query.status) ? req.query.status : 'active';
  const dupOnly = req.query.dupes === '1';
  const incompleteOnly = !dupOnly && req.query.incomplete === '1';
  // "Needs attention": possible duplicates and missing details together (with filters for each).
  const attentionOnly = !dupOnly && !incompleteOnly && req.query.attention === '1';
  const crossSearch = req.query.cross === '1' && search.length > 0;
  const sitio = u.toInt(req.query.sitio) || 0;
  const page = Math.max(1, u.toInt(req.query.page) || 1);
  const perPage = [15, 25, 50, 100].includes(u.toInt(req.query.per_page)) ? u.toInt(req.query.per_page) : 25;
  const sortKey = ['name','age','sitio','household','recent'].includes(req.query.sort) ? req.query.sort : 'name';
  const sortDir = req.query.dir === 'desc' ? 'DESC' : 'ASC';
  const fSex = String(req.query.sex || '').trim();
  const fSector = String(req.query.sector || '').trim();
  const fCfKey = String(req.query.cf_key || '').trim();
  const fCfVal = String(req.query.cf_val || '').trim();
  const fCivil = String(req.query.civil || '').trim();
  const fOcc = String(req.query.occ || '').trim();
  const fMinAge = u.toInt(req.query.min_age) || 0;
  const fMaxAge = u.toInt(req.query.max_age) || 0;
  const orderSql = sortKey === 'age' ? `r.birthdate ${sortDir === 'ASC' ? 'DESC' : 'ASC'} NULLS LAST` : sortKey === 'sitio' ? `s.name ${sortDir} NULLS LAST, r.last_name` : sortKey === 'household' ? `h.household_no ${sortDir} NULLS LAST, r.last_name` : sortKey === 'recent' ? `r.id ${sortDir}` : `lower(r.last_name) ${sortDir}, lower(r.first_name) ${sortDir}`;

  const assignedSitios = u.getUserSitioIds(req.user);
  const hasSitioScope = assignedSitios !== null && !crossSearch;
  const scopeList = assignedSitios && assignedSitios.length ? assignedSitios : [0];

  // Possible duplicates: same first and last name (and same or unknown birthdate), unless staff
  // already checked them and marked "Not the same person".
  const dupClause = `coalesce(r.extra,'') NOT LIKE '%"_dup_verified":true%' AND EXISTS (
    SELECT 1 FROM residents d
    WHERE d.id <> r.id AND d.status <> 'archived'
      AND lower(trim(d.first_name)) = lower(trim(r.first_name))
      AND lower(trim(d.last_name)) = lower(trim(r.last_name))
      AND (coalesce(r.birthdate,'')='' OR coalesce(d.birthdate,'')='' OR d.birthdate = r.birthdate)
  )`;

  // Missing details to fill in later (e.g. imported without a sitio).
  const incompleteClause = `(r.sitio_id IS NULL OR coalesce(r.birthdate,'')='' OR coalesce(r.sex,'')='' OR r.first_name='(missing)' OR r.last_name='(missing)')`;

  const searchClause = `($2='' OR (r.first_name||' '||coalesce(r.middle_name,'')||' '||r.last_name) ILIKE '%'||$2||'%'
    OR (r.first_name||' '||r.last_name) ILIKE '%'||$2||'%' OR (r.last_name||', '||r.first_name) ILIKE '%'||$2||'%'
    OR coalesce(r.address,'') ILIKE '%'||$2||'%' OR coalesce(h.household_no,'') ILIKE '%'||$2||'%')`;

  const extraCond = [
    fSex ? `AND lower(coalesce(r.sex,''))=lower('${fSex.replace(/'/g,"''")}')` : '',
    fCivil ? `AND lower(coalesce(r.civil_status,''))=lower('${fCivil.replace(/'/g,"''")}')` : '',
    fOcc ? `AND coalesce(r.occupation,'') ILIKE '%${fOcc.replace(/'/g,"''")}%'` : '',
    fMinAge ? `AND r.birthdate IS NOT NULL AND r.birthdate <= '${Number(u.today().slice(0,4))-fMinAge}${u.today().slice(4)}'` : '',
    fMaxAge ? `AND r.birthdate IS NOT NULL AND r.birthdate >= '${Number(u.today().slice(0,4))-fMaxAge-1}${u.today().slice(4)}'` : '',
    fSector === 'voter' ? 'AND r.voter=true' : fSector === 'pwd' ? 'AND r.is_pwd=true' : fSector === '4ps' ? 'AND r.is_4ps=true' : fSector === 'senior' ? "AND r.birthdate IS NOT NULL AND r.birthdate <= '" + (Number(u.today().slice(0,4))-60) + u.today().slice(4) + "'" : '',
    (fCfKey && fCfVal) ? `AND coalesce(r.extra,'') ILIKE '%${fCfVal.replace(/'/g,"''")}%'` : ''
  ].filter(Boolean).join(' ');
  const sitioScopeSql = (hasSitioScope ? 'AND r.sitio_id = ANY($4::int[]) ' : '') + extraCond;

  let total;
  let rows;
  if (dupOnly || incompleteOnly || attentionOnly) {
    const flagSql = dupOnly ? `(${dupClause})` : incompleteOnly ? incompleteClause : `((${dupClause}) OR ${incompleteClause})`;
    const where = `r.status <> 'archived' AND ($2=0 OR r.sitio_id=$2) AND ${flagSql} AND ${searchClause.replace(/\$2/g, '$1')} ${hasSitioScope ? 'AND r.sitio_id = ANY($3::int[])' : ''}`;
    const baseParams = hasSitioScope ? [search, sitio, scopeList] : [search, sitio];
    total = await count(`SELECT count(*)::int n FROM residents r LEFT JOIN households h ON h.id=r.household_id WHERE ${where}`, baseParams);
    const listParams = [...baseParams, (page - 1) * perPage];
    const offsetSql = '$' + listParams.length;
    rows = await db.q(
      `SELECT r.*, h.household_no, h.head_resident_id AS hh_head, f.head_resident_id AS fam_head,
         CASE WHEN f.id IS NULL THEN NULL ELSE ${FAMILY_LETTER} END AS family_letter,
         s.name AS sitio, s.sitio_no
       FROM residents r
       LEFT JOIN households h ON h.id=r.household_id
       LEFT JOIN families f ON f.id=r.family_id
       LEFT JOIN sitios s ON s.id=r.sitio_id
       WHERE ${where}
       ORDER BY ${orderSql} LIMIT ${perPage} OFFSET ${offsetSql}`,
      listParams
    );
  } else {
    const where = `r.status=$1 AND ($3=0 OR r.sitio_id=$3) AND ${searchClause} ${sitioScopeSql}`;
    const baseParams = hasSitioScope ? [status, search, sitio, scopeList] : [status, search, sitio];
    total = await count(`SELECT count(*)::int n FROM residents r LEFT JOIN households h ON h.id=r.household_id WHERE ${where}`, baseParams);
    const listParams = [...baseParams, (page - 1) * perPage];
    const offsetSql = '$' + listParams.length;
    rows = await db.q(
      `SELECT r.*, h.household_no, h.head_resident_id AS hh_head, f.head_resident_id AS fam_head,
         CASE WHEN f.id IS NULL THEN NULL ELSE ${FAMILY_LETTER} END AS family_letter,
         s.name AS sitio, s.sitio_no
       FROM residents r
       LEFT JOIN households h ON h.id=r.household_id
       LEFT JOIN families f ON f.id=r.family_id
       LEFT JOIN sitios s ON s.id=r.sitio_id
       WHERE ${where}
       ORDER BY ${orderSql} LIMIT ${perPage} OFFSET ${offsetSql}`,
      listParams
    );
  }

  for (const r of rows) {
    r.extraObj = rf.extraOf(r);
    r.ageDisplay = r.birthdate ? u.age(r.birthdate) : '—';
    r.dupMatches = r.extraObj._dup_verified ? [] : await db.q(
      `SELECT d.id, d.sitio_id, d.first_name, d.middle_name, d.last_name, d.birthdate, d.status, s.name AS sitio, s.sitio_no
       FROM residents d LEFT JOIN sitios s ON s.id = d.sitio_id
       WHERE d.id <> $1 AND d.status <> 'archived'
         AND lower(trim(d.first_name)) = lower(trim($2))
         AND lower(trim(d.last_name)) = lower(trim($3))
         AND (coalesce($4::text,'')='' OR coalesce(d.birthdate,'')='' OR d.birthdate = $4::text)
       LIMIT 5`,
      [r.id, r.first_name, r.last_name, r.birthdate || null]
    );
  }

  const pendingSql = assignedSitios !== null
    ? "SELECT count(*)::int n FROM residents WHERE status='pending' AND sitio_id = ANY($1::int[])"
    : "SELECT count(*)::int n FROM residents WHERE status='pending'";
  const dupCountSql = assignedSitios !== null
    ? `SELECT count(*)::int n FROM residents r WHERE r.status <> 'archived' AND r.sitio_id = ANY($1::int[]) AND (${dupClause})`
    : `SELECT count(*)::int n FROM residents r WHERE r.status <> 'archived' AND (${dupClause})`;
  const attentionSql = assignedSitios !== null
    ? `SELECT count(*)::int n FROM residents r WHERE r.status <> 'archived' AND r.sitio_id = ANY($1::int[]) AND ((${dupClause}) OR ${incompleteClause})`
    : `SELECT count(*)::int n FROM residents r WHERE r.status <> 'archived' AND ((${dupClause}) OR ${incompleteClause})`;

  const incompleteSql = assignedSitios !== null
    ? `SELECT count(*)::int n FROM residents r WHERE r.status <> 'archived' AND r.sitio_id = ANY($1::int[]) AND ${incompleteClause}`
    : `SELECT count(*)::int n FROM residents r WHERE r.status <> 'archived' AND ${incompleteClause}`;
  const [pendingCount, duplicateCount, incompleteCount, attentionCount, opts] = await Promise.all([
    count(pendingSql, assignedSitios !== null ? [scopeList] : []),
    count(dupCountSql, assignedSitios !== null ? [scopeList] : []),
    count(incompleteSql, assignedSitios !== null ? [scopeList] : []),
    count(attentionSql, assignedSitios !== null ? [scopeList] : []),
    placementOptions(req.user),
  ]);
  const settings = res.locals.settings || {};

  let orgCategories = [];
  try {
    orgCategories = JSON.parse(settings.org_categories || '[]');
    if (!Array.isArray(orgCategories)) orgCategories = [];
  } catch (e) { orgCategories = []; }

  const visibleSitios = assignedSitios !== null && !crossSearch
    ? (await sitioOptions()).filter((s) => assignedSitios.includes(s.id))
    : await sitioOptions();

  const hhMembers = await db.q("SELECT id, household_id, family_id, first_name, middle_name, last_name, suffix, relation_to_head, birthdate, sex, status FROM residents WHERE status <> 'archived' AND household_id IS NOT NULL ORDER BY last_name, first_name").catch(() => []);
  const scRows = await db.q(assignedSitios !== null ? "SELECT status, count(*)::int n FROM residents WHERE sitio_id = ANY($1::int[]) GROUP BY status" : "SELECT status, count(*)::int n FROM residents GROUP BY status", assignedSitios !== null ? [scopeList] : []).catch(() => []);
  const statusCounts = Object.fromEntries(scRows.map(r => [r.status, r.n]));
  res.render('residents/list', { statusCounts, fCivil, fOcc, fMinAge, fMaxAge, perPage, sortKey, sortDir, fSex, fSector, fCfKey, fCfVal, hhMembers,
    title: 'Residents & Households', tab: ['heads','families','residents'].includes(req.query.tab) ? req.query.tab : 'residents',
    rows,
    search,
    status,
    statuses: RESIDENT_STATUSES,
    sitio,
    sitios: visibleSitios,
    allSitios: await sitioOptions(),
    households: opts.households,
    families: opts.families,
    page,
    pages: Math.max(1, Math.ceil(total / perPage)),
    total,
    dupOnly,
    incompleteOnly,
    incompleteCount,
    attentionOnly,
    attentionCount,
    crossSearch,
    hasSitioScope: assignedSitios !== null,
    pendingCount,
    duplicateCount,
    extraFields: await rf.all(),
    orgCategories,
  });
});

/* ---------- Staff Cross-Sitio Transfer / Edit Request Flag to Admin ---------- */

router.post('/residents/:id/flag-transfer', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const back = u.clean(req.body.back) || '/residents';
  const r = await db.one('SELECT r.*, s.name AS sitio FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.id=$1', [id]);
  if (!r) return next();
  const note = u.clean(req.body.note) || 'Resident belongs to my assigned sitio; requesting Admin transfer/edit.';
  await u.audit(req, 'requested sitio transfer', 'resident', id, `${u.fullName(r)} (currently in ${r.sitio || 'Unassigned'}): ${note}`);
  await db.ins('feedback', {
    tracking_no: `TRN-${year()}-${pad(id)}`,
    type: 'Sitio Transfer Request',
    subject: `Sitio Reassignment Request: ${u.fullName(r)} (#${id})`,
    message: `Staff ${req.user.full_name || req.user.username} flagged Resident #${id} (${u.fullName(r)}, currently assigned to ${r.sitio || 'None'}).\n\nStaff Note: ${note}`,
    name: req.user.full_name || req.user.username,
    user_id: req.user.id,
    status: 'received',
    is_public: false,
  });
  u.flash(req, 'success', `Transfer/edit request for ${u.fullName(r)} has been sent to the Administrator.`);
  res.redirect(back);
});

/* ---------- Bulk Resident Actions, Household/Family Assignment & Tagging ---------- */

router.post('/residents/bulk', async (req, res) => {
  const back = u.clean(req.body.back) || '/residents';
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, back);

  const action = u.clean(req.body.bulk_action);
  const rawIds = Array.isArray(req.body.ids) ? req.body.ids : req.body.ids ? [req.body.ids] : [];
  const ids = [...new Set(rawIds.map((x) => u.toInt(x)).filter(Boolean))];

  if (!action || !ids.length) {
    u.flash(req, 'warning', 'Please select at least one resident and choose a bulk action.');
    return res.redirect(back);
  }

  const targets = await db.q('SELECT * FROM residents WHERE id = ANY($1::int[])', [ids]);
  const permitted = targets.filter((r) => u.canEditSitio(req.user, r.sitio_id));
  const deniedCount = targets.length - permitted.length;

  if (!permitted.length) {
    u.flash(req, 'danger', u.SITIO_DENIED);
    return res.redirect(back);
  }

  if (action === 'create_accounts') {
    const accounts = require('../lib/accounts');
    const people = [];
    let skipped = 0;
    for (const r of permitted) {
      if (r.status !== 'active' || await accounts.accountOf(r.id)) { skipped++; continue; }
      const creds = await accounts.create(r);
      await u.audit(req, 'created portal account', 'resident', r.id, creds.username);
      people.push({ name: u.fullName(r), idNo: r.barangay_id_no, ...creds, sent: await sendLogin(req, r, creds, req.body) });
    }
    if (!people.length) { u.flash(req, 'warning', `No accounts made: the selected residents already have one or are not active (${skipped}).`); return res.redirect(back); }
    if (skipped) people.skipped = skipped;
    return showSlips(req, res, people, back);
  }

  if (action === 'not_duplicate') {
    for (const r of permitted) {
      const ex = rf.extraOf(r);
      ex._dup_verified = true;
      ex._dup_verified_by = `${req.user.username} on ${u.today()}`;
      await db.q('UPDATE residents SET extra=$1, updated_at=now() WHERE id=$2', [JSON.stringify(ex), r.id]);
    }
    await u.audit(req, 'confirmed not a duplicate', 'residents', null, `${permitted.length} record(s)`);
    u.flash(req, 'success', `${permitted.length} record(s) marked as different people. Their duplicate flags are cleared.`);
    return res.redirect(back);
  }

  // Text or email only the selected residents: open the compose page for them.
  if (action === 'send_sms' || action === 'send_email') {
    return res.redirect(`/contact/compose?mode=${action === 'send_email' ? 'email' : 'sms'}&ids=${permitted.map((r) => r.id).join(',')}&back=${encodeURIComponent(back)}`);
  }

  let updated = 0;
  let auditSummary = '';

  // Households the selected residents were in before this action (cleaned up afterwards if left empty).
  const householdsBefore = [...new Set(permitted.map((r) => r.household_id).filter(Boolean))];

  if (action === 'delete_bulk') {
    if (req.user.role !== 'admin') {
      u.flash(req, 'danger', 'Only administrators can permanently delete resident records.');
      return res.redirect(back);
    }
    let skippedLinked = 0;
    for (const r of permitted) {
      const links = await db.one(`SELECT
          (SELECT count(*)::int FROM documents WHERE resident_id=$1) + (SELECT count(*)::int FROM requests WHERE resident_id=$1)
          + (SELECT count(*)::int FROM permits WHERE resident_id=$1) + (SELECT count(*)::int FROM incidents WHERE respondent_resident_id=$1) AS n`, [r.id]);
      if (links.n > 0) {
        skippedLinked++;
        continue;
      }
      await releaseHeadship(r.id);
      await db.q("DELETE FROM users WHERE resident_id=$1 AND role='resident'", [r.id]);
      await db.q('DELETE FROM residents WHERE id=$1', [r.id]);
      if (r.photo_id) await files.remove(r.photo_id);
      // Households/families left empty are removed so their numbers can be reused.
      await householdsLib.removeEmpty(r.household_id);
      updated++;
    }
    auditSummary = `Bulk-deleted ${updated} resident(s)${skippedLinked ? ` (${skippedLinked} skipped with linked documents/cases)` : ''}`;
  } else if (action === 'add_household') {
    const hhId = u.toInt(req.body.target_household_id);
    const h = hhId ? await db.one('SELECT * FROM households WHERE id=$1', [hhId]) : null;
    if (!h || !u.canEditSitio(req.user, h.sitio_id)) {
      u.flash(req, 'danger', 'Please select a valid target household.');
      return res.redirect(back);
    }
    let primaryFam = await db.one('SELECT id FROM families WHERE household_id=$1 ORDER BY id ASC LIMIT 1', [h.id]);
    if (!primaryFam) {
      primaryFam = await db.ins('families', { household_id: h.id, head_resident_id: h.head_resident_id || permitted[0].id });
    }
    for (const r of permitted) {
      await releaseHeadship(r.id);
      await db.q('UPDATE residents SET household_id=$1, family_id=$2, sitio_id=coalesce($3, sitio_id), updated_at=now() WHERE id=$4',
        [h.id, primaryFam.id, h.sitio_id, r.id]);
      updated++;
    }
    await syncHouseholdFamilyLabels(h.id);
    auditSummary = `Added ${updated} resident(s) to Household ${h.household_no}`;
  } else if (action === 'add_family') {
    const famId = u.toInt(req.body.target_family_id);
    const f = famId ? await db.one('SELECT f.*, h.household_no, h.sitio_id FROM families f JOIN households h ON h.id=f.household_id WHERE f.id=$1', [famId]) : null;
    const rel = u.clean(req.body.bulk_relation) || 'Member';
    if (!f || !u.canEditSitio(req.user, f.sitio_id)) {
      u.flash(req, 'danger', 'Please select a valid target family.');
      return res.redirect(back);
    }
    for (const r of permitted) {
      await releaseHeadship(r.id);
      await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=$3, sitio_id=coalesce($4, sitio_id), updated_at=now() WHERE id=$5',
        [f.household_id, f.id, rel, f.sitio_id, r.id]);
      updated++;
    }
    auditSummary = `Added ${updated} resident(s) to Family #${f.id} (${f.household_no})`;
  } else if (action === 'move_sitio') {
    const targetSitioId = u.toInt(req.body.target_sitio_id);
    if (!targetSitioId || !u.canEditSitio(req.user, targetSitioId)) {
      u.flash(req, 'danger', 'Please choose a valid target sitio you have permission to manage.');
      return res.redirect(back);
    }
    const scope = ['household', 'family', 'self'].includes(req.body.move_scope) ? req.body.move_scope : 'household';
    for (const r of permitted) {
      const fresh = await db.one('SELECT household_id, sitio_id FROM residents WHERE id=$1', [r.id]);
      if (!fresh || Number(fresh.sitio_id) === targetSitioId) continue;
      if (fresh.household_id) {
        const moved = await moveToSitio(req, r.id, targetSitioId, scope);
        updated += moved ? moved.count : 0;
      } else {
        await db.upd('residents', r.id, { sitio_id: targetSitioId, updated_at: new Date() });
        updated++;
      }
    }
    auditSummary = `Moved ${updated} resident(s) to Sitio #${targetSitioId}`;
  } else if (['approve', 'active', 'transferred', 'deceased', 'archived'].includes(action)) {
    const nextStatus = action === 'approve' ? 'active' : action;
    const leaving = ['deceased', 'transferred', 'archived'].includes(nextStatus);
    for (const r of permitted) {
      await db.upd('residents', r.id, {
        status: nextStatus,
        updated_at: new Date(),
        status_date: leaving ? u.today() : null,
      });
      if (leaving) await releaseHeadship(r.id);
      if (action === 'approve' && r.status === 'pending') {
        await u.notifyResident(r.id, 'Your resident record has been verified. You can now request documents and apply for permits.');
      }
      updated++;
    }
    auditSummary = `Updated ${updated} resident(s) to ${nextStatus}`;
  } else if (['set_voter', 'set_osy', 'set_pwd', 'set_4ps'].includes(action)) {
    const boolVal = req.body.tag_bool === '1';
    for (const r of permitted) {
      const extraObj = rf.extraOf(r);
      const patch = { updated_at: new Date() };
      if (action === 'set_voter') {
        patch.voter = boolVal;
      } else if (action === 'set_osy') {
        if (boolVal) extraObj._is_osy = true;
        else delete extraObj._is_osy;
        patch.extra = JSON.stringify(extraObj);
      } else if (action === 'set_pwd') {
        patch.is_pwd = boolVal;
        if (!boolVal) {
          delete extraObj._pwd_id_no;
          patch.extra = JSON.stringify(extraObj);
        }
      } else if (action === 'set_4ps') {
        patch.is_4ps = boolVal;
        if (!boolVal) {
          delete extraObj._four_ps_hh_no;
          patch.extra = JSON.stringify(extraObj);
        }
      }
      await db.upd('residents', r.id, patch);
      updated++;
    }
    const labelMap = { set_voter: 'Registered Voter', set_osy: 'OSY', set_pwd: 'PWD', set_4ps: '4Ps' };
    auditSummary = `Bulk-tagged ${updated} resident(s): ${labelMap[action]} = ${boolVal ? 'Yes' : 'No'}`;
  } else if (action === 'add_org' || action === 'remove_org') {
    const chosenOrg = u.clean(req.body.org_name);
    const customOrg = req.user.role === 'admin' ? u.clean(req.body.org_name_custom) : null;
    const orgName = chosenOrg === '__custom__' ? customOrg : chosenOrg;
    const orgRole = u.clean(req.body.org_role);

    if (!orgName) {
      u.flash(req, 'danger', 'Please select an organization category.');
      return res.redirect(back);
    }

    for (const r of permitted) {
      const extraObj = rf.extraOf(r);
      const currentOrgs = Array.isArray(extraObj._orgs) ? [...extraObj._orgs] : [];
      const currentRoles = extraObj._org_roles && typeof extraObj._org_roles === 'object' ? { ...extraObj._org_roles } : {};

      if (action === 'add_org') {
        if (!currentOrgs.includes(orgName)) currentOrgs.push(orgName);
        if (orgRole) currentRoles[orgName] = orgRole.slice(0, 120);
      } else {
        const idx = currentOrgs.indexOf(orgName);
        if (idx !== -1) currentOrgs.splice(idx, 1);
        delete currentRoles[orgName];
      }

      if (currentOrgs.length) extraObj._orgs = currentOrgs;
      else delete extraObj._orgs;

      if (Object.keys(currentRoles).length) extraObj._org_roles = currentRoles;
      else delete extraObj._org_roles;

      await db.upd('residents', r.id, { extra: JSON.stringify(extraObj), updated_at: new Date() });
      updated++;
    }
    auditSummary = `${action === 'add_org' ? 'Added' : 'Removed'} ${updated} resident(s) ${action === 'add_org' ? 'to' : 'from'} organization "${orgName}"`;
  } else if (action === 'set_custom') {
    const fieldId = u.toInt(req.body.custom_field_id);
    const allFields = await rf.all();
    const field = allFields.find((f) => f.id === fieldId);
    if (!field) {
      u.flash(req, 'danger', 'Please choose a valid custom field.');
      return res.redirect(back);
    }

    const mode = req.body.custom_mode === 'remove' ? 'remove' : (req.body.custom_mode === 'clear' ? 'clear' : 'set');
    const rawVal = u.clean(req.body.custom_field_value);
    if (mode !== 'clear' && !rawVal) {
      u.flash(req, 'danger', `Please provide a value for "${field.label}".`);
      return res.redirect(back);
    }

    for (const r of permitted) {
      const extraObj = rf.extraOf(r);
      if (mode === 'clear') {
        delete extraObj[field.id];
      } else if (field.type === 'multiselect') {
        const existing = Array.isArray(extraObj[field.id]) ? [...extraObj[field.id]] : (extraObj[field.id] ? [extraObj[field.id]] : []);
        if (mode === 'remove') {
          const next = existing.filter((x) => x !== rawVal);
          if (next.length) extraObj[field.id] = next;
          else delete extraObj[field.id];
        } else {
          if (!existing.includes(rawVal)) existing.push(rawVal);
          extraObj[field.id] = existing;
        }
      } else {
        extraObj[field.id] = rawVal;
      }

      const patch = { extra: JSON.stringify(extraObj), updated_at: new Date() };
      syncLegacyFlagsFromExtra(patch, extraObj);
      await db.upd('residents', r.id, patch);
      updated++;
    }
    auditSummary = `Bulk-updated custom field "${field.label}" (${mode}) for ${updated} resident(s)`;
  }

  if (updated > 0) {
    for (const hid of householdsBefore) await householdsLib.removeEmpty(hid);
    await u.audit(req, `bulk ${action}`, 'resident', null, auditSummary);
  }
  u.flash(req, 'success', `${auditSummary || `Updated ${updated} resident(s)`}.${deniedCount ? ` (${deniedCount} skipped due to sitio restrictions.)` : ''}`);
  res.redirect(back);
});

router.post('/residents/:id/approve', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const back = u.clean(req.body.back) || `/residents/${id}`;
  if (!u.canEditModule(req.user, 'pending_residents') && !u.canEditModule(req.user, 'residents')) return denyModule(req, res, back);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  if (!u.canEditSitio(req.user, r.sitio_id)) return deny(req, res, back);

  await db.upd('residents', id, { status: 'active', updated_at: new Date(), status_date: null, status_note: null });
  await u.audit(req, 'verified', 'resident', id, u.fullName(r));
  await u.notifyResident(id, 'Your resident record has been verified. You can now request documents and apply for permits.');
  u.flash(req, 'success', `${u.fullName(r)} has been approved and verified.`);
  res.redirect(back);
});

/* ---------- Dynamic Excel Export & Import Template (.xlsx) ---------- */

router.get('/residents/export/template.xlsx', async (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  const [extraFields, sitios] = await Promise.all([
    rf.active(),
    sitioOptions(),
  ]);
  const settings = res.locals.settings || {};

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Residents Template');
  const refWs = wb.addWorksheet('Reference Lists');

  let orgCats = [];
  try {
    orgCats = JSON.parse(settings.org_categories || '[]');
    if (!Array.isArray(orgCats)) orgCats = [];
  } catch (e) { orgCats = []; }

  const columns = [
    { header: 'First Name *', key: 'first_name', width: 18 },
    { header: 'Middle Name', key: 'middle_name', width: 16 },
    { header: 'Last Name *', key: 'last_name', width: 18 },
    { header: 'Suffix', key: 'suffix', width: 10 },
    { header: 'Birthdate (YYYY-MM-DD)', key: 'birthdate', width: 22 },
    { header: 'Place of Birth', key: 'place_of_birth', width: 24 },
    { header: 'Sex (Male/Female)', key: 'sex', width: 18 },
    { header: 'Civil Status', key: 'civil_status', width: 16 },
    { header: 'Citizenship', key: 'citizenship', width: 15 },
    { header: 'Occupation', key: 'occupation', width: 18 },
    { header: 'Phone', key: 'phone', width: 16 },
    { header: 'Email', key: 'email', width: 22 },
    { header: 'Sitio *', key: 'sitio', width: 20 },
    { header: 'Landmark / Address', key: 'address', width: 26 },
    { header: 'Voter (Yes/No)', key: 'voter', width: 15 },
    { header: 'OSY (Yes/No)', key: 'is_osy', width: 14 },
    { header: 'PWD (Yes/No)', key: 'is_pwd', width: 14 },
    { header: 'PWD ID No.', key: 'pwd_id_no', width: 16 },
    { header: '4Ps (Yes/No)', key: 'is_4ps', width: 14 },
    { header: '4Ps Household No.', key: 'four_ps_hh_no', width: 18 },
    { header: 'Senior Citizen ID No.', key: 'senior_id_no', width: 20 },
    { header: 'Organizations (comma-separated)', key: 'orgs', width: 28 },
    { header: 'Remarks', key: 'remarks', width: 24 },
  ];

  for (const f of extraFields) {
    columns.push({
      header: `${f.label}${f.unit ? ` (${f.unit})` : ''}`,
      key: f.key,
      width: 22,
    });
  }

  ws.columns = columns;
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  ws.addRow({
    first_name: 'Juan',
    middle_name: 'Santos',
    last_name: 'Dela Cruz',
    suffix: '',
    birthdate: '1990-05-15',
    sex: 'Male',
    civil_status: 'Married',
    citizenship: 'Filipino',
    occupation: 'Farmer',
    phone: '09171234567',
    email: '',
    sitio: sitios[0] ? sitios[0].name : '',
    address: 'Near Chapel',
    voter: 'Yes',
    is_osy: 'No',
    is_pwd: 'No',
    pwd_id_no: '',
    is_4ps: 'Yes',
    four_ps_hh_no: '4PS-001234',
    senior_id_no: '',
    orgs: orgCats.slice(0, 2).join(', '),
    remarks: 'Sample row — overwrite or delete before importing',
  });

  refWs.columns = [
    { header: 'Sitios (Mandatory)', width: 24 },
    { header: 'Sitio No.', width: 14 },
    { header: 'Organization Categories', width: 30 },
  ];
  refWs.getRow(1).font = { bold: true };
  const maxRef = Math.max(sitios.length, orgCats.length);
  for (let i = 0; i < maxRef; i++) {
    refWs.addRow([
      sitios[i] ? sitios[i].name : '',
      sitios[i] && sitios[i].sitio_no ? sitios[i].sitio_no : '',
      orgCats[i] || '',
    ]);
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="barangay-residents-import-template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

router.get('/residents/export.xlsx', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const status = RESIDENT_STATUSES.includes(req.query.status) ? req.query.status : 'active';
  const dupOnly = req.query.dupes === '1';
  const sitio = u.toInt(req.query.sitio) || 0;

  const assignedSitios = u.getUserSitioIds(req.user);
  const hasSitioScope = assignedSitios !== null;
  const scopeList = assignedSitios && assignedSitios.length ? assignedSitios : [0];

  const extraFields = await rf.all();
  const rows = await db.q(
    `SELECT r.*, h.household_no, s.name AS sitio, s.sitio_no
     FROM residents r
     LEFT JOIN households h ON h.id=r.household_id
     LEFT JOIN sitios s ON s.id=r.sitio_id
     WHERE ${dupOnly ? `$1::text IS NOT NULL AND r.status <> 'archived' AND EXISTS (
         SELECT 1 FROM residents d WHERE d.id <> r.id AND d.status <> 'archived'
           AND lower(trim(d.first_name)) = lower(trim(r.first_name))
           AND lower(trim(d.last_name)) = lower(trim(r.last_name))
           AND (coalesce(r.birthdate,'')='' OR coalesce(d.birthdate,'')='' OR d.birthdate = r.birthdate))` : 'r.status=$1'}
       AND ($3=0 OR r.sitio_id=$3)
       ${hasSitioScope ? 'AND r.sitio_id = ANY($4::int[])' : ''}
       AND ($2='' OR (r.first_name||' '||coalesce(r.middle_name,'')||' '||r.last_name) ILIKE '%'||$2||'%'
            OR (r.first_name||' '||r.last_name) ILIKE '%'||$2||'%'
            OR coalesce(r.address,'') ILIKE '%'||$2||'%'
            OR coalesce(h.household_no,'') ILIKE '%'||$2||'%')
     ORDER BY ${SITIO_ORDER} NULLS LAST, r.last_name, r.first_name`,
    hasSitioScope ? [status, search, sitio, scopeList] : [status, search, sitio]
  );

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Residents');

  const cols = [
    { header: 'ID', key: 'id', width: 8 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Sitio No.', key: 'sitio_no', width: 12 },
    { header: 'Sitio', key: 'sitio', width: 18 },
    { header: 'Household No.', key: 'household_no', width: 16 },
    { header: 'Last Name', key: 'last_name', width: 18 },
    { header: 'First Name', key: 'first_name', width: 18 },
    { header: 'Middle Name', key: 'middle_name', width: 16 },
    { header: 'Suffix', key: 'suffix', width: 10 },
    { header: 'Birthdate', key: 'birthdate', width: 14 },
    { header: 'Place of Birth', key: 'place_of_birth', width: 22 },
    { header: 'Age', key: 'age', width: 8 },
    { header: 'Sex', key: 'sex', width: 10 },
    { header: 'Civil Status', key: 'civil_status', width: 14 },
    { header: 'Citizenship', key: 'citizenship', width: 14 },
    { header: 'Occupation', key: 'occupation', width: 18 },
    { header: 'Phone', key: 'phone', width: 16 },
    { header: 'Email', key: 'email', width: 22 },
    { header: 'Address', key: 'address', width: 26 },
    { header: 'Voter', key: 'voter', width: 10 },
    { header: 'OSY', key: 'is_osy', width: 10 },
    { header: 'PWD', key: 'is_pwd', width: 10 },
    { header: 'PWD ID No.', key: 'pwd_id_no', width: 16 },
    { header: '4Ps', key: 'is_4ps', width: 10 },
    { header: '4Ps Household No.', key: 'four_ps_hh_no', width: 18 },
    { header: 'Senior Citizen ID No.', key: 'senior_id_no', width: 18 },
    { header: 'Organizations', key: 'orgs', width: 28 },
    { header: 'Remarks', key: 'remarks', width: 24 },
  ];
  for (const f of extraFields) {
    cols.push({ header: f.label, key: f.key, width: 20 });
  }
  ws.columns = cols;
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };

  for (const r of rows) {
    const ex = rf.extraOf(r);
    const roleMap = ex._org_roles && typeof ex._org_roles === 'object' ? ex._org_roles : {};
    const orgList = Array.isArray(ex._orgs)
      ? ex._orgs.map((o) => (roleMap[o] ? `${o} (${roleMap[o]})` : o))
      : [];
    const rowObj = {
      id: r.id,
      status: r.status,
      sitio_no: r.sitio_no || '',
      sitio: r.sitio || '',
      household_no: r.household_no || '',
      last_name: r.last_name,
      first_name: r.first_name,
      middle_name: r.middle_name || '',
      suffix: r.suffix || '',
      birthdate: r.birthdate || '',
      place_of_birth: r.place_of_birth || '',
      age: r.birthdate ? u.age(r.birthdate) : '',
      sex: r.sex || '',
      civil_status: r.civil_status || '',
      citizenship: r.citizenship || '',
      occupation: r.occupation || '',
      phone: r.phone || '',
      email: r.email || '',
      address: r.address || '',
      voter: r.voter ? 'Yes' : 'No',
      is_osy: ex._is_osy ? 'Yes' : 'No',
      is_pwd: r.is_pwd ? 'Yes' : 'No',
      pwd_id_no: ex._pwd_id_no || '',
      is_4ps: r.is_4ps ? 'Yes' : 'No',
      four_ps_hh_no: ex._four_ps_hh_no || '',
      senior_id_no: ex._senior_id_no || '',
      orgs: orgList.join(', '),
      remarks: r.remarks || '',
    };
    for (const f of extraFields) {
      rowObj[f.key] = rf.display(f, ex[f.id]) || '';
    }
    ws.addRow(rowObj);
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="barangay-residents-${status}-${u.today()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

async function renderForm(req, res, r, title, extra = {}) {
  const opts = await placementOptions(req.user);
  const current = r.id ? await placementOf(r) : null;
  res.status(extra.flash ? 400 : 200).render('residents/form', {
    title,
    r,
    sitios: await editableSitios(req.user),
    ...opts,
    extraFields: await rf.active(),
    extraValues: rf.extraOf(r),
    nextHh: await nextHouseholdNo(u.toInt(r.sitio_id) || 0),
    emergency: {
      contact: require('../lib/emergency').contactOf(rf.extraOf(r), r),
      members: r.id ? await require('../lib/emergency').householdOptions(r) : [],
      relationships: require('../lib/emergency').RELATIONSHIPS,
      bloodTypes: require('../lib/emergency').BLOOD_TYPES,
    },
    current,
    ...extra,
  });
}

router.get('/residents/new', async (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  const role = ['new_head', 'family_head', 'member'].includes(req.query.role) ? req.query.role : '';
  const r = {
    citizenship: 'Filipino',
    sitio_id: u.toInt(req.query.sitio),
    hh_role: role,
    household_id: u.toInt(req.query.household),
    family_id: u.toInt(req.query.family),
  };
  if (r.family_id) r.hh_role = 'member';
  await renderForm(req, res, r, 'Add resident');
});

router.post('/residents', files.upload, async (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  const data = residentFromBody(req.body);
  const formBack = (message) => renderForm(req, res, { ...req.body }, 'Add resident', { flash: { type: 'danger', message } });
  if (!data.first_name || !data.last_name) return formBack('First name and last name are required.');
  const plan = await planPlacement(req, { ...req.body, hh_role: req.body.hh_role || '' });
  if (plan.error) return formBack(plan.error);
  const sitioAfter = plan.role === 'new_head' ? plan.sitio : plan.h ? plan.h.sitio_id : plan.f ? plan.f.sitio_id : data.sitio_id;
  if (!sitioAfter) return formBack('Sitio is mandatory. Please select a sitio.');
  if (!u.canEditSitio(req.user, sitioAfter)) return formBack(u.SITIO_DENIED);
  data.sitio_id = sitioAfter;
  let extraObj = rf.fromForm(await rf.active(), req.body, {});
  syncLegacyFlagsFromExtra(data, extraObj);
  extraObj = applyStructuredExtra(req.body, data, extraObj);
  data.extra = JSON.stringify(extraObj);
  const r = await db.ins('residents', data);
  await applyPlacement(req, r.id, plan, data.address);
  try { await savePhoto(req, r.id); } catch (e) { if (e instanceof u.UserError) u.flash(req, 'warning', 'Resident saved, but the photo was not: ' + e.message); else throw e; }
  await u.audit(req, 'added', 'resident', r.id, u.fullName(r));
  if (!req.session.flash) u.flash(req, 'success', 'Resident added.');
  if (req.body.after === 'new') {
    const placed = await db.one('SELECT family_id, sitio_id FROM residents WHERE id=$1', [r.id]);
    return res.redirect(placed.family_id ? `/residents/new?family=${placed.family_id}&sitio=${placed.sitio_id || ''}` : `/residents/new?sitio=${placed.sitio_id || ''}`);
  }
  res.redirect('/residents/' + r.id);
});

/* ---------- Resident Excel Import & Individual Review Queue ---------- */

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
}).single('excel_file');

const importStaging = new Map();
const IMPORT_TTL_MS = 60 * 60 * 1000;

function cleanupStaging() {
  const now = Date.now();
  for (const [token, entry] of importStaging.entries()) {
    if (now - entry.createdAt > IMPORT_TTL_MS) importStaging.delete(token);
  }
}

const CORE_IMPORT_FIELDS = [
  { key: 'first_name', label: 'First Name (Required if no Full Name)' },
  { key: 'middle_name', label: 'Middle Name' },
  { key: 'last_name', label: 'Last Name (Required if no Full Name)' },
  { key: 'suffix', label: 'Suffix (Jr., Sr., III)' },
  { key: 'full_name', label: 'Full Name (Auto-splits First, Middle, Last)' },
  { key: 'birthdate', label: 'Birthdate (YYYY-MM-DD or MM/DD/YYYY)' },
  { key: 'place_of_birth', label: 'Place of Birth' },
  { key: 'sex', label: 'Sex (Male / Female)' },
  { key: 'civil_status', label: 'Civil Status' },
  { key: 'citizenship', label: 'Citizenship' },
  { key: 'occupation', label: 'Occupation' },
  { key: 'phone', label: 'Phone / Mobile Number' },
  { key: 'email', label: 'Email Address' },
  { key: 'sitio', label: 'Sitio (Mandatory — matches Sitio name or Sitio No.)' },
  { key: 'address', label: 'Landmark / Address' },
  { key: 'voter', label: 'Registered Voter (Yes / No)' },
  { key: 'is_osy', label: 'Out of School Youth / OSY (Yes / No)' },
  { key: 'is_pwd', label: 'PWD (Yes / No)' },
  { key: 'pwd_id_no', label: 'PWD ID Number' },
  { key: 'is_4ps', label: '4Ps Beneficiary (Yes / No)' },
  { key: 'four_ps_hh_no', label: '4Ps Household Number' },
  { key: 'senior_id_no', label: 'Senior Citizen ID Number' },
  { key: 'orgs', label: 'Organizations (Comma-separated)' },
  { key: 'remarks', label: 'Remarks / Notes' },
];

const HEADER_ALIASES = {
  firstname: 'first_name', fname: 'first_name', givenname: 'first_name',
  middlename: 'middle_name', mname: 'middle_name', mi: 'middle_name', middleinitial: 'middle_name',
  lastname: 'last_name', lname: 'last_name', surname: 'last_name', familyname: 'last_name',
  suffix: 'suffix', ext: 'suffix', nameextension: 'suffix',
  fullname: 'full_name', name: 'full_name', residentname: 'full_name',
  birthdate: 'birthdate', placeofbirth: 'place_of_birth', birthplace: 'place_of_birth', birthday: 'birthdate', dob: 'birthdate', dateofbirth: 'birthdate',
  sex: 'sex', gender: 'sex',
  civilstatus: 'civil_status', maritalstatus: 'civil_status', status: 'civil_status',
  citizenship: 'citizenship', nationality: 'citizenship',
  occupation: 'occupation', work: 'occupation', job: 'occupation', profession: 'occupation',
  phone: 'phone', mobile: 'phone', contact: 'phone', contactno: 'phone', contactnumber: 'phone', cellphone: 'phone',
  email: 'email', emailaddress: 'email',
  address: 'address', street: 'address', purok: 'address', landmarkaddress: 'address', housenostreetaddress: 'address',
  sitio: 'sitio', zone: 'sitio', sitioname: 'sitio', sitiono: 'sitio',
  voter: 'voter', registeredvoter: 'voter', isvoter: 'voter',
  osy: 'is_osy', isosy: 'is_osy', outofschool: 'is_osy', outofschoolyouth: 'is_osy',
  pwd: 'is_pwd', ispwd: 'is_pwd',
  pwdid: 'pwd_id_no', pwdidno: 'pwd_id_no', pwdidnumber: 'pwd_id_no',
  '4ps': 'is_4ps', is4ps: 'is_4ps', pantawid: 'is_4ps',
  '4pshhno': 'four_ps_hh_no', '4pshouseholdno': 'four_ps_hh_no', '4psid': 'four_ps_hh_no',
  seniorid: 'senior_id_no', senioridno: 'senior_id_no', seniorcitizenid: 'senior_id_no', oscaid: 'senior_id_no',
  orgs: 'orgs', organizations: 'orgs', organization: 'orgs',
  remarks: 'remarks', notes: 'remarks',
};

function guessMapping(header, extraFields) {
  const norm = String(header || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!norm) return '';
  if (HEADER_ALIASES[norm]) return HEADER_ALIASES[norm];
  const customMatch = extraFields.find(
    (f) => f.label.toLowerCase().replace(/[^a-z0-9]/g, '') === norm
  );
  return customMatch ? customMatch.key : '';
}

function parseSheetMatrix(wb, sheetName) {
  const targetSheet = wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
  const ws = wb.Sheets[targetSheet];
  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
  const headerRowIdx = matrix.findIndex((row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''));
  if (headerRowIdx === -1) return { sheetName: targetSheet, headers: [], rows: [] };

  const rawHeaders = matrix[headerRowIdx];
  const headers = rawHeaders.map((h, idx) => String(h ?? '').trim() || `Column ${idx + 1}`);
  const rows = matrix
    .slice(headerRowIdx + 1)
    .filter((row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''));

  return { sheetName: targetSheet, headers, rows };
}

function formatCellPreview(val) {
  if (val == null || val === '') return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim();
}

function normalizeImportDate(val) {
  if (val == null || val === '') return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number' && val > 1000 && val < 100000) {
    const dt = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const slash = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (slash) {
    const [, a, b, y] = slash;
    const month = Number(a) > 12 ? b : a;
    const day = Number(a) > 12 ? a : b;
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return null;
}

function normalizeBool(val) {
  const s = String(val ?? '').trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'checked', 'oo'].includes(s);
}

function normalizeSex(val) {
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'm' || s === 'male' || s === 'lalaki') return 'Male';
  if (s === 'f' || s === 'female' || s === 'babae') return 'Female';
  return u.clean(val);
}

function splitFullName(raw) {
  const s = u.clean(raw);
  if (!s) return { first_name: null, middle_name: null, last_name: null };
  if (s.includes(',')) {
    const [lastPart, restPart] = s.split(',').map((p) => p.trim());
    const tokens = (restPart || '').split(/\s+/).filter(Boolean);
    return {
      first_name: tokens[0] || null,
      middle_name: tokens.length > 1 ? tokens.slice(1).join(' ') : null,
      last_name: lastPart || null,
    };
  }
  const tokens = s.split(/\s+/).filter(Boolean);
  if (tokens.length === 1) return { first_name: tokens[0], middle_name: null, last_name: null };
  if (tokens.length === 2) return { first_name: tokens[0], middle_name: null, last_name: tokens[1] };
  return {
    first_name: tokens[0],
    middle_name: tokens.slice(1, -1).join(' '),
    last_name: tokens[tokens.length - 1],
  };
}

function extractMappings(body, colCount) {
  const out = new Array(colCount).fill('');
  if (Array.isArray(body.map)) {
    for (let i = 0; i < colCount; i++) out[i] = String(body.map[i] || '');
    return out;
  }
  if (body.map && typeof body.map === 'object') {
    for (let i = 0; i < colCount; i++) out[i] = String(body.map[i] || '');
    return out;
  }
  for (let i = 0; i < colCount; i++) {
    out[i] = String(body[`map[${i}]`] || '');
  }
  return out;
}

async function renderImportMapping(req, res, token, entry, selectedSheet, extra = {}) {
  const extraFields = await rf.active();
  const parsed = parseSheetMatrix(entry.workbook, selectedSheet || entry.sheetName);
  entry.sheetName = parsed.sheetName;
  entry.headers = parsed.headers;
  entry.rows = parsed.rows;

  const columns = parsed.headers.map((header, index) => {
    const samples = parsed.rows
      .map((r) => formatCellPreview(r[index]))
      .filter(Boolean)
      .slice(0, 3);
    const chosen = Array.isArray(extra.selectedMappings) ? extra.selectedMappings[index] : undefined;
    return {
      index,
      header,
      samples,
      guessed: chosen !== undefined ? chosen : guessMapping(header, extraFields),
    };
  });

  res.status(extra.flash ? 400 : 200).render('residents/import', {
    title: 'Import residents from Excel',
    step: 'map',
    token,
    fileName: entry.fileName,
    sheetNames: entry.workbook.SheetNames,
    sheetName: parsed.sheetName,
    rowCount: parsed.rows.length,
    columns,
    coreFields: CORE_IMPORT_FIELDS,
    extraFields,
    sitios: await editableSitios(req.user),
    ...extra,
  });
}

const MISSING_NAME = '(missing)';

async function buildImportQueue(req, entry, mappings, defaultSitioId, defaultStatus) {
  const allSitios = await sitioOptions();
  const sitioLookup = new Map();
  for (const s of allSitios) {
    sitioLookup.set(s.name.trim().toLowerCase(), s.id);
    if (s.sitio_no) {
      sitioLookup.set(String(s.sitio_no).trim().toLowerCase(), s.id);
      sitioLookup.set(`${s.sitio_no} - ${s.name}`.trim().toLowerCase(), s.id);
    }
  }
  const extraFields = await rf.active();
  const fieldByKey = new Map(extraFields.map((f) => [f.key, f]));

  const items = [];
  const seenInFile = new Set();
  let skipped = 0;
  const skipReasons = [];

  for (let i = 0; i < entry.rows.length; i++) {
    const row = entry.rows[i];
    const rowNum = i + 2;
    const mapped = {};
    const rawExtra = {};
    const rawCells = [];

    entry.headers.forEach((h, idx) => {
      const val = formatCellPreview(row[idx]);
      if (val) rawCells.push({ header: h, value: val });
    });

    mappings.forEach((target, colIdx) => {
      if (!target) return;
      const cellVal = row[colIdx];
      if (cellVal == null || String(cellVal).trim() === '') return;

      if (target.startsWith('x')) {
        const fDef = fieldByKey.get(target);
        if (fDef && fDef.type === 'multiselect') {
          rawExtra[target] = String(cellVal)
            .split(/[,;|]+/)
            .map((s) => s.trim())
            .filter(Boolean);
        } else {
          rawExtra[target] = cellVal instanceof Date ? normalizeImportDate(cellVal) : String(cellVal).trim();
        }
      } else {
        mapped[target] = cellVal;
      }
    });

    if (mapped.full_name && (!mapped.first_name || !mapped.last_name)) {
      const split = splitFullName(mapped.full_name);
      if (!mapped.first_name) mapped.first_name = split.first_name;
      if (!mapped.middle_name) mapped.middle_name = split.middle_name;
      if (!mapped.last_name) mapped.last_name = split.last_name;
    }

    // Completely empty rows are ignored; anything else is imported. A missing name is filled with
    // "(missing)" and the person shows under Residents > Incomplete to be completed later.
    if (!rawCells.length) continue;
    const firstName = u.clean(mapped.first_name) || MISSING_NAME;
    const lastName = u.clean(mapped.last_name) || MISSING_NAME;

    let sitioId = defaultSitioId;
    let unknownSitio = '';
    if (mapped.sitio) {
      const matchedId = sitioLookup.get(String(mapped.sitio).trim().toLowerCase());
      if (matchedId) sitioId = matchedId;
      else unknownSitio = String(mapped.sitio).trim();
    }

    // No sitio (or a sitio name that doesn't exist yet): import anyway and flag it as incomplete,
    // so the sitio can be added later. Staff limited to certain sitios can only import into those.
    if (!sitioId && !u.canEditSitio(req.user, null)) {
      skipped++;
      if (skipReasons.length < 8) skipReasons.push(`Row ${rowNum}: no sitio (only staff who handle all sitios can import residents without a sitio)`);
      continue;
    }

    if (sitioId && !u.canEditSitio(req.user, sitioId)) {
      skipped++;
      if (skipReasons.length < 8) skipReasons.push(`Row ${rowNum}: no edit permission for Sitio "${mapped.sitio}"`);
      continue;
    }

    const birthdate = u.checkBirthdate(normalizeImportDate(mapped.birthdate));

    // The same person twice in the sheet is imported twice and flagged under Duplicates for staff to check.
    const fileKey = `${firstName.toLowerCase()}|${lastName.toLowerCase()}|${birthdate || ''}`;
    const repeatInFile = seenInFile.has(fileKey);
    seenInFile.add(fileKey);

    const duplicateMatch = await db.one(
      `SELECT r.id, r.first_name, r.middle_name, r.last_name, r.birthdate, r.address, s.name AS sitio
       FROM residents r LEFT JOIN sitios s ON s.id = r.sitio_id
       WHERE regexp_replace(lower(trim(r.first_name)), '\\s+', ' ', 'g') = regexp_replace(lower($1), '\\s+', ' ', 'g')
         AND regexp_replace(lower(trim(r.last_name)), '\\s+', ' ', 'g') = regexp_replace(lower($2), '\\s+', ' ', 'g')
         AND r.status <> 'archived'
         AND ($3::text IS NULL OR r.birthdate IS NULL OR r.birthdate = $3)
       ORDER BY (r.birthdate = $3) DESC, r.id ASC LIMIT 1`,
      [firstName, lastName, birthdate]
    );


    const extraObj = rf.fromForm(extraFields, rawExtra, {});
    if (!sitioId && unknownSitio) extraObj._sitio_from_import = unknownSitio.slice(0, 80);
    if (normalizeBool(mapped.is_osy)) extraObj._is_osy = true;
    if (u.clean(mapped.pwd_id_no)) extraObj._pwd_id_no = u.clean(mapped.pwd_id_no);
    if (u.clean(mapped.four_ps_hh_no)) extraObj._four_ps_hh_no = u.clean(mapped.four_ps_hh_no);
    if (u.clean(mapped.senior_id_no)) extraObj._senior_id_no = u.clean(mapped.senior_id_no);
    if (mapped.orgs) {
      const orgItems = String(mapped.orgs).split(/[,;|]+/).map((x) => u.clean(x)).filter(Boolean);
      if (orgItems.length) extraObj._orgs = [...new Set(orgItems)];
    }

    const rowData = {
      first_name: firstName,
      middle_name: u.clean(mapped.middle_name),
      last_name: lastName,
      suffix: u.clean(mapped.suffix),
      birthdate,
      place_of_birth: u.clean(mapped.place_of_birth),
      sex: normalizeSex(mapped.sex),
      civil_status: u.clean(mapped.civil_status),
      citizenship: u.clean(mapped.citizenship) || 'Filipino',
      occupation: u.clean(mapped.occupation),
      phone: u.clean(mapped.phone),
      email: u.clean(mapped.email),
      address: u.clean(mapped.address),
      sitio_id: sitioId || null,
      voter: normalizeBool(mapped.voter),
      is_pwd: normalizeBool(mapped.is_pwd) || !!extraObj._pwd_id_no,
      is_4ps: normalizeBool(mapped.is_4ps) || !!extraObj._four_ps_hh_no,
      status: defaultStatus,
      remarks: u.clean(mapped.remarks),
      extra: '',
    };
    syncLegacyFlagsFromExtra(rowData, extraObj);
    rowData.extra = JSON.stringify(extraObj);

    items.push({
      rowNum,
      rawCells,
      duplicateMatch,
      repeatInFile,
      data: rowData,
    });
  }

  return { items, skipped, skipReasons };
}

router.get('/residents/import', (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  res.render('residents/import', {
    title: 'Import residents from Excel',
    step: 'upload',
  });
});

router.post('/residents/import/preview', (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  excelUpload(req, res, async (err) => {
    if (err) {
      u.flash(req, 'danger', err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds the 10 MB limit.' : err.message);
      return res.redirect('/residents/import');
    }
    if (!req.file) {
      u.flash(req, 'danger', 'Please choose an Excel (.xlsx, .xls) or CSV file to upload.');
      return res.redirect('/residents/import');
    }
    try {
      cleanupStaging();
      const workbook = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
      if (!workbook.SheetNames.length) {
        u.flash(req, 'danger', 'The uploaded workbook has no sheets.');
        return res.redirect('/residents/import');
      }
      const token = crypto.randomUUID();
      const entry = {
        userId: req.user.id,
        fileName: req.file.originalname,
        workbook,
        sheetName: workbook.SheetNames[0],
        headers: [],
        rows: [],
        createdAt: Date.now(),
      };
      importStaging.set(token, entry);
      await renderImportMapping(req, res, token, entry, workbook.SheetNames[0]);
    } catch (e) {
      u.flash(req, 'danger', 'Could not read the spreadsheet: ' + e.message);
      res.redirect('/residents/import');
    }
  });
});

router.post('/residents/import/commit', async (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  const token = String(req.body.token || '');
  const entry = importStaging.get(token);
  if (!entry || entry.userId !== req.user.id) {
    u.flash(req, 'danger', 'Your import session expired. Please upload the Excel file again.');
    return res.redirect('/residents/import');
  }

  if (req.body.action === 'switch_sheet') {
    return renderImportMapping(req, res, token, entry, req.body.sheet_name);
  }

  const mappings = extractMappings(req.body, entry.headers.length);
  const hasNameMapping =
    (mappings.includes('first_name') && mappings.includes('last_name')) ||
    mappings.includes('full_name');

  if (!hasNameMapping) {
    return renderImportMapping(req, res, token, entry, entry.sheetName, {
      selectedMappings: mappings,
      flash: { type: 'danger', message: 'Please map either First Name & Last Name, or Full Name before importing.' },
    });
  }

  const defaultSitioId = u.toInt(req.body.default_sitio_id) || null;
  if (defaultSitioId && !u.canEditSitio(req.user, defaultSitioId)) {
    return renderImportMapping(req, res, token, entry, entry.sheetName, {
      selectedMappings: mappings,
      flash: { type: 'danger', message: u.SITIO_DENIED },
    });
  }

  const defaultStatus = ['active', 'pending'].includes(req.body.default_status) ? req.body.default_status : 'active';

  const { items, skipped, skipReasons } = await buildImportQueue(req, entry, mappings, defaultSitioId, defaultStatus);

  if (!items.length) {
    importStaging.delete(token);
    u.flash(req, 'warning', `No valid rows to import.${skipped ? ` Skipped ${skipped} row(s)${skipReasons.length ? ' (' + skipReasons.join('; ') + ')' : ''}.` : ''}`);
    return res.redirect('/residents');
  }

  if (req.body.action === 'review') {
    entry.queue = items;
    entry.index = 0;
    entry.importedCount = 0;
    entry.skippedCount = skipped;
    entry.defaultStatus = defaultStatus;
    return res.redirect(`/residents/import/review?token=${encodeURIComponent(token)}`);
  }

  if (entry.importing || importStaging.get(token) !== entry) {
    u.flash(req, 'warning', 'This import is already in progress or has finished.');
    return res.redirect('/residents');
  }
  entry.importing = true;
  try {
    await db.transaction(async () => {
      for (const item of items) {
        await db.ins('residents', item.data);
      }
      await u.audit(req, 'imported', 'resident', null, `${items.length} resident(s) from ${entry.fileName}`);
    });
    importStaging.delete(token);
  } finally {
    entry.importing = false;
  }
  const noSitio = items.filter((i) => !i.data.sitio_id).length;
  // Rows that match someone already listed, plus every copy of a person who appears more than once in the sheet.
  const keyOf = (d) => `${String(d.first_name).toLowerCase()}|${String(d.last_name).toLowerCase()}|${d.birthdate || ''}`;
  const perKey = new Map();
  items.forEach((i) => perKey.set(keyOf(i.data), (perKey.get(keyOf(i.data)) || 0) + 1));
  const dupes = items.filter((i) => i.duplicateMatch || perKey.get(keyOf(i.data)) > 1).length;
  const noName = items.filter((i) => i.data.first_name === MISSING_NAME || i.data.last_name === MISSING_NAME).length;
  const summary = `Imported ${items.length} resident${items.length === 1 ? '' : 's'}.` +
    (noSitio ? ` ${noSitio} have no sitio yet: they are flagged under Residents > Needs attention so you can add it later.` : '') +
    (noName ? ` ${noName} have a missing name: see Residents > Needs attention.` : '') +
    (dupes ? ` ${dupes} may be the same person as someone already listed: check them under Residents > Needs attention (merge, or mark "Not the same person").` : '') +
    (skipped ? ` Skipped ${skipped} row${skipped === 1 ? '' : 's'}${skipReasons.length ? ' (' + skipReasons.join('; ') + ')' : ''}.` : '');
  u.flash(req, 'success', summary);
  res.redirect('/residents' + (defaultStatus === 'pending' ? '?status=pending' : ''));
});

async function renderReviewStep(req, res, token, entry, overrideData = null, extra = {}) {
  while (entry.index < entry.queue.length && entry.queue[entry.index].done) {
    entry.index++;
  }
  if (entry.index >= entry.queue.length) {
    const imported = entry.importedCount || 0;
    const skipped = entry.skippedCount || 0;
    const status = entry.defaultStatus || 'active';
    importStaging.delete(token);
    if (imported > 0) await u.audit(req, 'imported', 'resident', null, `${imported} resident(s) reviewed from ${entry.fileName}`);
    u.flash(req, 'success', `Review complete: added ${imported} resident${imported === 1 ? '' : 's'}${skipped ? `, skipped ${skipped}` : ''}.`);
    return res.redirect('/residents' + (status === 'pending' ? '?status=pending' : ''));
  }

  const currentItem = entry.queue[entry.index];
  const opts = await placementOptions(req.user);
  const r = overrideData || { ...currentItem.data, hh_role: '' };

  res.status(extra.flash ? 400 : 200).render('residents/import-review', {
    title: `Review Excel Import (${entry.index + 1} of ${entry.queue.length})`,
    token,
    fileName: entry.fileName,
    index: entry.index,
    total: entry.queue.length,
    importedCount: entry.importedCount || 0,
    skippedCount: entry.skippedCount || 0,
    item: currentItem,
    r,
    sitios: await editableSitios(req.user),
    ...opts,
    extraFields: await rf.active(),
    extraValues: rf.extraOf(r),
    nextHh: await nextHouseholdNo(u.toInt(r.sitio_id) || 0),
    ...extra,
  });
}

router.get('/residents/import/review', async (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  const token = String(req.query.token || '');
  const entry = importStaging.get(token);
  if (!entry || entry.userId !== req.user.id || !Array.isArray(entry.queue)) {
    u.flash(req, 'danger', 'Your import review session expired. Please upload the Excel file again.');
    return res.redirect('/residents/import');
  }
  if (req.query.goto !== undefined) {
    const targetIdx = u.toInt(req.query.goto);
    if (targetIdx !== null && targetIdx >= 0 && targetIdx < entry.queue.length) {
      entry.index = targetIdx;
    }
  }
  await renderReviewStep(req, res, token, entry);
});

router.post('/residents/import/review/save', async (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  const token = String(req.body.token || '');
  const entry = importStaging.get(token);
  if (!entry || entry.userId !== req.user.id || !Array.isArray(entry.queue)) {
    u.flash(req, 'danger', 'Your import review session expired.');
    return res.redirect('/residents/import');
  }

  const idx = u.toInt(req.body.index);
  if (idx !== null && idx >= 0 && idx < entry.queue.length) entry.index = idx;
  const currentItem = entry.queue[entry.index];
  if (!currentItem) return res.redirect('/residents');

  if (req.body.decision === 'skip') {
    currentItem.done = true;
    entry.skippedCount = (entry.skippedCount || 0) + 1;
    entry.index++;
    u.flash(req, 'info', `Skipped Excel Row #${currentItem.rowNum} (${currentItem.data.first_name} ${currentItem.data.last_name}).`);
    return res.redirect(`/residents/import/review?token=${encodeURIComponent(token)}`);
  }

  const data = residentFromBody(req.body);
  data.status = ['active', 'pending'].includes(req.body.status) ? req.body.status : (entry.defaultStatus || 'active');

  const formBack = (message) => renderReviewStep(req, res, token, entry, { ...req.body }, { flash: { type: 'danger', message } });
  if (!data.first_name || !data.last_name) return formBack('First name and last name are required.');

  const plan = await planPlacement(req, { ...req.body, hh_role: req.body.hh_role || '' });
  if (plan.error) return formBack(plan.error);

  const sitioAfter = plan.role === 'new_head' ? plan.sitio : plan.h ? plan.h.sitio_id : plan.f ? plan.f.sitio_id : data.sitio_id;
  if (!sitioAfter) return formBack('Sitio is mandatory.');
  if (!u.canEditSitio(req.user, sitioAfter)) return formBack(u.SITIO_DENIED);
  data.sitio_id = sitioAfter;

  let extraObj = rf.fromForm(await rf.active(), req.body, rf.extraOf(currentItem.data));
  syncLegacyFlagsFromExtra(data, extraObj);
  extraObj = applyStructuredExtra(req.body, data, extraObj);
  data.extra = JSON.stringify(extraObj);
  const r = await db.ins('residents', data);
  await applyPlacement(req, r.id, plan, data.address);
  await u.audit(req, 'added', 'resident', r.id, `${u.fullName(r)} (Excel Row #${currentItem.rowNum})`);

  currentItem.done = true;
  entry.importedCount = (entry.importedCount || 0) + 1;
  entry.index++;
  u.flash(req, 'success', `Added ${u.fullName(r)} (Excel Row #${currentItem.rowNum}).`);
  res.redirect(`/residents/import/review?token=${encodeURIComponent(token)}`);
});

router.post('/residents/import/review/skip-all', async (req, res) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents');
  const token = String(req.body.token || '');
  const entry = importStaging.get(token);
  if (!entry || entry.userId !== req.user.id || !Array.isArray(entry.queue)) {
    u.flash(req, 'danger', 'Your import review session expired.');
    return res.redirect('/residents/import');
  }

  let bulkAdded = 0;
  for (const item of entry.queue) {
    if (item.done) continue;
    await db.ins('residents', item.data);
    item.done = true;
    bulkAdded++;
  }

  const totalAdded = (entry.importedCount || 0) + bulkAdded;
  const skipped = entry.skippedCount || 0;
  const status = entry.defaultStatus || 'active';
  importStaging.delete(token);

  if (totalAdded > 0) {
    await u.audit(req, 'imported', 'resident', null, `${totalAdded} resident(s) from ${entry.fileName}`);
  }
  u.flash(req, 'success', `Skipped remaining individual checks and imported ${bulkAdded} remaining resident${bulkAdded === 1 ? '' : 's'} (${totalAdded} total added${skipped ? `, ${skipped} skipped` : ''}).`);
  res.redirect('/residents' + (status === 'pending' ? '?status=pending' : ''));
});

/* ---------- Resident View (with Forward/Backward Navigation), Edit & Merge ---------- */

// Login slips: shown once, right after creating or resetting accounts (passwords are never stored readable).
async function showSlips(req, res, people, back) {
  const settings = await u.getSettings();
  const base = `${req.protocol}://${req.get('host')}`;
  const qr = await u.qrDataUrl(base + '/login', { width: 220, margin: 1 }).catch(() => null);
  res.render('residents/login-slips', { title: 'Portal login slips', people, back, loginUrl: base + '/login', appUrl: base + '/download-app', qr, settings, bare: true });
}
// Text / email the sign-in details to the resident when asked (their own number / address on record).
async function sendLogin(req, r, creds, b) {
  const accounts = require('../lib/accounts');
  const notify = require('../lib/notify');
  if (!b.send_sms && !b.send_email) return '';
  if (!require('../lib/messaging').canSend(req.user)) return 'not sent (no permission to send messages)';
  const settings = await u.getSettings();
  const ways = [];

  if (b.send_sms) {
    // Omit the URL for SMS so Philippine telco anti-spam filters do not block the message
    const smsText = accounts.message(settings, '', creds).replace(/https?:\/\/\S+/gi, '').replace(/\s{2,}/g, ' ').trim();
    ways.push(...await notify.person({ residentId: r.id }, {
      text: smsText, subject: 'Your barangay portal account', kind: 'account', sms: true, email: false, portal: false,
    }));
  }

  if (b.send_email) {
    const emailText = accounts.message(settings, `${req.protocol}://${req.get('host')}/login`, creds);
    ways.push(...await notify.person({ residentId: r.id }, {
      text: emailText, subject: 'Your barangay portal account', kind: 'account', sms: false, email: true, portal: false,
    }));
  }

  return ways.length ? 'sent by ' + ways.join(' and ') : 'not sent (no mobile number or email on record)';
}

// Portal account for a resident, made by staff: create, new one-time password, or turn off / on.
router.post('/residents/:id/account', async (req, res, next) => {
  const accounts = require('../lib/accounts');
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  if (!u.canEditModule(req.user, 'residents') || !u.canEditSitio(req.user, r.sitio_id)) return denyModule(req, res, '/residents/' + id);
  const back = '/residents/' + id + '#portalAccount';
  const action = req.body.action;
  try {
    if (action === 'disable' || action === 'enable') {
      const acc = await accounts.accountOf(id);
      if (!acc) throw new u.UserError('There is no portal account.');
      await db.q('UPDATE users SET active=$1 WHERE id=$2', [action === 'enable', acc.id]);
      await u.audit(req, action === 'enable' ? 'turned on portal account' : 'turned off portal account', 'user', acc.id, acc.username);
      u.flash(req, 'success', action === 'enable' ? 'Portal account turned on.' : 'Portal account turned off; the resident can no longer sign in.');
      return res.redirect(back);
    }
    const password = req.body.password_mode === 'custom' ? req.body.password : '';
    const creds = action === 'reset' ? await accounts.reset(r, { password }) : await accounts.create(r, { username: req.body.username, password });
    await u.audit(req, action === 'reset' ? 'reset portal password' : 'created portal account', 'resident', id, creds.username);
    const sent = await sendLogin(req, r, creds, req.body);
    return showSlips(req, res, [{ name: u.fullName(r), idNo: r.barangay_id_no, sitio: null, ...creds, sent, reset: action === 'reset' }], back);
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
    return res.redirect(back);
  }
});

// The resident's own signature for the Barangay ID (drawn on a phone/tablet or uploaded; background removed).
router.post('/residents/:id/signature', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT id, sitio_id, signature_id, signature_pending_id FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  if (!u.canEditModule(req.user, 'residents') || !u.canEditSitio(req.user, r.sitio_id)) return denyModule(req, res, '/residents/' + id);
  const back = req.body.back === 'requests' ? '/requests' : '/residents/' + id + '#signature';
  if (req.body.review) {
    if (!r.signature_pending_id) { u.flash(req, 'warning', 'There is no signature waiting for approval.'); return res.redirect(back); }
    if (req.body.review === 'approve') {
      await db.q('UPDATE residents SET signature_id=$1, signature_pending_id=NULL WHERE id=$2', [r.signature_pending_id, id]);
      if (r.signature_id) await files.remove(r.signature_id);
      await u.audit(req, 'approved signature', 'resident', id, 'sent by the resident');
      await u.notifyResident(id, 'Your signature was approved and will be printed on your Barangay ID.');
      u.flash(req, 'success', 'Signature approved; it now prints on the Barangay ID.');
    } else {
      await db.q('UPDATE residents SET signature_pending_id=NULL WHERE id=$1', [id]);
      await files.remove(r.signature_pending_id);
      await u.audit(req, 'rejected signature', 'resident', id, 'sent by the resident');
      await u.notifyResident(id, 'Your signature could not be used. Please sign again clearly in the portal, or sign at the Barangay Hall.');
      u.flash(req, 'success', 'Signature rejected; the resident was told.');
    }
    return res.redirect(back);
  }
  if (req.body.remove) {
    if (r.signature_id) { await db.q('UPDATE residents SET signature_id=NULL WHERE id=$1', [id]); await files.remove(r.signature_id); }
    await u.audit(req, 'removed signature', 'resident', id, '');
    u.flash(req, 'success', 'Signature removed.');
    return res.redirect(back);
  }
  try {
    const fileId = await require('../lib/signatures').saveDataUrl(req.body.signature_data, `signature-resident-${id}.png`);
    await db.q('UPDATE residents SET signature_id=$1 WHERE id=$2', [fileId, id]);
    if (r.signature_id) await files.remove(r.signature_id);
    await u.audit(req, 'saved signature', 'resident', id, 'for the Barangay ID');
    u.flash(req, 'success', 'Signature saved. It prints on the Barangay ID (and above "Signature of applicant" on documents).');
  } catch (e) {
    if (!(e instanceof u.UserError)) throw e;
    u.flash(req, 'danger', e.message);
  }
  res.redirect(back);
});

// A photo the resident uploaded in the portal: approve (it becomes their photo) or reject.
router.post('/residents/:id/photo-review', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT id, sitio_id, photo_id, photo_pending_id FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  if (!u.canEditModule(req.user, 'residents') || !u.canEditSitio(req.user, r.sitio_id)) return denyModule(req, res, '/residents/' + id);
  const back = req.body.back === 'requests' ? '/requests' : '/residents/' + id;
  if (!r.photo_pending_id) { u.flash(req, 'warning', 'There is no photo waiting for approval.'); return res.redirect(back); }
  if (req.body.decision === 'approve') {
    await db.q('UPDATE residents SET photo_id=$1, photo_pending_id=NULL, photo_pending_at=NULL WHERE id=$2', [r.photo_pending_id, id]);
    if (r.photo_id) await files.remove(r.photo_id);
    await u.audit(req, 'approved photo', 'resident', id, 'uploaded by the resident');
    await u.notifyResident(id, 'Your photo was approved and will be used on your resident record and Barangay ID.');
    u.flash(req, 'success', 'Photo approved and now used on the record and ID.');
  } else {
    const why = (u.clean(req.body.reason) || '').slice(0, 200);
    await db.q('UPDATE residents SET photo_pending_id=NULL, photo_pending_at=NULL WHERE id=$1', [id]);
    await files.remove(r.photo_pending_id);
    await u.audit(req, 'rejected photo', 'resident', id, why || 'uploaded by the resident');
    await u.notifyResident(id, `Your uploaded photo could not be used${why ? ': ' + why : ''}. Please upload a clear photo of your face (front view, plain background).`);
    u.flash(req, 'success', 'Photo rejected; the resident was told.');
  }
  res.redirect(back);
});

// Other residents with the same mobile number (a shared family phone), for a warning on the resident page.
async function samePhone(r) {
  const d = String(r.phone || '').replace(/\D/g, '').slice(-10);
  if (d.length < 10) return [];
  return db.q(`SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE id <> $1 AND status <> 'archived'
    AND right(regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g'), 10) = $2 ORDER BY last_name, first_name LIMIT 10`, [r.id, d]);
}

router.get('/residents/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT r.*, s.name AS sitio, s.sitio_no FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.id=$1', [id]);
  if (!r) return next();

  const [documents, permits, incidents, history, account, duplicates, orderedIds] = await Promise.all([
    db.q('SELECT id, control_no, template_name, purpose, issued_at, status, stage, doc_kind FROM documents WHERE resident_id=$1 ORDER BY id DESC', [id]),
    db.q('SELECT id, permit_no, type, status, applied_at FROM permits WHERE resident_id=$1 ORDER BY id DESC', [id]),
    db.q('SELECT id, case_no, type, status, incident_date FROM incidents WHERE respondent_resident_id=$1 ORDER BY id DESC', [id]),
    db.q("SELECT * FROM audit_log WHERE entity='resident' AND entity_id=$1 ORDER BY id DESC LIMIT 30", [id]),
    db.one("SELECT id, username, active FROM users WHERE resident_id=$1 AND role='resident'", [id]),
    db.q(`SELECT d.*, s.name AS sitio, s.sitio_no, u.username AS account_username
          FROM residents d
          LEFT JOIN sitios s ON s.id = d.sitio_id
          LEFT JOIN users u ON u.resident_id = d.id AND u.role = 'resident'
          WHERE d.id <> $1
            AND lower(d.first_name) = lower($2)
            AND lower(d.last_name) = lower($3)
            AND d.status <> 'archived'
          ORDER BY (d.birthdate = $4) DESC, d.id ASC LIMIT 10`, [id, r.first_name, r.last_name, r.birthdate || null]),
    db.q('SELECT id, first_name, last_name FROM residents WHERE status=$1 ORDER BY last_name, first_name, id', [r.status]),
  ]);

  const posIdx = orderedIds.findIndex((x) => x.id === id);
  const prevResident = posIdx > 0 ? orderedIds[posIdx - 1] : null;
  const nextResident = posIdx !== -1 && posIdx < orderedIds.length - 1 ? orderedIds[posIdx + 1] : null;

  const extraObj = rf.extraOf(r);
  const structuredExtras = [];
  if (extraObj._is_osy) structuredExtras.push(['Out of School Youth (OSY)', 'Yes']);
  if (r.is_4ps && extraObj._four_ps_hh_no) structuredExtras.push(['4Ps Household No.', extraObj._four_ps_hh_no]);
  if (r.is_pwd && extraObj._pwd_id_no) structuredExtras.push(['PWD ID No.', extraObj._pwd_id_no]);
  if (r.birthdate && u.age(r.birthdate) >= 60 && extraObj._senior_id_no) {
    structuredExtras.push(['Senior Citizen ID No.', extraObj._senior_id_no]);
  }
  if (Array.isArray(extraObj._orgs) && extraObj._orgs.length) {
    const roleMap = extraObj._org_roles && typeof extraObj._org_roles === 'object' ? extraObj._org_roles : {};
    const orgLabels = extraObj._orgs.map((o) => {
      const base = o === 'Other' && extraObj._org_other ? `Other (${extraObj._org_other})` : o;
      return roleMap[o] ? `${base} (${roleMap[o]})` : base;
    });
    structuredExtras.push(['Organizations', orgLabels.join(', ')]);
  }

  const customExtras = (await rf.all()).map((f) => [f.label, rf.display(f, extraObj[f.id])]).filter(([, v]) => v);
  const extras = [...structuredExtras, ...customExtras];

  const ecView = require('../lib/emergency').contactOf(rf.extraOf(r), r);
  // For "Contact this resident": is texting / email connected?
  await require('./calls').ensureCallTables();
  const callLogs = await db.q('SELECT id, phone, method, outcome, notes, called_by, created_at FROM call_logs WHERE resident_id=$1 ORDER BY created_at DESC LIMIT 15', [id]);
  const smsReady = !!(await require('../lib/sms').config(res.locals.settings));
  const mailReady = !!(await require('../lib/mailer').config(res.locals.settings));
  res.render('residents/view', {
    officialRoles:await db.q("SELECT data->>'position' AS position FROM content WHERE type='official' AND official_resident_id=$1",[r.id]),
    portalAccount: await require('../lib/accounts').accountOf(r.id),
    suggestedUsername: await require('../lib/accounts').suggestUsername(r),
    sharedPhone: await samePhone(r),
    smsReady,
    callLogs,
    mailReady,
    emergencyLine: require('../lib/emergency').contactLine(ecView),
    title: u.fullName(r), r, extras, placement: await placementOf(r),
    documents, permits, incidents, history, account, duplicates: rf.extraOf(r)._dup_verified ? [] : duplicates, dupVerified: !!rf.extraOf(r)._dup_verified, dupVerifiedBy: rf.extraOf(r)._dup_verified_by || '', today: u.today(),
    prevResident, nextResident,
    navPosition: posIdx !== -1 ? `${posIdx + 1} of ${orderedIds.length}` : null,
  });
});

// Lost card: let the resident request another printed Barangay ID.
router.post('/residents/:id/allow-id-request', u.requireAdmin, files.upload, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  const ex = rf.extraOf(r);
  const aff=u.clean(req.body.affidavit_no||req.body.note),up=(req.files||[]).find(f=>f.fieldname==="affidavit_file");if(!aff||!up){u.flash(req,"danger","Both Affidavit of Loss reference # and an uploaded photo/scan of the Affidavit of Loss are required.");return res.redirect("/residents/"+id);}const fid=await files.save(up,{kind:"any"});ex._id_reissue_allowed=true;delete ex._id_released;delete ex._id_released_at;ex._id_affidavit_note=aff;ex._id_affidavit_file_id=fid;await db.q("UPDATE documents SET status='revoked',revoked_reason=$1 WHERE resident_id=$2 AND doc_kind='barangay_id' AND status='valid'",["Lost ID — Affidavit of Loss: "+aff,id]);
  await db.q('UPDATE residents SET extra=$1 WHERE id=$2', [JSON.stringify(ex), id]);
  await u.audit(req, 'allowed new ID card request', 'resident', id, u.fullName(r));
  u.flash(req, 'success', 'The resident can now request a new printed ID card.');
  res.redirect('/residents/' + id);
});

router.post('/residents/:id/reset-password', u.requireAdmin, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  const acc = await db.one("SELECT * FROM users WHERE resident_id=$1 AND role='resident'", [id]);
  const password = String(req.body.password || '');
  if (!acc) u.flash(req, 'danger', 'This resident does not have an online account.');
  else if (password.length < 8) u.flash(req, 'danger', 'New password must be at least 8 characters.');
  else {
    await db.upd('users', acc.id, { password_hash: bcrypt.hashSync(password, 10) });
    await u.audit(req, 'reset password', 'user', acc.id, `Resident ${u.fullName(r)} (${acc.username})`);
    u.flash(req, 'success', `Password reset for ${acc.username}.`);
  }
  res.redirect('/residents/' + id);
});

router.post('/residents/:id/merge', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents/' + req.params.id);
  const targetId = u.toInt(req.params.id);
  const sourceId = u.toInt(req.body.source_id);
  const target = await db.one('SELECT * FROM residents WHERE id=$1', [targetId]);
  const source = await db.one('SELECT * FROM residents WHERE id=$1', [sourceId]);
  if (!target || !source || targetId === sourceId) return next();

  const sameSitio = Number(target.sitio_id) === Number(source.sitio_id);
  if (req.user.role !== 'admin') {
    if (!sameSitio || !u.canEditSitio(req.user, target.sitio_id)) {
      u.flash(req, 'danger', 'Cross-sitio duplicate records can only be merged or deleted by an Administrator.');
      return res.redirect('/residents/' + targetId);
    }
  }

  const targetAcc = await db.one("SELECT id FROM users WHERE resident_id=$1 AND role='resident'", [targetId]);
  const sourceAcc = await db.one("SELECT id FROM users WHERE resident_id=$1 AND role='resident'", [sourceId]);
  if (targetAcc && sourceAcc) {
    u.flash(req, 'danger', 'Both records already have separate online user accounts. Disable or delete one user account first before merging.');
    return res.redirect('/residents/' + targetId);
  }

  const targetExtra = rf.extraOf(target);
  const sourceExtra = rf.extraOf(source);
  const mergedExtra = { ...sourceExtra, ...targetExtra };
  if (targetExtra._is_osy || sourceExtra._is_osy) mergedExtra._is_osy = true;

  const patch = {
    middle_name: target.middle_name || source.middle_name,
    suffix: target.suffix || source.suffix,
    birthdate: target.birthdate || source.birthdate,
    sex: target.sex || source.sex,
    civil_status: target.civil_status || source.civil_status,
    occupation: target.occupation || source.occupation,
    phone: target.phone || source.phone,
    email: target.email || source.email,
    address: target.address || source.address,
    sitio_id: target.sitio_id || source.sitio_id,
    household_id: target.household_id || source.household_id,
    family_id: target.family_id || source.family_id,
    relation_to_head: target.relation_to_head || source.relation_to_head,
    voter: target.voter || source.voter,
    is_pwd: target.is_pwd || source.is_pwd,
    is_4ps: target.is_4ps || source.is_4ps,
    photo_id: target.photo_id || source.photo_id,
    extra: JSON.stringify(mergedExtra),
    status: target.status === 'pending' && source.status === 'active' ? 'active' : target.status,
    remarks: [target.remarks, source.remarks].filter(Boolean).join(' | ').replace(/Self-registered online — POSSIBLE MATCH.*?\./g, '').trim() || null,
    updated_at: new Date(),
  };

  await db.upd('residents', targetId, patch);

  await db.q('UPDATE documents SET resident_id=$1 WHERE resident_id=$2', [targetId, sourceId]);
  await db.q('UPDATE requests SET resident_id=$1 WHERE resident_id=$2', [targetId, sourceId]);
  await db.q('UPDATE permits SET resident_id=$1 WHERE resident_id=$2', [targetId, sourceId]);
  await db.q('UPDATE incidents SET respondent_resident_id=$1 WHERE respondent_resident_id=$2', [targetId, sourceId]);
  await db.q('UPDATE content SET official_resident_id=$1 WHERE official_resident_id=$2',[targetId,sourceId]);
  await db.q('UPDATE households SET head_resident_id=$1 WHERE head_resident_id=$2', [targetId, sourceId]);
  await db.q('UPDATE families SET head_resident_id=$1 WHERE head_resident_id=$2', [targetId, sourceId]);

  if (sourceAcc) {
    await db.q("UPDATE users SET resident_id=$1, full_name=$2 WHERE id=$3", [targetId, u.fullName({ ...target, ...patch }), sourceAcc.id]);
    await u.notifyResident(targetId, 'Your online account has been verified and merged with your official barangay resident record.');
  }

  await db.q('DELETE FROM residents WHERE id=$1', [sourceId]);
  await householdsLib.removeEmpty(source.household_id);
  await u.audit(req, 'merged', 'resident', targetId, `Merged duplicate Record #${sourceId} (${u.fullName(source)}) into #${targetId}`);
  u.flash(req, 'success', `Merged duplicate Record #${sourceId} into ${u.fullName(target)}.`);
  res.redirect('/residents/' + targetId);
});

router.post('/residents/:id/dismiss-match', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents/' + req.params.id);
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  if (!u.canEditSitio(req.user, r.sitio_id)) return deny(req, res, '/residents/' + id);
  const cleanedRemarks = String(r.remarks || '').replace(/— POSSIBLE MATCH.*$/, '').trim() || null;
  await db.upd('residents', id, { remarks: cleanedRemarks, updated_at: new Date() });
  await u.audit(req, 'overrode match', 'resident', id, `Confirmed ${u.fullName(r)} is a distinct resident`);
  u.flash(req, 'success', 'Possible-match flag dismissed.');
  res.redirect('/residents/' + id);
});

router.get('/residents/:id/edit', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents/' + req.params.id);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [u.toInt(req.params.id)]);
  if (!r) return next();
  if (!u.canEditSitio(req.user, r.sitio_id)) return deny(req, res, '/residents/' + r.id);
  await renderForm(req, res, { ...r, hh_role: 'keep' }, 'Edit resident');
});

router.post('/residents/:id', files.upload, async (req, res, next) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents/' + req.params.id);
  const id = u.toInt(req.params.id);
  const before = await db.one('SELECT * FROM residents WHERE id=$1', [id]);
  if (!before) return next();
  if (!u.canEditSitio(req.user, before.sitio_id)) return deny(req, res, '/residents/' + id);
  const data = residentFromBody(req.body);
  const formBack = (message) => renderForm(req, res, { ...before, ...req.body, id }, 'Edit resident', { flash: { type: 'danger', message } });
  if (!data.first_name || !data.last_name) return formBack('First name and last name are required.');
  const plan = await planPlacement(req, req.body);
  if (plan.error) return formBack(plan.error);
  const moveScope = ['household', 'family', 'self'].includes(req.body.move_scope) ? req.body.move_scope : '';
  const sitioMove = plan.role === 'keep' && before.household_id && data.sitio_id && Number(data.sitio_id) !== Number(before.sitio_id);
  if (sitioMove && !moveScope) return formBack('This resident belongs to a household. Choose who moves to the new sitio: only this person, the family, or the whole household.');
  if (plan.role === 'keep' && before.household_id) delete data.sitio_id;
  if (data.sitio_id !== undefined && !data.sitio_id) return formBack('Sitio is mandatory. Please select a sitio.');
  if (sitioMove && !u.canEditSitio(req.user, req.body.sitio_id)) return formBack(u.SITIO_DENIED);
  if (data.sitio_id !== undefined && !u.canEditSitio(req.user, data.sitio_id)) return formBack(u.SITIO_DENIED);
  data.updated_at = new Date();
  let extraObj = rf.fromForm(await rf.active(), req.body, rf.extraOf(before));
  syncLegacyFlagsFromExtra(data, extraObj);
  extraObj = applyStructuredExtra(req.body, data, extraObj);
  data.extra = JSON.stringify(extraObj);
  const r = await db.upd('residents', id, data);
  await applyPlacement(req, id, plan, data.address);
  if (sitioMove) {
    const moved = await moveToSitio(req, id, u.toInt(req.body.sitio_id), moveScope);
    if (moved) {
      const who = moved.scope === 'self' ? 'This resident' : moved.scope === 'family' ? `The family (${moved.count} member(s))` : `The whole household (${moved.count} member(s))`;
      u.flash(req, 'success', `${who} moved to the new sitio.${moved.household_no ? ' New household number: ' + moved.household_no + '.' : ''}`);
    }
  }
  // A household left empty by this change (moved out, new household) is removed so its number is free again.
  const nowIn = await db.one('SELECT household_id FROM residents WHERE id=$1', [id]);
  if (before.household_id && (!nowIn || Number(nowIn.household_id) !== Number(before.household_id))) await householdsLib.removeEmpty(before.household_id);
  try { await savePhoto(req, id); } catch (e) { if (e instanceof u.UserError) u.flash(req, 'warning', 'Record saved, but the photo was not: ' + e.message); else throw e; }
  await db.q("UPDATE users SET full_name=$1 WHERE resident_id=$2 AND role='resident'", [u.fullName(r), id]);
  await u.audit(req, 'updated', 'resident', id, u.fullName(r));
  if (!req.session.flash) u.flash(req, 'success', 'Resident record updated.');
  res.redirect('/residents/' + id);
});

router.post('/residents/:id/status', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'residents')) return denyModule(req, res, '/residents/' + req.params.id);
  const id = u.toInt(req.params.id);
  const status = req.body.status;
  if (!['active', 'archived', 'deceased', 'transferred'].includes(status)) return next();
  const before = await db.one('SELECT * FROM residents WHERE id=$1', [id]);
  if (!before) return next();
  if (!u.canEditSitio(req.user, before.sitio_id)) return deny(req, res, '/residents/' + id);
  const leaving = ['deceased', 'transferred', 'archived'].includes(status);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.status_date || '') ? req.body.status_date : (leaving ? u.today() : null);
  const r = await db.upd('residents', id, {
    status, updated_at: new Date(),
    status_date: leaving ? date : null,
    status_note: leaving ? u.clean(req.body.status_note) : null,
  });
  let headNote = '';
  if (leaving && await releaseHeadship(id)) headNote = ' They were a household or family head, so please choose a new head on the household page.';
  const action = { archived: 'archived', deceased: 'marked as deceased', transferred: 'marked as transferred', active: before.status === 'pending' ? 'verified' : 'restored' }[status];
  await u.audit(req, action, 'resident', id, `${u.fullName(r)}${r.status_note ? ' — ' + r.status_note : ''}`);
  if (action === 'verified') await u.notifyResident(id, 'Your resident record has been verified. You can now request documents and apply for permits.');
  u.flash(req, 'success', `Resident ${action}.${headNote}`);
  res.redirect('/residents/' + id);
});

router.post('/residents/:id/delete', u.requireAdmin, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  const links = await db.one(`SELECT
      (SELECT count(*)::int FROM documents WHERE resident_id=$1) + (SELECT count(*)::int FROM requests WHERE resident_id=$1)
      + (SELECT count(*)::int FROM permits WHERE resident_id=$1) + (SELECT count(*)::int FROM incidents WHERE respondent_resident_id=$1) AS n`, [id]);
  if (links.n > 0) {
    u.flash(req, 'danger', 'This resident has documents, requests, permits or incident records, so the record cannot be deleted. Mark them as deceased, transferred or archived instead.');
    return res.redirect('/residents/' + id);
  }
  await releaseHeadship(id);
  // Their portal account and everything linked to them go too.
  await db.q("DELETE FROM users WHERE resident_id=$1 AND role='resident'", [id]);
  await db.q('DELETE FROM residents WHERE id=$1', [id]);
  if (r.photo_id) await files.remove(r.photo_id);
  // A household or family left with nobody is removed, so its number can be used again.
  const cleaned = await householdsLib.removeEmpty(r.household_id);
  await u.audit(req, 'deleted', 'resident', id, u.fullName(r) + (cleaned.household ? ' (household removed)' : ''));
  u.flash(req, 'success', `${u.fullName(r)} was deleted.${cleaned.household ? ' Their household had no other members, so it was removed and its household number can be used again.' : ''}`);
  res.redirect('/residents');
});

// Email one resident (from their record page).
router.post('/residents/:id/email', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT id, first_name, middle_name, last_name, suffix, email, sitio_id FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  if (!require('../lib/messaging').canSend(req.user) || !u.canEditSitio(req.user, r.sitio_id)) { u.flash(req, 'danger', require('../lib/messaging').DENIED); return res.redirect('/residents/' + id); }
  const subject = u.clean(req.body.subject);
  const message = String(req.body.message || '').trim();
  const to = String(r.email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    u.flash(req, 'danger', 'This resident has no valid email address. Add it on the Edit page first.');
    return res.redirect('/residents/' + id + '#contact');
  }
  if (!subject || !message) {
    u.flash(req, 'danger', 'Please write the subject and the message.');
    return res.redirect('/residents/' + id + '#contact');
  }
  const mailer = require('../lib/mailer');
  const settings = await u.getSettings();
  const cfg = await require('../lib/senders').cfgForSitio(r.sitio_id);
  if (!cfg) {
    u.flash(req, 'danger', 'Email is not connected yet (Settings > Connections).');
    return res.redirect('/residents/' + id + '#contact');
  }
  const formalText = require('../lib/greet').email(message, require('../lib/greet').shortName(r), req.body.greet_lang || settings.default_lang || settings.kp_lang || 'en', settings);
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;">
    <p>Dear ${u.esc(u.fullName(r))},</p>
    <div style="white-space:pre-line;">${u.esc(message)}</div>
    <p style="margin-top:20px;">Barangay ${u.esc(settings.barangay || '')}${settings.municipality ? ', ' + u.esc(settings.municipality) : ''}</p>
  </div>`;
  try {
    await mailer.send(cfg, { to: [to], subject, text: formalText, html: `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:640px;white-space:pre-line;">${u.esc(formalText)}</div>`, source: 'resident', userId: req.user.id, senderId: cfg.senderId || null, residentId: id });
    await u.audit(req, 'emailed', 'resident', id, `"${subject}"`);
    u.flash(req, 'success', `Email sent to ${u.fullName(r)} (${to}).`);
  } catch (err) {
    u.flash(req, 'danger', `The email was not sent: ${mailer.explain(err)}`);
  }
  res.redirect('/residents/' + id + '#contact');
});

// "Not the same person": staff or admin checked a possible duplicate and confirmed they are different
// people. The flag is cleared on this record and on the records it was matched with. "Flag again" undoes it.
router.post('/residents/:id/not-duplicate', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT id, first_name, last_name, birthdate, sitio_id, extra FROM residents WHERE id=$1', [id]);
  if (!r) return next();
  const back = u.clean(req.body.back) || '/residents/' + id;
  if (!u.canEditModule(req.user, 'residents') || !u.canEditSitio(req.user, r.sitio_id)) return denyModule(req, res, back);
  const undo = !!req.body.undo;
  const matches = undo ? [] : await db.q(
    `SELECT id, extra, sitio_id FROM residents WHERE id <> $1 AND status <> 'archived'
       AND lower(trim(first_name)) = lower(trim($2)) AND lower(trim(last_name)) = lower(trim($3))
       AND (coalesce($4::text,'')='' OR coalesce(birthdate,'')='' OR birthdate = $4::text)`,
    [id, r.first_name, r.last_name, r.birthdate || null]);
  const mark = async (row) => {
    const ex = rf.extraOf(row);
    if (undo) { delete ex._dup_verified; delete ex._dup_verified_by; }
    else { ex._dup_verified = true; ex._dup_verified_by = `${req.user.username} on ${u.today()}`; }
    await db.q('UPDATE residents SET extra=$1, updated_at=now() WHERE id=$2', [JSON.stringify(ex), row.id]);
  };
  await mark(r);
  for (const m of matches) if (u.canEditSitio(req.user, m.sitio_id)) await mark(m);
  await u.audit(req, undo ? 'flagged again as possible duplicate' : 'confirmed not a duplicate', 'resident', id, `${u.fullName(r)}${matches.length ? ' and ' + matches.length + ' matching record(s)' : ''}`);
  u.flash(req, 'success', undo
    ? `${u.fullName(r)} will be checked for duplicates again.`
    : `Marked as a different person${matches.length ? ` (and the ${matches.length} matching record(s))` : ''}. The duplicate flag is cleared.`);
  res.redirect(back);
});

/* ---------- Households and families ---------- */

const householdFromBody = (b) => ({
  household_no: u.clean(b.household_no),
  sitio_id: u.toInt(b.sitio_id),
  address: u.clean(b.address),
  notes: u.clean(b.notes),
});

const loadHousehold = (id) => db.one('SELECT * FROM households WHERE id=$1', [u.toInt(id)]);

router.get('/households', (req, res) => {
  const sitio = u.toInt(req.query.sitio);
  res.redirect(`/sitios/${sitio || 'all'}?view=heads${req.query.q ? '&q=' + encodeURIComponent(req.query.q) : ''}`);
});

function mayAssignHead(req) {
  return u.canEditModule(req.user,'households') && u.canEditModule(req.user,'residents');
}
router.get('/households/from-resident',async(req,res)=>{
  if (!mayAssignHead(req)) return denyModule(req,res,'/residents');
  const search = String(req.query.q || '').trim().slice(0,90);
  const places = (await db.q('SELECT id,name FROM sitios ORDER BY name')).filter(s=>u.canEditSitio(req.user,s.id));
  const rows = await db.q("SELECT id,first_name,middle_name,last_name,suffix,barangay_id_no,sitio_id FROM residents WHERE status='active' AND household_id IS NULL AND family_id IS NULL AND concat_ws(' ',first_name,middle_name,last_name,suffix,barangay_id_no) ILIKE $1 AND ($2::boolean OR sitio_id=ANY($3::int[])) ORDER BY last_name,first_name,id LIMIT 101",['%'+search+'%',u.canEditSitio(req.user,null),places.map(s=>s.id)]);
  res.render('households/from-resident',{title:'New household from an existing resident',places,rows,search});
});
router.post('/households/from-resident',async(req,res)=>{
  if (!mayAssignHead(req)) return denyModule(req,res,'/residents');
  const id = await db.transaction(async()=>{
    const person = await db.one("SELECT * FROM residents WHERE id=$1 AND status='active' AND household_id IS NULL AND family_id IS NULL FOR UPDATE",[u.toInt(req.body.resident_id)||0]);
    const sitio = u.toInt(req.body.sitio_id);
    if (!person || !u.canEditSitio(req.user,person.sitio_id) || !u.canEditSitio(req.user,sitio) || !await db.one('SELECT id FROM sitios WHERE id=$1 FOR UPDATE',[sitio])) return null;
    const plan = await planPlacement(req,{hh_role:'new_head',sitio_id:sitio});
    if (plan.error) return null;
    await applyPlacement(req,person.id,plan,person.address);
    return (await db.one('SELECT household_id FROM residents WHERE id=$1',[person.id])).household_id;
  });
  u.flash(req,id?'success':'warning',id?'Household created from the existing resident.':'Check the sitio and resident. The resident may already belong to a household.');
  res.redirect(id?'/households/'+id:'/households/from-resident');
});

router.get('/households/new', (req, res) => res.redirect('/residents/new?role=new_head' + (req.query.sitio ? '&sitio=' + u.toInt(req.query.sitio) : '')));

router.get('/households/print', async (req, res) => {
  const sitio = u.toInt(req.query.sitio) || 0;
  const scope = ['heads', 'families', 'members', 'all'].includes(req.query.scope) ? req.query.scope : 'all';
  const rows = await db.q(
    `SELECT h.id AS hid, h.household_no, h.head_resident_id, s.name AS sitio, s.sitio_no,
       r.id, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate, r.sex, r.civil_status, r.relation_to_head,
       r.family_id, f.head_resident_id AS family_head, CASE WHEN f.id IS NULL THEN NULL ELSE ${FAMILY_LETTER} END AS letter
     FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id
     JOIN residents r ON r.household_id=h.id AND r.status='active'
     LEFT JOIN families f ON f.id=r.family_id
     WHERE ($1=0 OR h.sitio_id=$1)
     ORDER BY ${SITIO_ORDER} NULLS LAST, ${HH_ORDER}, f.id NULLS LAST, (r.id=f.head_resident_id) DESC, r.birthdate NULLS LAST`,
    [sitio]
  );
  for (const r of rows) {
    r.role = r.id === r.head_resident_id ? 'Household head' : r.id === r.family_head ? `Head of Family ${r.letter}` : (r.relation_to_head || 'Member');
    if (r.letter && r.id !== r.family_head) r.role += ` (Family ${r.letter})`;
  }
  const keep = {
    heads: (r) => r.id === r.head_resident_id,
    families: (r) => r.id === r.family_head || r.id === r.head_resident_id,
    members: (r) => r.id !== r.head_resident_id,
    all: () => true,
  }[scope];
  const sitioName = sitio ? (await db.one('SELECT name FROM sitios WHERE id=$1', [sitio]) || {}).name : null;
  res.render('households/print', { title: 'Household list', rows: rows.filter(keep), scope, sitioName });
});

router.get('/households/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const h = await db.one('SELECT h.*, s.name AS sitio, s.sitio_no FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id WHERE h.id=$1', [id]);
  if (!h) return next();
  const members = await db.q(`SELECT * FROM residents WHERE household_id=$1 AND status IN ${LIVING} ORDER BY birthdate NULLS LAST`, [id]);
  const families = await db.q('SELECT * FROM families WHERE household_id=$1 ORDER BY (head_resident_id = $2) DESC, id ASC', [id, h.head_resident_id || 0]);
  families.forEach((f, i) => {
    f.letter = families.length > 1 ? String.fromCharCode(65 + i) : null;
    f.members = members.filter((m) => m.family_id === f.id).sort((a, b) => (b.id === f.head_resident_id) - (a.id === f.head_resident_id));
    f.head = members.find((m) => m.id === f.head_resident_id) || null;
  });
  const others = members.filter((m) => !m.family_id || !families.some((f) => f.id === m.family_id));
  const candidates = await db.q("SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE status='active' AND household_id IS NULL ORDER BY last_name, first_name LIMIT 3000");
  res.render('households/view', {
    title: 'Household ' + h.household_no, h, members, families, others, candidates,
    editable: u.canEditSitio(req.user, h.sitio_id) && u.canEditModule(req.user, 'households'),
  });
});

router.get('/households/:id/edit', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'households')) return denyModule(req, res, '/households/' + req.params.id);
  const h = await loadHousehold(req.params.id);
  if (!h) return next();
  if (!u.canEditSitio(req.user, h.sitio_id)) return deny(req, res, '/households/' + h.id);
  res.render('households/form', { title: 'Edit household', h, sitios: await editableSitios(req.user) });
});

router.post('/households/:id', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'households')) return denyModule(req, res, '/households/' + req.params.id);
  const h = await loadHousehold(req.params.id);
  if (!h) return next();
  const data = householdFromBody(req.body);
  if (!u.canEditSitio(req.user, h.sitio_id) || !u.canEditSitio(req.user, data.sitio_id)) return deny(req, res, '/households/' + h.id);
  if (!data.household_no) {
    u.flash(req, 'danger', 'Household number is required.');
    return res.redirect(`/households/${h.id}/edit`);
  }
  if (await db.one('SELECT id FROM households WHERE household_no=$1 AND id<>$2', [data.household_no, h.id])) {
    u.flash(req, 'danger', 'That household number is already in use.');
    return res.redirect(`/households/${h.id}/edit`);
  }
  await db.upd('households', h.id, data);
  await syncHouseholdFamilyLabels(h.id);
  await db.q('UPDATE residents SET sitio_id=$1 WHERE household_id=$2', [data.sitio_id, h.id]);
  await u.audit(req, 'updated', 'household', h.id, data.household_no);
  u.flash(req, 'success', 'Household saved.');
  res.redirect('/households/' + h.id);
});

router.use('/households/:id', async (req, res, next) => {
  if (req.method !== 'POST') return next();
  if (!u.canEditModule(req.user, 'households')) return denyModule(req, res, '/households/' + req.params.id);
  const h = await loadHousehold(req.params.id);
  if (h && !u.canEditSitio(req.user, h.sitio_id)) return deny(req, res, '/households/' + h.id);
  req.household = h;
  next();
});

async function joinHousehold(h, rid, familyId, relation) {
  await db.q('UPDATE residents SET household_id=$1, family_id=$2, relation_to_head=$3, sitio_id=coalesce($4, sitio_id) WHERE id=$5',
    [h.id, familyId, relation, h.sitio_id, rid]);
}

router.post('/households/:id/families', async (req, res) => {
  const h = req.household;
  const rid = u.toInt(req.body.head_resident_id);
  const r = h && rid ? await db.one('SELECT * FROM residents WHERE id=$1 AND (household_id IS NULL OR household_id=$2)', [rid, h.id]) : null;
  if (h && r) {
    await releaseHeadship(rid);
    const f = await db.ins('families', { household_id: h.id, head_resident_id: rid, notes: u.clean(req.body.notes) });
    await joinHousehold(h, rid, f.id, null);
    if (!h.head_resident_id) await db.upd('households', h.id, { head_resident_id: rid });
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req, 'added family', 'household', h.id, `${u.fullName(r)} as family head in ${h.household_no}`);
    u.flash(req, 'success', 'Family added.');
  } else u.flash(req, 'danger', 'Please choose the head of the family.');
  res.redirect('/households/' + (h ? h.id : ''));
});

router.post('/households/:id/families/:fid/members', async (req, res) => {
  const h = req.household;
  const fid = u.toInt(req.params.fid);
  const f = h && await db.one('SELECT * FROM families WHERE id=$1 AND household_id=$2', [fid, h.id]);
  const rid = u.toInt(req.body.resident_id);
  const r = f && rid ? await db.one('SELECT * FROM residents WHERE id=$1 AND (household_id IS NULL OR household_id=$2)', [rid, h.id]) : null;
  const relation = u.clean(req.body.relation_to_head);
  if (f && r && relation) {
    if (r.family_id && r.family_id !== fid) await db.q('UPDATE families SET head_resident_id=NULL WHERE id=$1 AND head_resident_id=$2', [r.family_id, rid]);
    await joinHousehold(h, rid, fid, relation);
    await u.audit(req, 'added member', 'household', h.id, `${u.fullName(r)} to family #${fid}`);
    u.flash(req, 'success', 'Member added to the family.');
  } else u.flash(req, 'danger', 'Please choose a resident and enter the relationship.');
  res.redirect('/households/' + (h ? h.id : ''));
});

router.post('/households/:id/families/:fid/head', async (req, res) => {
  const h = req.household;
  const fid = u.toInt(req.params.fid);
  const rid = u.toInt(req.body.resident_id);
  const m = h && await db.one('SELECT * FROM residents WHERE id=$1 AND family_id=$2 AND household_id=$3', [rid, fid, h.id]);
  const f = await db.one('SELECT * FROM families WHERE id=$1', [fid]);
  if (m && f) {
    if (f.head_resident_id && f.head_resident_id !== rid) await db.q('UPDATE residents SET relation_to_head=NULL WHERE id=$1', [f.head_resident_id]);
    await db.upd('families', fid, { head_resident_id: rid });
    await db.upd('residents', rid, { relation_to_head: null });
    if (!h.head_resident_id || h.head_resident_id === f.head_resident_id) await db.upd('households', h.id, { head_resident_id: rid });
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req, 'set family head', 'household', h.id, u.fullName(m));
    u.flash(req, 'success', 'Family head updated. Please review the relationships of the other members.');
  }
  res.redirect('/households/' + (h ? h.id : ''));
});

router.post('/households/:id/families/:fid/delete', async (req, res) => {
  const h = req.household;
  const fid = u.toInt(req.params.fid);
  const f = h && await db.one('SELECT * FROM families WHERE id=$1 AND household_id=$2', [fid, h.id]);
  if (f) {
    await db.q('UPDATE residents SET family_id=NULL WHERE family_id=$1', [fid]);
    await db.q('DELETE FROM families WHERE id=$1', [fid]);
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req, 'removed family', 'household', h.id, 'Family #' + fid);
    u.flash(req, 'success', 'Family removed. Its members stay in the household under "Not in a family".');
  }
  res.redirect('/households/' + (h ? h.id : ''));
});

router.post('/households/:id/members/:rid/remove', async (req, res) => {
  const h = req.household;
  const rid = u.toInt(req.params.rid);
  if (h) {
    await db.q('UPDATE residents SET household_id=NULL, family_id=NULL, relation_to_head=NULL WHERE id=$1 AND household_id=$2', [rid, h.id]);
    await db.q('UPDATE households SET head_resident_id=NULL WHERE id=$1 AND head_resident_id=$2', [h.id, rid]);
    await db.q('UPDATE families SET head_resident_id=NULL WHERE household_id=$1 AND head_resident_id=$2', [h.id, rid]);
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req, 'removed member', 'household', h.id, 'Resident #' + rid);
    u.flash(req, 'success', 'Member removed from the household.');
  }
  res.redirect('/households/' + (h ? h.id : ''));
});

router.post('/households/:id/head', async (req, res) => {
  const h = req.household;
  const rid = u.toInt(req.body.resident_id);
  const changed = h && await db.transaction(async()=>{
    const member = await db.one("SELECT * FROM residents WHERE id=$1 AND household_id=$2 AND status='active' FOR UPDATE", [rid,h.id]);
    if (!member || !u.canEditSitio(req.user,member.sitio_id)) return false;
    await db.upd('households',h.id,{head_resident_id:rid});
    await syncHouseholdFamilyLabels(h.id);
    await u.audit(req,'set household head','household',h.id,u.fullName(member));
    return true;
  });
  u.flash(req,changed?'success':'warning',changed?'Household head updated.':'Choose an active member of this household.');
  res.redirect('/households/' + (h ? h.id : ''));
});

router.post('/households/:id/delete', u.requireAdmin, async (req, res) => {
  const h = req.household;
  if (h) {
    await db.q('UPDATE residents SET household_id=NULL, family_id=NULL, relation_to_head=NULL WHERE household_id=$1', [h.id]);
    await db.q('DELETE FROM households WHERE id=$1', [h.id]);
    await u.audit(req, 'deleted', 'household', h.id, h.household_no);
    u.flash(req, 'success', 'Household deleted. Its members were kept as residents.');
  }
  res.redirect('/sitios/all?view=heads');
});

/* ---------- Incidents and blotter ---------- */

// Resolve a party name + optional hidden resident_id: links automatically if an exact unique active resident matches.
async function resolveParty(rawName, rawResidentId) {
  const name = u.clean(rawName);
  const explicitId = u.toInt(rawResidentId);
  if (explicitId) {
    const r = await db.one('SELECT id, first_name, middle_name, last_name, suffix, phone, email FROM residents WHERE id=$1', [explicitId]);
    if (r) return { name: name || u.fullName(r), resident: r };
  }
  if (!name) return { name: null, resident: null };

  const matches = await db.q(
    `SELECT id, first_name, middle_name, last_name, suffix, phone, email
     FROM residents
     WHERE status = 'active'
       AND (
         regexp_replace(lower(trim(concat_ws(' ', first_name, nullif(middle_name,''), last_name, nullif(suffix,'')))), '\\s+', ' ', 'g') = regexp_replace(lower($1), '\\s+', ' ', 'g')
         OR regexp_replace(lower(trim(concat_ws(' ', first_name, last_name, nullif(suffix,'')))), '\\s+', ' ', 'g') = regexp_replace(lower($1), '\\s+', ' ', 'g')
         OR regexp_replace(lower(trim(last_name || ', ' || concat_ws(' ', first_name, nullif(middle_name,'')))), '\\s+', ' ', 'g') = regexp_replace(lower($1), '\\s+', ' ', 'g')
       )
     LIMIT 2`,
    [name]
  );
  if (matches.length === 1) {
    return { name, resident: matches[0] };
  }
  return { name, resident: null };
}

// Both parties' contact details for notices (typed, or from the linked resident record).
async function partyFields(b, resolvedComp, resolvedResp) {
  const c = resolvedComp ? resolvedComp.resident : null;
  const r = resolvedResp ? resolvedResp.resident : null;
  return {
    complainant_resident_id: c ? c.id : null,
    complainant_phone: u.clean(b.complainant_phone) || (c && c.phone) || null,
    complainant_email: u.clean(b.complainant_email) || (c && c.email) || null,
    respondent_phone: u.clean(b.respondent_phone) || (r && r.phone) || null,
    respondent_email: u.clean(b.respondent_email) || (r && r.email) || null,
    ...(b.notice_lang !== undefined ? { notice_lang: require('../lib/kp-notices').langOk(b.notice_lang) } : {}),
  };
}
const kpNotices = require('../lib/kp-notices');

const INCIDENT_STATUSES = ['reported', 'open', 'under mediation', 'resolved', 'dismissed'];
const INCIDENT_TYPES = ['Complaint', 'Dispute', 'Noise / disturbance', 'Theft', 'Physical injury', 'Property damage', 'Domestic', 'Other'];

// Check for existing duplicate or overlapping blotter cases before inserting/updating.
async function findDuplicateIncidents({ complainant, complainantResidentId, respondent, respondentResidentId, incidentDate, type, details, excludeId = null }) {
  const compNorm = String(complainant || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const respNorm = String(respondent || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const typeNorm = String(type || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const detailsHead = String(details || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
  const dateNorm = /^\d{4}-\d{2}-\d{2}$/.test(incidentDate || '') ? incidentDate : null;

  return db.q(
    `SELECT id, case_no, type, complainant, respondent, incident_date, incident_time, status, details
     FROM incidents
     WHERE ($1::int IS NULL OR id <> $1)
       AND status <> 'dismissed'
       AND (
         -- Rule A: Same complainant + same respondent (by normalized name or resident ID) on the same incident date
         (
           $4::text IS NOT NULL AND incident_date = $4
           AND (
             regexp_replace(lower(trim(coalesce(complainant,''))), '\\s+', ' ', 'g') = $2
             OR ($8::int IS NOT NULL AND complainant_resident_id = $8)
           )
           AND (
             ($3 <> '' AND regexp_replace(lower(trim(coalesce(respondent,''))), '\\s+', ' ', 'g') = $3)
             OR ($5::int IS NOT NULL AND respondent_resident_id = $5)
           )
         )
         -- Rule B: Active/unsettled case between the exact same parties with the same complaint nature
         OR (
           status IN ('reported', 'open', 'under mediation')
           AND (
             regexp_replace(lower(trim(coalesce(complainant,''))), '\\s+', ' ', 'g') = $2
             OR ($8::int IS NOT NULL AND complainant_resident_id = $8)
           )
           AND (
             ($3 <> '' AND regexp_replace(lower(trim(coalesce(respondent,''))), '\\s+', ' ', 'g') = $3)
             OR ($5::int IS NOT NULL AND respondent_resident_id = $5)
           )
           AND ($6 <> '' AND regexp_replace(lower(trim(coalesce(type,''))), '\\s+', ' ', 'g') = $6)
         )
         -- Rule C: Exact same narrative snippet and date from the same complainant
         OR (
           $4::text IS NOT NULL AND incident_date = $4
           AND (
             regexp_replace(lower(trim(coalesce(complainant,''))), '\\s+', ' ', 'g') = $2
             OR ($8::int IS NOT NULL AND complainant_resident_id = $8)
           )
           AND length($7) >= 20
           AND left(regexp_replace(lower(trim(coalesce(details,''))), '\\s+', ' ', 'g'), 80) = $7
         )
       )
     ORDER BY id DESC LIMIT 5`,
    [excludeId, compNorm, respNorm, dateNorm, respondentResidentId || null, typeNorm, detailsHead, complainantResidentId || null]
  );
}

router.get('/incidents', async (req, res) => {
  const status = INCIDENT_STATUSES.includes(req.query.status) ? req.query.status : '';
  const search = String(req.query.q || '').trim();
  const rows = await db.q(
    `SELECT i.*, bs.code AS statute_code, bs.title AS statute_title
     FROM incidents i
     LEFT JOIN blotter_statutes bs ON bs.id = i.statute_id
     WHERE ($1='' OR i.status=$1)
       AND ($2='' OR coalesce(i.complainant,'') ILIKE '%'||$2||'%' OR coalesce(i.respondent,'') ILIKE '%'||$2||'%' OR coalesce(i.case_no,'') ILIKE '%'||$2||'%' OR coalesce(i.type,'') ILIKE '%'||$2||'%')
     ORDER BY i.id DESC LIMIT 300`,
    [status, search]
  );
  res.render('incidents/list', {
    title: 'Blotter and incidents', rows, status, search, statuses: INCIDENT_STATUSES, today: u.today(),
    canPrintReport: u.canPrintModule(req.user, 'incidents'),
  });
});

router.get('/incidents/new', async (req, res) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents');
  const [residents, statutes, distinctTypes] = await Promise.all([
    residentOptions(),
    db.q('SELECT * FROM blotter_statutes WHERE active=true ORDER BY code NULLS LAST, title'),
    db.q("SELECT DISTINCT trim(type) AS type FROM incidents WHERE coalesce(trim(type),'') <> '' ORDER BY 1 LIMIT 100"),
  ]);
  const typeSuggestions = [...new Set([...INCIDENT_TYPES, ...distinctTypes.map((r) => r.type)])];
  res.render('incidents/form', {
    title: 'Record blotter entry',
    residents,
    types: typeSuggestions,
    statutes,
    today: u.today(),
    LANGS: kpNotices.LANGS,
    CHANNELS: kpNotices.CHANNELS,
    defaultLang: await kpNotices.defaultLang(),
    form: {},
    duplicates: [],
  });
});

router.post('/incidents', async (req, res) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents');
  const b = req.body;
  const complaintType = u.clean(b.type);
  const details = u.clean(b.details);
  const incidentDate = /^\d{4}-\d{2}-\d{2}$/.test(b.incident_date || '') ? b.incident_date : null;

  const resolvedComp = await resolveParty(b.complainant, b.complainant_resident_id);
  const resolvedResp = await resolveParty(b.respondent, b.respondent_resident_id);
  const complainant = resolvedComp.name;
  const respondent = resolvedResp.name;

  const rerenderNew = async (errorMsg, duplicates = []) => {
    const [residents, statutes, distinctTypes] = await Promise.all([
      residentOptions(),
      db.q('SELECT * FROM blotter_statutes WHERE active=true ORDER BY code NULLS LAST, title'),
      db.q("SELECT DISTINCT trim(type) AS type FROM incidents WHERE coalesce(trim(type),'') <> '' ORDER BY 1 LIMIT 100"),
    ]);
    const typeSuggestions = [...new Set([...INCIDENT_TYPES, ...distinctTypes.map((r) => r.type)])];
    return res.status(400).render('incidents/form', {
      title: 'Record blotter entry',
      residents,
      types: typeSuggestions,
      statutes,
      today: u.today(),
      LANGS: kpNotices.LANGS,
      CHANNELS: kpNotices.CHANNELS,
      defaultLang: await kpNotices.defaultLang(),
      form: {
        ...b,
        complainant_resident_id: resolvedComp.resident ? resolvedComp.resident.id : '',
        respondent_resident_id: resolvedResp.resident ? resolvedResp.resident.id : '',
      },
      duplicates,
      flash: errorMsg ? { type: 'danger', message: errorMsg } : null,
    });
  };

  if (!complaintType || !complainant || !details) {
    return rerenderNew('Nature of complaint, complainant, and details are required.');
  }
  if (complaintType.length > 150) {
    return rerenderNew('Nature of complaint must be 150 characters or fewer.');
  }

  // Deduplication check unless staff explicitly confirmed saving despite duplicate match
  if (b.confirm_duplicate !== '1') {
    const duplicates = await findDuplicateIncidents({
      complainant,
      complainantResidentId: resolvedComp.resident ? resolvedComp.resident.id : null,
      respondent,
      respondentResidentId: resolvedResp.resident ? resolvedResp.resident.id : null,
      incidentDate,
      type: complaintType,
      details,
    });
    if (duplicates.length) {
      return rerenderNew(
        `Possible duplicate blotter record detected (${duplicates.map((d) => d.case_no || '#' + d.id).join(', ')}). Review the matching case(s) below or check "Confirm & record anyway" to proceed.`,
        duplicates
      );
    }
  }

  const statuteId = u.toInt(b.statute_id) || null;
  const notifyParties = !!b.notify_parties;
  const notifyChannel = kpNotices.channelOk(b.notify_channel);

  let inc = await db.ins('incidents', {
    type: complaintType,
    statute_id: statuteId,
    complainant,
    respondent,
    respondent_resident_id: resolvedResp.resident ? resolvedResp.resident.id : null,
    location: u.clean(b.location),
    incident_date: incidentDate,
    incident_time: u.clean(b.incident_time),
    details,
    status: 'open',
    source: 'staff',
    created_by: req.user.id,
    ...(await partyFields(b, resolvedComp, resolvedResp)),
    notify_parties: notifyParties,
    notify_channel: notifyChannel,
  });
  inc = await db.upd('incidents', inc.id, { case_no: `CASE-${year()}-${pad(inc.id)}` });
  await db.ins('incident_logs', {
    incident_id: inc.id,
    action: 'recorded',
    note: `Entered in the barangay blotter${b.confirm_duplicate === '1' ? ' (duplicate warning overridden)' : ''}`,
    username: req.user.username,
  });
  await u.audit(req, 'logged', 'incident', inc.id, inc.case_no);
  const sent = await kpNotices.send(inc, 'filed').catch((e) => { console.error('KP notice: ' + e.message); return ''; });
  u.flash(req, 'success', 'Blotter entry recorded.' + (sent ? ' ' + sent + '.' : ''));
  res.redirect('/incidents/' + inc.id);
});

router.get('/incidents/report', async (req, res) => {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : `${year()}-01-01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : u.today();
  const status = INCIDENT_STATUSES.includes(req.query.status) ? req.query.status : '';
  res.redirect('/print-report/incidents?' + new URLSearchParams({ from, to, status }));
});

router.get('/incidents/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const inc = await db.one(
    `SELECT i.*, us.username AS reporter, bs.code AS statute_code, bs.title AS statute_title
     FROM incidents i
     LEFT JOIN users us ON us.id=i.reported_by
     LEFT JOIN blotter_statutes bs ON bs.id=i.statute_id
     WHERE i.id=$1`,
    [id]
  );
  if (!inc) return next();
  const logs = await db.q('SELECT * FROM incident_logs WHERE incident_id=$1 ORDER BY id DESC', [id]);
  const linked = await db.q('SELECT phone, email FROM residents WHERE id = ANY($1::int[])', [[inc.complainant_resident_id, inc.respondent_resident_id].filter(Boolean)]);
  const parties = [
    { phone: inc.complainant_phone, email: inc.complainant_email },
    { phone: inc.respondent_phone, email: inc.respondent_email },
    ...linked,
  ];
  const partyNumbers = [...new Set(parties.map((p) => p.phone).filter(Boolean))].join(', ');
  const partyEmails = [...new Set(parties.map((p) => p.email).filter(Boolean))].join(', ');
  const kpf = require('../lib/kp-forms-notices');
  const noticeLang = kpNotices.langOk(inc.notice_lang) || await kpNotices.defaultLang();
  res.render('incidents/view', {
    title: inc.case_no, inc, i: inc, logs, statuses: INCIDENT_STATUSES, today: u.today(), partyNumbers, partyEmails,
    kpForms: kpf.FORMS, kpInform: kpf.INFORM, kpTexts: await kpf.texts(noticeLang), kpHow: kpf.HOW, noticeLang, kpLangs: kpNotices.LANGS,
    kpChannels: kpNotices.CHANNELS,
    kpTextsAll: { fil: await kpf.texts('fil'), en: await kpf.texts('en'), ceb: await kpf.texts('ceb') }, kpDefaultLang: await kpNotices.defaultLang(),
    services: await db.q("SELECT * FROM kp_service WHERE incident_id=$1 ORDER BY (status='pending') DESC, served_date DESC NULLS FIRST, id DESC", [inc.id]),
    partiesKnown: await kpNotices.parties(inc),
    roster: await require('../lib/kp-people').roster(),
    pangkat: await require('../lib/kp-people').pangkatNames(inc),
    witnessOptions: await residentOptions(),
  });
});

const requireIncidentsEdit = (req, res, next) => {
  if (!u.canEditModule(req.user, 'incidents')) {
    return denyModule(req, res, '/incidents/' + req.params.id);
  }
  next();
};

router.post("/incidents/:id/kp-schedule", requireIncidentsEdit, async (req, res, next) => {
  const id = u.toInt(req.params.id), inc = await db.one("SELECT * FROM incidents WHERE id=$1", [id]); if (!inc) return next();
  const nh = u.clean(req.body.next_hearing_at), dl = /^\d{4}-\d{2}-\d{2}$/.test(req.body.mediation_deadline || "") ? req.body.mediation_deadline : null;
  await db.q("UPDATE incidents SET next_hearing_at=$1, mediation_deadline=COALESCE($2::date, mediation_deadline) WHERE id=$3", [nh ? new Date(nh) : null, dl, id]);
  await db.ins("incident_logs", { incident_id: id, note: "KP Schedule updated" + (nh ? " · Hearing: " + nh.replace("T", " ") : "") + (dl ? " · Deadline: " + dl : ""), action: "updated KP schedule", username: req.user.username });
  u.flash(req, "success", "KP hearing & 15-day deadline saved."); res.redirect("/incidents/" + id);
});
router.get('/incidents/:id/edit', requireIncidentsEdit, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const i = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!i) return next();
  const distinctTypes = await db.q("SELECT DISTINCT trim(type) AS type FROM incidents WHERE coalesce(trim(type),'') <> '' ORDER BY 1 LIMIT 100");
  const typeSuggestions = [...new Set([...INCIDENT_TYPES, ...distinctTypes.map((r) => r.type)])];
  res.render('incidents/edit', {
    title: `Edit ${i.case_no}`,
    i,
    types: typeSuggestions,
    statuses: INCIDENT_STATUSES,
    residents: await residentOptions(),
    today: u.today(),
    LANGS: kpNotices.LANGS,
    CHANNELS: kpNotices.CHANNELS,
    defaultLang: await kpNotices.defaultLang(),
    duplicates: [],
  });
});

router.post('/incidents/:id/edit', requireIncidentsEdit, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const existing = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!existing) return next();

  const b = req.body;
  const complaintType = u.clean(b.type);
  const details = u.clean(b.details);
  const incidentDate = /^\d{4}-\d{2}-\d{2}$/.test(b.incident_date || '') ? b.incident_date : null;

  const resolvedComp = await resolveParty(b.complainant, b.complainant_resident_id);
  const resolvedResp = await resolveParty(b.respondent, b.respondent_resident_id);
  const complainant = resolvedComp.name;
  const respondent = resolvedResp.name;

  const rerenderEdit = async (errorMsg, duplicates = []) => {
    const distinctTypes = await db.q("SELECT DISTINCT trim(type) AS type FROM incidents WHERE coalesce(trim(type),'') <> '' ORDER BY 1 LIMIT 100");
    const typeSuggestions = [...new Set([...INCIDENT_TYPES, ...distinctTypes.map((r) => r.type)])];
    return res.status(400).render('incidents/edit', {
      title: `Edit ${existing.case_no}`,
      i: {
        ...existing,
        ...b,
        id,
        case_no: existing.case_no,
        complainant_resident_id: resolvedComp.resident ? resolvedComp.resident.id : '',
        respondent_resident_id: resolvedResp.resident ? resolvedResp.resident.id : '',
        notify_parties: !!b.notify_parties,
      },
      types: typeSuggestions,
      statuses: INCIDENT_STATUSES,
      residents: await residentOptions(),
      today: u.today(),
      LANGS: kpNotices.LANGS,
      CHANNELS: kpNotices.CHANNELS,
      defaultLang: await kpNotices.defaultLang(),
      duplicates,
      flash: errorMsg ? { type: 'danger', message: errorMsg } : null,
    });
  };

  if (!complaintType || !complainant || !details) {
    return rerenderEdit('Nature of complaint, complainant, and details are required.');
  }
  if (complaintType.length > 150) {
    return rerenderEdit('Nature of complaint must be 150 characters or fewer.');
  }

  if (b.confirm_duplicate !== '1') {
    const duplicates = await findDuplicateIncidents({
      complainant,
      complainantResidentId: resolvedComp.resident ? resolvedComp.resident.id : null,
      respondent,
      respondentResidentId: resolvedResp.resident ? resolvedResp.resident.id : null,
      incidentDate,
      type: complaintType,
      details,
      excludeId: id,
    });
    if (duplicates.length) {
      return rerenderEdit(
        `Possible duplicate blotter record detected (${duplicates.map((d) => d.case_no || '#' + d.id).join(', ')}). Review the matching case(s) below or check "Confirm & save anyway" to proceed.`,
        duplicates
      );
    }
  }

  const nextStatus = INCIDENT_STATUSES.includes(b.status) ? b.status : existing.status;
  const notifyChannel = b.notify_channel ? kpNotices.channelOk(b.notify_channel) : (existing.notify_channel || 'both');

  await db.upd('incidents', id, {
    type: complaintType,
    complainant,
    respondent,
    respondent_resident_id: resolvedResp.resident ? resolvedResp.resident.id : null,
    location: u.clean(b.location),
    incident_date: incidentDate,
    incident_time: u.clean(b.incident_time),
    details,
    status: nextStatus,
    updated_at: new Date(),
    ...(await partyFields(b, resolvedComp, resolvedResp)),
    ...(b.notify_parties_shown ? { notify_parties: !!b.notify_parties } : {}),
    notify_channel: notifyChannel,
  });
  if (nextStatus !== existing.status) {
    const fresh = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
    await kpNotices.send(fresh, existing.status === 'reported' ? 'filed' : 'status').catch((e) => console.error('KP notice: ' + e.message));
  }

  await db.ins('incident_logs', {
    incident_id: id,
    action: 'edited entry',
    note: `Updated case details${nextStatus !== existing.status ? ` (status: ${nextStatus})` : ''}`,
    username: req.user.username,
  });
  await u.audit(req, 'edited', 'incident', id, existing.case_no);
  u.flash(req, 'success', `Blotter entry ${existing.case_no} updated.`);
  res.redirect(`/incidents/${id}`);
});

router.post('/incidents/:id/delete', u.requireAdmin, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  await db.q('DELETE FROM incident_logs WHERE incident_id=$1', [id]);
  await db.q('DELETE FROM incidents WHERE id=$1', [id]);
  await u.audit(req, 'deleted', 'incident', id, `${inc.case_no || ''} ${inc.complainant || ''} vs ${inc.respondent || ''}`.trim());
  u.flash(req, 'success', `Blotter entry ${inc.case_no || '#' + id} deleted.`);
  res.redirect('/incidents');
});

router.get('/incidents/:id/print', async (req, res, next) => {
  if (!u.canPrintModule(req.user, 'incidents') && !u.canPrintModule(req.user, 'printing')) {
    return denyModule(req, res, '/incidents/' + req.params.id);
  }
  const id = u.toInt(req.params.id);
  const inc = await db.one(
    `SELECT i.*, bs.code AS statute_code, bs.title AS statute_title
     FROM incidents i LEFT JOIN blotter_statutes bs ON bs.id=i.statute_id WHERE i.id=$1`,
    [id]
  );
  if (!inc) return next();
  if (req.query.log === '1') {
    await db.ins('incident_logs', { incident_id: id, action: 'printed blotter extract', note: null, username: req.user.username });
    await u.audit(req, 'printed', 'incident', id, inc.case_no);
  }
  const logs = await db.q('SELECT * FROM incident_logs WHERE incident_id=$1 ORDER BY id', [id]);
  res.render('incidents/print', { title: 'Blotter entry ' + inc.case_no, inc, logs });
});

router.post('/incidents/:id/log-print', async (req, res, next) => {
  if (!u.canPrintModule(req.user, 'incidents') && !u.canPrintModule(req.user, 'printing')) {
    return res.status(403).json({ ok: false, error: u.MODULE_DENIED });
  }
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT id, case_no FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  await db.ins('incident_logs', { incident_id: id, action: 'printed blotter extract', note: null, username: req.user.username });
  await u.audit(req, 'printed', 'incident', id, inc.case_no);
  res.json({ ok: true });
});

// Lupon members and Barangay Tanods: residents picked from the records (used for the Pangkat, serving notices, KP forms).
router.get('/incidents/roster', async (req, res) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents');
  const kpp = require('../lib/kp-people');
  res.render('incidents/roster', { title: 'Lupon & Tanods', people: await kpp.roster(), ROLES: kpp.ROLES, residents: await residentOptions() });
});
router.post('/incidents/roster', async (req, res) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents');
  const kpp = require('../lib/kp-people');
  const rid = u.toInt(req.body.resident_id) || u.toInt(String(req.body.resident || '').split('#').pop());
  const role = kpp.ROLES[req.body.role] ? req.body.role : null;
  const r = rid ? await db.one("SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE id=$1 AND status <> 'archived'", [rid]) : null;
  if (!r || !role) { u.flash(req, 'danger', 'Choose a resident from the list and a role.'); return res.redirect('/incidents/roster'); }
  if (await db.one('SELECT id FROM kp_people WHERE resident_id=$1 AND role=$2', [r.id, role])) { u.flash(req, 'warning', `${u.fullName(r)} is already listed as ${kpp.ROLES[role]}.`); return res.redirect('/incidents/roster'); }
  await db.ins('kp_people', { resident_id: r.id, role });
  await u.audit(req, 'added to roster', 'resident', r.id, kpp.ROLES[role]);
  u.flash(req, 'success', `${u.fullName(r)} added as ${kpp.ROLES[role]}.`);
  res.redirect('/incidents/roster');
});
router.post('/incidents/roster/:pid/delete', async (req, res) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents');
  await db.q('DELETE FROM kp_people WHERE id=$1', [u.toInt(req.params.pid)]);
  u.flash(req, 'success', 'Removed from the list.');
  res.redirect('/incidents/roster');
});

// The Pangkat ng Tagapagkasundo for this case (chosen from the Lupon members); optionally send KP 11 to them.
router.post('/incidents/:id/pangkat', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents/' + req.params.id);
  const kpp = require('../lib/kp-people');
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  const lupon = new Set(kpp.byRole(await kpp.roster(), 'lupon', 'lupon_secretary').map((x) => x.resident_id));
  const pick = (v) => (lupon.has(u.toInt(v)) ? u.toInt(v) : null);
  const p = { chair: pick(req.body.chair), secretary: pick(req.body.secretary), member: pick(req.body.member) };
  const ids = [p.chair, p.secretary, p.member].filter(Boolean);
  if (new Set(ids).size !== ids.length) { u.flash(req, 'danger', 'Choose three different Lupon members.'); return res.redirect('/incidents/' + id + '#tab-pangkat'); }
  await db.upd('incidents', id, { pangkat: JSON.stringify(p) });
  const fresh = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  const names = await kpp.pangkatNames(fresh);
  await db.ins('incident_logs', { incident_id: id, action: 'Pangkat constituted', note: `Chairman: ${names.chair || '—'}; Secretary: ${names.secretary || '—'}; Member: ${names.member || '—'}`, username: req.user.username });
  let sent = '';
  if (req.body.notify) {
    const kpf = require('../lib/kp-forms-notices');
    const lang = kpNotices.langOk(inc.notice_lang) || await kpNotices.defaultLang();
    const { sms, email } = kpNotices.channelFlags(inc.notify_channel);
    const text = kpNotices.render((await kpf.texts(lang))['kp-11'].other, fresh, await u.getSettings(), lang);
    const notify = require('../lib/notify');
    let n = 0;
    for (const rid of ids) { const ways = await notify.person({ residentId: rid }, { text, subject: `Notice to Chosen Pangkat Member: case ${inc.case_no}`, kind: 'kp', ref: 'incident:' + id, sms, email, lang }); if (ways.length) n++; }
    sent = ` Notice to Chosen Pangkat Member sent to ${n} of ${ids.length}.`;
    await db.ins('incident_logs', { incident_id: id, action: 'notice: Notice to Chosen Pangkat Member', note: `Notified ${n} of ${ids.length} Pangkat member(s)`, username: req.user.username });
  }
  u.flash(req, 'success', 'Pangkat saved; KP forms now fill in their names.' + sent);
  res.redirect('/incidents/' + id + '#tab-pangkat');
});

// Give a notice to a Tanod (or whoever serves) and tell them it is ready to serve. It stays "to serve"
// until the officer's return is recorded.
router.post('/incidents/:id/assign', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents/' + req.params.id);
  const kpf = require('../lib/kp-forms-notices');
  const kpp = require('../lib/kp-people');
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  const f = kpf.FORMS[req.body.form];
  const server = (await kpp.roster()).find((x) => x.resident_id === u.toInt(req.body.server_id));
  if (!f || !f.serve || !server) { u.flash(req, 'danger', 'Choose the notice and who will serve it.'); return res.redirect('/incidents/' + id + '#tab-service'); }
  const to = ['complainant', 'respondent', 'other'].includes(req.body.served_to) ? req.body.served_to : (f.serveTo === 'complainant' ? 'complainant' : 'respondent');
  const toName = u.clean(req.body.served_to_name) || (to === 'complainant' ? inc.complainant : to === 'respondent' ? inc.respondent : '') || '';
  const row = await db.ins('kp_service', { incident_id: id, form: req.body.form, served_to: to, served_to_name: toName, status: 'pending', assigned_to: server.resident_id, assigned_at: new Date(), served_by: server.name, note: u.clean(req.body.note), created_by: req.user.id });
  // where to find them: the respondent's address on record / the case
  let address = '';
  if (to === 'respondent' && inc.respondent_resident_id) { const r = await db.one('SELECT address FROM residents WHERE id=$1', [inc.respondent_resident_id]); address = (r && r.address) || ''; }
  if (to === 'respondent' && !address) address = inc.respondent_address || '';
  if (to === 'complainant') address = inc.complainant_address || '';
  const formTitle = [f.code, f.name].filter(Boolean).join(' ');
  const lang = await kpNotices.defaultLang();
  const text = kpp.ASSIGN[lang].replace('{form}', formTitle).replace('{served_to}', toName || to).replace('{address}', address ? ` (${address})` : '').replace('{case_no}', inc.case_no || '#' + id);
  const ways = await require('../lib/notify').person({ residentId: server.resident_id }, { text, subject: `${formTitle} to serve: case ${inc.case_no}`, kind: 'kp', ref: 'incident:' + id, lang });
  await db.ins('incident_logs', { incident_id: id, action: `${formTitle} given to serve`, note: `${server.name} (${kpp.ROLES[server.role]}) to serve ${toName || to}; told by ${ways.length ? ways.join(', ') : 'nothing (no phone or email)'}`, username: req.user.username });
  await u.audit(req, 'assigned service', 'incident', id, `${formTitle} → ${server.name}`);
  u.flash(req, 'success', `${formTitle} given to ${server.name} to serve.` + (ways.length ? ` They were told by ${ways.join(' and ')}.` : ' They have no phone or email on record; tell them in person.'));
  res.redirect('/incidents/' + id + '#tab-service');
});

// Printable return of service (officer's return) for any served notice.
router.get('/incidents/:id/service/:sid/return', async (req, res, next) => {
  const kpf = require('../lib/kp-forms-notices');
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [u.toInt(req.params.id)]);
  const s = inc && await db.one('SELECT * FROM kp_service WHERE id=$1 AND incident_id=$2', [u.toInt(req.params.sid), inc.id]);
  if (!s) return next();
  res.render('incidents/service-return', { title: 'Officer\'s Return', inc, s, f: kpf.FORMS[s.form] || { code: s.form, name: '' }, HOW: kpf.HOW, bare: true, esigs: await require('../lib/signatures').byName() });
});

// Language and notification channel of this case's notices, changed from the case page.
router.post('/incidents/:id/lang', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents/' + req.params.id);
  const id = u.toInt(req.params.id);
  if (!(await db.one('SELECT id FROM incidents WHERE id=$1', [id]))) return next();
  const patch = {};
  if (req.body.notice_lang !== undefined) patch.notice_lang = kpNotices.langOk(req.body.notice_lang);
  if (req.body.notify_channel !== undefined) patch.notify_channel = kpNotices.channelOk(req.body.notify_channel);
  await db.upd('incidents', id, patch);
  u.flash(req, 'success', 'Notice preferences updated for this case.');
  res.redirect('/incidents/' + id + (String(req.body.back || '').startsWith('#tab-') ? req.body.back : ''));
});

// Notice for one KP form (only the people that form concerns): texts edited on the case page, then sent.
router.post('/incidents/:id/kp-notice', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents/' + req.params.id);
  const kpf = require('../lib/kp-forms-notices');
  const id = u.toInt(req.params.id);
  let inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  const f = kpf.FORMS[req.body.form];
  if (!f) { u.flash(req, 'danger', 'Choose the KP form first.'); return res.redirect('/incidents/' + id + '#kpNotice'); }
  // a hearing date on the form becomes the case's hearing schedule
  if (f.hearing && /^\d{4}-\d{2}-\d{2}$/.test(req.body.hearing_date || '')) {
    const time = /^\d{2}:\d{2}$/.test(req.body.hearing_time || '') ? req.body.hearing_time : (inc.hearing_time || '09:00');
    if (inc.hearing_date !== req.body.hearing_date || inc.hearing_time !== time) {
      await db.upd('incidents', id, { hearing_date: req.body.hearing_date, hearing_time: time, hearing_venue: inc.hearing_venue || 'Barangay Hall' });
      await db.ins('incident_logs', { incident_id: id, action: 'hearing scheduled', note: `${u.fmtDate(req.body.hearing_date)} ${time} (${f.code})`, username: req.user.username });
      inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
    }
  }
  const who = await kpNotices.parties(inc);
  const notify = require('../lib/notify');
  const settings = await u.getSettings();
  // the language and channel chosen when sending (or the case's)
  const lang = kpNotices.langOk(req.body.lang) || kpNotices.langOk(inc.notice_lang) || await kpNotices.defaultLang();
  const channel = kpNotices.channelOk(req.body.channel || inc.notify_channel);
  const { sms, email } = kpNotices.channelFlags(channel);
  const parts = [];
  const formTitle = [f.code, f.name].filter(Boolean).join(' ');
  // the form's addressees, plus the other party when "also inform" was ticked
  for (const side of [...f.who, ...kpf.informOf(f)]) {
    if (!req.body['send_' + side]) continue;
    const text = String(req.body['text_' + side] || '').trim().slice(0, 600);
    if (!text) continue;
    const message = kpNotices.render(text, inc, settings, lang);
    const subject = `${formTitle}: case ${inc.case_no}`;
    if (side === 'other') {
      const numbers = String(req.body.other_contacts || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
      const rids = [...new Set([].concat(req.body.other_residents || []).map(u.toInt).filter(Boolean))].slice(0, 20);
      let n = 0;
      for (const rid of rids) {
        const ways = await notify.person({ residentId: rid }, { text: message, subject, kind: 'kp', ref: 'incident:' + id, sms, email, lang });
        if (ways.length) n++;
      }
      for (const c of numbers) {
        const ways = await notify.person(c.includes('@') ? { email: c } : { phone: c }, { text: message, subject, kind: 'kp', ref: 'incident:' + id, sms, email, portal: false, lang });
        if (ways.length) n++;
      }
      parts.push(`${f.otherLabel || 'others'} (${n} of ${numbers.length + rids.length})`);
    } else {
      const p = who[side];
      if (!p.residentId && !p.phone && !p.email) { parts.push(`${side} (no phone or email on record)`); continue; }
      const ways = await notify.person(p, { text: message, subject, kind: 'kp', ref: 'incident:' + id, sms, email, lang });
      parts.push(`${side}${f.who.includes(side) ? '' : ' (for information)'} (${ways.length ? ways.join(', ') : 'not sent'})`);
    }
  }
  const line = parts.length ? `Notified ${parts.join('; ')} [${kpNotices.CHANNELS[channel]}]` : 'Nobody was ticked';
  await db.ins('incident_logs', { incident_id: id, action: `notice: ${formTitle}`, note: line, username: req.user.username });
  await u.audit(req, 'sent KP notice', 'incident', id, `${formTitle} ${line}`);
  u.flash(req, parts.length ? 'success' : 'warning', `${formTitle}: ${line}.`);
  res.redirect('/incidents/' + id + '#kpNotice');
});

// Service of a KP notice (officer's return): who received it, when and how. The complainant (and the person
// it was for, when someone else received it) is told.
router.post('/incidents/:id/service', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents/' + req.params.id);
  const kpf = require('../lib/kp-forms-notices');
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  const b = req.body;
  const f = kpf.FORMS[b.form];
  if (!f || !f.serve) { u.flash(req, 'danger', 'Choose the notice that was served.'); return res.redirect('/incidents/' + id + '#service'); }
  if (!kpf.HOW[b.how]) { u.flash(req, 'danger', 'Choose how it was served.'); return res.redirect('/incidents/' + id + '#service'); }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.served_date || '') ? b.served_date : u.today();
  const to = ['complainant', 'respondent', 'other'].includes(b.served_to) ? b.served_to : 'respondent';
  const toName = u.clean(b.served_to_name) || (to === 'complainant' ? inc.complainant : to === 'respondent' ? inc.respondent : '') || '';
  const fields = {
    form: b.form, served_to: to, served_to_name: toName, served_date: date, served_time: u.clean(b.served_time),
    how: b.how, received_by: u.clean(b.received_by) || (b.how === 'personal' ? toName : null), relation: u.clean(b.relation),
    served_by: u.clean(b.served_by) || req.user.full_name || req.user.username, note: u.clean(b.note), status: b.how === 'not_found' ? 'pending' : 'done',
  };
  // completing a notice that was given to a Tanod to serve
  const pending = u.toInt(b.service_id) ? await db.one("SELECT id FROM kp_service WHERE id=$1 AND incident_id=$2 AND status='pending'", [u.toInt(b.service_id), id]) : null;
  const row = pending ? await db.upd('kp_service', pending.id, fields) : await db.ins('kp_service', { incident_id: id, ...fields, created_by: req.user.id });
  const formTitle = [f.code, f.name].filter(Boolean).join(' ');
  const how = kpf.HOW[b.how];
  await db.ins('incident_logs', { incident_id: id, action: `served ${formTitle}`, note: `${toName || to}: ${how}${row.received_by ? ' — received by ' + row.received_by + (row.relation ? ' (' + row.relation + ')' : '') : ''} on ${u.fmtDate(date)}${row.served_time ? ' ' + row.served_time : ''}; served by ${row.served_by}`, username: req.user.username });
  await u.audit(req, 'recorded service', 'incident', id, `${formTitle} ${how}`);
  let sent = '';
  if (b.notify) {
    const lang = kpNotices.langOk(inc.notice_lang) || await kpNotices.defaultLang();
    const { sms, email } = kpNotices.channelFlags(inc.notify_channel);
    const T = kpf.SERVICE[lang] || kpf.SERVICE.en;
    const kind = b.how === 'refused' ? 'refused' : b.how === 'not_found' ? 'not_found' : 'served';
    const fill = (s) => s.replace('{form}', formTitle).replace('{served_to}', toName || to).replace('{case_no}', inc.case_no || '#' + id)
      .replace('{served_date}', u.fmtDate(date)).replace('{received}', row.received_by && kind === 'served' ? T.received.replace('{received_by}', row.received_by + (row.relation ? ` (${row.relation})` : '')) : '');
    const text = fill(T[kind]);
    const who = await kpNotices.parties(inc);
    const notify = require('../lib/notify');
    const told = [];
    if (to !== 'complainant') {
      const ways = (who.complainant.residentId || who.complainant.phone || who.complainant.email) ? await notify.person(who.complainant, { text, subject: `${formTitle}: case ${inc.case_no}`, kind: 'kp', ref: 'incident:' + id, sms, email, lang }) : [];
      told.push(`complainant (${ways.length ? ways.join(', ') : 'no contact'})`);
    }
    if ((b.how === 'substituted' || b.how === 'posted') && to !== 'other') {
      const p = who[to];
      const ways = (p.residentId || p.phone || p.email) ? await notify.person(p, { text, subject: `${formTitle}: case ${inc.case_no}`, kind: 'kp', ref: 'incident:' + id, sms, email, lang }) : [];
      told.push(`${to} (${ways.length ? ways.join(', ') : 'no contact'})`);
    }
    if (told.length) {
      sent = `Told ${told.join('; ')}`;
      await db.ins('incident_logs', { incident_id: id, action: `notice: ${formTitle} service`, note: sent, username: 'system' });
    }
  }
  u.flash(req, 'success', `${formTitle} service recorded: ${how}.` + (sent ? ' ' + sent + '.' : ''));
  res.redirect('/incidents/' + id + '#service');
});
router.post('/incidents/:id/service/:sid/delete', async (req, res) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents/' + req.params.id);
  await db.q('DELETE FROM kp_service WHERE id=$1 AND incident_id=$2', [u.toInt(req.params.sid), u.toInt(req.params.id)]);
  await u.audit(req, 'deleted service record', 'incident', u.toInt(req.params.id), `#${req.params.sid}`);
  u.flash(req, 'success', 'Service record removed.');
  res.redirect('/incidents/' + u.toInt(req.params.id) + '#service');
});

// Set or move the hearing: saved on the case, logged, and both parties are notified (each with its own text).
router.post('/incidents/:id/hearing', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents/' + req.params.id);
  const id = u.toInt(req.params.id);
  const inc = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
  if (!inc) return next();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.hearing_date || '') ? req.body.hearing_date : null;
  if (!date) { u.flash(req, 'danger', 'Choose the hearing date.'); return res.redirect('/incidents/' + id + '#hearing'); }
  const time = /^\d{2}:\d{2}$/.test(req.body.hearing_time || '') ? req.body.hearing_time : '09:00';
  const venue = u.clean(req.body.hearing_venue) || 'Barangay Hall';
  const moved = inc.hearing_date && (inc.hearing_date !== date || inc.hearing_time !== time);
  await db.upd('incidents', id, { hearing_date: date, hearing_time: time, hearing_venue: venue });
  await db.ins('incident_logs', { incident_id: id, action: moved ? 'hearing moved' : 'hearing scheduled', note: `${u.fmtDate(date)} ${time}, ${venue}${u.clean(req.body.note) ? ' — ' + u.clean(req.body.note) : ''}`, username: req.user.username });
  await u.audit(req, moved ? 'moved hearing' : 'scheduled hearing', 'incident', id, `${inc.case_no} ${date} ${time}`);
  let sent = '';
  if ([].concat(req.body.notify || []).includes('1')) {
    const fresh = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
    if (req.body.notify_channel) fresh.notify_channel = kpNotices.channelOk(req.body.notify_channel);
    sent = await kpNotices.send(fresh, 'hearing').catch((e) => { console.error('KP notice: ' + e.message); return ''; });
  }
  u.flash(req, 'success', `Hearing ${moved ? 'moved to' : 'set for'} ${u.fmtDate(date)} at ${time}.` + (sent ? ' ' + sent + '.' : ''));
  res.redirect('/incidents/' + id);
});

// Notice texts for the complainant and the respondent, per language (admin).
router.get('/incidents/notices', u.requireAdmin, async (req, res) => {
  const lang = kpNotices.langOk(req.query.lang) || await kpNotices.defaultLang();
  const all = await kpNotices.templates();
  const sample = { id: 0, case_no: 'CASE-2026-0001', type: 'Noise / disturbance', complainant: 'Juan Dela Cruz', respondent: 'Pedro Santos', hearing_date: u.today(), hearing_time: '14:00', hearing_venue: 'Barangay Hall', status: 'under mediation' };
  const settings = await u.getSettings();
  const preview = Object.fromEntries(kpNotices.KEYS.map((k) => [k, kpNotices.render(all[lang][k], sample, settings, lang, k.startsWith('status') ? '' : '')]));
  const kpf = require('../lib/kp-forms-notices');
  res.render('incidents/notices', {
    kpForms: kpf.FORMS, kpFormTexts: await kpf.texts(lang), kpFormDefaults: kpf.DEFAULTS[lang] || kpf.DEFAULTS.en,
    title: 'Blotter notice texts', t: all[lang], lang, LANGS: kpNotices.LANGS, EVENTS: kpNotices.EVENTS,
    on: await kpNotices.enabled(), defaultLang: await kpNotices.defaultLang(), preview,
    prefix: settings.sms_prefix !== undefined && settings.sms_prefix !== null && settings.sms_prefix !== '' ? settings.sms_prefix : `Brgy ${settings.barangay || ''}:`,
  });
});
router.post('/incidents/notices', u.requireAdmin, async (req, res) => {
  const put = (k, v) => db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [k, v]);
  const lang = kpNotices.langOk(req.body.lang) || 'en';
  for (const k of kpNotices.KEYS) {
    const v = String(req.body[k] || '').trim().slice(0, 600);
    await put(`kp_msg_${lang}_${k}`, req.body.reset || v === kpNotices.DEFAULTS[lang][k] ? '' : v);
    if (lang === 'fil') await put('kp_msg_' + k, ''); // older single-language setting
  }
  // per-form texts: fields named form__<kp-n>__<who>
  const kpf = require('../lib/kp-forms-notices');
  for (const [form, f] of Object.entries(kpf.FORMS)) {
    for (const w of f.who) {
      const field = `form__${form}__${w}`;
      if (req.body[field] === undefined && !req.body.reset) continue;
      const v = String(req.body[field] || '').trim().slice(0, 600);
      const std = (kpf.DEFAULTS[lang] && kpf.DEFAULTS[lang][form] && kpf.DEFAULTS[lang][form][w]) || '';
      await put(`kp_form_${lang}_${form}_${w}`, req.body.reset || v === std ? '' : v);
    }
  }
  await put('kp_notify', req.body.kp_notify ? '1' : '0');
  if (kpNotices.langOk(req.body.default_lang)) await put('kp_lang', req.body.default_lang);
  if (u.clearSettingsCache) u.clearSettingsCache();
  await u.audit(req, 'updated', 'settings', null, `Blotter notice texts (${kpNotices.LANGS[lang]})`);
  u.flash(req, 'success', req.body.reset ? `${kpNotices.LANGS[lang]} notices set back to the standard wording.` : `${kpNotices.LANGS[lang]} notice texts saved.`);
  res.redirect('/incidents/notices?lang=' + lang);
});

router.post('/incidents/:id/update', async (req, res, next) => {
  if (!u.canEditModule(req.user, 'incidents')) return denyModule(req, res, '/incidents/' + req.params.id);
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
  // Notices: a status change always; a note only when "also notify" is ticked. (A report sent through the
  // portal is told to the respondent only once staff accept it.)
  let sent = '';
  if (status !== inc.status || req.body.notify_note) {
    const fresh = await db.one('SELECT * FROM incidents WHERE id=$1', [id]);
    if (req.body.notify_channel) fresh.notify_channel = kpNotices.channelOk(req.body.notify_channel);
    const event = inc.status === 'reported' && status !== 'reported' && status !== 'dismissed' ? 'filed' : 'status';
    const msgNote = req.body.notify_note ? [note, resolution && 'Resolution: ' + resolution].filter(Boolean).join(' ') : (resolution ? 'Resolution: ' + resolution : '');
    sent = await kpNotices.send(fresh, event, { note: msgNote }).catch((e) => { console.error('KP notice: ' + e.message); return ''; });
  }
  u.flash(req, 'success', 'Incident updated.' + (sent ? ' ' + sent + '.' : ''));
  res.redirect('/incidents/' + id);
});

module.exports = router;
