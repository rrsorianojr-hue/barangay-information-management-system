// Customizable resident, family, and household print builder & report generator.
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const rf = require('../lib/resident-fields');
const letterhead = require('../lib/letterhead');
const ai = require('../lib/ai');

const FAMILY_LETTER = 'chr(64 + (SELECT count(*) FROM families f2 WHERE f2.household_id=f.household_id AND f2.id<=f.id)::int)';
const HH_ORDER = "coalesce(nullif(regexp_replace(coalesce(h.household_no,''), '\\D', '', 'g'), ''), '999999999')::numeric, h.household_no";

const COLUMNS = [
  ['household_no', 'Household no.'],
  ['full_name', 'Full name'],
  ['last_name', 'Last name'],
  ['first_name', 'First name'],
  ['middle_name', 'Middle name'],
  ['middle_initial', 'Middle initial'],
  ['suffix', 'Suffix'],
  ['sex', 'Sex'],
  ['age', 'Age'],
  ['birthdate', 'Birthdate'],
  ['civil_status', 'Civil status'],
  ['citizenship', 'Citizenship'],
  ['occupation', 'Occupation'],
  ['phone', 'Mobile'],
  ['email', 'Email'],
  ['address', 'Address'],
  ['sitio', 'Sitio'],
  ['family', 'Family'],
  ['role', 'Role / Relationship'],
  ['voter', 'Registered voter'],
  ['is_pwd', 'PWD'],
  ['pwd_id_no', 'PWD ID no.'],
  ['is_4ps', '4Ps'],
  ['four_ps_hh_no', '4Ps Household no.'],
  ['senior', 'Senior citizen'],
  ['senior_id_no', 'Senior Citizen ID no.'],
  ['organizations', 'Organizations'],
  ['remarks', 'Remarks'],
  ['signature_line', 'Signature'],
  ['row_no', 'Auto numbering (#)'],
];

const DEFAULT_COLUMNS = ['household_no', 'full_name', 'sex', 'age', 'birthdate', 'role'];

const PAPER_SIZES = {
  letter: { label: 'Short / Letter (8.5" × 11")', w: '8.5in', h: '11in' },
  folio:  { label: 'Long / Folio (8.5" × 13")', w: '8.5in', h: '13in' },
  legal:  { label: 'Legal (8.5" × 14")', w: '8.5in', h: '14in' },
  a4:     { label: 'A4 (210mm × 297mm)', w: '210mm', h: '297mm' },
  a3:     { label: 'A3 (297mm × 420mm)', w: '297mm', h: '420mm' },
};

const FONT_STYLES = {
  sans:    { label: 'Arial / Helvetica (Clean Sans)', css: 'Arial, Helvetica, sans-serif' },
  serif:   { label: 'Times New Roman / Georgia (Formal Serif)', css: '"Times New Roman", Times, Georgia, serif' },
  calibri: { label: 'Calibri / Segoe UI (Modern Sans)', css: 'Calibri, "Segoe UI", Tahoma, sans-serif' },
  mono:    { label: 'Courier New (Monospace)', css: '"Courier New", Courier, monospace' },
};

const FONT_SIZES = ['8', '9', '10', '11', '12', '13', '14'];

const NAME_FORMATS = {
  last_first:    { label: 'Last, First Middle Suffix (Dela Cruz, Juan Pedro Jr.)', header: 'Full Name (Last, First Middle Suffix)' },
  first_last:    { label: 'First Middle Last Suffix (Juan Pedro Dela Cruz Jr.)', header: 'Full Name (First Middle Last Suffix)' },
  last_first_mi: { label: 'Last, First M. Suffix (Dela Cruz, Juan P. Jr.)', header: 'Full Name (Last, First M. Suffix)' },
  first_mi_last: { label: 'First M. Last Suffix (Juan P. Dela Cruz Jr.)', header: 'Full Name (First M. Last Suffix)' },
};

const BDAY_FORMATS = {
  full:  { label: 'Full date (November 17, 2026)', header: 'Birthdate' },
  short: { label: 'Short month (Nov 17, 2026)', header: 'Birthdate' },
  mdy:   { label: 'MM/DD/YYYY (11/17/2026)', header: 'Birthdate (MM/DD/YYYY)' },
  dmy:   { label: 'DD/MM/YYYY (17/11/2026)', header: 'Birthdate (DD/MM/YYYY)' },
  iso:   { label: 'YYYY-MM-DD (2026-11-17)', header: 'Birthdate (YYYY-MM-DD)' },
  my:    { label: 'Month & Year (November 2026)', header: 'Birthdate (Month & Year)' },
  year:  { label: 'Year only (2026)', header: 'Birth Year' },
};

const FIELD_FORMATS = {
  columns:    'Columns format (Horizontal table — fields across the top)',
  rows:       'Rows format (Vertical list — fields stacked per person)',
  transposed: 'Transposed table (Fields as rows on left, people across)',
};

const STATUSES = {
  active: 'Active',
  pending: 'Awaiting verification',
  deceased: 'Deceased',
  transferred: 'Transferred',
  archived: 'Archived',
  all: 'Any status',
};

const ROLES = {
  any: 'Anyone',
  hh_head: 'Household heads',
  fam_head: 'Family heads (incl. household heads)',
  member: 'Family members (not heads)',
  none: 'Not in a household',
};

const SORTS = {
  household: 'Household & Family (Heads → Spouse → Age)',
  name: 'Last Name (A–Z)',
  name_desc: 'Last Name (Z–A)',
  first_name: 'First Name (A–Z)',
  age: 'Age (Oldest first)',
  age_young: 'Age (Youngest first)',
  birthdate: 'Birthdate (Chronological)',
  sex: 'Sex, then Name',
  civil_status: 'Civil Status, then Name',
};

const SCOPES = {
  person: 'Only matching resident(s)',
  family: 'Include their family members below them',
  household: 'Include their household & all families below them',
};

const WM_POSITIONS = {
  'top-left': 'Above — Left',
  'top-right': 'Above — Right',
  'bottom-left': 'Below — Left',
  'bottom-right': 'Below — Right',
};

const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const arr = (v) => [].concat(v == null ? [] : v).map(String);
const yearsAgo = (n) => { const t = u.today(); return `${Number(t.slice(0, 4)) - n}${t.slice(4)}`; };

async function availableOrganizations(s = {}) {
  const orgSet = new Set();
  // 1. Load Admin-defined organization categories from settings if present
  if (s && s.org_categories) {
    try {
      const parsed = JSON.parse(s.org_categories);
      if (Array.isArray(parsed)) {
        parsed.forEach((o) => {
          const clean = String(o || '').trim();
          if (clean) orgSet.add(clean);
        });
      }
    } catch (e) {
      String(s.org_categories).split(/[\n,]+/).forEach((o) => {
        const clean = o.trim();
        if (clean) orgSet.add(clean);
      });
    }
  }
  // 2. Also include any organizations already saved on resident records
  const rows = await db.q("SELECT extra FROM residents WHERE extra IS NOT NULL AND extra <> '' AND extra <> '{}'");
  for (const row of rows) {
    const ex = rf.extraOf(row);
    if (Array.isArray(ex._orgs)) {
      for (const o of ex._orgs) {
        const clean = String(o || '').trim();
        if (clean) orgSet.add(clean);
      }
    }
  }
  return Array.from(orgSet).sort((a, b) => {
    if (a === 'Other') return 1;
    if (b === 'Other') return -1;
    return a.localeCompare(b);
  });
}

async function options(s = {}) {
  const [sitios, households, families, extraFields, organizations, globalRaw] = await Promise.all([
    db.q('SELECT id, name FROM sitios ORDER BY name'),
    db.q(`SELECT h.id, h.household_no, h.sitio_id, s.name AS sitio, r.first_name, r.middle_name, r.last_name, r.suffix
          FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=h.head_resident_id
          ORDER BY s.name NULLS LAST, ${HH_ORDER}`),
    db.q(`SELECT f.id, f.household_id, h.household_no, h.sitio_id, s.name AS sitio, ${FAMILY_LETTER} AS letter,
            r.first_name, r.middle_name, r.last_name, r.suffix
          FROM families f JOIN households h ON h.id=f.household_id LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=f.head_resident_id
          ORDER BY s.name NULLS LAST, ${HH_ORDER}, f.id`),
    rf.all(),
    availableOrganizations(s),
    letterhead.getGlobal(),
  ]);
  const globalLh = letterhead.resolveConfig(globalRaw, s, 'auto');
  return {
    sitios, households, families, extraFields, organizations, globalLh,
    lhFonts: letterhead.FONT_OPTIONS,
    lhSizes: letterhead.SIZE_OPTIONS,
    columns: COLUMNS, statuses: STATUSES, roles: ROLES, sorts: SORTS, scopes: SCOPES,
    paperSizes: PAPER_SIZES, fontStyles: FONT_STYLES, fontSizes: FONT_SIZES,
    nameFormats: NAME_FORMATS, bdayFormats: BDAY_FORMATS, fieldFormats: FIELD_FORMATS,
    wmPositions: WM_POSITIONS,
  };
}

function choicesFrom(q, extraFields, globalRaw = {}, s = {}) {
  const rawCols = q.cols !== undefined ? arr(q.cols).filter(Boolean) : DEFAULT_COLUMNS;
  const cols = rawCols.length ? rawCols : (q.cols !== undefined ? [] : DEFAULT_COLUMNS);
  const id = u.toInt(q.id) || 0;
  const scope = SCOPES[q.scope] ? q.scope : 'person';
  const defaultStatus = id && scope === 'person' ? 'all' : 'active';
  const defaultLayout = id && scope === 'person' ? 'sheets' : 'table';
  const layout = ['table', 'sheets', 'grouped'].includes(q.layout) ? q.layout : defaultLayout;
  const field_format = FIELD_FORMATS[q.field_format] ? q.field_format : 'columns';

  const customColLabels = {};
  for (const [k, v] of Object.entries(q)) {
    if (k.startsWith('cc_label_')) {
      const colKey = k.slice('cc_label_'.length);
      customColLabels[colKey] = String(v || '').trim().slice(0, 80) || 'Custom Column';
    }
  }

  const customLabels = arr(q.custom_label);
  const customValues = arr(q.custom_value);
  const customFields = [];
  const maxCustom = Math.max(customLabels.length, customValues.length);
  for (let i = 0; i < maxCustom; i++) {
    const label = String(customLabels[i] || '').trim().slice(0, 80);
    const value = String(customValues[i] || '').trim().slice(0, 200);
    if (label || value) customFields.push({ label, value });
  }

  const sigLabels = arr(q.sig_label);
  const sigNames = arr(q.sig_name);
  const sigTitles = arr(q.sig_title);
  const signatories = [];
  const maxSig = Math.max(sigLabels.length, sigNames.length, sigTitles.length);
  for (let i = 0; i < maxSig; i++) {
    const label = String(sigLabels[i] || '').trim().slice(0, 80);
    const name = String(sigNames[i] || '').trim().slice(0, 120);
    const title = String(sigTitles[i] || '').trim().slice(0, 120);
    if (label || name || title) signatories.push({ label, name, title });
  }

  const disclosure = String(q.disclosure || '').trim().slice(0, 1000);
  const hasSigContent = signatories.length > 0 || Boolean(disclosure);
  let sig_placement = ['none', 'end', 'every'].includes(q.sig_placement) ? q.sig_placement : 'none';
  if (sig_placement === 'none' && hasSigContent && q.sig_explicit_none !== '1') {
    sig_placement = 'end';
  }

  const lhMode = ['auto', 'change', 'delete'].includes(q.lh_mode) ? q.lh_mode : 'auto';
  const lh = lhMode === 'delete'
    ? { mode: 'delete' }
    : lhMode === 'change'
      ? letterhead.resolveConfig(letterhead.parseFromBody(q, globalRaw), s, 'change')
      : letterhead.resolveConfig(globalRaw, s, 'auto');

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
    org: String(q.org || '').trim(),
    org_role: String(q.org_role || '').trim(),
    role: ROLES[q.role] ? q.role : 'any',
    sort: SORTS[q.sort] ? q.sort : (id && scope === 'person' ? 'name' : 'household'),
    layout,
    field_format,
    rows_cols: ['1', '2', '3'].includes(String(q.rows_cols)) ? String(q.rows_cols) : '1',
    paper: PAPER_SIZES[q.paper] ? q.paper : 'folio',
    orientation: ['auto', 'portrait', 'landscape'].includes(q.orientation) ? q.orientation : 'auto',
    font_style: FONT_STYLES[q.font_style] ? q.font_style : 'sans',
    font_size: FONT_SIZES.includes(String(q.font_size)) ? String(q.font_size) : '10',
    lh,
    title: String(q.title || '').trim().slice(0, 150),
    subtitle: String(q.subtitle || '').trim().slice(0, 200),
    print_date: String(q.print_date || '').trim().slice(0, 80),
    header_align: ['left', 'center', 'right'].includes(q.header_align) ? q.header_align : 'center',
    title_size: ['2', '4', '6', '8'].includes(String(q.title_size)) ? String(q.title_size) : '4',
    title_case: ['uppercase', 'none', 'capitalize'].includes(q.title_case) ? q.title_case : 'uppercase',
    header_border: ['none', 'single', 'double'].includes(q.header_border) ? q.header_border : 'none',
    meta_layout: ['inline', 'stacked'].includes(q.meta_layout) ? q.meta_layout : 'inline',
    customFields,
    wm_date: arr(q.wm_date).includes('1'),
    wm_date_pos: WM_POSITIONS[q.wm_date_pos] ? q.wm_date_pos : 'top-right',
    wm_doc: arr(q.wm_doc).includes('1'),
    wm_doc_text: String(q.wm_doc_text || '').trim().slice(0, 150),
    wm_doc_pos: WM_POSITIONS[q.wm_doc_pos] ? q.wm_doc_pos : 'top-left',
    wm_link: arr(q.wm_link).includes('1'),
    wm_link_pos: WM_POSITIONS[q.wm_link_pos] ? q.wm_link_pos : 'bottom-left',
    name_format: NAME_FORMATS[q.name_format] ? q.name_format : 'last_first',
    bday_format: BDAY_FORMATS[q.bday_format] ? q.bday_format : 'full',
    repeat_hh: arr(q.repeat_hh).includes('1'),
    always_fam_letter: arr(q.always_fam_letter).includes('1'),
    show_group_banners: arr(q.show_group_banners).includes('1'),
    space_household: ['0', '16', '24', '32', '48', 'page'].includes(String(q.space_household)) ? String(q.space_household) : '0',
    space_family: ['0', '10', '14', '20', '32'].includes(String(q.space_family)) ? String(q.space_family) : '0',
    space_after_head: ['0', '8', '16', '24'].includes(String(q.space_after_head)) ? String(q.space_after_head) : '0',
    disclosure,
    sig_placement,
    signatories,
    cols,
    customColLabels,
    xf: {},
  };

  for (const f of extraFields) {
    c.xf[f.id] = { eq: String(q['xf' + f.id] || ''), min: String(q['xmin' + f.id] || ''), max: String(q['xmax' + f.id] || '') };
  }
  return c;
}

const RESIDENT_SELECT = `
  SELECT r.*, s.name AS sitio, h.household_no, h.head_resident_id AS hh_head,
    f.head_resident_id AS fam_head,
    CASE WHEN f.id IS NULL THEN NULL ELSE ${FAMILY_LETTER} END AS family_letter
  FROM residents r
  LEFT JOIN sitios s ON s.id=r.sitio_id
  LEFT JOIN households h ON h.id=r.household_id
  LEFT JOIN families f ON f.id=r.family_id
`;

const SPOUSE_RANK = `CASE WHEN lower(coalesce(r.relation_to_head, '')) ~ '(wife|husband|spouse|partner|live-in|asawa)' THEN 0 ELSE 1 END ASC`;

function memberSortSql(sort) {
  switch (sort) {
    case 'name':         return 'r.last_name ASC, r.first_name ASC';
    case 'name_desc':    return 'r.last_name DESC, r.first_name DESC';
    case 'first_name':   return 'r.first_name ASC, r.last_name ASC';
    case 'age':          return 'r.birthdate ASC NULLS LAST, r.last_name ASC';
    case 'age_young':    return 'r.birthdate DESC NULLS LAST, r.last_name ASC';
    case 'birthdate':    return 'r.birthdate ASC NULLS LAST, r.last_name ASC';
    case 'sex':          return 'r.sex NULLS LAST, r.last_name ASC, r.first_name ASC';
    case 'civil_status': return 'r.civil_status NULLS LAST, r.last_name ASC, r.first_name ASC';
    default:
      return `(r.id = h.head_resident_id) DESC, (r.id = f.head_resident_id) DESC, ${SPOUSE_RANK}, r.birthdate ASC NULLS LAST, r.last_name ASC, r.first_name ASC`;
  }
}

function orderSql(sort, keepHierarchy) {
  const memberOrder = memberSortSql(sort);
  if (keepHierarchy || sort === 'household') {
    return `s.name NULLS LAST, ${HH_ORDER}, (r.household_id IS NOT NULL AND f.id IS NULL) ASC, f.id NULLS LAST, ${memberOrder}`;
  }
  return memberOrder;
}

function applyExtraFieldFilters(rows, c, extraFields) {
  let out = rows;

  // 1. Dynamic Organization Membership filter
  if (c.org === '__any__') {
    out = out.filter((r) => {
      const orgs = rf.extraOf(r)._orgs;
      return Array.isArray(orgs) && orgs.length > 0;
    });
  } else if (c.org === '__none__') {
    out = out.filter((r) => {
      const orgs = rf.extraOf(r)._orgs;
      return !Array.isArray(orgs) || orgs.length === 0;
    });
  } else if (c.org) {
    const target = c.org.toLowerCase();
    out = out.filter((r) => {
      const ex = rf.extraOf(r);
      const orgs = Array.isArray(ex._orgs) ? ex._orgs : [];
      return orgs.some((o) => String(o).toLowerCase() === target)
        || (ex._org_other && String(ex._org_other).toLowerCase().includes(target));
    });
  }

  // 2. Specific Organizational Involvement / Position / Role filter
  if (c.org_role) {
    const roleTarget = c.org_role.toLowerCase();
    out = out.filter((r) => {
      const ex = rf.extraOf(r);
      const roleMap = ex._org_roles && typeof ex._org_roles === 'object' ? Object.values(ex._org_roles) : [];
      const searchable = [
        ...(Array.isArray(ex._orgs) ? ex._orgs : []),
        ex._org_other || '',
        ...roleMap,
        r.remarks || '',
      ].join(' ').toLowerCase();
      return searchable.includes(roleTarget);
    });
  }

  // 3. Dynamic Admin Custom Resident Fields filter (auto-adjusts as new fields are added)
  for (const f of extraFields) {
    const x = c.xf[f.id];
    if (!x) continue;
    if (x.eq) {
      out = out.filter((r) => {
        const raw = rf.extraOf(r)[f.id];
        if (Array.isArray(raw)) {
          return raw.some((item) => String(item).toLowerCase() === x.eq.toLowerCase());
        }
        const v = String(raw || '');
        return f.type === 'text' ? v.toLowerCase().includes(x.eq.toLowerCase()) : v === x.eq;
      });
    }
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

  const keepHierarchy = c.scope !== 'person' || c.layout === 'grouped' || c.sort === 'household';

  let seedRows = await db.q(
    `${RESIDENT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderSql(c.sort, keepHierarchy)} LIMIT 10000`,
    params
  );
  seedRows = applyExtraFieldFilters(seedRows, c, extraFields);

  if (c.scope === 'person' || !seedRows.length) return seedRows;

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
    `${RESIDENT_SELECT} WHERE (${conditions.join(' OR ')}) ${statusClause} ORDER BY ${orderSql(c.sort, true)} LIMIT 10000`,
    expParams
  );
}

function formatName(r, fmt) {
  const first = (r.first_name || '').trim();
  const mid = (r.middle_name || '').trim();
  const mi = mid ? mid[0].toUpperCase() + '.' : '';
  const last = (r.last_name || '').trim();
  const suf = (r.suffix || '').trim();

  if (fmt === 'first_last') return [first, mid, last, suf].filter(Boolean).join(' ');
  if (fmt === 'last_first_mi') {
    const right = [first, mi, suf].filter(Boolean).join(' ');
    return last ? `${last}, ${right}` : right;
  }
  if (fmt === 'first_mi_last') return [first, mi, last, suf].filter(Boolean).join(' ');
  const right = [first, mid, suf].filter(Boolean).join(' ');
  return last ? `${last}, ${right}` : right;
}

function formatBirthdate(raw, fmt) {
  if (!raw) return '';
  let year, monthIdx, day, mm, dd;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    year = String(raw.getFullYear());
    monthIdx = raw.getMonth();
    day = raw.getDate();
    mm = String(monthIdx + 1).padStart(2, '0');
    dd = String(day).padStart(2, '0');
  } else {
    const m = String(raw).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return u.fmtDate(raw);
    year = m[1];
    monthIdx = Number(m[2]) - 1;
    day = Number(m[3]);
    mm = m[2];
    dd = m[3];
  }
  const mFull = MONTHS_FULL[monthIdx] || mm;
  const mShort = MONTHS_SHORT[monthIdx] || mm;

  switch (fmt) {
    case 'short': return `${mShort} ${day}, ${year}`;
    case 'mdy':   return `${mm}/${dd}/${year}`;
    case 'dmy':   return `${dd}/${mm}/${year}`;
    case 'iso':   return `${year}-${mm}-${dd}`;
    case 'my':    return `${mFull} ${year}`;
    case 'year':  return year;
    default:      return `${mFull} ${day}, ${year}`;
  }
}

function buildGroups(rows, c) {
  const hhMap = new Map();
  for (const r of rows) {
    const hhKey = r.household_id ? `hh_${r.household_id}` : `solo_${r.id}`;
    if (!hhMap.has(hhKey)) {
      hhMap.set(hhKey, {
        household_id: r.household_id || null,
        household_no: r.household_no || '',
        sitio: r.sitio || '',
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
        letter: r.family_letter || '',
        label: r.family_letter
          ? `Family ${r.family_letter}`
          : (r.household_id ? 'Other Household Members' : 'Individual Resident'),
        headName: '',
        members: [],
      });
    }
    const fam = hh.familyMap.get(famKey);
    if (r.id === r.fam_head || (!fam.headName && r.id === r.hh_head)) {
      fam.headName = formatName(r, c.name_format);
    }
    fam.members.push(r);
  }

  return Array.from(hhMap.values()).map((hh) => {
    const families = Array.from(hh.familyMap.values()).map((fam) => {
      const showLetter = fam.letter && (hh.familyMap.size > 1 || c.always_fam_letter);
      const displayCode = hh.household_no
        ? (showLetter ? `${hh.household_no} ${fam.letter}` : hh.household_no)
        : '';
      return { ...fam, displayCode };
    });
    return {
      household_id: hh.household_id,
      household_no: hh.household_no,
      sitio: hh.sitio,
      totalMembers: hh.totalMembers,
      families,
    };
  });
}

function cellValue(key, r, extraFields, c, ctx = {}) {
  const yes = (b) => (b ? 'Yes' : 'No');
  if (key.startsWith('cc_')) return '';
  const extraObj = rf.extraOf(r);
  switch (key) {
    case 'row_no':
      return ctx.rowNum != null ? ctx.rowNum : '';
    case 'household_no':
      if (ctx.isFirstInUnit === false && !c.repeat_hh) return '';
      return ctx.unitCode !== undefined ? ctx.unitCode : (r.household_no || '');
    case 'full_name':
      return formatName(r, c.name_format);
    case 'middle_initial':
      return r.middle_name ? r.middle_name.trim()[0].toUpperCase() + '.' : '';
    case 'age':
      return u.age(r.birthdate);
    case 'birthdate':
      return formatBirthdate(r.birthdate, c.bday_format);
    case 'family':
      return r.family_letter ? `Family ${r.family_letter}` : '';
    case 'role':
      return r.id === r.hh_head ? 'Household head' : r.id === r.fam_head ? 'Family head' : (r.relation_to_head || (r.household_id ? 'Member' : ''));
    case 'voter':
      return yes(r.voter);
    case 'is_pwd':
      return yes(r.is_pwd);
    case 'pwd_id_no':
      return r.is_pwd && extraObj._pwd_id_no ? extraObj._pwd_id_no : '';
    case 'is_4ps':
      return yes(r.is_4ps);
    case 'four_ps_hh_no':
      return r.is_4ps && extraObj._four_ps_hh_no ? extraObj._four_ps_hh_no : '';
    case 'senior':
      return yes(u.age(r.birthdate) >= 60);
    case 'senior_id_no':
      return u.age(r.birthdate) >= 60 && extraObj._senior_id_no ? extraObj._senior_id_no : '';
    case 'organizations': {
      if (!Array.isArray(extraObj._orgs) || !extraObj._orgs.length) return '';
      const roleMap = extraObj._org_roles && typeof extraObj._org_roles === 'object' ? extraObj._org_roles : {};
      return extraObj._orgs
        .map((o) => {
          const base = o === 'Other' && extraObj._org_other ? `Other (${extraObj._org_other})` : o;
          return roleMap[o] ? `${base} — ${roleMap[o]}` : base;
        })
        .join(', ');
    }
    case 'signature_line':
      return '';
    default:
      if (/^x\d+$/.test(key)) {
        const f = extraFields.find((e) => e.key === key);
        const val = extraObj[f && f.id];
        if (Array.isArray(val)) return val.join(', ');
        return f ? rf.display(f, val) : '';
      }
      return r[key] == null ? '' : r[key];
  }
}

router.get('/residents/print', async (req, res) => {
  const s = res.locals.settings || {};
  const [o, globalRaw] = await Promise.all([options(s), letterhead.getGlobal()]);
  const c = choicesFrom(req.query, o.extraFields, globalRaw, s);
  const one = c.id ? await db.one('SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE id=$1', [c.id]) : null;
  res.render('residents/print-builder', { title: 'Print residents', ...o, c, one });
});

async function renderPrintReport(req, res) {
  const q = req.method === 'POST' ? req.body : req.query;
  const s = res.locals.settings || {};
  const [extraFields, globalRaw] = await Promise.all([rf.all(), letterhead.getGlobal()]);
  const c = choicesFrom(q, extraFields, globalRaw, s);
  const nameHeader = (NAME_FORMATS[c.name_format] || NAME_FORMATS.last_first).header;
  const bdayHeader = (BDAY_FORMATS[c.bday_format] || BDAY_FORMATS.full).header;

  const labels = Object.fromEntries([
    ...COLUMNS,
    ['full_name', nameHeader],
    ['birthdate', bdayHeader],
    ['row_no', '#'],
    ...extraFields.map((f) => [f.key, f.label + (f.unit ? ` (${f.unit})` : '')]),
    ...Object.entries(c.customColLabels),
    ['photo', 'Photo'],
  ]);
  const cols = c.cols.filter((k) => labels[k] !== undefined);
  const rows = await findResidents(c, extraFields);
  const groups = buildGroups(rows, c);

  const paper = PAPER_SIZES[c.paper] || PAPER_SIZES.folio;
  const font = FONT_STYLES[c.font_style] || FONT_STYLES.sans;
  const isLandscape = c.orientation === 'landscape'
    ? true
    : c.orientation === 'portrait'
      ? false
      : (c.layout !== 'sheets' && c.field_format === 'columns' && cols.length > 6);

  const pageWidth = isLandscape ? paper.h : paper.w;
  const pageHeight = isLandscape ? paper.w : paper.h;

  await u.audit(req, 'printed', 'residents', null, `${rows.length} record(s) [${c.layout}/${c.field_format}]: ${cols.map((k) => labels[k]).join(', ')}`);
  res.render('residents/print-report', {
    lh: c.lh,
    title: c.title,
    subtitle: c.subtitle,
    printDate: c.print_date,
    customFields: c.customFields,
    disclosure: c.disclosure,
    signatories: c.signatories,
    rows,
    groups,
    cols,
    labels,
    c,
    layout: c.layout,
    fieldFormat: c.field_format,
    rowsCols: c.rows_cols,
    pageWidth,
    pageHeight,
    fontCss: font.css,
    fontSize: c.font_size,
    value: (k, r, ctx) => cellValue(k, r, extraFields, c, ctx),
    formatName: (r) => formatName(r, c.name_format),
    landscape: isLandscape,
  });
}

router.get('/residents/print/report', renderPrintReport);
router.post('/residents/print/report', express.urlencoded({ extended: true, limit: '4mb' }), renderPrintReport);

router.post('/residents/print/ai-title', express.json(), async (req, res) => {
  try {
    const result = await ai.suggestPrintTitle(req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Could not generate title.' });
  }
});

module.exports = router;