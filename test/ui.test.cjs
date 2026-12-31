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

test('dragging the minimap moves the viewport with the pointer',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Дерево'}]}):json({revision:'0',people:[]}));await tick();await tick();
 const tree=h.el('.tree'),content=h.el('#content'),map=h.el('#tree-map');
 tree.scrollWidth=1000;tree.scrollHeight=800;content.clientWidth=200;content.clientHeight=150;content.scrollLeft=100;content.scrollTop=100;
 content.scrollTo=value=>{content.scrollLeft=value.left;content.scrollTop=value.top};map.getBoundingClientRect=()=>({left:10,top:20,width:200,height:100});map.setPointerCapture=()=>{};
 map.onpointerdown({button:0,pointerId:1,clientX:40,clientY:40,currentTarget:map,preventDefault(){}});
 map.onpointermove({pointerId:1,clientX:60,clientY:50,currentTarget:map});
 assert.equal(content.scrollLeft,200);assert.equal(content.scrollTop,180);
 map.onpointerup({pointerId:1,currentTarget:map});
 map.onpointermove({pointerId:1,clientX:90,clientY:70,currentTarget:map});
 assert.equal(content.scrollLeft,200);assert.equal(content.scrollTop,180);
});

test('clicking the minimap outside the viewport centers and clamps movement',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Дерево'}]}):json({revision:'0',people:[]}));await tick();await tick();
 const tree=h.el('.tree'),content=h.el('#content'),map=h.el('#tree-map');tree.scrollWidth=1000;tree.scrollHeight=800;content.clientWidth=200;content.clientHeight=150;content.scrollLeft=0;content.scrollTop=0;content.scrollTo=value=>{content.scrollLeft=value.left;content.scrollTop=value.top};map.getBoundingClientRect=()=>({left:0,top:0,width:200,height:100});map.setPointerCapture=()=>{};
 map.onpointerdown({button:0,pointerId:1,clientX:200,clientY:100,currentTarget:map,preventDefault(){}});
 assert.equal(content.scrollLeft,800);assert.equal(content.scrollTop,650);
});

test('matches view lets the user explicitly search a selected owned tree',async()=>{
 const calls=[];
 const h=harness(async url=>{calls.push(String(url));if(url==='/api/archives')return json({archives:[{id:'1',name:'Текущее',role:'owner'},{id:'3',name:'Другое',role:'owner'}]});if(String(url).startsWith('/api/matches'))return json({checked:1,truncated:false,matches:[{person:{id:'p',name:'Иван Петров'},other:{id:'q',name:'Петров Иван',archive_id:'3',archive_name:'Другое'},sameYear:false,nameReordered:true,singleName:false}]});return json({revision:'0',people:[{id:'p',name:'Иван Петров'}]})});
 await tick();await tick();await vm.runInContext('view="matches"; renderMatches()',h.context);assert.ok(h.el('#content').innerHTML.includes('Найти совпадения'));
 h.el('#match-target').value='3';await h.el('#match-run').onclick();
 assert.ok(calls.includes('/api/matches?archive=1&other=3'));assert.ok(h.el('#match-results').innerHTML.includes('ПЕТРОВ')||h.el('#match-results').innerHTML.includes('Петров Иван'));
});

test('comparison controls remain visible with one tree and explain how to add another',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Текущее',role:'owner'}]}):json({revision:'0',people:[]}));
 await tick();await tick();await vm.runInContext('view="matches"; renderMatches()',h.context);
 assert.ok(h.el('#content').innerHTML.includes('Найти совпадения'));
 assert.ok(h.el('#content').innerHTML.includes('Добавить ещё дерево'));
 assert.ok(h.el('#content').innerHTML.includes('Импортировать файл в текущее дерево'));
});

test('all-tree mode requests pairwise comparison including trees other than the current one',async()=>{
 const calls=[];
 const h=harness(async url=>{calls.push(String(url));if(url==='/api/archives')return json({archives:[{id:'1',name:'А',role:'owner'},{id:'2',name:'Б',role:'owner'},{id:'3',name:'В',role:'owner'}]});if(String(url).startsWith('/api/matches'))return json({checked:3,truncated:false,matches:[{person:{id:'b',name:'Анна',archive_id:'2',archive_name:'Б'},other:{id:'c',name:'Анна',archive_id:'3',archive_name:'В'},sameYear:false,singleName:true}]});return json({revision:'0',people:[{id:'a',name:'Иван'}]})});
 await tick();await tick();await vm.runInContext('view="matches"; renderMatches()',h.context);assert.ok(h.el('#content').innerHTML.includes('Добавить ещё дерево'));assert.ok(h.el('#content').innerHTML.includes('Все мои деревья — попарно'));
 h.el('#match-target').value='all';await h.el('#match-run').onclick();assert.ok(calls.includes('/api/matches?archive=1&scope=all'));assert.ok(h.el('#match-results').innerHTML.includes('data-open-archive="2"'));assert.ok(h.el('#match-results').innerHTML.includes('data-open-archive="3"'));
});

test('branch highlighting includes descendants through either parent and handles cycles',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Дерево'}]}):json({revision:'0',people:[]}));await tick();await tick();
 const result=vm.runInContext(`Array.from(descendants([{id:'a',father:'c'},{id:'b',mother:'a'},{id:'c',father:'b'},{id:'other',spouse:'a'}], 'a')).sort().join(',')`,h.context);
 assert.equal(result,'a,b,c');
});

test('branch selection can be cleared and does not cross archives',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Первое'},{id:'2',name:'Второе'}]}):json({revision:'0',people:[{id:'a',name:'Предок'},{id:'b',name:'Потомок',father:'a'}]}));await tick();await tick();
 vm.runInContext('branchMode=true; branchRoot="a"; branchArchive=activeArchiveId; render()',h.context);
 assert.ok(h.el('#content').innerHTML.includes('branch-root'));assert.ok(h.el('#content').innerHTML.includes('branch-person'));assert.ok(h.el('#branch-status').textContent.includes('1'));
 h.el('#branch-clear').onclick();assert.equal(vm.runInContext('branchRoot',h.context),null);
 vm.runInContext('branchMode=true; branchRoot="a"; branchArchive=activeArchiveId',h.context);
 await h.el('#archive-select').onchange({target:{value:'2'}});
 assert.equal(vm.runInContext('branchRoot',h.context),null);assert.equal(vm.runInContext('branchMode',h.context),false);
});

test('generation ordering brings parents and children into the same order',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Дерево'}]}):json({revision:'0',people:[]}));await tick();await tick();
 const result=vm.runInContext(`(()=>{const people=[{id:'p1'},{id:'p2'},{id:'c2',father:'p2'},{id:'c1',father:'p1'}];const groups=[people.slice(0,2),people.slice(2)];orderGenerations(groups,people);return groups.map(g=>g.map(p=>p.id).join(',')).join('|')})()`,h.context);
 assert.equal(result,'p1,p2|c1,c2');
});

test('long relationship routes stay in the exterior gutter in both orientations',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Дерево'}]}):json({revision:'0',people:[]}));await tick();await tick();
 assert.equal(vm.runInContext('relationshipPath({along:100,cross:80},{along:500,cross:200},150,450,20,false,true)',h.context),'M 100 80 L 150 80 L 150 20 L 450 20 L 450 200 L 500 200');
 assert.equal(vm.runInContext('relationshipPath({along:100,cross:80},{along:500,cross:200},150,450,20,true,true)',h.context),'M 80 100 L 80 150 L 20 150 L 20 450 L 200 450 L 200 500');
});

test('person panel shows family, photos and opens a relative',async()=>{
 const calls=[];const data=[{id:'p',name:'Анна <Иванова>',birth:'1900',father:'f',spouse:'s',story:'Семейная история'}, {id:'f',name:'Отец'}, {id:'s',name:'Супруг'}, {id:'c',name:'Ребёнок',mother:'p'}];
 const h=harness(async url=>{calls.push(String(url));if(url==='/api/archives')return json({archives:[{id:'1',name:'Дерево'}]});if(String(url).startsWith('/api/photos'))return json({photos:[{id:'22',is_cover:true}]});return json({revision:'0',people:data})});
 await tick();await tick();vm.runInContext('showPersonPanel("p")',h.context);await tick();
 assert.equal(h.el('#person-panel').hidden,false);const markup=h.el('#person-panel').innerHTML;
 assert.ok(markup.includes('Анна &lt;Иванова&gt;'));assert.ok(markup.includes('Отец'));assert.ok(markup.includes('Супруг'));assert.ok(markup.includes('Ребёнок'));assert.ok(markup.includes('Семейная история'));assert.ok(h.el('#panel-photos').innerHTML.includes('photo=22'));assert.ok(calls.includes('/api/photos?archive=1&person=p'));
 h.el('#person-panel').onclick({target:{closest(selector){return selector==='[data-panel-person]'?{dataset:{panelPerson:'c'}}:null}}});await tick();
 assert.equal(vm.runInContext('panelPersonId',h.context),'c');assert.ok(h.el('#person-panel').innerHTML.includes('Ребёнок'));
});

test('late photo responses cannot overwrite another selected person or tree',async()=>{
 let resolvePhotos;const h=harness(async url=>{if(url==='/api/archives')return json({archives:[{id:'1',name:'А'},{id:'2',name:'Б'}]});if(String(url).startsWith('/api/photos')&&String(url).includes('person=a'))return new Promise(resolve=>{resolvePhotos=resolve});if(String(url).startsWith('/api/photos'))return json({photos:[]});return json({revision:'0',people:[{id:'a',name:'Анна'},{id:'b',name:'Борис'}]})});
 await tick();await tick();vm.runInContext('showPersonPanel("a"); showPersonPanel("b")',h.context);await tick();resolvePhotos(json({photos:[{id:'999'}]}));await tick();assert.ok(!h.el('#panel-photos').innerHTML.includes('999'));assert.equal(vm.runInContext('panelPersonId',h.context),'b');
 await h.el('#archive-select').onchange({target:{value:'2'}});assert.equal(h.el('#person-panel').hidden,true);assert.equal(vm.runInContext('panelPersonId',h.context),null);
});

test('generation levels align co-parents and spouses while keeping parents above children',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Дерево'}]}):json({revision:'0',people:[]}));await tick();await tick();
 const result=vm.runInContext(`(()=>{const levels=generationLevels([{id:'grand'},{id:'parent',father:'grand',spouse:'partner'},{id:'partner',spouse:'parent'},{id:'child',father:'parent',mother:'partner'},{id:'sibling',father:'parent'}]);return ['grand','parent','partner','child','sibling'].map(id=>levels.get(id)).join(',')})()`,h.context);
 assert.equal(result,'0,1,1,2,2');
 const conflicting=vm.runInContext(`(()=>{const levels=generationLevels([{id:'a',spouse:'b'},{id:'b',father:'a',spouse:'a'}]);return [levels.get('a'),levels.get('b')].join(',')})()`,h.context);assert.equal(conflicting,'0,1');
});

test('show on tree closes the panel, exits highlight mode and selects the card',async()=>{
 const h=harness(async url=>url==='/api/archives'?json({archives:[{id:'1',name:'Дерево'}]}):String(url).startsWith('/api/photos')?json({photos:[]}):json({revision:'0',people:[{id:'p',name:'Человек'}]}));await tick();await tick();
 const frames=[];h.context.requestAnimationFrame=fn=>frames.push(fn);let selected=false,scrolled=false;
 const card={dataset:{id:'p'},classList:{add(c){if(c==='person-selected')selected=true},remove(){},toggle(){}},scrollIntoView(){scrolled=true}};
 h.context.document.querySelectorAll=selector=>selector==='#content .person'?[card]:[];
 vm.runInContext('view="people"; branchMode=true; showPersonPanel("p")',h.context);
 h.el('#person-panel').onclick({target:{closest(selector){return selector==='[data-panel-locate]'?{}:null}}});
 assert.equal(h.el('#person-panel').hidden,true);assert.equal(vm.runInContext('view',h.context),'tree');assert.equal(vm.runInContext('branchMode',h.context),false);frames.at(-1)();assert.equal(selected,true);assert.equal(scrolled,true);
});

test('clearing comparison ignores an outstanding search response',async()=>{
 let finishSearch;const h=harness(async url=>{if(url==='/api/archives')return json({archives:[{id:'1',name:'А',role:'owner'},{id:'2',name:'Б',role:'owner'}]});if(String(url).startsWith('/api/matches'))return new Promise(resolve=>{finishSearch=resolve});return json({revision:'0',people:[{id:'p',name:'Тест'}]})});
 await tick();await tick();await vm.runInContext('view="matches"; renderMatches()',h.context);h.el('#match-target').value='all';const running=h.el('#match-run').onclick();await tick();h.el('#match-clear').onclick();finishSearch(json({matches:[{person:{name:'А'},other:{name:'А'}}]}));await running;assert.equal(h.el('#match-results').innerHTML,'');assert.equal(h.el('#match-run').disabled,false);
});

test('delete requires matching tree name and switches to remaining archive on success',async()=>{
 let deleted=false;const calls=[];const h=harness(async (url,options)=>{calls.push([String(url),options?.method]);if(url==='/api/archives')return json({archives:deleted?[{id:'2',name:'Оставшееся',role:'owner'}]:[{id:'1',name:'Удаляемое',role:'owner'},{id:'2',name:'Оставшееся',role:'owner'}]});if(options?.method==='DELETE'){deleted=true;return json({ok:true})}return json({revision:'0',people:[]})});
 h.context.alert=()=>{};await tick();await tick();h.context.prompt=()=> 'ошибка';await h.el('#archive-delete').onclick();assert.equal(deleted,false);assert.equal(calls.some(([url,method])=>method==='DELETE'),false);
 h.context.prompt=()=> 'Удаляемое';await h.el('#archive-delete').onclick();assert.ok(calls.some(([url,method])=>method==='DELETE'&&url==='/api/archives?archive=1'));assert.equal(vm.runInContext('activeArchiveId',h.context),'2');assert.equal(h.el('#busy-dialog').open,false);
});
