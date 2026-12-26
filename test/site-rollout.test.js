const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const ejs=require('ejs');
const defaults={user:{role:'admin'},settings:{barangay:'Sample',municipality:'Town'},path:'/settings',query:{},
  buildNavSections:require('../lib/nav-sections'),canEditModule:()=>true,canViewModule:()=>true,canMessage:()=>true,
  canAccessSensitiveModule:()=>true,title:'Test',fullName:r=>r.first_name,fmtDate:()=>''};
async function render(p,data){
  const html=await ejs.renderFile(path.join(root,'views',p+'.ejs'),{...defaults,...data});
  for(const [,code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(code);
  return html;
}
function mock(p,modules) {
  const m={};
  new Function('module','require',read(p))(m,k=>modules[k] || {});
  return m.exports;
}
const name=r=>[r.first_name,r.last_name].join(' ');
test('officials match only a unique active name, with an explicit ID for duplicates',async()=>{
  const rows=[{id:7,first_name:'Ana',last_name:'Cruz'}];
  const db={q:async()=>rows,one:async(_,params)=>rows.find(r=>r.id===params[0])};
  const api=mock('lib/official-links.js',{'../db':db,'./util':{fullName:name}});
  assert.equal(await api.choose('Hon. Ana  Cruz','auto'),7);
  rows.push({...rows[0],id:9});
  assert.equal(await api.choose('Ana Cruz','auto'),null);
  assert.equal(await api.choose('Ana Cruz','9'),9);
  assert.equal(await api.choose('Ana Cruz','17'),false);
  assert.equal(await api.choose('Ana Cruz','none'),null);
});
test('existing resident form uses current ID, no new person fields',async()=>{
  const html=await render('households/from-resident',{places:[{id:1,name:'North'}],rows:[{id:2,first_name:'Ana',sitio_id:1}],search:''});
  assert.match(html,/value="2" data-sitio="1"/);
  assert.doesNotMatch(html,/name="first_name"/);
});
test('official selection labels the household and profile links stay in the office',async()=>{
  const data={item:{},fields:[],type:'official',d:{label:'Officials',singular:'official'},officialChoices:[{id:1,first_name:'Ana',household_no:'HH-101'}],selectedResident:1};
  const html=await render('admin/content-form',data);
  assert.match(html,/HH-101/);
  const list=await render('admin/content-list',{...data,fields:[{key:'name',label:'Name'}],rows:[{id:1,name:'Ana'}],d:{...data.d,columns:['name']},officialLinks:{1:{rid:5,hid:9,household_no:'HH-101'}}});
  assert.match(list,/href="\/residents\/5"/);
  assert.match(list,/href="\/households\/9"/);
});
for(const role of ['resident','admin'])test('guide and Word export use host and role for '+role,async()=>{
  const handlers={};
  mock('routes/help.js',{'express':{Router:()=>({get:(p,...a)=>handlers[p]=a.at(-1)})},'../lib/guide.json':require('../lib/guide.json')});
  const data=handlers['/help']({protocol:'https',get:()=>'example.test',user:{role}},{locals:defaults,render:(_,d)=>d});
  const html=await render('help',{...data,user:{role},path:'/help'});
  assert.match(html,/https:\/\/example.test\/download-app/);
  assert.doesNotMatch(html,/mandaug.onrender.com/i);
  assert.equal(html.includes('Household heads and officials'),role==='admin');
  assert.equal(data.blocks.at(-1).t,'developer');
  const file=await require('../lib/guide-word')(data);
  const xml=await (await require('jszip').loadAsync(file)).file('word/document.xml').async('string');
  assert.match(xml,/example.test/);
  assert.equal(xml.includes('Disaster operations and check-ins'),role==='admin');
});
test('web app names reflect the deployment and only matching APKs are offered',async()=>{
  const app=require('../lib/barangay-app');
  const html=await render('site/download-app',{qr:null,release:null,pageUrl:'https://sample.test/download-app',user:null});
  assert.doesNotMatch(html,/Mandaug|\.apk/);
  assert.equal(app.manifest({barangay:'North'}).short_name,'BIMS North');
  assert.equal(app.manifest({barangay:'South'}).start_url,'/app');
  assert.equal(app.native({get:()=>'unrelated.test'}),null);
});
test('Android builds pin only the requested site, including offline retry',t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bims-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const file of ['www/index.html','www/offline.html','android/app/build.gradle','android/app/src/main/res/values/strings.xml','capacitor.config.json']){
    fs.mkdirSync(path.dirname(path.join(dir,file)),{recursive:true});
    fs.copyFileSync(path.join(root,'app',file),path.join(dir,file));
  }
  const configure=require('../app/configure.cjs');
  const first=configure('https://north.test','North',dir);
  const second=configure('https://south.test','South',dir);
  assert.notEqual(first.appId,second.appId);
  assert.deepEqual(second.server.allowNavigation,['south.test']);
  assert.doesNotMatch(fs.readFileSync(path.join(dir,'www/offline.html'),'utf8'),/north\.test|mandaug/i);
  assert.throws(()=>configure('http://bad.test','Bad',dir));
});
test('closed operation report keeps custom column order without signatures or hidden names',async()=>{
  const db={one:async(sql,args)=>{assert.deepEqual(args,[4,true]);return {id:4,status:'closed',title:'Practice'}},
    q:async(sql,args)=>{assert.deepEqual(args,[4,'all']);return [{id:2,full_name:'Test Name',evacuation_center:'School',extra:'{"color":"Blue"}',checked_out_at:'2026-12-12T08:00Z'}]}};
  const api=mock('lib/evac-print-helper.js',{'../db':db,'./util':{toInt:Number,clean:v=>v,today:()=>"2026-12-26"},'./letterhead':{getGlobal:async()=>({}),resolveConfig:()=>null}});
  const data=await api.buildEvacPrintData({query:{disaster_id:'4',visits:'all',scope:'hh_heads',configured:'1',cols:['center','fld_color','out'],show_signatories:'0'}},{locals:defaults});
  assert.equal(data.scope,'all');
  const html=await render('bdrrmc/evacuation-print',data);
  assert.match(html,/School[\s\S]*Blue/);
  assert.doesNotMatch(html,/Test Name/);
});
test('history shows corrections only to managers and allows custom visit printing',async()=>{
  const detail={id:2,title:'Practice',status:'closed',created_at:new Date()};
  const data={detail,types:[],filter:0,operations:[detail],visits:[{id:3,full_name:'Ana'}]};
  const manager=await render('bdrrmc/disasters',{...data,isManager:true});
  assert.match(manager,/evacuation\/3\/delete/);
  assert.match(manager,/name="visits"/);
  assert.doesNotMatch(await render('bdrrmc/disasters',{...data,isManager:false}),/evacuation\/3\/delete/);
});
test('logo distance, gap and individual custom sizes survive saving and rendering',async()=>{
  const lib=mock('lib/letterhead.js',{});
  const cfg=lib.resolveConfig(lib.parseFromBody({lh_logo_distance:'0',lh_logo_gap:'14',lh_left_type:'barangay',lh_left_size:'83'}),{logo_barangay:'/seal.png'});
  const html=await render('partials/print-logos',{position:'left',globalLh:cfg});
  assert.match(html,/gap:14px;padding-inline-end:0px/);
  assert.match(html,/width:83px/);
});
test('new household uses the selected resident once and rechecks availability on submit',async()=>{
  const handlers={},created=[];
  const router={use(){},get(){},post:(url,...fns)=>handlers[url]=fns.at(-1)};
  const multer=Object.assign(()=>({single(){}}),{memoryStorage(){}});
  let free=true;
  const db={
    transaction:fn=>fn(),ins:async(table,body)=>{created.push({table,body});return {id:created.length+20,...body}},
    q:async sql=>{if(sql.includes('SET household_id=$1'))free=false;return []},
    one:async sql=>{
      if(sql.includes("status='active' AND household_id IS NULL"))return free?{id:9,sitio_id:3}:null;
      if(sql.includes('FROM sitios'))return {id:3};
      if(sql.includes('WHERE household_no='))return null;
      if(sql.includes('SELECT household_id'))return {household_id:free?null:21};
      if(sql.includes('AS hh,'))return {hh:0,fam:0};
      throw Error(sql);
    }};
  const u={canEditModule:()=>true,canEditSitio:()=>true,toInt:Number,clean:x=>x,flash(){},audit(){}};
  mock('routes/records.js',{'express':{Router:()=>router},multer,'../db':db,'../lib/util':u,
    '../lib/households':{nextNo:async()=>'HH-3-0001',syncLabels(){}}});
  let destination;
  const submit=()=>handlers['/households/from-resident']({user:{role:'admin'},body:{resident_id:'9',sitio_id:'3'}},{redirect:url=>destination=url});
  await submit();
  assert.equal(destination,'/households/21');
  await submit();
  assert.equal(destination,'/households/from-resident');
  assert.deepEqual(created.map(r=>[r.table,r.body.head_resident_id]),[['households',9],['families',9]]);
});
