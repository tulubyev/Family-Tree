'use strict';
const KEY='rodoslovnaya-v1';
const $=s=>document.querySelector(s);
let people=[]; let view='tree'; let editing=null; let search=''; let activeArchiveId=null; let orientation='horizontal'; let photoVersion=0;
let branchMode=false, branchRoot=null, branchArchive=null, branchIds=new Set();
let panelPersonId=null,panelArchiveId=null,panelRequest=0,archiveList=[];
function descendants(list,root){const children=new Map();for(const p of list)for(const parent of [p.father,p.mother])if(parent){if(!children.has(parent))children.set(parent,[]);children.get(parent).push(p.id)}const seen=new Set(),stack=[root];while(stack.length){const current=stack.pop();if(seen.has(current))continue;seen.add(current);for(const child of children.get(current)||[])stack.push(child)}return seen}
const serverMode=location.protocol !== 'file:'; let revision=null; let saveQueue=Promise.resolve(); let saveFailed=false; let pendingSaves=0; let importing=false;
if(!serverMode) try {const saved=JSON.parse(localStorage.getItem(KEY)||'[]');if(Array.isArray(saved)) people=saved;} catch(e){console.error(e)}
const id=()=>globalThis.crypto?.randomUUID?.()||'p'+Date.now()+Math.random().toString(36).slice(2);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function save(){
 if(!serverMode){try{localStorage.setItem(KEY,JSON.stringify(people));return true}catch(e){alert('Не удалось сохранить данные в браузере. Скачайте архив, чтобы не потерять изменения.');return false}}
 const snapshot=JSON.parse(JSON.stringify(people));
 pendingSaves++;
 $('#storage-status').textContent='◌ Сохранение…';
 saveQueue=saveQueue.then(async()=>{
   try{
     const response=await fetch(archiveUrl('/api/archive'),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,people:snapshot})});
     const result=await response.json();if(!response.ok)throw Error(result.error||'Ошибка сохранения.');
     revision=result.revision;saveFailed=false;$('#storage-status').classList.remove('error');$('#storage-status').textContent='◌ Сохранено на сервере';$('#retry-save').hidden=true;
   }catch(e){saveFailed=true;$('#storage-status').classList.add('error');$('#storage-status').textContent='◌ Не сохранено — скачайте архив';$('#retry-save').hidden=false;alert('Не удалось сохранить данные: '+e.message+' Скачайте архив, чтобы не потерять изменения.');}
   finally { pendingSaves--; }
 });
 return saveQueue;
}
function toast(t){const el=$('#toast');el.textContent=t;el.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('show'),3000)}
function archiveUrl(path,person,photo){const params=new URLSearchParams();if(activeArchiveId)params.set('archive',activeArchiveId);if(person)params.set('person',person);if(photo)params.set('photo',photo);if(path==='/api/photo')params.set('v',String(photoVersion));return path+(params.size?'?'+params:'')}
function personCard(p){let years=[p.birth,p.death].filter(Boolean).join(' — ');return `<button class="person${branchIds.has(p.id)?' branch-person':''}${branchRoot===p.id?' branch-root':''}" data-id="${esc(p.id)}"><span class="avatar">${serverMode&&p.has_photo?`<img src="${esc(archiveUrl('/api/photo',p.id))}" alt="">`:esc((p.name||'?').trim()[0]||'?')}</span><span><strong>${esc(p.name||'Без имени')}</strong><small>${esc(years||'Даты не указаны')}</small></span></button>`}
// Align co-parents and spouses where that does not contradict a parent-child chain.
function generationLevels(list){
 const ids=new Set(list.map(p=>p.id)),owner=new Map(list.map(p=>[p.id,p.id])),edges=[];
 const find=id=>{let root=id;while(owner.get(root)!==root)root=owner.get(root);while(id!==root){const next=owner.get(id);owner.set(id,root);id=next}return root};
 for(const p of list)for(const parent of new Set([p.father,p.mother]))if(ids.has(parent)&&parent!==p.id)edges.push([parent,p.id]);
 const reachable=(start,target)=>{const adjacency=new Map();for(const [a,b] of edges){const from=find(a),to=find(b);if(from!==to){if(!adjacency.has(from))adjacency.set(from,[]);adjacency.get(from).push(to)}}const seen=new Set(),stack=[start];while(stack.length){const node=stack.pop();if(node===target)return true;if(seen.has(node))continue;seen.add(node);for(const next of adjacency.get(node)||[])stack.push(next)}return false};
 const merge=(a,b)=>{if(!ids.has(a)||!ids.has(b))return;a=find(a);b=find(b);if(a===b||reachable(a,b)||reachable(b,a))return;owner.set(b,a)};
 for(const p of list)merge(p.father,p.mother);for(const p of list)merge(p.id,p.spouse);
 const roots=new Set(list.map(p=>find(p.id))),children=new Map(),degree=new Map([...roots].map(id=>[id,0])),levels=new Map([...roots].map(id=>[id,0]));
 for(const [a,b] of edges){const from=find(a),to=find(b);if(from===to)continue;if(!children.has(from))children.set(from,new Set());if(!children.get(from).has(to)){children.get(from).add(to);degree.set(to,degree.get(to)+1)}}
 const queue=[...roots].filter(id=>degree.get(id)===0);for(let i=0;i<queue.length;i++){const node=queue[i];for(const child of children.get(node)||[]){levels.set(child,Math.max(levels.get(child),levels.get(node)+1));degree.set(child,degree.get(child)-1);if(degree.get(child)===0)queue.push(child)}}
 return new Map(list.map(p=>[p.id,levels.get(find(p.id))]));
}
// Arrange each generation around its relatives; ties retain the original order.
function orderGenerations(groups,list){
 const depth=new Map(),parents=new Map(),children=new Map();
 groups.forEach((g,i)=>g.forEach(p=>depth.set(p.id,i)));
 for(const p of list){const ids=[...new Set([p.father,p.mother].filter(id=>depth.has(id)))];parents.set(p.id,ids);for(const id of ids){if(!children.has(id))children.set(id,[]);children.get(id).push(p.id)}}
 const sort=(i,neighbors,positions)=>{const original=new Map(groups[i].map((p,n)=>[p.id,n]));const score=p=>{const values=(neighbors.get(p.id)||[]).filter(id=>positions.has(id)).map(id=>positions.get(id));return values.length?values.reduce((a,b)=>a+b,0)/values.length:original.get(p.id)};groups[i].sort((a,b)=>score(a)-score(b)||original.get(a.id)-original.get(b.id))};
 for(let pass=0;pass<6;pass++){for(let i=1;i<groups.length;i++)sort(i,parents,new Map(groups[i-1].map((p,n)=>[p.id,n])));for(let i=groups.length-2;i>=0;i--)sort(i,children,new Map(groups[i+1].map((p,n)=>[p.id,n])))}
 return groups;
}
// Coordinates are along the generation axis and across it, independent of orientation.
function relationshipPath(a,b,startGap,endGap,gutter,vertical,longEdge){
 const pts=longEdge?[[a.along,a.cross],[startGap,a.cross],[startGap,gutter],[endGap,gutter],[endGap,b.cross],[b.along,b.cross]]:[[a.along,a.cross],[startGap,a.cross],[startGap,b.cross],[b.along,b.cross]];
 return pts.map(([along,cross],i)=>`${i?'L':'M'} ${vertical?cross:along} ${vertical?along:cross}`).join(' ');
}
function render(){if(branchArchive!==activeArchiveId){branchRoot=null;branchMode=false;branchArchive=activeArchiveId}if(branchRoot&&!people.some(p=>p.id===branchRoot))branchRoot=null;branchIds=branchRoot?descendants(people,branchRoot):new Set();$('#branch-controls').hidden=view!=='tree';$('#branch-mode').setAttribute('aria-pressed',String(branchMode));$('#branch-mode').classList.toggle('selected',branchMode);$('#branch-clear').hidden=!branchRoot;$('#branch-status').textContent=branchRoot?'Подсвечены потомки: '+(people.find(p=>p.id===branchRoot)?.name||'')+' — '+(branchIds.size-1):branchMode?'Выберите предка на дереве.':'Включите режим и выберите предка на дереве.';const query=search.trim().toLocaleLowerCase();const found=people.filter(p=>(p.name||'').toLocaleLowerCase().includes(query));const links=people.reduce((n,p)=>n+(p.father?1:0)+(p.mother?1:0)+(p.spouse&&p.id<p.spouse?1:0),0);$('#count').textContent=people.length;$('#people-count').textContent=`${people.length} человек`;$('#families-count').textContent=`${links} связей`;$('#title').textContent=view==='tree'?'Семейное древо':view==='people'?'Все родственники':'Возможные совпадения';$('#crumb').textContent=view==='tree'?'Древо':view==='people'?'Люди':'Совпадения';$('#subtitle').textContent=view==='tree'?'История вашей семьи начинается с имён и связей.':view==='people'?'Имена, даты и воспоминания вашей семьи.':'Похожие записи в ваших деревьях. Проверьте каждую пару самостоятельно.';document.querySelectorAll('.nav').forEach(n=>n.classList.toggle('active',n.dataset.view===view));const content=$('#content');$('#tree-map').hidden=true;if(view==='matches'){renderMatches();return}if(!people.length){content.innerHTML=`<div class="empty"><div class="empty-icon">✳</div><h2>Начните свою семейную историю</h2><p>Добавьте первого родственника или загрузите существующее древо из файла.</p><div class="empty-actions"><button class="primary" data-action="add">＋ Добавить человека</button><button class="outline" data-action="import">Импортировать файл</button></div><div class="hint">Поддерживаются GEDCOM, JSON и CSV</div></div>`;return}if(!found.length){content.innerHTML='<div class="empty"><h2>Никого не нашли</h2><p>Попробуйте изменить поисковый запрос.</p></div>';return}if(view==='people'||query){content.innerHTML=`<div class="people-list">${found.map(personCard).join('')}</div>`;return}
const memo=generationLevels(people);const groups=new Map();people.forEach(p=>{const d=memo.get(p.id);if(!groups.has(d))groups.set(d,[]);groups.get(d).push(p)});const sorted=[...groups].sort((a,b)=>a[0]-b[0]);orderGenerations(sorted.map(([,ps])=>ps),people);const longCount=people.reduce((n,p)=>n+[p.father,p.mother].filter(id=>id&&memo.has(id)&&memo.get(p.id)-memo.get(id)>1).length,0);const gutter=Math.min(240,55+longCount*7);content.innerHTML=`<div class="tree ${orientation==='vertical'?'vertical':''}" style="--route-gutter:${gutter}px"><svg aria-hidden="true"></svg>${sorted.map(([d,ps])=>`<div class="generation" data-depth="${d}">${ps.map(personCard).join('')}</div>`).join('')}</div>`;requestAnimationFrame(drawLines)}
function drawLines(){
 const tree=$('.tree');if(!tree)return;const svg=tree.querySelector('svg'),box=tree.getBoundingClientRect(),vertical=orientation==='vertical';
 const cards=new Map([...tree.querySelectorAll('.person')].map(e=>[e.dataset.id,e]));const generations=[...tree.querySelectorAll('.generation')];const generationIndex=new Map(generations.map((g,i)=>[g,i]));
 const rects=generations.map(g=>g.getBoundingClientRect());let paths='',longIndex=0;
 for(const p of people){const child=cards.get(p.id);if(!child)continue;for(const par of [p.father,p.mother]){const parent=cards.get(par);if(!parent)continue;
  const from=generationIndex.get(parent.closest('.generation')),to=generationIndex.get(child.closest('.generation'));if(from===undefined||to===undefined||to<=from)continue;
  const a=parent.getBoundingClientRect(),b=child.getBoundingClientRect(),longEdge=to-from>1;
  const start=vertical?{along:a.bottom-box.top,cross:a.left+a.width/2-box.left}:{along:a.right-box.left,cross:a.top+a.height/2-box.top};
  const end=vertical?{along:b.top-box.top,cross:b.left+b.width/2-box.left}:{along:b.left-box.left,cross:b.top+b.height/2-box.top};
  const after=vertical?(rects[from].bottom+rects[from+1].top)/2-box.top:(rects[from].right+rects[from+1].left)/2-box.left;
  const before=vertical?(rects[to-1].bottom+rects[to].top)/2-box.top:(rects[to-1].right+rects[to].left)/2-box.left;
  const gutter=18+(longEdge?longIndex++%30:0)*7;const route=relationshipPath(start,end,after,before,gutter,vertical,longEdge);
  paths+=`<path${branchIds.has(par)&&branchIds.has(p.id)?' class="branch-line"':''} d="${route}"/>`;
 }}svg.setAttribute('width',tree.scrollWidth);svg.setAttribute('height',tree.scrollHeight);svg.innerHTML=paths;drawMap();
}
function drawMap(){
 const tree=$('.tree'),content=$('#content'),map=$('#tree-map');if(!tree||view!=='tree'||search){map.hidden=true;return}
 const w=Math.max(tree.scrollWidth,content.clientWidth),h=Math.max(tree.scrollHeight,content.clientHeight),box=tree.getBoundingClientRect();
 const rects=[...tree.querySelectorAll('.person')].map(el=>{const r=el.getBoundingClientRect();return `<rect x="${r.left-box.left}" y="${r.top-box.top}" width="${r.width}" height="${r.height}" rx="4" fill="${branchIds.has(el.dataset.id)?'#c59fbd':'#adcab7'}"/>`}).join('');
 const screen=`<rect x="${content.scrollLeft}" y="${content.scrollTop}" width="${Math.min(content.clientWidth,w)}" height="${Math.min(content.clientHeight,h)}" rx="${Math.max(w,h)/200}" fill="#b8ddca" fill-opacity="0.55" stroke="#5b9878" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
 const svg=map.querySelector('svg');svg.setAttribute('viewBox',`0 0 ${w} ${h}`);svg.setAttribute('preserveAspectRatio','none');svg.innerHTML=rects+screen;map.hidden=false;
}
async function renderMatches(){
 const target=$('#content');if(!serverMode){target.innerHTML='<div class="empty"><h2>Совпадения доступны на сервере</h2><p>Загрузите несколько деревьев в свой аккаунт.</p></div>';return}
 const currentId=activeArchiveId;target.innerHTML='<div class="empty"><p>Загружаем список деревьев…</p></div>';
 try{
  const response=await fetch('/api/archives',{cache:'no-store'});const data=await response.json();if(!response.ok)throw Error(data.error||'Не удалось получить деревья.');if(view!=='matches'||activeArchiveId!==currentId)return;
  const others=data.archives.filter(a=>a.role==='owner'&&a.id!==currentId),canSearch=others.length>0;
  target.innerHTML=`<div class="matches-panel"><h2>Сравнить деревья</h2><p>Сравнивайте деревья, которые загрузили в свой аккаунт. Доступны GEDCOM, GEDZIP, JSON и CSV.</p><div class="matches-controls"><label>Выберите режим сравнения<select id="match-target" ${others.length?'':'disabled'}>${others.length?'<option value="all">Все мои деревья — попарно</option>':'<option value="">Других деревьев пока нет</option>'}${others.map(a=>`<option value="${esc(a.id)}">Текущее дерево и «${esc(a.name)}»</option>`).join('')}</select></label><button class="primary" id="match-run" type="button" ${canSearch?'':'disabled'}>Найти совпадения</button><button class="outline" id="match-clear" type="button">Очистить результаты</button></div><div class="matches-setup"><p>${!others.length?'Чтобы начать сравнение, добавьте ещё одно дерево и импортируйте в него файл.':'Можно добавить ещё деревья и сравнить все загруженные деревья между собой.'}</p><button class="outline" id="match-new-tree" type="button">＋ Добавить ещё дерево</button>${!people.length?'<p>Текущее дерево пусто. Загрузите в него файл перед поиском.</p><button class="outline" id="match-import-current" type="button">Импортировать файл в текущее дерево</button>':''}</div><p class="match-help">Сравниваем слова имени без учёта их порядка, «е» и «ё», а также год рождения, если он указан в обеих карточках. Разные годы не показываются. Результаты нужно проверить вручную.</p><div id="match-results" aria-live="polite"></div></div>`;
  let matchRequest=0;$('#match-clear').onclick=()=>{matchRequest++;$('#match-results').innerHTML='';$('#match-run').disabled=!canSearch};
  $('#match-new-tree').onclick=()=>$('#archive-new').click();
  if(!people.length)$('#match-import-current').onclick=()=>$('#file').click();
  $('#match-run').onclick=async()=>{
   const button=$('#match-run'),results=$('#match-results'),chosen=$('#match-target').value;await saveQueue;
   if(saveFailed){alert('Сначала скачайте или сохраните текущее дерево.');return}
   if(view!=='matches'||activeArchiveId!==currentId)return;
   const request=++matchRequest;button.disabled=true;results.textContent='Ищем совпадения…';
   try{
    const params=new URLSearchParams({archive:currentId});if(chosen==='all')params.set('scope','all');else params.set('other',chosen);
    const response=await fetch('/api/matches?'+params);const found=await response.json();if(!response.ok)throw Error(found.error||'Ошибка поиска.');if(view!=='matches'||activeArchiveId!==currentId||request!==matchRequest)return;
    if(!found.matches.length){results.innerHTML=`<p class="matches-empty">Совпадений не найдено. Проверено карточек: ${Number(found.checked)||0}.${found.truncated?' Поиск ограничен; попробуйте сравнить конкретную пару деревьев.':''}</p>`;return}
    const side=p=>`<div class="match-side"><strong>${esc(p.name)}</strong><small>${esc(p.archive_name||'Текущее дерево')}${p.birth?' · '+esc(p.birth):''}</small><button type="button" class="match-open" data-open-archive="${esc(p.archive_id||currentId)}" data-open-person="${esc(p.id)}">Открыть карточку</button></div>`;
    results.innerHTML=`<p class="matches-summary">Найдено пар: ${found.matches.length}.${found.truncated?' Результаты ограничены; уточните выбор деревьев.':''} Каждая пара требует проверки.</p><div class="matches-list">${found.matches.map(m=>`<div class="match-row">${side(m.person)}<span class="match-between" aria-hidden="true">↔</span>${side(m.other)}<small class="match-reason">${m.sameYear?'Совпадает год рождения':'Дата рождения не указана в одной из записей'}${m.singleName?' · Указано только одно имя':''}${m.nameReordered?' · Порядок слов имени различается':''}</small></div>`).join('')}</div>`;
   }catch(error){if(request===matchRequest)results.textContent='Не удалось найти совпадения: '+error.message}finally{if(request===matchRequest)button.disabled=false}
  };
 }catch(error){target.textContent='Не удалось загрузить список деревьев: '+error.message}
}
function closePersonPanel(){document.querySelectorAll('#content .person').forEach(el=>el.classList.remove('person-selected'));panelPersonId=null;panelArchiveId=null;panelRequest++;$('#person-panel').hidden=true;$('#person-panel').innerHTML='';requestAnimationFrame(drawLines)}
function showPersonPanel(personId){
 const person=people.find(p=>p.id===personId);if(!person){closePersonPanel();return}panelPersonId=personId;panelArchiveId=activeArchiveId;
 const byId=new Map(people.map(p=>[p.id,p]));const relatives=[['Отец',byId.get(person.father)],['Мать',byId.get(person.mother)],['Супруг или супруга',byId.get(person.spouse)],...people.filter(p=>p.father===person.id||p.mother===person.id).map(p=>['Ребёнок',p])].filter(([,p])=>p);
 document.querySelectorAll('#content .person').forEach(el=>el.classList.toggle('person-selected',el.dataset.id===personId));const panel=$('#person-panel');panel.hidden=false;panel.innerHTML=`<div class="panel-head"><span>КАРТОЧКА ЧЕЛОВЕКА</span><button type="button" class="panel-close" data-panel-close aria-label="Закрыть карточку">×</button></div><div class="panel-profile"><div class="panel-portrait">${serverMode&&person.has_photo?`<img src="${esc(archiveUrl('/api/photo',person.id))}" alt="">`:esc((person.name||'?').trim()[0]||'?')}</div><div><h2>${esc(person.name||'Без имени')}</h2><p>${esc([person.birth,person.death].filter(Boolean).join(' — ')||'Даты не указаны')}</p></div></div><div class="panel-actions"><button type="button" class="primary panel-edit" data-panel-edit>Редактировать</button><button type="button" class="outline" data-panel-locate>Показать на дереве</button></div><section class="panel-section"><h3>Основное</h3><dl><div><dt>Рождение</dt><dd>${esc(person.birth||'Не указано')}</dd></div><div><dt>Место рождения</dt><dd>${esc(person.place||'Не указано')}</dd></div><div><dt>Дата смерти</dt><dd>${esc(person.death||'Не указана')}</dd></div></dl></section><section class="panel-section"><h3>Семья</h3>${relatives.length?`<ul class="panel-relatives">${relatives.map(([role,p])=>`<li><span>${role}</span><button type="button" data-panel-person="${esc(p.id)}">${esc(p.name||'Без имени')} <span aria-hidden="true">→</span></button></li>`).join('')}</ul>`:'<p class="panel-muted">Родственные связи пока не указаны.</p>'}</section><section class="panel-section"><div class="panel-section-head"><h3>Фотографии</h3>${serverMode?'<button type="button" class="panel-link" data-panel-edit>Управлять</button>':''}</div><div id="panel-photos" class="panel-photos">${serverMode?'Загружаем фотографии…':'Фотографии доступны в серверной версии.'}</div></section><section class="panel-section"><h3>Семейная история</h3><p class="panel-story">${person.story?esc(person.story):'История пока не добавлена.'}</p></section>`;
 requestAnimationFrame(drawLines);const request=++panelRequest,archive=activeArchiveId;
 if(serverMode)fetch(archiveUrl('/api/photos',personId),{cache:'no-store'}).then(async response=>{const data=await response.json();if(!response.ok)throw Error(data.error||'Ошибка загрузки');return data.photos}).then(photos=>{if(request!==panelRequest||panelPersonId!==personId||activeArchiveId!==archive)return;$('#panel-photos').innerHTML=photos.length?photos.map(photo=>`<a href="${esc(archiveUrl('/api/photo',personId,photo.id))}" target="_blank" rel="noopener" aria-label="Открыть фотографию"><img src="${esc(archiveUrl('/api/photo',personId,photo.id))}" alt="${photo.is_cover?'Основная фотография':'Фотография'}"></a>`).join(''):'Фотографии пока не добавлены.'}).catch(()=>{if(request===panelRequest&&panelPersonId===personId&&activeArchiveId===archive)$('#panel-photos').textContent='Не удалось загрузить фотографии.'});
}
$('#person-panel').onclick=e=>{if(e.target.closest('[data-panel-close]')){closePersonPanel();return}const relative=e.target.closest('[data-panel-person]');if(relative){showPersonPanel(relative.dataset.panelPerson);return}if(e.target.closest('[data-panel-locate]')){const personId=panelPersonId;view='tree';search='';branchMode=false;$('#search').value='';closePersonPanel();render();requestAnimationFrame(()=>{const card=[...document.querySelectorAll('#content .person')].find(el=>el.dataset.id===personId);if(card){card.classList.add('person-selected');card.scrollIntoView({block:'center',inline:'center',behavior:'smooth'});toast('Человек выделен на дереве')}else toast('Человек не найден на дереве')});return}if(e.target.closest('[data-panel-edit]')){const person=people.find(p=>p.id===panelPersonId);if(person)edit(person)}};
async function openMatchedPerson(archiveId,personId){
 await saveQueue;if(saveFailed){alert('Сначала скачайте или сохраните текущее дерево.');return}
 const previous=activeArchiveId,previousView=view,previousSearch=search;closePersonPanel();activeArchiveId=archiveId;$('#archive-select').value=archiveId;view='people';search='';$('#search').value='';
 try{const loaded=await loadArchive();if(!loaded)throw Error('Необходим повторный вход.');const person=people.find(p=>p.id===personId);if(person)showPersonPanel(person.id);else alert('Карточка больше не найдена.');}
 catch(error){activeArchiveId=previous;view=previousView;search=previousSearch;$('#search').value=previousSearch;$('#archive-select').value=previous;render();alert('Не удалось открыть карточку: '+error.message)}
}

function edit(person=null){editing=person?.id||null;const f=$('#person-form');f.reset();$('#form-title').textContent=person?'Карточка родственника':'Новый человек';$('#delete').hidden=!person;$('#photo-controls').hidden=!person||!serverMode;$('#photo-after-save').hidden=Boolean(person)||!serverMode;$('#photo-gallery').innerHTML='';$('#photo-thumb').innerHTML=person?.has_photo?`<img src="${esc(archiveUrl('/api/photo',person.id))}" alt="Фото">`:'✳';for(const key of ['father','mother','spouse']){const sel=f.elements[key];sel.innerHTML='<option value="">Не указан(а)</option>'+people.filter(p=>p.id!==editing).map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}if(person)for(const key of ['name','birth','death','place','story','father','mother','spouse'])f.elements[key].value=person[key]||'';$('#editor').showModal();if(person&&serverMode)loadPhotos(person.id)}
$('#person-form').addEventListener('submit',e=>{e.preventDefault();const f=e.currentTarget;const p=Object.fromEntries(['name','birth','death','place','story','father','mother','spouse'].map(k=>[k,f.elements[k].value.trim()]));p.id=editing||id();if(p.father&&p.father===p.mother){alert('Отец и мать должны быть разными людьми.');return}const index=people.findIndex(x=>x.id===p.id);const ancestors=(x,seen=new Set())=>{if(!x||seen.has(x))return false;if(x===p.id)return true;seen.add(x);const q=people.find(o=>o.id===x);return q&&(ancestors(q.father,seen)||ancestors(q.mother,seen))};if(ancestors(p.father)||ancestors(p.mother)){alert('Эта связь создаёт замкнутый круг в родословной.');return}const old=index>=0?people[index]:null;if(old?.has_photo)p.has_photo=true;if(old?.spouse&&old.spouse!==p.spouse){const previous=people.find(x=>x.id===old.spouse);if(previous?.spouse===p.id)previous.spouse=''}if(p.spouse){const partner=people.find(x=>x.id===p.spouse);if(partner){const previous=people.find(x=>x.id===partner.spouse);if(previous&&previous.id!==p.id&&previous.spouse===partner.id)previous.spouse='';partner.spouse=p.id}}if(index>=0)people[index]=p;else people.push(p);save();$('#editor').close();render();if(panelPersonId===p.id&&panelArchiveId===activeArchiveId)showPersonPanel(p.id);toast('Карточка обновлена')});
$('#delete').onclick=()=>{if(!confirm('Удалить этого человека, его связи и фотографию?'))return;people=people.filter(p=>p.id!==editing);people.forEach(p=>['father','mother','spouse'].forEach(k=>{if(p[k]===editing)p[k]=''}));save();$('#editor').close();if(panelPersonId===editing)closePersonPanel();render();toast('Человек удалён')};document.querySelectorAll('.close').forEach(b=>b.onclick=()=>$('#editor').close());$('#add').onclick=()=>edit();$('#open-matches').onclick=()=>{closePersonPanel();view='matches';render()};document.querySelectorAll('.nav').forEach(b=>b.onclick=()=>{view=b.dataset.view;if(view==='matches')closePersonPanel();render()});$('#search').oninput=e=>{search=e.target.value;render()};$('#content').onclick=e=>{const other=e.target.closest('[data-open-archive]');if(other){openMatchedPerson(other.dataset.openArchive,other.dataset.openPerson);return}const card=e.target.closest('[data-id]');if(card){if(branchMode&&view==='tree'){const content=$('#content'),left=content.scrollLeft,top=content.scrollTop;branchRoot=card.dataset.id;branchArchive=activeArchiveId;render();content.scrollLeft=left;content.scrollTop=top}else showPersonPanel(card.dataset.id);}if(e.target.closest('[data-action="add"]'))edit();if(e.target.closest('[data-action="import"]'))$('#file').click()};$('#import').onclick=()=>$('#file').click();
function normalize(list){if(!Array.isArray(list))throw Error('В файле нет списка людей.');const ids=new Set();return list.map(x=>{if(!x||typeof x!=='object'||Array.isArray(x))throw Error('Некорректная карточка человека.');const p={};for(const k of ['id','name','birth','death','place','story','father','mother','spouse'])p[k]=String(x[k]||'');if(!p.id.trim())p.id=id();if(!p.name.trim())p.name='Имя не указано';if(ids.has(p.id))throw Error('В файле есть повторяющиеся идентификаторы.');ids.add(p.id);return p})}
function parseGedcom(text){const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);const persons=new Map(),families=new Map();let record=null,section='',last='';for(const line of lines){const m=line.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?([A-Za-z0-9_]+)(?:\s+(.*))?$/);if(!m)continue;const level=+m[1],ref=m[2],tag=m[3].toUpperCase(),val=m[4]||'';if(level===0){section='';last='';if(tag==='INDI'&&ref){record={id:ref,name:'',birth:'',death:'',place:'',story:'',father:'',mother:'',spouse:'',given:'',surname:''};persons.set(ref,record)}else if(tag==='FAM'&&ref){record={children:[]};families.set(ref,record)}else record=null;continue}if(!record)continue;if(record.children){if(level===1&&tag==='HUSB')record.husband=val;if(level===1&&tag==='WIFE')record.wife=val;if(level===1&&tag==='CHIL')record.children.push(val);continue}if(level===1){section=tag;last='';if(tag==='NAME')record.name=val.replace(/\//g,'').trim();if(tag==='NOTE'&&!val.startsWith('@')){record.story+=(record.story?'\n':'')+val;last='story'}}else if(level===2){if(section==='NAME'&&tag==='GIVN')record.given=val;if(section==='NAME'&&tag==='SURN')record.surname=val;if(tag==='DATE'&&section==='BIRT')record.birth=val;if(tag==='DATE'&&section==='DEAT')record.death=val;if(tag==='PLAC'&&section==='BIRT')record.place=val;if((tag==='CONT'||tag==='CONC')&&last==='story')record.story+=(tag==='CONT'?'\n':'')+val}}
for(const fam of families.values()){const a=persons.get(fam.husband),b=persons.get(fam.wife);if(a&&b){if(!a.spouse)a.spouse=b.id;if(!b.spouse)b.spouse=a.id}for(const c of fam.children){const p=persons.get(c);if(p){p.father=fam.husband||'';p.mother=fam.wife||''}}}if(!persons.size)throw Error('В GEDCOM не найдены записи людей.');return [...persons.values()].map(p=>{if(!p.name.trim())p.name=[p.given,p.surname].filter(Boolean).join(' ').trim();delete p.given;delete p.surname;return p})}
function parseCsv(s){const rows=[];let row=[],cell='',quoted=false;for(let i=0;i<s.length;i++){let c=s[i];if(c==='"'){if(quoted&&s[i+1]==='"'){cell+='"';i++}else quoted=!quoted}else if(c===','&&!quoted){row.push(cell);cell=''}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&s[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell=''}else cell+=c}if(quoted)throw Error('Незакрытые кавычки в CSV.');row.push(cell);if(row.some(x=>x.trim()))rows.push(row);if(!rows.length)throw Error('CSV пуст.');const headers=rows.shift().map(x=>x.replace(/^\uFEFF/,'').trim().toLowerCase());if(!headers.includes('name')&&!headers.includes('имя'))throw Error('CSV должен содержать столбец name или имя.');return rows.map(r=>{const o={};headers.forEach((h,i)=>o[({имя:'name',рождение:'birth',смерть:'death',место:'place',история:'story'}[h]||h)]=r[i]||'');return o})}
$('#file').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file)return;
 try{
  if(people.some(p=>p.has_photo))throw Error('В текущем дереве есть фотографии. Создайте новое дерево для импорта, чтобы случайно не заменить связи с фотографиями.');
  if(/\.(gdz|zip)$/i.test(file.name)){
   if(!serverMode)throw Error('Импорт пакетов с фотографиями доступен после входа на сайт.');
   if(file.size>50*1024*1024)throw Error('Пакет больше 50 МБ.');
   await saveQueue;if(saveFailed)throw Error('Сначала скачайте или сохраните текущий архив.');
   if(people.length&&!confirm(`Импорт заменит текущий архив (${people.length} человек). Сначала скачайте его, если он нужен. Продолжить?`))return;
   if(!confirm('Пакет импортирует поддерживаемые данные и фотографии JPEG, PNG или WebP. Часть событий и источников из других программ может не перенестись. Сохраните исходный файл. Продолжить?'))return;
   const pendingArchive=activeArchiveId;const params=new URLSearchParams({archive:pendingArchive,revision});
   importing=true;$('#busy-dialog').showModal();
   try{
    const response=await fetch('/api/import/gedzip?'+params,{method:'POST',headers:{'Content-Type':'application/zip'},body:file});const result=await response.json();if(!response.ok)throw Error(result.error||'Ошибка импорта.');
    try{const loaded=await loadArchive();if(!loaded)throw Error('Необходим повторный вход.')}catch(reloadError){saveFailed=true;$('#storage-status').classList.add('error');$('#storage-status').textContent='◌ Обновите страницу для просмотра архива';alert('Архив сохранён на сервере, но обновить страницу не удалось. Обновите страницу и войдите снова. Исходный пакет сохраните.');return}
    alert(`Импортировано: ${result.people} человек, фотографий: ${result.photos}.`+(result.ignoredFiles?` Файлов без ссылки на карточки: ${result.ignoredFiles}. Сохраните исходный пакет.`:''));
   }finally{importing=false;$('#busy-dialog').close()}
   return;
  }
  const text=await file.text();let list;
  if(/\.(ged|gedcom)$/i.test(file.name))list=parseGedcom(text);
  else if(/\.json$/i.test(file.name)){const data=JSON.parse(text);list=Array.isArray(data)?data:data.people}
  else if(/\.csv$/i.test(file.name))list=parseCsv(text);
  else throw Error('Выберите GEDCOM, GEDZIP, JSON или CSV.');
  const unnamed=Array.isArray(list)?list.filter(p=>!String(p?.name||'').trim()).length:0;list=normalize(list);
  if(people.length&&!confirm(`Импорт заменит текущий архив (${people.length} человек). Сначала скачайте его, если он нужен. Продолжить?`))return;
  closePersonPanel();people=list;save();render();toast(`Импортировано: ${people.length} человек${unnamed?`; без имени: ${unnamed}`:''}`);
 }catch(err){alert('Не удалось импортировать файл: '+err.message)}
};
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
$('#export').onclick=()=>$('#export-dialog').showModal();
$('#export-close').onclick=()=>$('#export-dialog').close();
$('#export-json').onclick=()=>{if(people.some(p=>p.has_photo)&&!confirm('JSON содержит данные дерева, но не фотографии. Фотографии хранятся на сервере и входят в резервную копию базы. Скачать JSON?'))return;download(new Blob([JSON.stringify({format:'rodoslovnaya',version:1,people},null,2)],{type:'application/json'}),'семейный-архив.json');$('#export-dialog').close()};
async function exportServer(format){
 if(!serverMode){alert('Экспорт GEDCOM доступен после входа на сайт.');return}
 await saveQueue;if(saveFailed){alert('Сначала сохраните данные. Для несохранённых изменений используйте JSON.');return}
 try{const response=await fetch(archiveUrl('/api/export/'+format));if(!response.ok){const data=await response.json();throw Error(data.error||'Ошибка экспорта.')}const blob=await response.blob();download(blob,format==='gedzip'?'семейное-древо.gdz':'семейное-древо.ged');$('#export-dialog').close()}catch(err){alert('Не удалось скачать файл: '+err.message)}
}
$('#export-ged').onclick=()=>exportServer('gedcom');$('#export-gdz').onclick=()=>exportServer('gedzip');
$('#busy-dialog').oncancel=e=>e.preventDefault();
$('#demo').onclick=()=>{if(people.length&&!confirm('Пример заменит текущий архив. Сначала скачайте его, если он нужен. Продолжить?'))return;closePersonPanel();people=[{id:'a',name:'Иван Соколов',birth:'1923',place:'Иркутск',story:'Любил рассказывать истории о семье.'},{id:'b',name:'Мария Соколова',birth:'1927',story:'Хранила семейные фотографии.'},{id:'c',name:'Елена Соколова',birth:'1952',father:'a',mother:'b',spouse:'d'},{id:'d',name:'Алексей Соколов',birth:'1950',spouse:'c'},{id:'e',name:'Анна Соколова',birth:'1980',father:'d',mother:'c'}];save();view='tree';render();toast('Открыт пример семейного древа')};window.addEventListener('resize',drawLines);window.addEventListener('beforeunload',event=>{if(serverMode&&(saveFailed||pendingSaves||importing)){event.preventDefault();event.returnValue='';}});$('#retry-save').onclick=()=>save();
async function loadArchives(){
 const response=await fetch('/api/archives',{cache:'no-store'});
 if(response.status===401){await refreshRegistrationOptions();$('#login').showModal();return false}
 if(!response.ok)throw Error('Не удалось загрузить список деревьев.');
 const data=await response.json();if(!data.archives.length)throw Error('В аккаунте нет доступного дерева.');archiveList=data.archives;
 if(!data.archives.some(a=>a.id===activeArchiveId))activeArchiveId=data.archives[0].id;
 $('#archive-select').innerHTML=data.archives.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');$('#archive-select').value=activeArchiveId;return true;
}
$('#archive-select').onchange=async e=>{
 const requested=e.target.value;await saveQueue;
 if(saveFailed){e.target.value=activeArchiveId;alert('Сначала скачайте или сохраните текущий архив.');return}
 const previous=activeArchiveId;closePersonPanel();activeArchiveId=requested;search='';$('#search').value='';
 try{await loadArchive()}catch(err){activeArchiveId=previous;e.target.value=previous;alert('Не удалось открыть дерево: '+err.message)}
};
$('#archive-delete').onclick=async()=>{
 await saveQueue;if(saveFailed||importing){alert('Сначала завершите импорт и сохраните изменения.');return}
 const target=archiveList.find(a=>a.id===activeArchiveId);if(!target||target.role!=='owner'){alert('Удалить дерево может только его владелец.');return}
 if(archiveList.length<2){alert('Последнее доступное дерево удалить нельзя. Сначала создайте другое.');return}
 if(!confirm(`Удалить дерево «${target.name}» вместе со всеми карточками, связями и фотографиями? Это действие необратимо. Сначала сохраните резервную копию, если она нужна.`))return;
 if(prompt(`Для подтверждения введите название дерева: ${target.name}`)!==target.name){alert('Удаление отменено.');return}
 const busy=$('#busy-dialog'),message=$('#busy-dialog .busy-panel');message.textContent='Удаляем дерево…';busy.showModal();let removed=false;
 try{const response=await fetch(archiveUrl('/api/archives'),{method:'DELETE'});const data=await response.json();if(!response.ok)throw Error(data.error||'Ошибка удаления.');removed=true;closePersonPanel();activeArchiveId=null;people=[];revision=null;await loadArchives();await loadArchive();toast('Дерево удалено')}
 catch(error){if(removed){saveFailed=true;people=[];render();$('#storage-status').textContent='◌ Обновите страницу для загрузки деревьев';alert('Дерево удалено, но список не загрузился. Обновите страницу.')}else alert('Не удалось удалить дерево: '+error.message)}finally{busy.close();message.textContent='Импортируем архив. Не закрывайте страницу.'}
};
$('#archive-new').onclick=async()=>{
 await saveQueue;if(saveFailed){alert('Сначала скачайте или сохраните текущий архив.');return}
 const name=prompt('Название нового дерева:');if(name===null)return;if(!name.trim()){alert('Введите название дерева.');return}
 try{const response=await fetch('/api/archives',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name.trim()})});const data=await response.json();if(!response.ok)throw Error(data.error);closePersonPanel();activeArchiveId=data.archive.id;await loadArchives();await loadArchive();toast('Создано новое дерево')}catch(err){alert('Не удалось создать дерево: '+err.message)}
};
$('#branch-mode').onclick=()=>{branchMode=!branchMode;render()};
$('#branch-clear').onclick=()=>{branchRoot=null;branchMode=false;render()};
for(const mode of ['horizontal','vertical'])$('#view-'+mode).onclick=()=>{orientation=mode;$('#view-horizontal').classList.toggle('selected',mode==='horizontal');$('#view-vertical').classList.toggle('selected',mode==='vertical');render()};
$('#content').addEventListener('scroll',drawMap);
let mapDrag=null;
function mapCoordinates(event,tree,content){const rect=event.currentTarget.getBoundingClientRect(),w=Math.max(tree.scrollWidth,content.clientWidth),h=Math.max(tree.scrollHeight,content.clientHeight);return {x:(event.clientX-rect.left)/rect.width*w,y:(event.clientY-rect.top)/rect.height*h,w,h}}
function moveMapViewport(point,drag,content){content.scrollTo({left:Math.max(0,Math.min(point.w-content.clientWidth,point.x-drag.offsetX)),top:Math.max(0,Math.min(point.h-content.clientHeight,point.y-drag.offsetY)),behavior:'auto'})}
$('#tree-map').onpointerdown=e=>{const tree=$('.tree'),content=$('#content');if(!tree||e.button!==0)return;e.preventDefault();const p=mapCoordinates(e,tree,content),inside=p.x>=content.scrollLeft&&p.x<=content.scrollLeft+content.clientWidth&&p.y>=content.scrollTop&&p.y<=content.scrollTop+content.clientHeight;mapDrag={pointerId:e.pointerId,offsetX:inside?p.x-content.scrollLeft:content.clientWidth/2,offsetY:inside?p.y-content.scrollTop:content.clientHeight/2};e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.classList.add('dragging');if(!inside)moveMapViewport(p,mapDrag,content)};
$('#tree-map').onpointermove=e=>{const tree=$('.tree');if(!tree||!mapDrag||mapDrag.pointerId!==e.pointerId)return;moveMapViewport(mapCoordinates(e,tree,$('#content')),mapDrag,$('#content'))};
function stopMapDrag(e){if(!mapDrag||mapDrag.pointerId!==e.pointerId)return;mapDrag=null;e.currentTarget.classList.remove('dragging')}
$('#tree-map').onpointerup=stopMapDrag;$('#tree-map').onpointercancel=stopMapDrag;$('#tree-map').onlostpointercapture=stopMapDrag;
$('#tree-map').onkeydown=e=>{const delta={ArrowLeft:[-150,0],ArrowRight:[150,0],ArrowUp:[0,-150],ArrowDown:[0,150]}[e.key];if(delta){e.preventDefault();$('#content').scrollBy({left:delta[0],top:delta[1],behavior:'smooth'})}};
async function loadPhotos(personId){
 const archiveAtStart=activeArchiveId;try{const response=await fetch(archiveUrl('/api/photos',personId));const data=await response.json();if(!response.ok)throw Error(data.error);if(editing!==personId||activeArchiveId!==archiveAtStart)return;
 $('#photo-gallery').innerHTML=data.photos.map(photo=>`<div class="gallery-item"><button type="button" data-photo-cover="${esc(photo.id)}" title="Сделать основной"><img src="${esc(archiveUrl('/api/photo',personId,photo.id))}" alt="${photo.is_cover?'Основная фотография':'Фотография'}"></button><span>${photo.is_cover?'Основная':'Сделать основной'}</span><button type="button" class="danger" data-photo-delete="${esc(photo.id)}">Удалить</button></div>`).join('');
 const p=people.find(x=>x.id===personId);if(p)p.has_photo=data.photos.length>0;
 $('#photo-thumb').innerHTML=data.photos.length?`<img src="${esc(archiveUrl('/api/photo',personId))}" alt="Основная фотография">`:'✳';render();if(panelPersonId===personId&&panelArchiveId===activeArchiveId)showPersonPanel(personId);
 }catch(err){$('#photo-gallery').textContent='Не удалось загрузить фотографии: '+err.message}
}
$('#photo-upload').onclick=()=>$('#photo-file').click();
$('#photo-file').onchange=async e=>{
 const files=[...e.target.files];e.target.value='';if(!files.length||!editing)return;
 if(files.some(file=>file.size>5*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))){alert('Выберите JPEG, PNG или WebP размером до 5 МБ.');return}
 await saveQueue;if(saveFailed){alert('Сначала сохраните карточку.');return}
 const personId=editing;let uploaded=0;
 try{for(const file of files){const response=await fetch(archiveUrl('/api/photos',personId),{method:'POST',headers:{'Content-Type':file.type},body:file});if(!response.ok){const data=await response.json();throw Error(data.error)}uploaded++}toast(`Фотографий добавлено: ${uploaded}`)}catch(err){alert(`Не удалось добавить все фотографии. Добавлено: ${uploaded}. ${err.message}`)}finally{photoVersion++;await loadPhotos(personId)}
};
$('#photo-gallery').onclick=async e=>{
 const del=e.target.closest('[data-photo-delete]'),cover=e.target.closest('[data-photo-cover]');if(!editing||(!del&&!cover))return;
 if(del&&!confirm('Удалить эту фотографию?'))return;const personId=editing,photoId=(del||cover).dataset[del?'photoDelete':'photoCover'];
 try{const response=await fetch(archiveUrl('/api/photo',personId,photoId),{method:del?'DELETE':'PATCH'});if(!response.ok){const data=await response.json();throw Error(data.error)}photoVersion++;await loadPhotos(personId);toast(del?'Фотография удалена':'Основная фотография изменена')}catch(err){alert('Не удалось изменить фотографию: '+err.message)}
};
if(!serverMode){$('#archive-select').hidden=true;$('#archive-new').hidden=true;$('#archive-delete').hidden=true}
async function loadArchive(){
 const response=await fetch(archiveUrl('/api/archive'),{cache:'no-store'});
 if(response.status===401){$('#login').showModal();return false;}
 if(!response.ok)throw Error('Не удалось загрузить архив.');
 const data=await response.json();if(panelPersonId&&panelArchiveId!==activeArchiveId)closePersonPanel();people=data.people;revision=data.revision;saveFailed=false;if(panelPersonId)showPersonPanel(panelPersonId);
 $('#storage-status').classList.remove('error');$('#storage-status').textContent='◌ Сохранено на сервере';$('#logout').hidden=false;
 document.body.classList.add('ready');render();return true;
}
let registrationRequest=null;
async function refreshRegistrationOptions(){
 try{
  const response=await fetch('/api/registration/options',{cache:'no-store'});if(!response.ok)throw Error();const options=await response.json();
  const select=$('#registration-method');select.querySelector('option[value="email"]').disabled=!options.email;select.querySelector('option[value="phone"]').disabled=!options.phone;
  if(options.email)select.value='email';else if(options.phone)select.value='phone';
  $('#show-registration').disabled=!(options.email||options.phone);$('#registration-availability').textContent=options.email||options.phone?'':'Регистрация пока не подключена';
 }catch{$('#show-registration').disabled=true;$('#registration-availability').textContent='Регистрация временно недоступна'}
}
function changeRegistrationMethod(){const phone=$('#registration-method').value==='phone';$('#registration-contact-label').textContent=phone?'Номер телефона':'Электронная почта';$('#registration-contact').placeholder=phone?'+7 900 000-00-00':'name@example.com';$('#registration-contact').autocomplete=phone?'tel':'email'}
function registrationClose(){registrationRequest=null;$('#registration-form').reset();$('#registration-details').hidden=false;$('#registration-confirm').hidden=true;$('#registration-error').textContent='';$('#registration-dialog').close();$('#login').showModal()}
$('#show-registration').onclick=()=>{const select=$('#registration-method');if(select.selectedOptions[0]?.disabled){const option=[...select.options].find(item=>!item.disabled);if(option)select.value=option.value}$('#login').close();changeRegistrationMethod();$('#registration-dialog').showModal()};
$('#registration-close').onclick=registrationClose;$('#registration-dialog').oncancel=e=>{e.preventDefault();registrationClose()};$('#registration-method').onchange=changeRegistrationMethod;
$('#registration-password-toggle').onclick=()=>{const input=$('#registration-password'),button=$('#registration-password-toggle');const visible=input.type==='password';input.type=visible?'text':'password';button.setAttribute('aria-pressed',String(visible));button.setAttribute('aria-label',visible?'Скрыть пароль':'Показать пароль');button.title=visible?'Скрыть пароль':'Показать пароль'};
$('#registration-back').onclick=()=>{registrationRequest=null;$('#registration-details').hidden=false;$('#registration-confirm').hidden=true;$('#registration-error').textContent=''};
$('#registration-form').onsubmit=e=>{e.preventDefault();if($('#registration-confirm').hidden)$('#registration-send').click();else $('#registration-verify').click()};
$('#registration-send').onclick=async()=>{
 const method=$('#registration-method').value,contact=$('#registration-contact'),password=$('#registration-password');
 if(!contact.reportValidity()||!password.reportValidity())return;
 const button=$('#registration-send');button.disabled=true;$('#registration-error').textContent='';
 try{const response=await fetch('/api/registration/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method,contact:contact.value,password:password.value})});const data=await response.json();if(!response.ok)throw Error(data.error||'Не удалось отправить код.');registrationRequest=data.requestId;$('#registration-details').hidden=true;$('#registration-confirm').hidden=false;$('#registration-code').value='';$('#registration-code').focus()}
 catch(e){$('#registration-error').textContent=e.message}finally{button.disabled=false}
};
$('#registration-verify').onclick=async()=>{
 const code=$('#registration-code').value;if(!registrationRequest||!/^\d{6}$/.test(code)){$('#registration-error').textContent='Введите шестизначный код.';return}
 const button=$('#registration-verify');button.disabled=true;$('#registration-error').textContent='';
 try{const response=await fetch('/api/registration/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:registrationRequest,code})});const data=await response.json();if(!response.ok)throw Error(data.error||'Не удалось подтвердить код.');registrationRequest=null;$('#registration-password').value='';$('#registration-dialog').close();
  try{await loadArchives();await loadArchive()}catch{alert('Аккаунт создан. Войдите с указанными данными.');$('#login').showModal()}
 }catch(e){$('#registration-error').textContent=e.message}finally{button.disabled=false}
};
$('#password-toggle').onclick=()=>{const input=$('#login-password'),button=$('#password-toggle');const visible=input.type==='password';input.type=visible?'text':'password';button.setAttribute('aria-pressed',String(visible));button.setAttribute('aria-label',visible?'Скрыть пароль':'Показать пароль');button.title=visible?'Скрыть пароль':'Показать пароль';};
$('#login-form').onsubmit=async e=>{
 e.preventDefault();const f=e.currentTarget;const button=f.querySelector('button[type="submit"]');button.disabled=true;$('#login-error').textContent='';
 try{const response=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:f.elements.identifier.value,password:f.elements.password.value})});const result=await response.json();if(!response.ok)throw Error(result.error);f.elements.password.value='';$('#login').close();await loadArchives();await loadArchive();}catch(err){$('#login-error').textContent=err.message||'Ошибка входа.';if(!$('#login').open)$('#login').showModal();}finally{button.disabled=false;}
};
$('#logout').onclick=async()=>{await saveQueue;if(saveFailed){alert('Сначала скачайте несохранённый архив.');return;}try{const response=await fetch('/api/logout',{method:'POST'});if(!response.ok)throw Error();location.reload()}catch{alert('Не удалось выйти. Попробуйте ещё раз.')}};
if(serverMode){loadArchives().then(ok=>ok&&loadArchive()).catch(()=>{$('#login').showModal();$('#login-error').textContent='Сервер недоступен. Обновите страницу позднее.';});}else{document.body.classList.add('ready');render();}

