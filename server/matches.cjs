'use strict';
function normalizeName(name) {
  return String(name||'').trim().toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
}
function nameKey(name){const normalized=normalizeName(name);return normalized?normalized.split(' ').sort().join(' '):''}
function year(date) { return String(date||'').match(/(?:^|\D)((?:1[0-9]|20)[0-9]{2})(?=\D|$)/)?.[1] || ''; }
function makeMatch(p,q,key){
  const a=year(p.birth),b=year(q.birth);if(a&&b&&a!==b)return null;
  return {person:{id:p.id,name:p.name,birth:p.birth,archive_id:p.archive_id,archive_name:p.archive_name},other:{id:q.id,name:q.name,birth:q.birth,archive_id:q.archive_id,archive_name:q.archive_name},sameYear:Boolean(a&&b),nameReordered:normalizeName(p.name)!==normalizeName(q.name),singleName:!key.includes(' ')};
}
function findMatches(current,others,limit=500) {
  const index=new Map(),result=[];let examined=0;
  for(const p of others){const normalized=normalizeName(p.name),key=nameKey(p.name);if(!key||normalized==='имя не указано')continue;if(!index.has(key))index.set(key,[]);index.get(key).push(p)}
  for(const p of current){const normalized=normalizeName(p.name),key=nameKey(p.name);if(!key||normalized==='имя не указано')continue;
    for(const q of index.get(key)||[]){if(++examined>100000)return {matches:result,truncated:true};const match=makeMatch(p,q,key);if(!match)continue;if(result.length>=limit)return {matches:result,truncated:true};result.push(match)}
  }
  return {matches:result,truncated:false};
}
function findAllMatches(people,limit=500){
 const names=new Map(),result=[];let examined=0;
 for(const p of people){const normalized=normalizeName(p.name),key=nameKey(p.name);if(!key||normalized==='имя не указано'||!p.archive_id)continue;
  if(!names.has(key))names.set(key,new Map());const group=names.get(key);if(!group.has(p.archive_id))group.set(p.archive_id,[]);group.get(p.archive_id).push(p);
 }
 for(const [key,group] of names){const trees=[...group.values()];for(let i=0;i<trees.length;i++)for(let j=i+1;j<trees.length;j++)for(const p of trees[i])for(const q of trees[j]){
  if(++examined>100000)return {matches:result,truncated:true};const match=makeMatch(p,q,key);if(!match)continue;if(result.length>=limit)return {matches:result,truncated:true};result.push(match);
 }}
 return {matches:result,truncated:false};
}
module.exports={normalizeName,nameKey,year,findMatches,findAllMatches};
