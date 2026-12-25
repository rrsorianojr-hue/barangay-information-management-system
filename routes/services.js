// Template editor, document issuance, online requests and permits.
const express = require('express');
const router = express.Router();
const multer = require('multer');
const zlib = require('zlib');
const QRCode = require('qrcode');
const db = require('../db');
const u = require('../lib/util');
const docs = require('../lib/docs');
const ai = require('../lib/ai');
const { placeholders } = require('../lib/defaults');

const choices = { FONTS: docs.FONTS, PHOTO_SIZES: docs.PHOTO_SIZES, PAPERS: docs.PAPERS };
router.use((req, res, next) => { res.locals.choices = choices; next(); });

const templateFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
}).single('template_file');

// Lightweight native .docx XML extractor (reads word/document.xml from ZIP without extra dependencies)
function extractDocxText(buffer) {
  const eocdSig = 0x06054b50;
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === eocdSig) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Invalid .docx file (ZIP directory not found).');

  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);
    const fileName = buffer.toString('utf8', pos + 46, pos + 46 + nameLen);

    if (fileName === 'word/document.xml') {
      const lNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const lExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const compressed = buffer.subarray(dataStart, dataStart + compSize);
      const xmlBuf = method === 0 ? compressed : zlib.inflateRawSync(compressed);
      const xml = xmlBuf.toString('utf8');

      return xml
        .replace(/<\/w:p>/g, '\n')
        .replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<w:tab[^>]*\/>/g, ' ')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('Could not find document text inside the .docx file.');
}

function extractUploadedTemplateText(file) {
  const name = String(file.originalname || '').toLowerCase();
  if (name.endsWith('.docx')) {
    return extractDocxText(file.buffer);
  }
  if (name.endsWith('.doc')) {
    throw new Error('Legacy .doc binary files are not supported. Please save the file as .docx or .txt in Word and upload again.');
  }
  const raw = file.buffer.toString('utf8');
  if (name.endsWith('.html') || name.endsWith('.htm')) {
    return raw.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return raw.trim();
}

const requireDocumentEdit = u.requireModule('documents', 'edit');
const requireRequestEdit = u.requireModule('requests', 'edit');
const requirePermitEdit = u.requireModule('permits', 'edit');

const residentOptions = () =>
  db.q("SELECT id, first_name, middle_name, last_name, suffix, address FROM residents WHERE status='active' ORDER BY last_name, first_name LIMIT 5000");

/* ---------- Printing ---------- */

function metaRows(layout, v) {
  return [
    layout.show_control && ['Control No.', v.control_no],
    layout.show_or && ['O.R. No.', v.or_no],
    layout.show_ctc && ['CTC No.', v.ctc_no],
    layout.show_amount && ['Amount paid', v.amount != null ? 'PHP ' + Number(v.amount).toFixed(2) : null],
    layout.show_date && ['Date issued', v.date],
    ...(v.extra || []),
  ].filter((m) => m && m[1]);
}

async function buildQrDataUrl(req, verifyMeta) {
  if (!verifyMeta || !verifyMeta.controlNo) return null;
  try {
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const sig = u.signVerifyCode(verifyMeta.kind, verifyMeta.id, verifyMeta.controlNo);
    const verifyUrl = `${baseUrl}/verify?no=${encodeURIComponent(verifyMeta.controlNo)}&sig=${encodeURIComponent(sig)}`;
    return await QRCode.toDataURL(verifyUrl, { width: 120, margin: 1, errorCorrectionLevel: 'M' });
  } catch (e) {
    return null;
  }
}

async function renderPrint(req, res, { template, docLayout, title, body, values, photoId, back, editUrl, verifyMeta, residentId }) {
  const layout = docs.layoutOf(template, docLayout);
  const settings = await u.getSettings();
  const qrDataUrl = await buildQrDataUrl(req, verifyMeta);
  const showQr = Boolean(qrDataUrl) && req.query.qr !== '0';
  const leftOfficials = await docs.leftOfficials(layout, settings);
  res.render('print', {
    title: layout.title || title,
    body, layout, back, editUrl,
    signatories: layout.show_esign === false ? docs.signatories(layout, settings) : await require('../lib/signatures').attach(docs.signatories(layout, settings)),
    leftOfficials,
    photo: photoId ? '/files/' + photoId : null,
    // The applicant's own saved signature, above "Signature of applicant".
    applicantSig: residentId && (await db.one('SELECT signature_id FROM residents WHERE id=$1', [residentId]) || {}).signature_id ? '/resident-signature/' + residentId : null,
    meta: metaRows(layout, values),
    qrDataUrl,
    showQr,
    verifyControlNo: verifyMeta ? verifyMeta.controlNo : null,
    verifySecret: verifyMeta ? u.fmtSecret(u.signVerifyCode(verifyMeta.kind, verifyMeta.id, verifyMeta.controlNo)) : null,
    verifyValidUntil: verifyMeta && verifyMeta.validUntil ? u.fmtDate(verifyMeta.validUntil) : null,
  });
}

/* ---------- Templates ---------- */

router.get('/templates', async (req, res) => {
  res.render('templates/list', {
    title: 'Templates',
    rows: await db.q("SELECT * FROM templates WHERE lower(coalesce(category,'')) NOT IN ('lupon','kp','katarungang pambarangay') ORDER BY category, name"),
  });
});

router.post('/templates/seed-library', u.requireAdmin, async (req, res) => {
  const { CERT_LIBRARY } = require('../lib/cert-library');
  let added = 0;
  for (const t of CERT_LIBRARY) {
    if (!(await db.one('SELECT id FROM templates WHERE lower(name)=lower($1)', [t.name]))) { await db.ins('templates', t); added++; }
  }
  u.flash(req, 'success', added ? `Added ${added} Philippine Barangay certificate template(s).` : 'All standard Barangay certificate templates are already present.');
  res.redirect('/templates');
});
router.get('/templates/new', u.requireAdmin, async (req, res) => {
  const t = {
    category: 'Certificate',
    fee: 0,
    body: '<p><b>TO WHOM IT MAY CONCERN:</b></p><p>This is to certify that <b>{{full_name}}</b> ...</p>',
    active: true,
  };
  const sampleOfficials = await docs.leftOfficials({ show_left_officials: true }, await u.getSettings());
  res.render('templates/form', { title: 'New template', t, layout: docs.layoutOf(t), placeholders, sampleOfficials });
});

router.get('/templates/:id/edit', u.requireAdmin, async (req, res, next) => {
  const t = await db.one('SELECT * FROM templates WHERE id=$1', [u.toInt(req.params.id)]);
  if (!t) return next();
  const sampleOfficials = await docs.leftOfficials({ show_left_officials: true }, await u.getSettings());
  res.render('templates/form', { title: 'Edit template', t, layout: docs.layoutOf(t), placeholders, sampleOfficials });
});

async function handleAiTemplateSuggest(req, res) {
  try {
    const flatPlaceholders = Array.isArray(placeholders)
      ? placeholders.map((p) => (Array.isArray(p) ? p[0] : p))
      : Object.values(placeholders || {}).flat();

    const payload = req.body || {};
    const notes = [
      payload.notes,
      payload.currentBody ? `Existing draft HTML to improve/format:\n${payload.currentBody}` : '',
    ].filter(Boolean).join('\n\n');

    const result = await ai.suggestTemplateFormat({
      name: payload.name,
      category: payload.category,
      notes,
      availablePlaceholders: flatPlaceholders,
    });
    res.json({ ok: true, html: result.body || '', ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Could not generate template format.' });
  }
}

router.post(['/templates/ai-suggest', '/templates/ai-format'], u.requireAdmin, express.json(), handleAiTemplateSuggest);

// AI suggestion for classifying "Other" document requests
async function handleAiRequestClassification(req, res) {
  try {
    const { customTitle, customPurpose } = req.body || {};
    if (!customTitle || !customPurpose) {
      return res.status(400).json({ ok: false, error: 'Both custom title and purpose are required.' });
    }
    const templates = await db.q('SELECT id, name, category, fee FROM templates WHERE active ORDER BY name');
    const result = await ai.suggestRequestClassification({ customTitle, customPurpose, availableTemplates: templates });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Could not generate classification suggestion.' });
  }
}

router.post('/requests/ai-classify', u.requireAdmin, express.json(), handleAiRequestClassification);

// Upload an existing Barangay template (.docx, .html, .txt) and auto-convert dynamic fields into {{placeholders}}
router.post('/templates/ai-import-file', u.requireAdmin, (req, res) => {
  templateFileUpload(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ ok: false, error: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds the 8 MB limit.' : err.message });
    }
    if (!req.file) {
      return res.status(400).json({ ok: false, error: 'Please choose a .docx, .html, or .txt file to upload.' });
    }
    try {
      const extractedText = extractUploadedTemplateText(req.file);
      if (!extractedText || extractedText.length < 15) {
        return res.status(400).json({ ok: false, error: 'The uploaded file appears empty or unreadable.' });
      }

      const flatPlaceholders = Array.isArray(placeholders)
        ? placeholders.map((p) => (Array.isArray(p) ? p[0] : p))
        : Object.values(placeholders || {}).flat();

      const baseFileName = String(req.file.originalname || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const conversionInstructions = [
        'CONVERT THIS UPLOADED EXISTING BARANGAY DOCUMENT INTO A REUSABLE TEMPLATE.',
        'Instructions:',
        '1. Preserve the original structure, legal phrasing, paragraphs, and tone of the uploaded document as faithfully as possible.',
        '2. Identify all sample/specific person details, dates, numbers, and barangay officials inside the uploaded text and replace them with the exact matching placeholders from Allowed Placeholders:',
        '   - Person full name -> {{full_name}} (or {{applicant_name}} for business permits)',
        '   - Age -> {{age}}, Sex -> {{sex}}, Civil Status -> {{civil_status}}, Citizenship -> {{citizenship}}, Occupation -> {{occupation}}',
        '   - Street / Purok / Sitio / Address -> {{address}} (or {{purok}})',
        '   - Purpose -> {{purpose}}',
        '   - Day / Month / Year issued -> {{date_issued}}',
        '   - Control / OR / CTC / Permit numbers -> {{control_no}}, {{or_no}}, {{ctc_no}}, {{permit_no}}',
        '   - Barangay / Municipality / Province / Punong Barangay / Secretary -> {{barangay}}, {{municipality}}, {{province}}, {{captain}}, {{secretary}}',
        '3. Remove redundant static header lines (like "Republic of the Philippines / Province of / Municipality of / Barangay") from the body because the system prints the official letterhead automatically.',
        '4. Remove bottom signature lines for the Punong Barangay from the body because the system prints signatories at the bottom automatically.',
        '',
        'UPLOADED DOCUMENT TEXT:',
        extractedText.slice(0, 12000),
      ].join('\n');

      const result = await ai.suggestTemplateFormat({
        name: req.body.name || baseFileName,
        category: req.body.category || 'Certificate',
        notes: conversionInstructions,
        availablePlaceholders: flatPlaceholders,
      });

      res.json({ ok: true, html: result.body || '', ...result });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message || 'Could not convert uploaded template.' });
    }
  });
});

// Live preview of the template form while editing (nothing is saved).
router.post('/templates/preview-live', u.requireAdmin, async (req, res) => {
  const b = req.body || {};
  const t = {
    id: 0,
    name: u.clean(b.name) || 'Template preview',
    category: (u.clean(b.category) || 'certificate').toLowerCase() === 'permit' ? 'permit' : (u.clean(b.category) || 'certificate'),
    fee: u.toNum(b.fee),
    body: u.sanitizeHtml(b.body || ''),
    layout: JSON.stringify(docs.layoutFromForm(b)),
  };
  req.query.qr = '0';
  return renderTemplateSample(req, res, t, null);
});

router.get('/templates/:id/preview', async (req, res, next) => {
  const t = await db.one('SELECT * FROM templates WHERE id=$1', [u.toInt(req.params.id)]);
  if (!t) return next();
  return renderTemplateSample(req, res, t, `/templates/${t.id}/edit`);
});

async function renderTemplateSample(req, res, t, back) {
  const q = req.query || {};
  const picked = u.toInt(q.resident) ? await db.one('SELECT * FROM residents WHERE id=$1', [u.toInt(q.resident)]) : null;
  const sample = picked || { first_name: 'Juan', middle_name: 'Santos', last_name: 'Dela Cruz', birthdate: '1990-01-15', sex: 'Male', civil_status: 'Married', citizenship: 'Filipino', occupation: 'Driver', address: '123 Rizal Street' };
  const isPermit = String(t.category || '').toLowerCase() === 'permit';
  const appName = picked ? u.fullName(picked) : (u.clean(q.applicant_name) || 'Juan S. Dela Cruz');
  const body = isPermit
    ? await docs.permitBody({ applicant_name: appName, business_name: u.clean(q.business_name) || 'Dela Cruz Sari-sari Store', address: u.clean(q.business_address) || '123 Rizal Street', details: u.clean(q.purpose) || 'Retail of basic goods', permit_no: 'PMT-0000-00000', valid_until: `${docs.year()}-12-31`, or_no: '0000000' }, t)
    : await docs.buildBody(t, sample, { purpose: u.clean(q.purpose) || 'official and legal transactions', business_name: u.clean(q.business_name), business_address: u.clean(q.business_address), control_no: 'SAMPLE-00000', or_no: '0000000', ctc_no: 'CTC-0000' });
  await renderPrint(req, res, {
    template: t, title: t.name, body, back,
    values: { control_no: 'SAMPLE-00000', or_no: '0000000', ctc_no: 'CTC-0000', amount: t.fee, date: u.fmtDate(u.today()) },
    verifyMeta: t.id ? { kind: 'sample', id: t.id, controlNo: 'SAMPLE-00000' } : null,
  });
}

async function saveTemplate(req, res, id) {
  const b = req.body;
  const rawCategory = u.clean(b.category) || 'Certificate';
  const category = rawCategory.toLowerCase() === 'permit' ? 'permit' : rawCategory.slice(0, 60);
  const data = {
    name: u.clean(b.name),
    category,
    fee: u.toNum(b.fee),
    body: u.sanitizeHtml(b.body),
    active: !!b.active,
    validity_unit: Object.keys(require('../lib/validity').UNITS).includes(b.validity_unit) ? b.validity_unit : 'none',
    validity_value: Math.max(0, Math.min(1000, u.toInt(b.validity_value) || 0)),
    layout: JSON.stringify(docs.layoutFromForm(b)),
    updated_at: new Date(),
  };
  const back = id ? `/templates/${id}/edit` : '/templates/new';
  if (!data.name || !u.clean(data.body)) {
    u.flash(req, 'danger', 'Template name and content are required.');
    return res.redirect(back);
  }
  if (await db.one('SELECT id FROM templates WHERE lower(name)=lower($1) AND id<>$2', [data.name, id || 0])) {
    u.flash(req, 'danger', 'Another template already uses that name.');
    return res.redirect(back);
  }
  const t = id ? await db.upd('templates', id, data) : await db.ins('templates', data);
  await u.audit(req, id ? 'updated' : 'added', 'template', t.id, t.name);
  u.flash(req, 'success', 'Template saved.');
  res.redirect(b.after === 'preview' ? `/templates/${t.id}/preview` : `/templates/${t.id}/edit`);
}

router.post('/templates', u.requireAdmin, (req, res) => saveTemplate(req, res, null));
router.post('/templates/:id', u.requireAdmin, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  if (!(await db.one('SELECT id FROM templates WHERE id=$1', [id]))) return next();
  return saveTemplate(req, res, id);
});

router.post('/templates/:id/delete', u.requireAdmin, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const t = await db.one('SELECT * FROM templates WHERE id=$1', [id]);
  if (!t) return next();

  // Goes to the Recycle bin (kept 30 days, can be restored).
  const out = await require('../lib/recycle').trash('template', id, req.user.id);
  if (!out.ok) {
    u.flash(req, 'danger', `Cannot delete: ${out.error}`);
    return res.redirect('/forms-library');
  }
  await u.audit(req, 'deleted', 'template', id, t.name + ' (to Recycle bin)');
  u.flash(req, 'success', `"${t.name}" was moved to the Recycle bin. You can restore it within 30 days.`);
  res.redirect('/forms-library');
});

/* ---------- Issued Documents (Sub-tabs: Certificates & Clearances, Permits, IDs, Others) ---------- */

const PERMIT_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'revoked'];
const DOC_TABS = ['certs', 'permits', 'ids', 'others'];
const LIST_PAGE_SIZE = 50;
const listPage = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= 1000000 ? number : 1;
};
function applyPermitExpiry(permit, today = u.today()) {
  if (permit.status === 'approved' && permit.valid_until && permit.valid_until < today) {
    permit.status = 'expired';
  }
}

async function docSummary(today, canDocs, canPermits) {
  if (!canDocs && !canPermits) return { total: 0, valid: 0, expired: 0, revoked: 0, month: 0 };
  const mStart = today.slice(0, 7) + '-01';
  const d = canDocs ? await db.one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status<>'revoked' AND (valid_until IS NULL OR valid_until >= $1))::int AS valid, count(*) FILTER (WHERE status<>'revoked' AND valid_until IS NOT NULL AND valid_until < $1)::int AS expired, count(*) FILTER (WHERE status='revoked')::int AS revoked, count(*) FILTER (WHERE issued_at::date >= $2::date)::int AS month FROM documents`, [today, mStart]) : { total:0, valid:0, expired:0, revoked:0, month:0 };
  const p = canPermits ? await db.one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status='approved' AND (valid_until IS NULL OR valid_until >= $1))::int AS valid, count(*) FILTER (WHERE status='expired' OR (status='approved' AND valid_until < $1))::int AS expired, count(*) FILTER (WHERE status='revoked')::int AS revoked, count(*) FILTER (WHERE applied_at::date >= $2::date)::int AS month FROM permits`, [today, mStart]) : { total:0, valid:0, expired:0, revoked:0, month:0 };
  return { total: d.total + p.total, valid: d.valid + p.valid, expired: d.expired + p.expired, revoked: d.revoked + p.revoked, month: d.month + p.month };
}

router.get('/documents', async (req, res) => {
  const canViewDocuments = u.canViewModule(req.user, 'documents');
  const canViewPermits = u.canViewModule(req.user, 'permits');
  const allowedTabs = DOC_TABS.filter((key) => key === 'permits' ? canViewPermits : canViewDocuments);
  const tab = DOC_TABS.includes(req.query.tab) ? req.query.tab : allowedTabs[0];
  if (!allowedTabs.includes(tab)) {
    return res.status(403).render('error', { title: 'Access Restricted', message: u.MODULE_DENIED });
  }
  const search = String(req.query.q || '').trim().slice(0, 200);
  const page = listPage(req.query.page);
  const perPage = [25, 50, 100].includes(Number(req.query.size)) ? Number(req.query.size) : 50;
  const offset = (page - 1) * perPage;
  const pstatus = PERMIT_STATUSES.includes(req.query.pstatus) ? req.query.pstatus : '';
  const vstatus = ['valid', 'expired', 'revoked', 'month'].includes(req.query.vstatus) ? req.query.vstatus : '';
  const tplFilter = String(req.query.tpl || '').trim().slice(0, 100);
  const issuerFilter = u.toInt(req.query.issuer) || 0;
  const sitioFilter = u.toInt(req.query.sitio) || 0;
  const dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '';
  const dateTo = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : '';
  const orFilter = ['paid', 'unpaid'].includes(req.query.or) ? req.query.or : '';
  const sortMap = { control: 'd.control_no', doc: 'd.template_name', resident: 'r.last_name', issued: 'd.issued_at', valid: 'd.valid_until' };
  const sortCol = sortMap[req.query.sort] || 'd.id';
  const sortDir = req.query.dir === 'asc' ? 'ASC' : 'DESC';
  const today = u.today();
  const [certsCountRow, permitsCountRow, idsCountRow, othersCountRow] = await Promise.all([
    canViewDocuments && db.one("SELECT count(*)::int n FROM documents WHERE coalesce(doc_kind, 'certificate') = 'certificate'"),
    canViewPermits && db.one('SELECT count(*)::int n FROM permits'),
    canViewDocuments && db.one("SELECT count(*)::int n FROM documents WHERE doc_kind = 'barangay_id'"),
    canViewDocuments && db.one("SELECT count(*)::int n FROM documents WHERE doc_kind = 'other'"),
  ]);

  let rows = [];
  let permitRows = [];

  if (tab === 'permits') {
    permitRows = await db.q(
      `SELECT p.*, count(*) OVER ()::int AS matching_total FROM permits p WHERE ($1='' OR (CASE WHEN status='approved' AND valid_until < $3 THEN 'expired' ELSE status END)=$1)
         AND ($2='' OR applicant_name ILIKE '%'||$2||'%' OR coalesce(business_name,'') ILIKE '%'||$2||'%' OR coalesce(permit_no,'') ILIKE '%'||$2||'%' OR coalesce(type,'') ILIKE '%'||$2||'%')
       ORDER BY p.id DESC LIMIT $4 OFFSET $5`,
      [pstatus, search, today, LIST_PAGE_SIZE, offset]
    );
    permitRows.forEach((permit) => applyPermitExpiry(permit, today));
  } else {
    const kindMap = { certs: 'certificate', ids: 'barangay_id', others: 'other' };
    const targetKind = kindMap[tab] || 'certificate';
    rows = await db.q(
      `SELECT d.*, r.first_name, r.middle_name, r.last_name, r.suffix, st.name AS sitio_name, us.username AS issuer, count(*) OVER ()::int AS matching_total
       FROM documents d LEFT JOIN residents r ON r.id=d.resident_id LEFT JOIN sitios st ON st.id=r.sitio_id LEFT JOIN users us ON us.id=d.issued_by
       WHERE coalesce(d.doc_kind, 'certificate') = $1
         AND ($2='' OR (coalesce(r.first_name,'')||' '||coalesce(r.last_name,'')) ILIKE '%'||$2||'%' OR coalesce(d.control_no,'') ILIKE '%'||$2||'%' OR coalesce(d.template_name,'') ILIKE '%'||$2||'%' OR coalesce(d.purpose,'') ILIKE '%'||$2||'%' OR coalesce(d.or_no,'') ILIKE '%'||$2||'%')
         AND ($5='' OR d.template_name=$5)
         AND ($6=0 OR d.issued_by=$6)
         AND ($7=0 OR r.sitio_id=$7)
         AND ($8='' OR d.issued_at::date >= $8::date)
         AND ($9='' OR d.issued_at::date <= $9::date)
         AND ($10='' OR ($10='paid' AND coalesce(d.or_no,'')<>'') OR ($10='unpaid' AND coalesce(d.or_no,'')=''))
         AND ($11='' OR ($11='revoked' AND d.status='revoked') OR ($11='expired' AND d.status<>'revoked' AND d.valid_until IS NOT NULL AND d.valid_until < $12) OR ($11='valid' AND d.status<>'revoked' AND (d.valid_until IS NULL OR d.valid_until >= $12)) OR ($11='month' AND d.issued_at::date >= ($13)::date))
       ORDER BY ${sortCol} ${sortDir}, d.id DESC LIMIT $3 OFFSET $4`,
      [targetKind, search, perPage, offset, tplFilter, issuerFilter, sitioFilter, dateFrom, dateTo, orFilter, vstatus, today, today.slice(0, 7) + '-01']
    );
  }

  res.render('documents/list', {
    title: 'Issued documents',
    tab,
    rows,
    permitRows,
    allowedTabs,
    summary: await docSummary(today, canViewDocuments, canViewPermits), filters: { vstatus, tpl: tplFilter, issuer: issuerFilter, sitio: sitioFilter, from: dateFrom, to: dateTo, or: orFilter, sort: req.query.sort||"", dir: req.query.dir||"desc" }, pagination: { page, size: perPage, total: (tab === 'permits' ? permitRows : rows)[0]?.matching_total ?? 0 },
    search,
    pstatus,
    permitStatuses: PERMIT_STATUSES,
    counts: {
      certs: certsCountRow?.n ?? 0,
      permits: permitsCountRow?.n ?? 0,
      ids: idsCountRow?.n ?? 0,
      others: othersCountRow?.n ?? 0,
    },
    today, filterOpts: { templates: await db.q("SELECT DISTINCT template_name FROM documents WHERE template_name IS NOT NULL ORDER BY 1"), issuers: await db.q("SELECT DISTINCT us.id, us.username FROM documents d JOIN users us ON us.id=d.issued_by ORDER BY 2"), sitios: await db.q("SELECT id, name FROM sitios ORDER BY 2") }, 
    STAGES: require('../lib/stages').STAGES,
    STAGE_LABEL: require('../lib/stages').LABEL,
  });
});

router.get('/documents/:id/details',async(req,res)=>{if(!u.canViewModule(req.user,'documents'))return res.sendStatus(403);const d=await db.one('SELECT d.*,r.first_name,r.middle_name,r.last_name,r.suffix,st.name AS sitio_name,us.username AS issuer FROM documents d LEFT JOIN residents r ON r.id=d.resident_id LEFT JOIN sitios st ON st.id=r.sitio_id LEFT JOIN users us ON us.id=d.issued_by WHERE d.id=$1',[u.toInt(req.params.id)]);if(!d)return res.sendStatus(404);const logs=await db.q("SELECT username,action,detail,created_at FROM audit_log WHERE (entity='document' AND entity_id=$1) OR detail ILIKE '%'||$2||'%' ORDER BY id DESC LIMIT 15",[d.id,d.control_no||"___"]);res.json({ok:true,doc:{...d,resident_name:d.resident_id?u.fullName(d):"—"},logs});});
router.get('/documents/new', requireDocumentEdit, async (req, res) => {
  res.render('documents/new', {
    title: 'Issue document',
    residents: await residentOptions(),
    templates: (await db.q("SELECT * FROM templates WHERE active AND lower(coalesce(category,'')) NOT IN ('permit','lupon','kp','katarungang pambarangay') ORDER BY name")).map((t) => {
      const l = docs.layoutOf(t);
      return { id: t.id, name: t.name, category: t.category || '', fee: t.fee, validity: require('../lib/validity').templateValidity(t), options: docs.documentOptionsFromForm({ ...l, show_photo: l.show_photo ? 1 : '', show_thumbmark: l.show_thumbmark ? 1 : '', show_applicant_signature: l.show_applicant_signature ? 1 : '' }) };
    }),
    selected: u.toInt(req.query.resident),
    selectedTemplate: u.toInt(req.query.template), showDupConfirm: req.query.dup === "1",
  });
});

router.post('/documents', requireDocumentEdit, async (req, res) => {
  const b = req.body;
  const resident = await db.one("SELECT * FROM residents WHERE id=$1 AND status='active'", [u.toInt(b.resident_id)]);
  const template = await db.one("SELECT * FROM templates WHERE id=$1 AND active AND lower(coalesce(category,'')) NOT IN ('permit','lupon','kp','katarungang pambarangay')", [u.toInt(b.template_id)]);
  if (!resident || !template || !u.clean(b.purpose)) {
    u.flash(req, 'danger', 'Please choose a resident and a document, and state the purpose.');
    return res.redirect('/documents/new');
  }
  const cases = await docs.unsettledCases(resident.id);
  if (cases.length && !b.override) {
    u.flash(req, 'danger', `${u.fullName(resident)} has an unsettled case (${cases.map((c) => c.case_no).join(', ')}). Tick "Issue despite unsettled case" to continue.`);
    return res.redirect('/documents/new?resident=' + resident.id);
  }
  const dup=await db.one("SELECT control_no,issued_at,stage FROM documents WHERE resident_id=$1 AND (template_id=$2 OR lower(template_name)=lower($3)) AND status='valid' AND (valid_until IS NULL OR (CASE WHEN valid_until ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN valid_until::date ELSE NULL END) >= CURRENT_DATE) ORDER BY id DESC LIMIT 1",[resident.id,template.id,template.name]);if(dup&&!b.confirm_duplicate){u.flash(req,"warning",`${u.fullName(resident)} already has a ${dup.stage==="released"?"released":"valid"} ${template.name} (${dup.control_no}, issued ${u.fmtDate(dup.issued_at)}). Tick "Confirm re-issuance" to issue another copy.`);return res.redirect(`/documents/new?resident=${resident.id}&template=${template.id}&dup=1`);}
  const cleanPurp = await require("../lib/ai").cleanPurposeGrammar(u.clean(b.purpose));
  const doc = await docs.issueDocument(req, { resident, template, purpose: cleanPurp, or_no: u.clean(b.or_no), ctc_no: u.clean(b.ctc_no), business_name: u.clean(b.business_name), business_address: u.clean(b.business_address), layout: docs.documentOptionsFromForm(b), valid_until: b.no_expiry ? null : b.valid_until });
  await u.audit(req,"issued document","resident",resident.id,`${template.name} (${doc.control_no}) — ${cleanPurp}`);
  res.redirect(`/documents/${doc.id}/print`);
});

const loadDoc = (id) => db.one('SELECT * FROM documents WHERE id=$1', [u.toInt(id)]);

// Older Renew actions copied the card title and body but lost doc_kind.
function isIdDocument(d) {
  return d.doc_kind === 'barangay_id' ||
    (!d.template_id && ['Official Barangay ID Card','Barangay Identification Card'].includes(d.template_name)
      && /^<p>Official Barangay (?:ID Card|Identification Card) /.test(d.body || ''));
}

function docTabFor(d) {
  if (!d || !d.doc_kind || d.doc_kind === 'certificate') return 'certs';
  if (d.doc_kind === 'barangay_id') return 'ids';
  return 'others';
}

// Revoke / cancel an issued document (the verification page then shows it is no longer valid), or undo it.
router.post("/documents/:id/renew", requireDocumentEdit, async (req, res, next) => {
  const o = await db.one("SELECT * FROM documents WHERE id=$1", [u.toInt(req.params.id)]); if (!o) return next();
  if (isIdDocument(o)) {
    if (!o.resident_id || o.status === 'revoked') {
      u.flash(req,'warning','This card is revoked or has no linked resident. Review the ID record first.');
      return res.redirect('/documents?tab=ids');
    }
    return res.redirect('/residents/'+o.resident_id+'/barangay-id?renew=1&side=both&page_mode=id');
  }
  const cn = await docs.nextControlNo();
  const vu = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
  const d = await db.ins("documents", { control_no: cn, template_id: o.template_id, template_name: o.template_name, resident_id: o.resident_id, purpose: o.purpose, amount: o.amount || 0, body: o.body, valid_until: vu, status: "active", issued_by: req.user.id });
  u.flash(req, "success", "Renewed with control # " + cn); res.redirect("/documents/" + d.id + "/print");
});
router.post('/documents/:id/revoke', requireDocumentEdit, async (req, res, next) => {
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  const undo = !!req.body.undo;
  await db.q('UPDATE documents SET status=$1, revoked_reason=$2 WHERE id=$3', [undo ? 'valid' : 'revoked', undo ? null : (u.clean(req.body.reason) || null), d.id]);
  await u.audit(req, undo ? 'restored' : 'revoked', 'document', d.id, d.control_no);
  u.flash(req, 'success', undo ? `${d.control_no} is valid again.` : `${d.control_no} was revoked. Verification now shows it is not valid.`);
  res.redirect('/documents?tab=' + docTabFor(d));
});

// Tell the resident about an issued document (being prepared, waiting for signature, ready, released).
router.post('/documents/:id/notify', requireDocumentEdit, async (req, res, next) => {
  const stages = require('../lib/stages');
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  const stage = req.body.stage;
  const back = '/documents?tab=' + docTabFor(d);
  if (!stages.valid(stage) || !d.resident_id) { u.flash(req, 'danger', d.resident_id ? 'Choose the status to send.' : 'This document is not linked to a resident.'); return res.redirect(back); }
  const note = (u.clean(req.body.note) || '').slice(0, 300);
  const result = await db.transaction(async () => {
    const request = await db.one('SELECT * FROM requests WHERE document_id=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE', [d.id]);
    const document = await db.one('SELECT d.*, r.sitio_id FROM documents d JOIN residents r ON r.id=d.resident_id WHERE d.id=$1 FOR UPDATE OF d', [d.id]);
    if (!document || !u.canEditSitio(req.user, document.sitio_id)) return 'unavailable';
    if (request && !stages.allowedForRequest(request.status, stage)) return 'invalid';
    if (request) {
      if (request.stage === stage && (request.stage_note || '') === note && stage !== 'released') return 'unchanged';
      await updateRequestProgress(req, request, stage, note);
    } else {
      await db.upd('documents', d.id, { stage, stage_at: new Date() });
    }
    await u.audit(req, 'sent status update', 'document', d.id, `${d.template_name}: ${stages.LABEL[stage]}`);
    return 'saved';
  });
  if (result === 'unavailable') return next();
  if (result !== 'saved') {
    u.flash(req, 'info', result === 'invalid' ? 'That update does not apply to the linked request.' : 'This status update was already saved.');
    return res.redirect(back);
  }
  try {
    await u.notifyResident(d.resident_id, stages.message(d.template_name || 'document', d.control_no ? `control no. ${d.control_no}` : '', stage, note, d.amount));
    u.flash(req, 'success', `Status sent to the resident: ${stages.LABEL[stage]}.`);
  } catch {
    u.flash(req, 'warning', 'Status saved, but the resident notification could not be sent.');
  }
  res.redirect(back);
});

// Change the "valid until" date of an issued document.
router.post('/documents/:id/validity', requireDocumentEdit, async (req, res, next) => {
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  const v = req.body.no_expiry ? null : (require('../lib/validity').isDate(req.body.valid_until) ? req.body.valid_until : d.valid_until);
  await db.q('UPDATE documents SET valid_until=$1 WHERE id=$2', [v, d.id]);
  await u.audit(req, 'updated validity', 'document', d.id, `${d.control_no}: ${v || 'no expiry'}`);
  u.flash(req, 'success', `${d.control_no}: ${v ? 'valid until ' + u.fmtDate(v) : 'no expiry date'}.`);
  res.redirect('/documents?tab=' + docTabFor(d));
});

router.get('/documents/:id/print', async (req, res, next) => {
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  if (isIdDocument(d)) {
    if (!d.resident_id) return res.redirect('/documents?tab=ids');
    return res.redirect(`/residents/${d.resident_id}/barangay-id`);
  }
  const template = d.template_id ? await db.one('SELECT * FROM templates WHERE id=$1', [d.template_id]) : null;
  const r = d.resident_id ? await db.one('SELECT id, photo_id FROM residents WHERE id=$1', [d.resident_id]) : null;
  await renderPrint(req, res, {
    template, docLayout: d.layout, title: d.template_name, body: d.body, back: '/documents?tab=' + docTabFor(d), editUrl: `/documents/${d.id}/edit`,
    photoId: r && r.photo_id,
    residentId: r && r.id,
    values: { control_no: d.control_no, or_no: d.or_no, ctc_no: d.ctc_no, amount: d.amount, date: u.fmtDate(d.issued_at) },
    verifyMeta: { kind: 'doc', id: d.id, controlNo: d.control_no, issued: d.issued_at, validUntil: d.valid_until, revoked: d.status === 'revoked' },
  });
});

router.get('/documents/:id/edit', requireDocumentEdit, async (req, res, next) => {
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  const r = d.resident_id ? await db.one('SELECT * FROM residents WHERE id=$1', [d.resident_id]) : null;
  const t = d.template_id ? await db.one('SELECT * FROM templates WHERE id=$1', [d.template_id]) : null;
  const layout = docs.layoutOf(t, d.layout);
  const settings = await u.getSettings();
  const signatories = docs.signatories(layout, settings);
  const leftOfficials = await docs.leftOfficials(layout, settings);
  res.render('documents/edit', { title: 'Edit document', d, r, layout, signatories, leftOfficials });
});

router.post('/documents/:id', requireDocumentEdit, async (req, res, next) => {
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  const b = req.body;
  const control_no = u.clean(b.control_no);
  if (!control_no) {
    u.flash(req, 'danger', 'The control number cannot be empty.');
    return res.redirect(`/documents/${d.id}/edit`);
  }
  await db.upd('documents', d.id, {
    control_no,
    purpose: u.clean(b.purpose),
    or_no: u.clean(b.or_no),
    ctc_no: u.clean(b.ctc_no),
    amount: u.toNum(b.amount),
    body: u.sanitizeHtml(b.body),
    layout: JSON.stringify(docs.documentOptionsFromForm(b)),
  });
  await u.audit(req, 'edited', 'document', d.id, `${d.template_name} ${control_no}`);
  u.flash(req, 'success', 'Document updated.');
  res.redirect(`/documents/${d.id}/print`);
});

router.post('/documents/:id/regenerate', requireDocumentEdit, async (req, res, next) => {
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  const t = await db.one('SELECT * FROM templates WHERE id=$1', [d.template_id]);
  const r = await db.one('SELECT * FROM residents WHERE id=$1', [d.resident_id]);
  if (!t || !r) {
    u.flash(req, 'danger', 'The template or resident for this document no longer exists.');
    return res.redirect(`/documents/${d.id}/edit`);
  }
  const body = await docs.buildBody(t, r, d);
  await db.upd('documents', d.id, { body, template_name: t.name });
  await u.audit(req, 'regenerated', 'document', d.id, d.control_no);
  u.flash(req, 'success', 'The text was rebuilt from the current template and resident record.');
  res.redirect(`/documents/${d.id}/edit`);
});

router.post('/documents/:id/renumber', requireDocumentEdit, async (req, res, next) => {
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  const control_no = await docs.nextControlNo();
  const body = String(d.body || '').split(d.control_no).join(control_no);
  await db.upd('documents', d.id, { control_no, body });
  await u.audit(req, 'renumbered', 'document', d.id, `${d.control_no} → ${control_no}`);
  u.flash(req, 'success', `New control number assigned: ${control_no}.`);
  res.redirect(`/documents/${d.id}/edit`);
});

router.post('/documents/:id/delete', requireDocumentEdit, async (req, res, next) => {
  const d = await loadDoc(req.params.id);
  if (!d) return next();
  const tab = docTabFor(d);
  await db.q('UPDATE requests SET document_id=NULL WHERE document_id=$1', [d.id]);
  await db.q('DELETE FROM documents WHERE id=$1', [d.id]);
  await u.audit(req, 'deleted', 'document', d.id, `${d.template_name} ${d.control_no}`);
  u.flash(req, 'success', `Document ${d.control_no} deleted.`);
  res.redirect('/documents?tab=' + tab);
});

/* ---------- Online requests (Documents, Permits & Barangay IDs unified) ---------- */

router.get('/requests', async (req, res) => {
  const status = ['pending', 'approved', 'released', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  const search = String(req.query.q || '').trim().slice(0, 200);
  const page = listPage(req.query.page);
  const scope = u.getUserSitioIds(req.user);
  const rows = await db.q(
    `SELECT q.*, CASE WHEN q.kind='barangay_id' THEN 'Printed Barangay ID card'
         ELSE coalesce(d.template_name,p.type,t.name,'Unavailable template') END AS template_name,
       coalesce(d.amount,p.fee,t.fee,0) AS fee, t.validity_value, t.validity_unit,
       r.first_name, r.middle_name, r.last_name, r.suffix, count(*) OVER ()::int AS matching_total
     FROM requests q LEFT JOIN templates t ON t.id=q.template_id JOIN residents r ON r.id=q.resident_id
     LEFT JOIN documents d ON d.id=q.document_id LEFT JOIN permits p ON p.id=q.permit_id
     WHERE q.status=$1 AND ($5::int[] IS NULL OR r.sitio_id=ANY($5::int[])) AND (
       $2='' OR q.id::text=$2
       OR concat_ws(' ', r.first_name, nullif(r.middle_name,''), r.last_name, r.suffix) ILIKE '%'||$2||'%'
       OR concat_ws(' ', r.first_name, r.last_name) ILIKE '%'||$2||'%'
       OR coalesce(q.purpose,'') ILIKE '%'||$2||'%'
        OR (CASE WHEN q.kind='barangay_id' THEN 'Printed Barangay ID card' ELSE coalesce(d.template_name,p.type,t.name,'') END) ILIKE '%'||$2||'%'
     )
     ORDER BY q.id DESC LIMIT $3 OFFSET $4`,
     [status, search, LIST_PAGE_SIZE, (page - 1) * LIST_PAGE_SIZE, scope]
  );
  const validity = require('../lib/validity');
  const today = u.today();
  for (const row of rows) {
    if (row.kind === 'permit') {
      row.suggested_valid_until = validity.validUntilFor(row, today, null) || `${docs.year()}-12-31`;
    }
  }
  const stages = require('../lib/stages');
  // Photos residents uploaded in the portal, waiting for approval (only sitios this account handles).
  const canHandle = u.canEditModule(req.user, 'requests');
  const pendingPhotos = u.canEditModule(req.user, 'residents')
    ? await db.q(`SELECT id, first_name, middle_name, last_name, suffix, sitio_id, photo_pending_id, photo_pending_at, signature_pending_id
      FROM residents WHERE (photo_pending_id IS NOT NULL OR signature_pending_id IS NOT NULL)
      AND ($1::int[] IS NULL OR sitio_id=ANY($1::int[])) ORDER BY photo_pending_at NULLS LAST, id LIMIT 50`, [scope])
    : [];
  const allTemplates = await db.q('SELECT id, name, category, fee FROM templates WHERE active ORDER BY name');
  res.render('requests/list', {
    title: 'Online requests', rows, status, search, canHandle, pagination: { page, size: LIST_PAGE_SIZE, total: rows[0]?.matching_total ?? 0 },
    STAGES: stages.STAGES.filter(([key]) => stages.allowedForRequest(status, key) && key !== 'released'), STAGE_LABEL: stages.LABEL, pendingPhotos, allTemplates,
  });
});

async function updateRequestProgress(req, request, stage, note) {
  const stageAt = new Date();
  const released = stage === 'released';
  if (request.document_id) await db.upd('documents', request.document_id, { stage, stage_at: stageAt });
  await db.upd('requests', request.id, {
    stage, stage_at: stageAt, stage_note: note || null,
    ...(released ? { status: 'released', handled_by: req.user.id, handled_at: stageAt } : {}),
  });
}

// Tell the resident how their request is going (received, being prepared, waiting for signature, needs more
// information, ready for pickup, released). Shown in their portal and sent by text / email.
router.post('/requests/:id/stage', requireRequestEdit, async (req, res, next) => {
  const stages = require('../lib/stages');
  const id = u.toInt(req.params.id);
  const stage = req.body.stage;
  const note = (u.clean(req.body.note) || '').slice(0, 300);
  const r = await db.transaction(async () => {
    const row = await db.one(`SELECT q.*, r.sitio_id, coalesce(d.template_name,p.type,t.name,'document') AS doc_name,
        coalesce(d.amount,p.fee,t.fee,0) AS fee
      FROM requests q JOIN residents r ON r.id=q.resident_id LEFT JOIN templates t ON t.id=q.template_id
      LEFT JOIN documents d ON d.id=q.document_id LEFT JOIN permits p ON p.id=q.permit_id
      WHERE q.id=$1 FOR UPDATE OF q`, [id]);
    if (!row || !u.canEditSitio(req.user, row.sitio_id)) return null;
    if (!stages.allowedForRequest(row.status, stage)) return { ...row, invalid: true };
    if (row.stage === stage && (row.stage_note || '') === note && stage !== 'released') return { ...row, unchanged: true };
    await updateRequestProgress(req, row, stage, note);
    await u.audit(req, 'sent status update', 'request', id, `${row.doc_name}: ${stages.LABEL[stage]}`);
    return row;
  });
  if (!r) return next();
  if (r.invalid || r.unchanged) {
    u.flash(req, 'info', r.invalid ? 'That update does not apply to this request.' : 'This status update was already saved.');
    return res.redirect('/requests?status=' + r.status);
  }
  try {
    await u.notifyResident(r.resident_id, stages.message(r.doc_name, `request no. ${r.id}`, stage, note, r.fee));
    u.flash(req, 'success', `Status sent to the resident: ${stages.LABEL[stage]}.`);
  } catch {
    u.flash(req, 'warning', 'Status saved, but the resident notification could not be sent.');
  }
  res.redirect('/requests?status=' + (stage === 'released' ? 'released' : r.status));
});

// Classify an "Other" request and optionally approve it
router.post('/requests/:id/classify', requireRequestEdit, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const templateId = u.toInt(req.body.template_id);
  if (!id || !templateId) return next();

  const effects = [];
  const finish = await db.transaction(async () => {
    const r = await db.one('SELECT * FROM requests WHERE id=$1 FOR UPDATE', [id]);
    if (!r) return null;
    const resident = await db.one('SELECT * FROM residents WHERE id=$1', [r.resident_id]);
    if (!resident || !u.canEditSitio(req.user, resident.sitio_id)) return null;
    if (r.status !== 'pending') {
      effects.push(() => u.flash(req, 'info', 'This request was already handled.'));
      return () => res.redirect('/requests?status=' + encodeURIComponent(r.status));
    }
    const template = await db.one('SELECT * FROM templates WHERE id=$1 AND active', [templateId]);
    if (!template) {
      effects.push(() => u.flash(req, 'danger', 'The selected template does not exist or is not active.'));
      return () => res.redirect('/requests?status=' + encodeURIComponent(r.status));
    }
    // Update the request with the template
    await db.upd('requests', id, { template_id: templateId, kind: String(template.category || '').toLowerCase() === 'permit' ? 'permit' : 'document' });
    await u.audit(req, 'classified request', 'request', id, `Classified as "${template.name}"`);
    // Auto-approve if the admin wants to (they clicked "Classify & Approve")
    // We'll check if they also want to approve - for now just classify
    effects.push(() => u.flash(req, 'success', 'Request classified as "' + template.name + '". You can now approve it.'));
    return () => res.redirect('/requests?status=pending');
  });
  if (finish) finish();
});

router.post('/requests/:id/:action', requireRequestEdit, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const action = req.params.action;
  if (!id || !['approve', 'reject', 'release'].includes(action)) return next();

  const effects = [];
  const finish = await db.transaction(async () => {
    const r = await db.one('SELECT * FROM requests WHERE id=$1 FOR UPDATE', [id]);
    if (!r) return null;
    const resident = await db.one('SELECT * FROM residents WHERE id=$1', [r.resident_id]);
    if (!resident || !u.canEditSitio(req.user, resident.sitio_id)) return null;
    const requiredStatus = action === 'release' ? 'approved' : 'pending';
    if (r.status !== requiredStatus) {
      effects.push(() => u.flash(req, 'info', 'This request was already handled.'));
      return () => res.redirect('/requests?status=' + encodeURIComponent(r.status));
    }
    const isId = r.kind === 'barangay_id';
    const isPermit = r.kind === 'permit';
    const template = isId
      ? { name: 'Printed Barangay ID card', fee: 0 }
      : await db.one('SELECT * FROM templates WHERE id=$1', [r.template_id]);
    if (!template && action === 'approve') {
      effects.push(() => u.flash(req, 'danger', 'The document or permit template for this request no longer exists. Reject the request or ask the resident to request again.'));
      return () => res.redirect('/requests');
    }
    const handled = { handled_by: req.user.id, handled_at: new Date() };
    const name = template?.name || (r.permit_id
      ? (await db.one('SELECT type FROM permits WHERE id=$1', [r.permit_id]))?.type
      : r.document_id && (await db.one('SELECT template_name FROM documents WHERE id=$1', [r.document_id]))?.template_name) || 'document';

    if (isId && action === 'approve' && r.status === 'pending') {
      const settings = await u.getSettings();
      const validity = require('../lib/validity');
      const idv = validity.idValidity(settings);
      const issued = (resident && resident.id_issued_on) || u.today();
      const validUntil = (resident && resident.id_valid_until) || validity.addPeriod(issued, idv.value, idv.unit);
      const idCode = (resident && resident.barangay_id_no) || `BRGY-ID-${String(r.resident_id).padStart(6, '0')}`;

      const idDoc = await db.ins('documents', {
        resident_id: r.resident_id,
        template_id: null,
        template_name: 'Barangay Identification Card',
        doc_kind: 'barangay_id',
        control_no: idCode,
        purpose: r.purpose || 'Barangay ID Issuance (Online Request)',
        or_no: u.clean(req.body.or_no),
        amount: 0,
        body: `<p>Official Barangay Identification Card issued to <b>${u.esc(resident ? u.fullName(resident) : 'Resident')}</b> (${u.esc(idCode)}).</p>`,
        valid_until: validUntil || null,
        issued_by: req.user.id,
        stage: 'processing',
        stage_at: new Date(),
      });

      await db.upd('requests', id, { status: 'approved', document_id: idDoc.id, stage: 'processing', stage_at: new Date(), ...handled });
      await u.audit(req, 'approved', 'request', id, `${template.name} (${idCode})`);
      effects.push(() => u.notifyResident(r.resident_id, 'Your printed Barangay ID card is being prepared. You will be notified when it is ready for pickup.'));
      effects.push(() => u.flash(req, 'success', 'ID request approved and logged under Issued Documents → IDs. Print the card below.'));
      return () => res.redirect('/requests?status=approved');
    }

    if (isPermit && action === 'approve' && r.status === 'pending') {
      const cases = await docs.unsettledCases(resident.id);
      if (cases.length && !req.body.override) {
        effects.push(() => u.flash(req, 'danger', `${u.fullName(resident)} has an unsettled case (${cases.map((c) => c.case_no).join(', ')}). Tick the override box to approve anyway.`));
        return () => res.redirect('/requests');
      }
      const valid = /^\d{4}-\d{2}-\d{2}$/.test(req.body.valid_until || '')
        ? req.body.valid_until
        : (require('../lib/validity').validUntilFor(template, u.today(), null) || `${docs.year()}-12-31`);
      const permit = await db.ins('permits', {
        template_id: template.id,
        type: template.name,
        applicant_name: u.fullName(resident),
        resident_id: resident.id,
        business_name: r.business_name || null,
        address: r.address || null,
        details: r.details || r.purpose || null,
        status: 'approved',
        fee: template.fee,
        or_no: u.clean(req.body.or_no),
        valid_until: valid,
        created_by: req.user.id,
      });
      const permitNo = `PMT-${docs.year()}-${docs.pad(permit.id)}`;
      await db.upd('permits', permit.id, { permit_no: permitNo });
      await db.ins('permit_logs', { permit_id: permit.id, action: 'approved', note: 'Approved from online request #' + id, username: req.user.username });
      await db.upd('requests', id, { status: 'approved', permit_id: permit.id, stage: 'ready', stage_at: new Date(), ...handled });
      await u.audit(req, 'approved', 'request', id, `${template.name} (${permitNo})`);
      effects.push(() => u.notifyResident(r.resident_id, `Your ${template.name} is ready for pickup at the barangay hall.${Number(template.fee) > 0 ? ` Fee: PHP ${Number(template.fee).toFixed(2)}.` : ''}`));
      effects.push(() => u.flash(req, 'success', 'Permit request approved and logged under Issued Documents → Permits.'));
      return () => res.redirect('/requests?status=approved');
    }

    if (action === 'approve' && r.status === 'pending') {
      const cases = await docs.unsettledCases(resident.id);
      if (cases.length && !req.body.override) {
        effects.push(() => u.flash(req, 'danger', `${u.fullName(resident)} has an unsettled case (${cases.map((c) => c.case_no).join(', ')}). Tick the override box to approve anyway.`));
        return () => res.redirect('/requests');
      }
      const doc = await docs.issueDocument(req, { resident, template, purpose: r.purpose, or_no: u.clean(req.body.or_no), ctc_no: u.clean(req.body.ctc_no), stage: 'ready' });
      await db.upd('requests', id, { status: 'approved', document_id: doc.id, stage: 'ready', stage_at: new Date(), ...handled });
      effects.push(() => u.notifyResident(r.resident_id, `Your ${template.name} is ready for pickup at the barangay hall.${Number(template.fee) > 0 ? ` Fee: PHP ${Number(template.fee).toFixed(2)}.` : ''}`));
      effects.push(() => u.flash(req, 'success', 'Request approved and document prepared.'));
      return () => res.redirect('/requests?status=approved');
    }
    if (action === 'reject' && r.status === 'pending') {
      const memo = u.clean(req.body.memo) || 'No reason given';
      await db.upd('requests', id, { status: 'rejected', memo, stage: null, stage_note: null, stage_at: null, ...handled });
      await u.audit(req, 'rejected', 'request', id, memo);
      effects.push(() => u.notifyResident(r.resident_id, `Your request for ${name} was not approved: ${memo}`));
      effects.push(() => u.flash(req, 'success', 'Request rejected.'));
    }
    if (action === 'release' && r.status === 'approved') {
      await updateRequestProgress(req, r, 'released');
      await u.audit(req, 'released', 'request', id, name);
      effects.push(() => u.notifyResident(r.resident_id, `Your ${name} has been released. Thank you.`));
      effects.push(() => u.flash(req, 'success', 'Marked as released.'));
      return () => res.redirect('/requests?status=released');
    }
    return () => res.redirect('/requests');
  });
  if (!finish) return next();
  let notificationFailed = false;
  for (const effect of effects) {
    try { await effect(); } catch (error) {
      notificationFailed = true;
      console.error('Request notification failed:', error.message);
    }
  }
  if (notificationFailed) u.flash(req, 'warning', 'Request saved, but the resident notification could not be sent.');
  return finish();
});

/* ---------- Permits (Managed inside Issued Documents → Permits) ---------- */

router.get('/permits', (req, res) => {
  const qs = new URLSearchParams();
  qs.set('tab', 'permits');
  if (req.query.status) qs.set('pstatus', req.query.status);
  if (req.query.q) qs.set('q', req.query.q);
  res.redirect('/documents?' + qs.toString());
});

router.get('/permits/new', requirePermitEdit, async (req, res) => {
  res.render('permits/form', {
    title: 'New permit application',
    residents: await residentOptions(),
    templates: await db.q("SELECT id, name, fee FROM templates WHERE active AND lower(category)='permit' ORDER BY name"),
    selectedTemplate: u.toInt(req.query.template),
  });
});

router.post('/permits', requirePermitEdit, async (req, res) => {
  const b = req.body;
  const template = await db.one("SELECT * FROM templates WHERE id=$1 AND active AND lower(category)='permit'", [u.toInt(b.template_id)]);
  const resident = u.toInt(b.resident_id) ? await db.one('SELECT * FROM residents WHERE id=$1', [u.toInt(b.resident_id)]) : null;
  const applicant = u.clean(b.applicant_name) || (resident ? u.fullName(resident) : null);
  if (!template || !applicant) {
    u.flash(req, 'danger', 'Permit type and applicant are required.');
    return res.redirect('/permits/new');
  }
  const p = await db.ins('permits', {
    template_id: template.id, type: template.name, applicant_name: applicant,
    resident_id: resident ? resident.id : null,
    business_name: u.clean(b.business_name), address: u.clean(b.address), details: u.clean(b.details),
    fee: template.fee, created_by: req.user.id,
  });
  await db.ins('permit_logs', { permit_id: p.id, action: 'applied', note: 'Application encoded by staff', username: req.user.username });
  await u.audit(req, 'added', 'permit', p.id, `${template.name} for ${applicant}`);
  u.flash(req, 'success', 'Permit application recorded.');
  res.redirect('/permits/' + p.id);
});

router.get('/permits/:id', async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const p = await db.one('SELECT * FROM permits WHERE id=$1', [id]);
  if (!p) return next();
  applyPermitExpiry(p);
  const logs = await db.q('SELECT * FROM permit_logs WHERE permit_id=$1 ORDER BY id', [id]);
  // Suggested "valid until": the permit template's validity period from today, else the end of the year.
  const ptpl = p.template_id ? await db.one('SELECT validity_value, validity_unit FROM templates WHERE id=$1', [p.template_id]) : null;
  const defaultValid = require('../lib/validity').validUntilFor(ptpl, u.today(), null) || `${docs.year()}-12-31`;
  res.render('permits/view', { title: `${p.type} — ${p.applicant_name}`, p, logs, defaultValid });
});

router.post("/permits/:id/renew", requirePermitEdit, async (req, res, next) => {
  const o = await db.one("SELECT * FROM permits WHERE id=$1", [u.toInt(req.params.id)]); if (!o) return next();
  const p = await db.ins("permits", { template_id: o.template_id, type: o.type, applicant_name: o.applicant_name, resident_id: o.resident_id, business_name: o.business_name, address: o.address, details: o.details, status: "pending", fee: o.fee || 0, valid_until: (new Date().getFullYear() + 1) + "-12-31", created_by: req.user.id });
  u.flash(req, "success", "Permit renewal #" + p.id + " created."); res.redirect("/permits/" + p.id);
});
router.post('/permits/:id/action', requirePermitEdit, async (req, res, next) => {
  const id = u.toInt(req.params.id);
  const p = await db.one('SELECT * FROM permits WHERE id=$1', [id]);
  if (!p) return next();
  applyPermitExpiry(p);
  const action = req.body.action;
  const note = u.clean(req.body.note);
  const changes = {};
  let label = 'note';
  if (action === 'approve' && ['pending', 'expired'].includes(p.status)) {
    // A typed date wins; otherwise the permit template's validity period counted from today.
    const ptpl = p.template_id ? await db.one('SELECT validity_value, validity_unit FROM templates WHERE id=$1', [p.template_id]) : null;
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(req.body.valid_until || '') ? req.body.valid_until : require('../lib/validity').validUntilFor(ptpl, u.today(), null);
    if (!valid || valid < u.today()) {
      u.flash(req, 'danger', 'Please give a validity date that is today or later.');
      return res.redirect('/permits/' + id);
    }
    Object.assign(changes, { status: 'approved', valid_until: valid, or_no: u.clean(req.body.or_no), permit_no: p.permit_no || `PMT-${docs.year()}-${docs.pad(id)}` });
    label = p.status === 'expired' ? 'renewed' : 'approved';
    await u.notifyResident(p.resident_id, `Your ${p.type} application was approved. Valid until ${u.fmtDate(valid)}.`);
  } else if (action === 'reject' && p.status === 'pending') {
    changes.status = 'rejected';
    label = 'rejected';
    await u.notifyResident(p.resident_id, `Your ${p.type} application was not approved${note ? ': ' + note : '.'}`);
  } else if (action === 'revoke' && p.status === 'approved') {
    changes.status = 'revoked';
    label = 'revoked';
    await u.notifyResident(p.resident_id, `Your ${p.type} has been revoked${note ? ': ' + note : '.'}`);
  } else if (action !== 'note' || !note) {
    u.flash(req, 'danger', 'That action is not available for this permit.');
    return res.redirect('/permits/' + id);
  }
  if (Object.keys(changes).length) await db.upd('permits', id, changes);
  await db.ins('permit_logs', { permit_id: id, action: label, note, username: req.user.username });
  await u.audit(req, label, 'permit', id, `${p.type} for ${p.applicant_name}`);
  u.flash(req, 'success', 'Permit updated.');
  res.redirect('/permits/' + id);
});

router.get('/permits/:id/edit',requirePermitEdit,async(req,res,next)=>{const p=await db.one('SELECT * FROM permits WHERE id=$1',[u.toInt(req.params.id)]);if(!p)return next();res.render('permits/form',{title:'Edit permit — '+p.type,p,residents:await residentOptions(),templates:await db.q("SELECT id, name, fee FROM templates WHERE active AND lower(category)='permit' ORDER BY name")});});
router.post('/permits/:id',requirePermitEdit,async(req,res,next)=>{const id=u.toInt(req.params.id),p=await db.one('SELECT * FROM permits WHERE id=$1',[id]);if(!p)return next();const b=req.body,tpl=await db.one("SELECT * FROM templates WHERE id=$1 AND active AND lower(category)='permit'",[u.toInt(b.template_id)]),resd=u.toInt(b.resident_id)?await db.one('SELECT * FROM residents WHERE id=$1',[u.toInt(b.resident_id)]):null,app=u.clean(b.applicant_name)||(resd?u.fullName(resd):p.applicant_name);if(!tpl||!app){u.flash(req,'danger','Permit type and applicant are required.');return res.redirect('/permits/'+id+'/edit');}const vu=/^\d{4}-\d{2}-\d{2}$/.test(b.valid_until||'')?b.valid_until:null;await db.upd('permits',id,{template_id:tpl.id,type:tpl.name,applicant_name:app,resident_id:resd?resd.id:null,business_name:u.clean(b.business_name),address:u.clean(b.address),details:u.clean(b.details),fee:b.fee!==undefined&&b.fee!==''?Number(b.fee):tpl.fee,or_no:u.clean(b.or_no),valid_until:vu});await db.ins('permit_logs',{permit_id:id,action:'edited',note:'Permit details updated by staff',username:req.user.username});await u.audit(req,'edited','permit',id,`${tpl.name} for ${app}`);u.flash(req,'success','Permit updated.');res.redirect('/permits/'+id);});
router.post('/permits/:id/delete',requirePermitEdit,async(req,res,next)=>{const id=u.toInt(req.params.id),p=await db.one('SELECT * FROM permits WHERE id=$1',[id]);if(!p)return next();await db.q('DELETE FROM permit_logs WHERE permit_id=$1',[id]);await db.q('DELETE FROM permits WHERE id=$1',[id]);await u.audit(req,'deleted','permit',id,`${p.type} for ${p.applicant_name}`);u.flash(req,'success','Permit deleted.');res.redirect('/documents?tab=permits');});
router.get('/permits/:id/print', async (req, res, next) => {
  const p = await db.one('SELECT * FROM permits WHERE id=$1', [u.toInt(req.params.id)]);
  if (!p) return next();
  applyPermitExpiry(p);
  const template = p.template_id ? await db.one('SELECT * FROM templates WHERE id=$1', [p.template_id]) : null;
  if (p.status !== 'approved' || !template) {
    u.flash(req, 'danger', 'Only approved permits can be printed.');
    return res.redirect('/permits/' + p.id);
  }
  const r = p.resident_id ? await db.one('SELECT id, photo_id FROM residents WHERE id=$1', [p.resident_id]) : null;
  await renderPrint(req, res, {
    template, title: template ? template.name : p.type, body: await docs.permitBody({ ...p, type: template ? template.name : p.type }, template), back: '/permits/' + p.id,
    photoId: r && r.photo_id,
    residentId: r && r.id,
    values: { control_no: p.permit_no, or_no: p.or_no, amount: p.fee, date: u.fmtDate(p.applied_at), extra: [['Valid until', u.fmtDate(p.valid_until)]] },
    verifyMeta: { kind: 'permit', id: p.id, controlNo: p.permit_no },
  });
});

module.exports = router;
