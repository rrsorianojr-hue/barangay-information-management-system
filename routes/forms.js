// Forms & Templates library: one organized place for certificate/permit templates, uploaded forms
// and the official KP forms, with categories, sub-categories and search.
//   - Word (.docx) uploads become editable templates that keep the original layout.
//   - PDF / scanned uploads keep the original page as the background with fill-in boxes on top.
const express = require('express');
const router = express.Router();
const db = require('../db');
const u = require('../lib/util');
const files = require('../lib/files');
const docs = require('../lib/docs');
const rf = require('../lib/resident-fields');
const ai = require('../lib/ai');
const docxHtml = require('../lib/docx-html');
const { placeholders } = require('../lib/defaults');
const kp = require('./kp');

const helpers = () => require('./printing').formHelpers;

let docKindReady = false;
async function ensureDocKind() {
  if (docKindReady) return;
  try {
    await db.q("ALTER TABLE documents ADD COLUMN IF NOT EXISTS doc_kind TEXT DEFAULT 'certificate'");
    docKindReady = true;
  } catch (e) { /* ignore if already exists */ }
}

const DEFAULT_CATEGORIES = [
  { name: 'Certificates & Clearances', subs: ['Residency', 'Indigency', 'Clearance', 'Others'] },
  { name: 'Permits', subs: ['Business', 'Construction', 'Events', 'Others'] },
  { name: 'KP / Lupon Forms', subs: ['Lupon (Forms 1-6)', 'Case Forms (7-25)'] },
  { name: 'Resident & Household Forms', subs: ['Profiling', 'Requests', 'Others'] },
  { name: 'Reports & Lists', subs: ['Monthly', 'Annual', 'Others'] },
  { name: 'Others', subs: [] },
];

function categories(settings) {
  try {
    const c = JSON.parse(settings.form_categories || 'null');
    if (Array.isArray(c) && c.length) return c.map((x) => ({ name: String(x.name || '').trim(), subs: (x.subs || []).map((s) => String(s).trim()).filter(Boolean) })).filter((x) => x.name);
  } catch (e) { /* use defaults */ }
  return DEFAULT_CATEGORIES;
}

const KP_CATEGORY = /^(?:lupon|kp|katarungang pambarangay)$/i;
const KP_TEMPLATE = /^(?:lupon|kp|katarungang pambarangay|kp \/ lupon forms|summons \/ kp notice)$/i;

// Normalize legacy type values while honoring categories already stored on records.
function libraryCategory(value, cats, legacy = true) {
  const label = String(value || '').trim();
  const configured = cats.find((c) => c.name.toLowerCase() === label.toLowerCase());
  if (configured) return configured.name;
  if (legacy) {
    const group = /^permit$/i.test(label) ? 'Permits'
      : /^certificate$/i.test(label) ? 'Certificates & Clearances'
      : KP_CATEGORY.test(label) ? 'KP / Lupon Forms' : '';
    if (group) return cats.find((c) => c.name.toLowerCase() === group.toLowerCase())?.name || group;
  }
  return label || 'Others';
}

// Labels for barangay-level details (the resident matcher only knows resident fields).
function officeKey(label) {
  const l = String(label || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!l) return '';
  if (/^(municipality|city|town|bayan|lungsod)( of)?$/.test(l) || /city municipality/.test(l)) return 'municipality';
  if (/^province( of)?$|^lalawigan/.test(l)) return 'province';
  if (/^(barangay|brgy)( of)?$/.test(l)) return 'barangay';
  if (/punong barangay|barangay captain|lupon chairman/.test(l)) return 'captain';
  if (/secretary|kalihim/.test(l)) return 'secretary';
  if (/treasurer|ingat yaman/.test(l)) return 'treasurer';
  if (/^(date|petsa)( issued| filed)?$/.test(l)) return 'date_today';
  return '';
}

// Data that a fill-in box can show.
function fieldKeys() {
  return [
    ...helpers().COLUMNS.filter(([k]) => k !== 'row_no' && k !== 'signature_line'),
    ['date_today', "Today's date"], ['day_ordinal', 'Day (e.g. 5th)'], ['month_name', 'Month'], ['year', 'Year'],
    ['barangay', 'Barangay name'], ['municipality', 'Municipality'], ['province', 'Province'],
    ['captain', 'Punong Barangay'], ['secretary', 'Barangay Secretary'], ['treasurer', 'Barangay Treasurer'],
  ];
}

/* ---------- Library page ---------- */

router.get('/forms-library', async (req, res) => {
  const settings = await u.getSettings();
  const cats = categories(settings);
  const items = [];
  for (const t of await db.q('SELECT id, name, category, subcategory, fee, active, layout, form_scope, publish_public FROM templates ORDER BY name')) {
    const original = docs.layoutOf(t).original_layout === true;
    const isPermit = String(t.category).toLowerCase() === 'permit';
    const storedCategory = String(t.category || '').trim();
    const isKp = KP_TEMPLATE.test(storedCategory);
    const type = original ? 'uploaded' : isKp ? 'kp' : isPermit ? 'permit' : 'certificate';
    const open = `/templates/${t.id}/preview`;
    const kind = original ? 'Word form' : isKp ? 'KP template' : isPermit ? 'Permit template'
      : /^clearance$/i.test(storedCategory) ? 'Clearance template'
      : /^(?:certificate|certification|residency|indigency)?$/i.test(storedCategory) ? 'Certificate template' : 'Document template';
    items.push({
      kind, type, source: 'template',
      ref: 'template:' + t.id, name: t.name, category: libraryCategory(storedCategory || (original ? '' : 'certificate'), cats), subcategory: t.subcategory || '',
      open, edit: `/templates/${t.id}/edit`,
      use: KP_CATEGORY.test(t.category || '') ? open : `${isPermit ? '/permits/new' : '/documents/new'}?template=${t.id}`,
      active: t.active !== false, scope: t.form_scope || 'issuance', publish_public: !!t.publish_public, fee: Number(t.fee || 0),
    });
  }
  for (const f of await db.q('SELECT id, name, category, subcategory, active, form_scope, publish_public FROM form_layouts ORDER BY name')) {
    const open = `/forms-library/layout/${f.id}/print`;
    items.push({
      kind: 'Uploaded PDF/scan form', type: 'uploaded', source: 'layout',
      ref: 'layout:' + f.id, name: f.name, category: libraryCategory(f.category, cats, false), subcategory: f.subcategory || '',
      open, edit: `/forms-library/layout/${f.id}/edit`, use: open,
      active: f.active !== false, scope: f.form_scope || 'internal', publish_public: !!f.publish_public,
    });
  }
  const kpCat = cats.find((c) => /\bkp\b|lupon/i.test(c.name)) || DEFAULT_CATEGORIES[2];
  const kpItem = { type: 'kp', source: 'kp', active: true, scope: 'internal', category: kpCat.name };
  for (const [key, m] of Object.entries(kp.KP_ADMIN_FORMS)) {
    const open = `/barangay-forms/kp/${key}`;
    items.push({ ...kpItem, kind: 'Official KP form', name: `${m.code}: ${m.title}`, subcategory: kpCat.subs[0] || '', open, use: open });
  }
  for (const m of Object.values(kp.KP_CASE_FORMS)) {
    items.push({ ...kpItem, kind: 'Official KP form (from a case)', name: `${m.code}: ${m.title}`, subcategory: kpCat.subs[1] || '', use: '/incidents' });
  }
  const filterCategories = [...new Set([...cats.map((c) => c.name), ...items.map((item) => item.category)])];
  res.render('forms/library', {
    title: 'Forms & Templates', items, filterCategories, isAdmin: req.user.role === 'admin',
    canIssue: u.canEditModule(req.user, 'documents'), binCount: await require('../lib/recycle').count(),
  });
});

// Tick several templates / uploaded forms and move them to the Recycle bin at once.
router.post('/forms-library/bulk-delete', u.requireAdmin, async (req, res) => {
  const recycle = require('../lib/recycle');
  const refs = [].concat(req.body.refs || []).join(',').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 500);
  let moved = 0;
  const problems = [];
  for (const ref of refs) {
    const [kind, idText] = ref.split(':');
    const out = await recycle.trash(kind, u.toInt(idText), req.user.id);
    if (out.ok) moved++;
    else problems.push(out.error);
  }
  await u.audit(req, 'deleted', 'forms and templates', null, `${moved} item(s) to Recycle bin`);
  u.flash(req, problems.length ? 'warning' : 'success', `${moved} item(s) moved to the Recycle bin. You can restore them within 30 days.${problems.length ? ' Not moved: ' + problems.slice(0, 3).join(' ') : ''}`);
  res.redirect('/forms-library');
});

router.get('/forms-library/bin', u.requireAdmin, async (req, res) => {
  const recycle = require('../lib/recycle');
  res.render('forms/bin', { title: 'Recycle bin', rows: await recycle.list(), keepDays: recycle.KEEP_DAYS });
});

router.post('/forms-library/bin/restore', u.requireAdmin, async (req, res) => {
  const recycle = require('../lib/recycle');
  const ids = [].concat(req.body.ids || []).join(',').split(',').map((x) => u.toInt(x)).filter(Boolean);
  let n = 0;
  for (const id of ids) if ((await recycle.restore(id)).ok) n++;
  await u.audit(req, 'restored', 'forms and templates', null, `${n} item(s) from Recycle bin`);
  u.flash(req, 'success', `${n} item(s) restored to Forms & Templates.`);
  res.redirect('/forms-library/bin');
});

router.post('/forms-library/bin/delete', u.requireAdmin, async (req, res) => {
  const recycle = require('../lib/recycle');
  const ids = req.body.all ? (await recycle.list()).map((r) => r.id) : [].concat(req.body.ids || []).join(',').split(',').map((x) => u.toInt(x)).filter(Boolean);
  for (const id of ids) await recycle.purge(id);
  await u.audit(req, 'deleted for good', 'forms and templates', null, `${ids.length} item(s) from Recycle bin`);
  u.flash(req, 'success', `${ids.length} item(s) deleted for good.`);
  res.redirect('/forms-library/bin');
});

router.post('/forms-library/categories', u.requireAdmin, async (req, res) => {
  // One category per line; sub-categories after a colon, separated by commas.
  const cats = String(req.body.categories || '').split('\n').map((line) => {
    const [name, subs] = line.split(':');
    return { name: String(name || '').trim().slice(0, 60), subs: String(subs || '').split(',').map((s) => s.trim().slice(0, 60)).filter(Boolean) };
  }).filter((c) => c.name);
  if (!cats.length) {
    u.flash(req, 'danger', 'Keep at least one category.');
    return res.redirect('/forms-library');
  }
  await db.q("INSERT INTO settings (key, value) VALUES ('form_categories', $1) ON CONFLICT (key) DO UPDATE SET value=$1", [JSON.stringify(cats)]);
  if (u.clearSettingsCache) u.clearSettingsCache();
  await u.audit(req, 'updated', 'form categories', null, cats.map((c) => c.name).join(', '));
  u.flash(req, 'success', 'Categories saved.');
  res.redirect('/forms-library');
});

router.post('/forms-library/move', async (req, res) => {
  const [type, idRaw] = String(req.body.ref || '').split(':');
  const id = u.toInt(idRaw);
  const category = u.clean(req.body.category) || 'Others';
  const subcategory = u.clean(req.body.subcategory) || null;
  if (type === 'template') {
    const t = await db.one('SELECT category FROM templates WHERE id=$1', [id]);
    // Permits keep their "permit" type so they still work on the Permits page.
    if (t) await db.q('UPDATE templates SET category=$1, subcategory=$2 WHERE id=$3', [String(t.category).toLowerCase() === 'permit' ? 'permit' : category, subcategory, id]);
  } else if (type === 'layout') {
    await db.q('UPDATE form_layouts SET category=$1, subcategory=$2, updated_at=now() WHERE id=$3', [category, subcategory, id]);
  }
  res.json({ ok: true });
});

/* ---------- Upload ---------- */

router.get('/forms-library/upload', async (req, res) => {
  const settings = await u.getSettings();
  res.render('forms/upload', { title: 'Upload a form', cats: categories(settings) });
});

// Word: an editable template that keeps the layout; blanks become {{fields}} where they fit.
router.post('/forms-library/upload-docx', files.upload, async (req, res) => {
  const up = (req.files || []).find((f) => f.fieldname === 'form_file');
  if (!up || !/\.docx$/i.test(up.originalname)) {
    u.flash(req, 'danger', 'Please choose a Word (.docx) file.');
    return res.redirect('/forms-library/upload');
  }
  let conv;
  try {
    conv = docxHtml.convert(up.buffer);
  } catch (e) {
    u.flash(req, 'danger', 'The Word file could not be read: ' + e.message);
    return res.redirect('/forms-library/upload');
  }
  const keys = [...placeholders.certificate, ...placeholders.common];
  let labels = {};
  let aiUsed = false;
  if (conv.blanks) {
    try {
      labels = await ai.labelBlanks(docxHtml.blankContext(conv.html), keys);
      aiUsed = true;
    } catch (e) {
      labels = {};
    }
    // Without AI (or for blanks it skipped), use the words just before each blank.
    const { detectFormField } = helpers();
    const extra = await rf.all();
    for (const para of docxHtml.blankContext(conv.html)) {
      const re = /\[\[(\d+)\]\]/g;
      let m;
      let last = 0;
      while ((m = re.exec(para))) {
        const n = m[1];
        const before = para.slice(last, m.index).replace(/\[\[\d+\]\]/g, ' ').trim();
        const after = para.slice(re.lastIndex, re.lastIndex + 12).trim();
        last = re.lastIndex;
        if (labels[n]) continue;
        if (/^day\b/i.test(after)) labels[n] = 'day_ordinal';               // "this ____ day of"
        else if (/day of$/i.test(before)) labels[n] = 'month_name';          // "day of ________"
        else if (/(^|[\s,])20$/.test(before)) labels[n] = 'year_short';      // ", 20__"
        else {
          const label = (before.split(/\s{2,}|[.;]\s/).pop() || '').replace(/[:.\s]+$/, '').split(/\s+/).slice(-3).join(' ');
          const office = officeKey(label);
          const k = (office === 'date_today' ? 'date_issued' : office) || detectFormField(label, extra) || detectFormField(label.split(/\s+/).pop() || '', extra);
          if (k && keys.includes(k)) labels[n] = k;
        }
      }
    }
  }
  const html = conv.html.replace(/<span class="blank" data-blank="(\d+)"([^>]*)><\/span>/g, (all, n, rest) => {
    const key = labels[n];
    return key && keys.includes(key) ? `<span class="blank"${rest}>{{${key}}}</span>` : `<span class="blank"${rest}>&nbsp;</span>`;
  });
  const name = u.clean(req.body.name) || up.originalname.replace(/\.docx$/i, '');
  const layout = { ...conv.page, original_layout: true, show_control: false, show_or: false, show_ctc: false, show_amount: false, show_date: false, show_applicant_signature: false, signatories: '' };
  let finalName = name.slice(0, 120);
  if (await db.one('SELECT id FROM templates WHERE name=$1', [finalName])) finalName = `${finalName} (${new Date().toISOString().slice(0, 10)})`;
  const t = await db.ins('templates', {
    name: finalName,
    category: u.clean(req.body.category) || 'Others',
    subcategory: u.clean(req.body.subcategory) || null,
    fee: 0,
    body: html,
    active: true,
    layout: JSON.stringify(layout),
  });
  await u.audit(req, 'uploaded', 'form template', t.id, `${finalName} (Word)`);
  const filled = Object.values(labels).filter(Boolean).length;
  u.flash(req, 'success', `Form copied from Word. ${conv.blanks} blank(s) found, ${filled} linked to resident data${aiUsed ? '' : ' (AI was not available, so blanks were matched by their labels)'}. Check the preview, then adjust if needed.`);
  res.redirect(`/templates/${t.id}/edit`);
});

// PDF / scan: the browser turns each page into a picture (and reads PDF text to find blanks).
router.post('/forms-library/upload-pages', files.upload, async (req, res) => {
  const pagesUp = (req.files || []).filter((f) => f.fieldname === 'pages').slice(0, 10);
  if (!pagesUp.length) return res.status(400).json({ ok: false, error: 'No pages were received.' });
  const pages = [];
  for (const p of pagesUp) {
    const id = await files.save(p, { kind: 'image', isPublic: false });
    pages.push({ file: id });
  }
  const dims = JSON.parse(req.body.dims || '[]');
  pages.forEach((p, i) => { p.w = Number((dims[i] || {}).w) || 8.5; p.h = Number((dims[i] || {}).h) || 11; });

  // Blanks found in the PDF text (label + position), linked to resident data by their labels.
  const { detectFormField } = helpers();
  const extra = await rf.all();
  const keyNames = fieldKeys().map(([k]) => k);
  let fields = [];
  for (const b of JSON.parse(req.body.blanks || '[]').slice(0, 200)) {
    const key = officeKey(b.label) || detectFormField(String(b.label || ''), extra) || (/date/i.test(b.label || '') ? 'date_today' : '');
    fields.push({ page: Number(b.page) || 0, x: +b.x, y: +b.y, w: +b.w, h: +b.h, key: keyNames.includes(key) ? key : '', label: String(b.label || '').slice(0, 60), size: 11, align: 'left', text: '' });
  }
  // Scanned pages have no text: ask the AI to find the blanks on the picture.
  let aiNote = '';
  if (!fields.length) {
    for (let i = 0; i < pagesUp.length; i++) {
      try {
        const found = await ai.detectBlanksOnImage(pagesUp[i].buffer, pagesUp[i].mimetype, fieldKeys());
        fields.push(...found.map((f) => ({ ...f, page: i, size: 11, align: 'left', text: '' })));
      } catch (e) {
        aiNote = ' The AI could not read the page, so please add the boxes yourself.';
      }
    }
  }
  fields = fields.filter((f) => [f.x, f.y, f.w, f.h].every((n) => Number.isFinite(n)));
  const name = u.clean(req.body.name) || 'Uploaded form';
  const row = await db.ins('form_layouts', {
    name: name.slice(0, 120),
    category: u.clean(req.body.category) || 'Others',
    subcategory: u.clean(req.body.subcategory) || null,
    pages: JSON.stringify(pages),
    fields: JSON.stringify(fields),
    created_by: req.user.id,
  });
  await u.audit(req, 'uploaded', 'form layout', row.id, `${name} (${pages.length} page(s))`);
  u.flash(req, 'success', `Form uploaded. ${fields.length} fill-in box(es) placed.${aiNote} Check each box, then save.`);
  res.json({ ok: true, redirect: `/forms-library/layout/${row.id}/edit` });
});

/* ---------- Fill-in box editor ---------- */

async function layoutOr404(req, res, next) {
  const row = await db.one('SELECT * FROM form_layouts WHERE id=$1', [u.toInt(req.params.id)]);
  if (!row) return next();
  row.pagesList = JSON.parse(row.pages || '[]');
  row.fieldList = JSON.parse(row.fields || '[]');
  req.layout = row;
  return next();
}

router.get('/forms-library/layout/:id/edit', layoutOr404, async (req, res, next) => {
  if (!req.layout) return next();
  const settings = await u.getSettings();
  res.render('forms/layout-edit', { title: 'Fill-in boxes: ' + req.layout.name, f: req.layout, keys: fieldKeys(), cats: categories(settings) });
});

router.post('/forms-library/layout/:id', express.json({ limit: '1mb' }), layoutOr404, async (req, res, next) => {
  if (!req.layout) return next();
  const keyNames = fieldKeys().map(([k]) => k);
  const clamp = (n) => Math.max(0, Math.min(100, Number(n) || 0));
  const fields = (Array.isArray(req.body.fields) ? req.body.fields : []).slice(0, 300).map((f) => ({
    page: Math.max(0, Math.min(req.layout.pagesList.length - 1, u.toInt(f.page) || 0)),
    x: clamp(f.x), y: clamp(f.y), w: clamp(f.w), h: clamp(f.h),
    key: keyNames.includes(f.key) ? f.key : '',
    label: String(f.label || '').slice(0, 60),
    text: String(f.text || '').slice(0, 300),
    size: Math.max(6, Math.min(28, Number(f.size) || 11)),
    align: ['left', 'center', 'right'].includes(f.align) ? f.align : 'left',
  }));
  await db.q('UPDATE form_layouts SET fields=$1, name=$2, category=$3, subcategory=$4, form_scope=$5, public_summary=$6, publish_public=$7, updated_at=now() WHERE id=$8', [
    JSON.stringify(fields), (u.clean(req.body.name) || req.layout.name).slice(0, 120), u.clean(req.body.category) || req.layout.category, u.clean(req.body.subcategory) || null, ["internal","public_downloadable","resident_application"].includes(req.body.form_scope) ? req.body.form_scope : "internal", u.clean(req.body.public_summary) || null, !!req.body.publish_public, req.layout.id,
  ]);
  await u.audit(req, 'updated', 'form layout', req.layout.id, `${fields.length} box(es)`);
  res.json({ ok: true });
});

router.post('/forms-library/layout/:id/delete', u.requireAdmin, layoutOr404, async (req, res, next) => {
  if (!req.layout) return next();
  // Goes to the Recycle bin (kept 30 days with its page images, can be restored).
  await require('../lib/recycle').trash('layout', req.layout.id, req.user.id);
  await u.audit(req, 'deleted', 'form layout', req.layout.id, req.layout.name + ' (to Recycle bin)');
  u.flash(req, 'success', `"${req.layout.name}" was moved to the Recycle bin. You can restore it within 30 days.`);
  res.redirect('/forms-library');
});

/* ---------- Fill in and print ---------- */

router.get('/forms-library/layout/:id/print/page/:page', layoutOr404, (req, res, next) => {
  if (!req.layout) return next();
  return files.sendFormPage(req, res, next, req.layout.pagesList);
});

router.get('/forms-library/layout/:id/print', layoutOr404, async (req, res, next) => {
  if (!req.layout) return next();
  const settings = await u.getSettings();
  const rid = u.toInt(req.query.resident);
  let resident = null;
  const values = {};
  const today = u.today();
  const dp = docs.dateParts ? docs.dateParts(today) : {};
  const common = {
    date_today: u.fmtDate(today), day_ordinal: dp.day_ordinal, month_name: dp.month_name, year: dp.year,
    barangay: settings.barangay, municipality: settings.municipality, province: settings.province,
    captain: settings.captain, secretary: settings.secretary, treasurer: settings.treasurer,
  };
  if (rid) {
    const h = helpers();
    const extra = await rf.all();
    const c = h.choicesFrom({ id: rid, scope: 'person' }, extra, {}, settings, u.getUserSitioIds(req.user));
    const rows = await h.findResidents(c, extra);
    resident = rows[0] || null;
    if (resident && !u.canEditSitio(req.user, resident.sitio_id) && req.user.role !== 'admin' && u.getUserSitioIds(req.user) !== null) resident = null;
    if (resident) {
      for (const [key] of fieldKeys()) {
        if (key in common) continue;
        try { const v = h.cellValue(key, resident, extra, c, { rowNum: 1, isFirstInUnit: true, unitCode: resident.household_no || '' }); values[key] = v instanceof Date ? u.fmtDate(v) : String(v == null ? '' : v); } catch (e) { values[key] = ''; }
      }
    }
  }
  Object.assign(values, common);
  const residents = await db.q(`SELECT id, first_name, middle_name, last_name, suffix FROM residents WHERE status IN ('active','pending')
    ${u.getUserSitioIds(req.user) ? 'AND sitio_id = ANY($1::int[])' : ''} ORDER BY last_name, first_name LIMIT 5000`, u.getUserSitioIds(req.user) ? [u.getUserSitioIds(req.user)] : []);

  if (req.query.log === '1') {
    await ensureDocKind();
    const controlNo = await docs.nextControlNo();
    const targetName = resident ? u.fullName(resident) : 'Walk-in / General';
    await db.ins('documents', {
      resident_id: resident ? resident.id : null,
      template_id: null,
      template_name: req.layout.name,
      doc_kind: 'other',
      control_no: controlNo,
      purpose: `Auto-filled Form (${req.layout.category || 'Forms & Templates'})`,
      amount: 0,
      body: `<p>Auto-filled form <b>${u.esc(req.layout.name)}</b> printed for <b>${u.esc(targetName)}</b>.</p>`,
      issued_by: req.user.id,
      stage: 'released',
      stage_at: new Date(),
    });
    await u.audit(req, 'printed', 'form layout', req.layout.id, `${req.layout.name} for ${targetName} (${controlNo})`);
  }

  res.render('forms/layout-print', { title: req.layout.name, f: req.layout, values, resident, residents });
});

module.exports = router;
module.exports.categories = categories;
