const { test }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function harness(fetch) {
  const elements=new Map();
  function el(selector) {
    if(!elements.has(selector))elements.set(selector,{value:'',innerHTML:'',textContent:'',hidden:false,files:[],dataset:{},
      classList:{add(){},remove(){},toggle(){}},addEventListener(){},setAttribute(){},querySelector:el,querySelectorAll(){return[]},click(){},showModal(){this.open=true},close(){this.open=false}});
    return elements.get(selector);
  }
  const context={document:{querySelector:el,querySelectorAll(){return[]},body:{classList:{add(){}}}},window:{addEventListener(){}},location:{protocol:'https:'},fetch,localStorage:{getItem(){return null}},console,URL,URLSearchParams,Blob,setTimeout,clearTimeout,requestAnimationFrame(){},alert(){},confirm(){return true},prompt(){return null}};
  vm.createContext(context);vm.runInContext(fs.readFileSync('app.js','utf8'),context);return {context,el};
}
const json=(data,status=200)=>({ok:status<400,status,async json(){return data}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('switching trees requests only the selected archive',async()=>{
  const calls=[];
  const h=harness(async url=>{calls.push(String(url));if(url==='/api/archives')return json({archives:[{id:'1',name:'Первое'},{id:'2',name:'Второе'}]});return json({revision:'0',people:[]})});
  await tick();await tick();assert.ok(calls.includes('/api/archive?archive=1'));
  await h.el('#archive-select').onchange({target:{value:'2'}});
  assert.ok(calls.includes('/api/archive?archive=2'));
  assert.equal(vm.runInContext('activeArchiveId',h.context),'2');
});

test('a failed save can be retried without losing the current data',async()=>{
  let puts=0;const alerts=[];
  const h=harness(async (url,options)=>{
    if(url==='/api/archives')return json({archives:[{id:'1',name:'Дерево'}]});
    if(options?.method==='PUT'){puts++;return puts===1?json({error:'Ошибка'},400):json({revision:'1'})}
    return json({revision:'0',people:[]});
  });
  h.context.alert=message=>alerts.push(message);
  await tick();await tick();
  await vm.runInContext('people=[{id:"1",name:"Тест"}]; save()',h.context);
  assert.equal(h.el('#retry-save').hidden,false);
  await vm.runInContext('save()',h.context);
  assert.equal(puts,2);assert.equal(h.el('#retry-save').hidden,true);
  assert.equal(vm.runInContext('people[0].name',h.context),'Тест');
  assert.equal(alerts.length,1);
});

test('login password visibility toggles without changing its value',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({},401):json({}));await tick();
 const input=h.el('#login-password'),button=h.el('#password-toggle');input.type='password';input.value='secret';
 button.onclick();assert.equal(input.type,'text');assert.equal(input.value,'secret');
 button.onclick();assert.equal(input.type,'password');assert.equal(input.value,'secret');
});
