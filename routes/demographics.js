const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const rf = require('../lib/resident-fields');
const statsLib = require('../lib/stats');

router.get('/demographics', u.requireStaff, async (req, res) => {
  const yr = Number(u.today().slice(0, 4)), md = u.today().slice(4), cut = (a) => `${yr - a}${md}`;
  const [counts, orgStats, sexBreakdown, customFields, sitios] = await Promise.all([
    db.one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE sex='Male')::int AS male, count(*) FILTER (WHERE sex='Female')::int AS female,
      count(*) FILTER (WHERE voter)::int AS voters, count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $1)::int AS seniors,
      count(*) FILTER (WHERE is_pwd)::int AS pwd, count(*) FILTER (WHERE is_4ps)::int AS fourps,
      count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate > $2)::int AS children,
      count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $2 AND birthdate > $3)::int AS youth,
      count(*) FILTER (WHERE birthdate IS NOT NULL AND birthdate <= $3 AND birthdate > $1)::int AS adults
      FROM residents WHERE status='active'`, [cut(60), cut(15), cut(30)]),
    statsLib.organizationStats(res.locals.settings || {}),
    statsLib.sexBreakdown(res.locals.settings || {}),
    db.q('SELECT key, label FROM resident_fields ORDER BY id').catch(() => []),
    db.q('SELECT id, name, sitio_no FROM sitios ORDER BY name'),
  ]);
  const hh = await db.one('SELECT count(*)::int AS households FROM households');
  const fam = await db.one('SELECT count(*)::int AS families FROM families');
  res.render('demographics', { title: 'Demographics', counts: { ...counts, ...hh, ...fam }, orgStats, sexBreakdown, customFields, sitios });
});
router.post('/demographics/query', u.requireStaff, async (req, res) => {
  const { logic = 'AND', rules = [], groupBy = 'sitio' } = req.body || {};
  const scope = u.getUserSitioIds(req.user);
  const rows = await db.q(`SELECT r.*, s.name AS sitio_name FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.status='active' ${scope ? 'AND r.sitio_id = ANY($1::int[])' : ''}`, scope ? [scope.length ? scope : [0]] : []);
  const yr = Number(u.today().slice(0, 4));
  const evalRule = (r, rl) => {
    const age = r.birthdate ? yr - Number(String(r.birthdate).slice(0, 4)) : null;
    const raw = rl.field === 'age' ? age : (rl.field.startsWith('cf:') ? (r.extra || {})[rl.field.slice(3)] : r[rl.field]);
    const val = String(raw ?? '').toLowerCase(), target = String(rl.value ?? '').toLowerCase();
    if (rl.op === 'eq') return val === target;
    if (rl.op === 'neq') return val !== target;
    if (rl.op === 'contains') return val.includes(target);
    if (rl.op === 'gt') return Number(raw) > Number(rl.value);
    if (rl.op === 'lt') return Number(raw) < Number(rl.value);
    return true;
  };
  const validRules = (Array.isArray(rules) ? rules : []).filter(rl => rl && rl.field && rl.value !== '');
  const matched = validRules.length ? rows.filter(r => logic === 'OR' ? validRules.some(rl => evalRule(r, rl)) : validRules.every(rl => evalRule(r, rl))) : rows;
  const groups = {};
  matched.forEach(r => {
    const k = groupBy === 'sitio' ? (r.sitio_name || r.purok || 'Unassigned') : (r[groupBy] || 'Unspecified');
    groups[k] = groups[k] || { label: k, male: 0, female: 0, total: 0 };
    if (r.sex === 'Male') groups[k].male++; else if (r.sex === 'Female') groups[k].female++;
    groups[k].total++;
  });
  res.json({ ok: true, total: matched.length, groups: Object.values(groups).sort((a, b) => b.total - a.total), sample: matched.slice(0, 50).map(r => ({ id: r.id, name: `${r.last_name}, ${r.first_name}`, sex: r.sex, sitio: r.sitio_name || r.purok || '—', civil_status: r.civil_status || '—', occupation: r.occupation || '—' })) });
});
module.exports = router;
