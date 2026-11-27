(function () {
  const st = document.createElement('style');
  st.textContent = '@media screen{[data-pe]{cursor:text;border-radius:3px}[data-pe]:hover{outline:1px dashed #3b82f6}[data-pe]:focus{outline:2px solid #2563eb;background:rgba(219,234,254,.35)}}';
  document.head.appendChild(st);
  const SELS = [
    '.custom-report-head-lines div','.paper-head .lines','.head','.kp-head','.kp-office',
    '.kp-title','.kp-sub','.custom-print-title','.custom-print-subtitle','.u-report-title',
    '.u-report-header div','h1.sheet-title','.ev','.paper-title','#repTitle','.sig-disclosure',
    '.sig-label','.sig-line','.sig-box div','.u-sig-box div','.u-sig-line','.signs div',
    '.signs .line','.signer div','.sign .nm','.paper-foot div','.report-foot','.verify div'
  ];
  function bindEdit(root) {
    (root || document).querySelectorAll(SELS.join(',')).forEach((el) => {
      if (el.querySelector('img,table,input,select,textarea,button')) return;
      if (el.closest('.no-print,.no-print-bar,#bims-margin-bar,.kp-bar,.bar')) return;
      el.setAttribute('contenteditable', 'true');
      el.setAttribute('data-pe', '1');
      if (!el.title) el.title = 'Click to edit text before printing';
    });
  }
  function ensureSampleBtn() {
    if (document.body.dataset.reportMode !== '1') return;
    const bar = document.getElementById('bims-margin-bar') || document.querySelector('.no-print');
    if (!bar || document.getElementById('bims-insert-cert')) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'bims-insert-cert';
    btn.className = bar.id === 'bims-margin-bar' ? '' : 'btn btn-sm btn-outline-dark';
    if (bar.id === 'bims-margin-bar') btn.style.cssText = 'background:#475569;color:#fff;';
    btn.innerHTML = '<i class="fa-solid fa-certificate me-1"></i>Certification Line';
    btn.onclick = () => {
      const brgy = document.body.dataset.barangay || 'the Barangay';
      const txt = 'I hereby certify that the above report and data are true, accurate, and verified based on the official records of Barangay ' + brgy + '.';
      let disc = document.querySelector('.sig-disclosure');
      if (!disc) {
        const sig = document.querySelector('.sig-section,.u-sig-grid,.signs,.sig-row,.row.g-4.mt-4');
        if (!sig) return;
        disc = document.createElement('div');
        disc.className = 'sig-disclosure fst-italic mb-2';
        sig.parentNode.insertBefore(disc, sig);
      }
      disc.textContent = txt; bindEdit(disc.parentNode); disc.focus();
    };
    bar.appendChild(btn);
  }
  function init() { bindEdit(); ensureSampleBtn(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
