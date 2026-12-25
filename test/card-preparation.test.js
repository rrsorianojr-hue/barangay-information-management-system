const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../routes/printing.js'),'utf8');
function fixture(doc=null,edit=true){
  const routes={},writes=[];
  const router={use(){},get(p,...h){routes['GET '+p]=h.at(-1)},post(p,...h){routes['POST '+p]=h.at(-1)}};
  const row={id:9,extra:{},barangay_id_no:'T-9',first_name:'Test'};
  const db={
    transaction:fn=>fn(),
    q:async sql=>{
      if(sql.includes('FROM residents')||sql.includes('FROM households'))return [row];
      if(sql.startsWith('UPDATE')) writes.push(sql);
      return [];
    },
    one:async sql=>sql.includes('FROM documents')?doc:null,
    ins:async(table,data)=>writes.push([table,data.stage])
  };
  const mocks={
    express:{Router:()=>router,json:()=>{},urlencoded:()=>{}},
    multer:Object.assign(()=>({single(){}}),{memoryStorage:()=>{}}),
    '../db':db,
    '../lib/util':{canEditModule:()=>edit,toInt:Number,today:()=>'2026-12-26',audit:async()=>{},fullName:()=> 'Test',fmtSecret:()=>'',qrDataUrl:async()=>'',esc:String},
    '../lib/resident-fields':{all:async()=>[],extraOf:r=>r.extra},
    '../lib/validity':{idValidity:()=>({value:3,unit:'year'}),isDate:d=>!!d,addPeriod:()=> '2029-12-26'},
    '../lib/emergency':{contactOf:()=>({}),contactLine:()=>'',householdOptions:async()=>[]},
    '../lib/letterhead':{getGlobal:async()=>({})},
    '../lib/signatures':{byName:async()=>({}),keyOf:()=>''},
    crypto:require('node:crypto'),path:require('node:path'),fs
  };
  new Function('require','module',source)(k=>mocks[k]||{},{});
  async function run(method='GET',query={},body={},p='/residents/:id/barangay-id'){
    let result;
    const res={locals:{},render:(v,data)=>result=data,json:v=>result=v,status:()=>res};
    await routes[method+' '+p]({user:{id:1,role:'admin'},method,query,body,params:{id:9},get:()=> 'example.org',protocol:'https'},res);
    return result;
  }
  return {run,writes,row};
}
test('automatic preview does not change dates or create issued documents',async()=>{
  const {run,writes}=fixture();
  for(const query of [{},{side:'both'},{preview:'1',issued:'2026-12-21'}]){
    const view=await run('GET',query);
    assert.equal(view.cards.length,1);assert.equal(view.pageMode,'id');
  }
  assert.deepEqual(writes,[]);
});
test('explicit preparation creates a ready ID and saves its dates',async()=>{
  const {run,writes}=fixture();
  const view=await run();
  const result=await run('POST',{},{previewKey:view.previewKey});
  assert.equal(result.ok,true);
  assert.deepEqual(writes[0],['documents','ready']);
  assert.match(writes[1],/UPDATE residents SET id_issued_on/);
});
test('expired preview and released IDs cannot prepare records',async()=>{
  const {run,row,writes}=fixture();
  const view=await run();
  row.id_valid_until='2030-01-01';
  assert.ok((await run('POST',{},{previewKey:view.previewKey})).error);
  row.extra._id_released=true;
  assert.ok((await run('POST',{},{previewKey:(await run()).previewKey})).error);
  assert.equal(writes.length,0);
});
test('household print route defaults to one 4 by 2 label, sheets are opt-in',async()=>{
  const {run}=fixture();
  const get=query=>run('GET',query,{},'/residents/print/household-stickers');
  const view=await get({});
  assert.equal(view.perPage,'1');assert.equal(view.labelSize,'4x2');
  for(const per_page of ['4','6','8'])assert.equal((await get({per_page})).perPage,per_page);
});
const expired={id:32,control_no:'T-9',status:'valid',valid_until:'2025-02-01'};
test('expired released ID opens a read-only preview and saves only on confirmation',async()=>{
  const {run,row,writes}=fixture(expired);
  row.extra._id_released=true;
  row.id_issued_on='2022-02-01';
  row.id_valid_until=expired.valid_until;
  const query={renew:'1',side:'both'};
  const view=await run('GET',query);
  assert.equal(view.isReleased,false);
  assert.equal(view.issuedDate,'2026-12-26');
  assert.equal(view.validUntil,'2029-12-26');
  assert.equal(view.sideMode,'both');
  assert.equal(view.cards[0].idCode,'T-9');
  assert.deepEqual(writes,[]);
  const result=await run('POST',query,{previewKey:view.previewKey});
  assert.ok(result.ok && result.preparedKey);
  assert.match(writes.join(' '),/UPDATE documents SET valid_until/);
  assert.match(writes.join(' '),/UPDATE residents SET id_issued_on/);
  assert.ok(writes.every(x=>typeof x==='string'));
});
test('current, revoked, mismatched and unauthorized ID renewals remain locked',async()=>{
  for(const [doc,edit] of [[{...expired,valid_until:'2027-01-01'},true],[{...expired,status:'revoked'},true],[{...expired,control_no:'T-2'},true],[expired,false]]){
    const {run,row,writes}=fixture(doc,edit);
    row.extra._id_released=true;
    const view=await run('GET',{renew:'1'});
    assert.equal(view.isReleased,true);
    assert.ok((await run('POST',{renew:'1'},{previewKey:view.previewKey})).error);
    assert.deepEqual(writes,[]);
  }
});
function services(doc){
  const routes={},writes=[];
  const router={use(){},post(p,...handlers){routes[p]=handlers.at(-1)},get(p,...handlers){routes[p]=handlers.at(-1)}};
  const mocks={
    express:{Router:()=>router,json:()=>{}},
    multer:Object.assign(()=>({single(){}}),{memoryStorage:()=>{}}),
    '../db':{one:async()=>doc,ins:async(t,data)=>{writes.push(data);return {id:76}}},
    '../lib/util':{toInt:Number,requireModule:()=>()=>{},flash(){}},
    '../lib/docs':{nextControlNo:async()=>'CERT-1'}
  };
  new Function('require','module',fs.readFileSync(require.resolve('../routes/services.js'),'utf8'))(k=>mocks[k]||{},{});
  const run=async(path='/documents/:id/renew')=>{
    let url;
    await routes[path]({params:{id:32},user:{id:1}},{redirect:v=>url=v});
    return url;
  };
  return {run,writes};
}
test('both ID sources and old misclassified copies route to the resident card',async()=>{
  for(const doc of [{doc_kind:'barangay_id'},{template_name:'Official Barangay ID Card',body:'<p>Official Barangay ID Card issued</p>'},{template_name:'Barangay Identification Card',body:'<p>Official Barangay Identification Card issued</p>'}]){
    const {run,writes}=services({...doc,resident_id:9});
    assert.equal(await run(),'/residents/9/barangay-id?renew=1&side=both&page_mode=id');
    assert.equal(await run('/documents/:id/print'),'/residents/9/barangay-id');
    assert.deepEqual(writes,[]);
  }
});
test('certificate renewal still generates its own control number and print page',async()=>{
  const {run,writes}=services({doc_kind:'certificate',template_id:1,resident_id:9});
  assert.equal(await run(),'/documents/76/print');
  assert.equal(writes[0].control_no,'CERT-1');
});
