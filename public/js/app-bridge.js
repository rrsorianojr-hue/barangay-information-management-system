// Inside the Mandaug BIMS Android app: printing and saving files go through the phone (Android's print
// screen / Downloads folder), and the app offers an update when a newer version is published.
// In a normal browser this file does nothing.
(function () {
  const N = window.BIMSNative;
  if (!N || !N.isApp || !N.isApp()) return;
  document.documentElement.classList.add('in-app');

  // Print / Save as PDF -> Android print screen (the page's own print styles still apply).
  window.print = function () { try { N.print(document.title || 'Mandaug BIMS'); } catch (e) { alert('Printing is not available on this phone.'); } };

  // Files made in the page (Save as Word, exports built in the browser): blob:/data: links -> Downloads.
  async function saveLink(a) {
    const href = a.getAttribute('href') || '';
    const name = a.getAttribute('download') || 'download';
    const blob = await fetch(href).then((r) => r.blob());
    const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.readAsDataURL(blob); });
    N.saveFile(name, blob.type || 'application/octet-stream', b64);
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[download]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (/^(blob:|data:)/.test(href)) { e.preventDefault(); saveLink(a).catch(() => alert('The file could not be saved.')); }
  }, true);
  // Some pages create a temporary link and click it from code.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const href = this.getAttribute('href') || '';
    if (this.hasAttribute('download') && /^(blob:|data:)/.test(href)) { saveLink(this).catch(() => alert('The file could not be saved.')); return; }
    return click.call(this);
  };

  // A newer app version? (checked at most once a day)
  try {
    const last = Number(localStorage.getItem('bims-app-check') || 0);
    if (Date.now() - last > 86400000) {
      localStorage.setItem('bims-app-check', String(Date.now()));
      fetch('/downloads/app-version.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((v) => {
        if (!v || !v.version || v.version === N.version()) return;
        const bar = document.createElement('div');
        bar.className = 'app-update-bar';
        bar.innerHTML = `<i class="fa-solid fa-circle-up me-1"></i>A new version of the app (${v.version}) is ready. <a href="/download-app">Update</a> <button type="button" aria-label="Close">&times;</button>`;
        bar.querySelector('button').onclick = () => bar.remove();
        document.body.appendChild(bar);
      }).catch(() => {});
    }
  } catch (e) { /* private mode */ }
})();
