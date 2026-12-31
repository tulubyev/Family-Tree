const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
process.env.DATABASE_URL='postgresql://test:test@localhost/test';
process.env.SITE_ORIGIN='https://you-family.ru';
const { handler, pool } = require('../server/app.cjs');
after(async()=>pool.end());
async function call(method,url,{headers={},body,raw}={}) {
  const req=Readable.from(raw ? [raw] : body ? [Buffer.from(JSON.stringify(body))] : []);
  req.method=method;req.url=url;req.headers=headers;req.socket={remoteAddress:'127.0.0.1'};
  const res={headers:{},setHeader(k,v){this.headers[k]=v},writeHead(s,h){this.status=s;Object.assign(this.headers,h)},end(s){this.body=s}};
  await handler(req,res);return res;
}
test('unauthenticated requests are denied and cross-origin writes are blocked',async()=>{
  assert.equal((await call('GET','/api/archive')).status,401);
  assert.equal((await call('PUT','/api/archive',{headers:{origin:'https://other.example'},body:{}})).status,403);
});
test('conflicting revision rejects update without deleting stored people',async()=>{
  const queries=[];
  pool.query=async()=>({rows:[{account_id:'1',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>({async query(q){queries.push(q);if(q.startsWith('SELECT revision'))return {rows:[{revision:'2'}]};return {rows:[]}},release(){}});
  const r=await call('PUT','/api/archive',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))},body:{revision:'1',people:[{id:'p',name:'Имя'}]}});
  assert.equal(r.status,409);assert.ok(queries.includes('ROLLBACK'));assert.ok(!queries.some(q=>q.startsWith('DELETE FROM people')));
});
test('invalid family graph is rejected before a database transaction',async()=>{
  const r=await call('PUT','/api/archive',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))},body:{revision:'2',people:[{id:'p',name:'Имя',father:'missing'}]}});
  assert.equal(r.status,400);
});


test('archive selection requires membership in the requested archive',async()=>{
  let requested;
  pool.query=async(sql,params)=>{requested=params[1];return {rows:[]}};
  const r=await call('GET','/api/archive?archive=999',{headers:{cookie:'family_session='+('a'.repeat(64))}});
  assert.equal(requested,'999');assert.equal(r.status,401);
});
test('photo upload rejects spoofed content before opening a transaction',async()=>{
  pool.query=async()=>({rows:[{account_id:'1',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>{throw Error('must not connect')};
  const r=await call('POST','/api/photos?archive=2&person=p',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64)),'content-type':'image/jpeg'},raw:Buffer.from('not an image')});
  assert.equal(r.status,400);
});
test('photo upload is limited and scoped to the current archive and person',async()=>{
  const queries=[];pool.query=async()=>({rows:[{account_id:'1',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>({async query(q,args){queries.push([q,args]);if(q.startsWith('SELECT 1 FROM people'))return {rowCount:1};if(q.startsWith('SELECT count'))return {rows:[{count:0}]};return {rows:[],rowCount:1}},release(){}});
  const r=await call('POST','/api/photos?archive=2&person=p',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64)),'content-type':'image/png'},raw:Buffer.from('89504e470d0a1a0a0000','hex')});
  assert.equal(r.status,200);const insert=queries.find(x=>x[0].startsWith('INSERT INTO person_photos'));assert.equal(insert[1][0],'2');assert.equal(insert[1][1],'p');assert.equal(insert[1][4],true);
});
test('archive replacement only removes photos of people no longer present',async()=>{
  const queries=[];pool.query=async()=>({rows:[{account_id:'1',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>({async query(q,args){queries.push([q,args]);if(q.startsWith('SELECT revision'))return {rows:[{revision:'1'}]};if(q.startsWith('UPDATE archives'))return {rows:[{revision:'2'}]};return {rows:[],rowCount:1}},release(){}});
  const r=await call('PUT','/api/archive?archive=2',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))},body:{revision:'1',people:[{id:'p',name:'Имя'}]}});
  assert.equal(r.status,200);assert.ok(queries.some(([q,args])=>q.includes('DELETE FROM person_photos')&&q.includes('NOT EXISTS')&&args[0]==='2'));
});

test('new trees are created with ownership for the authenticated account',async()=>{
  const queries=[];pool.query=async()=>({rows:[{account_id:'11',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>({async query(q,args){queries.push([q,args]);if(q.startsWith('INSERT INTO archives'))return {rows:[{id:'4',name:'Дерево'}]};return {rows:[],rowCount:1}},release(){}});
  const r=await call('POST','/api/archives',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))},body:{name:'Дерево'}});
  assert.equal(r.status,201);const membership=queries.find(([q])=>q.startsWith('INSERT INTO archive_members'));assert.deepEqual(membership[1],['4','11']);
});
test('comparison is not available for a tree where the account is only a viewer',async()=>{
  pool.query=async()=>({rows:[{account_id:'11',archive_id:'2',role:'viewer'}]});
  const r=await call('GET','/api/matches?archive=2',{headers:{cookie:'family_session='+('a'.repeat(64))}});
  assert.equal(r.status,403);
});
test('setting a cover checks that the photo belongs to the selected person and archive',async()=>{
  const queries=[];pool.query=async()=>({rows:[{account_id:'1',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>({async query(q,args){queries.push([q,args]);if(q.startsWith('SELECT 1 FROM people'))return {rowCount:1};if(q.startsWith('SELECT 1 FROM person_photos'))return {rowCount:0};return {rowCount:1,rows:[]}},release(){}});
  const r=await call('PATCH','/api/photo?archive=2&person=p&photo=9',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))}});
  assert.equal(r.status,404);assert.ok(queries.some(([q,args])=>q.startsWith('SELECT 1 FROM person_photos')&&args.join(',')==='2,p,9'));assert.ok(!queries.some(([q])=>q.startsWith('UPDATE person_photos')));
});

test('GEDZIP import rejects archives that already contain photographs before replacement',async()=>{
  const {makeGedzip}=require('../server/gedzip.cjs');const zip=makeGedzip([{id:'p',name:'Имя'}],[]);const queries=[];
  pool.query=async()=>({rows:[{account_id:'1',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>({async query(q){queries.push(q);if(q.startsWith('SELECT revision'))return {rows:[{revision:'1'}]};if(q.startsWith('SELECT 1 FROM person_photos'))return {rowCount:1};return {rows:[],rowCount:1}},release(){}});
  const r=await call('POST','/api/import/gedzip?archive=2&revision=1',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))},raw:zip});
  assert.equal(r.status,409);assert.ok(queries.includes('ROLLBACK'));assert.ok(!queries.some(q=>q.startsWith('DELETE FROM people')));
});
test('GEDZIP import writes tree and photos in one transaction',async()=>{
  const {makeGedzip}=require('../server/gedzip.cjs');const png=Buffer.from('89504e470d0a1a0a0000','hex');const zip=makeGedzip([{id:'p',name:'Имя'}],[{person_id:'p',mime_type:'image/png',content:png}]);const queries=[];
  pool.query=async()=>({rows:[{account_id:'1',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>({async query(q){queries.push(q);if(q.startsWith('SELECT revision'))return {rows:[{revision:'1'}]};if(q.startsWith('SELECT 1 FROM person_photos'))return {rowCount:0};if(q.startsWith('UPDATE archives'))return {rows:[{revision:'2'}]};return {rows:[],rowCount:1}},release(){}});
  const r=await call('POST','/api/import/gedzip?archive=2&revision=1',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))},raw:zip});
  assert.equal(r.status,200);assert.ok(queries.some(q=>q.startsWith('INSERT INTO people')));assert.ok(queries.some(q=>q.startsWith('INSERT INTO person_photos')));assert.equal(queries.at(-1),'COMMIT');
});
test('failed photo insertion rolls the GEDZIP transaction back',async()=>{
  const {makeGedzip}=require('../server/gedzip.cjs');const png=Buffer.from('89504e470d0a1a0a0000','hex');const zip=makeGedzip([{id:'p',name:'Имя'}],[{person_id:'p',mime_type:'image/png',content:png}]);const queries=[];
  pool.query=async()=>({rows:[{account_id:'1',archive_id:'2',role:'owner'}]});
  pool.connect=async()=>({async query(q){queries.push(q);if(q.startsWith('SELECT revision'))return {rows:[{revision:'1'}]};if(q.startsWith('SELECT 1 FROM person_photos'))return {rowCount:0};if(q.startsWith('INSERT INTO person_photos'))throw Error('test failure');return {rows:[],rowCount:1}},release(){}});
  await assert.rejects(call('POST','/api/import/gedzip?archive=2&revision=1',{headers:{origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))},raw:zip}));assert.equal(queries.at(-1),'ROLLBACK');
});

test('login accepts a verified phone account and never authenticates an unverified contact',async()=>{
  const {hashPassword}=require('../server/security.cjs');const hash=await hashPassword('safe password here');let queryText='';
  pool.query=async(sql,args)=>{if(sql.startsWith('SELECT id,password_hash FROM accounts')){queryText=sql;assert.equal(args[1],'+79001234567');return {rows:[{id:'4',password_hash:hash}]}}return {rows:[],rowCount:1}};
  const r=await call('POST','/api/login',{headers:{origin:'https://you-family.ru'},body:{identifier:'8 (900) 123-45-67',password:'safe password here'}});
  assert.equal(r.status,200);assert.ok(queryText.includes('phone_verified_at IS NOT NULL'));assert.match(r.headers['Set-Cookie'],/HttpOnly/);
});
test('registration availability is public but disabled when providers are not configured',async()=>{
  const r=await call('GET','/api/registration/options');assert.equal(r.status,200);assert.deepEqual(JSON.parse(r.body),{email:false,phone:false});
});

test('matching filters by the chosen tree and only searches trees owned by the account',async()=>{
 const queries=[];pool.query=async(sql,args)=>{queries.push([sql,args]);if(sql.startsWith('SELECT s.account_id'))return {rows:[{account_id:'11',archive_id:'2',role:'owner'}]};if(sql.startsWith('SELECT id,name,birth'))return {rows:[]};return {rows:[]}};
 const r=await call('GET','/api/matches?archive=2&other=3',{headers:{cookie:'family_session='+('a'.repeat(64))}});
 assert.equal(r.status,200);const otherQuery=queries.find(([sql])=>sql.includes('JOIN people p'));assert.ok(otherQuery[0].includes("m.role='owner'"));assert.deepEqual(otherQuery[1],['11','2','3']);
 const same=await call('GET','/api/matches?archive=2&other=2',{headers:{cookie:'family_session='+('a'.repeat(64))}});assert.equal(same.status,400);
});

test('all-tree comparison loads only owned trees and finds matches outside the selected tree',async()=>{
 const queries=[];pool.query=async(sql,args)=>{queries.push([sql,args]);if(sql.startsWith('SELECT s.account_id'))return {rows:[{account_id:'11',archive_id:'1',role:'owner'}]};return {rows:[{id:'a',name:'Иван',archive_id:'1'},{id:'b',name:'Анна',archive_id:'2'},{id:'c',name:'Анна',archive_id:'3'}]}};
 const r=await call('GET','/api/matches?archive=1&scope=all',{headers:{cookie:'family_session='+('a'.repeat(64))}});
 assert.equal(r.status,200);const payload=JSON.parse(r.body);assert.equal(payload.matches.length,1);assert.equal(payload.matches[0].person.archive_id,'2');assert.equal(payload.matches[0].other.archive_id,'3');
 const q=queries.find(([sql])=>sql.includes('JOIN people p'));assert.ok(q[0].includes("m.role='owner'"));assert.deepEqual(q[1],['11']);
});

test('deleting trees requires explicit archive, ownership and another available tree',async()=>{
 const headers={origin:'https://you-family.ru',cookie:'family_session='+('a'.repeat(64))};let role='viewer',ownCount=1,memberCount=1;const queries=[];
 pool.query=async()=>({rows:[{account_id:'11',archive_id:'2',role}]});
 pool.connect=async()=>({async query(q,args){queries.push([q,args]);if(q.startsWith('SELECT a.id FROM archives'))return {rows:[{id:'2'}]};if(q.startsWith('SELECT count(*) AS count FROM archive_members WHERE archive_id'))return {rows:[{count:memberCount}]};if(q.startsWith('SELECT count(*) AS count FROM archive_members WHERE account_id'))return {rows:[{count:ownCount}]};return {rows:[]}},release(){}});
 assert.equal((await call('DELETE','/api/archives',{headers})).status,400);
 assert.equal((await call('DELETE','/api/archives?archive=2',{headers})).status,403);
 role='owner';assert.equal((await call('DELETE','/api/archives?archive=2',{headers})).status,409);assert.ok(!queries.some(([q])=>q.startsWith('DELETE FROM archives')));
 ownCount=2;memberCount=2;assert.equal((await call('DELETE','/api/archives?archive=2',{headers})).status,409);assert.ok(!queries.some(([q])=>q.startsWith('DELETE FROM archives')));
 memberCount=1;assert.equal((await call('DELETE','/api/archives?archive=2',{headers})).status,200);assert.deepEqual(queries.find(([q])=>q.startsWith('DELETE FROM archives'))[1],['2']);assert.ok(queries.some(([q])=>q==='COMMIT'));
});
