// Read a barangay information file (Word, PDF or Excel) and let AI propose values for the
// barangay settings, website pages, officials and sitios. Nothing is saved until an admin confirms.
const XLSX = require('xlsx');
const docxForm = require('./docx-form');
const ai = require('./ai');

const SETTING_FIELDS = [
  ['barangay', 'Barangay name'], ['municipality', 'Municipality / city'], ['province', 'Province'],
  ['captain', 'Punong Barangay'], ['secretary', 'Barangay Secretary'], ['treasurer', 'Barangay Treasurer'],
  ['lupon_secretary', 'Lupon Secretary'], ['address', 'Barangay hall address'], ['contact', 'Contact number'],
  ['email', 'Email'], ['hotline', 'Emergency hotline'], ['office_hours', 'Office hours'], ['tagline', 'Motto / tagline'],
];
const PAGE_FIELDS = [
  ['about_history', 'History and background'], ['about_vision', 'Vision'], ['about_mission', 'Mission'],
  ['about_profile', 'Barangay profile'], ['land_area', 'Land area'], ['about_location', 'Geographic location'],
  ['about_boundaries', 'Boundaries'],
];

async function extractText(file) {
  const name = String(file.originalname || '').toLowerCase();
  if (name.endsWith('.docx')) {
    const zip = require('xlsx').CFB.read(file.buffer, { type: 'buffer' });
    const idx = zip.FullPaths.findIndex((p) => p.replace(/^Root Entry\//, '') === 'word/document.xml');
    if (idx < 0) throw new Error('This Word file could not be read.');
    const xml = Buffer.from(zip.FileIndex[idx].content).toString('utf8').replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t');
    return docxForm.xmlText(xml.replace(/\n/g, '[[NL]]')).replace(/\[\[NL\]\]/g, '\n');
  }
  if (name.endsWith('.pdf')) {
    // Mozilla's PDF engine (same as the browser upload); reads PDFs from any modern program.
    const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(file.buffer), disableWorker: true, isEvalSupported: false, verbosity: 0,
      standardFontDataUrl: require('path').join(require.resolve('pdfjs-dist/package.json'), '..', 'standard_fonts') + '/',
    }).promise;
    let text = '';
    for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      text += content.items.map((x) => x.str + (x.hasEOL ? '\n' : ' ')).join('') + '\n';
    }
    return text;
  }
  if (/\.(xlsx|xls|csv)$/.test(name)) {
    const wb = XLSX.read(file.buffer, { type: 'buffer' });
    return wb.SheetNames.map((n) => `# Sheet: ${n}\n` + XLSX.utils.sheet_to_csv(wb.Sheets[n])).join('\n\n');
  }
  throw new Error('Please upload a Word (.docx), PDF or Excel file.');
}

async function propose(files) {
  let text = '';
  for (const f of files) text += `\n\n===== ${f.originalname} =====\n` + (await extractText(f));
  text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 60000);
  if (text.length < 20) throw new Error('No readable text was found in the file. A scanned picture cannot be read; please use a typed document.');
  const prompt = [
    'Read this barangay information document and pull out the facts below. Use only facts written in the document; leave a field "" when it is not there. Do not invent anything.',
    'Return one JSON object with these keys:',
    ...SETTING_FIELDS.map(([k, l]) => `- "${k}": ${l} (plain text)`),
    ...PAGE_FIELDS.map(([k, l]) => `- "${k}": ${l} (plain text, paragraphs separated by blank lines)`),
    '- "officials": array of { "name", "position" } for barangay officials, SK, tanods, health workers and staff',
    '- "sitios": array of { "name", "number" } for sitios/puroks (number "" if not given)',
    'Document:',
    text,
  ].join('\n');
  const raw = await ai.extractJsonFromText(prompt);
  return JSON.parse(raw);
}

module.exports = { propose, extractText, SETTING_FIELDS, PAGE_FIELDS };
