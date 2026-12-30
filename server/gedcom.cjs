'use strict';
const { validatePeople } = require('./validation.cjs');
const MAX_PEOPLE=10000;
function text(value){return String(value??'').replace(/\r\n?/g,'\n').replace(/\0/g,'').replace(/@/g,'@@');}
function oneLine(value){return text(value).replace(/\n/g,' ').trim();}
function noteLines(value,level){const lines=text(value).split('\n');return lines.map((v,i)=>`${i?level+1:level} ${i?'CONT':'NOTE'} ${v}`).join('\n');}
function dateParts(value){
  const original=String(value||'').trim();if(!original)return {valid:'',note:''};
  const months={января:'JAN',февраля:'FEB',марта:'MAR',апреля:'APR',мая:'MAY',июня:'JUN',июля:'JUL',августа:'AUG',сентября:'SEP',октября:'OCT',ноября:'NOV',декабря:'DEC'};
  let normalized=original.toUpperCase().replace(/\s+/g,' ');
  const ru=original.toLowerCase().match(/^(\d{1,2})\s+([а-яё]+)\s+(\d{3,4})(?:\s*г\.?)?$/u);
  if(ru&&months[ru[2]])normalized=`${Number(ru[1])} ${months[ru[2]]} ${ru[3]}`;
  const iso=original.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(iso&&+iso[2]>=1&&+iso[2]<=12)normalized=`${+iso[3]} ${['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][+iso[2]-1]} ${iso[1]}`;
  const pattern=/^(?:(?:ABT|EST|CAL|BEF|AFT) )?(?:(\d{1,2}) )?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)? ?(\d{3,4})$/;
  const match=normalized.match(pattern);
  if(match){
    const day=match[1]?Number(match[1]):null,month=match[2]?['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'].indexOf(match[2]):null,year=Number(match[3]);
    if(day!==null){if(month===null||day<1||day>31)return {valid:'',note:original};const date=new Date(Date.UTC(year,month,day));if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month||date.getUTCDate()!==day)return {valid:'',note:original};}
    return {valid:normalized,note:''};
  }
  return {valid:'',note:original};
}
function exportGedcom(people,photos=[]){
  const list=validatePeople(people),ids=new Map(list.map((p,i)=>[p.id,`@I${i+1}@`]));
  const families=new Map();
  function family(father,mother){const key=JSON.stringify([father||'',mother||'']);if(!families.has(key))families.set(key,{father:father||'',mother:mother||'',children:[]});return families.get(key)}
  for(const p of list)if(p.father||p.mother)family(p.father,p.mother).children.push(p.id);
  for(const p of list)if(p.spouse&&!([...families.values()].some(f=>[f.father,f.mother].includes(p.id)&&[f.father,f.mother].includes(p.spouse))))family(p.id,p.spouse);
  const fams=[...families.values()].map((f,i)=>({...f,xref:`@F${i+1}@`}));
  const map=new Map();for(const photo of photos){if(!ids.has(photo.person_id))throw Error('Фотография ссылается на отсутствующую карточку.');if(!map.has(photo.person_id))map.set(photo.person_id,[]);map.get(photo.person_id).push(photo)}
  const out=['0 HEAD','1 SOUR YOU_FAMILY','1 GEDC','2 VERS 7.0','1 SCHMA','2 TAG _YFSP https://you-family.ru/gedcom/selected-spouse'];
  for(const p of list){
    out.push(`0 ${ids.get(p.id)} INDI`,`1 NAME ${oneLine(p.name).replace(/\//g,' ')}`,p.spouse?`1 _YFSP ${ids.get(p.spouse)}`:'1 _YFSP');
    for(const [tag,value,place] of [['BIRT',p.birth,p.place],['DEAT',p.death,'']]){
      if(!value&&!place)continue;out.push(`1 ${tag}`);const d=dateParts(value);if(d.valid)out.push(`2 DATE ${d.valid}`);if(d.note)out.push(noteLines(`Исходная дата: ${d.note}`,2));if(place)out.push(`2 PLAC ${oneLine(place)}`);
    }
    if(p.story)out.push(noteLines(p.story,1));
    for(const f of fams){if(f.children.includes(p.id))out.push(`1 FAMC ${f.xref}`);if(f.father===p.id||f.mother===p.id)out.push(`1 FAMS ${f.xref}`)}
    for(const ph of map.get(p.id)||[])out.push(`1 OBJE ${ph.xref}`);
  }
  for(const f of fams){out.push(`0 ${f.xref} FAM`);if(f.father)out.push(`1 HUSB ${ids.get(f.father)}`);if(f.mother)out.push(`1 WIFE ${ids.get(f.mother)}`);for(const child of f.children)out.push(`1 CHIL ${ids.get(child)}`)}
  for(const ph of photos){out.push(`0 ${ph.xref} OBJE`,`1 FILE ${ph.path}`,`2 FORM ${ph.mime_type}`)}
  out.push('0 TRLR');return out.join('\n')+'\n';
}
function parseGedcom(textInput){
  const persons=new Map(),families=new Map(),media=new Map();let record=null,kind='',section='',continuation='',inline=null,rawEvent='';
  for(const line of String(textInput).replace(/^\uFEFF/,'').split(/\r?\n/)){
    const m=line.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?([A-Za-z0-9_]+)(?:\s+(.*))?$/);if(!m)continue;
    const level=+m[1],xref=m[2],tag=m[3].toUpperCase(),v=(m[4]||'').replace(/@@/g,'@');
    if(level===0){section='';continuation='';inline=null;rawEvent='';record=null;kind=tag;
      if(tag==='INDI'&&xref){if(persons.has(xref))throw Error('В GEDCOM повторяется идентификатор человека.');record={id:xref,name:'',given:'',surname:'',birth:'',death:'',place:'',story:'',father:'',mother:'',spouse:'',explicitSpouse:false,media:[]};persons.set(xref,record);if(persons.size>MAX_PEOPLE)throw Error('В GEDCOM больше 10000 человек.')}
      else if(tag==='FAM'&&xref){if(families.has(xref))throw Error('В GEDCOM повторяется идентификатор семьи.');record={children:[]};families.set(xref,record)}
      else if(tag==='OBJE'&&xref){if(media.has(xref))throw Error('В GEDCOM повторяется идентификатор медиа.');record={files:[]};media.set(xref,record)}
      continue;
    }
    if(!record)continue;
    if(kind==='FAM'){if(level===1&&tag==='HUSB')record.husband=v;if(level===1&&tag==='WIFE')record.wife=v;if(level===1&&tag==='CHIL')record.children.push(v);continue}
    if(kind==='OBJE'){if(level===1&&tag==='FILE')record.files.push(v);continue}
    if(kind!=='INDI')continue;
    if(level===1){section=tag;continuation='';inline=null;rawEvent='';if(tag==='NAME')record.name=v.replace(/\//g,'').trim();if(tag==='_YFSP'){record.explicitSpouse=true;record.spouse=v}if(tag==='NOTE'&&!/^@[^@]+@$/.test(v)){record.story+=(record.story?'\n':'')+v;continuation='story'}if(tag==='OBJE'){if(/^@[^@]+@$/.test(v))record.media.push({ref:v});else{inline={files:[]};record.media.push(inline)}}}
    else if(level===2){
      if(section==='NAME'&&tag==='GIVN')record.given=v;if(section==='NAME'&&tag==='SURN')record.surname=v;
      if(tag==='DATE'&&section==='BIRT')record.birth=v;if(tag==='DATE'&&section==='DEAT')record.death=v;if(tag==='PLAC'&&section==='BIRT')record.place=v;
      if(tag==='FILE'&&section==='OBJE'&&inline)inline.files.push(v);
      if(tag==='NOTE'&&(section==='BIRT'||section==='DEAT')&&v.startsWith('Исходная дата: ')){rawEvent=section==='BIRT'?'birth':'death';record[rawEvent]=v.slice('Исходная дата: '.length);continuation='event'}
      if((tag==='CONT'||tag==='CONC')&&continuation==='story')record.story+=(tag==='CONT'?'\n':'')+v;
    }else if(level===3&&(tag==='CONT'||tag==='CONC')&&continuation==='event'&&rawEvent)record[rawEvent]+=(tag==='CONT'?'\n':'')+v;
  }
  if(!persons.size)throw Error('В GEDCOM не найдены записи людей.');
  for(const fam of families.values()){
    const father=persons.get(fam.husband),mother=persons.get(fam.wife);
    if(fam.husband&&!father||fam.wife&&!mother)throw Error('В GEDCOM семейная связь ссылается на отсутствующего человека.');
    if(father&&mother){if(!father.explicitSpouse){if(father.spouse&&father.spouse!==mother.id)throw Error('В файле есть несколько браков одного человека. Пока импорт пакета не поддерживает такие связи без потери данных.');father.spouse=mother.id}if(!mother.explicitSpouse){if(mother.spouse&&mother.spouse!==father.id)throw Error('В файле есть несколько браков одного человека. Пока импорт пакета не поддерживает такие связи без потери данных.');mother.spouse=father.id}}
    for(const child of fam.children){const p=persons.get(child);if(!p)throw Error('В GEDCOM не найдена карточка ребёнка.');if((p.father||p.mother)&&(p.father!==(fam.husband||'')||p.mother!==(fam.wife||'')))throw Error('В файле несколько пар родителей у одного человека. Пока импорт пакета не поддерживает такие связи без потери данных.');p.father=fam.husband||'';p.mother=fam.wife||''}
  }
  const links=[];const list=[...persons.values()].map(p=>{p.name=p.name||[p.given,p.surname].filter(Boolean).join(' ').trim()||'Имя не указано';for(const item of p.media){const object=item.ref?media.get(item.ref):item;if(!object||!object.files.length)throw Error('В GEDCOM отсутствует файл фотографии.');for(const file of object.files)links.push({person_id:p.id,path:file})}delete p.given;delete p.surname;delete p.media;delete p.explicitSpouse;return p});
  return {people:validatePeople(list),links};
}
module.exports={exportGedcom,parseGedcom,dateParts};
