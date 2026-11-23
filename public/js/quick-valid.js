// Quick "Valid until" choices next to a date box: 30 / 60 / 90 days, 6 months, 1 year, 2 or 3 years, or a custom date.
// Use: <input type="date" data-quick-valid [data-from="#issuedInputId"]>  (counted from that date, or today).
(function () {
  const CHOICES = [['', 'Quick choice…'], ['30d', '30 days'], ['60d', '60 days'], ['90d', '90 days'], ['6m', '6 months'], ['1y', '1 year'], ['2y', '2 years'], ['3y', '3 years'], ['custom', 'Custom date']];
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function add(base, code) {
    const d = new Date(base.getTime());
    const n = parseInt(code, 10);
    if (code.endsWith('d')) d.setDate(d.getDate() + n);
    else {
      const months = code.endsWith('y') ? n * 12 : n;
      const day = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + months);
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    }
    return d;
  }
  function setup(input) {
    if (input.dataset.quickReady) return;
    input.dataset.quickReady = '1';
    const sel = document.createElement('select');
    sel.className = 'form-select form-select-sm quick-valid';
    sel.style.width = 'auto';
    sel.setAttribute('aria-label', 'Quick valid-until choice');
    sel.innerHTML = CHOICES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    input.insertAdjacentElement('afterend', sel);
    sel.addEventListener('change', () => {
      if (!sel.value) return;
      if (sel.value === 'custom') { input.focus(); if (input.showPicker) try { input.showPicker(); } catch (e) { /* not allowed */ } return; }
      const from = input.dataset.from && document.querySelector(input.dataset.from);
      const base = from && /^\d{4}-\d{2}-\d{2}$/.test(from.value) ? new Date(from.value + 'T00:00:00') : new Date();
      input.value = iso(add(base, sel.value));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const noExp = input.form && input.form.querySelector('[name="no_expiry"]');
      if (noExp) noExp.checked = false;
    });
    input.addEventListener('input', (e) => { if (e.isTrusted) sel.value = 'custom'; });
  }
  const run = () => document.querySelectorAll('input[type="date"][data-quick-valid]').forEach(setup);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
  window.BimsQuickValid = { run };
})();
