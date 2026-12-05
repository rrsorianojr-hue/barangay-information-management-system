// Signature tool: draw with a finger / stylus / mouse, or upload a photo of a signature on paper.
// Uploaded photos are cleaned in the browser (no internet service needed): the paper background is made
// transparent, the ink is kept dark, and the picture is cropped to the signature. Result: a PNG (data URL).
// Use: BimsSignature.open({ title, onDone: (dataUrl) => ... })
(function () {
  const W = 1000; const H = 400;
  let modal; let els = {}; let state = {};

  function build() {
    const wrap = document.createElement('div');
    wrap.className = 'modal fade';
    wrap.tabIndex = -1;
    wrap.innerHTML = `
<div class="modal-dialog modal-lg modal-dialog-centered"><div class="modal-content">
  <div class="modal-header py-2"><h5 class="modal-title" data-s="title">Signature</h5><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
  <div class="modal-body">
    <ul class="nav nav-pills nav-fill mb-2 small">
      <li class="nav-item"><button type="button" class="nav-link active" data-s="tabDraw"><i class="fa-solid fa-signature me-1"></i>Draw</button></li>
      <li class="nav-item"><button type="button" class="nav-link" data-s="tabUpload"><i class="fa-solid fa-camera me-1"></i>Upload a photo</button></li>
    </ul>
    <div data-s="paneDraw">
      <div class="small text-muted mb-1">Sign inside the box with your finger, a stylus or the mouse.</div>
      <canvas data-s="pad" width="${W}" height="${H}" style="width:100%;aspect-ratio:3/1;border:1px dashed #94a3b8;border-radius:8px;background:#fff;touch-action:none;cursor:crosshair"></canvas>
      <div class="d-flex flex-wrap gap-2 mt-2 small align-items-center">
        <span>Ink:</span>
        <label class="form-check form-check-inline mb-0"><input class="form-check-input" type="radio" name="sigInk" value="#111827" checked> Black</label>
        <label class="form-check form-check-inline mb-0"><input class="form-check-input" type="radio" name="sigInk" value="#1e3a8a"> Blue</label>
        <span class="ms-auto"></span>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-s="undo"><i class="fa-solid fa-rotate-left me-1"></i>Undo</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-s="clear">Clear</button>
      </div>
    </div>
    <div data-s="paneUpload" hidden>
      <div class="small text-muted mb-1">Sign on plain white paper with a dark pen, then take a clear photo or scan. The background is removed automatically.</div>
      <div class="d-flex gap-2 mb-2"><input type="file" accept="image/*" capture="environment" class="form-control form-control-sm" data-s="file"><button type="button" class="btn btn-sm btn-outline-warning text-nowrap" data-s="cancelUpload" hidden>Cancel upload</button><button type="button" class="btn btn-sm btn-primary text-nowrap" data-s="uploadNow" hidden>Upload</button></div>
      <div class="row g-2 align-items-center small mb-2" data-s="tools" hidden>
        <div class="col-sm-7"><label class="form-label mb-0">Remove background: <span data-s="levelText"></span></label><input type="range" class="form-range" min="-60" max="60" value="0" data-s="level"></div>
        <div class="col-sm-5"><label class="form-check mb-0"><input class="form-check-input" type="checkbox" data-s="darken" checked> Make the ink solid dark</label></div>
      </div>
      <div style="background:repeating-conic-gradient(#e5e7eb 0% 25%, #fff 0% 50%) 50% / 16px 16px;border-radius:8px;min-height:120px" class="d-flex align-items-center justify-content-center p-2">
        <img data-s="preview" alt="" style="max-width:100%;max-height:220px" hidden><span class="text-muted small" data-s="noPreview">The cleaned signature appears here.</span>
      </div>
    </div>
    <div class="small text-danger mt-2" data-s="err"></div>
  </div>
  <div class="modal-footer py-2">
    <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Cancel</button>
    <button type="button" class="btn btn-primary btn-sm" data-s="use"><i class="fa-solid fa-check me-1"></i>Use this signature</button>
  </div>
</div></div>`;
    document.body.appendChild(wrap);
    wrap.querySelectorAll('[data-s]').forEach((el) => { els[el.dataset.s] = el; });
    modal = new bootstrap.Modal(wrap);
    setupPad();
    setupUpload();
    els.tabDraw.addEventListener('click', () => tab('draw'));
    els.tabUpload.addEventListener('click', () => tab('upload'));
    els.use.addEventListener('click', finish);
  }

  function tab(t) {
    state.tab = t;
    els.tabDraw.classList.toggle('active', t === 'draw');
    els.tabUpload.classList.toggle('active', t === 'upload');
    els.paneDraw.hidden = t !== 'draw';
    els.paneUpload.hidden = t !== 'upload';
    els.err.textContent = '';
  }

  // ---------- Draw ----------
  function setupPad() {
    const c = els.pad; const ctx = c.getContext('2d');
    let strokes = []; let cur = null;
    const pos = (e) => { const r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height), p: e.pressure || 0.5 }; };
    const ink = () => (document.querySelector('input[name="sigInk"]:checked') || {}).value || '#111827';
    function redraw() {
      ctx.clearRect(0, 0, W, H);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const s of strokes) {
        ctx.strokeStyle = s.color;
        for (let i = 1; i < s.pts.length; i++) {
          const a = s.pts[i - 1]; const b = s.pts[i];
          ctx.lineWidth = 2.2 + 3.2 * ((a.p + b.p) / 2);
          ctx.beginPath(); ctx.moveTo(a.x, a.y);
          const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
          ctx.quadraticCurveTo(a.x, a.y, mx, my); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
        if (s.pts.length === 1) { ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(s.pts[0].x, s.pts[0].y, 2.5, 0, 7); ctx.fill(); }
      }
    }
    c.addEventListener('pointerdown', (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); cur = { color: ink(), pts: [pos(e)] }; strokes.push(cur); redraw(); });
    c.addEventListener('pointermove', (e) => { if (!cur) return; cur.pts.push(pos(e)); redraw(); });
    const end = () => { cur = null; };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end); c.addEventListener('pointerleave', end);
    els.undo.addEventListener('click', () => { strokes.pop(); redraw(); });
    els.clear.addEventListener('click', () => { strokes = []; redraw(); });
    state.resetPad = () => { strokes = []; redraw(); };
    state.hasInk = () => strokes.some((s) => s.pts.length);
  }

  // ---------- Upload + background removal ----------
  function setupUpload() {
    els.file.addEventListener('change', () => {
      const f = els.file.files && els.file.files[0];
      if (!f) return;
      if (!/^image\//.test(f.type)) { els.err.textContent = 'Choose a photo (JPG or PNG).'; return; }
      const img = new Image();
      img.onload = () => { state.img = img; els.tools.hidden = false; if(els.cancelUpload) els.cancelUpload.hidden = false; if(els.uploadNow) els.uploadNow.hidden = false; processUpload(); URL.revokeObjectURL(img.src); };
      img.onerror = () => { els.err.textContent = 'That picture could not be opened.'; };
      img.src = URL.createObjectURL(f);
    });
    els.level.addEventListener('input', processUpload);
    els.darken.addEventListener('change', processUpload);
    if(els.cancelUpload)els.cancelUpload.addEventListener("click",()=>{state.img=null;state.uploadUrl=null;els.file.value="";els.preview.hidden=true;els.noPreview.hidden=false;els.tools.hidden=true;els.cancelUpload.hidden=true;if(els.uploadNow)els.uploadNow.hidden=true;els.err.textContent="";});if(els.uploadNow)els.uploadNow.addEventListener("click",()=>finish());
  }

  // Otsu's method: the brightness that best separates ink from paper.
  function otsu(hist, total) {
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0; let wB = 0; let best = 0; let thr = 180;
    for (let i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += i * hist[i];
      const mB = sumB / wB; const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = i; }
    }
    return thr;
  }

  function processUpload() {
    const img = state.img; if (!img) return;
    els.err.textContent = '';
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale)); const h = Math.max(1, Math.round(img.height * scale));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h); const px = data.data;
    // Brightness, evened out against uneven light: compare each pixel with the local paper brightness (blurred).
    const gray = new Float32Array(w * h);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) gray[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    const bg = boxBlur(gray, w, h, Math.max(8, Math.round(Math.min(w, h) / 12)));
    const norm = new Uint8ClampedArray(w * h); const hist = new Array(256).fill(0);
    for (let j = 0; j < gray.length; j++) { const v = Math.max(0, Math.min(255, 255 - (bg[j] - gray[j]) * 1.6)); norm[j] = v; hist[v | 0]++; }
    const t = Math.max(60, Math.min(245, otsu(hist, gray.length) + Number(els.level.value)));
    els.levelText.textContent = els.level.value > 0 ? 'more' : els.level.value < 0 ? 'less' : 'automatic';
    const soft = 28;
    let minX = w; let minY = h; let maxX = -1; let maxY = -1;
    for (let j = 0, i = 0; j < norm.length; j++, i += 4) {
      const v = norm[j];
      let a = v <= t - soft ? 255 : v >= t ? 0 : Math.round(255 * (t - v) / soft);
      if (a < 20) a = 0;
      if (a) {
        const x = j % w; const y = (j / w) | 0;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (els.darken.checked) {
          // keep the ink's own colour family (blue pen stays blue) but make it solid and dark
          const r = px[i]; const g = px[i + 1]; const b = px[i + 2];
          const blue = b > r + 18 && b > g + 8;
          px[i] = blue ? 30 : 17; px[i + 1] = blue ? 58 : 24; px[i + 2] = blue ? 138 : 39;
        }
      }
      px[i + 3] = a;
    }
    if (maxX < 0) { els.preview.hidden = true; els.noPreview.hidden = false; els.err.textContent = 'No signature found. Try a clearer photo, or move the slider to "less".'; state.uploadUrl = null; return; }
    ctx.putImageData(data, 0, 0);
    const pad = 12;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad); maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
    state.uploadUrl = cropTo(c, minX, minY, maxX - minX + 1, maxY - minY + 1);
    els.preview.src = state.uploadUrl; els.preview.hidden = false; els.noPreview.hidden = true;
  }

  function boxBlur(src, w, h, r) {
    // two-pass running-sum blur (fast enough for phone photos)
    const tmp = new Float32Array(w * h); const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let acc = 0; const row = y * w;
      for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / (2 * r + 1);
        acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return out;
  }

  // Crop and scale to at most 900 × 300, as a transparent PNG.
  function cropTo(src, x, y, w, h) {
    const s = Math.min(1, 900 / w, 300 / h);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    c.getContext('2d').drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  function drawnUrl() {
    const c = els.pad; const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, W, H).data;
    let minX = W; let minY = H; let maxX = -1; let maxY = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 10) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    if (maxX < 0) return null;
    const pad = 10;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad); maxX = Math.min(W - 1, maxX + pad); maxY = Math.min(H - 1, maxY + pad);
    return cropTo(c, minX, minY, maxX - minX + 1, maxY - minY + 1);
  }

  function finish() {
    const url = state.tab === 'upload' ? state.uploadUrl : (state.hasInk() ? drawnUrl() : null);
    if (!url) { els.err.textContent = state.tab === 'upload' ? 'Upload a photo of the signature first.' : 'Sign in the box first.'; return; }
    modal.hide();
    if (state.onDone) state.onDone(url);
  }

  function open({ title, onDone } = {}) {
    if (!window.bootstrap) { alert('Please wait for the page to finish loading.'); return; }
    if (!modal) build();
    state.onDone = onDone; state.img = null; state.uploadUrl = null;
    els.title.textContent = title || 'Signature';
    els.file.value = ''; els.preview.hidden = true; els.noPreview.hidden = false; els.tools.hidden = true; els.level.value = 0; if(els.cancelUpload)els.cancelUpload.hidden=true; if(els.uploadNow)els.uploadNow.hidden=true;
    state.resetPad();
    tab('draw');
    modal.show();
  }

  // Forms: <button data-signature-for="inputId" data-signature-title="..." data-signature-preview="imgId">
  // fills a hidden input with the PNG and (optionally) submits its form when data-signature-submit is set.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-signature-for]');
    if (!b) return;
    e.preventDefault();
    open({
      title: b.dataset.signatureTitle,
      onDone: (url) => {
        const input = document.getElementById(b.dataset.signatureFor);
        if (input) input.value = url;
        const prev = b.dataset.signaturePreview && document.getElementById(b.dataset.signaturePreview);
        if (prev) { prev.src = url; prev.hidden = false; }
        if (b.dataset.signatureSubmit !== undefined && input && input.form) input.form.submit();
      },
    });
  });

  window.BimsSignature = { open };
})();
