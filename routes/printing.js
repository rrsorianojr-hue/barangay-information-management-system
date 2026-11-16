// Resident print builder: choose who to include (filters) and what to print (columns),
// as a table or as one sheet per resident.
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const rf = require('../lib/resident-fields');

const COLUMNS = [
  ['sex', 'Sex'], ['age', 'Age'], ['birthdate', 'Birthdate'], ['civil_status', 'Civil status'],
  ['citizenship', 'Citizenship'], ['occupation', 'Occupation'], ['phone', 'Mobile'], ['email', 'Email'],
  ['address', 'Address'], ['sitio', 'Sitio'], ['household_no', 'Household no.'], ['role', 'Household role'],
  ['voter', 'Registered voter'], ['is_pwd', 'PWD'], ['is_4ps', '4Ps'], ['senior', 'Senior citizen'], ['remarks', 'Remarks'],
];
const DEFAULT_COLUMNS = ['sex', 'age', 'birthdate', 'sitio', 'household_no'];
const STATUSES = { active: 'Active', pending: 'Awaiting verification', deceased: 'Deceased', transferred: 'Transferred', archived: 'Archived', all: 'Any status' };
const ROLES = { any: 'Anyone', hh_head: 'Household heads', fam_head: 'Family heads (incl. household heads)', member: 'Family members (not heads)', none: 'Not in a household' };
const SORTS = { name: 'Name (A–Z)', household: 'Sitio, then household number', age: 'Age (oldest first)' };

const arr = (v) => [].concat(v == null ? [] : v).map(String);
const yearsAgo = (n) => { const t = u.today(); return `${Number(t.slice(0, 4)) - n}${t.slice(4)}`; };

async function options() {
  return {
    sitios: await db.q('SELECT id, name FROM sitios ORDER BY name'),
    extraFields: await rf.all(),
    columns: COLUMNS, statuses: STATUSES, roles: ROLES, sorts: SORTS,
  };
}

// The chosen settings, with defaults for a first visit.
function choicesFrom(q, extraFields) {
  const cols = q.cols !== undefined ? arr(q.cols) : DEFAULT_COLUMNS;
  const c = {
    id: u.toInt(q.id) || 0, q: String(q.q || '').trim(), sitio: u.toInt(q.sitio) || 0,
    status: STATUSES[q.status] ? q.status : 'active', sex: ['Male', 'Female'].includes(q.sex) ? q.sex : '',
    civil_status: String(q.civil_status || ''), age_min: q.age_min === '' || q.age_min == null ? '' : u.toInt(q.age_min),
    age_max: q.age_max === '' || q.age_max == null ? '' : u.toInt(q.age_max), sectors: arr(q.sectors),
    role: ROLES[q.role] ? q.role : 'any', sort: SORTS[q.sort] ? q.sort : (q.id ? 'name' : 'household'),
    layout: q.layout === 'sheets' || (q.layout == null && q.id) ? 'sheets' : 'table',
    title: String(q.title || '').trim().slice(0, 120), cols, xf: {},
  };
  for (const f of extraFields) {
    c.xf[f.id] = { eq: String(q['xf' + f.id] || ''), min: String(q['xmin' + f.id] || ''), max: String(q['xmax' + f.id] || '') };
  }
  return c;
}

async function findResidents(c, extraFields) {
  const where = [];
  const params = [];
  const p = (v) => { params.push(v); return '$' + params.length; };
  if (c.id) where.push(`r.id=${p(c.id)}`);
  if (c.status !== 'all') where.push(`r.status=${p(c.status)}`);
  if (c.sitio) where.push(`r.sitio_id=${p(c.sitio)}`);
  if (c.sex) where.push(`r.sex=${p(c.sex)}`);
  if (c.civil_status) where.push(`r.civil_status=${p(c.civil_status)}`);
  if (c.q) where.push(`(r.first_name||' '||coalesce(r.middle_name,'')||' '||r.last_name) ILIKE '%'||${p(c.q)}||'%'`);
  if (c.age_min !== '' && c.age_min != null) where.push(`r.birthdate <= ${p(yearsAgo(c.age_min))}`);
  if (c.age_max !== '' && c.age_max != null) where.push(`r.birthdate > ${p(yearsAgo(c.age_max + 1))}`);
  if (c.sectors.includes('voter')) where.push('r.voter');
  if (c.sectors.includes('is_pwd')) where.push('r.is_pwd');
  if (c.sectors.includes('is_4ps')) where.push('r.is_4ps');
  if (c.sectors.includes('senior')) where.push(`r.birthdate <= ${p(yearsAgo(60))}`);
  if (c.role === 'hh_head') where.push('r.id = h.head_resident_id');
  if (c.role === 'fam_head') where.push('r.id = f.head_resident_id');
  if (c.role === 'member') where.push('r.household_id IS NOT NULL AND (f.head_resident_id IS NULL OR r.id <> f.head_resident_id)');
  if (c.role === 'none') where.push('r.household_id IS NULL');
  const order = {
    name: 'r.last_name, r.first_name',
    household: "s.name NULLS LAST, coalesce(nullif(regexp_replace(coalesce(h.household_no,''), '\\D', '', 'g'), ''), '999999999')::numeric, f.id NULLS LAST, (r.id = f.head_resident_id) DESC, r.birthdate NULLS LAST",
    age: 'r.birthdate NULLS LAST, r.last_name',
  }[c.sort];
  let rows = await db.q(
    `SELECT r.*, s.name AS sitio, h.household_no, h.head_resident_id AS hh_head, f.head_resident_id AS fam_head
     FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id LEFT JOIN households h ON h.id=r.household_id LEFT JOIN families f ON f.id=r.family_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT 10000`, params);
  // Filters on the administrator-defined fields.
  for (const f of extraFields) {
    const x = c.xf[f.id];
    if (!x) continue;
    if (x.eq) rows = rows.filter((r) => {
      const v = String(rf.extraOf(r)[f.id] || '');
      return f.type === 'text' ? v.toLowerCase().includes(x.eq.toLowerCase()) : v === x.eq;
    });
    const min = parseFloat(x.min), max = parseFloat(x.max);
    if (Number.isFinite(min)) rows = rows.filter((r) => parseFloat(rf.extraOf(r)[f.id]) >= min);
    if (Number.isFinite(max)) rows = rows.filter((r) => parseFloat(rf.extraOf(r)[f.id]) <= max);
  }
  return rows;
}

function cellValue(key, r, extraFields) {
  const yes = (b) => (b ? 'Yes' : 'No');
  switch (key) {
    case 'age': return u.age(r.birthdate);
    case 'birthdate': return u.fmtDate(r.birthdate);
    case 'role': return r.id === r.hh_head ? 'Household head' : r.id === r.fam_head ? 'Family head' : (r.relation_to_head || (r.household_id ? 'Member' : ''));
    case 'voter': return yes(r.voter);
    case 'is_pwd': return yes(r.is_pwd);
    case 'is_4ps': return yes(r.is_4ps);
    case 'senior': return yes(u.age(r.birthdate) >= 60);
    default:
      if (/^x\d+$/.test(key)) {
        const f = extraFields.find((e) => e.key === key);
        return f ? rf.display(f, rf.extraOf(r)[f.id]) : '';
      }
      return r[key] == null ? '' : r[key];
  }
}

router.get('/residents/print', async (req, res) => {
  const o = await options();
  const c = choicesFrom(req.query, o.extraFields);
  const one = c.id ? await db.one('SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE id=$1', [c.id]) : null;
  res.render('residents/print-builder', { title: 'Print residents', ...o, c, one });
});

router.get('/residents/print/report', async (req, res) => {
  const extraFields = await rf.all();
  const c = choicesFrom(req.query, extraFields);
  const labels = Object.fromEntries([...COLUMNS, ...extraFields.map((f) => [f.key, f.label + (f.unit ? ` (${f.unit})` : '')]), ['photo', 'Photo']]);
  const cols = c.cols.filter((k) => labels[k]);
  const rows = await findResidents(c, extraFields);
  const sitio = c.sitio ? (await db.one('SELECT name FROM sitios WHERE id=$1', [c.sitio]) || {}).name : null;
  // A plain-language summary of the filters, printed under the title.
  const parts = [];
  if (sitio) parts.push('Sitio ' + sitio);
  if (c.status !== 'active') parts.push(STATUSES[c.status]);
  if (c.sex) parts.push(c.sex);
  if (c.civil_status) parts.push(c.civil_status);
  if (c.age_min !== '' || c.age_max !== '') parts.push(`Age ${c.age_min !== '' ? c.age_min : 0}${c.age_max !== '' ? '–' + c.age_max : ' and above'}`);
  for (const s of c.sectors) parts.push({ voter: 'Registered voters', is_pwd: 'PWD', is_4ps: '4Ps', senior: 'Senior citizens' }[s]);
  if (c.role !== 'any') parts.push(ROLES[c.role]);
  for (const f of extraFields) {
    const x = c.xf[f.id];
    if (x && x.eq) parts.push(`${f.label}: ${x.eq}`);
    if (x && (x.min || x.max)) parts.push(`${f.label} ${x.min || ''}–${x.max || ''}${f.unit ? ' ' + f.unit : ''}`);
  }
  if (c.q) parts.push(`Name contains "${c.q}"`);
  await u.audit(req, 'printed', 'residents', null, `${rows.length} record(s): ${cols.map((k) => labels[k]).join(', ')}`);
  res.render('residents/print-report', {
    title: c.title || (c.id && rows[0] ? 'Resident record' : 'List of residents'),
    rows, cols, labels, layout: c.layout, filters: parts,
    value: (k, r) => cellValue(k, r, extraFields),
    landscape: c.layout === 'table' && cols.length > 6,
  });
});

module.exports = router;
