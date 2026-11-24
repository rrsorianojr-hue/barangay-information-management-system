// Builds the user guide: docs/guide/*.docx (full and residents' edition) and lib/guide.json for the /help page.
// Usage (in tools/guide): npm install, then node make.js. PDFs are exported from the .docx files with Word.
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, LevelFormat, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, TableOfContents, PageBreak, Footer, PageNumber, ImageRun, TabStopType,
  VerticalAlign,
} = require('docx');
const { blocks } = require('./content');

const ROOT = path.join(__dirname, '..', '..');
const NAVY = '0F2942', NAVY2 = '1B3A5C', GOLD = 'C9A227', GREY = '5B6475', LIGHT = 'EEF3FB', CREAM = 'FBF6E6';
const FONT = 'Arial';
const W = 9360; // text width (8.5in - 2 x 0.85in)
const photo = fs.readFileSync(path.join(ROOT, 'public', 'img', 'developer.jpg'));

const runs = (text, base = {}) => String(text).split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((t) =>
  t.startsWith('**') ? new TextRun({ text: t.slice(2, -2), bold: true, font: FONT, ...base }) : new TextRun({ text: t, font: FONT, ...base }));
const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const noBorders = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
const line = { style: BorderStyle.SINGLE, size: 4, color: 'D5DCE8' };
const lines = { top: line, bottom: line, left: line, right: line };
const box = (children, fill, opts = {}) => new Table({
  width: { size: opts.width || W, type: WidthType.DXA }, columnWidths: [opts.width || W], borders: noBorders,
  rows: [new TableRow({ children: [new TableCell({
    width: { size: opts.width || W, type: WidthType.DXA }, borders: opts.borders || { top: none, bottom: none, left: none, right: none },
    shading: { type: ShadingType.CLEAR, fill, color: 'auto' }, margins: opts.margins || { top: 200, bottom: 200, left: 300, right: 300 },
    verticalAlign: opts.valign, children,
  })] })],
});
const gap = (after = 120) => new Paragraph({ spacing: { after }, children: [] });

function render(edition) {
  const keep = (b) => edition === 'full' || b.aud === 'all';
  const out = [];
  let listNo = 0;
  let first = true;

  // ---------- cover ----------
  out.push(box([
    new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'REPUBLIC OF THE PHILIPPINES  ·  CALAPE, BOHOL', font: FONT, size: 16, color: GOLD, bold: true, characterSpacing: 20 })] }),
    new Paragraph({ spacing: { before: 2600, after: 120 }, children: [new TextRun({ text: 'BARANGAY MANDAUG', font: FONT, size: 30, bold: true, color: GOLD, characterSpacing: 60 })] }),
    new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Barangay Information', font: FONT, size: 64, bold: true, color: 'FFFFFF' })] }),
    new Paragraph({ spacing: { after: 300 }, children: [new TextRun({ text: 'Management System', font: FONT, size: 64, bold: true, color: 'FFFFFF' })] }),
    new Paragraph({ border: { left: { style: BorderStyle.SINGLE, size: 36, color: GOLD, space: 10 } }, spacing: { after: 80 }, children: [new TextRun({ text: edition === 'full' ? 'System Overview, Features and Complete User Guide' : 'System Overview and Guide for Residents', font: FONT, size: 30, color: 'DCE4F0' })] }),
    new Paragraph({ border: { left: { style: BorderStyle.SINGLE, size: 36, color: GOLD, space: 10 } }, spacing: { after: 4800 }, children: [new TextRun({ text: 'Web system · Resident Portal · Android app', font: FONT, size: 22, color: 'AFC0D8' })] }),
    new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'https://mandaug.onrender.com', font: FONT, size: 22, color: 'FFFFFF', bold: true })] }),
    new Paragraph({ spacing: { after: 500 }, children: [new TextRun({ text: 'Version 1.0  ·  November 2026', font: FONT, size: 20, color: 'AFC0D8' })] }),
    new Paragraph({ border: { top: { style: BorderStyle.SINGLE, size: 6, color: '3A5679', space: 10 } }, children: [new TextRun({ text: 'Developed by  ', font: FONT, size: 18, color: 'AFC0D8' }), new TextRun({ text: 'Mario Jr P. Soriano', font: FONT, size: 18, color: GOLD, bold: true }), new TextRun({ text: '  ·  System Developer and Project Initiator', font: FONT, size: 18, color: 'AFC0D8' })] }),
  ], NAVY, { margins: { top: 500, bottom: 500, left: 560, right: 560 } }));

  // ---------- contents ----------
  out.push(new Paragraph({ pageBreakBefore: true, spacing: { after: 240 }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: GOLD, space: 6 } }, children: [new TextRun({ text: 'Contents', font: FONT, bold: true, size: 40, color: NAVY })] }));
  out.push(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }));

  for (const b of blocks.filter(keep)) {
    switch (b.t) {
      case 'h1':
        out.push(new Paragraph({ children: [new PageBreak()] }));
        out.push(box([
          new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 0, after: 0 }, children: [new TextRun({ text: b.part + '  ·  ', font: FONT, color: GOLD }), new TextRun({ text: b.text, font: FONT, color: 'FFFFFF' })] }),
        ], NAVY, { margins: { top: 260, bottom: 260, left: 360, right: 360 } }));
        out.push(gap(160));
        break;
      case 'h2': out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: b.text, font: FONT })] })); break;
      case 'h3': out.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun({ text: b.text, font: FONT })] })); break;
      case 'p': out.push(new Paragraph({ spacing: { after: 140, line: 288 }, children: runs(b.text) })); break;
      case 'bul': b.items.forEach((t) => out.push(new Paragraph({ numbering: { reference: 'bul', level: 0 }, spacing: { after: 70, line: 276 }, children: runs(t) }))); out.push(gap(60)); break;
      case 'num': listNo++; b.items.forEach((t) => out.push(new Paragraph({ numbering: { reference: 'num', level: 0, instance: listNo }, spacing: { after: 70, line: 276 }, children: runs(t) }))); out.push(gap(60)); break;
      case 'tip':
        out.push(box([new Paragraph({ children: [new TextRun({ text: b.label.toUpperCase() + '   ', font: FONT, bold: true, size: 18, color: b.label === 'Caution' ? 'B42318' : '8A6D0B' }), ...runs(b.text, { size: 21 })] })],
          b.label === 'Caution' ? 'FDECEC' : CREAM, { margins: { top: 140, bottom: 140, left: 240, right: 240 }, borders: { top: none, bottom: none, right: none, left: { style: BorderStyle.SINGLE, size: 36, color: b.label === 'Caution' ? 'D92D20' : GOLD } } }));
        out.push(gap(160));
        break;
      case 'quote':
        out.push(box([
          new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: '“', font: 'Times New Roman', size: 72, bold: true, color: GOLD })] }),
          new Paragraph({ spacing: { after: b.by ? 100 : 0, line: 320 }, children: [new TextRun({ text: b.text, font: FONT, italics: true, size: 26, color: NAVY })] }),
          ...(b.by ? [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: '— ' + b.by, font: FONT, size: 19, bold: true, color: GREY })] })] : []),
        ], LIGHT, { margins: { top: 80, bottom: 220, left: 420, right: 420 } }));
        out.push(gap(200));
        break;
      case 'table': {
        const total = b.widths.reduce((a, c) => a + c, 0);
        const plainHead = b.head.every((h) => !h);
        const cell = (t, w, head, i, zebra) => new TableCell({
          borders: lines, width: { size: w, type: WidthType.DXA }, margins: { top: 90, bottom: 90, left: 140, right: 140 },
          shading: head ? { type: ShadingType.CLEAR, fill: NAVY2, color: 'auto' } : (plainHead && i === 0 ? { type: ShadingType.CLEAR, fill: LIGHT, color: 'auto' } : zebra ? { type: ShadingType.CLEAR, fill: 'F7F9FC', color: 'auto' } : undefined),
          children: [new Paragraph({ children: runs(t, head ? { bold: true, color: 'FFFFFF', size: 20 } : (plainHead && i === 0 ? { bold: true, color: NAVY, size: 20 } : { size: 20 })) })],
        });
        const rows = b.rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, b.widths[i], false, i, !plainHead && ri % 2 === 1)) }));
        if (!plainHead) rows.unshift(new TableRow({ tableHeader: true, children: b.head.map((h, i) => cell(h, b.widths[i], true, i)) }));
        out.push(new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: b.widths, rows }));
        out.push(gap(160));
        break;
      }
      case 'devcard': {
        const left = 3000, right = W - left;
        out.push(new Table({
          width: { size: W, type: WidthType.DXA }, columnWidths: [left, right], borders: noBorders,
          rows: [new TableRow({ children: [
            new TableCell({ width: { size: left, type: WidthType.DXA }, borders: { top: none, bottom: none, left: none, right: none }, shading: { type: ShadingType.CLEAR, fill: NAVY, color: 'auto' }, margins: { top: 180, bottom: 180, left: 180, right: 180 }, verticalAlign: VerticalAlign.CENTER,
              children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: 'jpg', data: photo, transformation: { width: 156, height: 208 } })] })] }),
            new TableCell({ width: { size: right, type: WidthType.DXA }, borders: { top: none, bottom: none, left: none, right: none }, shading: { type: ShadingType.CLEAR, fill: LIGHT, color: 'auto' }, margins: { top: 260, bottom: 260, left: 360, right: 300 }, verticalAlign: VerticalAlign.CENTER,
              children: [
                new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: 'SYSTEM DEVELOPER', font: FONT, size: 17, bold: true, color: GOLD, characterSpacing: 50 })] }),
                new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: 'MARIO JR P. SORIANO', font: FONT, size: 36, bold: true, color: NAVY })] }),
                new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: 'System Developer and Project Initiator', font: FONT, size: 22, bold: true, color: NAVY2 })] }),
                new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: 'Former SK Chairperson (2018–2022)', font: FONT, size: 20, color: GREY })] }),
                new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: 'Barangay Mandaug, Calape, Bohol, Philippines', font: FONT, size: 20, color: GREY })] }),
                new Paragraph({ border: { top: { style: BorderStyle.SINGLE, size: 8, color: GOLD, space: 8 } }, children: [new TextRun({ text: 'A Dream Since 2018. A Commitment to Better Public Service.', font: FONT, size: 22, italics: true, bold: true, color: NAVY })] }),
              ] }),
          ] })],
        }));
        out.push(gap(200));
        break;
      }
    }
  }
  if (!first) first = false;

  return new Document({
    creator: 'Mario Jr P. Soriano', title: 'Barangay Mandaug BIMS — User Guide',
    styles: {
      default: { document: { run: { font: FONT, size: 21, color: '25303F' } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 40, bold: true, color: NAVY }, paragraph: { spacing: { before: 0, after: 0 }, keepNext: true, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 28, bold: true, color: NAVY }, paragraph: { spacing: { before: 300, after: 120 }, keepNext: true, outlineLevel: 1, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: GOLD, space: 3 } } } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 23, bold: true, color: NAVY2 }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true, outlineLevel: 2 } },
        { id: 'TOC1', name: 'toc 1', basedOn: 'Normal', next: 'Normal', run: { font: FONT, bold: true, color: NAVY, size: 22 }, paragraph: { spacing: { before: 140, after: 40 } } },
        { id: 'TOC2', name: 'toc 2', basedOn: 'Normal', next: 'Normal', run: { font: FONT, size: 20, color: '3D4556' }, paragraph: { indent: { left: 360 }, spacing: { after: 20 } } },
      ],
    },
    numbering: { config: [
      { reference: 'bul', levels: [{ level: 0, format: LevelFormat.BULLET, text: '■', alignment: AlignmentType.LEFT, style: { run: { color: GOLD, size: 14 }, paragraph: { indent: { left: 500, hanging: 280 } } } }] },
      { reference: 'num', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { run: { bold: true, color: NAVY }, paragraph: { indent: { left: 500, hanging: 330 } } } }] },
    ] },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1100, bottom: 1100, left: 1440 - 216, right: 1440 - 216 } }, titlePage: true },
      footers: { default: new Footer({ children: [new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: W }],
        border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'D5DCE8', space: 6 } },
        children: [new TextRun({ text: 'Barangay Mandaug  ·  BIMS User Guide', font: FONT, size: 16, color: GREY }), new TextRun({ children: ['\tPage ', PageNumber.CURRENT], font: FONT, size: 16, color: GREY })],
      })] }) },
      children: out,
    }],
  });
}

(async () => {
  const dir = path.join(ROOT, 'docs', 'guide');
  fs.mkdirSync(dir, { recursive: true });
  for (const [edition, name] of [['full', 'Mandaug-BIMS-User-Guide'], ['residents', 'Mandaug-BIMS-Guide-for-Residents']]) {
    fs.writeFileSync(path.join(dir, name + '.docx'), await Packer.toBuffer(render(edition)));
    console.log('written', name + '.docx');
  }
  fs.writeFileSync(path.join(ROOT, 'lib', 'guide.json'), JSON.stringify(blocks));
  console.log('written lib/guide.json');
})();
