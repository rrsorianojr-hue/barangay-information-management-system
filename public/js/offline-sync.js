// IndexedDB Offline Storage, Auto-Sync, Offline Printing & Data Export Engine (Android, iOS & Laptop)
(function () {
  const DB_NAME = 'bims_offline_db';
  const STORES = { meta: 'key', sitios: 'id', households: 'id', residents: 'id', outbox: 'client_uuid' };
  let dbPromise = null;

  function createMissing(db) {
    Object.entries(STORES).forEach(([name, keyPath]) => {
      if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
    });
  }

  // Opens the offline database at whatever version this browser already has (an older
  // release may have saved a higher version number), and adds any missing stores.
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const first = indexedDB.open(DB_NAME);
      first.onupgradeneeded = (e) => createMissing(e.target.result);
      first.onerror = () => reject(first.error);
      first.onsuccess = () => {
        const db = first.result;
        const missing = Object.keys(STORES).some((n) => !db.objectStoreNames.contains(n));
        if (!missing) return resolve(db);
        const nextVersion = db.version + 1;
        db.close();
        const upgrade = indexedDB.open(DB_NAME, nextVersion);
        upgrade.onupgradeneeded = (e) => createMissing(e.target.result);
        upgrade.onsuccess = () => resolve(upgrade.result);
        upgrade.onerror = () => reject(upgrade.error);
      };
    });
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
  }

  async function idbGetAll(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(storeName, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDelete(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbReplaceAll(storeName, rows) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.clear();
      (rows || []).forEach((r) => store.put(r));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  function makeUUID() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'off-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function calcAge(birthdate) {
    if (!birthdate) return '';
    const m = String(birthdate).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    const today = new Date();
    let age = today.getFullYear() - Number(m[1]);
    const mo = today.getMonth() + 1 - Number(m[2]);
    if (mo < 0 || (mo === 0 && today.getDate() < Number(m[3]))) age--;
    return age >= 0 ? age : '';
  }

  function formatLongDate(d = new Date()) {
    return new Date(d).toLocaleDateString('en-PH', {
      year: 'numeric', month: 'long', day: 'numeric',
    });
  }

  function ordinalDay(day) {
    const j = day % 10, k = day % 100;
    if (j === 1 && k !== 11) return day + 'st';
    if (j === 2 && k !== 12) return day + 'nd';
    if (j === 3 && k !== 13) return day + 'rd';
    return day + 'th';
  }

  const BUILTIN_TEMPLATES = [
    {
      id: 'builtin_clearance',
      name: 'Barangay Clearance',
      fee: 50,
      body: `<p style="text-indent:2em;"><strong>TO WHOM IT MAY CONCERN:</strong></p>
<p style="text-indent:2em;">This is to certify that <strong>{{full_name}}</strong>, {{age}} years old, {{civil_status}}, Filipino citizen, is a bonafide resident of {{sitio_line}}, Barangay {{barangay}}, {{municipality}}, {{province}}.</p>
<p style="text-indent:2em;">Based on records kept in this office, the above-named person is known to be of good moral character, law-abiding citizen, and has <strong>no derogatory record</strong> on file as of this date.</p>
<p style="text-indent:2em;">This clearance is issued upon the request of the interested party for <strong>{{purpose}}</strong>.</p>
<p style="text-indent:2em;">Issued this <strong>{{day_ordinal}}</strong> day of <strong>{{month_year}}</strong> at Barangay {{barangay}}, {{municipality}}, {{province}}, Philippines.</p>`,
    },
    {
      id: 'builtin_indigency',
      name: 'Certificate of Indigency',
      fee: 0,
      body: `<p style="text-indent:2em;"><strong>TO WHOM IT MAY CONCERN:</strong></p>
<p style="text-indent:2em;">This is to certify that <strong>{{full_name}}</strong>, {{age}} years old, {{civil_status}}, Filipino citizen, is a permanent resident of {{sitio_line}}, Barangay {{barangay}}, {{municipality}}, {{province}}.</p>
<p style="text-indent:2em;">This further certifies that the above-named person belongs to an <strong>indigent family</strong> in this Barangay whose combined household income is barely sufficient to meet daily subsistence needs.</p>
<p style="text-indent:2em;">This certification is issued upon request for <strong>{{purpose}}</strong>.</p>
<p style="text-indent:2em;">Issued this <strong>{{day_ordinal}}</strong> day of <strong>{{month_year}}</strong> at Barangay {{barangay}}, {{municipality}}, {{province}}, Philippines.</p>`,
    },
    {
      id: 'builtin_residency',
      name: 'Certificate of Residency',
      fee: 50,
      body: `<p style="text-indent:2em;"><strong>TO WHOM IT MAY CONCERN:</strong></p>
<p style="text-indent:2em;">This is to certify that <strong>{{full_name}}</strong>, {{age}} years old, {{civil_status}}, Filipino citizen, is a bonafide and permanent resident of {{sitio_line}}, Barangay {{barangay}}, {{municipality}}, {{province}}.</p>
<p style="text-indent:2em;">This certification is issued upon the request of the above-named person for <strong>{{purpose}}</strong>.</p>
<p style="text-indent:2em;">Issued this <strong>{{day_ordinal}}</strong> day of <strong>{{month_year}}</strong> at Barangay {{barangay}}, {{municipality}}, {{province}}, Philippines.</p>`,
    },
  ];

  function buildLetterheadHTML(lh, barangayInfo = {}) {
    if (!lh || lh.mode === 'delete' || lh.mode === 'hide') return '';
    const fontMap = {
      serif: '"Times New Roman", Times, Georgia, serif',
      sans: 'Arial, Helvetica, sans-serif',
      calibri: 'Calibri, "Segoe UI", Tahoma, sans-serif',
      mono: '"Courier New", Courier, monospace',
    };
    const lines = (lh.lines && lh.lines.length) ? lh.lines : [
      { text: 'Republic of the Philippines', font: 'serif', size: '11', bold: false },
      { text: [barangayInfo.province ? 'Province of ' + barangayInfo.province : '', barangayInfo.municipality ? 'Municipality of ' + barangayInfo.municipality : ''].filter(Boolean).join(' · '), font: 'serif', size: '11' },
      { text: barangayInfo.name ? 'BARANGAY ' + barangayInfo.name.toUpperCase() : 'BARANGAY HALL', font: 'serif', size: '14', bold: true, upper: true },
    ];

    const renderLogos = (arr) => (arr || []).map((l) =>
      `<img src="${l.src}" style="height:${Number(l.size) || 64}px;width:auto;object-fit:contain;" alt="">`
    ).join('');

    const linesHtml = lines.map((l) => {
      const txt = l.upper ? String(l.text || '').toUpperCase() : String(l.text || '');
      return `<div style="font-family:${fontMap[l.font] || fontMap.serif};font-size:${Number(l.size) || 11}pt;font-weight:${l.bold ? 'bold' : 'normal'};font-style:${l.italic ? 'italic' : 'normal'};line-height:1.25;">${esc(txt)}</div>`;
    }).join('');

    const borderCss = lh.border === 'none'
      ? 'none'
      : lh.border === 'double'
        ? '3px double #000'
        : lh.border === 'thin'
          ? '1px solid #000'
          : '2px solid #000';

    if (lh.logo_layout === 'center') {
      return `<div style="text-align:${lh.align || 'center'};border-bottom:${borderCss};padding-bottom:10px;margin-bottom:${Number(lh.margin_bottom) || 14}px;">
        <div style="display:flex;justify-content:center;gap:12px;margin-bottom:6px;">${renderLogos(lh.centerLogos)}</div>
        ${linesHtml}
      </div>`;
    }

    return `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:${borderCss};padding-bottom:10px;margin-bottom:${Number(lh.margin_bottom) || 14}px;">
      <div style="display:flex;align-items:center;gap:8px;min-width:68px;">${renderLogos(lh.leftLogos)}</div>
      <div style="flex:1;text-align:${lh.align || 'center'};">${linesHtml}</div>
      <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:68px;">${renderLogos(lh.rightLogos)}</div>
    </div>`;
  }

  // Matches your BIMS Print Margin Controls & Master Excel/CSV Exporter toolbar
  function buildPrintShellHTML({ title, bodyHtml, printedBy, barangayName }) {
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body {
    margin: 0;
    padding: 0;
    background: #e2e8f0;
    font-family: "Times New Roman", Times, Georgia, serif;
    color: #000;
  }
  #bims-margin-bar {
    position: sticky;
    top: 0;
    z-index: 99999;
    background: #0f172a;
    color: #f8fafc;
    padding: 10px 16px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    font-size: 13px;
    border-bottom: 1px solid #334155;
  }
  #bims-margin-bar label { display: inline-flex; align-items: center; gap: 4px; color: #e2e8f0; }
  #bims-margin-bar select, #bims-margin-bar input {
    background: #1e293b; color: #fff; border: 1px solid #475569; border-radius: 4px; padding: 4px 6px; font-size: 13px;
  }
  #bims-margin-bar input { width: 58px; }
  #bims-margin-bar button {
    border: none; border-radius: 4px; padding: 6px 12px; font-size: 13px; font-weight: 600; cursor: pointer;
  }
  #bims-margin-print { background: #2563eb; color: #fff; margin-left: auto; }
  #bims-margin-close { background: #475569; color: #fff; }
  .sheet {
    max-width: 8.5in;
    min-height: 11in;
    margin: 18px auto;
    background: #fff;
    padding: 0.75in;
    box-sizing: border-box;
    box-shadow: 0 4px 18px rgba(0,0,0,0.18);
  }
  .doc-title {
    text-align: center;
    font-size: 16pt;
    font-weight: bold;
    letter-spacing: 1px;
    text-transform: uppercase;
    margin: 14px 0 18px 0;
    text-decoration: underline;
  }
  .doc-body {
    font-size: 12pt;
    line-height: 1.65;
    text-align: justify;
  }
  .sig-grid {
    display: flex;
    justify-content: space-between;
    gap: 24px;
    margin-top: 44px;
  }
  .sig-box {
    flex: 1;
    text-align: center;
  }
  .sig-name {
    font-weight: bold;
    padding-top: 30px;
    border-bottom: 1px solid #000;
    line-height: 1.2;
  }
  .sig-pos {
    padding-top: 2px;
    margin-bottom: 8px;
  }
  .sig-line {
    border-top: 1px solid #000;
    margin-top: 38px;
    padding-top: 4px;
    font-weight: bold;
    text-transform: uppercase;
  }
  .meta-foot {
    margin-top: 32px;
    padding-top: 8px;
    border-top: 1px dashed #94a3b8;
    font-family: system-ui, sans-serif;
    font-size: 9pt;
    color: #475569;
    display: flex;
    justify-content: space-between;
  }
  table.report-tbl {
    width: 100%;
    border-collapse: collapse;
    font-family: Arial, sans-serif;
    font-size: 9.5pt;
  }
  table.report-tbl th, table.report-tbl td {
    border: 1px solid #334155;
    padding: 5px 7px;
    text-align: left;
  }
  table.report-tbl th {
    background: #1e3a5f;
    color: #fff;
  }
  @media print {
    body { background: #fff; }
    #bims-margin-bar { display: none !important; }
    .sheet {
      max-width: none;
      margin: 0;
      padding: 0;
      box-shadow: none;
    }
  }
</style>
<style id="bims-page-style">@page { margin: 0.75in; }</style>
</head>
<body>
<div id="bims-margin-bar">
  <label><strong>Margins:</strong>
    <select id="mPreset">
      <option value="0.75" selected>Moderate (0.75 in)</option>
      <option value="1.0">Normal (1.0 in)</option>
      <option value="0.5">Narrow (0.5 in)</option>
      <option value="0.25">Minimal (0.25 in)</option>
    </select>
  </label>
  <label>Top <input type="number" id="mTop" value="0.75" step="0.05">in</label>
  <label>Side <input type="number" id="mSide" value="0.75" step="0.05">in</label>
  <button type="button" id="bims-margin-print" onclick="window.print()">Print / Save PDF</button>
  <button type="button" id="bims-margin-close" onclick="window.close()">Close</button>
</div>
<div class="sheet">
  ${bodyHtml}
  <div class="meta-foot">
    <span>Offline Field Print · Barangay ${esc(barangayName || '')} IMS</span>
    <span>Printed ${esc(new Date().toLocaleString())} by ${esc(printedBy || 'Staff')}</span>
  </div>
</div>
<script>
  function updateMargins() {
    const t = document.getElementById('mTop').value || 0.75;
    const s = document.getElementById('mSide').value || 0.75;
    document.getElementById('bims-page-style').textContent = '@page { margin: ' + t + 'in ' + s + 'in; }';
  }
  document.getElementById('mPreset').addEventListener('change', function() {
    document.getElementById('mTop').value = this.value;
    document.getElementById('mSide').value = this.value;
    updateMargins();
  });
  document.getElementById('mTop').addEventListener('input', updateMargins);
  document.getElementById('mSide').addEventListener('input', updateMargins);
</script>
</body>
</html>`;
  }

  let syncInProgress = false;

  const BimsOffline = {
    async downloadResources() {
      if (!navigator.onLine) {
        throw new Error('You must be online first to download barangay resources.');
      }

      let res;
      try {
        res = await fetch('/api/offline/bootstrap', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Accept': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
        });
      } catch (networkErr) {
        throw new Error('Cannot reach the Barangay server. Check your Wi-Fi/mobile data or server IP.');
      }

      const contentType = res.headers.get('content-type') || '';
      if (res.status === 401 || res.status === 403 || res.redirected || !contentType.includes('application/json')) {
        throw new Error('Your login session expired. Please <a href="/login" class="alert-link">sign in again</a> while online, then click Download Offline Data.');
      }

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Server error (${res.status}) while downloading offline resources.`);
      }

      await idbReplaceAll('sitios', data.sitios || []);
      await idbReplaceAll('households', data.households || []);
      await idbReplaceAll('residents', data.residents || []);
      await idbPut('meta', {
        key: 'bootstrap_info',
        downloaded_at: data.downloaded_at || new Date().toISOString(),
        barangay: data.barangay || {},
        letterhead: data.letterhead || null,
        templates: data.templates || [],
        events: data.events || [],
        org_categories: data.org_categories || [],
        relationships: data.relationships || [],
        sms_ready: !!data.sms_ready,
        can_message: data.can_message !== false,
        user: data.user || {},
        custom_fields: data.custom_fields || [],
        counts: {
          sitios: (data.sitios || []).length,
          households: (data.households || []).length,
          residents: (data.residents || []).length,
        },
      });

      if ('caches' in window) {
        try {
          const cache = await caches.open('bims-offline-v10');
          await cache.add('/offline-app');
          await cache.add('/events/scan').catch(() => {});
          await cache.add('https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js').catch(() => {});
        } catch (e) { /* ignore */ }
      }

      window.dispatchEvent(new CustomEvent('bims-offline-updated'));
      return data;
    },

    async getBootstrapInfo() {
      return idbGet('meta', 'bootstrap_info');
    },

    async getSitios() {
      return idbGetAll('sitios');
    },

    async getHouseholds() {
      return idbGetAll('households');
    },

    async getResidents() {
      return idbGetAll('residents');
    },

    async getOutbox() {
      const items = await idbGetAll('outbox');
      return items.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
    },

    async getTemplates() {
      const info = await this.getBootstrapInfo();
      const serverTpls = (info && Array.isArray(info.templates)) ? info.templates : [];
      return serverTpls.length ? serverTpls : BUILTIN_TEMPLATES;
    },

    // OFFLINE CERTIFICATE GENERATOR & PRINT WINDOW
    async printOfflineCertificate({ residentId, templateId, purpose, orNo, fee, controlNo }) {
      const info = (await this.getBootstrapInfo()) || {};
      if (!info.user || info.user.role !== 'admin') throw new Error('Only administrators can issue and print certificates offline.');
      const residents = await this.getResidents();
      const sitios = await this.getSitios();
      const templates = await this.getTemplates();

      const resident = residents.find((r) => String(r.id) === String(residentId));
      if (!resident) throw new Error('Please select a resident first.');

      const tpl = templates.find((t) => String(t.id) === String(templateId)) || templates[0] || BUILTIN_TEMPLATES[0];
      const sitioObj = sitios.find((s) => String(s.id) === String(resident.sitio_id));
      const barangay = info.barangay || {};

      const now = new Date();
      const fullNameStr = [resident.first_name, resident.middle_name, resident.last_name, resident.suffix].filter(Boolean).join(' ');
      const sitioLine = [resident.address, sitioObj ? 'Sitio ' + sitioObj.name : ''].filter(Boolean).join(', ') || 'this Barangay';
      const generatedCtrlNo = controlNo || `OFF-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;

      // The same values the online certificate uses, so a template prints the same way offline.
      const vars = {
        full_name: esc(fullNameStr),
        first_name: esc(resident.first_name || ''),
        last_name: esc(resident.last_name || ''),
        age: esc(calcAge(resident.birthdate) || ''),
        sex: esc(resident.sex || ''),
        civil_status: esc(resident.civil_status || ''),
        citizenship: esc(resident.citizenship || ''),
        occupation: esc(resident.occupation || ''),
        address: esc(sitioLine),
        purok: esc(resident.purok || ''),
        captain: esc(barangay.captain_name || barangay.captain || ''),
        secretary: esc(barangay.secretary || ''),
        treasurer: esc(barangay.treasurer || ''),
        ctc_no: '',
        sitio: esc(sitioObj ? sitioObj.name : ''),
        sitio_line: esc(sitioLine),
        purpose: esc(purpose || 'Whatever legal purpose it may serve'),
        barangay: esc(barangay.name || ''),
        municipality: esc(barangay.municipality || ''),
        province: esc(barangay.province || ''),
        date_issued: esc(formatLongDate(now)),
        day_ordinal: esc(ordinalDay(now.getDate())),
        month_year: esc(now.toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })),
        control_no: esc(generatedCtrlNo),
        or_no: esc(orNo || 'N/A'),
        fee: esc(fee != null ? fee : (tpl.fee || 0)),
      };

      const filledBody = String(tpl.body || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in vars ? vars[k] : m));
      const lhHtml = buildLetterheadHTML(info.letterhead, barangay);

      const captainName = barangay.captain || 'HON. PUNONG BARANGAY';
      const secretaryName = barangay.secretary || '';

      const html = buildPrintShellHTML({
        title: `${tpl.name} - ${fullNameStr}`,
        printedBy: info.user && info.user.username,
        barangayName: barangay.name,
        bodyHtml: `
          ${lhHtml}
          <div style="text-align:right;font-family:Arial,sans-serif;font-size:9.5pt;">Control No.: <strong>${esc(generatedCtrlNo)}</strong></div>
          <div class="doc-title">${esc(tpl.title || tpl.name)}</div>
          <div class="doc-body">${filledBody}</div>
          <div class="sig-grid">
            <div class="sig-box" style="text-align:left;font-size:10pt;">
              <div>_________________________</div>
              <div>Applicant's Signature / Thumbmark</div>
              <div style="margin-top:12px;">OR No.: <strong>${esc(orNo || '—')}</strong></div>
              <div>Amount Paid: <strong>₱${esc(fee != null ? fee : (tpl.fee || 0))}</strong></div>
              <div>Date Issued: <strong>${esc(formatLongDate(now))}</strong></div>
            </div>
            <div class="sig-box">
              ${(Array.isArray(tpl.signatories) && tpl.signatories.length
                ? tpl.signatories
                : [{ name: captainName, position: 'Punong Barangay' }].concat(secretaryName ? [{ name: secretaryName, position: 'Barangay Secretary' }] : []))
                .map((sg) => `<div class="sig-name">${esc(String(sg.name || '').toUpperCase())}</div><div class="sig-pos">${esc(sg.position || '')}</div>`).join('')}
            </div>
          </div>
        `,
      });

      // Log issued certificate into outbox so it syncs to server documents table when back online
      await this.enqueue('document_log', `Cert: ${tpl.name} — ${fullNameStr}`, {
        resident_id: typeof resident.id === 'number' ? resident.id : null,
        resident_name: fullNameStr,
        doc_type: tpl.name,
        purpose: purpose || 'General Purpose',
        control_no: generatedCtrlNo,
        or_no: orNo || '',
        fee: fee != null ? fee : (tpl.fee || 0),
      });

      const win = window.open('', '_blank');
      if (!win) throw new Error('Pop-up blocked. Please allow pop-ups on this browser to print.');
      win.document.open();
      win.document.write(html);
      win.document.close();
    },

    // OFFLINE RESIDENT MASTERLIST PRINT WINDOW
    async printOfflineMasterlist({ sitioId = '', query = '', title = 'Barangay Resident Masterlist' } = {}) {
      const info = (await this.getBootstrapInfo()) || {};
      const residents = await this.getResidents();
      const sitios = await this.getSitios();
      const households = await this.getHouseholds();
      const sitioMap = Object.fromEntries(sitios.map((s) => [String(s.id), s.name]));
      const hhMap = Object.fromEntries(households.map((h) => [String(h.id), h.household_no]));

      const q = String(query || '').trim().toLowerCase();
      const filtered = residents.filter((r) => {
        if (sitioId && String(r.sitio_id) !== String(sitioId)) return false;
        if (!q) return true;
        return `${r.first_name || ''} ${r.middle_name || ''} ${r.last_name || ''} ${r.address || ''}`.toLowerCase().includes(q);
      });

      const barangay = info.barangay || {};
      const lhHtml = buildLetterheadHTML(info.letterhead, barangay);
      const rowsHtml = filtered.map((r, i) => `
        <tr>
          <td style="text-align:center;">${i + 1}</td>
          <td>${esc(hhMap[String(r.household_id)] || '—')}</td>
          <td><strong>${esc(r.last_name)}, ${esc(r.first_name)} ${esc(r.middle_name || '')} ${esc(r.suffix || '')}</strong></td>
          <td style="text-align:center;">${esc(r.sex || '—')}</td>
          <td style="text-align:center;">${esc(calcAge(r.birthdate) || '—')}</td>
          <td>${esc(r.civil_status || '—')}</td>
          <td>${esc(sitioMap[String(r.sitio_id)] || '—')}</td>
          <td>${esc(r.address || '—')}</td>
          <td>${[r.voter ? 'Voter' : '', r.is_pwd ? 'PWD' : '', r.is_4ps ? '4Ps' : ''].filter(Boolean).join(', ') || '—'}</td>
        </tr>
      `).join('');

      const html = buildPrintShellHTML({
        title,
        printedBy: info.user && info.user.username,
        barangayName: barangay.name,
        bodyHtml: `
          ${lhHtml}
          <div class="doc-title" style="text-decoration:none;margin-bottom:4px;">${esc(title)}</div>
          <div style="text-align:center;font-family:Arial,sans-serif;font-size:10pt;margin-bottom:14px;">
            ${sitioId ? 'Sitio: ' + esc(sitioMap[String(sitioId)] || '') + ' · ' : ''}Total Records: <strong>${filtered.length}</strong> · As of ${esc(formatLongDate())}
          </div>
          <table class="report-tbl">
            <thead>
              <tr>
                <th>#</th>
                <th>HH No.</th>
                <th>Full Name</th>
                <th>Sex</th>
                <th>Age</th>
                <th>Civil Status</th>
                <th>Sitio</th>
                <th>Address</th>
                <th>Sectors</th>
              </tr>
            </thead>
            <tbody>${rowsHtml || '<tr><td colspan="9" style="text-align:center;">No records found.</td></tr>'}</tbody>
          </table>
        `,
      });

      const win = window.open('', '_blank');
      if (!win) throw new Error('Pop-up blocked. Please allow pop-ups on this browser to print.');
      win.document.open();
      win.document.write(html);
      win.document.close();
    },

    // OFFLINE CSV / EXCEL-COMPATIBLE DATA EXPORTER
    async exportOfflineCSV(dataset = 'residents', { sitioId = '', query = '' } = {}) {
      const info = (await this.getBootstrapInfo()) || {};
      const sitios = await this.getSitios();
      const households = await this.getHouseholds();
      const sitioMap = Object.fromEntries(sitios.map((s) => [String(s.id), s.name]));
      const hhMap = Object.fromEntries(households.map((h) => [String(h.id), h.household_no]));

      let headers = [];
      let rows = [];
      let filename = `Barangay_${(info.barangay && info.barangay.name) || 'Offline'}_${dataset}_${new Date().toISOString().slice(0, 10)}.csv`;

      if (dataset === 'residents') {
        const all = await this.getResidents();
        const q = String(query || '').trim().toLowerCase();
        const filtered = all.filter((r) => {
          if (sitioId && String(r.sitio_id) !== String(sitioId)) return false;
          if (!q) return true;
          return `${r.first_name || ''} ${r.middle_name || ''} ${r.last_name || ''} ${r.address || ''}`.toLowerCase().includes(q);
        });
        headers = ['Household No', 'Last Name', 'First Name', 'Middle Name', 'Suffix', 'Birthdate', 'Age', 'Sex', 'Civil Status', 'Occupation', 'Phone', 'Sitio', 'Address', 'Registered Voter', 'PWD', '4Ps', 'Sync Status'];
        rows = filtered.map((r) => [
          hhMap[String(r.household_id)] || '',
          r.last_name || '',
          r.first_name || '',
          r.middle_name || '',
          r.suffix || '',
          r.birthdate ? String(r.birthdate).slice(0, 10) : '',
          calcAge(r.birthdate),
          r.sex || '',
          r.civil_status || '',
          r.occupation || '',
          r.phone || '',
          sitioMap[String(r.sitio_id)] || '',
          r.address || '',
          r.voter ? 'Yes' : 'No',
          r.is_pwd ? 'Yes' : 'No',
          r.is_4ps ? 'Yes' : 'No',
          r._pending_sync ? 'Pending Sync' : 'Synced',
        ]);
      } else if (dataset === 'households') {
        headers = ['Household No', 'Sitio', 'Purok', 'Address'];
        rows = households.map((h) => [
          h.household_no || '',
          sitioMap[String(h.sitio_id)] || '',
          h.purok || '',
          h.address || '',
        ]);
      } else if (dataset === 'outbox') {
        const outbox = await this.getOutbox();
        headers = ['Record Type', 'Summary', 'Encoded At', 'Status', 'Error', 'Payload JSON'];
        rows = outbox.map((o) => [
          o.type,
          o.label,
          o.created_at,
          o.status,
          o.error || '',
          JSON.stringify(o.payload || {}),
        ]);
      }

      const csvLines = [headers, ...rows].map((row) =>
        row.map((val) => '"' + String(val ?? '').replace(/"/g, '""') + '"').join(',')
      );
      const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename.replace(/\s+/g, '_');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      return rows.length;
    },

    async enqueue(type, label, payload) {
      if (type === 'resident_update' && payload.id) {
        const resident = await idbGet('residents', Number(payload.id));
        payload = { ...payload, revision: resident?.revision };
      }
      const item = {
        client_uuid: makeUUID(),
        type,
        label,
        payload,
        created_at: new Date().toISOString(),
        status: 'pending',
        error: null,
      };
      await idbPut('outbox', item);

      if (type === 'resident_create') {
        const localResidents = await idbGetAll('residents');
        localResidents.unshift({
          id: 'local-' + item.client_uuid,
          ...payload,
          status: 'active',
          _pending_sync: true,
        });
        await idbReplaceAll('residents', localResidents);
      } else if (type === 'resident_update' && payload.id) {
        const existing = await idbGet('residents', Number(payload.id)) || await idbGet('residents', payload.id);
        if (existing) {
          await idbPut('residents', { ...existing, ...payload, _pending_sync: true });
        }
      }

      window.dispatchEvent(new CustomEvent('bims-offline-updated'));

      if (navigator.onLine) {
        this.syncNow().catch(() => {});
      }
      return item;
    },

    async removeOutboxItem(uuid) {
      await idbDelete('outbox', uuid);
      window.dispatchEvent(new CustomEvent('bims-offline-updated'));
    },

    async syncNow() {
      if (syncInProgress || !navigator.onLine) return { synced: 0, failed: 0 };
      const outbox = await this.getOutbox();
      if (!outbox.length) return { synced: 0, failed: 0 };

      syncInProgress = true;
      window.dispatchEvent(new CustomEvent('bims-sync-state', { detail: { syncing: true } }));

      let synced = 0;
      let failed = 0;

      try {
        const res = await fetch('/api/offline/sync', {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ items: outbox }),
        });

        const contentType = res.headers.get('content-type') || '';
        if (res.status === 401 || res.status === 403 || res.redirected || !contentType.includes('application/json')) {
          throw new Error('Session expired. Please sign in again while online to sync your queued records.');
        }

        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Sync failed.');
        }

        for (const r of (data.results || [])) {
          if (r.ok) {
            await idbDelete('outbox', r.client_uuid);
            synced++;
          } else {
            const orig = outbox.find((x) => x.client_uuid === r.client_uuid);
            if (orig) {
              orig.status = 'error';
              orig.error = r.error || 'Server rejected record';
              await idbPut('outbox', orig);
            }
            failed++;
          }
        }

        // Attendance scans don't change residents, so skip the full re-download for them (keeps scanning fast).
        const changedRecords = outbox.some((x) => x.type !== 'attendance' && (data.results || []).some((r) => r.ok && r.client_uuid === x.client_uuid));
        if (synced > 0 && changedRecords) {
          await this.downloadResources().catch(() => {});
        }
      } finally {
        syncInProgress = false;
        window.dispatchEvent(new CustomEvent('bims-sync-state', { detail: { syncing: false, synced, failed } }));
        window.dispatchEvent(new CustomEvent('bims-offline-updated'));
      }

      return { synced, failed };
    },
  };

  window.BimsOffline = BimsOffline;

  window.addEventListener('online', () => {
    BimsOffline.syncNow().catch(() => {});
  });

  setInterval(() => {
    if (navigator.onLine) BimsOffline.syncNow().catch(() => {});
  }, 30000);
})();