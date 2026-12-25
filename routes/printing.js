// RBAC-locked resident, family, and household print builder, National ID-style Barangay ID, Household Stickers, ExcelJS & Form Auto-Fill.
const express = require('express');
const router = express.Router();
const docxForm = require('../lib/docx-form');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const XLSX = require('xlsx');
const ExcelJS = require('exceljs');
const db = require('../db');
const u = require('../lib/util');
const rf = require('../lib/resident-fields');
const letterhead = require('../lib/letterhead');
const ai = require('../lib/ai');

const FAMILY_LETTER = 'chr(64 + (SELECT count(*) FROM families f2 WHERE f2.household_id=f.household_id AND f2.id<=f.id)::int)';
const HH_ORDER = "coalesce(nullif(regexp_replace(coalesce(h.household_no,''), '\\D', '', 'g'), ''), '999999999')::numeric, h.household_no";

let docKindReady = false;
async function ensureDocKind() {
  if (docKindReady) return;
  try {
    await db.q("ALTER TABLE documents ADD COLUMN IF NOT EXISTS doc_kind TEXT DEFAULT 'certificate'");
    docKindReady = true;
  } catch (e) { /* ignore if already exists */ }
}

// RBAC Guard: Only authenticated Barangay Staff / Admins may access bulk printing, IDs, and stickers
router.use(['/residents/print', '/residents/form-fill', '/residents/:id/barangay-id'], u.requireStaff);
// These pages expose resident records, so they follow the same Print permission as the Residents module.
router.use(['/residents/print', '/residents/form-fill', '/residents/:id/barangay-id'], (req, res, next) => {
  if (u.canPrintModule(req.user, 'residents')) return next();
  const msg = 'Your role does not have permission to print resident records. Ask an administrator to update your permissions under Users.';
  if (/application\/json/.test(req.get('accept') || '')) return res.status(403).json({ ok: false, error: msg });
  return res.status(403).render('error', { title: 'Access Restricted', message: msg });
});

function getUserAllowedSitios(user) {
  if (!user || user.role === 'admin') return null; // null = unrestricted
  if (typeof u.allowedSitios === 'function') return u.allowedSitios(user);
  if (Array.isArray(user.sitio_ids) && user.sitio_ids.length) return user.sitio_ids.map(Number).filter(Boolean);
  if (user.sitio_id) return [Number(user.sitio_id)];
  return null;
}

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
  ['age_months', 'Age (Months)'],
  ['age_ym', 'Age (Years & Months)'],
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
  ['is_osy', 'Out of School Youth (OSY)'],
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
  letter: { label: 'Short / Letter (8.5" × 11")', w: '8.5in', h: '11in', excelCode: 1 },
  folio:  { label: 'Long / Folio (8.5" × 13")', w: '8.5in', h: '13in', excelCode: 14 },
  legal:  { label: 'Legal (8.5" × 14")', w: '8.5in', h: '14in', excelCode: 5 },
  a4:     { label: 'A4 (210mm × 297mm)', w: '210mm', h: '297mm', excelCode: 9 },
  a3:     { label: 'A3 (297mm × 420mm)', w: '297mm', h: '420mm', excelCode: 8 },
};

const FONT_STYLES = {
  sans:    { label: 'Arial / Helvetica (Clean Sans)', css: 'Arial, Helvetica, sans-serif', excel: 'Arial' },
  serif:   { label: 'Times New Roman / Georgia (Formal Serif)', css: '"Times New Roman", Times, Georgia, serif', excel: 'Times New Roman' },
  calibri: { label: 'Calibri / Segoe UI (Modern Sans)', css: 'Calibri, "Segoe UI", Tahoma, sans-serif', excel: 'Calibri' },
  mono:    { label: 'Courier New (Monospace)', css: '"Courier New", Courier, monospace', excel: 'Courier New' },
};

const FONT_SIZES = ['8', '9', '10', '11', '12', '13', '14'];

const AGE_FORMATS = {
  years:  { label: 'Years only (e.g. 24)', header: 'Age' },
  months: { label: 'Months only (e.g. 18 mos)', header: 'Age (Months)' },
  ym:     { label: 'Years & Months (e.g. 2 yrs, 4 mos)', header: 'Age (Yrs & Mos)' },
};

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
const monthsAgo = (m) => {
  const [ty, tm, td] = u.today().split('-').map(Number);
  const dt = new Date(Date.UTC(ty, tm - 1 - m, td));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
};

function isResidentOsy(r) {
  const ex = rf.extraOf(r);
  if (ex._is_osy === true || ex._is_osy === '1' || ex._is_osy === 'Yes') return true;
  return Object.entries(ex).some(([k, v]) => !k.startsWith('_') && String(v).toLowerCase().includes('out of school'));
}

async function availableOrganizations(s = {}) {
  const orgSet = new Set();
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

async function availableOccupations() {
  const rows = await db.q("SELECT DISTINCT trim(occupation) AS occ FROM residents WHERE occupation IS NOT NULL AND trim(occupation) <> '' ORDER BY occ");
  return rows.map((r) => r.occ);
}

async function options(s = {}, allowedSitios = null) {
  const sitioFilterSql = allowedSitios ? 'WHERE id = ANY($1::int[])' : '';
  const sitioParams = allowedSitios ? [allowedSitios] : [];

  const [sitios, households, families, extraFields, organizations, occupations, globalRaw] = await Promise.all([
    db.q(`SELECT id, name FROM sitios ${sitioFilterSql} ORDER BY name`, sitioParams),
    db.q(`SELECT h.id, h.household_no, h.sitio_id, s.name AS sitio, r.first_name, r.middle_name, r.last_name, r.suffix
          FROM households h LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=h.head_resident_id
          ${allowedSitios ? 'WHERE h.sitio_id = ANY($1::int[])' : ''}
          ORDER BY s.name NULLS LAST, ${HH_ORDER}`, sitioParams),
    db.q(`SELECT f.id, f.household_id, h.household_no, h.sitio_id, s.name AS sitio, ${FAMILY_LETTER} AS letter,
            r.first_name, r.middle_name, r.last_name, r.suffix
          FROM families f JOIN households h ON h.id=f.household_id LEFT JOIN sitios s ON s.id=h.sitio_id LEFT JOIN residents r ON r.id=f.head_resident_id
          ${allowedSitios ? 'WHERE h.sitio_id = ANY($1::int[])' : ''}
          ORDER BY s.name NULLS LAST, ${HH_ORDER}, f.id`, sitioParams),
    rf.all(),
    availableOrganizations(s),
    availableOccupations(),
    letterhead.getGlobal(),
  ]);
  const globalLh = letterhead.resolveConfig(globalRaw, s, 'auto');
  return {
    sitios, households, families, extraFields, organizations, occupations, globalLh,
    lhFonts: letterhead.FONT_OPTIONS,
    lhSizes: letterhead.SIZE_OPTIONS,
    columns: COLUMNS, statuses: STATUSES, roles: ROLES, sorts: SORTS, scopes: SCOPES,
    paperSizes: PAPER_SIZES, fontStyles: FONT_STYLES, fontSizes: FONT_SIZES,
    ageFormats: AGE_FORMATS, nameFormats: NAME_FORMATS, bdayFormats: BDAY_FORMATS, fieldFormats: FIELD_FORMATS,
    wmPositions: WM_POSITIONS,
  };
}

function choicesFrom(q, extraFields, globalRaw = {}, s = {}, allowedSitios = null) {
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

  let sitioList = arr(q.sitios || q.sitio).map((x) => u.toInt(x)).filter(Boolean);
  if (allowedSitios) {
    sitioList = sitioList.length
      ? sitioList.filter((sid) => allowedSitios.includes(sid))
      : [...allowedSitios];
  }

  const sexList = arr(q.sexes || q.sex).filter((x) => ['Male', 'Female'].includes(x));
  const civilList = arr(q.civil_statuses || q.civil_status).map((x) => String(x || '').trim()).filter(Boolean);
  const occupationList = arr(q.occupations || q.occupation).map((x) => String(x || '').trim()).filter(Boolean);

  const c = {
    id,
    scope,
    q: String(q.q || '').trim(),
    sitios: sitioList,
    sitio: sitioList.length === 1 ? sitioList[0] : 0,
    household: u.toInt(q.household) || 0,
    family: u.toInt(q.family) || 0,
    status: STATUSES[q.status] ? q.status : defaultStatus,
    sexes: sexList,
    sex: sexList.length === 1 ? sexList[0] : '',
    civil_statuses: civilList,
    civil_status: civilList.length === 1 ? civilList[0] : '',
    occupations: occupationList,
    occupation_q: String(q.occupation_q || '').trim(),
    age_unit: ['years', 'months'].includes(q.age_unit) ? q.age_unit : 'years',
    age_min: q.age_min === '' || q.age_min == null ? '' : u.toInt(q.age_min),
    age_max: q.age_max === '' || q.age_max == null ? '' : u.toInt(q.age_max),
    age_format: AGE_FORMATS[q.age_format] ? q.age_format : 'years',
    sectors: arr(q.sectors),
    four_ps_filter: ['yes', 'no'].includes(q.four_ps_filter) ? q.four_ps_filter : '',
    osy_filter: ['yes', 'no'].includes(q.osy_filter) ? q.osy_filter : '',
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
    sitio_page_break: arr(q.sitio_page_break).includes('1'),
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
    f.head_resident_id AS fam_head, f.family_hh_no,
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

  if (c.sectors.includes('is_osy') || c.osy_filter === 'yes') {
    out = out.filter((r) => isResidentOsy(r));
  } else if (c.osy_filter === 'no') {
    out = out.filter((r) => !isResidentOsy(r));
  }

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
  if (c.sitios && c.sitios.length) where.push(`r.sitio_id = ANY(${p(c.sitios)}::int[])`);
  if (c.household) where.push(`r.household_id=${p(c.household)}`);
  if (c.family) where.push(`r.family_id=${p(c.family)}`);
  if (c.sexes && c.sexes.length) where.push(`r.sex = ANY(${p(c.sexes)}::text[])`);
  if (c.civil_statuses && c.civil_statuses.length) where.push(`r.civil_status = ANY(${p(c.civil_statuses)}::text[])`);
  if (c.occupations && c.occupations.length) where.push(`trim(coalesce(r.occupation,'')) = ANY(${p(c.occupations)}::text[])`);
  if (c.occupation_q) where.push(`coalesce(r.occupation,'') ILIKE '%'||${p(c.occupation_q)}||'%'`);
  if (c.q) where.push(`(r.first_name||' '||coalesce(r.middle_name,'')||' '||r.last_name) ILIKE '%'||${p(c.q)}||'%'`);

  if (c.age_min !== '' && c.age_min != null) {
    const cutoffMin = c.age_unit === 'months' ? monthsAgo(c.age_min) : yearsAgo(c.age_min);
    where.push(`r.birthdate IS NOT NULL AND r.birthdate <= ${p(cutoffMin)}`);
  }
  if (c.age_max !== '' && c.age_max != null) {
    const cutoffMax = c.age_unit === 'months' ? monthsAgo(c.age_max + 1) : yearsAgo(c.age_max + 1);
    where.push(`r.birthdate IS NOT NULL AND r.birthdate > ${p(cutoffMax)}`);
  }

  if (c.sectors.includes('voter')) where.push('r.voter');
  if (c.sectors.includes('is_pwd')) where.push('r.is_pwd');
  if (c.sectors.includes('is_4ps') || c.four_ps_filter === 'yes') where.push('r.is_4ps');
  if (c.four_ps_filter === 'no') where.push('NOT coalesce(r.is_4ps, false)');
  if (c.sectors.includes('senior')) where.push(`r.birthdate IS NOT NULL AND r.birthdate <= ${p(yearsAgo(60))}`);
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
      return u.ageDetailed(r.birthdate, c.age_format);
    case 'age_months':
      return u.ageDetailed(r.birthdate, 'months');
    case 'age_ym':
      return u.ageDetailed(r.birthdate, 'ym');
    case 'birthdate':
      return formatBirthdate(r.birthdate, c.bday_format);
    case 'family':
      return r.family_letter ? `Family ${r.family_letter}` : '';
    case 'role':
      return r.id === r.hh_head ? 'Household head' : r.id === r.fam_head ? 'Family head' : (r.relation_to_head || (r.household_id ? 'Member' : ''));
    case 'voter':
      return yes(r.voter);
    case 'is_osy':
      return yes(isResidentOsy(r));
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

router.post('/residents/print/preview-data', express.urlencoded({extended:true,limit:'2mb'}), async (req,res) => {
  const s = res.locals.settings || {}, as = getUserAllowedSitios(req.user);
  const { c, labels, cols, rows } = await prepareReportContext(req.body, s, as);
  const sample = rows.slice(0,40).map((r,i)=>({cells:cols.map(k=>k==='row_no'?String(i+1):String(r[k]??''))}));
  res.json({ ok:true, count:rows.length, headers:cols.map(k=>labels[k]||k), sample, paper:PAPER_SIZES[c.paper]||PAPER_SIZES.folio });
});
router.post('/residents/print/templates', express.json({limit:'1mb'}), async (req,res) => {
  const raw = await db.one("SELECT value FROM settings WHERE key='resident_print_templates'").catch(()=>null);
  let list = []; try { list = JSON.parse(raw?.value||'[]'); } catch {}
  const { action, id, name, data } = req.body || {};
  if (action==='save') { const it={id:id||String(Date.now()),name:String(name||'Report Template').trim(),data}; const i=list.findIndex(x=>x.id===it.id); if(i>=0)list[i]=it; else list.unshift(it); }
  else if (action==='rename') { const it=list.find(x=>x.id===id); if(it&&name) it.name=String(name).trim(); }
  else if (action==='delete') { list=list.filter(x=>x.id!==id); }
  await db.q("INSERT INTO settings(key,value) VALUES('resident_print_templates',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[JSON.stringify(list)]);
  res.json({ ok:true, templates:list });
});
router.get('/residents/print', async (req, res) => {
  const s = res.locals.settings || {};
  const allowedSitios = getUserAllowedSitios(req.user);
  const [o, globalRaw, officials, tplRow] = await Promise.all([options(s, allowedSitios), letterhead.getGlobal(), db.q('SELECT id,name,position FROM officials WHERE active=true ORDER BY sort_order,id').catch(()=>[]), db.one("SELECT value FROM settings WHERE key='resident_print_templates'").catch(()=>null)]); let savedTemplates=[]; try{savedTemplates=JSON.parse(tplRow?.value||'[]');}catch{}
  const c = choicesFrom(req.query, o.extraFields, globalRaw, s, allowedSitios);
  const one = c.id ? await db.one('SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE id=$1', [c.id]) : null;
  res.render('residents/print-builder', { title: 'Print residents', ...o, c, one, allowedSitios, officials, savedTemplates });
});

async function prepareReportContext(q, s, allowedSitios = null) {
  const [extraFields, globalRaw] = await Promise.all([rf.all(), letterhead.getGlobal()]);
  const c = choicesFrom(q, extraFields, globalRaw, s, allowedSitios);
  const nameHeader = (NAME_FORMATS[c.name_format] || NAME_FORMATS.last_first).header;
  const bdayHeader = (BDAY_FORMATS[c.bday_format] || BDAY_FORMATS.full).header;
  const ageHeader = (AGE_FORMATS[c.age_format] || AGE_FORMATS.years).header;

  const labels = Object.fromEntries([
    ...COLUMNS,
    ['full_name', nameHeader],
    ['birthdate', bdayHeader],
    ['age', ageHeader],
    ['row_no', '#'],
    ...extraFields.map((f) => [f.key, f.label + (f.unit ? ` (${f.unit})` : '')]),
    ...Object.entries(c.customColLabels),
    ['photo', 'Photo'],
  ]);
  const cols = c.cols.filter((k) => labels[k] !== undefined);
  const rows = await findResidents(c, extraFields);
  const groups = buildGroups(rows, c);
  return { c, extraFields, labels, cols, rows, groups };
}

async function renderPrintReport(req, res) {
  const q = req.method === 'POST' ? req.body : req.query;
  const s = res.locals.settings || {};
  const allowedSitios = getUserAllowedSitios(req.user);
  const { c, extraFields, labels, cols, rows, groups } = await prepareReportContext(q, s, allowedSitios);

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
    signatories: await require('../lib/signatures').attach(c.signatories),
    rows,
    groups,
    cols,
    labels,
    c,
    rawPayload: JSON.stringify(q),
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

/* ---------- National ID-Style Barangay ID Card Generator (Single-Resident Isolation + Exact ID Dimensions) ---------- */

async function buildBarangayIdCard(r, s, baseUrl, issuedDate, validUntil) {
  const idCode = r.barangay_id_no || `BRGY-ID-${String(r.id).padStart(6, '0')}`;
  const sig = typeof u.signVerifyCode === 'function' ? u.signVerifyCode('resident', r.id, idCode) : '';
  const verifyUrl = `${baseUrl}/verify?no=${encodeURIComponent(idCode)}${sig ? `&sig=${encodeURIComponent(sig)}` : ''}`;
  const qrSrc = await u.qrDataUrl(verifyUrl, { width: 240, margin: 1 });
  const ex = rf.extraOf(r);
  const em = require('../lib/emergency');
  const contact = em.contactOf(ex, r);
  const emergencyContact = em.contactLine(contact) || 'Barangay Hall Hotline';
  const contactMembers = await em.householdOptions(r);

  return {
    id: r.id,
    idCode,
    verifyUrl,
    qrSrc,
    secretCode: u.fmtSecret(sig),
    photoId: r.photo_id || null,
    lastName: (r.last_name || '').toUpperCase(),
    firstName: (r.first_name || '').toUpperCase(),
    middleName: (r.middle_name || '').toUpperCase(),
    suffix: (r.suffix || '').toUpperCase(),
    fullName: u.fullName(r).toUpperCase(),
    birthdate: formatBirthdate(r.birthdate, 'full').toUpperCase(),
    placeOfBirth: (r.place_of_birth || 'N/A').toUpperCase(),
    sex: (r.sex || 'N/A').toUpperCase(),
    civilStatus: (r.civil_status || 'N/A').toUpperCase(),
    citizenship: (r.citizenship || 'FILIPINO').toUpperCase(),
    address: [r.address, r.sitio ? `Sitio ${r.sitio}` : '', s.barangay ? `Brgy. ${s.barangay}` : '', s.municipality, s.province]
      .filter(Boolean)
      .join(', ')
      .toUpperCase(),
    sitio: r.sitio || '',
    householdNo: (r.family_hh_no || r.household_no || 'N/A').toUpperCase(),
    bloodType: r.blood_type || ex._blood_type || ex.blood_type || 'N/A',
    emergencyContact,
    contact,
    contactMembers,
    bearerSig: r.signature_id ? `/resident-signature/${r.id}` : null,
    issuedDate: formatBirthdate(issuedDate, 'short').toUpperCase(),
    validUntil: formatBirthdate(validUntil, 'short').toUpperCase(),
  };
}

async function renderBarangayIdBatch(req, res, explicitResidentId = null) {
  const s = res.locals.settings || {};
  const allowedSitios = getUserAllowedSitios(req.user);
  const [extraFields, globalRaw] = await Promise.all([rf.all(), letterhead.getGlobal()]);

  const requestedId = explicitResidentId !== null ? explicitResidentId : (u.toInt(req.query.id) || 0);
  if (explicitResidentId !== null && !requestedId) {
    return res.status(404).render('error', { title: 'Resident not found', message: 'Invalid resident ID.' });
  }

  const validity = require('../lib/validity');
  const idv = validity.idValidity(s);
  const batchMode = !requestedId && req.query.batch === '1';
  const pickedIssued = validity.isDate(req.query.issued) ? req.query.issued : null;
  const pickedValid = validity.isDate(req.query.valid_until) ? req.query.valid_until : null;
  const issuedDate = pickedIssued || u.today();
  const validUntil = pickedValid || validity.addPeriod(issuedDate, idv.value, idv.unit);
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  let targetRows = [];
  let residentOptions = [];

  if (requestedId) {
    // Strictly isolate ONLY the requested individual resident
    const params = [requestedId];
    let sitioClause = '';
    if (allowedSitios) {
      params.push(allowedSitios);
      sitioClause = 'AND r.sitio_id = ANY($2::int[])';
    }
    targetRows = await db.q(`${RESIDENT_SELECT} WHERE r.id = $1 ${sitioClause} LIMIT 1`, params);
  } else {
    const q = { ...req.query, scope: 'person' };
    const c = choicesFrom(q, extraFields, globalRaw, s, allowedSitios);
    const matching = await findResidents(c, extraFields);
    residentOptions = matching.slice(0, 500).map((r) => ({
      id: r.id,
      label: `${r.last_name}, ${r.first_name}${r.middle_name ? ' ' + r.middle_name[0] + '.' : ''}${r.suffix ? ' ' + r.suffix : ''}${r.sitio ? ' (' + r.sitio + ')' : ''}`,
    }));
    // Default to single resident even when opened from Print Builder unless batch=1 is explicitly requested
    targetRows = batchMode ? matching.slice(0, 200) : matching.slice(0, 1);
  }

  if (batchMode) targetRows = targetRows.filter(r=>!rf.extraOf(r)._id_released);
  const isSingle = targetRows.length === 1;
  const defaultSide = isSingle ? 'front' : 'both';
  const sideMode = ['front', 'back', 'both'].includes(req.query.side) ? req.query.side : defaultSide;
  const pageMode = req.query.page_mode === 'letter' ? 'letter' : 'id';
  const printFilters = Object.entries(req.query)
    .filter(([key]) => ['scope','sitios','household','family','status','sexes','civil_statuses','occupations',
      'occupation_q','q','age_unit','age_min','age_max','sectors','org','org_role','role'].includes(key) ||
      /^x(f|min|max)\d+$/.test(key))
    .flatMap(([key, values]) => [].concat(values).filter(v => typeof v === 'string').map(v => [key, v]));
  if (pickedIssued && pickedValid && pickedValid < pickedIssued) {
    return res.status(400).render('error',{title:'Invalid ID dates',message:'The expiry date must be on or after the issue date.'});
  }
  // The Renew link only requests a preview. Recheck eligibility under lock when printing.
  const wantsRenewal = req.query.renew === '1' && isSingle && !batchMode && !!explicitResidentId;
  const currentId = async (r,lock=false) => db.one(`SELECT id, control_no, valid_until, status, stage FROM documents
    WHERE resident_id=$1 AND doc_kind='barangay_id'
    ORDER BY id DESC LIMIT 1${lock?' FOR UPDATE':''}`, [r.id]);
  const source = wantsRenewal && u.canEditModule(req.user,'documents') ? await currentId(targetRows[0]) : null;
  const canRenew = (r,d) => {
    const expiry = d?.valid_until || r.id_valid_until;
    return d?.status === 'valid' && validity.isDate(expiry) && expiry < u.today()
      && (!r.id_valid_until || r.id_valid_until < u.today())
      && d.control_no === (r.barangay_id_no || `BRGY-ID-${String(r.id).padStart(6,'0')}`);
  };
  const renewing = !!source && canRenew(targetRows[0],source);
  const isReleased = isSingle && !renewing && (wantsRenewal || !!rf.extraOf(targetRows[0])._id_released);
  const renewalNote = !wantsRenewal ? '' : renewing
    ? 'ID renewal · Review the new dates. Printing saves the renewal.'
    : 'View only · Renewal requires the current expired ID and document edit access. Use the lost ID process for a replacement.';

  // Build a read-only preview. Only the explicit print/release action prepares ID records.
  const plan = targetRows.map(r => {
    const issued = (renewing && issuedDate) || (!isReleased && pickedIssued) || r.id_issued_on || issuedDate;
    const valid = (renewing && validUntil) || (!isReleased && pickedValid) || ((isReleased || !pickedIssued) && r.id_valid_until)
      || validity.addPeriod(issued, idv.value, idv.unit);
    return {id:r.id, code:r.barangay_id_no || `BRGY-ID-${String(r.id).padStart(6,'0')}`, issued, valid};
  });
  const invalid = plan.some(item=>item.valid < item.issued || (renewing && item.valid <= u.today()));
  const keyFor = data => crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const previewKey = renewing ? keyFor([source.id,source.valid_until,plan]) : keyFor(plan);
  if (req.method === 'POST') {
    if (invalid || isReleased || !plan.length || req.body?.previewKey !== previewKey) {
      return res.status(409).json({error:'The ID selection or dates changed. Reload the preview.'});
    }
    await ensureDocKind();
    const error = await db.transaction(async()=>{
      const locked = await db.q('SELECT id, extra, id_issued_on, id_valid_until, barangay_id_no FROM residents WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE',[plan.map(v=>v.id)]);
      const rows = new Map(locked.map(r=>[r.id,r]));
      for(const old of targetRows){
        const row=rows.get(old.id);
        if(!row || (!renewing && rf.extraOf(row)._id_released) || row.barangay_id_no!==old.barangay_id_no ||
           String(row.id_issued_on)!==String(old.id_issued_on) || String(row.id_valid_until)!==String(old.id_valid_until))
          return 'A resident record changed. Refresh the preview before printing.';
      }
      if(renewing){
        const r=locked[0], doc=await currentId(r,true);
        if(!canRenew(r,doc) || doc.id!==source.id || doc.valid_until!==source.valid_until)
          return 'The ID record changed. Open the current card again.';
        const extra={...rf.extraOf(r)};
        delete extra._id_released;
        delete extra._id_released_at;
        await db.q('UPDATE residents SET extra=$1 WHERE id=$2',[JSON.stringify(extra),r.id]);
        await db.q("UPDATE documents SET valid_until=$1, issued_at=now(), issued_by=$2, stage='ready', stage_at=now() WHERE id=$3",
          [plan[0].valid,req.user.id,doc.id]);
        await u.audit(req,'renewed','barangay id',doc.id,`${doc.control_no} · prior expiry ${doc.valid_until || r.id_valid_until}, new expiry ${plan[0].valid}`);
      } else if(isSingle){
        const r = {...targetRows[0],extra:locked[0].extra};
        const {code:idCode,valid} = plan[0];
        const card={idCode};
        const existingDoc=await db.one("SELECT id FROM documents WHERE resident_id=$1 AND doc_kind='barangay_id' AND control_no=$2 AND status='valid' LIMIT 1",[r.id,idCode]);
        if(!existingDoc){
          const previous=await db.one("SELECT control_no FROM documents WHERE resident_id=$1 AND doc_kind='barangay_id' AND status='valid' AND (valid_until IS NULL OR NULLIF(valid_until,'')::date>=CURRENT_DATE) ORDER BY id DESC LIMIT 1",[r.id]);
          const extra=rf.extraOf(r);
          if(previous && (!extra._id_reissue_allowed || !extra._id_affidavit_file_id))
            return 'An ID is already issued. Reissuing requires an Affidavit of Loss.';
          await db.ins('documents', {
            resident_id: r.id,
            template_id: null,
            template_name: 'Official Barangay ID Card',
            doc_kind: 'barangay_id',
            control_no: card.idCode,
            purpose: 'Barangay Identification Card',
            amount: 0,
            valid_until: valid,
            body: `<p>Official Barangay ID Card (<b>${u.esc(card.idCode)}</b>) issued to <b>${u.esc(u.fullName(r))}</b>.</p>`,
            issued_by: req.user.id,
            stage: 'ready',
            stage_at: new Date(),
          });
          const exR=rf.extraOf(r);if(exR._id_reissue_allowed){delete exR._id_reissue_allowed;await db.q("UPDATE residents SET extra=$1 WHERE id=$2",[JSON.stringify(exR),r.id]);}
          await u.audit(req,"issued Barangay ID","resident",r.id,`${card.idCode}${exR._id_affidavit_note?" (Affidavit of Loss: "+exR._id_affidavit_note+(exR._id_affidavit_file_id?" [file #"+exR._id_affidavit_file_id+"]":"")+")":""}`);
        } else if (pickedValid || pickedIssued) {
          await db.q('UPDATE documents SET valid_until=$1 WHERE id=$2',[valid,existingDoc.id]);
        }
      }
      for(const {id,issued,valid} of plan){
        const row=rows.get(id);
        if (issued!==row.id_issued_on || valid!==row.id_valid_until)
          await db.q('UPDATE residents SET id_issued_on=$1, id_valid_until=$2 WHERE id=$3',[issued,valid,id]);
      }
      await u.audit(req,'prepared','barangay id',isSingle?plan[0].id:null,`Prepared ${plan.length} ID(s) [side=${sideMode}, page=${pageMode}]`);
    });
    if(error) return res.status(409).json({error});
    return res.json(renewing ? {ok:true,preparedKey:keyFor(plan)} : {ok:true});
  }
  const cards = await Promise.all(targetRows.map((r,i)=>buildBarangayIdCard(r,s,baseUrl,plan[i].issued,plan[i].valid)));
  const shownIssued=plan[0]?.issued || issuedDate;
  const shownValid=plan[0]?.valid || validUntil;
  const captainSig = (await require('../lib/signatures').byName())[require('../lib/signatures').keyOf((res.locals.settings || {}).captain)] || null;
  res.render('residents/barangay-id-print', {
    captainSig, previewKey, invalid, wantsRenewal, renewalNote,
    title: isSingle ? `Barangay ID — ${cards[0].fullName}` : `Barangay ID Cards (${cards.length})`,
    cards,
    isSingle,
    batchMode,
    printFilters,
    residentOptions,
    selectedId: isSingle ? cards[0].id : (requestedId || ''),
    pageMode,
    issuedDate: shownIssued,
    validUntil: shownValid,
    sideMode,
    isReleased,
    relationships: require('../lib/emergency').RELATIONSHIPS,
  });
}

router.post('/residents/:id/emergency-contact', express.json(), async (req, res) => {
  const id = u.toInt(req.params.id);
  const r = await db.one('SELECT id, sitio_id, extra FROM residents WHERE id=$1', [id]);
  if (!r || !u.canEditSitio(req.user, r.sitio_id)) return res.status(403).json({ ok: false, error: 'Not allowed.' });
  const em = require('../lib/emergency');
  const b = req.body || {};
  // New form: name / relationship / phone; older screens send one "value" line.
  const ex = b.value !== undefined && b.name === undefined
    ? { ...rf.extraOf(r), _emergency_contact: String(b.value || '').trim().slice(0, 160) }
    : em.setContact(rf.extraOf(r), { name: b.name, relationship: b.relationship, phone: b.phone, residentId: b.resident_id });
  if (b.value !== undefined && b.name === undefined) delete ex._ec;
  await db.q('UPDATE residents SET extra=$1, updated_at=now() WHERE id=$2', [JSON.stringify(ex), id]);
  await u.audit(req, 'updated', 'resident', id, 'Emergency contact for Barangay ID');
  res.json({ ok: true, line: em.contactLine(em.contactOf(ex, {})) });
});

router.get('/residents/print/barangay-id', (req, res) => renderBarangayIdBatch(req, res, null));
router.post('/residents/print/barangay-id', (req, res) => renderBarangayIdBatch(req, res, null));
router.post('/residents/:id/mark-id-released', async (req, res, next) => { const id = u.toInt(req.params.id), r = await db.one('SELECT * FROM residents WHERE id=$1', [id]); if (!r) return next(); const ex = { ...rf.extraOf(r), _id_released: true, _id_released_at: u.today() }; await db.q('UPDATE residents SET extra=$1 WHERE id=$2', [JSON.stringify(ex), id]); await db.q("UPDATE documents SET stage='released', stage_at=now() WHERE resident_id=$1 AND doc_kind='barangay_id' AND status='valid'", [id]); await u.audit(req, 'marked Barangay ID as released', 'resident', id, u.fullName(r)); u.flash(req, 'success', 'Barangay ID marked as released (now view-only).'); res.redirect('/residents/' + id + '/barangay-id?side=' + (req.body.side || 'front') + '&page_mode=' + (req.body.page_mode || 'id')); });
router.get('/residents/:id/barangay-id', (req, res) => renderBarangayIdBatch(req, res, u.toInt(req.params.id)));
router.post('/residents/:id/barangay-id', (req, res) => renderBarangayIdBatch(req, res, u.toInt(req.params.id)));

/* ---------- Household Door / Wall Stickers Generator (Offline QR Code) ---------- */

router.get('/residents/print/household-stickers', async (req, res) => {
  const s = res.locals.settings || {};
  const allowedSitios = getUserAllowedSitios(req.user);
  const requestedSitio = u.toInt(req.query.sitio) || 0;
  const requestedHh = u.toInt(req.query.household) || 0;

  let effectiveSitios = allowedSitios;
  if (requestedSitio) {
    effectiveSitios = allowedSitios ? allowedSitios.filter((id) => id === requestedSitio) : [requestedSitio];
  }

  const params = [];
  const where = [];
  if (effectiveSitios) {
    params.push(effectiveSitios);
    where.push(`h.sitio_id = ANY($${params.length}::int[])`);
  }
  if (requestedHh) {
    params.push(requestedHh);
    where.push(`h.id = $${params.length}`);
  }

  const households = await db.q(
    `SELECT h.id, h.household_no, h.address, h.sitio_id, s.name AS sitio_name,
            r.first_name, r.middle_name, r.last_name, r.suffix,
            (SELECT count(*)::int FROM families f WHERE f.household_id = h.id) AS family_count,
            (SELECT count(*)::int FROM residents m WHERE m.household_id = h.id AND m.status = 'active') AS member_count
     FROM households h
     LEFT JOIN sitios s ON s.id = h.sitio_id
     LEFT JOIN residents r ON r.id = h.head_resident_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY s.name NULLS LAST, ${HH_ORDER}
     LIMIT 500`,
    params
  );

  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const stickers = await Promise.all(
    households.map(async (h) => {
      const code = h.household_no || `HH-${String(h.id).padStart(4, '0')}`;
      const verifyUrl = `${baseUrl}/verify?no=${encodeURIComponent(code)}`;
      return {
        ...h,
        code,
        headName: h.first_name ? u.fullName(h) : 'Unassigned Head',
        qrSrc: await u.qrDataUrl(verifyUrl, { width: 180, margin: 1 }),
      };
    })
  );

  await u.audit(req, 'previewed', 'household stickers', null, `Generated ${stickers.length} Household Sticker(s)`);
  res.render('residents/household-stickers-print', {
    title: `Household Stickers (${stickers.length})`,
    stickers,
    stickerFilters: Object.entries(req.query)
      .filter(([name, value]) => ['sitio', 'household'].includes(name) && typeof value === 'string'),
    perPage: ['4', '6', '8'].includes(String(req.query.per_page)) ? String(req.query.per_page) : '1',
    labelSize: String(req.query.label_size || '4x2'),
    year: req.query.year || u.today().slice(0, 4),
  });
});

/* ---------- Styled ExcelJS Export with Embedded Letterhead Logos ---------- */

async function loadLogoBuffer(src) {
  if (!src) return null;
  const dataMatch = String(src).match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
  if (dataMatch) {
    const ext = dataMatch[1].toLowerCase() === 'jpg' ? 'jpeg' : dataMatch[1].toLowerCase();
    return { buffer: Buffer.from(dataMatch[2], 'base64'), extension: ext === 'webp' ? 'png' : ext };
  }
  const fileMatch = String(src).match(/^\/files\/(\d+)/);
  if (fileMatch) {
    const fileRow = await db.one('SELECT path, mime FROM files WHERE id=$1', [Number(fileMatch[1])]);
    if (fileRow && fileRow.path) {
      const absPath = path.isAbsolute(fileRow.path) ? fileRow.path : path.join(process.cwd(), fileRow.path);
      if (fs.existsSync(absPath)) {
        const ext = String(fileRow.mime || '').includes('png') ? 'png' : 'jpeg';
        return { buffer: fs.readFileSync(absPath), extension: ext };
      }
    }
  }
  const publicPath = path.join(process.cwd(), 'public', String(src).replace(/^\/+/, ''));
  if (fs.existsSync(publicPath) && fs.statSync(publicPath).isFile()) {
    const ext = path.extname(publicPath).toLowerCase() === '.png' ? 'png' : 'jpeg';
    return { buffer: fs.readFileSync(publicPath), extension: ext };
  }
  return null;
}

router.post('/residents/print/excel', express.urlencoded({ extended: true, limit: '4mb' }), async (req, res) => {
  try {
    let q = req.body;
    if (req.body && req.body.payload) {
      try { q = JSON.parse(req.body.payload); } catch (e) { q = req.body; }
    }
    const s = res.locals.settings || {};
    const allowedSitios = getUserAllowedSitios(req.user);
    const { c, extraFields, labels, cols, rows, groups } = await prepareReportContext(q, s, allowedSitios);
    const dataCols = cols.filter((k) => k !== 'photo');
    const colCount = Math.max(dataCols.length, 4);

    const paper = PAPER_SIZES[c.paper] || PAPER_SIZES.folio;
    const fontMeta = FONT_STYLES[c.font_style] || FONT_STYLES.sans;
    const baseFontName = fontMeta.excel;
    const baseFontSize = Number(c.font_size) || 10;
    const isLandscape = c.orientation === 'landscape'
      ? true
      : c.orientation === 'portrait'
        ? false
        : (c.layout !== 'sheets' && c.field_format === 'columns' && dataCols.length > 6);

    const wb = new ExcelJS.Workbook();
    wb.creator = `Barangay ${s.barangay || ''} IMS`;
    wb.created = new Date();

    const ws = wb.addWorksheet('Report', {
      pageSetup: {
        paperSize: paper.excelCode,
        orientation: isLandscape ? 'landscape' : 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    let curRow = 1;

    if (c.lh && c.lh.mode !== 'delete' && c.lh.mode !== 'hide') {
      const lhLines = (c.lh.lines || []).filter((l) => l && l.text);
      const headerStartRow = curRow;
      const minHeaderRows = Math.max(lhLines.length, 3);

      for (let i = 0; i < minHeaderRows; i++) {
        ws.mergeCells(curRow, 1, curRow, colCount);
        const cell = ws.getCell(curRow, 1);
        const line = lhLines[i];
        if (line) {
          cell.value = line.upper ? line.text.toUpperCase() : line.text;
          const lFont = (FONT_STYLES[line.font] || FONT_STYLES.serif).excel;
          cell.font = {
            name: lFont,
            size: Number(line.size) || 11,
            bold: Boolean(line.bold),
            italic: Boolean(line.italic),
          };
        }
        cell.alignment = { horizontal: c.lh.align || 'center', vertical: 'middle' };
        ws.getRow(curRow).height = line ? Math.max(18, (Number(line.size) || 11) + 6) : 18;
        curRow++;
      }

      if (c.lh.border !== 'none') {
        const bStyle = c.lh.border === 'double' ? 'double' : (c.lh.border === 'thin' ? 'thin' : 'medium');
        for (let colIdx = 1; colIdx <= colCount; colIdx++) {
          ws.getCell(curRow - 1, colIdx).border = { bottom: { style: bStyle, color: { argb: 'FF000000' } } };
        }
      }

      const placeLogos = async (logos, position) => {
        if (!Array.isArray(logos) || !logos.length) return;
        for (let idx = 0; idx < logos.length; idx++) {
          const item = logos[idx];
          const imgData = await loadLogoBuffer(item.src);
          if (!imgData) continue;
          const imgId = wb.addImage(imgData);
          const px = Math.min(95, Math.max(44, Number(item.size) || 64));
          let colAnchor = 0.2 + idx * 1.1;
          if (position === 'right') colAnchor = Math.max(0, colCount - 1.1 - idx * 1.1);
          if (position === 'center') colAnchor = Math.max(0, (colCount / 2) - 0.5 + idx * 1.1);
          ws.addImage(imgId, {
            tl: { col: colAnchor, row: headerStartRow - 1 + 0.1 },
            ext: { width: px, height: px },
          });
        }
      };

      if (c.lh.logo_layout === 'center') {
        await placeLogos(c.lh.centerLogos, 'center');
      } else {
        await placeLogos(c.lh.leftLogos, 'left');
        await placeLogos(c.lh.rightLogos, 'right');
      }

      curRow++;
    }

    if (c.title) {
      ws.mergeCells(curRow, 1, curRow, colCount);
      const tCell = ws.getCell(curRow, 1);
      tCell.value = c.title_case === 'uppercase' ? c.title.toUpperCase() : c.title;
      tCell.font = { name: baseFontName, size: baseFontSize + (Number(c.title_size) || 4), bold: true };
      tCell.alignment = { horizontal: c.header_align || 'center', vertical: 'middle' };
      ws.getRow(curRow).height = baseFontSize + (Number(c.title_size) || 4) + 8;
      curRow++;
    }
    if (c.subtitle) {
      ws.mergeCells(curRow, 1, curRow, colCount);
      const sCell = ws.getCell(curRow, 1);
      sCell.value = c.subtitle;
      sCell.font = { name: baseFontName, size: baseFontSize + 1, italic: true };
      sCell.alignment = { horizontal: c.header_align || 'center', vertical: 'middle' };
      curRow++;
    }
    if (c.print_date) {
      ws.mergeCells(curRow, 1, curRow, colCount);
      const dCell = ws.getCell(curRow, 1);
      dCell.value = c.print_date;
      dCell.font = { name: baseFontName, size: baseFontSize };
      dCell.alignment = { horizontal: c.header_align || 'center', vertical: 'middle' };
      curRow++;
    }
    if (c.customFields && c.customFields.length) {
      ws.mergeCells(curRow, 1, curRow, colCount);
      const mCell = ws.getCell(curRow, 1);
      mCell.value = c.customFields.map((cf) => (cf.label ? `${cf.label}: ${cf.value}` : cf.value)).join('   |   ');
      mCell.font = { name: baseFontName, size: baseFontSize, bold: true };
      mCell.alignment = { horizontal: c.header_align || 'center', vertical: 'middle' };
      curRow++;
    }
    curRow++;

    const thinBorder = {
      top: { style: 'thin', color: { argb: 'FF475569' } },
      left: { style: 'thin', color: { argb: 'FF475569' } },
      bottom: { style: 'thin', color: { argb: 'FF475569' } },
      right: { style: 'thin', color: { argb: 'FF475569' } },
    };
    const headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    const bannerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };

    const writeTableHeaders = () => {
      const hRow = ws.getRow(curRow);
      hRow.height = 24;
      dataCols.forEach((k, idx) => {
        const cell = hRow.getCell(idx + 1);
        cell.value = labels[k];
        cell.font = { name: baseFontName, size: baseFontSize, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = headerFill;
        cell.border = thinBorder;
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      });
      curRow++;
    };

    const writeMemberRow = (r, ctx, isHead) => {
      const row = ws.getRow(curRow);
      dataCols.forEach((k, idx) => {
        const cell = row.getCell(idx + 1);
        const val = cellValue(k, r, extraFields, c, ctx);
        cell.value = val === '' || val == null ? '' : val;
        cell.font = {
          name: baseFontName,
          size: baseFontSize,
          bold: Boolean(isHead && (k === 'full_name' || k === 'last_name')),
        };
        cell.border = thinBorder;
        cell.alignment = {
          horizontal: ['row_no', 'age', 'sex', 'voter', 'is_pwd', 'is_4ps', 'is_osy', 'senior'].includes(k) ? 'center' : 'left',
          vertical: 'middle',
          wrapText: true,
        };
      });
      curRow++;
    };

    if (c.field_format === 'transposed') {
      const hRow = ws.getRow(curRow);
      hRow.getCell(1).value = 'Field';
      hRow.getCell(1).font = { name: baseFontName, size: baseFontSize, bold: true, color: { argb: 'FFFFFFFF' } };
      hRow.getCell(1).fill = headerFill;
      hRow.getCell(1).border = thinBorder;
      rows.forEach((r, i) => {
        const cell = hRow.getCell(i + 2);
        cell.value = `Member ${i + 1}`;
        cell.font = { name: baseFontName, size: baseFontSize, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = headerFill;
        cell.border = thinBorder;
      });
      curRow++;
      dataCols.forEach((k) => {
        const row = ws.getRow(curRow);
        const lblCell = row.getCell(1);
        lblCell.value = labels[k];
        lblCell.font = { name: baseFontName, size: baseFontSize, bold: true };
        lblCell.border = thinBorder;
        rows.forEach((r, i) => {
          const cell = row.getCell(i + 2);
          cell.value = cellValue(k, r, extraFields, c, { rowNum: i + 1, isFirstInUnit: true });
          cell.font = { name: baseFontName, size: baseFontSize };
          cell.border = thinBorder;
        });
        curRow++;
      });
    } else {
      writeTableHeaders();
      let rowNum = 0;
      groups.forEach((hh, gIdx) => {
        if (gIdx > 0 && c.space_household !== '0') curRow++;
        if (c.show_group_banners && hh.household_no && dataCols.length) {
          ws.mergeCells(curRow, 1, curRow, dataCols.length);
          const bCell = ws.getCell(curRow, 1);
          bCell.value = `${hh.household_no}${hh.sitio ? ' · Sitio ' + hh.sitio : ''} (${hh.totalMembers})`;
          bCell.font = { name: baseFontName, size: baseFontSize, bold: true };
          bCell.fill = bannerFill;
          bCell.border = thinBorder;
          curRow++;
        }
        hh.families.forEach((fam, fIdx) => {
          if (fIdx > 0 && c.space_family !== '0') curRow++;
          fam.members.forEach((r, mIdx) => {
            rowNum++;
            const isHead = r.id === r.hh_head || r.id === r.fam_head;
            writeMemberRow(r, { rowNum, isFirstInUnit: mIdx === 0, unitCode: fam.displayCode }, isHead);
          });
        });
      });
    }

    if (c.sig_placement !== 'none' && (c.disclosure || (c.signatories && c.signatories.length))) {
      curRow += 2;
      if (c.disclosure) {
        ws.mergeCells(curRow, 1, curRow, colCount);
        const discCell = ws.getCell(curRow, 1);
        discCell.value = c.disclosure;
        discCell.font = { name: baseFontName, size: baseFontSize, italic: true };
        curRow += 2;
      }
      if (c.signatories && c.signatories.length) {
        const span = Math.max(1, Math.floor(colCount / c.signatories.length));
        c.signatories.forEach((sig, idx) => {
          const startCol = idx * span + 1;
          const endCol = idx === c.signatories.length - 1 ? colCount : Math.min(colCount, startCol + span - 1);
          if (endCol > startCol) {
            ws.mergeCells(curRow, startCol, curRow, endCol);
            ws.mergeCells(curRow + 2, startCol, curRow + 2, endCol);
            ws.mergeCells(curRow + 3, startCol, curRow + 3, endCol);
          }
          const lbl = ws.getCell(curRow, startCol);
          lbl.value = sig.label || '';
          lbl.font = { name: baseFontName, size: baseFontSize };

          const nm = ws.getCell(curRow + 2, startCol);
          nm.value = (sig.name || '').toUpperCase();
          nm.font = { name: baseFontName, size: baseFontSize, bold: true };
          for (let ci = startCol; ci <= endCol; ci++) {
            ws.getCell(curRow + 2, ci).border = { top: { style: 'thin', color: { argb: 'FF000000' } } };
          }

          const ttl = ws.getCell(curRow + 3, startCol);
          ttl.value = sig.title || '';
          ttl.font = { name: baseFontName, size: baseFontSize };
        });
      }
    }

    dataCols.forEach((k, idx) => {
      let maxLen = String(labels[k] || '').length + 4;
      ws.eachRow((row, rNumber) => {
        if (rNumber <= 6) return;
        const val = row.getCell(idx + 1).value;
        if (val != null && typeof val !== 'object') {
          maxLen = Math.max(maxLen, String(val).length + 3);
        }
      });
      ws.getColumn(idx + 1).width = Math.min(44, Math.max(12, maxLen));
    });

    const safeFilename = (c.title || 'Barangay_Report').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_').slice(0, 80) + '.xlsx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('ExcelJS export failed:', err);
    res.status(500).send('Could not generate formatted Excel workbook: ' + err.message);
  }
});

/* ---------- AI Filter-Aware Title & Per-Field Suggestion Endpoints ---------- */

router.post('/residents/print/ai-title', express.json(), async (req, res) => {
  try {
    const result = await ai.suggestPrintTitle({
      moduleName: 'Resident Registry & Masterlist',
      ...(req.body || {}),
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Could not generate title.' });
  }
});

// Guided writing: questions for a box, then the written text.
router.post('/ai/field-questions', u.requireStaff, express.json(), async (req, res) => {
  try {
    res.json({ ok: true, ...(await ai.fieldQuestions(req.body || {})) });
  } catch (err) {
    res.status(err instanceof u.UserError ? 400 : 500).json({ ok: false, error: err.message || 'Could not prepare questions.' });
  }
});

router.post('/ai/field-write', u.requireStaff, express.json(), async (req, res) => {
  try {
    res.json({ ok: true, ...(await ai.fieldWrite(req.body || {})) });
  } catch (err) {
    res.status(err instanceof u.UserError ? 400 : 500).json({ ok: false, error: err.message || 'Could not write a suggestion.' });
  }
});

router.post('/ai/field-suggest', u.requireStaff, express.json(), async (req, res) => {
  try {
    res.json({ ok: true, ...(await ai.suggestFieldValue(req.body || {})) });
  } catch (err) {
    res.status(err instanceof u.UserError ? 400 : 500).json({ ok: false, error: err.message || 'Could not get a suggestion.' });
  }
});

// Newsletter: subject suggestions, and writing / improving / translating the message.
router.post('/ai/newsletter-subject', u.requireStaff, express.json(), async (req, res) => {
  try {
    res.json({ ok: true, ...(await ai.newsletterSubjects(req.body || {})) });
  } catch (err) {
    res.status(err instanceof u.UserError ? 400 : 500).json({ ok: false, error: err.message || 'Could not suggest a subject.' });
  }
});
router.post('/ai/sms-text', u.requireStaff, express.json(), async (req, res) => {
  try {
    res.json({ ok: true, ...(await ai.smsText(req.body || {})) });
  } catch (err) {
    res.status(err instanceof u.UserError ? 400 : 500).json({ ok: false, error: err.message || 'Could not write the text message.' });
  }
});
router.post('/ai/newsletter-write', u.requireStaff, express.json(), async (req, res) => {
  try {
    res.json({ ok: true, ...(await ai.newsletterWrite(req.body || {})) });
  } catch (err) {
    res.status(err instanceof u.UserError ? 400 : 500).json({ ok: false, error: err.message || 'Could not write the message.' });
  }
});

/* ---------- Smart Form Upload & Automatic Data Supply (/residents/form-fill) ---------- */

const templateUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
}).single('form_template');

const formFillSessions = new Map();

const FORM_HEADER_MAP = [
  { patterns: ['householdno', 'hhno', 'householdid', 'hhid', 'householdnumber'], key: 'household_no' },
  { patterns: ['fullname', 'name', 'residentname', 'beneficiaryname', 'membername', 'pangalan'], key: 'full_name' },
  { patterns: ['lastname', 'surname', 'familyname', 'apelyido'], key: 'last_name' },
  { patterns: ['firstname', 'givenname', 'fname'], key: 'first_name' },
  { patterns: ['middlename', 'mname'], key: 'middle_name' },
  { patterns: ['mi', 'middleinitial'], key: 'middle_initial' },
  { patterns: ['suffix', 'ext', 'nameextension'], key: 'suffix' },
  { patterns: ['sex', 'gender', 'kasarian'], key: 'sex' },
  { patterns: ['agemonths', 'ageinmonths', 'months'], key: 'age_months' },
  { patterns: ['ageym', 'ageyearsandmonths', 'yearsandmonths'], key: 'age_ym' },
  { patterns: ['age', 'edad'], key: 'age' },
  { patterns: ['birthdate', 'birthday', 'dateofbirth', 'dob', 'kapanganakan'], key: 'birthdate' },
  { patterns: ['civilstatus', 'maritalstatus'], key: 'civil_status' },
  { patterns: ['citizenship', 'nationality'], key: 'citizenship' },
  { patterns: ['occupation', 'work', 'job', 'profession', 'trabaho'], key: 'occupation' },
  { patterns: ['phone', 'mobile', 'contact', 'contactno', 'contactnumber', 'cellphone'], key: 'phone' },
  { patterns: ['email', 'emailaddress'], key: 'email' },
  { patterns: ['address', 'street', 'purok', 'completeaddress'], key: 'address' },
  { patterns: ['sitio', 'zone', 'sitiozone'], key: 'sitio' },
  { patterns: ['family', 'familyno'], key: 'family' },
  { patterns: ['role', 'relationship', 'relationtohead', 'relationshiptohead'], key: 'role' },
  { patterns: ['voter', 'registeredvoter'], key: 'voter' },
  { patterns: ['osy', 'outofschool', 'outofschoolyouth'], key: 'is_osy' },
  { patterns: ['pwd', 'personwithdisability'], key: 'is_pwd' },
  { patterns: ['pwdid', 'pwdidno', 'pwdnumber'], key: 'pwd_id_no' },
  { patterns: ['4ps', 'pantawid', '4psmember'], key: 'is_4ps' },
  { patterns: ['4psid', '4pshhno', '4pshouseholdno'], key: 'four_ps_hh_no' },
  { patterns: ['senior', 'seniorcitizen'], key: 'senior' },
  { patterns: ['seniorid', 'oscaid', 'seniorcitizenid'], key: 'senior_id_no' },
  { patterns: ['organization', 'organizations', 'org', 'samahan'], key: 'organizations' },
  { patterns: ['remarks', 'notes'], key: 'remarks' },
  { patterns: ['signature', 'thumbmark'], key: 'signature_line' },
  { patterns: ['no', 'seq', 'item', 'num', 'number'], key: 'row_no' },
];

function detectFormField(headerText, extraFields) {
  const norm = String(headerText || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!norm) return '';
  for (const entry of FORM_HEADER_MAP) {
    if (entry.patterns.includes(norm)) return entry.key;
  }
  for (const entry of FORM_HEADER_MAP) {
    if (entry.patterns.some((p) => p.length >= 4 && norm.includes(p))) return entry.key;
  }
  const cf = extraFields.find((f) => f.label.toLowerCase().replace(/[^a-z0-9]/g, '') === norm);
  return cf ? cf.key : '';
}

function inspectUploadedSheet(buffer, sheetName, extraFields) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const targetSheet = wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
  const ws = wb.Sheets[targetSheet];
  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });

  let bestRowIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(matrix.length, 25);
  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r] || [];
    const nonEmpty = row.filter((c) => String(c || '').trim() !== '');
    if (nonEmpty.length < 2) continue;
    let score = 0;
    for (const cell of row) {
      if (detectFormField(cell, extraFields)) score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      bestRowIdx = r;
    }
  }

  const headerRow = matrix[bestRowIdx] || [];
  const detectedCols = headerRow.map((h, idx) => {
    const label = String(h || '').trim();
    return {
      colIndex: idx,
      colLetter: XLSX.utils.encode_col(idx),
      header: label || `(Empty Column ${XLSX.utils.encode_col(idx)})`,
      mappedKey: detectFormField(label, extraFields),
    };
  });

  return {
    sheetNames: wb.SheetNames,
    sheetName: targetSheet,
    headerRowNumber: bestRowIdx + 1,
    detectedCols,
  };
}

router.get('/residents/form-fill', async (req, res) => {
  const s = res.locals.settings || {};
  const allowedSitios = getUserAllowedSitios(req.user);
  const o = await options(s, allowedSitios);
  res.render('residents/form-fill', {
    title: 'Upload Form & Auto-Supply Data',
    step: 'upload',
    ...o,
    session: null,
  });
});

router.post('/residents/form-fill/analyze', (req, res) => {
  templateUpload(req, res, async (err) => {
    if (err) {
      u.flash(req, 'danger', err.message);
      return res.redirect('/residents/form-fill');
    }
    if (!req.file) {
      u.flash(req, 'danger', 'Please select a Word (.docx), Excel (.xlsx, .xls) or CSV form to upload.');
      return res.redirect('/residents/form-fill');
    }
    try {
      const s = res.locals.settings || {};
      const allowedSitios = getUserAllowedSitios(req.user);
      const o = await options(s, allowedSitios);
      const isDocx = /\.docx$/i.test(req.file.originalname || '');
      const inspected = isDocx
        ? docxForm.inspect(req.file.buffer, (label) => detectFormField(label, o.extraFields))
        : inspectUploadedSheet(req.file.buffer, '', o.extraFields);
      const token = crypto.randomUUID();
      const session = {
        userId: req.user.id,
        fileName: req.file.originalname,
        buffer: req.file.buffer,
        ...inspected,
      };
      formFillSessions.set(token, session);
      res.render('residents/form-fill', {
        title: 'Upload Form & Auto-Supply Data',
        step: 'configure',
        token,
        session,
        ...o,
      });
    } catch (e) {
      u.flash(req, 'danger', 'Could not read uploaded form: ' + e.message);
      res.redirect('/residents/form-fill');
    }
  });
});

router.post('/residents/form-fill/generate', express.urlencoded({ extended: true, limit: '4mb' }), async (req, res) => {
  const token = String(req.body.token || '');
  const session = formFillSessions.get(token);
  if (!session || session.userId !== req.user.id) {
    u.flash(req, 'danger', 'Your uploaded form session expired. Please upload the form again.');
    return res.redirect('/residents/form-fill');
  }

  const s = res.locals.settings || {};
  const allowedSitios = getUserAllowedSitios(req.user);
  const [extraFields, globalRaw] = await Promise.all([rf.all(), letterhead.getGlobal()]);

  if (req.body.action === 'switch_sheet') {
    const o = await options(s, allowedSitios);
    const inspected = inspectUploadedSheet(session.buffer, req.body.sheet_name, extraFields);
    Object.assign(session, inspected);
    return res.render('residents/form-fill', {
      title: 'Upload Form & Auto-Supply Data',
      step: 'configure',
      token,
      session,
      ...o,
    });
  }

  const c = choicesFrom(req.body, extraFields, globalRaw, s, allowedSitios);
  const rows = await findResidents(c, extraFields);
  const headerRowNum = Math.max(1, u.toInt(req.body.header_row) || session.headerRowNumber);
  const startDataRow = headerRowNum + 1;

  const colMappings = [];
  for (const col of session.detectedCols) {
    const mapped = String(req.body[`col_map_${col.colIndex}`] || '').trim();
    if (mapped) colMappings.push({ colIndex: col.colIndex, key: mapped });
  }

  if (session.kind === 'docx') {
    const rowsValues = rows.map((r, idx) => {
      const ctx = { rowNum: idx + 1, isFirstInUnit: true, unitCode: r.household_no || '' };
      const vals = {};
      for (const m of colMappings) {
        const v = cellValue(m.key, r, extraFields, c, ctx);
        vals[m.colIndex] = v == null ? '' : (v instanceof Date ? u.fmtDate(v) : String(v));
      }
      return vals;
    });
    const placeholder = (i, key) => {
      try {
        const v = cellValue(key, rows[i], extraFields, c, { rowNum: i + 1, isFirstInUnit: true, unitCode: rows[i].household_no || '' });
        return v === undefined ? undefined : (v instanceof Date ? u.fmtDate(v) : String(v == null ? '' : v));
      } catch (e) {
        return undefined;
      }
    };
    const out = docxForm.fill(session.buffer, session, rowsValues, placeholder);
    await u.audit(req, 'auto-filled form', 'residents', null, `${rows.length} resident(s) into ${session.fileName}`);
    const outName = 'FILLED_' + session.fileName.replace(/[^\w.\- ]+/g, '');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
    return res.send(out);
  }

  const wb = new ExcelJS.Workbook();
  const ext = path.extname(session.fileName).toLowerCase();
  let loaded = false;
  if (ext === '.xlsx') {
    try {
      await wb.xlsx.load(session.buffer);
      loaded = true;
    } catch (e) {
      // Some files (with pictures, shapes or saved by other spreadsheet apps) cannot be
      // opened by ExcelJS. Fill those with SheetJS instead: values are kept, most styling too.
      return sendFilledWithSheetJS(req, res, { session, rows, colMappings, startDataRow, extraFields, c });
    }
  }
  if (!loaded) {
    const rawWb = XLSX.read(session.buffer, { type: 'buffer' });
    const rawWs = rawWb.Sheets[session.sheetName] || rawWb.Sheets[rawWb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(rawWs, { header: 1, defval: '' });
    const newWs = wb.addWorksheet(session.sheetName || 'Filled Form');
    aoa.forEach((r) => newWs.addRow(r));
  }

  const ws = wb.getWorksheet(session.sheetName) || wb.worksheets[0];
  const templateStyleRow = ws.getRow(startDataRow);

  rows.forEach((r, idx) => {
    const targetRow = ws.getRow(startDataRow + idx);
    const ctx = { rowNum: idx + 1, isFirstInUnit: true, unitCode: r.household_no || '' };
    for (const m of colMappings) {
      const cell = targetRow.getCell(m.colIndex + 1);
      const val = cellValue(m.key, r, extraFields, c, ctx);
      cell.value = val === '' || val == null ? '' : val;
      const tplCell = templateStyleRow.getCell(m.colIndex + 1);
      if (tplCell && tplCell.border) cell.border = tplCell.border;
      if (tplCell && tplCell.font) cell.font = tplCell.font;
    }
  });

  await u.audit(req, 'auto-filled form', 'residents', null, `${rows.length} resident(s) into ${session.fileName}`);
  const outName = 'FILLED_' + session.fileName.replace(/\.[^.]+$/, '') + '.xlsx';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
  await wb.xlsx.write(res);
  res.end();
});

// Fallback filler for spreadsheets that ExcelJS cannot open.
async function sendFilledWithSheetJS(req, res, { session, rows, colMappings, startDataRow, extraFields, c }) {
  const book = XLSX.read(session.buffer, { type: 'buffer', cellStyles: true });
  const sheetName = book.SheetNames.includes(session.sheetName) ? session.sheetName : book.SheetNames[0];
  const sheet = book.Sheets[sheetName];
  rows.forEach((r, idx) => {
    const ctx = { rowNum: idx + 1, isFirstInUnit: true, unitCode: r.household_no || '' };
    for (const m of colMappings) {
      const val = cellValue(m.key, r, extraFields, c, ctx);
      const addr = XLSX.utils.encode_cell({ r: startDataRow - 1 + idx, c: m.colIndex });
      const v = val == null ? '' : val;
      sheet[addr] = { ...(sheet[addr] || {}), t: typeof v === 'number' ? 'n' : 's', v };
      delete sheet[addr].w;
    }
  });
  const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
  range.e.r = Math.max(range.e.r, startDataRow - 1 + rows.length);
  sheet['!ref'] = XLSX.utils.encode_range(range);
  const out = XLSX.write(book, { type: 'buffer', bookType: 'xlsx', cellStyles: true });
  await u.audit(req, 'auto-filled form', 'residents', null, `${rows.length} resident(s) into ${session.fileName}`);
  const outName = 'FILLED_' + session.fileName.replace(/\.[^.]+$/, '') + '.xlsx';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
  res.end(out);
}

module.exports = router;

// Shared with the Forms & Templates library (fill-in boxes on uploaded forms).
module.exports.formHelpers = { COLUMNS, findResidents, choicesFrom, cellValue, detectFormField };