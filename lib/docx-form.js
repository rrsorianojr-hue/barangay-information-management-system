// Fill Word (.docx) forms with resident data.
// The form needs a table whose header row has column titles such as "Name", "Age", "Sitio".
// The row under the header is used as the pattern: it is copied once per resident and filled in.
// Text such as {{full_name}} inside that pattern row is also replaced.
const XLSX = require('xlsx');
const zlib = require('zlib');

const CFB = XLSX.CFB;
const DOC = 'word/document.xml';

function readZip(buffer) {
  const zip = CFB.read(buffer, { type: 'buffer' });
  const idx = zip.FullPaths.findIndex((p) => p.replace(/^Root Entry\//, '') === DOC);
  if (idx < 0) throw new Error('This file is not a Word .docx document.');
  return { zip, entry: zip.FileIndex[idx] };
}

const xmlText = (xml) => String(xml)
  .replace(/<w:tab\/>/g, ' ')
  .replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ')
  .trim();
const escXml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Top-level pieces of a table/row: returns [{ start, end, xml }].
function blocks(xml, tag) {
  const out = [];
  const open = new RegExp(`<${tag}[ >]`, 'g');
  let m;
  while ((m = open.exec(xml))) {
    let depth = 0;
    let i = m.index;
    const re = new RegExp(`<${tag}[ >]|</${tag}>`, 'g');
    re.lastIndex = i;
    let t;
    while ((t = re.exec(xml))) {
      if (t[0].startsWith('</')) depth -= 1; else depth += 1;
      if (depth === 0) {
        out.push({ start: i, end: re.lastIndex, xml: xml.slice(i, re.lastIndex) });
        open.lastIndex = re.lastIndex;
        break;
      }
    }
    if (depth !== 0) break;
  }
  return out;
}

// Find the table and header row that best match resident fields.
function inspect(buffer, detect) {
  const { entry } = readZip(buffer);
  const xml = Buffer.from(entry.content).toString('utf8');
  let best = null;
  blocks(xml, 'w:tbl').forEach((tbl, tIdx) => {
    blocks(tbl.xml, 'w:tr').slice(0, 6).forEach((tr, rIdx) => {
      const cells = blocks(tr.xml, 'w:tc').map((tc) => xmlText(tc.xml));
      const score = cells.reduce((n, c) => n + (detect(c) ? 3 : 0), 0);
      if (score > 0 && (!best || score > best.score)) best = { score, tIdx, rIdx, cells };
    });
  });
  if (!best) throw new Error('No table with column titles (like Name, Age, Sitio) was found in this Word file.');
  return {
    kind: 'docx',
    tableIndex: best.tIdx,
    headerRowIndex: best.rIdx,
    headerRowNumber: best.rIdx + 1,
    sheetNames: [],
    sheetName: 'Table ' + (best.tIdx + 1),
    detectedCols: best.cells.map((label, idx) => ({
      colIndex: idx,
      colLetter: String(idx + 1),
      header: label || `(Empty column ${idx + 1})`,
      mappedKey: detect(label),
    })),
  };
}

// Put text into a table cell, keeping its paragraph and first run formatting.
function setCellText(tcXml, value) {
  const lines = String(value == null ? '' : value).split('\n');
  const tcPr = (tcXml.match(/<w:tcPr>[\s\S]*?<\/w:tcPr>/) || [''])[0];
  const pPr = (tcXml.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [''])[0];
  const rPr = (tcXml.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
  const open = (tcXml.match(/^<w:tc(?: [^>]*)?>/) || ['<w:tc>'])[0];
  const runs = lines.map((l, i) => `${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${escXml(l)}</w:t>`).join('');
  return `${open}${tcPr}<w:p>${pPr}<w:r>${rPr}${runs}</w:r></w:p></w:tc>`;
}

// rowsValues: one { colIndex: value } object per resident; placeholderValues(i, key) gives {{key}} for resident i.
function fill(buffer, { tableIndex, headerRowIndex }, rowsValues, placeholderValues) {
  const { zip, entry } = readZip(buffer);
  const xml = Buffer.from(entry.content).toString('utf8');
  const tbl = blocks(xml, 'w:tbl')[tableIndex];
  if (!tbl) throw new Error('The form table could not be found again. Please upload the file again.');
  const rows = blocks(tbl.xml, 'w:tr');
  const header = rows[headerRowIndex];
  const pattern = rows[headerRowIndex + 1] || header;
  const patternCells = blocks(pattern.xml, 'w:tc');

  const filledRows = rowsValues.map((vals, i) => {
    let rowXml = pattern.xml;
    // Replace cells from the end so earlier offsets stay valid.
    for (let c = patternCells.length - 1; c >= 0; c--) {
      if (!(c in vals)) continue;
      const cell = patternCells[c];
      rowXml = rowXml.slice(0, cell.start) + setCellText(cell.xml, vals[c]) + rowXml.slice(cell.end);
    }
    rowXml = rowXml.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => {
      const v = placeholderValues(i, k);
      return v === undefined ? m : escXml(v);
    });
    return rowXml;
  }).join('');

  // Keep the header (and anything above it); replace the pattern row and any blank rows after it.
  const keepAfter = rows.slice(headerRowIndex + 2).filter((r) => xmlText(r.xml) !== '');
  const head = tbl.xml.slice(0, (rows[headerRowIndex + 1] || header).start);
  const startOfRest = rows[headerRowIndex + 1] ? rows[headerRowIndex + 1].end : header.end;
  const lastRowEnd = rows.length ? rows[rows.length - 1].end : startOfRest;
  const tail = tbl.xml.slice(lastRowEnd);
  const newTbl = (rows[headerRowIndex + 1] ? head : tbl.xml.slice(0, header.end)) + filledRows + keepAfter.map((r) => r.xml).join('') + tail;
  void startOfRest;

  const newXml = xml.slice(0, tbl.start) + newTbl + xml.slice(tbl.end);
  entry.content = Buffer.from(newXml, 'utf8');
  return writeZip(zip);
}

// CRC-32 for the ZIP headers (Node's zlib.crc32 when present, else a small table version).
let CRC_TABLE = null;
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Write the package back as a plain ZIP with only the document's own parts.
function writeZip(zip) {
  const files = [];
  zip.FullPaths.forEach((full, i) => {
    const e = zip.FileIndex[i];
    const name = full.replace(/^Root Entry\//, '');
    if (!name || name.endsWith('/') || /Sh33tJ5$/.test(name) || e.type !== 2) return;
    files.push({ name, data: Buffer.from(e.content || []) });
  });
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const comp = zlib.deflateRawSync(f.data);
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, comp);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10); cd.writeUInt32LE(0, 12); cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(f.data.length, 24); cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

module.exports = { inspect, fill, xmlText };
