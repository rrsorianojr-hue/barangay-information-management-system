const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');
const read = p => fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const mod = {};
new Function('require','module',read('lib/letterhead.js'))(() => ({}),mod);
const {parseFromBody,resolveConfig,FONT_OPTIONS,SIZE_OPTIONS} = mod.exports;
const settings = {logo_barangay:'/files/11',logo_municipal:'/files/12',barangay:'Test'};
const render = (file,data) => ejs.renderFile(path.join(__dirname,'../views',file+'.ejs'),
  {settings,title:'Test',back:'/',body:'Test',signatories:[],meta:[],layout:{paper:'letter'},...data});

test('legacy empty slots populate after a later seal upload',()=>{
  const raw = {left_logos:[],right_logos:[],center_logos:[],lines:[]};
  const initial = resolveConfig(raw,{});
  assert.equal(initial.leftLogos.length,0);
  const after = resolveConfig(initial,settings);
  assert.equal(after.leftLogos[0].src,settings.logo_barangay);
  assert.equal(after.rightLogos[0].src,settings.logo_municipal);
  assert.equal(after.centerLogos.length,2);
  assert.equal(resolveConfig({},{logo_id:7}).leftLogos[0].src,'/files/7');
});
test('explicitly cleared slots and print overrides remain empty',()=>{
  assert.equal(resolveConfig(parseFromBody({lh_logo_slots_configured:'1'}),settings).leftLogos.length,0);
  assert.equal(resolveConfig({},settings,'change').rightLogos.length,0);
});
for (const file of ['print','partials/unified-print-header']) {
  test(file+' renders side logos in order and at selected sizes',async()=>{
    const globalLh = resolveConfig(parseFromBody({lh_left_type:['barangay','custom'],lh_left_url:['','/files/30'],lh_left_size:['40','90'],lh_right_type:'municipal'}),settings);
    const html = await render(file,{globalLh});
    assert.match(html,/files\/11[\s\S]*files\/30[^>]*width:90px[\s\S]*files\/12/);
  });
  test(file+' uses centered custom logos only',async()=>{
    const globalLh = resolveConfig(parseFromBody({lh_logo_layout:'center',lh_center_type:'custom',lh_center_url:'/files/31'}),settings);
    const html = await render(file,{globalLh});
    assert.match(html,/marks-center/);
    assert.equal(html.split('/files/31').length,2);
    assert.doesNotMatch(html,/files\/1[12]/);
  });
}
test('per-document logo and report suppression take priority',async()=>{
  const globalLh = resolveConfig({},settings);
  assert.match(await render('print',{globalLh,layout:{paper:'a4',show_logos:false}}),/marks-left"[^>]* hidden/);
  assert.doesNotMatch(await render('partials/unified-print-header',{globalLh,lh:{mode:'delete'}}),/bims-print-logos/);
  assert.doesNotMatch(await render('partials/unified-print-header',{globalLh,lh:{...globalLh,enabled:false}}),/bims-print-logos/);
  assert.doesNotMatch(await render('print',{globalLh,layout:{original_layout:true}}),/bims-print-logos/);
});
test('admin settings render upload slots and escape operational names',async()=>{
  const html = await render('settings',{
    user:{role:'admin'},path:'/settings',buildNavSections:require('../lib/nav-sections'),
    canViewModule:()=>true,canMessage:()=>true,canAccessSensitiveModule:()=>true,
    settings,lh:resolveConfig({},settings),lhFonts:FONT_OPTIONS,lhSizes:SIZE_OPTIONS,
    controlSample:'001',controlNext:1,aiList:[],aiProviders:{},aiKeys:{},savedCenters:['<Hall>']
  });
  for(const [,code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(code);
  assert.match(html,/&lt;Hall&gt;/);
  assert.match(html,/name="lh_right_type"/);
  assert.match(html,/id="setupSearch"/);
  assert.match(html,/zone.ondrop/);
});
test('print checkbox affects all headers only for this print',()=>{
  const groups = [{hidden:true},{hidden:true}];
  let label;
  const document = {querySelector:()=>({before:el=>{label=el;}}),querySelectorAll:()=>groups,
    currentScript:{dataset:{}},createElement:()=>({append(el){this.input=el;}})};
  vm.runInNewContext(read('public/js/print-logos.js'),{document,window:{}});
  assert.equal(label.input.checked,false);
  label.input.checked=true;
  label.input.onchange();
  assert.ok(groups.every(g=>!g.hidden));
});
