// "Suggest what to write": a small panel under a box. The AI asks a few questions about what the
// box should say, then writes it from the answers (or suggests something if they are skipped).
// The result is shown for review; nothing goes into the box until "Use this" is clicked.
(function () {
  if (window.BimsAiGuide) return;
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const post = (url, body) => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
  }).then((r) => r.json()).catch(() => ({ ok: false, error: 'Could not reach the server.' }));

  function open(opts) {
    // One panel per box; clicking again closes it.
    const existing = opts.anchor.parentNode.querySelector(':scope > .bims-guide');
    if (existing) { existing.remove(); return; }
    const panel = document.createElement('div');
    panel.className = 'bims-guide border rounded p-2 mb-2';
    panel.style.cssText = 'background:#f5f9ff;border-color:#bfdbfe !important;font-size:14px';
    panel.innerHTML = '<div class="text-muted small"><i class="fa-solid fa-spinner fa-spin me-1"></i>Thinking of what to ask you...</div>';
    opts.anchor.insertAdjacentElement('afterend', panel);

    const ctx = opts.getContext ? opts.getContext() : {};
    const base = { section: opts.section, fieldLabel: opts.label, context: ctx };
    post('/ai/field-questions', base).then((q) => {
      if (!q.ok) { panel.innerHTML = `<div class="text-danger small">${esc(q.error)}</div>`; return; }
      const qs = q.questions && q.questions.length ? q.questions : ['What should this part say?'];
      panel.innerHTML = `
        <div class="small mb-1"><i class="fa-solid fa-wand-magic-sparkles text-primary me-1"></i><b>${esc(opts.label)}</b> &mdash; ${esc(q.intro || '')}</div>
        <div class="small text-muted mb-2">Answer what you can, in English, Tagalog or Bisaya. You may also skip and let the AI suggest.</div>
        <div class="mb-2" data-ai-lang-slot></div>
        ${qs.map((t, i) => `<label class="d-block small mb-1">${esc(t)}
          <input class="form-control form-control-sm bims-guide-a" data-q="${esc(t)}" placeholder="${esc((q.examples || [])[i] ? 'e.g. ' + q.examples[i] : '')}"></label>`).join('')}
        <div class="d-flex flex-wrap gap-2 mt-2">
          <button type="button" class="btn btn-sm btn-primary bims-guide-write"><i class="fa-solid fa-pen-nib me-1"></i>Write it for me</button>
          <button type="button" class="btn btn-sm btn-outline-primary bims-guide-skip">Just suggest something</button>
          <button type="button" class="btn btn-sm btn-link text-secondary bims-guide-close">Close</button>
        </div>
        <div class="bims-guide-out mt-2"></div>`;
      panel.querySelectorAll('[data-ai-lang-slot]').forEach((slot) => { if (window.BimsAiLang) slot.appendChild(window.BimsAiLang.control()); });
      const out = panel.querySelector('.bims-guide-out');
      const write = (withAnswers) => {
        const answers = withAnswers ? Array.from(panel.querySelectorAll('.bims-guide-a')).map((i) => ({ q: i.dataset.q, a: i.value })) : [];
        out.innerHTML = '<div class="text-muted small"><i class="fa-solid fa-spinner fa-spin me-1"></i>Writing...</div>';
        post('/ai/field-write', { ...base, answers, currentValue: opts.getCurrent ? opts.getCurrent() : '', long: !!opts.long, html: !!opts.html }).then((w) => {
          if (!w.ok) { out.innerHTML = `<div class="text-danger small">${esc(w.error)}</div>`; return; }
          out.innerHTML = `<div class="border rounded bg-white p-2 small bims-guide-preview" style="white-space:${opts.html ? 'normal' : 'pre-wrap'}">${opts.html ? w.text : esc(w.text)}</div>
            <div class="d-flex gap-2 mt-2">
              <button type="button" class="btn btn-sm btn-success bims-guide-use"><i class="fa-solid fa-check me-1"></i>Use this</button>
              <button type="button" class="btn btn-sm btn-outline-secondary bims-guide-again">Try again</button>
            </div>`;
          out.querySelector('.bims-guide-use').addEventListener('click', () => { opts.apply(w.text); panel.remove(); });
          out.querySelector('.bims-guide-again').addEventListener('click', () => write(withAnswers));
        });
      };
      panel.querySelector('.bims-guide-write').addEventListener('click', () => write(true));
      panel.querySelector('.bims-guide-skip').addEventListener('click', () => write(false));
      panel.querySelector('.bims-guide-close').addEventListener('click', () => panel.remove());
      const first = panel.querySelector('.bims-guide-a');
      if (first) first.focus();
    });
  }

  // What is already filled in on the form, so suggestions fit (title, category, etc.).
  function formContext(form, skipName) {
    const ctx = {};
    if (!form) return ctx;
    form.querySelectorAll('input[name], select[name], textarea[name]').forEach((el) => {
      if (el.name === skipName || ['hidden', 'password', 'file', 'checkbox', 'radio'].includes(el.type) || el.closest('.modal')) return;
      const v = el.tagName === 'SELECT' ? (el.selectedOptions[0] ? el.selectedOptions[0].textContent : '') : el.value;
      if (!v || !String(v).trim() || Object.keys(ctx).length >= 12) return;
      const lab = (el.id && form.querySelector(`label[for="${el.id}"]`)) || (el.closest('[class*="col-"], .mb-3') || {}).querySelector?.('label');
      ctx[(lab && lab.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)) || el.name] = String(v).replace(/<[^>]+>/g, ' ').slice(0, 300);
    });
    return ctx;
  }

  window.BimsAiGuide = { open, formContext };
})();
