const db = require('../db');
const u = require('./util');

const pad = (id) => String(id).padStart(5, '0');
const year = () => u.today().slice(0, 4);

// Fonts offered for printed documents. Each falls back to a similar font if
// the printing computer does not have it installed.
const FONTS = {
  times: { label: 'Times New Roman', css: "'Times New Roman', Times, serif" },
  georgia: { label: 'Georgia', css: 'Georgia, serif' },
  cambria: { label: 'Cambria', css: 'Cambria, Georgia, serif' },
  bookman: { label: 'Bookman Old Style', css: "'Bookman Old Style', 'Book Antiqua', Georgia, serif" },
  garamond: { label: 'Garamond', css: "Garamond, 'EB Garamond', Georgia, serif" },
  arial: { label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  calibri: { label: 'Calibri', css: 'Calibri, Carlito, Arial, sans-serif' },
  tahoma: { label: 'Tahoma', css: 'Tahoma, Verdana, sans-serif' },
  century: { label: 'Century Gothic', css: "'Century Gothic', Futura, Arial, sans-serif" },
};
// Photo box sizes for the requester's photo.
const PHOTO_SIZES = {
  '1x1': { label: '1 × 1 inch', w: '1in', h: '1in' },
  '1.5x1.5': { label: '1.5 × 1.5 inch', w: '1.5in', h: '1.5in' },
  '2x2': { label: '2 × 2 inch', w: '2in', h: '2in' },
  passport: { label: 'Passport (35 × 45 mm)', w: '35mm', h: '45mm' },
};
const PAPERS = { letter: 'Letter (8.5 × 11 in)', a4: 'A4', legal: 'Legal (8.5 × 13 in)' };

// Print layout options for a template. Missing options fall back to these.
const LAYOUT_DEFAULTS = {
  paper: 'letter',
  font_family: 'times',
  font_size: 13,
  photo_size: '2x2',
  title: '',
  office_line: 'OFFICE OF THE PUNONG BARANGAY',
  show_logos: true,
  watermark: false,
  show_photo: false,
  photo_label: '',
  show_thumbmark: false,
  show_applicant_signature: true,
  // Print the saved signature of each official above their name (Settings › Signatures).
  show_esign: true,
  signatories: '{{captain}} | Punong Barangay',
  footer_note: 'Not valid without the official barangay seal.',
  show_control: true,
  show_or: true,
  show_ctc: true,
  show_amount: true,
  show_date: true,
  show_left_officials: false,
  left_officials_title: 'BARANGAY OFFICIALS',
  left_officials_list: '',
};

const parseJson = (s) => { try { return JSON.parse(s || '{}') || {}; } catch (e) { return {}; } };

// The template's layout, with a single document's own choices (if any) on top.
function layoutOf(template, documentLayout) {
  const base = { ...LAYOUT_DEFAULTS };
  if (template && String(template.category || '').toLowerCase() === 'permit' && !template.layout) {
    Object.assign(base, { show_applicant_signature: false, show_ctc: false });
  }
  const l = { ...base, ...parseJson(template && template.layout), ...parseJson(documentLayout) };
  if (!FONTS[l.font_family]) l.font_family = 'times';
  if (!PHOTO_SIZES[l.photo_size]) l.photo_size = '2x2';
  l.font_css = FONTS[l.font_family].css;
  l.photo_w = PHOTO_SIZES[l.photo_size].w;
  l.photo_h = PHOTO_SIZES[l.photo_size].h;
  l.photo_text = l.photo_label || PHOTO_SIZES[l.photo_size].label.replace(/ inch$/, '') + ' photo';
  return l;
}

const pick = (v, list, fallback) => (Object.prototype.hasOwnProperty.call(list, v) ? v : fallback);
const fontSize = (v) => Math.min(16, Math.max(10, parseInt(v, 10) || 13));

// The options that can also be chosen per document when issuing or editing it.
function documentOptionsFromForm(b) {
  return {
    paper: pick(b.paper, PAPERS, 'letter'),
    font_family: pick(b.font_family, FONTS, 'times'),
    font_size: fontSize(b.font_size),
    show_photo: !!b.show_photo,
    photo_size: pick(b.photo_size, PHOTO_SIZES, '2x2'),
    show_thumbmark: !!b.show_thumbmark,
    show_applicant_signature: !!b.show_applicant_signature,
    show_esign: !!b.show_esign,
  };
}

function layoutFromForm(b) {
  const flag = (k) => !!b[k];
  return {
    ...documentOptionsFromForm(b),
    title: String(b.layout_title || '').trim().slice(0, 120),
    office_line: String(b.office_line || '').trim().slice(0, 120),
    show_logos: flag('show_logos'), watermark: flag('watermark'),
    show_photo: flag('show_photo'), photo_label: String(b.photo_label || '').trim().slice(0, 40),
    show_thumbmark: flag('show_thumbmark'), show_applicant_signature: flag('show_applicant_signature'), show_esign: flag('show_esign'),
    signatories: String(b.signatories || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8).join('\n'),
    footer_note: String(b.footer_note || '').trim().slice(0, 300),
    show_control: flag('show_control'), show_or: flag('show_or'), show_ctc: flag('show_ctc'),
    show_amount: flag('show_amount'), show_date: flag('show_date'),
    show_left_officials: flag('show_left_officials'),
    left_officials_title: String(b.left_officials_title || 'BARANGAY OFFICIALS').trim().slice(0, 80),
    left_officials_list: String(b.left_officials_list || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 25).join('\n'),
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

// Resolves left-column officials either from custom lines in the template or from active Barangay Officials.
async function leftOfficials(layout, settings) {
  if (!layout.show_left_officials) return [];
  const sub = (s) => String(s).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (settings[k] != null ? settings[k] : m));
  const customLines = String(layout.left_officials_list || '').split('\n').map((x) => x.trim()).filter(Boolean);
  if (customLines.length) {
    return customLines.map((line) => {
      const [name, ...rest] = line.split('|');
      return { name: sub(name || '').trim(), position: sub(rest.join('|')).trim() };
    }).filter((o) => o.name || o.position);
  }

  try {
    const rows = await db.q("SELECT title, data FROM content WHERE kind='official' AND published=true ORDER BY sort, id");
    if (rows.length) {
      return rows.map((r) => {
        const d = parseJson(r.data);
        return {
          name: String(r.title || '').trim(),
          position: String(d.position || d.role || d.committee || '').trim(),
        };
      }).filter((o) => o.name);
    }
  } catch (e) {}

  return [
    settings.captain && { name: settings.captain, position: 'Punong Barangay' },
    settings.secretary && { name: settings.secretary, position: 'Barangay Secretary' },
    settings.treasurer && { name: settings.treasurer, position: 'Barangay Treasurer' },
  ].filter(Boolean);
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
  const settings = await u.getSettings();
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const row = await db.one(
      "UPDATE settings SET value = (value::bigint + 1)::text WHERE key='control_next' RETURNING (value::bigint - 1)::text AS n"
    );
    if (!row) throw new Error('Document numbering counter is missing.');
    const control = formatControl(settings.control_format, row.n).trim();
    const existing = await db.one(`
      SELECT id FROM documents WHERE upper(trim(control_no))=upper($1)
        AND nullif(trim(control_no), '') IS NOT NULL AND coalesce(doc_kind,'') <> 'barangay_id'`, [control]);
    if (!existing) return control;
  }
  throw new Error('Document numbering counter overlaps existing certificates. Review the configured next number.');
}

/* ---------- Document text ---------- */

function commonData(settings) {
  return {
    barangay: settings.barangay,
    municipality: settings.municipality,
    province: settings.province,
    captain: settings.captain,
    secretary: settings.secretary,
    treasurer: settings.treasurer,
    date_issued: u.fmtDate(u.today()),
    ...dateParts(u.today()),
  };
}

// "Issued this 5th day of December, 2026" pieces for forms copied from Word.
function dateParts(iso) {
  const d = new Date(String(iso) + 'T00:00:00');
  const day = d.getDate();
  const sfx = (day % 100 >= 11 && day % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] || 'th');
  return {
    day_ordinal: `${day}${sfx}`,
    month_name: d.toLocaleString('en-US', { month: 'long' }),
    year: String(d.getFullYear()),
    year_short: String(d.getFullYear()).slice(-2),
  };
}

async function residentAddress(resident) {
  const sitio = resident.sitio_id ? await db.one('SELECT name FROM sitios WHERE id=$1', [resident.sitio_id]) : null;
  return [resident.address, sitio ? 'Sitio ' + sitio.name : resident.purok].filter(Boolean).join(', ');
}

async function buildBody(template, resident, extra) {
  const settings = await u.getSettings();
  const resAddr = await residentAddress(resident);
  const sitioRow = resident.sitio_id ? await db.one('SELECT name FROM sitios WHERE id=$1', [resident.sitio_id]) : null;
  const bizAddr = extra.business_address || resAddr;
  return u.fill(template.body, {
    ...commonData(settings),
    full_name: u.fullName(resident),
    age: u.age(resident.birthdate),
    place_of_birth: resident.place_of_birth || '',
    birthplace: resident.place_of_birth || '',
    sex: resident.sex || '',
    civil_status: resident.civil_status || '',
    citizenship: resident.citizenship || '',
    occupation: resident.occupation || '',
    address: resAddr,
    sitio: sitioRow ? sitioRow.name : (resident.purok || ''),
    purok: resident.purok || '',
    business_name: extra.business_name || '',
    business_address: bizAddr,
    property_address: bizAddr,
    permit_address: bizAddr,
    purpose: extra.purpose || '',
    control_no: extra.control_no || '',
    valid_until: extra.valid_until ? u.fmtDate(extra.valid_until) : '',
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

async function issueDocument(req, { resident, template, purpose, or_no, ctc_no, layout, valid_until, business_name, business_address, noExpiry = false, renewsDocumentId = null }) {
  const control_no = await nextControlNo();
  // Valid until: the date picked when issuing, or the template's validity period counted from today.
  const validUntil = noExpiry ? null : require('./validity').validUntilFor(template, u.today(), valid_until);
  const body = await buildBody(template, resident, { purpose, control_no, or_no, ctc_no, valid_until: validUntil, business_name, business_address });
  const doc = await db.ins('documents', {
    control_no,
    template_id: template.id,
    template_name: template.name,
    resident_id: resident.id,
    purpose, or_no, ctc_no, body,
    amount: template.fee,
    layout: layout ? JSON.stringify(layout) : null,
    issued_by: req.user.id,
    valid_until: validUntil,
    renews_document_id: renewsDocumentId,
    status: 'valid',
  });
  await u.audit(req, 'issued', 'document', doc.id, `${template.name} for ${u.fullName(resident)} (${control_no})`);
  return doc;
}

async function permitBody(permit, template) {
  const settings = await u.getSettings();
  return u.fill(template.body, {
    ...commonData(settings),
    permit_type: permit.type,
    type: permit.type,
    title: permit.type,
    purpose: permit.details || permit.type,
    permit_type: permit.type,
    type: permit.type,
    title: permit.type,
    purpose: permit.details || permit.type,
    applicant_name: permit.applicant_name,
    business_name: permit.business_name || '',
    permit_address: permit.address || '',
    business_address: permit.address || '',
    applicant_address: permit.applicant_address || permit.address || '',
    details: permit.details || '',
    permit_no: permit.permit_no || '',
    valid_until: u.fmtDate(permit.valid_until),
    or_no: permit.or_no || '',
  });
}

module.exports = {
  dateParts,
  issueDocument, buildBody, permitBody, unsettledCases, nextControlNo, formatControl,
  layoutOf, layoutFromForm, documentOptionsFromForm, signatories, leftOfficials,
  LAYOUT_DEFAULTS, FONTS, PHOTO_SIZES, PAPERS, pad, year,
};