const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const path = require('node:path');
const vm = require('node:vm');
const settings = {barangay:'Sample', municipality:'Calape', province:'Bohol'};
const card = {id:1,firstName:'Clara',lastName:'Example',idCode:'TEST-01',contact:{name:'A </script> B'},qrSrc:'test.png'};
async function render(view, data) {
  const html = await ejs.renderFile(path.join(__dirname,'../views',view+'.ejs'),{
    title:'Test',settings,user:{username:'test'},fmtDate:()=> '2026-12-26',fullName:()=>'Sample',...data
  });
  assert.equal((html.match(/src="\/js\/print-setup.js"/g)||[]).length,1);
  for(const [,code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(code);
  return html;
}
function preview(options) {
  return render('residents/barangay-id-print',{cards:[card],isSingle:true,sideMode:'front',batchMode:false,
    issuedDate:'2026-01-01',validUntil:'2029-01-01',autoPrint:false,residentOptions:[],selectedId:1,...options});
}
for(const sideMode of ['front','back','both']) {
  test('ID paper: '+sideMode,async()=>{
    const html=await preview({sideMode});
    assert.equal((html.match(/@page\s*{/g)||[]).length,1);
    assert.match(html, /size: 3.375in 2.125in;\s*margin: 0;/);
    assert.match(html,/body > :not\(\.sheet\).*display: none !important/);
    assert.doesNotMatch(html,/bims-margin-bar|Export Excel|print-inline-edit|class="report"|unified-doc-header/);
    assert.equal((html.match(/class="id-card"/g)||[]).length,sideMode==='both'?2:1);
    assert.equal(html.includes('alt="Verify QR"'),sideMode!=='front');
    assert.equal(html.includes('TEST-01'),sideMode!=='back');
    assert.equal((html.match(/id="printCard"/g)||[]).length,1);
    assert.match(html,/\.id-card \+ \.id-card\s*{[^}]*break-before: page/);
  });
}
test('batch keeps filters and starts each pair on its own page', async()=>{
  const html=await preview({batchMode:true,isSingle:false,cards:[card,{...card,id:2}],sideMode:'both',printFilters:[['sitios','2'],['sitios','4']]});
  assert.match(html,/name="batch" value="1"/);
  assert.equal((html.match(/name="sitios"/g)||[]).length,2);
  assert.equal((html.match(/class="id-card"/g)||[]).length,4);
  assert.match(html,/\.id-pair \+ \.id-pair/);
});
test('explicit Letter paper preserves card dimensions',async()=>{
  const html=await preview({pageMode:'letter'});
  assert.match(html,/size: letter portrait/);
  assert.match(html,/width: 3.375in;\s*height: 2.125in/);
});
test('no print button for empty or released IDs',async()=>{
  for(const opt of [{cards:[]},{isReleased:true}])assert.doesNotMatch(await preview({...opt,autoPrint:true}),/window.print\(/);
});
for(const perPage of ['4','6','8'])test('household sticker layout '+perPage,async()=>{
  const html=await render('residents/household-stickers-print',{year:'2026',perPage,stickers:[{code:'HH-01'}]});
  assert.match(html,/HH-01/);
});
test('standard report still has adjustable margins', async()=>{
  assert.match(await render('partials/print-head',{}),/report-actions/);
});

const examples={
 'printing/periodic-report':{period:'daily',periodLabel:'Daily',generated:null,dateFrom:'2026-12-01',dateTo:'2026-12-01',metrics:{},aiConfigured:false,focusArea:'',reportSections:[],selectedSections:[],reportTitle:'Test'},
 'bdrrmc/evacuation-print':{evacuees:[],hhFilter:'',sitioFilter:'',sortBy:'',missingByHh:{},totalHeadcount:0,totalRawEvacuees:0,cols:['hh'],landscape:false,lh:null,pageSizeCss:'letter portrait',fontSize:'10pt',scope:'all',sitioPageBreak:false,customTitle:'Test',subtitle:'',activeDisaster:null,signatories:[],disclosure:''},
 'residents/print-report':{cols:['name'],landscape:false,lh:null,c:{sig_placement:'none'},layout:'table',rowsCols:2,fieldFormat:'columns',rawPayload:'{}',labels:{name:'Name'},customFields:[],subtitle:'',printDate:'today',pageWidth:'8.5in',pageHeight:'11in',fontCss:'Arial',fontSize:11,rows:[],groups:[],signatories:[],disclosure:''},
 'events/print':{ev:{id:1,title:'Test'},opts:{cols:['no'],font:10},rows:[],columns:[['no','No.']],qr:'',evCode:'',evSecret:'',verifyBase:''},
 'events/qr-cards':{perRow:3,sitios:[],q:'',sitioId:0,cards:[],show:false},
 'forms/layout-print':{publicView:true,f:{id:1,name:'Sample',pagesList:[{w:8.5,h:11}],fieldList:[]},values:{}},
 'printing/universal-report':{pageWidth:'8.5in',pageHeight:'11in',margin:.5,fontCss:'Arial',fontSize:11,rows:[{name:'Test'}],subtitle:'',printDate:'today',cols:['name'],labels:{name:'Name'},signatories:[],disclosure:''},
 'bdrrmc/print':{sitio:null,roster:[]},
 'incidents/print':{inc:{id:1},logs:[]},
 'households/print':{scope:'all',sitioName:'',rows:[]},
 'incidents/kp-official':{formKey:'kp-1',meta:{code:'KP 1',title:'Test'},data:{members:[]},inc:null,backUrl:'/',sigs:{},mode:'admin',printAction:'/'},
 'print':{layout:{paper:'letter',font_css:'Arial'},body:'Test',back:'/',signatories:[],meta:[]},
};
for (const [,key] of require('node:fs').readFileSync(path.join(__dirname,'../views/incidents/kp-official.ejs'),'utf8').matchAll(/fk === '([^']+)'/g)) {
  test(key,async()=>{await render('incidents/kp-official',{...examples['incidents/kp-official'],formKey:key});});
}
for(const [view, data] of Object.entries(examples)) test(view,async()=>{
  const html=await render(view,data);
  assert.equal((html.match(/<html\b/g)||[]).length>=1,true);
  assert.doesNotMatch(html,/bims-margin-bar/);
});

test('ID preview and format controls open together',async()=>{
  const html=await preview({});
  assert.match(html,/id="idPrintForm" class="d-flex/);
  assert.match(html,/class="id-card"/);
  assert.match(html,/form.addEventListener\('change',refresh\)/);
  assert.doesNotMatch(html,/name="preview"|Edit format|Save dates & preview/);
});
test('empty ID selection cannot issue or print',async()=>{
  const html=await preview({cards:[],isSingle:false});
  assert.doesNotMatch(html,/class="id-card"|action="[^"]*mark-id-released|window.print\(/);
});
for(const [labelSize,expected] of [[undefined,'4in 2in'],['4x3','4in 3in'],['100x50','100mm 50mm'],['100x75','100mm 75mm'],['100x100','100mm 100mm'],['unknown','4in 2in']]){
  test('single sticker stock '+labelSize,async()=>{
    const html=await render('residents/household-stickers-print',{perPage:'1',labelSize,year:'2026',stickers:[{code:'A'},{code:'B'}]});
    assert.ok(html.includes('@page { size: '+expected+'; margin: 0; }'));
    assert.equal((html.match(/class="sticker-grid grid-1"/g)||[]).length,2);
    assert.match(html,/data-mode="label"/);
    assert.match(html,/sticker-grid \+ .sticker-grid { break-before: page/);
    assert.doesNotMatch(html,/size: 8.5in 11in/);
  });
}
test('long and A5 documents preserve page size',async()=>{
  for(const [paper,dims] of [['long','8.5in 13in'],['a5','148mm 210mm']]){
    const html=await render('print',{...examples.print,layout:{...examples.print.layout,paper}});
    assert.ok(html.includes('@page { size: '+dims+';'));
  }
});
test('nine stickers at four per page produce three groups', async()=>{
  const html=await render('residents/household-stickers-print',{year:'2026',perPage:'4',stickers:Array(9).fill({code:'Test'})});
  assert.equal((html.match(/class="sticker-grid grid-4"/g)||[]).length,3);
});
test('aligned forms preserve each page without report headings',async()=>{
  const html=await render('forms/layout-print',{...examples['forms/layout-print'],f:{...examples['forms/layout-print'].f,pagesList:[{w:8.5,h:11},{w:8.5,h:13}]}});
  assert.match(html,/@page form1 \{ size: 8.5in 13in; margin: 0;/);
  assert.doesNotMatch(html,/unified-doc-header-block/);
});
test('uploaded document retains the original Word body',async()=>{
  const html=await render('print',{...examples.print,layout:{original_layout:true},body:'Original text'});
  assert.match(html,/Original text/);
});
