const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword, token, tokenHash } = require('../server/security.cjs');
const { validatePeople } = require('../server/validation.cjs');

test('password hashes verify, differ by salt, and reject malformed hashes', async () => {
  const one=await hashPassword('correct horse family');
  const two=await hashPassword('correct horse family');
  assert.notEqual(one,two);
  assert.equal(await verifyPassword('correct horse family',one),true);
  assert.equal(await verifyPassword('wrong',one),false);
  assert.equal(await verifyPassword('x','invalid'),false);
});
test('session tokens are random and stored as hashes', () => {
  const one=token(), two=token();assert.notEqual(one,two);assert.match(one,/^[a-f0-9]{64}$/);assert.notEqual(tokenHash(one),one);assert.equal(tokenHash(one),tokenHash(one));
});
test('server validates relations and rejects cycles and dangling references', () => {
  const valid=[{id:'p',name:'Родитель'},{id:'c',name:'Ребёнок',mother:'p'}];
  assert.equal(validatePeople(valid)[1].mother,'p');
  assert.throws(()=>validatePeople([{id:'c',name:'Ребёнок',mother:'missing'}]));
  assert.throws(()=>validatePeople([{id:'a',name:'А',father:'b'},{id:'b',name:'Б',mother:'a'}]));
  assert.throws(()=>validatePeople([{id:'a',name:'А'},{id:'a',name:'Б'}]));
  assert.throws(()=>validatePeople([{id:'a',name:'  '} ]));
});
test('shared ancestors do not produce a false cycle', () => {
  assert.equal(validatePeople([{id:'g',name:'Г'},{id:'p1',name:'П1',father:'g'},{id:'p2',name:'П2',father:'g'},{id:'c',name:'Р',father:'p1',mother:'p2'}]).length,4);
});

test('matches are suggestions from exact normalized names and compatible birth years', () => {
  const { findMatches }=require('../server/matches.cjs');
  const current=[{id:'a',name:'Ёлкин Иван',birth:'12 MAY 1900'},{id:'empty',name:'Имя не указано'}];
  const others=[{id:'b',name:'елкин, Иван',birth:'1900',archive_id:'2',archive_name:'Другая ветвь'},{id:'c',name:'Елкин Иван',birth:'1901'},{id:'d',name:'ЕЛКИН ИВАН',birth:''},{id:'x',name:'Имя не указано'}];
  const result=findMatches(current,others);
  assert.equal(result.matches.length,2);
  assert.equal(result.matches[0].sameYear,true);
  assert.equal(result.matches[1].sameYear,false);
});

test('matches names with reordered words and warns about a single name',()=>{
 const {findMatches}=require('../server/matches.cjs');
 const result=findMatches([{id:'a',name:'Иван Петров',birth:'1900'},{id:'b',name:'Анна'}],[{id:'c',name:'ПЕТРОВ Иван',birth:'1900'},{id:'d',name:'Анна',birth:''}]);
 assert.equal(result.matches.length,2);assert.equal(result.matches[0].nameReordered,true);assert.equal(result.matches[1].singleName,true);
});
test('match limit reports truncation only when additional matches exist',()=>{
 const {findMatches}=require('../server/matches.cjs');const current=[{id:'a',name:'Анна'}];
 assert.equal(findMatches(current,[{id:'b',name:'Анна'}],1).truncated,false);
 assert.equal(findMatches(current,[{id:'b',name:'Анна'},{id:'c',name:'Анна'}],1).truncated,true);
});

test('all-tree comparison finds a pair between second and third trees without same-tree matches',()=>{
 const {findAllMatches}=require('../server/matches.cjs');
 const people=[{id:'a',name:'Иван Петров',archive_id:'1',archive_name:'А'},{id:'b',name:'Анна Иванова',birth:'1900',archive_id:'2',archive_name:'Б'},{id:'b2',name:'Анна Иванова',birth:'1900',archive_id:'2',archive_name:'Б'},{id:'c',name:'Иванова Анна',birth:'1900',archive_id:'3',archive_name:'В'}];
 const result=findAllMatches(people);assert.equal(result.matches.length,2);assert.ok(result.matches.every(m=>m.person.archive_id==='2'&&m.other.archive_id==='3'));assert.ok(result.matches.every(m=>m.sameYear));
});
