const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const testUrl=process.env.TEST_DATABASE_URL;

test('PostgreSQL: registration, archive, photos and GEDZIP round trip', {skip:!testUrl}, async()=>{
  const db=new Pool({connectionString:testUrl});
  const dbName=(await db.query('SELECT current_database() AS name')).rows[0].name;
  if(dbName!=='family_tree_test'){await db.end();throw Error('Integration tests require a dedicated database named family_tree_test.');}
  process.env.DATABASE_URL=testUrl;process.env.SITE_ORIGIN='https://test.invalid';
  const {handler,pool}=require('../server/app.cjs');
  const {createRegistration,digest}=require('../server/registration.cjs');
  const secret='integration-test-secret-0123456789-abcdefgh';
  const env={PUBLIC_REGISTRATION:'true',REGISTRATION_EMAIL_ENABLED:'true',REGISTRATION_SECRET:secret,SMTP_HOST:'example.invalid',SMTP_PORT:'465',SMTP_USER:'test',SMTP_PASSWORD:'test',SMTP_FROM:'test@example.invalid'};
  const email=`test-${randomUUID()}@example.invalid`,password='test password 1234';let code,accountId;
  async function call(method,url,{cookie,body,raw,type}={}){
    const req=Readable.from(raw?[raw]:body?[Buffer.from(JSON.stringify(body))]:[]);req.method=method;req.url=url;req.headers={origin:'https://test.invalid'};if(cookie)req.headers.cookie=cookie;if(type)req.headers['content-type']=type;req.socket={remoteAddress:'127.0.0.1'};
    const res={headers:{},setHeader(k,v){this.headers[k]=v},writeHead(s,h){this.status=s;Object.assign(this.headers,h)},end(s){this.body=s}};await handler(req,res);return res;
  }
  try{
    const registration=createRegistration({pool:db,env,deliverEmail:async(_env,_cfg,_contact,oneTimeCode)=>{code=oneTimeCode}});
    const start=await registration.start({method:'email',contact:email,password},'test-'+email);assert.equal(start.status,202);
    const verified=await registration.verify({requestId:start.body.requestId,code});assert.equal(verified.status,200);
    accountId=(await db.query('SELECT id FROM accounts WHERE email=$1',[email])).rows[0].id;
    const cookie='family_session='+verified.session;
    const archives=await call('GET','/api/archives',{cookie});const archiveId=JSON.parse(archives.body).archives[0].id;
    const people=[{id:'p',name:'Иван Петров',birth:'1900'},{id:'m',name:'Мария Петрова'},{id:'c',name:'Ребёнок',father:'p',mother:'m'}];
    const save=await call('PUT',`/api/archive?archive=${archiveId}`,{cookie,body:{revision:'0',people}});assert.equal(save.status,200);
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
    const upload=await call('POST',`/api/photos?archive=${archiveId}&person=p`,{cookie,raw:png,type:'image/png'});assert.equal(upload.status,200);
    const exportResult=await call('GET',`/api/export/gedzip?archive=${archiveId}`,{cookie});assert.equal(exportResult.status,200);assert.ok(Buffer.isBuffer(exportResult.body));
    const newTree=await call('POST','/api/archives',{cookie,body:{name:'Копия'}});assert.equal(newTree.status,201);const target=JSON.parse(newTree.body).archive.id;
    const imported=await call('POST',`/api/import/gedzip?archive=${target}&revision=0`,{cookie,raw:exportResult.body,type:'application/zip'});assert.equal(imported.status,200);assert.equal(JSON.parse(imported.body).photos,1);
    const copy=await call('GET',`/api/archive?archive=${target}`,{cookie});const contents=JSON.parse(copy.body);assert.equal(contents.people.length,3);const parent=contents.people.find(p=>p.name==='Иван Петров'),child=contents.people.find(p=>p.name==='Ребёнок');assert.ok(parent);assert.ok(child);assert.equal(parent.has_photo,true);assert.equal(child.father,parent.id);
    const photo=await call('GET',`/api/photo?archive=${target}&person=${encodeURIComponent(parent.id)}`,{cookie});assert.equal(photo.status,200);assert.deepEqual(photo.body,png);
    const matches=await call('GET',`/api/matches?archive=${archiveId}&other=${target}`,{cookie});assert.equal(matches.status,200);assert.equal(JSON.parse(matches.body).matches.length,3);
    const thirdRes=await call('POST','/api/archives',{cookie,body:{name:'Третье'}});assert.equal(thirdRes.status,201);const third=JSON.parse(thirdRes.body).archive.id;
    const thirdSave=await call('PUT',`/api/archive?archive=${third}`,{cookie,body:{revision:'0',people:[{id:'z',name:'Петров Иван',birth:'1900'}]}});assert.equal(thirdSave.status,200);
    const all=await call('GET',`/api/matches?archive=${archiveId}&scope=all`,{cookie});assert.equal(all.status,200);const pairs=JSON.parse(all.body).matches;assert.equal(pairs.length,5);assert.ok(pairs.some(pair=>pair.person.archive_id===target&&pair.other.archive_id===third));
    const removed=await call('DELETE',`/api/archives?archive=${target}`,{cookie});assert.equal(removed.status,200);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM people WHERE archive_id=$1',[target])).rows[0].n,0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM person_photos WHERE archive_id=$1',[target])).rows[0].n,0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM people WHERE archive_id=$1',[archiveId])).rows[0].n,3);
    assert.equal((await call('DELETE',`/api/archives?archive=${third}`,{cookie})).status,200);
    assert.equal((await call('DELETE',`/api/archives?archive=${archiveId}`,{cookie})).status,409);

  }finally{
    await db.query('DELETE FROM registration_challenges WHERE contact=$1',[email]);
    if(accountId){await db.query('DELETE FROM archives WHERE id IN (SELECT archive_id FROM archive_members WHERE account_id=$1)',[accountId]);await db.query('DELETE FROM accounts WHERE id=$1',[accountId]);}
    await db.query('DELETE FROM registration_attempts WHERE contact_hash=$1',[digest(secret,'contact','email',email)]);
    await pool.end();await db.end();
  }
});
