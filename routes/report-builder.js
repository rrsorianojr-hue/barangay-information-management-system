// Centralized Universal Report Print Builder (Health Cases, Inventory, Blotter/KP Cases)
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');
const letterhead = require('../lib/letterhead');

const PAPERS = {
  letter: { label: 'Letter (8.5 × 11 in)', w: '8.5in', h: '11in' },
  a4:     { label: 'A4 (8.27 × 11.69 in)', w: '8.27in', h: '11.69in' },
  legal:  { label: 'Legal / Folio (8.5 × 13 in)', w: '8.5in', h: '13in' },
  long:   { label: 'Long Bond (8.5 × 14 in)', w: '8.5in', h: '14in' },
};

const FONTS = {
  sans:    { label: 'Arial / Helvetica (Sans-serif)', css: 'Arial, Helvetica, sans-serif' },
  serif:   { label: 'Times New Roman / Georgia (Serif)', css: '"Times New Roman", Times, Georgia, serif' },
  calibri: { label: 'Calibri / Segoe UI (Modern)', css: 'Calibri, "Segoe UI", Arial, sans-serif' },
};

const MODULES = {
  health: {
    key: 'health',
    name: 'Health & Disease Cases',
    backUrl: '/health',
    defaultTitle: 'CONFIDENTIAL HEALTH & DISEASE CASE REGISTRY',
    defaultCols: ['no', 'patient_name', 'sitio_name', 'disease_type', 'date_reported', 'status', 'action_taken', 'referred_to'],
    columns: [
      ['no', '#'],
      ['patient_name', 'Patient Name'],
      ['sitio_name', 'Sitio / Purok'],
      ['disease_type', 'Disease / Condition'],
      ['date_reported', 'Date Reported'],
      ['status', 'Case Status'],
      ['symptoms_notes', 'Symptoms / Clinical Notes'],
      ['action_taken', 'Barangay / BHW Action'],
      ['referred_to', 'Referred To (RHU/Hospital)'],
    ],
    guard: (req, res) => {
      if (u.canAccessSensitiveModule(req.user, 'health')) return true;
      res.status(403).render('error', { title: 'Restricted Health Records', message: 'You do not have permission to print confidential health records.' });
      return false;
    },
    async loadFilters() {
      return {
        sitios: await db.q('SELECT id, name FROM sitios ORDER BY name'),
        statuses: ['monitoring', 'under treatment', 'recovered', 'referred', 'deceased'],
        diseases: (await db.q('SELECT DISTINCT disease_type FROM health_cases ORDER BY disease_type')).map((r) => r.disease_type),
      };
    },
    async queryRows(b) {
      const sitioId = u.toInt(b.sitio) || 0;
      const status = String(b.status || '').trim();
      const disease = String(b.disease || '').trim();
      const from = /^\d{4}-\d{2}-\d{2}$/.test(b.date_from || '') ? b.date_from : '';
      const to = /^\d{4}-\d{2}-\d{2}$/.test(b.date_to || '') ? b.date_to : '';
      const rows = await db.q(
        `SELECT hc.*, r.first_name, r.middle_name, r.last_name, r.suffix,
                coalesce(s.name, s2.name) AS sitio_name
         FROM health_cases hc
         LEFT JOIN residents r ON r.id = hc.resident_id
         LEFT JOIN sitios s ON s.id = hc.sitio_id
         LEFT JOIN sitios s2 ON s2.id = r.sitio_id
         WHERE ($1 = 0 OR coalesce(hc.sitio_id, r.sitio_id) = $1)
           AND ($2 = '' OR hc.status = $2)
           AND ($3 = '' OR hc.disease_type = $3)
           AND ($4 = '' OR hc.date_reported >= $4)
           AND ($5 = '' OR hc.date_reported <= $5)
         ORDER BY hc.date_reported DESC, hc.id DESC LIMIT 2000`,
        [sitioId, status, disease, from, to]
      );
      return rows.map((r) => ({
        ...r,
        patient_name: r.first_name ? u.fullName(r) : r.patient_name,
        date_reported: u.fmtDate(r.date_reported),
      }));
    },
  },

  inventory: {
    key: 'inventory',
    name: 'Supplies, Gadgets & Equipment Inventory',
    backUrl: '/inventory',
    defaultTitle: 'BARANGAY PROPERTY, SUPPLIES & EQUIPMENT INVENTORY',
    defaultCols: ['no', 'item_code', 'item_name', 'category', 'quantity_unit', 'condition', 'serial_no', 'assigned_to'],
    columns: [
      ['no', '#'],
      ['item_code', 'Property / Item Code'],
      ['item_name', 'Item / Equipment Name'],
      ['category', 'Category'],
      ['quantity_unit', 'Quantity & Unit'],
      ['quantity', 'Qty (Number Only)'],
      ['unit', 'Unit'],
      ['reorder_level', 'Reorder Alert Level'],
      ['condition', 'Condition'],
      ['serial_no', 'Serial / Model No.'],
      ['assigned_to', 'Assigned To / Location'],
      ['remarks', 'Remarks'],
    ],
    guard: () => true,
    async loadFilters() {
      return {
        categories: (await db.q('SELECT DISTINCT category FROM inventory_items ORDER BY category')).map((r) => r.category),
        conditions: ['Serviceable', 'Fair / Needs Maintenance', 'For Repair', 'Unserviceable / Condemned'],
      };
    },
    async queryRows(b) {
      const category = String(b.category || '').trim();
      const condition = String(b.condition || '').trim();
      const lowOnly = b.low_only === '1';
      const rows = await db.q(
        `SELECT * FROM inventory_items
         WHERE ($1 = '' OR category = $1)
           AND ($2 = '' OR condition = $2)
           AND ($3 = false OR quantity <= reorder_level)
         ORDER BY category, item_name LIMIT 2000`,
        [category, condition, lowOnly]
      );
      return rows.map((r) => ({
        ...r,
        quantity_unit: `${r.quantity} ${r.unit}`,
        assigned_to: r.assigned_to || r.location || 'Barangay Hall',
      }));
    },
  },

  incidents: {
    key: 'incidents',
    name: 'Blotter & Katarungang Pambarangay Cases',
    backUrl: '/incidents',
    defaultTitle: 'BARANGAY BLOTTER & KATARUNGANG PAMBARANGAY LOGBOOK',
    defaultCols: ['no', 'case_no', 'incident_date', 'type', 'complainant', 'respondent', 'location', 'status', 'resolution'],
    columns: [
      ['no', '#'],
      ['case_no', 'Case No.'],
      ['incident_date', 'Date Filed'],
      ['incident_time', 'Time'],
      ['type', 'Nature / Type'],
      ['complainant', 'Complainant'],
      ['respondent', 'Respondent'],
      ['location', 'Location / Sitio'],
      ['status', 'Status'],
      ['details', 'Incident Details'],
      ['resolution', 'Resolution / Settlement'],
    ],
    guard: () => true,
    async loadFilters() {
      return {
        statuses: ['reported', 'open', 'mediation', 'settled', 'resolved', 'referred', 'dismissed'],
      };
    },
    async queryRows(b) {
      const status = String(b.status || '').trim();
      const from = /^\d{4}-\d{2}-\d{2}$/.test(b.date_from || '') ? b.date_from : '';
      const to = /^\d{4}-\d{2}-\d{2}$/.test(b.date_to || '') ? b.date_to : '';
      const rows = await db.q(
        `SELECT * FROM incidents
         WHERE ($1 = '' OR status = $1)
           AND ($2 = '' OR incident_date >= $2)
           AND ($3 = '' OR incident_date <= $3)
         ORDER BY incident_date DESC, id DESC LIMIT 2000`,
        [status, from, to]
      );
      return rows.map((r) => ({
        ...r,
        incident_date: u.fmtDate(r.incident_date),
      }));
    },
  },
};

router.get('/print-report/:module', async (req, res, next) => {
  const mod = MODULES[req.params.module];
  if (!mod) return next();
  if (!mod.guard(req, res)) return;

  const filters = await mod.loadFilters();
  const settings = await u.getSettings();
  res.render('printing/universal-builder', {
    title: `Print ${mod.name}`,
    mod,
    filters,
    papers: PAPERS,
    fonts: FONTS,
    settings,
    today: u.today(),
  });
});

router.post('/print-report/:module', async (req, res, next) => {
  const mod = MODULES[req.params.module];
  if (!mod) return next();
  if (!mod.guard(req, res)) return;

  const b = req.body || {};
  const rawCols = Array.isArray(b.cols) ? b.cols : b.cols ? [b.cols] : [];
  const cols = rawCols.map((k) => String(k || '').trim()).filter(Boolean);
  const selectedCols = cols.length ? cols : mod.defaultCols;

  const baseLabels = Object.fromEntries(mod.columns);
  const labels = {};
  for (const k of selectedCols) {
    if (k.startsWith('cc_')) {
      labels[k] = u.clean(b['cc_label_' + k]) || 'Notes';
    } else {
      labels[k] = baseLabels[k] || k;
    }
  }

  const rows = await mod.queryRows(b);

  // Signatories
  const sigLabels = Array.isArray(b.sig_label) ? b.sig_label : b.sig_label ? [b.sig_label] : [];
  const sigNames = Array.isArray(b.sig_name) ? b.sig_name : b.sig_name ? [b.sig_name] : [];
  const sigTitles = Array.isArray(b.sig_title) ? b.sig_title : b.sig_title ? [b.sig_title] : [];
  const signatories = sigNames
    .map((name, i) => ({
      label: u.clean(sigLabels[i]) || '',
      name: u.clean(name) || '',
      title: u.clean(sigTitles[i]) || '',
    }))
    .filter((s) => s.name || s.label);

  // Letterhead mode (auto | delete)
  const globalLh = await letterhead.getConfig();
  const lh = b.lh_mode === 'delete' ? { ...globalLh, enabled: false } : globalLh;

  const paperKey = PAPERS[b.paper] ? b.paper : 'letter';
  const paper = PAPERS[paperKey];
  const orientation = ['portrait', 'landscape'].includes(b.orientation)
    ? b.orientation
    : selectedCols.length >= 6 ? 'landscape' : 'portrait';
  const pageWidth = orientation === 'landscape' ? paper.h : paper.w;
  const pageHeight = orientation === 'landscape' ? paper.w : paper.h;

  const font = FONTS[b.font_style] || FONTS.sans;
  const fontSize = Math.min(16, Math.max(8, u.toInt(b.font_size) || 10));
  const margin = Math.min(2, Math.max(0.2, Number(b.margin) || 0.5));

  await u.audit(req, 'printed', `${mod.key} report`, null, `${rows.length} record(s) printed`);

  res.render('printing/universal-report', {
    title: u.clean(b.title) || mod.defaultTitle,
    subtitle: u.clean(b.subtitle) || '',
    printDate: u.clean(b.print_date) || u.fmtDate(u.today()),
    mod,
    rows,
    cols: selectedCols,
    labels,
    signatories,
    disclosure: u.clean(b.disclosure) || '',
    lh,
    pageWidth,
    pageHeight,
    fontCss: font.css,
    fontSize,
    margin,
  });
});

module.exports = router;