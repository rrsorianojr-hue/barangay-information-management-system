// Graphic organizer of BIMS features (SVG), used in the guide, the Help page and the letters' annex.
const NODES = [
  ['Records', ['Residents and households', 'Sitios and family heads', 'Barangay ID with QR code'], 'core'],
  ['Documents and Permits', ['Certificates, control numbers', 'E-signatures, online verify', 'Permits and renewals'], 'core'],
  ['Resident Portal', ['Online document requests', 'Status updates by text/email', 'Concerns and incident reports'], 'core'],
  ['Katarungang Pambarangay', ['Case records and hearings', 'KP Forms 7 to 25, auto-filled', 'Notices, summons, return'], 'core'],
  ['Text and Email', ['By sitio, sector, organization', 'Newsletter and scheduled', 'Inbox for replies'], 'core'],
  ['AI Assistant', ['Writes and fixes text', 'Drafts posts and reports', 'Ask Barangay AI (FAQ)'], 'ai'],
  ['Web Automation', ['Automatic notices', 'Auto-filled forms', 'Scheduled and offline sync'], 'auto'],
  ['Events and Services', ['QR attendance', 'Health registry', 'Supplies and equipment'], 'core'],
  ['Reports and Website', ['Reports and Excel export', 'Dashboard and profile', 'Public barangay website'], 'core'],
  ['Access and Security', ['Web, Android app, offline', 'Permissions per section', 'Audit log, RA 10173'], 'core'],
];

function organizerSvg() {
  const Wd = 1600, Ht = 1080, cx = 800, cy = 540, rx = 600, ry = 380, bw = 330, bh = 150;
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const pos = NODES.map((_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / NODES.length;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
  const color = { core: ['#0f2942', '#ffffff'], ai: ['#c9a227', '#0f2942'], auto: ['#1b7a5a', '#ffffff'] };
  const links = pos.map(([x, y]) => `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#c9a227" stroke-width="3" stroke-dasharray="2 9" stroke-linecap="round"/>`).join('');
  const nodes = NODES.map(([title, items, kind], i) => {
    const [x, y] = pos[i];
    const [bg, fg] = color[kind];
    const x0 = x - bw / 2, y0 = y - bh / 2;
    return `<g>
      <rect x="${x0 + 6}" y="${y0 + 8}" width="${bw}" height="${bh}" rx="18" fill="#0f2942" opacity=".10"/>
      <rect x="${x0}" y="${y0}" width="${bw}" height="${bh}" rx="18" fill="#ffffff" stroke="${bg}" stroke-width="3"/>
      <path d="M${x0} ${y0 + 18} a18 18 0 0 1 18 -18 h${bw - 36} a18 18 0 0 1 18 18 v28 h-${bw} z" fill="${bg}"/>
      <text x="${x}" y="${y0 + 33}" text-anchor="middle" font-family="Arial" font-weight="700" font-size="21" fill="${fg}">${esc(title)}</text>
      ${items.map((t, k) => `<circle cx="${x0 + 24}" cy="${y0 + 72 + k * 27}" r="4.5" fill="#c9a227"/><text x="${x0 + 38}" y="${y0 + 78 + k * 27}" font-family="Arial" font-size="17" fill="#25303f">${esc(t)}</text>`).join('')}
    </g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Wd} ${Ht}" width="${Wd}" height="${Ht}">
  <rect width="${Wd}" height="${Ht}" fill="#f7f9fc" rx="24"/>
  <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#d5dce8" stroke-width="2"/>
  ${links}
  <circle cx="${cx}" cy="${cy}" r="168" fill="#c9a227" opacity=".25"/>
  <circle cx="${cx}" cy="${cy}" r="150" fill="#0f2942" stroke="#c9a227" stroke-width="6"/>
  <text x="${cx}" y="${cy - 62}" text-anchor="middle" font-family="Arial" font-weight="700" font-size="16" letter-spacing="4" fill="#c9a227">BARANGAY MANDAUG</text>
  <text x="${cx}" y="${cy + 18}" text-anchor="middle" font-family="Arial" font-weight="700" font-size="64" fill="#ffffff">BIMS</text>
  <text x="${cx}" y="${cy + 52}" text-anchor="middle" font-family="Arial" font-size="15" fill="#dce4f0">Barangay Information</text>
  <text x="${cx}" y="${cy + 72}" text-anchor="middle" font-family="Arial" font-size="15" fill="#dce4f0">Management System</text>
  ${nodes}
  <g font-family="Arial" font-size="15" fill="#5b6475">
    <rect x="40" y="${Ht - 52}" width="18" height="18" rx="4" fill="#0f2942"/><text x="66" y="${Ht - 38}">Core features</text>
    <rect x="200" y="${Ht - 52}" width="18" height="18" rx="4" fill="#c9a227"/><text x="226" y="${Ht - 38}">Artificial intelligence</text>
    <rect x="410" y="${Ht - 52}" width="18" height="18" rx="4" fill="#1b7a5a"/><text x="436" y="${Ht - 38}">Web automation</text>
  </g>
</svg>`;
}

module.exports = { organizerSvg, NODES };
if (require.main === module) {
  const fs = require('fs');
  const path = require('path');
  const out = path.join(__dirname, 'build');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'organizer.svg'), organizerSvg());
  fs.writeFileSync(path.join(out, 'organizer.html'), `<!doctype html><html><body style="margin:0">${organizerSvg()}</body></html>`);
  console.log('written build/organizer.svg');
}
