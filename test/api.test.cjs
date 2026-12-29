const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
process.env.DATABASE_URL='postgresql://test:test@localhost/test';
process.env.SITE_ORIGIN='https://you-family.ru';
const { handler, pool } = require('../server/app.cjs');
after(async()=>pool.end());
async function call(method,url,{headers={},body}={}) {
  const req=Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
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
