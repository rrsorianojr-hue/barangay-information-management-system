const db = require('../db');
const u = require('./util');

const pad = (id) => String(id).padStart(5, '0');
const year = () => u.today().slice(0, 4);

// Print layout options for a template. Missing options fall back to these.
const LAYOUT_DEFAULTS = {
  paper: 'letter',
  font_size: 13,
  title: '',
  office_line: 'OFFICE OF THE PUNONG BARANGAY',
  show_logos: true,
  watermark: false,
  show_photo: false,
  photo_label: '2x2 photo',
  show_thumbmark: false,
  show_applicant_signature: true,
  signatories: '{{captain}} | Punong Barangay',
  footer_note: 'Not valid without the official barangay seal.',
  show_control: true,
  show_or: true,
  show_ctc: true,
  show_amount: true,
  show_date: true,
};

function layoutOf(template) {
  let saved = {};
  try { saved = JSON.parse((template && template.layout) || '{}'); } catch (e) { /* use defaults */ }
  const base = { ...LAYOUT_DEFAULTS };
  if (template && template.category === 'permit' && !template.layout) {
    Object.assign(base, { show_applicant_signature: false, show_ctc: false });
  }
  return { ...base, ...saved };
}

function layoutFromForm(b) {
  const paper = ['letter', 'a4', 'legal'].includes(b.paper) ? b.paper : 'letter';
  const size = Math.min(16, Math.max(10, parseInt(b.font_size, 10) || 13));
  const flag = (k) => !!b[k];
  return {
    paper, font_size: size,
    title: String(b.layout_title || '').trim().slice(0, 120),
    office_line: String(b.office_line || '').trim().slice(0, 120),
    show_logos: flag('show_logos'), watermark: flag('watermark'),
    show_photo: flag('show_photo'), photo_label: String(b.photo_label || '2x2 photo').trim().slice(0, 40),
    show_thumbmark: flag('show_thumbmark'), show_applicant_signature: flag('show_applicant_signature'),
    signatories: String(b.signatories || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8).join('\n'),
    footer_note: String(b.footer_note || '').trim().slice(0, 300),
    show_control: flag('show_control'), show_or: flag('show_or'), show_ctc: flag('show_ctc'),
    show_amount: flag('show_amount'), show_date: flag('show_date'),
  };
}

// "Name | Position" lines, where the name may use {{captain}}, {{secretary}} or {{treasurer}}.
function signatories(layout, settings) {
  const sub = (s) => String(s).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (settings[k] != null ? settings[k] : m));
  return String(layout.signatories || '').split('\n').map((line) => {
    const [name, ...rest] = line.split('|');
    return { name: sub(name || '').trim(), position: sub(rest.join('|')).trim() };
  }).filter((s) => s.name || s.position);
}

/* ---------- Control numbers ---------- */

function formatControl(format, n) {
  const f = format && /\{N+\}/.test(format) ? format : '{YYYY}-{NNNNN}';
  return f
    .replace(/\{YYYY\}/g, year())
    .replace(/\{MM\}/g, u.today().slice(5, 7))
    .replace(/\{(N+)\}/g, (m, ns) => String(n).padStart(ns.length, '0'));
}

// Takes the next number from the counter in one statement, so two staff never get the same number.
async function nextControlNo() {
  const row = await db.one(
    "UPDATE settings SET value = (value::int + 1)::text WHERE key='control_next' RETURNING value::int - 1 AS n"
  );
  const s = await u.getSettings();
  return formatControl(s.control_format, row ? row.n : 1);
}

/* ---------- Document text ---------- */

function commonData(settings) {
  return {
    barangay: settings.barangay,
    municipality: settings.municipality,
    province: settings.province,
    captain: settings.captain,
    secretary: settings.secretary,
    date_issued: u.fmtDate(u.today()),
  };
}

async function residentAddress(resident) {
  const sitio = resident.sitio_id ? await db.one('SELECT name FROM sitios WHERE id=$1', [resident.sitio_id]) : null;
  return [resident.address, sitio ? 'Sitio ' + sitio.name : resident.purok].filter(Boolean).join(', ');
}

async function buildBody(template, resident, extra) {
  const settings = await u.getSettings();
  return u.fill(template.body, {
    ...commonData(settings),
    full_name: u.fullName(resident),
    age: u.age(resident.birthdate),
    sex: resident.sex || '',
    civil_status: resident.civil_status || '',
    citizenship: resident.citizenship || '',
    occupation: resident.occupation || '',
    address: await residentAddress(resident),
    purok: resident.purok || '',
    purpose: extra.purpose || '',
    control_no: extra.control_no || '',
    or_no: extra.or_no || '',
    ctc_no: extra.ctc_no || '',
  });
}

// Open cases where this resident is the respondent.
function unsettledCases(residentId) {
  return db.q(
    "SELECT id, case_no, type FROM incidents WHERE respondent_resident_id=$1 AND status NOT IN ('resolved','dismissed')",
    [residentId]
  );
}

async function issueDocument(req, { resident, template, purpose, or_no, ctc_no }) {
  const control_no = await nextControlNo();
  const body = await buildBody(template, resident, { purpose, control_no, or_no, ctc_no });
  const doc = await db.ins('documents', {
    control_no,
    template_id: template.id,
    template_name: template.name,
    resident_id: resident.id,
    purpose, or_no, ctc_no, body,
    amount: template.fee,
    issued_by: req.user.id,
  });
  await u.audit(req, 'issued', 'document', doc.id, `${template.name} for ${u.fullName(resident)} (${control_no})`);
  return doc;
}

async function permitBody(permit, template) {
  const settings = await u.getSettings();
  return u.fill(template.body, {
    ...commonData(settings),
    applicant_name: permit.applicant_name,
    business_name: permit.business_name || '',
    permit_address: permit.address || '',
    details: permit.details || '',
    permit_no: permit.permit_no || '',
    valid_until: u.fmtDate(permit.valid_until),
    or_no: permit.or_no || '',
  });
}

module.exports = {
  issueDocument, buildBody, permitBody, unsettledCases, nextControlNo, formatControl,
  layoutOf, layoutFromForm, signatories, LAYOUT_DEFAULTS, pad, year,
};
