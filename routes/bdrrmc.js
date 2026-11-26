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
           CASE WHEN r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN EXTRACT(YEAR FROM AGE((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date, r.birthdate::date))::int ELSE NULL END AS age
    FROM residents r LEFT JOIN sitios s ON s.id = r.sitio_id LEFT JOIN households h ON h.id = r.household_id
    WHERE r.status = 'active' ${sitioClause}
      AND (COALESCE(r.is_pwd, false) = true OR COALESCE(r.is_pregnant, false) = true
        OR r.extra::text ILIKE '%"pregnant"%true%' OR r.extra::text ILIKE '%"pregnant":"yes"%'
        OR (r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' AND (EXTRACT(YEAR FROM AGE((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date, r.birthdate::date)) >= 60 OR EXTRACT(YEAR FROM AGE((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date, r.birthdate::date)) <= 2)))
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
const EVAC_COLS = 'ALTER TABLE disaster_evacuations ADD COLUMN IF NOT EXISTS household_id INT, ADD COLUMN IF NOT EXISTS family_hh_no TEXT, ADD COLUMN IF NOT EXISTS is_visitor BOOLEAN DEFAULT false; ALTER TABLE residents ADD COLUMN IF NOT EXISTS relationship_to_head TEXT;';
const EVAC_RES = "SELECT r.*, COALESCE(s.name,r.purok,'Unassigned') AS sitio_name, h.household_no, h.head_name, COALESCE(f.family_hh_no,h.household_no) AS fam_no, CASE WHEN r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN EXTRACT(YEAR FROM AGE((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date, r.birthdate::date))::int ELSE NULL END AS age FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id LEFT JOIN households h ON h.id=r.household_id LEFT JOIN families f ON f.id=r.family_id";
function getTags(r) { const t = []; if (r.age !== null && r.age >= 60) t.push('Senior'); if (r.is_pwd) t.push('PWD'); if (r.is_pregnant) t.push('Pregnant'); if (r.age !== null && r.age <= 2) t.push('Infant'); return t; }
router.get('/bdrrmc/evacuation', async (req, res) => {
  await db.q(EVAC_COLS);
  let activeDisaster = await db.one("SELECT * FROM disaster_events WHERE status='active' ORDER BY id DESC LIMIT 1");
  if (!activeDisaster) activeDisaster = await db.ins('disaster_events', { title: 'BDRRMC Evacuation Operations', alert_level: 'Active Monitoring', evacuation_center: 'Mandaug Elementary School', status: 'active', created_by: req.user.id });
  const [evacuees, sitios, rosterList, hhRows] = await Promise.all([
    db.q('SELECT e.*, r.barangay_id_no, r.phone, r.relationship_to_head FROM disaster_evacuations e LEFT JOIN residents r ON r.id=e.resident_id WHERE e.disaster_id=$1 AND e.checked_out_at IS NULL ORDER BY e.id DESC', [activeDisaster.id]),
    db.q('SELECT id, name FROM sitios ORDER BY name'),
    db.q(EVAC_RES + " WHERE r.status='active' ORDER BY r.last_name ASC, r.first_name ASC LIMIT 5000"),
    db.q("SELECT h.id, h.household_no, h.head_name, COALESCE(s.name,'Unassigned') AS sitio_name FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id ORDER BY h.household_no ASC"),
  ]);
  const evacResIds = new Set(evacuees.map((e) => Number(e.resident_id)).filter(Boolean));
  const residentsJson = rosterList.map((r) => { const isHead = /head/i.test(r.relationship_to_head || '') || (r.head_name && u.fullName(r).toLowerCase().includes(r.head_name.toLowerCase())); return { id: r.id, name: u.fullName(r), label: [r.last_name, r.first_name].filter(Boolean).join(', ') + (r.suffix ? ' ' + r.suffix : ''), bid: r.barangay_id_no || '', sitio: r.sitio_name, hhId: r.household_id || null, hh: r.household_no || '', famNo: r.fam_no || r.household_no || '', rel: r.relationship_to_head || (isHead ? 'Head' : 'Member'), isHead, evacuated: evacResIds.has(Number(r.id)), tags: getTags(r) }; });
  const bySitioMap = new Map(), familiesSet = new Set(), hhTracker = new Map();
  for (const h of hhRows) hhTracker.set(Number(h.id), { id: h.id, hhNo: h.household_no, headName: h.head_name || 'Unassigned Head', sitio: h.sitio_name, members: [], evacuatedMembers: [], missingMembers: [], visitors: [] });
  for (const r of residentsJson) { if (r.hhId && hhTracker.has(Number(r.hhId))) { const ht = hhTracker.get(Number(r.hhId)); ht.members.push(r); if (r.evacuated) ht.evacuatedMembers.push(r); else ht.missingMembers.push(r); if (r.isHead && (!ht.headName || ht.headName === 'Unassigned Head')) ht.headName = r.name; } }
  let totalHeadcount = 0, vulnerableCount = 0;
  for (const ev of evacuees) {
    const sitio = ev.sitio_name || 'Unassigned', hc = Number(ev.headcount || 1), famKey = ev.family_hh_no || ev.household_no ? sitio + '::' + (ev.family_hh_no || ev.household_no) : 'IND-' + ev.id;
    totalHeadcount += hc; if (ev.vulnerability_tags) vulnerableCount++; familiesSet.add(famKey);
    if (!bySitioMap.has(sitio)) bySitioMap.set(sitio, { sitio, evacuees: 0, families: new Set(), vulnerable: 0 });
    const entry = bySitioMap.get(sitio); entry.evacuees += hc; entry.families.add(famKey); if (ev.vulnerability_tags) entry.vulnerable++;
    if (!ev.resident_id && ev.household_id && hhTracker.has(Number(ev.household_id))) hhTracker.get(Number(ev.household_id)).visitors.push(ev);
  }
  const householdStats = [...hhTracker.values()].filter((h) => h.evacuatedMembers.length > 0 || h.visitors.length > 0).sort((a, b) => (a.hhNo || '').localeCompare(b.hhNo || ''));
  const sitioStats = [...bySitioMap.values()].map((s) => ({ sitio: s.sitio, evacuees: s.evacuees, families: s.families.size, vulnerable: s.vulnerable, reliefPacks: s.families.size })).sort((a, b) => b.evacuees - a.evacuees);
  res.render('bdrrmc/evacuation', { title: 'Evacuation Center QR Check-In', sitios, hhRows, householdStats, residentsJson, activeDisaster, evacuees, sitioStats, totals: { evacuees: totalHeadcount, families: familiesSet.size, vulnerable: vulnerableCount, reliefPacks: familiesSet.size } });
});
router.post('/bdrrmc/evacuation/checkin', async (req, res) => {
  await db.q(EVAC_COLS);
  const active = await db.one("SELECT * FROM disaster_events WHERE status='active' ORDER BY id DESC LIMIT 1");
  if (!active) return res.redirect('/bdrrmc/evacuation');
  const center = u.clean(req.body.evacuation_center, 140) || active.evacuation_center || 'Mandaug Elementary School';
  const memberIds = [].concat(req.body.member_ids || []).map((x) => u.toInt(x)).filter(Boolean);
  if (memberIds.length) {
    let added = 0;
    for (const mid of memberIds) {
      if (await db.one('SELECT id FROM disaster_evacuations WHERE disaster_id=$1 AND resident_id=$2 AND checked_out_at IS NULL', [active.id, mid])) continue;
      const r = await db.one(EVAC_RES + ' WHERE r.id=$1', [mid]); if (!r) continue;
      await db.ins('disaster_evacuations', { disaster_id: active.id, resident_id: r.id, household_id: r.household_id || null, full_name: u.fullName(r), sitio_name: r.sitio_name, household_no: r.household_no || null, family_hh_no: r.fam_no || null, vulnerability_tags: getTags(r).join(', ') || null, headcount: 1, is_visitor: false, evacuation_center: center, checked_in_by: req.user.id });
      added++;
    }
    u.flash(req, added ? 'success' : 'warning', added ? 'Checked in ' + added + ' household member(s).' : 'Already checked in.');
    return res.redirect('/bdrrmc/evacuation');
  }
  let raw = u.clean(req.body.code, 300);
  const resId = u.toInt(req.body.resident_id) || 0, headcount = Math.max(1, Math.min(30, u.toInt(req.body.headcount) || 1));
  if (!raw && !resId) { u.flash(req, 'danger', 'Scan a QR ID, pick a resident, or enter a visitor name.'); return res.redirect('/bdrrmc/evacuation'); }
  const m = raw.match(/[?&]no=([^&]+)/i) || raw.match(/\/verify\/([^/?#]+)/i);
  if (m) { try { raw = decodeURIComponent(m[1]).trim(); } catch (_) { raw = m[1].trim(); } }
  const idTag = raw.match(/#(\d+)$/), lookupId = resId || (idTag ? u.toInt(idTag[1]) : 0), cleanName = raw.replace(/\s*#\d+$/, '').trim();
  const resident = lookupId ? await db.one(EVAC_RES + ' WHERE r.id=$1', [lookupId]) : await db.one(EVAC_RES + " WHERE r.status='active' AND (lower(COALESCE(r.barangay_id_no,''))=lower($1) OR lower(r.first_name||' '||r.last_name)=lower($1) OR lower(r.last_name||', '||r.first_name)=lower($1)) LIMIT 1", [cleanName]);
  if (resident) {
    if (await db.one('SELECT id FROM disaster_evacuations WHERE disaster_id=$1 AND resident_id=$2 AND checked_out_at IS NULL', [active.id, resident.id])) { u.flash(req, 'warning', u.fullName(resident) + ' is already checked in.'); return res.redirect('/bdrrmc/evacuation'); }
    await db.ins('disaster_evacuations', { disaster_id: active.id, resident_id: resident.id, household_id: resident.household_id || null, full_name: u.fullName(resident), sitio_name: resident.sitio_name, household_no: resident.household_no || null, family_hh_no: resident.fam_no || null, vulnerability_tags: getTags(resident).join(', ') || null, headcount, is_visitor: false, evacuation_center: center, checked_in_by: req.user.id });
    u.flash(req, 'success', 'Checked in resident: ' + u.fullName(resident) + ' (' + resident.sitio_name + ').');
  } else {
    const vTags = [].concat(req.body.visitor_tags || []).map((t) => u.clean(t, 30)).filter(Boolean).join(', ') || null, hostHhId = u.toInt(req.body.visitor_household_id) || null;
    const hostHh = hostHhId ? await db.one("SELECT h.household_no, COALESCE(s.name,'Unassigned') AS sitio_name FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id WHERE h.id=$1", [hostHhId]) : null;
    const sitio = hostHh ? hostHh.sitio_name : (u.clean(req.body.sitio_name, 80) || 'Visitor / Walk-in');
    await db.ins('disaster_evacuations', { disaster_id: active.id, household_id: hostHhId, full_name: cleanName, sitio_name: sitio, household_no: hostHh ? hostHh.household_no : null, family_hh_no: hostHh ? hostHh.household_no : null, vulnerability_tags: vTags, headcount, is_visitor: true, evacuation_center: center, checked_in_by: req.user.id });
    u.flash(req, 'info', 'Checked in visitor: ' + cleanName + (hostHh ? ' (under HH #' + hostHh.household_no + ')' : '') + '.');
  }
  res.redirect('/bdrrmc/evacuation');
});
router.post('/bdrrmc/evacuation/:id/checkout', async (req, res) => { await db.q('UPDATE disaster_evacuations SET checked_out_at = NOW() WHERE id=$1', [u.toInt(req.params.id)]); u.flash(req, 'success', 'Evacuee checked out.'); res.redirect('/bdrrmc/evacuation'); });
router.get('/bdrrmc/evacuation/print', async (req, res) => {
  await db.q(EVAC_COLS);
  const activeDisaster = await db.one("SELECT * FROM disaster_events WHERE status='active' ORDER BY id DESC LIMIT 1");
  let evacuees = activeDisaster ? await db.q('SELECT e.*, r.barangay_id_no, r.phone, r.relationship_to_head, h.head_name FROM disaster_evacuations e LEFT JOIN residents r ON r.id=e.resident_id LEFT JOIN households h ON h.id=e.household_id WHERE e.disaster_id=$1 AND e.checked_out_at IS NULL ORDER BY e.id ASC', [activeDisaster.id]) : [];
  const scope = u.clean(req.query.scope, 30) || 'all', sitioFilter = u.clean(req.query.sitio, 80), hhFilter = u.clean(req.query.hh, 40), sortBy = u.clean(req.query.sort, 30) || 'household';
  const customTitle = u.clean(req.query.title, 140) || 'BDRRMC EVACUATION CENTER MASTER LOG';
  const subtitle = u.clean(req.query.subtitle, 160) || '';
  const landscape = req.query.orient === 'landscape'; const sitioPageBreak = req.query.sitio_page_break === '1' && sortBy === 'sitio';
  const fontSize = ['11px', '12px', '14px'].includes(req.query.font) ? req.query.font : '12px';
  if (scope === 'vulnerable') evacuees = evacuees.filter((e) => Boolean(e.vulnerability_tags)); else if (scope === 'residents') evacuees = evacuees.filter((e) => Boolean(e.resident_id)); else if (scope === 'visitors') evacuees = evacuees.filter((e) => !e.resident_id);
  if (sitioFilter) evacuees = evacuees.filter((e) => (e.sitio_name || '') === sitioFilter);
  if (hhFilter) evacuees = evacuees.filter((e) => (e.household_no || '') === hhFilter || (e.family_hh_no || '') === hhFilter);
  if (sortBy === 'household') evacuees.sort((a, b) => (a.household_no || 'ZZZ').localeCompare(b.household_no || 'ZZZ') || (a.resident_id ? 0 : 1) - (b.resident_id ? 0 : 1) || a.full_name.localeCompare(b.full_name));
  else if (sortBy === 'sitio') evacuees.sort((a, b) => (a.sitio_name || '').localeCompare(b.sitio_name || '') || (a.household_no || 'ZZZ').localeCompare(b.household_no || 'ZZZ'));
  else if (sortBy === 'vulnerable') evacuees.sort((a, b) => (b.vulnerability_tags ? 1 : 0) - (a.vulnerability_tags ? 1 : 0) || (a.sitio_name || '').localeCompare(b.sitio_name || ''));
  const hhIds = [...new Set(evacuees.map((e) => Number(e.household_id)).filter(Boolean))], missingByHh = {};
  if (hhIds.length) {
    const evacResIds = new Set(evacuees.map((e) => Number(e.resident_id)).filter(Boolean));
    const allMembers = await db.q("SELECT id, household_id, first_name, middle_name, last_name, suffix FROM residents WHERE status='active' AND household_id = ANY($1::int[])", [hhIds]);
    for (const m of allMembers) { if (!evacResIds.has(Number(m.id))) (missingByHh[m.household_id] = missingByHh[m.household_id] || []).push(u.fullName(m)); }
  }
  const cols = [].concat(req.query.cols || ['hh', 'type', 'sitio', 'tags', 'count', 'relief', 'sign']);
  const totalHeadcount = evacuees.reduce((sum, e) => sum + Number(e.headcount || 1), 0);
  res.render('bdrrmc/evacuation-print', { title: customTitle, customTitle, subtitle, landscape, sitioPageBreak, fontSize, activeDisaster, evacuees, missingByHh, scope, sitioFilter, hhFilter, sortBy, cols, totalHeadcount, today: u.today() });
});
module.exports = router;
