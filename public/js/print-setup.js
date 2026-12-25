// The preview and @page rule share one set of dimensions. Never store a
// document's settings globally: cards and aligned forms have fixed geometry.
(function () {
  const mode = document.currentScript.dataset.mode;
  if (mode === 'id' || mode === 'label') return; // Fixed media use their own exact @page rule.
  const root = document.documentElement;
  const sheet = document.querySelector('body > :is(.sheet,.report,.paper,.report-paper)');
  if (!sheet || window.self !== window.top) return;
  const button = document.querySelector('button[onclick*="window.print"]');
  if (!button) return;

  if (mode === 'form') {
    const preview = document.createElement('button');
    preview.type = 'button';
    preview.className = 'bims-preview no-print';
    function toggle(setup) {
      root.classList.toggle('bims-setup', setup);
      preview.textContent = setup ? 'Preview' : 'Edit format';
    }
    preview.onclick = () => toggle(!root.classList.contains('bims-setup'));
    button.before(preview);
    toggle(true);
    return;
  }

  const options = document.querySelector('#optForm, #stickerForm');
  let changed = false;
  if (options) {
    const mark = () => { changed = true; state(true); };
    options.addEventListener('input',mark);
    options.addEventListener('change',()=>{
      mark();
      if(options.id==='stickerForm') ui.requestSubmit();
    });
    options.addEventListener('submit',event=>{
      if (event.submitter?.getAttribute('formmethod') === 'post') return;
      event.preventDefault();
      ui.requestSubmit();
    });
  }
  const metric = {a3:[297,420],a4:[210,297],a5:[148,210]};
  const sizes = {letter:[8.5,11],long:[8.5,13],legal:[8.5,14]};
  for(const [key,mm] of Object.entries(metric)) sizes[key]=mm.map(n=>n/25.4);
  let paper = 'letter', margin = '.4in';
  for (const style of document.querySelectorAll('style')) {
    for (const match of style.textContent.matchAll(/@page\s*\{([^}]*)\}/gi)) {
      const rule = match[1];
      paper = rule.match(/\bsize\s*:\s*([^;!]+)/i)?.[1].trim().toLowerCase() || paper;
      margin = rule.match(/\bmargin\s*:\s*([^;!]+)/i)?.[1].trim() || margin;
    }
  }
  const inch = val => {
    const unit = val.match(/[a-z]+$/i)?.[0] || 'in';
    return parseFloat(val) / ({mm:25.4,cm:2.54,px:96,pt:72,in:1}[unit] || 1);
  };
  const words = paper.split(/\s+/);
  const dims = Object.hasOwn(sizes,words[0]) ? [...sizes[words[0]]] : words.map(inch);
  if (words.includes('landscape')) dims.reverse();
  if (dims.length !== 2 || !dims.every(v => v > 0 && Number.isFinite(v))) dims.splice(0,dims.length,8.5,11);
  const landscape = dims[0] > dims[1];
  const ordered = [...dims].sort((a,b)=>a-b);
  const key = Object.keys(sizes).find(k=>sizes[k].every((n,i)=>Math.abs(n-ordered[i])<.01)) || 'custom';
  const [t,r=t,b=t,l=r] = margin.split(/\s+/).map(inch);
  const initial = [t,r,b,l].map(n=>Number.isFinite(n) ? +n.toFixed(3) : .5);
  const ui = document.createElement('form');
  ui.id='bims-format';
  ui.className='no-print';
  ui.innerHTML = `<span class="format-summary">Print setup</span>
    <label>Paper size<select name="paper"><option value="letter">Letter (8.5 × 11 in)</option>
    <option value="a3">A3 (297 × 420 mm)</option><option value="a5">A5 (148 × 210 mm)</option>
    <option value="a4">A4 (210 × 297 mm)</option><option value="long">Long (8.5 × 13 in)</option>
    <option value="legal">Legal (8.5 × 14 in)</option></select></label>
    <label>Orientation<select name="orientation"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
    <label>Margins<select name="spacing"><option value="original">Document default</option><option value=".25">Narrow (¼ in)</option>
    <option value=".5">Moderate (½ in)</option><option value="1">Normal (1 in)</option><option value="custom">Custom (inches)</option></select></label>
    <button type="reset">Reset</button><button type="submit">Preview</button>`;
  const fields = ui.elements, summary = ui.firstElementChild, action = ui.querySelector('[type=submit]');
  if(key==='custom') {
    sizes.custom=ordered;
    fields.paper.add(new Option('Original ('+ordered.join(' × ')+' in)','custom'));
  }
  // Attendance already has paper and orientation controls saved with its defaults.
  if (document.getElementById('optForm')) {
    fields.paper.parentNode.hidden=true;
    fields.orientation.parentNode.hidden=true;
  }
  fields.paper.value=key;
  fields.orientation.value=landscape?'landscape':'portrait';
  const inputs = ['Top','Right','Bottom','Left'].map((label,i)=>{
    const wrap = document.createElement('label');
    wrap.textContent=label+' (in)';
    const input=document.createElement('input');
    input.type='number'; input.min='0'; input.max='3'; input.step='any'; input.required=true;
    input.value=initial[i];wrap.append(input);ui.insertBefore(wrap,action);return input;
  });
  function margins() {
    const custom=fields.spacing.value==='custom';
    for(const input of inputs) {
      input.parentNode.hidden=!custom;
      input.disabled=!custom;
    }
  }
  fields.spacing.onchange=margins;
  const style = document.createElement('style');
  document.body.append(style);
  function apply() {
    const size=fields.paper.value;
    const wide=fields.orientation.value==='landscape';
    const [width,height]=wide?[...sizes[size]].reverse():sizes[size];
    const spacing=fields.spacing.value;
    const m=spacing==='original'?initial:spacing==='custom'?inputs.map(i=>i.valueAsNumber):Array(4).fill(Number(spacing));
    if (!m.every(Number.isFinite) || m[0]+m[2]>=height || m[1]+m[3]>=width) return;
    const css=m.map(v=>v+'in').join(' ');
    const geometry=metric[size] ? (wide?[...metric[size]].reverse():metric[size]).join('mm ')+'mm' : width+'in '+height+'in';
    window.bimsPageSize=geometry; window.bimsPageMargin=css;
    const stickerGrid = document.querySelector('.sticker-grid');
    if (stickerGrid) {
      const perPage = Number(document.querySelector('#stickerForm select[name="per_page"]').value);
      const rows=perPage/2;
      const itemHeight=((height-m[0]-m[2])*96-(rows-1)*12-2)/rows;
      sheet.style.setProperty('--sticker-height',itemHeight+'px');
    }
    style.textContent='@page { size: '+geometry+'; margin: '+css+'; }'+
      '@media screen {body > :is(.report,.sheet,.paper,.report-paper){box-sizing:border-box!important;width:'+width+'in!important;max-width:none!important;min-height:'+height+'in!important;padding:'+css+'!important;background:white;}}';
    return fields.paper.selectedOptions[0].text+' / '+fields.orientation.selectedOptions[0].text;
  }
  function state(setup, label) {
    root.classList.toggle('bims-setup',setup);
    summary.textContent=setup?'Print setup':label;
    action.textContent=setup?'Preview':'Edit format';
  }
  ui.onreset=e=>{
    e.preventDefault();fields.paper.value=key;fields.orientation.value=landscape?'landscape':'portrait';
    fields.spacing.value='original';inputs.forEach((x,i)=>x.value=initial[i]);margins();apply();
  };
  ui.onsubmit=e=>{
    e.preventDefault();
    if (!root.classList.contains('bims-setup')) return state(true);
    const label=apply();
    if (!label) return alert('Reduce the margins to leave room for the document.');
    if (changed) {
      if (!options.reportValidity()) return;
      const url = new URL(location.href);
      url.search = new URLSearchParams(new FormData(options));
      // Carry only layout choices across server rendering, never resident data.
      url.hash = 'bims-format=' + encodeURIComponent(JSON.stringify([
        fields.paper.value,fields.orientation.value,fields.spacing.value,inputs.map(i=>i.value)
      ]));
      location.assign(url.href);
      return;
    }
    state(false,label);
  };
  sheet.before(ui);
  let restored = false;
  if (options && location.hash.startsWith('#bims-format=')) {
    try {
      const [paperKey,orient,spacing,values] = JSON.parse(decodeURIComponent(location.hash.slice(13)));
      if (!document.getElementById('optForm') && Object.hasOwn(sizes,paperKey) && ['portrait','landscape'].includes(orient)) {
        fields.paper.value=paperKey;
        fields.orientation.value=orient;
      }
      if (['original','.25','.5','1','custom'].includes(spacing) && values.length===4 &&
          values.every(v=>Number.isFinite(parseFloat(v)) && +v>=0 && +v<=3)) {
        fields.spacing.value=spacing;
        inputs.forEach((el,i)=>el.value=values[i]);
        restored=true;
      }
    } catch (_) { /* malformed URL: show the setup screen */ }
    history.replaceState(history.state,'',location.pathname+location.search);
  }
  margins();
  const label=apply();
  state((!restored && options?.id!=='stickerForm') || !label,label);
})();
