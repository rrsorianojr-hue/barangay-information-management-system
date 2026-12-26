const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const sms = require('../lib/sms');
let bdrrmcReady = false;

async function ensureDisasterTypes() {
  await db.q('CREATE TABLE IF NOT EXISTS disaster_types (id SERIAL PRIMARY KEY, name TEXT NOT NULL)');
  await db.q('CREATE UNIQUE INDEX IF NOT EXISTS disaster_types_name_idx ON disaster_types (lower(trim(name)))');
}
async function ensureBdrrmcTables() {
  if (bdrrmcReady) return;
  await db.q(`CREATE TABLE IF NOT EXISTS disaster_events (
    id SERIAL PRIMARY KEY, title TEXT NOT NULL, alert_level TEXT NOT NULL DEFAULT 'Signal / Advisory',
    evacuation_center TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
    notes TEXT, created_by INT REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), closed_at TIMESTAMPTZ
  )`);
  await ensureDisasterTypes();
  await db.q('ALTER TABLE disaster_events ADD COLUMN IF NOT EXISTS disaster_type_id INT REFERENCES disaster_types(id)');
  await db.q(`CREATE TABLE IF NOT EXISTS disaster_evacuations (
    id SERIAL PRIMARY KEY, disaster_id INT NOT NULL REFERENCES disaster_events(id) ON DELETE CASCADE,
    resident_id INT REFERENCES residents(id) ON DELETE SET NULL, full_name TEXT NOT NULL, sitio_name TEXT,
    household_no TEXT, vulnerability_tags TEXT, headcount INT NOT NULL DEFAULT 1,
    evacuation_center TEXT NOT NULL,
    checked_in_by INT REFERENCES users(id), checked_in_at TIMESTAMPTZ NOT NULL DEFAULT now(), checked_out_at TIMESTAMPTZ
  )`);
  await db.q(`DO $$ BEGIN ALTER TABLE residents ADD COLUMN IF NOT EXISTS is_pregnant BOOLEAN NOT NULL DEFAULT false; EXCEPTION WHEN undefined_table THEN NULL; END $$;`);
  await ensureEvacCols();
  bdrrmcReady = true;
}
router.use('/bdrrmc', async (req, res, next) => { await ensureBdrrmcTables(); next(); });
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
  const [sitios, roster] = await Promise.all([
    db.q('SELECT id, name FROM sitios ORDER BY name'),
    queryVulnerableRoster(sitioId),

  ]);
  const summary = {
    total: roster.length,
    seniors: roster.filter((r) => r.tags.includes('Senior Citizen')).length,
    pwds: roster.filter((r) => r.tags.includes('PWD')).length,
    pregnant: roster.filter((r) => r.tags.includes('Pregnant')).length,
    infants: roster.filter((r) => r.tags.includes('Infant / Toddler (≤2)')).length,
    households: new Set(roster.map((r) => r.household_no).filter(Boolean)).size,
  };
  res.render('bdrrmc/index', { title: 'BDRRMC Vulnerability & Evacuation', sitios, sitioId, roster, summary });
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
async function ensureEvacCols() {
  await db.q('ALTER TABLE disaster_evacuations ADD COLUMN IF NOT EXISTS household_id INT');
  await db.q('ALTER TABLE disaster_evacuations ADD COLUMN IF NOT EXISTS family_hh_no TEXT');
  await db.q('ALTER TABLE disaster_evacuations ADD COLUMN IF NOT EXISTS is_visitor BOOLEAN DEFAULT false');
  await db.q('ALTER TABLE residents ADD COLUMN IF NOT EXISTS relationship_to_head TEXT');
}
const EVAC_RES = "SELECT r.*, COALESCE(s.name,r.purok,'Unassigned') AS sitio_name, h.household_no, h.head_resident_id AS hh_head_id, COALESCE(f.family_hh_no,h.household_no) AS fam_no, CASE WHEN r.birthdate ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN EXTRACT(YEAR FROM AGE((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date, r.birthdate::date))::int ELSE NULL END AS age FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id LEFT JOIN households h ON h.id=r.household_id LEFT JOIN families f ON f.id=r.family_id";
function getTags(r) { const t = []; if (r.age !== null && r.age >= 60) t.push('Senior'); if (r.is_pwd) t.push('PWD'); if (r.is_pregnant) t.push('Pregnant'); if (r.age !== null && r.age <= 2) t.push('Infant'); return t; }
async function getEvacCenters(ac) {
  const st = await u.getSettings();
  let l = []; try { l = JSON.parse(st.evacuation_centers || "[]"); } catch (_) {}
  if (!Array.isArray(l) || !l.length) l = [];
  if (ac && !l.includes(ac)) l.unshift(ac);
  return [...new Set(l.filter(Boolean))];
}
const historyUrl = '/bdrrmc/disasters';
router.get(historyUrl, async (req, res) => {
  const types = await db.q('SELECT * FROM disaster_types ORDER BY lower(name)');
  const filter = u.toInt(req.query.type) || 0;
  const operations = await db.q(`SELECT d.*, t.name AS type_name,
    (SELECT count(*) FROM disaster_evacuations e WHERE e.disaster_id=d.id) AS visits,
    (SELECT coalesce(sum(headcount),0) FROM disaster_evacuations e WHERE e.disaster_id=d.id AND checked_out_at IS NULL) AS present
    FROM disaster_events d LEFT JOIN disaster_types t ON t.id=d.disaster_type_id
    ORDER BY (d.status='active') DESC, d.id DESC`);
  const detail = operations.find(o => o.id === u.toInt(req.query.operation));
  const visits = detail ? await db.q('SELECT * FROM disaster_evacuations WHERE disaster_id=$1 ORDER BY id DESC', [detail.id]) : [];
  res.render('bdrrmc/disasters', { title:'Disaster operations', isManager:req.user.role==='admin',
    types, filter, operations, detail, visits, savedCenters: await getEvacCenters() });
});

function manage(path, action) {
  router.post(historyUrl + path, u.requireAdmin, async (req,res) => {
    const error = await db.transaction(async () => {
      await db.q('LOCK TABLE disaster_events IN SHARE ROW EXCLUSIVE MODE');
      return action(req);
    });
    u.flash(req, error ? 'warning' : 'success', error || 'Saved.');
    res.redirect(path === '/types' && req.body.source === 'settings' ? '/settings#operations' : historyUrl);
  });
}
manage('/types', async req => {
  const name = (u.clean(req.body.name,80) || '').replace(/\s+/g,' ').trim();
  if (name.length>80) return "Use at most 80 characters.";
  if (!name) return 'Enter a disaster type.';
  const t = await db.one('INSERT INTO disaster_types(name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id',[name]);
  if (!t) return 'This disaster type already exists.';
  await u.audit(req,'added','disaster_type',t.id,name);
});
manage('/save', async req => {
  const b=req.body, id=u.toInt(b.id), title=u.clean(b.title,140), center=u.clean(b.center,140);
  const type=await db.one('SELECT id FROM disaster_types WHERE id=$1',[u.toInt(b.type)||0]);
  if (!type || !title || !center || title.length>140 || center.length>140) return 'Select a type and enter an operation and center.';
  const data={title, evacuation_center:center, disaster_type_id:type.id};
  if (await db.one(`SELECT id FROM disaster_events WHERE status='active' AND lower(title)=lower($1)
      AND disaster_type_id=$2 AND id<>$3`,[title,type.id,id||0])) return 'This operation is already open. Choose a different name.';
  if (b.id) {
    const row=await db.one('SELECT id FROM disaster_events WHERE id=$1',[id||0]);
    if (!row) return 'Operation unavailable.';
    await db.upd('disaster_events',row.id,data);
    await u.audit(req,'updated','disaster',row.id,title);
  } else {

    const row=await db.ins('disaster_events',{...data,created_by:req.user.id});
    await u.audit(req,'added','disaster',row.id,title);
  }
});
manage('/close', async req => {
  const id=u.toInt(req.body.id)||0;
  if (!await db.one("SELECT id FROM disaster_events WHERE id=$1 AND status='active' FOR UPDATE",[id])) return 'Operation no longer active.';
  if (await db.one('SELECT id FROM disaster_evacuations WHERE disaster_id=$1 AND checked_out_at IS NULL LIMIT 1',[id])) return 'Check everyone out first.';
  const row=await db.one("UPDATE disaster_events SET status='closed', closed_at=now() WHERE id=$1 AND status='active' RETURNING title",[id]);
  if (!row) return 'Operation already closed or unavailable.';
  await u.audit(req,'closed','disaster',id,row.title);
});

// Commit before redirecting. Serialize check-ins with closure and offline sync.
function forActive(action) {
  return async (req,res) => {
    const url = await db.transaction(async () => {
      const active = await db.one("SELECT * FROM disaster_events WHERE id=$1 AND status='active' FOR UPDATE",[u.toInt(req.body.disaster_id)||0]);
      if (!active) {
        u.flash(req,'warning','Operation changed. Review the current disaster before trying again.');
        return historyUrl;
      }
      return action(req,active);
    });
    if (url === historyUrl) return res.redirect(historyUrl);
    res.redirect('/bdrrmc/evacuation?disaster_id='+u.toInt(req.body.disaster_id));
  };
}

router.get('/bdrrmc/evacuation', async (req, res) => {
  const operations = await db.q(`SELECT d.id,d.title,d.evacuation_center,d.created_at,t.name AS type_name
    FROM disaster_events d LEFT JOIN disaster_types t ON t.id=d.disaster_type_id
    WHERE d.status='active' ORDER BY t.name,d.title,d.id DESC`);
  const activeDisaster = operations.find(o => String(o.id)===req.query.disaster_id);
  if (!activeDisaster) {
    return res.render('bdrrmc/choose', {
      title:'Choose a disaster', operations, expired:!!req.query.disaster_id,
      printing:req.query.print==='1', isManager:req.user.role==='admin'
    });
  }
  const evacCenters = await getEvacCenters(activeDisaster.evacuation_center);
  const [evacuees, sitios, rosterList, hhRows] = await Promise.all([
    db.q('SELECT e.*, r.barangay_id_no, r.phone, r.relation_to_head AS relationship_to_head FROM disaster_evacuations e LEFT JOIN residents r ON r.id=e.resident_id WHERE e.disaster_id=$1 AND e.checked_out_at IS NULL ORDER BY e.id DESC', [activeDisaster.id]),
    db.q('SELECT id, name FROM sitios ORDER BY name'),
    db.q(EVAC_RES + " WHERE r.status='active' ORDER BY r.last_name ASC, r.first_name ASC LIMIT 5000"),
    db.q("SELECT h.id, h.household_no, NULLIF(concat_ws(' ',head.first_name,head.middle_name,head.last_name,head.suffix),'') AS head_name, COALESCE(s.name,'Unassigned') AS sitio_name FROM households h LEFT JOIN residents head ON head.id=h.head_resident_id LEFT JOIN sitios s ON s.id=h.sitio_id ORDER BY h.household_no ASC"),
  ]);
  const evacResIds = new Set(evacuees.map((e) => Number(e.resident_id)).filter(Boolean));
  const residentsJson = rosterList.map((r) => { const isHead = r.id === r.hh_head_id; return { id: r.id, name: u.fullName(r), label: [r.last_name, r.first_name].filter(Boolean).join(', ') + (r.suffix ? ' ' + r.suffix : ''), bid: r.barangay_id_no || '', sitio: r.sitio_name, hhId: r.household_id || null, hh: r.household_no || '', famNo: r.fam_no || r.household_no || '', rel: isHead ? 'Household head' : (r.relation_to_head || 'Member'), isHead, evacuated: evacResIds.has(Number(r.id)), tags: getTags(r) }; });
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
  res.render('bdrrmc/evacuation', { title: 'Evacuation Center QR Check-In', evacCenters, sitios, hhRows, householdStats, residentsJson, activeDisaster, evacuees, sitioStats, totals: { evacuees: totalHeadcount, families: familiesSet.size, vulnerable: vulnerableCount, reliefPacks: familiesSet.size } });
});
router.setupLists = async () => {
  if (!bdrrmcReady) await ensureDisasterTypes();
  return {disasterTypes:await db.q('SELECT * FROM disaster_types ORDER BY lower(name)'),savedCenters:await getEvacCenters()};
};
router.post('/settings/centers', u.requireAdmin, async (req,res) => {
  const name = (u.clean(req.body.center_name,140) || '').trim();
  const action = req.body.action;
  if (name && name.length <= 140 && ['add','remove'].includes(action)) {
    await db.transaction(async () => {
      await db.q("INSERT INTO settings (key,value) VALUES ('evacuation_centers','[]') ON CONFLICT DO NOTHING");
      const row = await db.one("SELECT value FROM settings WHERE key='evacuation_centers' FOR UPDATE");
      const list = JSON.parse(row.value || '[]');
      const next = action === 'remove' ? list.filter(c => c !== name) : [...new Set([...list,name])];
      await db.q("UPDATE settings SET value=$1 WHERE key='evacuation_centers'",[JSON.stringify(next)]);
      await u.audit(req,action,'evacuation center',null,name);
    });
    u.clearSettingsCache();
    u.flash(req,'success','Evacuation centers updated.');
  } else u.flash(req,'warning','Enter a valid center name.');
  res.redirect('/settings#operations');
});
router.post('/bdrrmc/evacuation/centers', u.requireAdmin, forActive(async (req,active) => {
  const name = u.clean(req.body.center_name,140);
  if (req.body.action !== 'set_active' || !(await getEvacCenters(active.evacuation_center)).includes(name)) {
    return u.flash(req,'warning','Manage saved centers in Settings.');
  }
  await db.q("UPDATE disaster_events SET evacuation_center=$1 WHERE id=$2", [name, active.id]);
  u.flash(req, 'success', 'Active center updated.');
}));
router.post('/bdrrmc/evacuation/checkin', forActive(async (req,active) => {

  const center = u.clean(req.body.evacuation_center, 140) || active.evacuation_center;
  if (req.body.event_id != null) {
    u.flash(req,'danger','Use the event scanner for attendance.');
    return historyUrl;
  }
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
    return '/bdrrmc/evacuation';
  }
  let raw = u.clean(req.body.code, 300) || '';
  const resId = u.toInt(req.body.resident_id) || 0, headcount = Math.max(1, Math.min(30, u.toInt(req.body.headcount) || 1));
  if (!raw && !resId) { u.flash(req, 'danger', 'Scan a QR ID, pick a resident, or enter a visitor name.'); return '/bdrrmc/evacuation'; }
  const m = raw.match(/[?&]no=([^&]+)/i) || raw.match(/\/verify\/([^/?#]+)/i);
  if (m) { try { raw = decodeURIComponent(m[1]).trim(); } catch (_) { raw = m[1].trim(); } }
  const idTag = raw.match(/#(\d+)$/), lookupId = resId || (idTag ? u.toInt(idTag[1]) : 0), cleanName = raw.replace(/\s*#\d+$/, '').trim();
  const resident = lookupId ? await db.one(EVAC_RES + ' WHERE r.id=$1', [lookupId]) : await db.one(EVAC_RES + " WHERE r.status='active' AND (lower(COALESCE(r.barangay_id_no,''))=lower($1) OR lower(r.first_name||' '||r.last_name)=lower($1) OR lower(r.last_name||', '||r.first_name)=lower($1)) LIMIT 1", [cleanName]);
  if (resident) {
    if (await db.one('SELECT id FROM disaster_evacuations WHERE disaster_id=$1 AND resident_id=$2 AND checked_out_at IS NULL', [active.id, resident.id])) { u.flash(req, 'warning', u.fullName(resident) + ' is already checked in.'); return '/bdrrmc/evacuation'; }
    await db.ins('disaster_evacuations', { disaster_id: active.id, resident_id: resident.id, household_id: resident.household_id || null, full_name: u.fullName(resident), sitio_name: resident.sitio_name, household_no: resident.household_no || null, family_hh_no: resident.fam_no || null, vulnerability_tags: getTags(resident).join(', ') || null, headcount, is_visitor: false, evacuation_center: center, checked_in_by: req.user.id });
    u.flash(req, 'success', 'Checked in resident: ' + u.fullName(resident) + ' (' + resident.sitio_name + ').');
  } else {
    if (lookupId || m || !cleanName) {
      u.flash(req,'warning','No matching resident. Check the ID or enter a visitor name.');
      return '/bdrrmc/evacuation';
    }
    const vTags = [].concat(req.body.visitor_tags || []).map((t) => u.clean(t, 30)).filter(Boolean).join(', ') || null, hostHhId = u.toInt(req.body.visitor_household_id) || null;
    const hostHh = hostHhId ? await db.one("SELECT h.household_no, COALESCE(s.name,'Unassigned') AS sitio_name FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id WHERE h.id=$1", [hostHhId]) : null;
    const sitio = hostHh ? hostHh.sitio_name : (u.clean(req.body.sitio_name, 80) || 'Visitor / Walk-in');
    await db.ins('disaster_evacuations', { disaster_id: active.id, household_id: hostHhId, full_name: cleanName, sitio_name: sitio, household_no: hostHh ? hostHh.household_no : null, family_hh_no: hostHh ? hostHh.household_no : null, vulnerability_tags: vTags, headcount, is_visitor: true, evacuation_center: center, checked_in_by: req.user.id });
    u.flash(req, 'info', 'Checked in visitor: ' + cleanName + (hostHh ? ' (under HH #' + hostHh.household_no + ')' : '') + '.');
  }

}));
router.post('/bdrrmc/evacuation/:id/delete',u.requireAdmin,async(req,res)=>{
  const operation = u.toInt(req.body.disaster_id);
  const visit = u.toInt(req.params.id);
  const reason = String(req.body.reason || '').trim().slice(0,200);
  const result = operation && visit && reason && await db.transaction(async()=>{
    const event = await db.one('SELECT id,status FROM disaster_events WHERE id=$1 FOR UPDATE',[operation]);
    if (!event || (req.body.source !== 'history' && event.status !== 'active')) return false;
    const removed = await db.one('DELETE FROM disaster_evacuations WHERE id=$1 AND disaster_id=$2 AND ($3::boolean OR checked_out_at IS NULL) RETURNING id,headcount',[visit,operation,req.body.source==='history']);
    if (!removed) return false;
    await u.audit(req,'deleted','disaster check-in',visit,'Operation #'+operation+' · '+removed.headcount+' people · '+reason);
    return true;
  });
  u.flash(req,result?'success':'warning',result?'Incorrect check-in deleted.':'No entry deleted. Check the operation, visit and correction reason.');
  res.redirect(!operation ? historyUrl : req.body.source==='history' ? historyUrl+'?operation='+operation : '/bdrrmc/evacuation?disaster_id='+operation);
});
router.post('/bdrrmc/evacuation/:id/checkout', forActive(async (req,active) => {
  const row=await db.one('UPDATE disaster_evacuations SET checked_out_at=now() WHERE id=$1 AND disaster_id=$2 AND checked_out_at IS NULL RETURNING id',[u.toInt(req.params.id),active.id]);
  u.flash(req,row?'success':'warning',row?'Checked out.':'Check-in no longer active.');
}));
router.get('/bdrrmc/evacuation/print', async (req, res) => {
  if (!/^[1-9]\d*$/.test(req.query.disaster_id||'')) return res.redirect('/bdrrmc/evacuation?print=1');
  if (req.user.role!=='admin' && !u.canPrintModule(req.user,'printing') && !u.canPrintModule(req.user,'residents')) {
    u.flash(req,'warning','Ask your administrator for print access.');
    return res.redirect(historyUrl);
  }
  const data = await require('../lib/evac-print-helper').buildEvacPrintData(req, res);
  if (!data.activeDisaster || (req.query.disaster_id && u.toInt(req.query.disaster_id)!==data.activeDisaster.id)) {
    u.flash(req,'warning','Choose a valid operation to print.');
    return res.redirect(historyUrl);
  }
  res.render('bdrrmc/evacuation-print', data);
});
module.exports = router;
