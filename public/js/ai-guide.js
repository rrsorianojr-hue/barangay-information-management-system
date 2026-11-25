// "Suggest what to write" & "Suggest Edits / Simplify":
(function () {
  if (window.BimsAiGuide) return;
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const post = (url, body) => fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.json()).catch(() => ({ ok: false, error: 'Could not reach the server.' }));

  function open(opts) {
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

  function openSuggestEdits(opts) {
    const existing = opts.anchor.parentNode.querySelector(':scope > .bims-suggest-edits');
    if (existing) { existing.remove(); return; }

    const panel = document.createElement('div');
    panel.className = 'bims-suggest-edits border rounded p-3 mb-2 shadow-sm';
    panel.style.cssText = 'background:#f8fafc;border-color:#93c5fd !important;font-size:14px';
    panel.innerHTML = `
      <div class="d-flex justify-content-between align-items-center mb-2">
        <div class="fw-semibold text-primary"><i class="fa-solid fa-sparkles me-1"></i>AI Suggest Edits &amp; Document Simplifier</div>
        <button type="button" class="btn-close btn-sm bims-se-close" aria-label="Close"></button>
      </div>
      <div class="d-flex flex-wrap gap-1 mb-2">
        <button type="button" class="btn btn-sm btn-outline-primary bims-se-preset" data-mode="simplify"><i class="fa-solid fa-feather-pointed me-1"></i>Simplify for Residents</button>
        <button type="button" class="btn btn-sm btn-outline-secondary bims-se-preset" data-mode="formal"><i class="fa-solid fa-landmark me-1"></i>Official Legal Polish</button>
        <button type="button" class="btn btn-sm btn-outline-secondary bims-se-preset" data-mode="grammar"><i class="fa-solid fa-spell-check me-1"></i>Fix Grammar</button>
        <button type="button" class="btn btn-sm btn-outline-secondary bims-se-preset" data-mode="tagalog">Tagalog</button>
        <button type="button" class="btn btn-sm btn-outline-secondary bims-se-preset" data-mode="bisaya">Bisaya</button>
      </div>
      <div class="input-group input-group-sm mb-2">
        <input type="text" class="form-control bims-se-inst" placeholder="Or tell AI what to change (e.g. 'Add a line noting valid ID is required', 'Make shorter')...">
        <button type="button" class="btn btn-primary bims-se-run"><i class="fa-solid fa-wand-magic-sparkles me-1"></i>Suggest</button>
      </div>
      <div class="bims-se-out"></div>
    `;
    opts.anchor.insertAdjacentElement('afterend', panel);

    const out = panel.querySelector('.bims-se-out');
    const instInput = panel.querySelector('.bims-se-inst');

    async function runEdit(mode) {
      const current = opts.getCurrent ? opts.getCurrent() : '';
      if (!String(current).replace(/<[^>]*>/g, '').trim()) {
        out.innerHTML = '<div class="text-warning small">The document body is empty. Type or generate text first.</div>';
        return;
      }
      out.innerHTML = '<div class="text-muted small"><i class="fa-solid fa-spinner fa-spin me-1"></i>Reviewing text and preparing suggestions...</div>';
      const res = await post('/website/ai/suggest-edits', {
        text: current,
        mode,
        instruction: instInput.value.trim(),
        isHtml: !!opts.html,
        contextLabel: opts.section || '',
      });
      if (!res.ok) {
        out.innerHTML = `<div class="text-danger small">${esc(res.error)}</div>`;
        return;
      }
      out.innerHTML = `
        <div class="small text-success fw-semibold mb-1"><i class="fa-solid fa-circle-info me-1"></i>${esc(res.notes)}</div>
        <div class="border rounded bg-white p-2 small mb-2" style="max-height:240px;overflow:auto;white-space:${opts.html ? 'normal' : 'pre-wrap'}">${opts.html ? res.revised : esc(res.revised)}</div>
        <div class="d-flex flex-wrap gap-2">
          <button type="button" class="btn btn-sm btn-success bims-se-apply"><i class="fa-solid fa-check me-1"></i>Replace Text</button>
          <button type="button" class="btn btn-sm btn-outline-primary bims-se-copy"><i class="fa-regular fa-copy me-1"></i>Copy Plain Explanation</button>
        </div>
      `;
      out.querySelector('.bims-se-apply').addEventListener('click', () => {
        opts.apply(res.revised);
        panel.remove();
      });
      out.querySelector('.bims-se-copy').addEventListener('click', (e) => {
        const tmp = document.createElement('div');
        tmp.innerHTML = res.revised;
        navigator.clipboard?.writeText(tmp.innerText || res.revised);
        e.target.textContent = 'Copied!';
      });
    }

    panel.querySelectorAll('.bims-se-preset').forEach((b) => {
      b.addEventListener('click', () => runEdit(b.dataset.mode));
    });
    panel.querySelector('.bims-se-run').addEventListener('click', () => runEdit('custom'));
    panel.querySelector('.bims-se-close').addEventListener('click', () => panel.remove());
  }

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

  window.BimsAiGuide = { open, openSuggestEdits, formContext };
})();
