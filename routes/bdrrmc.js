const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const sms = require('../lib/sms');
let bdrrmcReady = false;

async function ensureBdrrmcTables() {
  if (bdrrmcReady) return;
  await db.q(`CREATE TABLE IF NOT EXISTS disaster_events (
    id SERIAL PRIMARY KEY, title TEXT NOT NULL, alert_level TEXT NOT NULL DEFAULT 'Signal / Advisory',
    evacuation_center TEXT NOT NULL DEFAULT 'Mandaug Elementary School', status TEXT NOT NULL DEFAULT 'active',
    notes TEXT, created_by INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), closed_at TIMESTAMPTZ
  )`);
  await db.q(`CREATE TABLE IF NOT EXISTS disaster_evacuations (
    id SERIAL PRIMARY KEY, disaster_id INT NOT NULL REFERENCES disaster_events(id) ON DELETE CASCADE,
    resident_id INT REFERENCES residents(id) ON DELETE SET NULL, full_name TEXT NOT NULL, sitio_name TEXT,
    household_no TEXT, vulnerability_tags TEXT, headcount INT NOT NULL DEFAULT 1,
    evacuation_center TEXT NOT NULL DEFAULT 'Mandaug Elementary School',
    checked_in_by INT REFERENCES users(id), checked_in_at TIMESTAMPTZ NOT NULL DEFAULT now(), checked_out_at TIMESTAMPTZ
  )`);
  await db.q(`DO $$ BEGIN ALTER TABLE residents ADD COLUMN IF NOT EXISTS is_pregnant BOOLEAN NOT NULL DEFAULT false; EXCEPTION WHEN undefined_table THEN NULL; END $$;`);
  bdrrmcReady = true;
}
router.use(async (req, res, next) => { await ensureBdrrmcTables(); next(); });
async function queryVulnerableRoster(sitioId) {
  const params = [], sitioClause = sitioId ? (params.push(sitioId), 'AND r.sitio_id = $1') : '';
  const rows = await db.q(`
    SELECT r.id, r.first_name, r.middle_name, r.last_name, r.suffix, r.birthdate, r.sex, r.phone, r.address,
           r.is_pwd, COALESCE(r.is_pregnant, false) AS is_pregnant, r.barangay_id_no, r.extra,
           COALESCE(s.name, r.purok, 'Unassigned') AS sitio_name, h.household_no,
           CASE WHEN r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, r.birthdate::date))::int ELSE NULL END AS age
    FROM residents r LEFT JOIN sitios s ON s.id = r.sitio_id LEFT JOIN households h ON h.id = r.household_id
    WHERE r.status = 'active' ${sitioClause}
      AND (COALESCE(r.is_pwd, false) = true OR COALESCE(r.is_pregnant, false) = true
        OR r.extra::text ILIKE '%"pregnant"%true%' OR r.extra::text ILIKE '%"pregnant":"yes"%'
        OR (r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' AND (EXTRACT(YEAR FROM AGE(CURRENT_DATE, r.birthdate::date)) >= 60 OR EXTRACT(YEAR FROM AGE(CURRENT_DATE, r.birthdate::date)) <= 2)))
    ORDER BY sitio_name ASC, h.household_no NULLS LAST, r.last_name ASC, r.first_name ASC
  `, params);
  return rows.map((r) => {
    const tags = [], ex = JSON.stringify(r.extra || {}).toLowerCase();
    if (r.age !== null && r.age >= 60) tags.push('Senior Citizen');
    if (r.is_pwd) tags.push('PWD');
    if (r.is_pregnant || ex.includes('"pregnant":true') || ex.includes('"pregnant":"yes"')) tags.push('Pregnant');
    if (r.age !== null && r.age <= 2) tags.push('Infant / Toddler (≤2)');
    return { ...r, name: u.fullName(r), tags };
  });
}
router.get('/bdrrmc', async (req, res) => {
  const sitioId = u.toInt(req.query.sitio_id) || 0;
  const [sitios, roster, activeDisaster] = await Promise.all([
    db.q('SELECT id, name FROM sitios ORDER BY name'),
    queryVulnerableRoster(sitioId),
    db.one("SELECT * FROM disaster_events WHERE status='active' ORDER BY id DESC LIMIT 1"),
  ]);
  const summary = {
    total: roster.length,
    seniors: roster.filter((r) => r.tags.includes('Senior Citizen')).length,
    pwds: roster.filter((r) => r.tags.includes('PWD')).length,
    pregnant: roster.filter((r) => r.tags.includes('Pregnant')).length,
    infants: roster.filter((r) => r.tags.includes('Infant / Toddler (≤2)')).length,
    households: new Set(roster.map((r) => r.household_no).filter(Boolean)).size,
  };
  res.render('bdrrmc/index', { title: 'BDRRMC Vulnerability & Evacuation', sitios, sitioId, roster, summary, activeDisaster });
});
router.get('/bdrrmc/print', async (req, res) => {
  const sitioId = u.toInt(req.query.sitio_id) || 0;
  const sitio = sitioId ? await db.one('SELECT id, name FROM sitios WHERE id=$1', [sitioId]) : null;
  res.render('bdrrmc/print', { title: `Priority Rescue Roster${sitio ? ' - ' + sitio.name : ''}`, sitio, roster: await queryVulnerableRoster(sitioId), today: u.today() });
});

router.post('/bdrrmc/sms-alert', async (req, res) => {
  const sitioId = u.toInt(req.body.sitio_id) || 0, message = u.clean(req.body.message, 480);
  if (!message) { u.flash(req, 'danger', 'Enter an advisory message.'); return res.redirect('/bdrrmc' + (sitioId ? `?sitio_id=${sitioId}` : '')); }
  const phones = [...new Set((await queryVulnerableRoster(sitioId)).map((r) => r.phone).filter(Boolean))];
  if (!phones.length) { u.flash(req, 'warning', 'No mobile numbers found for this filter.'); return res.redirect('/bdrrmc' + (sitioId ? `?sitio_id=${sitioId}` : '')); }
  await sms.queue({ numbers: phones, body: message, createdBy: req.user.id });
  u.flash(req, 'success', `Emergency SMS queued for ${phones.length} vulnerable contact(s).`);
  res.redirect('/bdrrmc' + (sitioId ? `?sitio_id=${sitioId}` : ''));
});
router.get('/bdrrmc/evacuation', async (req, res) => {
  let activeDisaster = await db.one("SELECT * FROM disaster_events WHERE status='active' ORDER BY id DESC LIMIT 1");
  if (!activeDisaster) activeDisaster = await db.ins('disaster_events', { title: 'BDRRMC Evacuation Operations', alert_level: 'Active Monitoring', evacuation_center: 'Mandaug Elementary School', status: 'active', created_by: req.user.id });
  const evacuees = await db.q('SELECT e.*, r.barangay_id_no, r.phone FROM disaster_evacuations e LEFT JOIN residents r ON r.id=e.resident_id WHERE e.disaster_id=$1 AND e.checked_out_at IS NULL ORDER BY e.id DESC', [activeDisaster.id]);
  const bySitioMap = new Map(), familiesSet = new Set();
  let totalHeadcount = 0, vulnerableCount = 0;
  for (const ev of evacuees) {
    const sitio = ev.sitio_name || 'Unassigned', hc = Number(ev.headcount || 1), famKey = ev.household_no ? `${sitio}::${ev.household_no}` : `IND-${ev.id}`;
    totalHeadcount += hc; if (ev.vulnerability_tags) vulnerableCount++; familiesSet.add(famKey);
    if (!bySitioMap.has(sitio)) bySitioMap.set(sitio, { sitio, evacuees: 0, families: new Set(), vulnerable: 0 });
    const entry = bySitioMap.get(sitio); entry.evacuees += hc; entry.families.add(famKey); if (ev.vulnerability_tags) entry.vulnerable++;
  }
  const sitioStats = [...bySitioMap.values()].map((s) => ({ sitio: s.sitio, evacuees: s.evacuees, families: s.families.size, vulnerable: s.vulnerable, reliefPacks: s.families.size })).sort((a, b) => b.evacuees - a.evacuees);
  const [sitios, rosterList] = await Promise.all([
    db.q('SELECT id, name FROM sitios ORDER BY name'),
    db.q("SELECT r.id, r.first_name, r.middle_name, r.last_name, r.suffix, r.barangay_id_no, r.is_pwd, COALESCE(r.is_pregnant,false) AS is_pregnant, COALESCE(s.name,r.purok,'Unassigned') AS sitio_name, h.household_no, CASE WHEN r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, r.birthdate::date))::int ELSE NULL END AS age FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id LEFT JOIN households h ON h.id=r.household_id WHERE r.status='active' ORDER BY r.last_name ASC, r.first_name ASC LIMIT 5000"),
  ]);
  const residentsJson = rosterList.map((r) => {
    const tags = [];
    if (r.age !== null && r.age >= 60) tags.push('Senior');
    if (r.is_pwd) tags.push('PWD');
    if (r.is_pregnant) tags.push('Pregnant');
    if (r.age !== null && r.age <= 2) tags.push('Infant');
    return { id: r.id, name: u.fullName(r), label: [r.last_name, r.first_name].filter(Boolean).join(', ') + (r.suffix ? ' ' + r.suffix : ''), bid: r.barangay_id_no || '', sitio: r.sitio_name, hh: r.household_no || '', tags };
  });
  res.render('bdrrmc/evacuation', { title: 'Evacuation Center QR Check-In', sitios, residentsJson, activeDisaster, evacuees, sitioStats, totals: { evacuees: totalHeadcount, families: familiesSet.size, vulnerable: vulnerableCount, reliefPacks: familiesSet.size } });
});
router.post('/bdrrmc/evacuation/checkin', async (req, res) => {
  const active = await db.one("SELECT * FROM disaster_events WHERE status='active' ORDER BY id DESC LIMIT 1");
  if (!active) return res.redirect('/bdrrmc/evacuation');
  let raw = u.clean(req.body.code, 300);
  const resId = u.toInt(req.body.resident_id) || 0;
  const center = u.clean(req.body.evacuation_center, 140) || active.evacuation_center || 'Mandaug Elementary School';
  const headcount = Math.max(1, Math.min(30, u.toInt(req.body.headcount) || 1));
  if (!raw && !resId) { u.flash(req, 'danger', 'Scan a QR ID, pick a resident, or enter a visitor name.'); return res.redirect('/bdrrmc/evacuation'); }
  const m = raw.match(/[?&]no=([^&]+)/i) || raw.match(/\/verify\/([^/?#]+)/i);
  if (m) { try { raw = decodeURIComponent(m[1]).trim(); } catch (_) { raw = m[1].trim(); } }
  const idTag = raw.match(/#(\d+)$/);
  const lookupId = resId || (idTag ? u.toInt(idTag[1]) : 0);
  const cleanName = raw.replace(/\s*#\d+$/, '').trim();
  const resident = lookupId
    ? await db.one("SELECT r.*, COALESCE(s.name,r.purok,'Unassigned') AS sitio_name, h.household_no, CASE WHEN r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, r.birthdate::date))::int ELSE NULL END AS age FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id LEFT JOIN households h ON h.id=r.household_id WHERE r.id=$1", [lookupId])
    : await db.one("SELECT r.*, COALESCE(s.name,r.purok,'Unassigned') AS sitio_name, h.household_no, CASE WHEN r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, r.birthdate::date))::int ELSE NULL END AS age FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id LEFT JOIN households h ON h.id=r.household_id WHERE r.status='active' AND (lower(COALESCE(r.barangay_id_no,''))=lower($1) OR lower(r.first_name||' '||r.last_name)=lower($1) OR lower(r.last_name||', '||r.first_name)=lower($1)) LIMIT 1", [cleanName]);
  if (resident) {
    if (await db.one('SELECT id FROM disaster_evacuations WHERE disaster_id=$1 AND resident_id=$2 AND checked_out_at IS NULL', [active.id, resident.id])) {
      u.flash(req, 'warning', u.fullName(resident) + ' is already checked in.'); return res.redirect('/bdrrmc/evacuation');
    }
    const tags = [];
    if (resident.age !== null && resident.age >= 60) tags.push('Senior');
    if (resident.is_pwd) tags.push('PWD');
    if (resident.is_pregnant) tags.push('Pregnant');
    if (resident.age !== null && resident.age <= 2) tags.push('Infant');
    await db.ins('disaster_evacuations', { disaster_id: active.id, resident_id: resident.id, full_name: u.fullName(resident), sitio_name: resident.sitio_name, household_no: resident.household_no || null, vulnerability_tags: tags.join(', ') || null, headcount, evacuation_center: center, checked_in_by: req.user.id });
    u.flash(req, 'success', `Checked in resident: ${u.fullName(resident)} (${resident.sitio_name}).`);
  }
  else {
    const vTags = [].concat(req.body.visitor_tags || []).map((t) => u.clean(t, 30)).filter(Boolean).join(', ') || null;
    const sitio = u.clean(req.body.sitio_name, 80) || 'Visitor / Walk-in';
    await db.ins('disaster_evacuations', { disaster_id: active.id, full_name: cleanName, sitio_name: sitio, vulnerability_tags: vTags, headcount, evacuation_center: center, checked_in_by: req.user.id });
    u.flash(req, 'info', `Checked in walk-in/visitor: ${cleanName} (${sitio}, ${headcount} pax).`);
  }
  res.redirect('/bdrrmc/evacuation');
});
router.post('/bdrrmc/evacuation/:id/checkout', async (req, res) => {
  await db.q('UPDATE disaster_evacuations SET checked_out_at = NOW() WHERE id=$1', [u.toInt(req.params.id)]);
  u.flash(req, 'success', 'Evacuee checked out.'); res.redirect('/bdrrmc/evacuation');
});
router.get('/bdrrmc/evacuation/print', async (req, res) => {
  const activeDisaster = await db.one("SELECT * FROM disaster_events WHERE status='active' ORDER BY id DESC LIMIT 1");
  let evacuees = activeDisaster
    ? await db.q('SELECT e.*, r.barangay_id_no, r.phone FROM disaster_evacuations e LEFT JOIN residents r ON r.id=e.resident_id WHERE e.disaster_id=$1 AND e.checked_out_at IS NULL ORDER BY e.id ASC', [activeDisaster.id])
    : [];
  const scope = u.clean(req.query.scope, 30) || 'all';
  const sitioFilter = u.clean(req.query.sitio, 80);
  const sortBy = u.clean(req.query.sort, 30) || 'sitio';
  const customTitle = u.clean(req.query.title, 140) || 'BDRRMC EVACUATION CENTER MASTER LOG';
  if (scope === 'vulnerable') evacuees = evacuees.filter((e) => Boolean(e.vulnerability_tags));
  else if (scope === 'residents') evacuees = evacuees.filter((e) => Boolean(e.resident_id));
  else if (scope === 'visitors') evacuees = evacuees.filter((e) => !e.resident_id);
  if (sitioFilter) evacuees = evacuees.filter((e) => (e.sitio_name || '') === sitioFilter);
  if (sortBy === 'sitio') evacuees.sort((a, b) => (a.sitio_name || '').localeCompare(b.sitio_name || '') || a.full_name.localeCompare(b.full_name));
  else if (sortBy === 'vulnerable') evacuees.sort((a, b) => (b.vulnerability_tags ? 1 : 0) - (a.vulnerability_tags ? 1 : 0) || (a.sitio_name || '').localeCompare(b.sitio_name || ''));
  const cols = [].concat(req.query.cols || ['sitio', 'type', 'tags', 'count', 'center', 'relief', 'sign']);
  const totalHeadcount = evacuees.reduce((sum, e) => sum + Number(e.headcount || 1), 0);
  res.render('bdrrmc/evacuation-print', { title: customTitle, customTitle, activeDisaster, evacuees, scope, sitioFilter, sortBy, cols, totalHeadcount, today: u.today() });
});
module.exports = router;
