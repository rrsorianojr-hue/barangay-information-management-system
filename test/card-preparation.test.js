const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../routes/printing.js'),'utf8');
function fixture(){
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
    one:async()=>null,
    ins:async(table,data)=>writes.push([table,data.stage])
  };
  const mocks={
    express:{Router:()=>router,json:()=>{},urlencoded:()=>{}},
    multer:Object.assign(()=>({single(){}}),{memoryStorage:()=>{}}),
    '../db':db,
    '../lib/util':{toInt:Number,today:()=>'2026-12-26',audit:async()=>{},fullName:()=> 'Test',fmtSecret:()=>'',qrDataUrl:async()=>'',esc:String},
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
