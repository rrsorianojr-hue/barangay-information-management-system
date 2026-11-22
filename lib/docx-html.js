// Convert a Word (.docx) form into HTML that keeps its layout: paragraphs with alignment,
// spacing and indents; bold/italic/underline and font sizes; tables with borders and merged
// cells; tabs; line breaks; pictures (logos); and the page size and margins.
// Runs of underscores ("______") become fill-in blanks: <span class="blank" data-blank="n">.
const XLSX = require('xlsx');

const CFB = XLSX.CFB;
const TW = 1440; // twips per inch

function readZip(buffer) {
  const zip = CFB.read(buffer, { type: 'buffer' });
  const get = (name) => {
    const idx = zip.FullPaths.findIndex((p) => p.replace(/^Root Entry\//, '') === name);
    return idx < 0 ? null : Buffer.from(zip.FileIndex[idx].content);
  };
  return { get };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unxml = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const attr = (xml, tag, name) => {
  const m = new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]*)"`).exec(xml);
  return m ? m[1] : null;
};
const has = (xml, tag) => new RegExp(`<${tag}(?:\\s|/|>)`).test(xml) && !new RegExp(`<${tag}\\b[^>]*w:val="(?:0|false|none)"`).test(xml);

// Top-level children of an XML fragment with the given tags (handles nesting).
function children(xml, tags) {
  const out = [];
  const re = new RegExp(`<(${tags.join('|')})(?=[\\s>/])`, 'g');
  let m;
  while ((m = re.exec(xml))) {
    const tag = m[1];
    const start = m.index;
    const selfClose = xml.indexOf('>', start);
    if (xml[selfClose - 1] === '/') { out.push({ tag, xml: xml.slice(start, selfClose + 1) }); re.lastIndex = selfClose + 1; continue; }
    const tokens = new RegExp(`<${tag}(?=[\\s>/])|</${tag}>`, 'g');
    tokens.lastIndex = start;
    let depth = 0;
    let t;
    while ((t = tokens.exec(xml))) {
      if (t[0][1] === '/') depth -= 1;
      else {
        const close = xml.indexOf('>', t.index);
        if (xml[close - 1] !== '/') depth += 1;
      }
      if (depth === 0) break;
    }
    const end = t ? tokens.lastIndex : xml.length;
    out.push({ tag, xml: xml.slice(start, end) });
    re.lastIndex = end;
  }
  return out;
}

function borderCss(xml, side) {
  const m = new RegExp(`<w:${side}\\b[^>]*w:val="([^"]+)"[^>]*?(?:w:sz="(\\d+)")?`).exec(xml);
  if (!m || /nil|none/.test(m[1])) return null;
  const sz = Math.max(1, Math.round((Number(m[2]) || 4) / 8));
  return `${sz}px ${m[1] === 'double' ? 'double' : m[1] === 'dotted' ? 'dotted' : m[1] === 'dashed' ? 'dashed' : 'solid'} #000`;
}

function convert(buffer) {
  const z = readZip(buffer);
  const docXml = z.get('word/document.xml');
  if (!docXml) throw new Error('This file is not a Word .docx document.');
  const xml = docXml.toString('utf8');
  const rels = {};
  const relXml = (z.get('word/_rels/document.xml.rels') || Buffer.from('')).toString('utf8');
  for (const m of relXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) rels[m[1]] = m[2];
  const stylesXml = (z.get('word/styles.xml') || Buffer.from('')).toString('utf8');
  const defaults = /<w:docDefaults>[\s\S]*?<\/w:docDefaults>/.exec(stylesXml);
  const defSize = defaults ? Number(attr(defaults[0], 'w:sz', 'w:val')) / 2 || 11 : 11;
  const defFont = defaults ? attr(defaults[0], 'w:rFonts', 'w:ascii') : null;

  let blankNo = 0;
  const image = (embedId) => {
    const target = rels[embedId];
    if (!target) return '';
    const data = z.get('word/' + target.replace(/^\/?word\//, ''));
    if (!data) return '';
    const ext = target.split('.').pop().toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' }[ext];
    return mime ? `data:${mime};base64,${data.toString('base64')}` : '';
  };

  function run(rXml) {
    const rPr = (/<w:rPr>[\s\S]*?<\/w:rPr>/.exec(rXml) || [''])[0];
    const css = [];
    if (has(rPr, 'w:b')) css.push('font-weight:bold');
    if (has(rPr, 'w:i')) css.push('font-style:italic');
    const u = attr(rPr, 'w:u', 'w:val');
    const underline = u && u !== 'none';
    if (underline) css.push('text-decoration:underline');
    if (has(rPr, 'w:caps')) css.push('text-transform:uppercase');
    const sz = Number(attr(rPr, 'w:sz', 'w:val'));
    if (sz) css.push(`font-size:${sz / 2}pt`);
    const font = attr(rPr, 'w:rFonts', 'w:ascii');
    if (font) css.push(`font-family:'${font.replace(/'/g, '')}'`);
    const color = attr(rPr, 'w:color', 'w:val');
    if (color && /^[0-9A-Fa-f]{6}$/.test(color) && color !== '000000') css.push(`color:#${color}`);
    let out = '';
    for (const piece of rXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>|<w:br\s[^>]*\/>|<a:blip\b[^>]*r:embed="([^"]+)"[^>]*\/?>|<v:imagedata\b[^>]*r:id="([^"]+)"/g)) {
      if (piece[0].startsWith('<w:t')) {
        const text = unxml(piece[1]);
        // A run of underscores (or an underlined run of spaces) is a fill-in blank.
        out += esc(text).replace(/_{4,}/g, (m) => `<span class="blank" data-blank="${++blankNo}" style="min-width:${Math.min(5, m.length * 0.08).toFixed(2)}in"></span>`)
          .replace(/ {2,}/g, (m) => '&nbsp;'.repeat(m.length));
        if (underline && /^\s+$/.test(text)) out = out.replace(/(&nbsp;)+$/, (m) => `<span class="blank" data-blank="${++blankNo}" style="min-width:${Math.min(5, m.length / 6 * 0.08).toFixed(2)}in"></span>`);
      } else if (piece[0] === '<w:tab/>') {
        out += '<span style="display:inline-block;width:.5in"></span>';
      } else if (piece[0].startsWith('<w:br')) {
        out += /type="page"/.test(piece[0]) ? '<div style="break-after:page"></div>' : '<br>';
      } else {
        const src = image(piece[2] || piece[3]);
        const ext = /<wp:extent\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(rXml);
        const w = ext ? (Number(ext[1]) / 914400).toFixed(2) + 'in' : 'auto';
        const h = ext ? (Number(ext[2]) / 914400).toFixed(2) + 'in' : 'auto';
        if (src) out += `<img src="${src}" style="width:${w};height:${h}" alt="">`;
      }
    }
    return css.length && out ? `<span style="${css.join(';')}">${out}</span>` : out;
  }

  function para(pXml) {
    const pPr = (/<w:pPr>[\s\S]*?<\/w:pPr>/.exec(pXml) || [''])[0];
    const css = [];
    const jc = attr(pPr, 'w:jc', 'w:val');
    if (jc) css.push(`text-align:${{ center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' }[jc] || 'left'}`);
    const before = Number(attr(pPr, 'w:spacing', 'w:before'));
    const after = Number(attr(pPr, 'w:spacing', 'w:after'));
    if (before) css.push(`margin-top:${(before / 20).toFixed(1)}pt`);
    if (after) css.push(`margin-bottom:${(after / 20).toFixed(1)}pt`);
    const line = Number(attr(pPr, 'w:spacing', 'w:line'));
    const rule = attr(pPr, 'w:spacing', 'w:lineRule');
    if (line && (!rule || rule === 'auto')) css.push(`line-height:${(line / 240).toFixed(2)}`);
    const left = Number(attr(pPr, 'w:ind', 'w:left') || attr(pPr, 'w:ind', 'w:start'));
    const first = Number(attr(pPr, 'w:ind', 'w:firstLine'));
    const hanging = Number(attr(pPr, 'w:ind', 'w:hanging'));
    if (left) css.push(`margin-left:${(left / TW).toFixed(2)}in`);
    if (first) css.push(`text-indent:${(first / TW).toFixed(2)}in`);
    if (hanging) css.push(`text-indent:-${(hanging / TW).toFixed(2)}in`);
    const pBdr = /<w:pBdr>[\s\S]*?<\/w:pBdr>/.exec(pPr);
    if (pBdr) {
      const bottom = borderCss(pBdr[0], 'bottom');
      const top = borderCss(pBdr[0], 'top');
      if (bottom) css.push(`border-bottom:${bottom}`);
      if (top) css.push(`border-top:${top}`);
    }
    const body = children(pXml, ['w:r', 'w:hyperlink', 'w:smartTag', 'w:ins']).map((c) => (c.tag === 'w:r' ? run(c.xml) : children(c.xml, ['w:r']).map((r) => run(r.xml)).join(''))).join('');
    return `<p${css.length ? ` style="${css.join(';')}"` : ''}>${body || '&nbsp;'}</p>`;
  }

  function table(tXml) {
    const tblPr = (/<w:tblPr>[\s\S]*?<\/w:tblPr>/.exec(tXml) || [''])[0];
    const tblBorders = (/<w:tblBorders>[\s\S]*?<\/w:tblBorders>/.exec(tblPr) || [''])[0];
    const inner = borderCss(tblBorders, 'insideH') || borderCss(tblBorders, 'top');
    const jc = attr(tblPr, 'w:jc', 'w:val');
    const rows = children(tXml, ['w:tr']);
    const html = rows.map((tr) => {
      const cells = children(tr.xml, ['w:tc']);
      return '<tr>' + cells.map((tc) => {
        const tcPr = (/<w:tcPr>[\s\S]*?<\/w:tcPr>/.exec(tc.xml) || [''])[0];
        const vMerge = /<w:vMerge(?![^>]*w:val="restart")/.test(tcPr) && !/<w:vMerge\b[^>]*w:val="restart"/.test(tcPr);
        if (vMerge) return '';
        const span = Number(attr(tcPr, 'w:gridSpan', 'w:val')) || 1;
        const w = Number(attr(tcPr, 'w:tcW', 'w:w'));
        const wType = attr(tcPr, 'w:tcW', 'w:type');
        const css = [];
        if (w && wType === 'dxa') css.push(`width:${(w / TW).toFixed(2)}in`);
        const tcB = (/<w:tcBorders>[\s\S]*?<\/w:tcBorders>/.exec(tcPr) || [''])[0];
        for (const side of ['top', 'bottom', 'left', 'right']) {
          const b = borderCss(tcB, side) || (tblBorders ? borderCss(tblBorders, side === 'top' || side === 'bottom' ? 'insideH' : 'insideV') || borderCss(tblBorders, side) : null);
          if (b) css.push(`border-${side}:${b}`);
        }
        const fill = attr(tcPr, 'w:shd', 'w:fill');
        if (fill && /^[0-9A-Fa-f]{6}$/.test(fill) && fill.toUpperCase() !== 'FFFFFF') css.push(`background:#${fill}`);
        const valign = attr(tcPr, 'w:vAlign', 'w:val');
        if (valign) css.push(`vertical-align:${valign === 'center' ? 'middle' : valign}`);
        const restart = /<w:vMerge\b[^>]*w:val="restart"/.test(tcPr);
        const content = children(tc.xml, ['w:p', 'w:tbl']).map((c) => (c.tag === 'w:p' ? para(c.xml) : table(c.xml))).join('');
        return `<td${span > 1 ? ` colspan="${span}"` : ''}${restart ? ' data-vmerge="1"' : ''}${css.length ? ` style="${css.join(';')}"` : ''}>${content}</td>`;
      }).join('') + '</tr>';
    }).join('');
    void inner;
    return `<table style="${jc === 'center' ? 'margin:0 auto;' : ''}">${html}</table>`;
  }

  const body = (/<w:body>([\s\S]*)<\/w:body>/.exec(xml) || ['', ''])[1];
  const html = children(body, ['w:p', 'w:tbl']).map((c) => (c.tag === 'w:p' ? para(c.xml) : table(c.xml))).join('\n');

  const sect = (/<w:sectPr\b[\s\S]*?<\/w:sectPr>/.exec(body) || [''])[0];
  const pw = Number(attr(sect, 'w:pgSz', 'w:w')) || 12240;
  const ph = Number(attr(sect, 'w:pgSz', 'w:h')) || 15840;
  const m = (k, d) => ((Number(attr(sect, 'w:pgMar', k)) || d) / TW).toFixed(2) + 'in';
  return {
    html,
    blanks: blankNo,
    page: {
      page_w: (pw / TW).toFixed(2) + 'in',
      page_h: (ph / TW).toFixed(2) + 'in',
      page_margins: `${m('w:top', 1440)} ${m('w:right', 1440)} ${m('w:bottom', 1440)} ${m('w:left', 1440)}`,
      docx_size: defSize,
      docx_font: defFont ? `'${defFont.replace(/'/g, '')}', serif` : "'Times New Roman', serif",
    },
  };
}

// Plain text of each paragraph with its blanks marked as [[n]], for the AI to label.
function blankContext(html) {
  return html.split(/<\/p>/).map((p) => p.replace(/<span class="blank" data-blank="(\d+)"[^>]*><\/span>/g, '[[$1]]').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

module.exports = { convert, blankContext };
