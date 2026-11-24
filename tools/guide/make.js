// Builds the Word editions (docs/guide/*.docx) and lib/guide.json for the /help page.
// The designed full pages (cover, developer profile, part dividers, back cover) come from the PDF built by
// build-pdf.py (build/img); the guide text stays editable in Word. Run: python build-pdf.py (it calls this).
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, LevelFormat, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, TableOfContents, Footer, Header, PageNumber, ImageRun, TabStopType,
  HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom,
} = require('docx');
const { blocks, DEV } = require('./content');

const ROOT = path.join(__dirname, '..', '..');
const IMG = path.join(__dirname, 'build', 'img');
const NAVY = '0F2942', NAVY2 = '1B3A5C', GOLD = 'C9A227', GREY = '5B6475', LIGHT = 'EEF3FB', CREAM = 'FBF6E6';
const FONT = 'Arial';
const W = 9360;

const runs = (text, base = {}) => String(text).split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((t) =>
  t.startsWith('**') ? new TextRun({ text: t.slice(2, -2), bold: true, font: FONT, ...base }) : new TextRun({ text: t, font: FONT, ...base }));
const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const noBorders = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
const line = { style: BorderStyle.SINGLE, size: 4, color: 'D5DCE8' };
const lines = { top: line, bottom: line, left: line, right: line };
const gap = (after = 120) => new Paragraph({ spacing: { after }, children: [] });
const box = (children, fill, opts = {}) => new Table({
  width: { size: W, type: WidthType.DXA }, columnWidths: [W], borders: noBorders,
  rows: [new TableRow({ children: [new TableCell({
    width: { size: W, type: WidthType.DXA }, borders: opts.borders || { top: none, bottom: none, left: none, right: none },
    shading: { type: ShadingType.CLEAR, fill, color: 'auto' }, margins: opts.margins || { top: 200, bottom: 200, left: 300, right: 300 }, children,
  })] })],
});

const PAGE = { size: { width: 12240, height: 15840 } };
const footer = new Footer({ children: [new Paragraph({
  tabStops: [{ type: TabStopType.RIGHT, position: W }],
  border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'D5DCE8', space: 6 } },
  children: [new TextRun({ text: 'Barangay Mandaug  ·  BIMS User Guide', font: FONT, size: 16, color: GREY }), new TextRun({ children: ['\tPage ', PageNumber.CURRENT], font: FONT, size: 16, color: NAVY, bold: true })],
})] });
const emptyFooter = new Footer({ children: [new Paragraph({ children: [] })] });
const emptyHeader = new Header({ children: [new Paragraph({ children: [] })] });

// a whole designed page as a picture, edge to edge
function fullPage(file, heading) {
  const children = [new Paragraph({ spacing: { before: 0, after: 0 }, children: [new ImageRun({
    type: 'png', data: fs.readFileSync(file), transformation: { width: 816, height: 1056 },
    floating: { horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 }, verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 }, behindDocument: true },
  })] })];
  // keeps the part in Word's contents (tiny text on the picture)
  if (heading) children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: heading, font: FONT, size: 2, color: NAVY })] }));
  return { properties: { page: { ...PAGE, margin: { top: 0, bottom: 0, left: 0, right: 0, header: 0, footer: 0 } } }, headers: { default: emptyHeader }, footers: { default: emptyFooter }, children };
}

function renderBody(list, out) {
  let listNo = 0;
  for (const b of list) {
    switch (b.t) {
      case 'h2': out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: b.text, font: FONT })] })); break;
      case 'organizer': out.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 60 }, children: [new ImageRun({ type: 'png', data: fs.readFileSync(path.join(__dirname, 'build', 'organizer.png')), transformation: { width: 624, height: 421 } })] }));
        out.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [new TextRun({ text: 'Graphic organizer: the parts of BIMS', font: FONT, size: 16, color: GREY })] })); break;
      case 'h3': out.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun({ text: b.text, font: FONT })] })); break;
      case 'p': out.push(new Paragraph({ spacing: { after: 140, line: 288 }, children: runs(b.text) })); break;
      case 'bul': b.items.forEach((t) => out.push(new Paragraph({ numbering: { reference: 'bul', level: 0 }, spacing: { after: 70, line: 276 }, children: runs(t) }))); out.push(gap(60)); break;
      case 'num': listNo++; b.items.forEach((t) => out.push(new Paragraph({ numbering: { reference: 'num', level: 0, instance: listNo }, spacing: { after: 70, line: 276 }, children: runs(t) }))); out.push(gap(60)); break;
      case 'tip': {
        const c = b.label === 'Caution';
        out.push(box([new Paragraph({ children: [new TextRun({ text: b.label.toUpperCase() + '   ', font: FONT, bold: true, size: 18, color: c ? 'B42318' : '8A6D0B' }), ...runs(b.text, { size: 21 })] })],
          c ? 'FDECEC' : CREAM, { margins: { top: 140, bottom: 140, left: 240, right: 240 }, borders: { top: none, bottom: none, right: none, left: { style: BorderStyle.SINGLE, size: 36, color: c ? 'D92D20' : GOLD } } }));
        out.push(gap(160));
        break;
      }
      case 'table': {
        const total = b.widths.reduce((a, c) => a + c, 0);
        const plainHead = b.head.every((h) => !h);
        const cell = (t, w, head, i, zebra) => new TableCell({
          borders: lines, width: { size: w, type: WidthType.DXA }, margins: { top: 90, bottom: 90, left: 140, right: 140 },
          shading: head ? { type: ShadingType.CLEAR, fill: NAVY, color: 'auto' } : (i === 0 ? { type: ShadingType.CLEAR, fill: LIGHT, color: 'auto' } : zebra ? { type: ShadingType.CLEAR, fill: 'F7F9FC', color: 'auto' } : undefined),
          children: [new Paragraph({ children: runs(t, head ? { bold: true, color: 'FFFFFF', size: 19 } : (i === 0 ? { bold: true, color: NAVY, size: 20 } : { size: 20 })) })],
        });
        const rows = b.rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, b.widths[i], false, i, ri % 2 === 1)) }));
        if (!plainHead) rows.unshift(new TableRow({ tableHeader: true, children: b.head.map((h, i) => cell(h.toUpperCase(), b.widths[i], true, i)) }));
        out.push(new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: b.widths, rows }));
        out.push(gap(160));
        break;
      }
    }
  }
}

function render(edition) {
  const keep = blocks.filter((b) => edition === 'full' || b.aud === 'all');
  const img = (k) => path.join(IMG, `${edition}-${k}.png`);
  const normal = (children) => ({
    properties: { page: { ...PAGE, margin: { top: 1100, bottom: 1100, left: 1440 - 216, right: 1440 - 216 } } },
    headers: { default: emptyHeader }, footers: { default: footer }, children,
  });
  const sections = [fullPage(img('cover'))];

  sections.push(normal([
    new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: 'INSIDE THIS GUIDE', font: FONT, size: 16, bold: true, color: GOLD, characterSpacing: 60 })] }),
    new Paragraph({ spacing: { after: 240 }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: GOLD, space: 6 } }, children: [new TextRun({ text: 'Contents', font: FONT, bold: true, size: 52, color: NAVY })] }),
    new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }),
  ]));

  sections.push(fullPage(img('dev1'), 'About the Developer'));
  sections.push(fullPage(img('dev2')));

  const parts = [];
  for (const b of keep) {
    if (b.t === 'developer') continue;
    if (b.t === 'h1') parts.push({ ...b, body: [] }); else if (parts.length) parts[parts.length - 1].body.push(b);
  }
  parts.forEach((p, i) => {
    sections.push(fullPage(img('p' + (i + 1)), `${p.part}  ·  ${p.text}`));
    const out = [new Paragraph({ spacing: { after: 160 }, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: GOLD, space: 4 } }, children: [new TextRun({ text: `${p.part.toUpperCase()}  ·  ${p.text.toUpperCase()}`, font: FONT, size: 16, bold: true, color: '8A6D0B', characterSpacing: 30 })] })];
    renderBody(p.body, out);
    sections.push(normal(out));
  });
  sections.push(fullPage(img('back')));

  return new Document({
    creator: 'Mario Jr P. Soriano', title: 'Barangay Mandaug BIMS — User Guide',
    styles: {
      default: { document: { run: { font: FONT, size: 21, color: '25303F' } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 2, color: NAVY }, paragraph: { spacing: { before: 0, after: 0 }, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 28, bold: true, color: NAVY }, paragraph: { spacing: { before: 300, after: 120 }, keepNext: true, outlineLevel: 1, border: { left: { style: BorderStyle.SINGLE, size: 36, color: GOLD, space: 8 } }, indent: { left: 120 } } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 23, bold: true, color: NAVY2 }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true, outlineLevel: 2 } },
        { id: 'TOC2', name: 'toc 2', basedOn: 'Normal', next: 'Normal', run: { font: FONT, size: 19, color: '3D4556' }, paragraph: { indent: { left: 420 }, spacing: { before: 0, after: 20 } } },
        { id: 'TOC1', name: 'toc 1', basedOn: 'Normal', next: 'Normal', run: { font: FONT, bold: true, color: NAVY, size: 26 }, paragraph: { spacing: { before: 200, after: 80 }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E3E7EF', space: 6 } } } },
      ],
    },
    numbering: { config: [
      { reference: 'bul', levels: [{ level: 0, format: LevelFormat.BULLET, text: '◆', alignment: AlignmentType.LEFT, style: { run: { color: GOLD, size: 14 }, paragraph: { indent: { left: 500, hanging: 280 } } } }] },
      { reference: 'num', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { run: { bold: true, color: NAVY }, paragraph: { indent: { left: 500, hanging: 330 } } } }] },
    ] },
    sections,
  });
}

(async () => {
  const dir = path.join(ROOT, 'docs', 'guide');
  fs.mkdirSync(dir, { recursive: true });
  for (const [edition, name] of [['full', 'Mandaug-BIMS-User-Guide'], ['residents', 'Mandaug-BIMS-Guide-for-Residents']]) {
    fs.writeFileSync(path.join(dir, name + '.docx'), await Packer.toBuffer(render(edition)));
    console.log('written', name + '.docx');
  }
  fs.writeFileSync(path.join(ROOT, 'lib', 'guide.json'), JSON.stringify({ blocks, DEV }));
  console.log('written lib/guide.json');
})();
