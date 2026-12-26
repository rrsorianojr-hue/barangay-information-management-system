// Global Auto Document Header storage & per-printout override resolver.
const db = require('../db');

let cache = null;
let tableReady = false;

const FONT_OPTIONS = {
  serif:   { label: 'Times New Roman / Georgia (Serif)', css: '"Times New Roman", Times, Georgia, serif' },
  sans:    { label: 'Arial / Helvetica (Sans)', css: 'Arial, Helvetica, sans-serif' },
  calibri: { label: 'Calibri / Segoe UI (Modern)', css: 'Calibri, "Segoe UI", Tahoma, sans-serif' },
  mono:    { label: 'Courier New (Monospace)', css: '"Courier New", Courier, monospace' },
};

const SIZE_OPTIONS = ['8', '9', '10', '11', '12', '13', '14', '16', '18', '20', '22', '24'];
const LOGO_SIZE_OPTIONS = ['40', '48', '56', '64', '76', '90', '105', '120'];

function pixels(value, fallback, min=0, max=96) {
  return /^\d{1,3}$/.test(String(value)) ? Math.max(min,Math.min(max,Number(value))) : fallback;
}
const arr = (v) => [].concat(v == null ? [] : v).map(String);

async function ensureTable() {
  if (tableReady) return;
  await db.q(`
    CREATE TABLE IF NOT EXISTS print_letterhead_config (
      id INT PRIMARY KEY DEFAULT 1,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  tableReady = true;
}

async function getGlobal() {
  if (cache) return cache;
  try {
    await ensureTable();
    const row = await db.one('SELECT data FROM print_letterhead_config WHERE id = 1');
    cache = (row && row.data && typeof row.data === 'object') ? row.data : {};
  } catch (err) {
    console.error('Letterhead config read fallback:', err.message);
    cache = {};
  }
  return cache;
}

async function saveGlobal(data) {
  await ensureTable();
  const clean = data && typeof data === 'object' ? data : {};
  await db.q(
    `INSERT INTO print_letterhead_config (id, data, updated_at)
     VALUES (1, $1::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
    [JSON.stringify(clean)]
  );
  cache = clean;
  return cache;
}

function defaultLines(s = {}) {
  const line2 = [
    s.province ? 'Province of ' + s.province : '',
    s.municipality ? 'Municipality of ' + s.municipality : '',
  ].filter(Boolean).join(' · ');
  const line3 = s.barangay ? 'BARANGAY ' + String(s.barangay).toUpperCase() : '';

  return [
    { text: 'Republic of the Philippines', font: 'serif', size: '11', bold: false, italic: false, upper: false },
    { text: line2, font: 'serif', size: '11', bold: false, italic: false, upper: false },
    { text: line3, font: 'serif', size: '13', bold: true, italic: false, upper: true },
  ];
}

function sanitizeImage(val) {
  const v = String(val || '').trim();
  if (!v) return '';
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 700000) return v;
  if (/^(\/|https?:\/\/)/.test(v) && v.length < 300) return v;
  return '';
}

function parseLogoSlot(typesRaw, sizesRaw, urlsRaw) {
  const types = arr(typesRaw);
  const sizes = arr(sizesRaw);
  const urls = arr(urlsRaw);
  const out = [];
  for (let i = 0; i < types.length; i++) {
    const type = ['barangay', 'municipal', 'custom'].includes(types[i]) ? types[i] : '';
    if (!type) continue;
    const size = String(pixels(sizes[i],64,20,160));
    const url = type === 'custom' ? sanitizeImage(urls[i]) : '';
    out.push({ type, size, url });
  }
  return out;
}

function parseFromBody(body = {}, defaults = {}) {
  const texts = arr(body.lh_line_text);
  const fonts = arr(body.lh_line_font);
  const sizes = arr(body.lh_line_size);
  const bolds = arr(body.lh_line_bold);
  const italics = arr(body.lh_line_italic);
  const uppers = arr(body.lh_line_upper);

  const lines = [];
  for (let i = 0; i < texts.length; i++) {
    const text = String(texts[i] || '').trim().slice(0, 200);
    if (!text) continue;
    lines.push({
      text,
      font: FONT_OPTIONS[fonts[i]] ? fonts[i] : 'serif',
      size: SIZE_OPTIONS.includes(String(sizes[i])) ? String(sizes[i]) : '11',
      bold: bolds[i] === '1',
      italic: italics[i] === '1',
      upper: uppers[i] === '1',
    });
  }

  const logoLayout = ['sides', 'center'].includes(body.lh_logo_layout) ? body.lh_logo_layout : 'sides';
  const leftLogos = parseLogoSlot(body.lh_left_type, body.lh_left_size, body.lh_left_url);
  const rightLogos = parseLogoSlot(body.lh_right_type, body.lh_right_size, body.lh_right_url);
  const centerLogos = parseLogoSlot(body.lh_center_type, body.lh_center_size, body.lh_center_url);

  return {
    logo_layout: logoLayout,
    logo_distance: pixels(body.lh_logo_distance ?? defaults.logo_distance, 10),
    logo_gap: pixels(body.lh_logo_gap ?? defaults.logo_gap, 6, 0, 48),
    logo_slots_configured: body.lh_logo_slots_configured === '1',
    align: ['center', 'left', 'right'].includes(body.lh_align) ? body.lh_align : 'center',
    border: ['thick', 'thin', 'double', 'none'].includes(body.lh_border) ? body.lh_border : 'thick',
    margin_bottom: ['6', '14', '22', '32'].includes(String(body.lh_margin_bottom)) ? String(body.lh_margin_bottom) : '14',
    left_logos: leftLogos,
    right_logos: rightLogos,
    center_logos: centerLogos,
    lines,
  };
}

function logoSrc(type, customUrl, s = {}) {
  if (type === 'barangay') return s.logo_barangay || (s.logo_id ? '/files/' + s.logo_id : s.logo) || '';
  if (type === 'municipal') return s.logo_municipal || '';
  if (type === 'custom') return customUrl || '';
  return '';
}

function normalizeLogoArray(rawArr, legacyType, legacyUrl, legacySize, defaultList) {
  if (Array.isArray(rawArr)) {
    return rawArr
      .filter((item) => item && ['barangay', 'municipal', 'custom'].includes(item.type))
      .map((item) => ({
        type: item.type,
        size: String(pixels(item.size,64,20,160)),
        url: item.type === 'custom' ? (item.url || '') : '',
      }));
  }
  if (legacyType && ['barangay', 'municipal', 'custom'].includes(legacyType)) {
    return [{
      type: legacyType,
      size: String(pixels(legacySize,64,20,160)),
      url: legacyType === 'custom' ? (legacyUrl || '') : '',
    }];
  }
  return defaultList;
}

function resolveConfig(raw = {}, s = {}, mode = 'auto') {
  if (mode === 'delete') return { mode: 'delete' };

  const hasSaved = raw && Array.isArray(raw.lines);
  // Keep slots before the first upload. Older settings saved empty arrays
  // automatically, so only infer defaults for untouched legacy layouts.
  const left_logos = normalizeLogoArray(raw.left_logos, raw.left_logo_type, raw.left_logo_url, raw.left_logo_size, []);
  const right_logos = normalizeLogoArray(raw.right_logos, raw.right_logo_type, raw.right_logo_url, raw.right_logo_size, []);
  const center_logos = normalizeLogoArray(raw.center_logos, null, null, null, []);
  if (mode === 'auto' && !raw.logo_slots_configured) {
    const defaults = size => ['barangay','municipal'].map(type => ({type, size, url:''}));
    if (!left_logos.length && !right_logos.length) left_logos.push(defaults('64')[0]);
    if (!right_logos.length && left_logos.length === 1 && left_logos[0].type === 'barangay')
      right_logos.push(defaults('64')[1]);
    if (!center_logos.length) center_logos.push(...defaults('76'));
    else if (center_logos.length === 1 && center_logos[0].type === 'barangay')
      center_logos.push(defaults('76')[1]);
  }

  const attachSrc = (list) => list
    .map((item) => ({ ...item, src: logoSrc(item.type, item.url, s) }))
    .filter((item) => Boolean(item.src));

  return {
    mode,
    logo_distance: pixels(raw.logo_distance,10),
    logo_gap: pixels(raw.logo_gap,6,0,48),
    logo_layout: ['sides', 'center'].includes(raw.logo_layout) ? raw.logo_layout : 'sides',
    align: hasSaved && raw.align ? raw.align : 'center',
    border: hasSaved && raw.border ? raw.border : 'thick',
    margin_bottom: hasSaved && raw.margin_bottom ? String(raw.margin_bottom) : '14',
    left_logos,
    right_logos,
    center_logos,
    leftLogos: attachSrc(left_logos),
    rightLogos: attachSrc(right_logos),
    centerLogos: attachSrc(center_logos),
    lines: hasSaved ? raw.lines : defaultLines(s),
  };
}

function middleware(req, res, next) {
  getGlobal()
    .then((raw) => {
      res.locals.globalLh = resolveConfig(raw, res.locals.settings || {}, 'auto');
      next();
    })
    .catch(() => {
      res.locals.globalLh = resolveConfig({}, res.locals.settings || {}, 'auto');
      next();
    });
}

module.exports = {
  FONT_OPTIONS,
  SIZE_OPTIONS,
  LOGO_SIZE_OPTIONS,
  getGlobal,
  saveGlobal,
  parseFromBody,
  resolveConfig,
  middleware,
};