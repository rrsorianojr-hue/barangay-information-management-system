const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const ejs=require('ejs');
const read=file=>fs.readFileSync(path.resolve(__dirname,'..',file),'utf8');
function render(view,locals){
  return ejs.render(read('views/'+view+'.ejs').replace(/<%- include\(.*?%>/g,''),locals);
}
test('chooser has no implicit disaster and no camera',()=>{
  const html=render('bdrrmc/choose',{printing:false,operations:[{id:8,title:'Drill',type_name:'Flood',evacuation_center:'School'}],expired:false,isManager:true,canViewModule:()=>true});
  assert.match(html,/name="disaster_id".*required/);
  assert.match(html,/value="" selected disabled/);
  assert.match(html,/Flood · Drill · School/);
  assert.doesNotMatch(html,/evacStartCam/);
});
test('closed event refuses attendance before looking up a resident',async()=>{
  const module={};let queries=0;
  new Function('module','require',read('lib/events.js'))(module,()=>({one:async()=>{queries++;return {active:false}}}));
  const result=await module.exports.record({eventId:8});
  assert.equal(result.ok,false);assert.equal(queries,1);
});
class Field{
  constructor(){this.value='';this.style={};this.classList={add(){}};this.opts=[]}
  addEventListener(type,fn){this[type]=fn}
  append(){}
  setAttribute(){}
  focus(){}
  dispatchEvent(e){this[e.type]?.(e)}
  replaceChildren(...opts){this.opts=opts;this.innerHTML=''}
  add(o){this.opts.push(o)}
  get selectedOptions(){return this.opts.filter(o=>o.value===this.value)}
  querySelectorAll(){return []}
}
async function simulate(html){
  const nodes={},writes=[];
  let ready,camera;
  const el=id=>nodes[id]??=new Field();
  el('attendancePanel').hidden=true;
  const document={getElementById:el,addEventListener:(type,handler)=>ready=handler};
  const BimsOffline={getBootstrapInfo:async()=>({events:[{id:3,title:'Meeting'}]}),getResidents:async()=>[],getOutbox:async()=>[],enqueue:async(...args)=>writes.push(args)};
  class Html5Qrcode{async start(a,b,cb){camera=cb}async stop(){}}
  const window={BimsOffline,Html5Qrcode,addEventListener(){}};
  const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  vm.runInNewContext(script,{window,document,Html5Qrcode,navigator:{onLine:false},URL,URLSearchParams,location:{search:''},Event,Option:class{constructor(text,value){this.text=text;this.value=value}}});
  await ready();
  return {el,writes,scan:text=>camera(text)};
}
test('event mode needs selection, locks event during camera use, queues only attendance',async()=>{
  const {el,writes,scan}=await simulate(render('events/scan',{eventId:0}));
  assert.equal(el('attendancePanel').hidden,true);
  el('attendanceMode').click();
  assert.equal(el('attendancePanel').hidden,false);
  assert.equal(el('startBtn').disabled,true);
  el('eventSelect').value='3';el('eventSelect').change();
  await el('startBtn').click();
  assert.equal(el('eventSelect').disabled,true);
  await scan('https://example.org/verify?no=R1&sig=test');
  assert.equal(writes.length,1);assert.equal(writes[0][0],'attendance');
  assert.equal(writes[0][2].event_id,3);assert.equal(writes[0][2].disaster_id,undefined);
  await el('stopBtn').click();assert.equal(el('eventSelect').disabled,false);
});
test('evacuation QR selects only the scanned family member and waits for confirmation',async()=>{
  const residentsJson=[1,2].map(id=>({id,name:'Test '+id,label:'Test '+id,bid:'R'+id,hhId:7,tags:[]}));
  const html=render('bdrrmc/evacuation',{user:{role:'admin'},settings:{},activeDisaster:{id:8,title:'Drill',type_name:'Flood'},totals:{},evacCenters:[],residentsJson,evacuees:[],sitios:[],hhRows:[],sitioStats:[],householdStats:[]});
  const {el,writes,scan}=await simulate(html);
  await el('evacStartCam').click();
  await scan('https://example.org/verify?no=R2&sig=example');
  assert.equal(el('evacResidentId').value,2);
  const panel=el('evacFamilyPanel').innerHTML;
  assert.match(panel,/value="2" checked/);assert.doesNotMatch(panel,/value="1" checked/);
  assert.equal(writes.length,0);
  assert.match(html,/name="disaster_id" value="8"/);
});
