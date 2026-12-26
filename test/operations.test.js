const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ejs=require('ejs');
const read=p=>fs.readFileSync(require('node:path').join(__dirname,'..',p),'utf8');
function harness(name='bdrrmc'){
  const routes={},writes=[],messages=[],audit=[];
  const router={use(){},get(path,...handlers){routes['GET '+path]=handlers},post(path,...handlers){routes[path]=handlers}};
  const db={q:async()=>[],one:async()=>null,transaction:fn=>fn(),
    ins:async(table,data)=>{writes.push([table,data]);return {...data,id:42}},
    upd:async(table,id,data)=>writes.push([table,id,data])};
  const u={toInt:v=>parseInt(v,10)||null,clean:v=>String(v??'').trim()||null,requireAdmin:()=>{},
    flash:(req,...args)=>messages.push(args),audit:async(req,...args)=>audit.push(args),
    getSettings:async()=>({}),canScanAllSitios:()=>true,fullName:r=>r.first_name};
  const libs={'express':{Router:()=>router,json:()=>()=>{}},'../db':db,'../lib/util':u,
    '../lib/stats':{orgCategories:()=>[]},'../lib/resident-fields':{active:async()=>[]},'../lib/audience':{orgNames:async()=>[]}};
  new Function('require','module',read('routes/'+name+'.js'))(k=>libs[k]||{},{});
  async function run(path,body={},params={},query={}){
    let output;
    await routes[path].at(-1)({user:{role:'admin',id:7},body,query,params},{
      redirect:url=>output=url,render:(p,data)=>output=data,json:obj=>output=obj});
    return output;
  }
  return {db,u,run,routes,writes,messages,audit};
}
const base='/bdrrmc/disasters',check='/bdrrmc/evacuation/checkin';
test('disaster administration endpoints require admin',()=>{
  const h=harness();
  for(const path of ['/types','/save','/close']) assert.equal(h.routes[base+path][0],h.u.requireAdmin);
});
test('opening check-in does not create an operation',async()=>{
  const h=harness();
  assert.deepEqual((await h.run('GET /bdrrmc/evacuation')).operations,[]);
  assert.equal(h.writes.length,0);
});
test('empty and duplicate disaster types give feedback',async()=>{
  const h=harness();
  await h.run(base+'/types',{name:' '});
  await h.run(base+'/types',{name:'Flood'});
  assert.match(h.messages[0][1],/Enter/);assert.match(h.messages[1][1],/already/);
});
test('disaster type normalized and recorded',async()=>{
  const h=harness();h.db.one=async(sql,args)=>{assert.equal(args[0],'Flash flood');return {id:8}};
  await h.run(base+'/types',{name:' Flash  flood '});
  assert.equal(h.audit[0][2],8);
});
const op={type:3,title:'Practice',center:'Hall'};
test('start requires valid type and rejects duplicate active name and type',async()=>{
  const h=harness();
  await h.run(base+'/save',op);
  h.db.one=async()=>({id:3});
  await h.run(base+'/save',op);
  assert.equal(h.writes.length,0);
  h.db.one=async sql=>sql.includes('disaster_types')?{id:3}:null;
  await h.run(base+'/save',op);
  assert.equal(h.writes[0][1].disaster_type_id,3);
});
test('classify legacy operation without creating another',async()=>{
  const h=harness();h.db.one=async(sql,args)=>sql.includes('lower(title)')?null:{id:args[0]};
  await h.run(base+'/save',{...op,id:4});
  assert.deepEqual(h.writes[0],['disaster_events',4,{title:'Practice',evacuation_center:'Hall',disaster_type_id:3}]);
});
test('cannot close while people remain',async()=>{
  const h=harness();h.db.one=async()=>({id:4});
  await h.run(base+'/close',{id:4});
  assert.match(h.messages[0][1],/everyone/);
});
test('close empty operation',async()=>{
  const h=harness();h.db.one=async sql=>sql.includes('disaster_evacuations')?null:{id:4,title:'Test'};
  await h.run(base+'/close',{id:4});assert.equal(h.audit[0][0],'closed');
});
test('stale operation blocks both check-in and check-out',async()=>{
  const h=harness();
  for(const path of [check,'/bdrrmc/evacuation/:id/checkout'])assert.equal(await h.run(path,{disaster_id:99}),base);
  assert.equal(h.writes.length,0);
});
test('resident ID alone works, duplicate check-in skipped',async()=>{
  const h=harness();let duplicate=false;
  h.db.one=async sql=>sql.includes('FOR UPDATE')?{id:9}:sql.includes('disaster_evacuations')?(duplicate?{id:1}:null):{id:5,first_name:'Test'};
  for(duplicate of [false,true])await h.run(check,{disaster_id:9,resident_id:5});
  assert.equal(h.writes.length,1);assert.equal(h.writes[0][1].disaster_id,9);
});
test('offline check-in only accepted for matching active operation',async()=>{
  const h=harness('offline-sync');
  h.db.one=async(sql,args)=>sql.includes('RETURNING client_uuid')?{}:args[0]===9?{id:9}:null;
  const out=await h.run('/api/offline/sync',{items:[9,8,null].map(id=>({client_uuid:'sample'+id,type:'evacuation_checkin',payload:{disaster_id:id,full_name:'Visitor'}}))});
  assert.deepEqual(out.results.map(r=>r.ok),[true,false,false]);assert.equal(h.writes.length,1);
});
for(const active of [true,false])test('event redirects using saved ID, active='+active,async()=>{
  const h=harness('events');
  assert.equal(await h.run('/events',{title:'Practice',active:active?'1':undefined}),'/events/42');
  assert.equal(h.audit[0][2],42);assert.equal(h.writes[0][1].active,active);
});
test('event with blank title rejected',async()=>{
  const h=harness('events');assert.equal(await h.run('/events',{title:' '}),'/events/new');assert.equal(h.writes.length,0);
});
test('event details render with no attendees',async()=>{
  const h=harness('events');h.db.one=async()=>({id:42,title:'Practice'});
  const locals=await h.run('GET /events/:id',{},{id:42});
  const html=ejs.render(read('views/events/show.ejs').replace(/<%- include\(.*?%>/g,''),{...locals,user:{role:'admin'},canMessage:()=>false});
  assert.match(html,/events\/42\/print/);
});
test('operation management hidden for staff, rows escaped',()=>{
  for(const isManager of [true,false]){
    const row={id:1,title:'<Example>',created_at:new Date(),status:'active'};
    const html=ejs.render(read('views/bdrrmc/disasters.ejs').replace(/<%- include\(.*?%>/g,''),{isManager,operations:[row],types:[{id:1,name:'Flood'}],filter:0,detail:row,visits:[]});
    assert.equal(html.includes('Add type'),isManager);assert.equal(html.includes('Close operation'),isManager);assert.match(html,/&lt;Example&gt;/);
  }
});
test('report builder inline script parses',()=>{
  const src=read('views/residents/print-builder.ejs').match(/<script>([\s\S]+?)<\/script>/)[1];
  new Function(src);
});
test('evacuation requires explicit choice even with one open operation',async()=>{
  const h=harness();
  h.db.q=async()=>[{id:3}];
  const page=await h.run('GET /bdrrmc/evacuation');
  assert.equal(page.activeDisaster,undefined);
  assert.equal(page.operations.length,1);
});
test('selected disaster scopes the roster, never defaults to newest',async()=>{
  const h=harness(), ids=[];
  h.db.q=async(sql,args)=>{
    if(sql.includes('FROM disaster_events d'))return [{id:8},{id:4}];
    if(sql.includes('FROM disaster_evacuations')) ids.push(args[0]);
    return [];
  };
  for(const id of ['4','8','9']){
    const page=await h.run('GET /bdrrmc/evacuation',{},{},{disaster_id:id});
    if(id==='9') assert.equal(page.expired,true);
    else assert.equal(page.activeDisaster.id,+id);
  }
  assert.deepEqual(ids,[4,8]);
});
test('check-in redirect preserves operation and mixed destination fails',async()=>{
  const h=harness();
  h.db.one=async sql=>sql.includes('FOR UPDATE')?{id:8}:null;
  assert.equal(await h.run(check,{disaster_id:8,code:'Visitor'}),'/bdrrmc/evacuation?disaster_id=8');
  assert.equal(await h.run(check,{disaster_id:8,code:'Visitor',event_id:8}),base);
  assert.equal(h.writes.length,1);
});
test('offline sync rejects mixed destinations',async()=>{
  const h=harness('offline-sync');h.db.one=async sql=>sql.includes('SELECT * FROM offline_sync_receipts')?null:{id:8};
  const out=await h.run('/api/offline/sync',{items:['attendance','evacuation_checkin'].map(type=>({client_uuid:type,type,payload:{disaster_id:8,event_id:9}}))});
  for(const item of out.results)assert.match(item.error,/mismatch/);
  assert.equal(h.writes.length,0);
});
test('print link without a disaster goes to the picker',async()=>{
  assert.equal(await harness().run('GET /bdrrmc/evacuation/print'),'/bdrrmc/evacuation?print=1');
});

test('admin manages suggested centers without opening or changing an operation',async()=>{
  const h=harness();
  assert.equal(h.routes['/settings/centers'][0],h.u.requireAdmin);
  let list=['Hall'];
  h.u.clearSettingsCache=()=>{};
  h.db.one=async()=>({value:JSON.stringify(list)});
  h.db.q=async (sql,args)=>{
    assert.doesNotMatch(sql,/disaster_events|disaster_evacuations/);
    if(sql.includes('UPDATE settings')) list=JSON.parse(args[0]);
  };
  for(const action of ['add','add','remove']){
    const url=await h.run('/settings/centers',{action,center_name:'Gym'});
    assert.equal(url,'/settings#operations');
    assert.deepEqual(list,action==='add'?['Hall','Gym']:['Hall']);
  }
});
test('disaster type setup returns to its Settings section',async()=>{
  const h=harness();
  h.db.one=async()=>({id:9});
  assert.equal(await h.run('/bdrrmc/disasters/types',{name:'Storm',source:'settings'}),'/settings#operations');
});

test('check-in deletion requires admin, a reason and the matching operation',async()=>{
  const h=harness(), path='/bdrrmc/evacuation/:id/delete';
  assert.equal(h.routes[path][0],h.u.requireAdmin);
  const rows=[{id:8,operation:3}];
  h.db.one=async(sql,params)=>{
    if(sql.includes('FOR UPDATE')) return {id:params[0],status:'active'};
    assert.match(sql,/DELETE FROM disaster_evacuations WHERE id=\$1 AND disaster_id=\$2/);
    if(rows[0]?.id===params[0]&&rows[0]?.operation===params[1])return rows.pop();
  };
  await h.run(path,{disaster_id:3,reason:' '},{id:8});
  await h.run(path,{disaster_id:9,reason:'mistake'},{id:8});
  assert.equal(rows.length,1);
  assert.equal(h.audit.length,0);
  await h.run(path,{disaster_id:3,reason:'duplicate',source:'history'},{id:8});
  assert.equal(rows.length,0);
  assert.equal(h.audit.length,1);
});
