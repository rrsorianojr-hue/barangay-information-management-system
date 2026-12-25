// A back/forward cache hit restores an entire old DOM without contacting BIMS.
(function () {
  const drafts = new Set();
  function edited(event) {
    if (!event.isTrusted) return;
    const form = event.target.form || event.target.closest('form');
    if (form && form.method !== 'get') drafts.add(form);
    else if (event.target.isContentEditable) drafts.add(form || event.target);
  }
  document.addEventListener('input', edited, true);
  document.addEventListener('change', edited, true);
  function cleared(event) {
    // Wait for confirmation/validation handlers to cancel the save if necessary.
    queueMicrotask(() => {
      if (!event.defaultPrevented) drafts.delete(event.target);
    });
  }
  window.addEventListener('submit', cleared);
  window.addEventListener('reset', cleared);

  let pending = false;
  function refresh() {
    if (!pending || !navigator.onLine || document.visibilityState === 'hidden') return;
    if (Array.from(drafts).some(node => node.isConnected)) {
      pending = false;
      return;
    }
    pending = false;
    window.location.reload();
  }
  window.addEventListener('pageshow', event => {
    pending = event.persisted;
    refresh();
  });
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', refresh);
})();
