// Designed print layout of the guide (HTML), printed to PDF with Chrome by build-pdf.py.
// Usage: node print.js <full|residents> <out.html> [pages.json]
const fs = require('fs');
const path = require('path');
const { blocks, DEV } = require('./content');

const [edition = 'full', outFile = 'build/guide.html', pagesFile] = process.argv.slice(2);
const pages = pagesFile && fs.existsSync(pagesFile) ? JSON.parse(fs.readFileSync(pagesFile, 'utf8')) : {};
const ROOT = path.join(__dirname, '..', '..');
const photo = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(ROOT, 'public', 'img', 'developer.jpg')).toString('base64');

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rich = (t) => esc(t).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
const keep = blocks.filter((b) => edition === 'full' || b.aud === 'all');

// group into parts
const parts = [];
for (const b of keep) {
  if (b.t === 'developer') continue;
  if (b.t === 'h1') parts.push({ ...b, body: [] });
  else if (parts.length) parts[parts.length - 1].body.push(b);
}
const two = (n) => String(n).padStart(2, '0');
let sid = 0;
parts.forEach((p) => p.body.forEach((b) => { if (b.t === 'h2') b.sid = ++sid; }));
const { organizerSvg } = require('./organizer');

const ICON = {
  tip: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#c9a227"/><rect x="11" y="10" width="2" height="8" rx="1" fill="#fff"/><circle cx="12" cy="7" r="1.4" fill="#fff"/></svg>',
  caution: '<svg viewBox="0 0 24 24"><path d="M12 2 23 21H1z" fill="#d92d20"/><rect x="11" y="9" width="2" height="6" rx="1" fill="#fff"/><circle cx="12" cy="17.6" r="1.2" fill="#fff"/></svg>',
  mail: '<svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2" fill="none" stroke="#c9a227" stroke-width="2"/><path d="m3 6 9 7 9-7" fill="none" stroke="#c9a227" stroke-width="2"/></svg>',
  web: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="none" stroke="#c9a227" stroke-width="2"/><path d="M2 12h20M12 2c3 3 3 17 0 20M12 2c-3 3-3 17 0 20" fill="none" stroke="#c9a227" stroke-width="1.6"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 22s7-7.5 7-13a7 7 0 0 0-14 0c0 5.5 7 13 7 13z" fill="none" stroke="#c9a227" stroke-width="2"/><circle cx="12" cy="9" r="2.5" fill="#c9a227"/></svg>',
};
const EMBLEM = `<svg viewBox="0 0 120 120" class="emblem">
  <circle cx="60" cy="60" r="56" fill="none" stroke="#c9a227" stroke-width="3"/>
  <circle cx="60" cy="60" r="47" fill="none" stroke="#c9a227" stroke-width="1" stroke-dasharray="2 4"/>
  <path d="M30 52 60 34 90 52z" fill="#c9a227"/>
  <rect x="34" y="54" width="52" height="4" fill="#c9a227"/>
  ${[38, 50, 62, 74].map((x) => `<rect x="${x}" y="60" width="7" height="22" fill="#c9a227"/>`).join('')}
  <rect x="30" y="84" width="60" height="5" fill="#c9a227"/>
</svg>`;

let hl = '';
function renderBlock(b) {
  switch (b.t) {
    case 'h2': {
      hl = /^AI assistant/.test(b.text) ? 'ai' : /^Web automation/.test(b.text) ? 'auto' : '';
      const pill = hl === 'ai' ? '<span class="pill ai">AI</span>' : hl === 'auto' ? '<span class="pill auto">AUTO</span>' : '';
      const m = b.text.match(/^(\d+)\.\s+(.*)$/);
      const mk = `<span class="marker">@@s${b.sid}@@</span>`;
      return m ? `<h2 class="numbered">${mk}<span class="h2n">${m[1]}</span>${esc(m[2])}</h2>` : `<h2 class="${hl}">${mk}${esc(b.text)}${pill}</h2>`;
    }
    case 'h3': return `<h3>${esc(b.text)}</h3>`;
    case 'p': return hl ? `<p class="hl-lead ${hl}">${rich(b.text)}</p>` : `<p>${rich(b.text)}</p>`;
    case 'bul': return `<ul>${b.items.map((t) => `<li>${rich(t)}</li>`).join('')}</ul>`;
    case 'num': return `<ol>${b.items.map((t) => `<li>${rich(t)}</li>`).join('')}</ol>`;
    case 'tip': {
      const c = b.label === 'Caution';
      return `<div class="tip ${c ? 'caution' : ''}">${c ? ICON.caution : ICON.tip}<div><b>${esc(b.label)}</b>${rich(b.text)}</div></div>`;
    }
    case 'quote': return `<blockquote>${esc(b.text)}${b.by ? `<cite>${esc(b.by)}</cite>` : ''}</blockquote>`;
    case 'table': {
      const kind = { Feature: 'feat', User: 'role', Problem: 'qa', 'Website page': 'feat', Tab: 'tabs' }[b.head[0]];
      if (kind === 'qa') return `<div class="qa">${b.rows.map(([q, a]) => `<div class="qa-i"><div class="qa-q"><span>?</span>${rich(q)}</div><div class="qa-a">${rich(a)}</div></div>`).join('')}</div>`;
      if (kind) return `<div class="cards ${kind} ${hl}">${b.rows.map(([t, d], i) => `<div class="card"><div class="card-t">${kind === 'tabs' ? `<span class="card-n">${two(i + 1)}</span>` : ''}${rich(t)}</div><div class="card-d">${rich(d)}</div></div>`).join('')}</div>`;
      const plain = b.head.every((h) => !h);
      const total = b.widths.reduce((a, c) => a + c, 0);
      return `<table class="${plain ? 'plain' : ''}"><colgroup>${b.widths.map((w) => `<col style="width:${(100 * w / total).toFixed(1)}%">`).join('')}</colgroup>${plain ? '' : `<thead><tr>${b.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>`}<tbody>${b.rows.map((r) => `<tr>${r.map((c, i) => (plain && i === 0 ? `<th>${rich(c)}</th>` : `<td>${rich(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table>`;
    }
    case 'organizer': return `<figure class="organizer">${organizerSvg().replace(/ width="1600" height="1080"/, '')}<figcaption>Graphic organizer: the parts of BIMS</figcaption></figure>`;
    default: return '';
  }
}

const cover = `
<section class="cover">
  <div class="c-ring r1"></div><div class="c-ring r2"></div><div class="c-ring r3"></div>
  <div class="c-stripe"></div>
  <div class="c-top">REPUBLIC OF THE PHILIPPINES &nbsp;·&nbsp; PROVINCE OF BOHOL &nbsp;·&nbsp; MUNICIPALITY OF CALAPE</div>
  <div class="c-center">
    ${EMBLEM}
    <div class="c-brgy">BARANGAY MANDAUG</div>
    <h1>Barangay Information<br>Management System</h1>
    <div class="c-rule"><span></span><i></i><span></span></div>
    <div class="c-sub">${edition === 'full' ? 'System Overview, Features and Complete User Guide' : 'System Overview and Guide for Residents'}</div>
    <div class="c-chips"><span>Web system</span><span>Resident Portal</span><span>Android app</span></div>
  </div>
  <div class="c-bottom">
    <div class="c-url">mandaug.onrender.com</div>
    <div>Version 1.0 &nbsp;·&nbsp; November 2026</div>
    <div class="c-dev">Developed by <b>Mario Jr P. Soriano</b> &nbsp;·&nbsp; System Developer and Project Initiator</div>
  </div>
</section>`;

const tocItems = [{ key: 'dev', label: 'Profile', title: 'About the Developer', subs: [{ text: 'Profile, experience, education and skills', page: pages.dev }, { text: 'Message from the System Developer', page: pages.dev ? pages.dev + 1 : '' }] },
  ...parts.map((p, i) => ({ key: 'p' + (i + 1), label: p.part, title: p.text, subs: p.body.filter((b) => b.t === 'h2').map((b) => ({ text: b.text, page: pages['s' + b.sid] || '' })) }))];
const toc = `
<section class="toc">
  <div class="kicker">INSIDE THIS GUIDE</div>
  <h1 class="toc-title">Contents</h1>
  <div class="toc-list">
    ${tocItems.map((t, i) => `
      <div class="toc-item ${t.key === 'dev' ? 'dev' : ''}">
        <div class="toc-num">${t.key === 'dev' ? '★' : two(i)}</div>
        <div class="toc-main">
          <div class="toc-head"><span class="toc-label">${esc(t.label)}</span><span class="toc-name">${esc(t.title)}</span><span class="toc-dots"></span><span class="toc-page">${pages[t.key] || ''}</span></div>
          <div class="toc-subs">${t.subs.map((x) => `<div class="toc-sub"><span>${esc(x.text)}</span><i></i><b>${x.page || ''}</b></div>`).join('')}</div>
        </div>
      </div>`).join('')}
  </div>
  <div class="legend">
    <div class="legend-h">How to read this guide</div>
    <div class="legend-g">
      <div><span class="lg-step">1</span><b>Numbered steps</b>Do them in order.</div>
      <div><span class="lg-ico">${ICON.tip}</span><b>Tips</b>Helpful shortcuts and reminders.</div>
      <div><span class="lg-ico">${ICON.caution}</span><b>Caution</b>Actions that cannot be undone.</div>
      <div><span class="lg-bold">Bold</span><b>Buttons and menus</b>Words you see on the screen.</div>
    </div>
  </div>
</section>`;

const dev1 = `
<section class="bleed devpage">
  <aside class="dev-side">
    <div class="dev-photo"><img src="${photo}" alt=""></div>
    <div class="dev-name">${esc(DEV.name)}</div>
    <div class="dev-title">${esc(DEV.title)}</div>
    <div class="dev-former">${esc(DEV.former)} · 2018–2022</div>
    <div class="dev-contact">
      <div>${ICON.pin}<span>${esc(DEV.location)}</span></div>
      <div>${ICON.mail}<span>${esc(DEV.email)}</span></div>
      <div>${ICON.web}<span>${esc(DEV.website.replace('https://', ''))}</span></div>
    </div>
    ${DEV.skills.map(([g, list]) => `<div class="dev-skillg">${esc(g)}</div><div class="chips">${list.map((s) => `<span>${esc(s)}</span>`).join('')}</div>`).join('')}
  </aside>
  <div class="dev-main">
    <div class="marker">@@dev@@</div><div class="kicker">ABOUT THE DEVELOPER</div>
    <h1 class="dev-h">A Dream Since 2018.</h1>
    <div class="dev-h2">A Commitment to Better Public Service.</div>
    <blockquote class="dev-quote">${esc(DEV.quote)}</blockquote>
    ${DEV.bio.map((p) => `<p>${rich(p)}</p>`).join('')}
    <div class="dev-cols">
      <div>
        <h3 class="dev-sec">Public service and experience</h3>
        <div class="timeline">${DEV.experience.map(([pos, org, when]) => `<div class="tl"><div class="tl-when">${esc(when)}</div><div class="tl-pos">${esc(pos)}</div><div class="tl-org">${esc(org)}</div></div>`).join('')}</div>
      </div>
      <div>
        <h3 class="dev-sec">Education and qualifications</h3>
        <div class="edu">${DEV.education.map(([q, d]) => `<div class="edu-i"><div class="edu-q">${esc(q)}</div><div class="edu-d">${esc(d)}</div></div>`).join('')}</div>
      </div>
    </div>
  </div>
</section>
<section class="bleed devpage2">
  <div class="msg-band">
    <div class="kicker">IN HIS OWN WORDS</div>
    <h1>Message from the System Developer</h1>
  </div>
  <div class="msg-body">
    <div class="msg-mark">&ldquo;</div>
    ${DEV.message.map((p, i) => `<p class="${i === 0 ? 'lead' : ''}">${esc(p)}</p>`).join('')}
    <div class="msg-closing">${esc(DEV.closing)}</div>
    <div class="msg-sign">
      <img src="${photo}" alt="">
      <div><div class="sig-line"></div><b>${esc(DEV.name)}</b><span>${esc(DEV.title)}</span></div>
    </div>
    <div class="thanks">
      <div class="thanks-h">Acknowledgment</div>
      ${DEV.thanks.map((p) => `<p>${esc(p)}</p>`).join('')}
    </div>
  </div>
  <div class="motto">${esc(DEV.motto)}</div>
</section>`;

const body = parts.map((p, i) => {
  const subs = p.body.filter((b) => b.t === 'h2').map((b) => b.text);
  return `
<section class="bleed divider">
  <div class="d-ring"></div><div class="d-ring two"></div>
  <div class="marker">@@p${i + 1}@@</div>
  <div class="d-wrap">
    <div class="d-num">${two(i + 1)}</div>
    <div class="kicker">${esc(p.part.toUpperCase())}</div>
    <h1>${esc(p.text)}</h1>
    ${subs.length ? `<div class="d-subs">${subs.map((s) => `<div>${esc(s)}</div>`).join('')}</div>` : ''}
  </div>
  <div class="d-foot">Barangay Mandaug &nbsp;·&nbsp; BIMS User Guide</div>
</section>
<section class="content" style="page: part${i + 1}">${p.body.map(renderBlock).join('\n')}</section>`;
}).join('\n');

const partPages = parts.map((p, i) => `@page part${i + 1} { @top-left { content: "${p.part.toUpperCase()}  ·  ${p.text.replace(/"/g, '')}"; font: bold 7.5pt Arial; letter-spacing: .12em; color: #a8861a; border-bottom: 1.5px solid #c9a227; vertical-align: bottom; padding-bottom: 6px; } @top-right { content: "BIMS"; font: bold 8pt Arial; color: #0f2942; border-bottom: 1.5px solid #c9a227; vertical-align: bottom; padding-bottom: 6px; } }`).join(' ');
const back = `
<section class="bleed backc">
  <div class="c-ring r1"></div><div class="c-ring r3"></div>
  <div class="b-center">
    ${EMBLEM}
    <div class="c-brgy">BARANGAY MANDAUG</div>
    <div class="b-title">Barangay Information Management System</div>
    <div class="c-rule"><span></span><i></i><span></span></div>
    <div class="b-motto">${esc(DEV.motto)}</div>
    <div class="b-help">
      <div><b>Need help?</b> Ask the barangay system administrator, or open <b>Help &amp; user guide</b> in the system.</div>
      <div class="b-links">${ICON.web}<span>mandaug.onrender.com</span>${ICON.mail}<span>${esc(DEV.email)}</span></div>
    </div>
  </div>
  <div class="c-stripe"></div>
  <div class="b-foot">Calape, Bohol, Philippines &nbsp;·&nbsp; Version 1.0 &nbsp;·&nbsp; November 2026</div>
</section>`;
const css = partPages + `
@page { size: 8.5in 11in; margin: 0.75in 0.8in 0.8in 0.8in;
  @bottom-left { content: "Barangay Mandaug  ·  BIMS User Guide"; font: 8pt Arial; color: #7a8499; }
  @bottom-right { content: "Page " counter(page); font: bold 8pt Arial; color: #0f2942; } }
@page bleed { margin: 0; @bottom-left { content: none; } @bottom-right { content: none; } }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: Arial, Helvetica, sans-serif; font-size: 10.3pt; line-height: 1.5; color: #25303f; }
.kicker { font-size: 8pt; font-weight: 700; letter-spacing: .22em; color: #c9a227; }
.cover, .bleed { page: bleed; width: 8.5in; height: 11in; position: relative; overflow: hidden; break-after: page; }

/* cover */
.cover { background: radial-gradient(circle at 50% 38%, #1f4670 0%, #0f2942 55%, #0a1d31 100%); color: #fff; text-align: center; }
.c-ring { position: absolute; border-radius: 50%; border: 1.5px solid rgba(201,162,39,.35); }
.r1 { width: 7.6in; height: 7.6in; left: .45in; top: .55in; }
.r2 { width: 9.4in; height: 9.4in; left: -.45in; top: -.35in; border-color: rgba(201,162,39,.18); }
.r3 { width: 5.6in; height: 5.6in; left: 1.45in; top: 1.55in; border-style: dashed; border-color: rgba(255,255,255,.12); }
.c-stripe { position: absolute; left: 0; right: 0; bottom: 0; height: .22in; background: linear-gradient(90deg, #c9a227, #f1d77a, #c9a227); }
.c-top { position: absolute; top: .55in; left: 0; right: 0; font-size: 7.5pt; letter-spacing: .25em; color: #c9a227; font-weight: 700; }
.c-center { position: absolute; top: 2.05in; left: .8in; right: .8in; }
.emblem { width: 1.25in; height: 1.25in; margin-bottom: .3in; }
.c-brgy { font-size: 15pt; letter-spacing: .45em; font-weight: 700; color: #c9a227; margin-bottom: .18in; }
.cover h1 { font-size: 34pt; line-height: 1.15; margin: 0; font-weight: 700; }
.c-rule { display: flex; align-items: center; justify-content: center; gap: 10px; margin: .3in 0 .22in; }
.c-rule span { width: 1.1in; height: 1px; background: #c9a227; }
.c-rule i { width: 9px; height: 9px; background: #c9a227; transform: rotate(45deg); }
.c-sub { font-size: 13.5pt; color: #dce4f0; }
.c-chips { margin-top: .25in; display: flex; justify-content: center; gap: 8px; }
.c-chips span { border: 1px solid rgba(201,162,39,.7); color: #f1d77a; border-radius: 20px; padding: 3px 14px; font-size: 9pt; }
.c-bottom { position: absolute; bottom: .65in; left: 0; right: 0; font-size: 9pt; color: #afc0d8; line-height: 1.7; }
.c-url { font-size: 12pt; color: #fff; font-weight: 700; letter-spacing: .04em; }
.c-dev { margin-top: .12in; padding-top: .12in; border-top: 1px solid rgba(255,255,255,.15); display: inline-block; padding-left: .3in; padding-right: .3in; }
.c-dev b { color: #f1d77a; }

/* contents */
.toc { break-after: page; }
.toc-item.dev, .toc-item { break-inside: avoid; }
.content h2 { position: relative; }
.organizer { margin: 10px 0 16px; break-inside: avoid; }
.organizer svg { width: 100%; height: auto; display: block; border-radius: 12px; }
.organizer figcaption { text-align: center; font-size: 8pt; color: #7a8499; margin-top: 4px; letter-spacing: .06em; }
.toc-title { font-size: 26pt; color: #0f2942; margin: 0 0 8px; }
.toc-item { display: flex; gap: 14px; padding: 6px 0; border-bottom: 1px solid #e3e7ef; break-inside: avoid; }
.toc-num { flex: 0 0 40px; height: 40px; border-radius: 12px; background: #0f2942; color: #c9a227; font-weight: 700; font-size: 16pt; display: flex; align-items: center; justify-content: center; }
.toc-item.dev .toc-num { background: #c9a227; color: #0f2942; }
.toc-main { flex: 1; }
.toc-head { display: flex; align-items: baseline; gap: 8px; }
.toc-label { font-size: 7.5pt; font-weight: 700; letter-spacing: .14em; color: #a8861a; text-transform: uppercase; white-space: nowrap; }
.toc-name { font-size: 13pt; font-weight: 700; color: #0f2942; }
.toc-dots { flex: 1; border-bottom: 1.5px dotted #c3cbd9; transform: translateY(-4px); }
.toc-page { font-weight: 700; color: #0f2942; font-size: 12pt; }
.toc-subs { margin-top: 5px; display: grid; grid-template-columns: 1fr 1fr; column-gap: 26px; row-gap: 1px; font-size: 8.6pt; color: #3d4556; }
.toc-sub { display: flex; align-items: baseline; gap: 5px; padding: 1.5px 0; }
.toc-sub span::before { content: ''; display: inline-block; width: 5px; height: 5px; background: #c9a227; transform: rotate(45deg); margin: 0 7px 1px 0; }
.toc-sub i { flex: 1; border-bottom: 1px dotted #c3cbd9; transform: translateY(-3px); }
.toc-sub b { color: #0f2942; font-size: 8.6pt; min-width: 14px; text-align: right; }

/* developer page 1 */
.devpage { display: flex; background: #fff; }
.dev-side { width: 2.75in; background: linear-gradient(180deg, #0f2942, #12304f); color: #fff; padding: .55in .3in .4in; }
.dev-photo { border: 3px solid #c9a227; border-radius: 14px; overflow: hidden; height: 2.55in; margin-bottom: .18in; }
.dev-photo img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 18%; display: block; }
.dev-name { font-size: 15pt; font-weight: 700; color: #fff; line-height: 1.2; }
.dev-title { color: #f1d77a; font-weight: 700; font-size: 9pt; margin-top: 4px; }
.dev-former { color: #afc0d8; font-size: 8.5pt; }
.dev-contact { margin: .16in 0; padding: .1in 0; border-top: 1px solid rgba(255,255,255,.15); border-bottom: 1px solid rgba(255,255,255,.15); font-size: 8pt; color: #dce4f0; }
.dev-contact div { display: flex; gap: 7px; align-items: center; margin: 4px 0; }
.dev-contact svg { width: 13px; height: 13px; flex: 0 0 13px; }
.dev-skillg { font-size: 7pt; font-weight: 700; letter-spacing: .16em; color: #c9a227; text-transform: uppercase; margin: 9px 0 4px; }
.chips { display: flex; flex-wrap: wrap; gap: 3px; }
.chips span { background: rgba(255,255,255,.09); border: 1px solid rgba(255,255,255,.16); border-radius: 10px; padding: 1px 7px; font-size: 7.2pt; color: #e8eef7; }
.dev-main { flex: 1; padding: .55in .6in .4in .45in; font-size: 9.3pt; line-height: 1.5; }
.dev-h { font-size: 24pt; color: #0f2942; margin: 4px 0 0; }
.dev-h2 { font-size: 13pt; color: #c9a227; font-weight: 700; margin-bottom: 12px; }
.dev-quote { margin: 0 0 12px; padding: 10px 14px 10px 40px; background: #eef3fb; border-radius: 10px; font-style: italic; color: #0f2942; position: relative; font-size: 9.6pt; }
.dev-quote::before { content: '\\201C'; position: absolute; left: 10px; top: -4px; font: bold 34pt 'Times New Roman'; color: #c9a227; }
.dev-main p { margin: 0 0 7px; text-align: justify; }
.dev-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 8px; }
.dev-sec { font-size: 9.5pt; color: #0f2942; margin: 4px 0 6px; padding-bottom: 3px; border-bottom: 2px solid #c9a227; }
.timeline { border-left: 2px solid #c9a227; margin-left: 4px; padding-left: 12px; }
.tl { position: relative; margin-bottom: 6px; }
.tl::before { content: ''; position: absolute; left: -17.5px; top: 3px; width: 9px; height: 9px; border-radius: 50%; background: #0f2942; border: 2px solid #c9a227; }
.tl-when { font-size: 7.2pt; font-weight: 700; color: #a8861a; letter-spacing: .04em; }
.tl-pos { font-weight: 700; color: #0f2942; font-size: 8.8pt; }
.tl-org { font-size: 8.2pt; color: #5b6475; }
.edu-i { margin-bottom: 6px; padding-left: 9px; border-left: 3px solid #eef3fb; }
.edu-q { font-weight: 700; color: #0f2942; font-size: 8.6pt; line-height: 1.3; }
.edu-d { font-size: 8pt; color: #5b6475; }

/* developer page 2 */
.devpage2 { background: #fbfaf6; }
.msg-band { background: linear-gradient(120deg, #0f2942, #1b3a5c); color: #fff; padding: .5in .8in .35in; border-bottom: 5px solid #c9a227; }
.msg-band h1 { margin: 4px 0 0; font-size: 22pt; }
.msg-body { padding: .3in .8in 0; position: relative; font-size: 10pt; line-height: 1.55; }
.msg-mark { position: absolute; right: .55in; top: -.05in; font: bold 110pt/1 'Times New Roman'; color: rgba(201,162,39,.22); }
.msg-body p { margin: 0 0 8px; text-align: justify; }
.msg-body p.lead { padding-right: 1.1in; font-size: 12pt; font-weight: 700; color: #0f2942; font-style: italic; }
.msg-closing { margin: 10px 0 12px; font-weight: 700; color: #a8861a; font-size: 11pt; text-align: center; }
.msg-sign { display: flex; align-items: center; gap: 12px; justify-content: flex-end; margin-bottom: 14px; }
.msg-sign img { width: .6in; height: .6in; border-radius: 50%; object-fit: cover; object-position: 50% 12%; border: 2px solid #c9a227; }
.msg-sign b { display: block; color: #0f2942; font-size: 10pt; }
.msg-sign span { font-size: 8.5pt; color: #5b6475; }
.sig-line { width: 2in; border-top: 1px solid #0f2942; margin-bottom: 3px; }
.thanks { background: #fff; border: 1px solid #e8dfc2; border-left: 5px solid #c9a227; border-radius: 10px; padding: 10px 16px 4px; font-size: 9pt; }
.thanks-h { font-weight: 700; color: #0f2942; font-size: 10.5pt; margin-bottom: 4px; }
.motto { position: absolute; left: 0; right: 0; bottom: 0; background: #0f2942; color: #f1d77a; text-align: center; padding: .2in; font-size: 11.5pt; font-weight: 700; letter-spacing: .06em; border-top: 4px solid #c9a227; }

/* part dividers */
.divider { background: linear-gradient(150deg, #0f2942 0%, #163a60 70%, #1f4670 100%); color: #fff; }
.d-ring { position: absolute; width: 7in; height: 7in; border-radius: 50%; border: 60px solid rgba(201,162,39,.08); right: -2.4in; top: -1.8in; }
.d-ring.two { width: 4.5in; height: 4.5in; border-width: 2px; border-color: rgba(201,162,39,.35); right: -.6in; top: 4.6in; }
.d-wrap { position: absolute; left: .9in; right: 1in; top: 2.6in; }
.d-num { font-size: 120pt; font-weight: 700; line-height: 1; color: transparent; -webkit-text-stroke: 2px #c9a227; margin-bottom: 10px; }
.divider h1 { font-size: 32pt; margin: 6px 0 22px; line-height: 1.15; }
.d-subs { border-top: 2px solid #c9a227; padding-top: 14px; columns: 2; column-gap: 28px; font-size: 10pt; color: #dce4f0; }
.d-subs div { padding: 4px 0 4px 14px; position: relative; break-inside: avoid; }
.d-subs div::before { content: ''; position: absolute; left: 0; top: 10px; width: 6px; height: 6px; background: #c9a227; transform: rotate(45deg); }
.d-foot { position: absolute; bottom: .5in; left: .9in; font-size: 8pt; letter-spacing: .2em; color: #8fa3c0; text-transform: uppercase; }

/* contents legend + back cover */
.legend { margin-top: 10px; background: #0f2942; color: #dce4f0; border-radius: 14px; padding: 14px 18px; break-inside: avoid; }
.legend-h { color: #c9a227; font-weight: 700; letter-spacing: .16em; font-size: 8pt; text-transform: uppercase; margin-bottom: 10px; }
.legend-g { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; font-size: 8.6pt; }
.legend-g > div { display: flex; align-items: center; gap: 9px; }
.legend-g b { color: #fff; margin-right: 5px; }
.lg-step { flex: 0 0 22px; height: 22px; border-radius: 50%; background: #fff; color: #0f2942; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.lg-ico svg { width: 22px; height: 22px; display: block; }
.lg-bold { background: #c9a227; color: #0f2942; font-weight: 700; border-radius: 6px; padding: 1px 6px; }
.backc { background: radial-gradient(circle at 50% 45%, #1f4670 0%, #0f2942 55%, #0a1d31 100%); color: #fff; text-align: center; break-after: auto; }
.b-center { position: absolute; top: 2.6in; left: 1in; right: 1in; }
.b-title { font-size: 18pt; font-weight: 700; }
.b-motto { font-size: 14pt; color: #f1d77a; font-style: italic; margin-bottom: .45in; }
.b-help { border: 1px solid rgba(201,162,39,.5); border-radius: 14px; padding: 14px 18px; font-size: 9.5pt; color: #dce4f0; }
.b-help b { color: #fff; }
.b-links { display: flex; justify-content: center; align-items: center; gap: 7px; margin-top: 8px; color: #f1d77a; }
.b-links svg { width: 14px; height: 14px; }
.b-links span { margin-right: 14px; }
.b-foot { position: absolute; bottom: .55in; left: 0; right: 0; font-size: 8pt; letter-spacing: .18em; color: #8fa3c0; text-transform: uppercase; }

/* AI and automation highlights */
.pill { margin-left: 10px; font-size: 8pt; letter-spacing: .1em; border-radius: 20px; padding: 2px 10px; vertical-align: middle; }
.pill.ai { background: #c9a227; color: #0f2942; }
.pill.auto { background: #1b7a5a; color: #fff; }
.content h2.ai { border-left-color: #c9a227; }
.content h2.auto { border-left-color: #1b7a5a; }
.hl-lead { border-radius: 10px; padding: 10px 14px; }
.hl-lead.ai { background: #fbf6e6; border: 1px solid #efe3b8; }
.hl-lead.auto { background: #e9f6f0; border: 1px solid #bfe3d2; }
.cards.ai .card { border-top-color: #c9a227; background: linear-gradient(180deg, #fdf8e8, #fff 55%); }
.cards.auto .card { border-top-color: #1b7a5a; background: linear-gradient(180deg, #edf8f3, #fff 55%); }

/* content */
.marker { position: absolute; left: 0; top: 0; font-size: 1px; color: transparent; }
.content h2.numbered { border-left: 0; padding-left: 0; display: flex; align-items: center; gap: 10px; }
.h2n { flex: 0 0 30px; height: 30px; border-radius: 9px; background: #0f2942; color: #c9a227; font-size: 12pt; display: flex; align-items: center; justify-content: center; }
.cards { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; margin: 8px 0 16px; }
.card { background: #fff; border: 1px solid #e3e7ef; border-top: 4px solid #c9a227; border-radius: 10px; padding: 9px 12px 10px; break-inside: avoid; font-size: 9pt; line-height: 1.45; }
.cards.role .card { border-top-color: #0f2942; background: linear-gradient(180deg, #f5f8fd, #fff 60%); }
.cards.tabs .card { border-top-color: #1b3a5c; }
.card-t { font-weight: 700; color: #0f2942; font-size: 10pt; margin-bottom: 3px; display: flex; align-items: center; gap: 7px; }
.card-n { font-size: 7.5pt; background: #c9a227; color: #0f2942; border-radius: 6px; padding: 1px 5px; }
.card-d { color: #3d4556; }
.qa { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 8px 0 16px; }
.qa-i { border-radius: 12px; overflow: hidden; border: 1px solid #e3e7ef; break-inside: avoid; }
.qa-q { background: #0f2942; color: #fff; font-weight: 700; padding: 9px 12px; display: flex; gap: 8px; align-items: center; font-size: 9.6pt; }
.qa-q span { flex: 0 0 20px; height: 20px; border-radius: 50%; background: #c9a227; color: #0f2942; display: flex; align-items: center; justify-content: center; font-size: 10pt; }
.qa-a { padding: 9px 12px; font-size: 9.2pt; background: #fbfaf6; }
.content { break-after: page; }
.part-tag { font-size: 7.5pt; font-weight: 700; letter-spacing: .18em; text-transform: uppercase; color: #a8861a; border-bottom: 1px solid #e3e7ef; padding-bottom: 6px; margin-bottom: 10px; }
.content h2 { font-size: 15pt; color: #0f2942; margin: 20px 0 9px; padding-left: 12px; border-left: 5px solid #c9a227; line-height: 1.25; break-after: avoid; }
.content h3 { font-size: 11pt; color: #1b3a5c; margin: 14px 0 6px; break-after: avoid; }
.content p { margin: 0 0 8px; }
ul { list-style: none; padding-left: 4px; margin: 4px 0 10px; }
ul li { position: relative; padding-left: 18px; margin-bottom: 5px; }
ul li::before { content: ''; position: absolute; left: 2px; top: .55em; width: 6px; height: 6px; background: #c9a227; transform: rotate(45deg); }
ol { list-style: none; counter-reset: s; padding-left: 0; margin: 4px 0 10px; }
ol li { counter-increment: s; position: relative; padding-left: 30px; margin-bottom: 6px; min-height: 20px; }
ol li::before { content: counter(s); position: absolute; left: 0; top: 0; width: 20px; height: 20px; border-radius: 50%; background: #0f2942; color: #fff; font-size: 8.5pt; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.tip { display: flex; gap: 10px; background: #fbf6e6; border: 1px solid #efe3b8; border-radius: 10px; padding: 9px 12px; margin: 8px 0 14px; break-inside: avoid; font-size: 9.6pt; }
.tip svg { width: 20px; height: 20px; flex: 0 0 20px; margin-top: 1px; }
.tip b { display: block; font-size: 7.5pt; letter-spacing: .14em; text-transform: uppercase; color: #8a6d0b; }
.tip.caution { background: #fdecec; border-color: #f6c7c3; }
.tip.caution b { color: #b42318; }
table { width: 100%; border-collapse: separate; border-spacing: 0; margin: 6px 0 14px; font-size: 9.2pt; border: 1px solid #d5dce8; border-radius: 10px; overflow: hidden; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { padding: 7px 10px; text-align: left; vertical-align: top; border-bottom: 1px solid #e3e7ef; }
tbody tr:last-child td, tbody tr:last-child th { border-bottom: 0; }
thead th { background: #0f2942; color: #fff; font-size: 8.4pt; letter-spacing: .06em; text-transform: uppercase; }
tbody tr:nth-child(even) td { background: #f7f9fc; }
tbody td:first-child { font-weight: 700; color: #0f2942; }
table.plain tbody th { background: #eef3fb; color: #0f2942; }
table.plain tbody td:first-child { font-weight: 400; }
blockquote { margin: 10px 0 14px; padding: 12px 16px; background: #eef3fb; border-radius: 10px; font-style: italic; color: #0f2942; }
blockquote cite { display: block; text-align: right; font-style: normal; font-weight: 700; font-size: 8.5pt; color: #5b6475; margin-top: 4px; }
strong { color: #0f2942; }
`;

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Barangay Mandaug BIMS — User Guide</title><style>${css}</style></head>
<body>${cover}${toc}${dev1}${body}${back}</body></html>`;
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, html);
console.log('html', outFile);
