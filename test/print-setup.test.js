const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const js=require('node:fs').readFileSync(require.resolve('../public/js/print-setup.js'),'utf8');
function run(css){
  const tokens=new Set();
  const root={classList:{toggle:(k,on)=>on?tokens.add(k):tokens.delete(k),contains:k=>tokens.has(k)}};
  const window={};
  const field=value=>({value,selectedOptions:[{text:'Choice'}],parentNode:{},add(){}});
  const inputs=[], style={},sheet={before(){}};
  const ui={firstElementChild:{},querySelector:()=>({}),elements:{paper:field('letter'),orientation:field('portrait'),spacing:field('original')},
    insertBefore(l){inputs.push(l.input);}};
  const document={documentElement:root,currentScript:{dataset:{mode:'paper'}},body:{append(){}},
    querySelector:s=>s.startsWith('body >')?sheet:s.startsWith('button')?{}:null,
    querySelectorAll:()=>[{textContent:css}],getElementById:()=>null,
    createElement(tag){if(tag==='style')return style;if(tag==='form')return ui;
      return {append(input){this.input=input;input.parentNode=this;},get valueAsNumber(){return Number(this.value);}};}};
  vm.runInNewContext(js,{window,document,Option:class{}});
  return {ui,window,inputs,style,setup:()=>tokens.has('bims-setup'),next:()=>ui.onsubmit({preventDefault(){}})};
}
test('format first, preview, change paper and orientation, reset',()=>{
  const p=run('@page {size: letter portrait; margin: .6in;} @page {size: 8.5in 13in; margin: .5in .75in;}');
  assert.ok(p.setup());p.next();assert.ok(!p.setup());
  assert.equal(p.window.bimsPageSize,'8.5in 13in');
  assert.equal(p.window.bimsPageMargin,'0.5in 0.75in 0.5in 0.75in');
  p.next();assert.ok(p.setup());
  const f=p.ui.elements;
  f.paper.value='a4';f.orientation.value='landscape';f.spacing.value='custom';f.spacing.onchange();
  p.inputs.forEach((input,i)=>input.value=i/4);
  p.next();assert.match(p.style.textContent,/size: 297mm 210mm; margin: 0in 0.25in 0.5in 0.75in/);
  p.next();p.ui.onreset({preventDefault(){}});p.next();
  assert.equal(p.window.bimsPageSize,'8.5in 13in');
});
test('custom page dimensions and landscape are preserved',()=>{
  assert.equal(run('@page {size: 10in 7in;}').window.bimsPageSize,'10in 7in');
  assert.equal(run('@page {size: legal landscape;}').window.bimsPageSize,'14in 8.5in');
});

test('A3 and A5 retain metric media without Letter fallback',()=>{
  for (const [key,size] of [['A3','297mm 420mm'],['A5 landscape','210mm 148mm']]){
    const page=run('@page { size: '+key+'; margin: 0; }');
    page.next();
    assert.equal(page.window.bimsPageSize,size);
  }
});
test('automatic fixed previews leave the card or label page rule alone',()=>{
  for(const mode of ['id','label']) vm.runInNewContext(js,{document:{currentScript:{dataset:{mode}}}});
});
