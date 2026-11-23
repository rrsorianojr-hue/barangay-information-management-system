// Print-time choice: print the saved signatures, or leave the lines blank to sign by hand after printing.
// Two switches when both kinds are on the page: officials' signatures, and the resident's own (applicant /
// bearer). The space stays the same, so a hand signature fits. Remembered on this device; ?esign=0 starts off.
(function () {
  const KINDS = { official: "Officials' signatures", person: "Resident's signature" };
  const imgs = (k) => Array.from(document.querySelectorAll(`img[data-esig="${k}"]`));
  function apply(k, on) { imgs(k).forEach((i) => { i.style.visibility = on ? '' : 'hidden'; }); }
  function init() {
    const present = Object.keys(KINDS).filter((k) => imgs(k).length);
    if (!present.length) return;
    const btn = Array.from(document.querySelectorAll('button[onclick*="window.print"]')).find((b) => b.closest('.no-print, .print-toolbar, .toolbar, .kp-toolbar, .id-toolbar') || true);
    const box = document.createElement('span');
    box.className = 'no-print d-inline-flex flex-wrap align-items-center gap-2 small bg-white text-dark border rounded px-2 py-1 me-1';
    box.setAttribute('data-esign-toggle', '');
    const startOff = new URLSearchParams(location.search).get('esign') === '0';
    box.innerHTML = '<i class="fa-solid fa-signature"></i>' + present.map((k) => {
      let on = !startOff;
      try { const v = localStorage.getItem('bims-esign-' + k); if (v !== null && !startOff) on = v === '1'; } catch (e) { /* private mode */ }
      apply(k, on);
      return `<label class="form-check form-check-inline mb-0" title="Untick to leave it blank and sign by hand after printing"><input class="form-check-input" type="checkbox" data-esign-kind="${k}" ${on ? 'checked' : ''}> ${KINDS[k]}</label>`;
    }).join('') + '<span class="text-muted d-none d-md-inline">(untick to sign by hand)</span>';
    if (btn) btn.insertAdjacentElement('beforebegin', box);
    else { box.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2000'; document.body.appendChild(box); }
    box.addEventListener('change', (e) => {
      const k = e.target.dataset.esignKind;
      if (!k) return;
      apply(k, e.target.checked);
      try { localStorage.setItem('bims-esign-' + k, e.target.checked ? '1' : '0'); } catch (err) { /* private mode */ }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
