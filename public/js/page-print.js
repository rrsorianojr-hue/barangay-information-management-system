// Ordinary web pages remain usable until the user explicitly requests printing.
for (const trigger of document.querySelectorAll('[data-page-print]')) {
  trigger.addEventListener('click', event => {
    event.preventDefault();
    const dialog=document.createElement('dialog');
    dialog.style.cssText='border:1px solid #ccd6e4;border-radius:12px;padding:24px;max-width:92vw';
    dialog.innerHTML=`<form method="dialog" style="display:grid;gap:14px">
      <strong>Print setup</strong>
      <label>Paper <select name="paper"><option value="auto">Page default</option><option value="letter">Letter</option><option value="A4">A4</option><option value="8.5in 13in">Long</option><option value="legal">Legal</option></select></label>
      <label>Orientation <select name="orientation"><option>portrait</option><option>landscape</option></select></label>
      <label>Margins <select name="margin"><option value="">Page default</option><option value=".25in">Narrow</option><option value=".5in">Half inch</option><option value="1in">One inch</option></select></label>
      <div><button value="preview" class="btn btn-primary">Preview</button> <button value="cancel" class="btn btn-outline-secondary">Cancel</button></div>
    </form>`;
    document.body.append(dialog);
    dialog.onclose=()=>{
      dialog.remove();
      if(dialog.returnValue!=='preview') return;
      const {paper,orientation,margin}=dialog.querySelector('form').elements;
      const size=paper.value==='8.5in 13in' ? (orientation.value==='landscape'?'13in 8.5in':paper.value)
        : (paper.value==='auto'?'':paper.value+' ')+orientation.value;
      const rule=document.createElement('style');
      rule.textContent='@media print{@page{size:'+size+'!important;'+(margin.value?'margin:'+margin.value+'!important;':'')+'}}';
      document.head.append(rule);
      window.addEventListener('afterprint',()=>rule.remove(),{once:true});
      window.print();
    };
    dialog.showModal();
  });
}
