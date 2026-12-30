'use strict';
function normalizeName(name) {
  return String(name||'').trim().toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
}
function nameKey(name){const normalized=normalizeName(name);return normalized?normalized.split(' ').sort().join(' '):''}
function year(date) { return String(date||'').match(/(?:^|\D)((?:1[0-9]|20)[0-9]{2})(?=\D|$)/)?.[1] || ''; }
function findMatches(current,others,limit=500) {
  const index=new Map(), result=[];
  for(const p of others) {
    const normalized=normalizeName(p.name),key=nameKey(p.name);
    if(!key||normalized==='имя не указано')continue;
    if(!index.has(key))index.set(key,[]);
    index.get(key).push(p);
  }
  for(const p of current) {
    const normalized=normalizeName(p.name),key=nameKey(p.name);
    if(!key||normalized==='имя не указано')continue;
    for(const q of index.get(key)||[]) {
      const a=year(p.birth),b=year(q.birth);
      if(a&&b&&a!==b)continue;
      if(result.length>=limit)return {matches:result,truncated:true};
      result.push({person:{id:p.id,name:p.name,birth:p.birth},other:{id:q.id,name:q.name,birth:q.birth,archive_id:q.archive_id,archive_name:q.archive_name},sameYear:Boolean(a&&b),nameReordered:normalized!==normalizeName(q.name),singleName:!key.includes(' ')});
    }
  }
  return {matches:result,truncated:false};
}
module.exports={normalizeName,nameKey,year,findMatches};
