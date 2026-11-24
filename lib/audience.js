// Who receives a text / email sent to "residents": chosen sitios plus optional filters
// (sex, age, sectors, household heads, organizations). Used by every page that sends to residents.
const db = require('../db');
const u = require('./util');

const SECTORS = [
  ['senior', 'Senior citizens (60+)'],
  ['pwd', 'PWD'],
  ['4ps', '4Ps members'],
  ['solo_parent', 'Solo parents'],
  ['voter', 'Registered voters'],
  ['youth', 'Youth (15–30)'],
  ['children', 'Children (below 18)'],
];
const SECTOR_LABEL = Object.fromEntries(SECTORS);

// Reads the filter fields of a form (f_sex, f_age_min, f_age_max, f_sector, f_heads, f_org) or a saved object.
function parse(b = {}, prefix = '') {
  if (prefix) b = Object.fromEntries(Object.entries(b || {}).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]));
  const list = (v) => [].concat(v || []).map((x) => String(x).trim()).filter(Boolean);
  const num = (v) => (v === '' || v === undefined || v === null || Number.isNaN(Number(v)) ? null : Math.max(0, Math.min(130, Math.floor(Number(v)))));
  const f = {
    sex: ['Male', 'Female'].includes(b.f_sex) ? b.f_sex : '',
    ageMin: num(b.f_age_min),
    ageMax: num(b.f_age_max),
    sectors: list(b.f_sector).filter((s) => SECTOR_LABEL[s]),
    heads: !!b.f_heads && b.f_heads !== '0',
    famHeads: !!b.f_fam_heads && b.f_fam_heads !== '0',
    occupation: String(b.f_occupation || '').trim().slice(0, 60),
    orgs: list(b.f_org).slice(0, 30),
    ids: list(b.f_ids).join(',').split(',').map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 2000),
  };
  return f;
}
const isEmpty = (f) => !f || (!(f.ids || []).length && !f.sex && f.ageMin === null && f.ageMax === null && !f.sectors.length && !f.heads && !f.famHeads && !f.occupation && !(f.orgs || []).length);
const toForm = (f) => (f ? { f_sex: f.sex, f_age_min: f.ageMin, f_age_max: f.ageMax, f_sector: f.sectors, f_heads: f.heads ? '1' : '', f_fam_heads: f.famHeads ? '1' : '', f_occupation: f.occupation || '', f_org: f.orgs } : {});

// Plain description, e.g. "Female · age 18–59 · Senior citizens or PWD · household heads · Kababaihan"
function describe(f) {
  if (isEmpty(f)) return '';
  const parts = [];
  if ((f.ids || []).length) parts.push(`${f.ids.length} chosen resident(s)`);
  if (f.sex) parts.push(f.sex);
  if (f.ageMin !== null || f.ageMax !== null) parts.push(f.ageMin !== null && f.ageMax !== null ? `age ${f.ageMin}–${f.ageMax}` : f.ageMin !== null ? `age ${f.ageMin}+` : `age up to ${f.ageMax}`);
  if (f.sectors.length) parts.push(f.sectors.map((s) => SECTOR_LABEL[s]).join(' or '));
  if (f.heads) parts.push('household heads');
  if (f.famHeads) parts.push('family heads');
  if (f.occupation) parts.push(`occupation: ${f.occupation}`);
  if (f.orgs.length) parts.push('member of ' + f.orgs.join(' or '));
  return parts.join(' · ');
}

// Birthdate (YYYY-MM-DD text) of someone who turns `years` today.
const bornYearsAgo = (years) => {
  const t = u.today();
  return `${Number(t.slice(0, 4)) - years}${t.slice(4)}`;
};

// Organization choices (from Settings and organization-type resident fields).
async function orgNames() {
  const settings = await u.getSettings();
  const stats = require('./stats');
  return (await stats.organizationStats(settings)).map((o) => o.name);
}

// Residents (active) of the given sitios (empty = all) matching the filters. Returns [{ id, phone, email, sitio_id }].
async function find(sitioIds, f) {
  const where = ["r.status='active'"];
  const params = [];
  const p = (v) => { params.push(v); return '$' + params.length; };
  const sids = [].concat(sitioIds || []).map(Number).filter((x) => x || x === 0);
  if (sids.length) where.push(`r.sitio_id = ANY(${p(sids)}::int[])`);
  f = f || parse();
  if ((f.ids || []).length) where.push(`r.id = ANY(${p(f.ids)}::int[])`);
  if (f.sex) where.push(`lower(coalesce(r.sex,'')) = lower(${p(f.sex)})`);
  if (f.ageMin !== null) where.push(`coalesce(r.birthdate,'') <> '' AND r.birthdate <= ${p(bornYearsAgo(f.ageMin))}`);
  if (f.ageMax !== null) where.push(`coalesce(r.birthdate,'') <> '' AND r.birthdate > ${p(bornYearsAgo(f.ageMax + 1))}`);
  if (f.sectors.length) {
    const any = [];
    for (const s of f.sectors) {
      if (s === 'senior') any.push(`(coalesce(r.birthdate,'') <> '' AND r.birthdate <= ${p(bornYearsAgo(60))})`);
      if (s === 'pwd') any.push('r.is_pwd');
      if (s === '4ps') any.push('r.is_4ps');
      if (s === 'solo_parent') any.push('r.is_solo_parent');
      if (s === 'voter') any.push('r.voter');
      if (s === 'youth') any.push(`(coalesce(r.birthdate,'') <> '' AND r.birthdate <= ${p(bornYearsAgo(15))} AND r.birthdate > ${p(bornYearsAgo(31))})`);
      if (s === 'children') any.push(`(coalesce(r.birthdate,'') <> '' AND r.birthdate > ${p(bornYearsAgo(18))})`);
    }
    if (any.length) where.push(`(${any.map((x) => `coalesce(${x}, false)`).join(' OR ')})`);
  }
  if (f.heads) where.push('EXISTS (SELECT 1 FROM households h WHERE h.head_resident_id = r.id)');
  if (f.famHeads) where.push('EXISTS (SELECT 1 FROM families fa WHERE fa.head_resident_id = r.id)');
  if (f.occupation) where.push(`coalesce(r.occupation,'') ILIKE '%' || ${p(f.occupation)} || '%'`);
  let rows = await db.q(`SELECT r.id, r.first_name, r.last_name, r.phone, r.email, r.sitio_id, r.extra FROM residents r WHERE ${where.join(' AND ')} LIMIT 20000`, params);
  if ((f.orgs || []).length) {
    const want = new Set(f.orgs.map(orgKey));
    const fields = await require('./stats').orgFieldList();
    rows = rows.filter((r) => require('./stats').orgsOfResident(r.extra, fields).some((o) => want.has(orgKey(o))));
  }
  return rows.map(({ extra, ...r }) => r);
}
const orgKey = (n) => String(n || '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();

module.exports = { SECTORS, SECTOR_LABEL, parse, isEmpty, toForm, describe, find, orgNames };
