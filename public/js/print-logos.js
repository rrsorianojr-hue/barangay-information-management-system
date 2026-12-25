(() => {
  const button = document.querySelector('button[onclick*="window.print"]');
  const groups = [...document.querySelectorAll('.bims-print-logos')];
  if (!button || window.self !== window.top) return;
  if (groups.length) {
    const label = document.createElement('label');
    label.className = 'no-print';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = !groups[0].hidden;
    toggle.onchange = () => groups.forEach(group => { group.hidden = !toggle.checked; });
    label.append(toggle, ' Show logos');
    button.before(label);
  }
  if (document.currentScript.dataset.admin === 'true' && document.querySelector('.bims-heading,.unified-report-head-center')) {
    const link = document.createElement('a');
    link.className = 'no-print';
    link.href = '/settings#logos';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = groups.length ? 'Logo settings' : 'Set up logos';
    button.before(link);
  }
})();
