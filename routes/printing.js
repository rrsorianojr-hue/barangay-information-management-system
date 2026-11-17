// Resident print builder: choose who to include (filters) and what to print (columns),
// as a table, grouped by household & family, or as one sheet per resident.
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const rf = require('../lib/resident-fields');

const FAMILY_LETTER = 'chr(64 + (SELECT count(*) FROM families f2 WHERE f2.household_id=f.household_id AND f2.id<=f.id)::int)';
const HH_ORDER = "coalesce(nullif(regexp_replace(coalesce(h.household_no,''), '\\D', '', 'g'), ''), '999999999')::numeric, h.household_no";

const COLUMNS = [
  ['sex', 'Sex'], ['age', 'Age'], ['birthdate', 'Birthdate'], ['civil_status', 'Civil status'],
  ['citizenship', 'Citizenship'], ['occupation', 'Occupation'], ['phone', 'Mobile'], ['email', 'Email'],
  ['address', 'Address'], ['sitio', 'Sitio'], ['household_no', 'Household no.'], ['family', 'Family'], ['role', 'Household role'],
  ['voter', 'Registered voter'], ['is_pwd', 'PWD'], ['is_4ps', '4Ps'], ['senior', 'Senior citizen'], ['remarks', 'Remarks'],
];
const DEFAULT_COLUMNS = ['sex', 'age', 'birthdate', 'sitio', 'household_no', 'family', 'role'];
const STATUSES = { active: 'Active', pending: 'Awaiting verification', deceased: 'Deceased', transferred: 'Transferred', archived: 'Archived', all: 'Any status' };
const ROLES = { any: 'Anyone', hh_head: 'Household heads', fam_head: 'Family heads (incl. household heads)', member: 'Family members (not heads)', none: 'Not in a household' };
const SORTS = { name: 'Name (A–Z)', household: 'Sitio, then household number', age: 'Age (oldest first)' };
const SCOPES = { person: 'Only matching resident(s)', family: 'Entire family of matching resident(s)', household: 'Entire household of matching resident(s)' };

const arr = (v) => [].concat(v == null ? [] : v).map(String);
const yearsAgo = (n) => { const t = u.today(); return `${Number(t.slice(0, 4)) - n}${t.slice(4)}`; };

async function options() {
  const [sitios, households, families, extraFields] = await Promise.all([
    db.q('SELECT id, name FROM sitios ORDER BY name'),
    db.q(`SELECT h.id, h.household_no, h.sitio_id, s.name AS sitio, r.first_name, r.middle_name, r.last_name, r.suffix
          FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=h.head_resident_id
          ORDER BY s.name NULLS LAST, ${HH_ORDER}`),
    db.q(`SELECT f.id, f.household_id, h.household_no, h.sitio_id, s.name AS sitio, ${FAMILY_LETTER} AS letter,
            r.first_name, r.middle_name, r.last_name, r.suffix
          FROM families f JOIN households h ON h.id=f.household_id LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=f.head_resident_id
          ORDER BY s.name NULLS LAST, ${HH_ORDER}, f.id`),
    rf.all(),
  ]);
  return {
    sitios, households, families, extraFields,
    columns: COLUMNS, statuses: STATUSES, roles: ROLES, sorts: SORTS, scopes: SCOPES,
  };
}

// The chosen settings, with defaults for a first visit.
function choicesFrom(q, extraFields) {
  const cols = q.cols !== undefined ? arr(q.cols) : DEFAULT_COLUMNS;
  const id = u.toInt(q.id) || 0;
  const scope = SCOPES[q.scope] ? q.scope : 'person';
  const defaultStatus = id && scope === 'person' ? 'all' : 'active';
  const defaultLayout = id && scope === 'person' ? 'sheets' : (scope !== 'person' ? 'grouped' : 'table');
  const layout = ['table', 'sheets', 'grouped'].includes(q.layout) ? q.layout : defaultLayout;

  const c = {
    id,
    scope,
    q: String(q.q || '').trim(),
    sitio: u.toInt(q.sitio) || 0,
    household: u.toInt(q.household) || 0,
    family: u.toInt(q.family) || 0,
    status: STATUSES[q.status] ? q.status : defaultStatus,
    sex: ['Male', 'Female'].includes(q.sex) ? q.sex : '',
    civil_status: String(q.civil_status || ''),
    age_min: q.age_min === '' || q.age_min == null ? '' : u.toInt(q.age_min),
    age_max: q.age_max === '' || q.age_max == null ? '' : u.toInt(q.age_max),
    sectors: arr(q.sectors),
    role: ROLES[q.role] ? q.role : 'any',
    sort: SORTS[q.sort] ? q.sort : (id && scope === 'person' ? 'name' : 'household'),
    layout,
    title: String(q.title || '').trim().slice(0, 120),
    cols,
    xf: {},
  };
  for (const f of extraFields) {
    c.xf[f.id] = { eq: String(q['xf' + f.id] || ''), min: String(q['xmin' + f.id] || ''), max: String(q['xmax' + f.id] || '') };
  }
  return c;
}

const RESIDENT_SELECT = `
  SELECT r.*, s.name AS sitio, h.household_no, h.address AS hh_address, h.head_resident_id AS hh_head,
    f.head_resident_id AS fam_head,
    CASE WHEN f.id IS NULL THEN NULL ELSE ${FAMILY_LETTER} END AS family_letter
  FROM residents r
  LEFT JOIN sitios s ON s.id=r.sitio_id
  LEFT JOIN households h ON h.id=r.household_id
  LEFT JOIN families f ON f.id=r.family_id
`;

function orderSql(sort) {
  return {
    name: 'r.last_name, r.first_name',
    household: `s.name NULLS LAST, ${HH_ORDER}, f.id NULLS LAST, (r.id = h.head_resident_id) DESC, (r.id = f.head_resident_id) DESC, r.birthdate NULLS LAST`,
    age: 'r.birthdate NULLS LAST, r.last_name',
  }[sort];
}

function applyExtraFieldFilters(rows, c, extraFields) {
  let out = rows;
  for (const f of extraFields) {
    const x = c.xf[f.id];
    if (!x) continue;
    if (x.eq) out = out.filter((r) => {
      const v = String(rf.extraOf(r)[f.id] || '');
      return f.type === 'text' ? v.toLowerCase().includes(x.eq.toLowerCase()) : v === x.eq;
    });
    const min = parseFloat(x.min), max = parseFloat(x.max);
    if (Number.isFinite(min)) out = out.filter((r) => parseFloat(rf.extraOf(r)[f.id]) >= min);
    if (Number.isFinite(max)) out = out.filter((r) => parseFloat(rf.extraOf(r)[f.id]) <= max);
  }
  return out;
}

async function findResidents(c, extraFields) {
  const where = [];
  const params = [];
  const p = (v) => { params.push(v); return '$' + params.length; };

  if (c.id) where.push(`r.id=${p(c.id)}`);
  if (c.status !== 'all' && !(c.id && c.scope !== 'person')) where.push(`r.status=${p(c.status)}`);
  if (c.sitio) where.push(`r.sitio_id=${p(c.sitio)}`);
  if (c.household) where.push(`r.household_id=${p(c.household)}`);
  if (c.family) where.push(`r.family_id=${p(c.family)}`);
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

  let seedRows = await db.q(
    `${RESIDENT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderSql(c.sort)} LIMIT 10000`,
    params
  );
  seedRows = applyExtraFieldFilters(seedRows, c, extraFields);

  if (c.scope === 'person' || !seedRows.length) return seedRows;

  // Expand matched residents to include all members of their family or household.
  const seedIds = [...new Set(seedRows.map((r) => r.id))];
  const expParams = [seedIds];
  const conditions = ['r.id = ANY($1::int[])'];

  if (c.scope === 'family') {
    const famIds = [...new Set(seedRows.map((r) => r.family_id).filter(Boolean))];
    if (famIds.length) {
      expParams.push(famIds);
      conditions.push(`r.family_id = ANY($${expParams.length}::int[])`);
    }
  } else if (c.scope === 'household') {
    const hhIds = [...new Set(seedRows.map((r) => r.household_id).filter(Boolean))];
    if (hhIds.length) {
      expParams.push(hhIds);
      conditions.push(`r.household_id = ANY($${expParams.length}::int[])`);
    }
  }

  let statusClause = '';
  if (c.status !== 'all') {
    expParams.push(c.status);
    statusClause = `AND (r.status = $${expParams.length} OR r.id = ANY($1::int[]))`;
  }

  return db.q(
    `${RESIDENT_SELECT} WHERE (${conditions.join(' OR ')}) ${statusClause} ORDER BY ${orderSql(c.sort)} LIMIT 10000`,
    expParams
  );
}

function cellValue(key, r, extraFields) {
  const yes = (b) => (b ? 'Yes' : 'No');
  switch (key) {
    case 'age': return u.age(r.birthdate);
    case 'birthdate': return u.fmtDate(r.birthdate);
    case 'family': return r.family_letter ? `Family ${r.family_letter}` : '';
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

function buildGroups(rows) {
  const hhMap = new Map();
  for (const r of rows) {
    const hhKey = r.household_id ? `hh_${r.household_id}` : 'hh_none';
    if (!hhMap.has(hhKey)) {
      hhMap.set(hhKey, {
        household_id: r.household_id || null,
        household_no: r.household_no || 'Not Assigned to a Household',
        sitio: r.sitio || '',
        address: r.hh_address || '',
        totalMembers: 0,
        familyMap: new Map(),
      });
    }
    const hh = hhMap.get(hhKey);
    hh.totalMembers++;

    const famKey = r.family_id ? `fam_${r.family_id}` : 'fam_none';
    if (!hh.familyMap.has(famKey)) {
      hh.familyMap.set(famKey, {
        family_id: r.family_id || null,
        label: r.family_letter
          ? `Family ${r.family_letter}`
          : (r.household_id ? 'Other Household Members' : 'Individual Residents'),
        members: [],
      });
    }
    hh.familyMap.get(famKey).members.push(r);
  }

  return Array.from(hhMap.values()).map((hh) => ({
    household_id: hh.household_id,
    household_no: hh.household_no,
    sitio: hh.sitio,
    address: hh.address,
    totalMembers: hh.totalMembers,
    families: Array.from(hh.familyMap.values()),
  }));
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
  const groups = c.layout === 'grouped' ? buildGroups(rows) : [];

  const [sitioRow, hhRow] = await Promise.all([
    c.sitio ? db.one('SELECT name FROM sitios WHERE id=$1', [c.sitio]) : null,
    c.household ? db.one('SELECT household_no FROM households WHERE id=$1', [c.household]) : null,
  ]);

  const parts = [];
  if (sitioRow) parts.push('Sitio ' + sitioRow.name);
  if (hhRow) parts.push('Household ' + hhRow.household_no);
  if (c.family && rows[0] && rows[0].family_letter) parts.push(`Family ${rows[0].family_letter}`);
  if (c.status !== 'active' && !(c.id && c.scope === 'person')) parts.push(STATUSES[c.status]);
  if (c.sex) parts.push(c.sex);
  if (c.civil_status) parts.push(c.civil_status);
  if (c.age_min !== '' || c.age_max !== '') parts.push(`Age ${c.age_min !== '' ? c.age_min : 0}${c.age_max !== '' ? '–' + c.age_max : ' and above'}`);
  for (const s of c.sectors) parts.push({ voter: 'Registered voters', is_pwd: 'PWD', is_4ps: '4Ps', senior: 'Senior citizens' }[s]);
  if (c.role !== 'any') parts.push(ROLES[c.role]);
  if (c.scope !== 'person') parts.push(SCOPES[c.scope]);
  for (const f of extraFields) {
    const x = c.xf[f.id];
    if (x && x.eq) parts.push(`${f.label}: ${x.eq}`);
    if (x && (x.min || x.max)) parts.push(`${f.label} ${x.min || ''}–${x.max || ''}${f.unit ? ' ' + f.unit : ''}`);
  }
  if (c.q) parts.push(`Name contains "${c.q}"`);

  const defaultTitle = c.id && rows[0]
    ? (c.scope === 'household' ? `Household Record — ${rows[0].household_no || u.fullName(rows[0])}` : c.scope === 'family' ? `Family Record — ${u.fullName(rows[0])}` : 'Resident record')
    : (c.layout === 'grouped' ? 'List of households and families' : 'List of residents');

  await u.audit(req, 'printed', 'residents', null, `${rows.length} record(s) [${c.layout}]: ${cols.map((k) => labels[k]).join(', ')}`);
  res.render('residents/print-report', {
    title: c.title || defaultTitle,
    rows, groups, cols, labels, layout: c.layout, filters: parts,
    value: (k, r) => cellValue(k, r, extraFields),
    landscape: c.layout !== 'sheets' && cols.length > 6,
  });
});

module.exports = router;