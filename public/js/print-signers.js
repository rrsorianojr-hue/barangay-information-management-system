(() => {
  const sheet=document.querySelector('body > :is(.sheet,.report,.paper,.report-paper)');
  const toolbar=document.querySelector('header.toolbar');
  if (!sheet && !toolbar) return;
  const panel=document.createElement('details');
  panel.className='no-print bims-signers';
  panel.innerHTML='<summary>Signatories and designations</summary><small>Changes apply to this printout. Changing a signer removes their signature image.</small>';
  const optional=document.getElementById('household-signers');
  if(optional){
    const label=document.createElement('label');
    const check=document.createElement('input');
    check.type='checkbox';
    check.onchange=()=>optional.hidden=!check.checked;
    label.append(check,' Include signatories');
    panel.append(label);
  }
  const groups=new Map();
  const selectors=[
    ['.unified-sig-box','.unified-sig-line','.unified-sig-title'],
    ['.signer','.sig-name','.sig-pos'],
    ['.sig-box','.sig-line','[id$="Title"]'],
    ['.ks','.ks-name','.ks-title'],
    ['.id-captain-block','.id-captain-name','.id-captain-title'],
    ['.sign','.nm','.service-title']
  ];
  for(const [selector,who,role] of selectors){
    for(const box of document.querySelectorAll(selector)){
      const name=box.querySelector(who), title=box.querySelector(role);
      if(!name || !title) continue;
      const label=box.querySelector('.unified-sig-label')?.textContent.trim() || '';
      const key=JSON.stringify([selector,label,name.textContent,title.textContent,
        selector==='.unified-sig-box'?Array.from(box.parentElement.children).indexOf(box):name.id || name.dataset.sig]);
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key).push({box,name,title,label});
    }
  }
  for(const entries of groups.values()){
    const row=document.createElement('div');
    for(const field of ['name','title']){
      const label=document.createElement('label');
      label.textContent=field==='name'?(entries[0].label || 'Name'):'Designation';
      const input=document.createElement('input');
      input.type='text';
      input.value=entries[0][field].textContent.trim();
      function update(){
        for(const entry of entries){
          entry.box.querySelectorAll('img[data-esig="official"]').forEach(img=>img.remove());
          if(entry[field].textContent!==input.value) entry[field].textContent=input.value;
        }
      }
      input.oninput=update;
      for(const entry of entries) entry[field].addEventListener('input',()=>{
        input.value=entry[field].textContent;
        update();
      });
      label.append(input);
      row.append(label);
    }
    panel.append(row);
  }
  if(groups.size){
    if(toolbar) toolbar.after(panel);
    else sheet.before(panel);
  }
})();