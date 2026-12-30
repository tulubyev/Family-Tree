const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRegistration,normalizeEmail,normalizePhone,config}=require('../server/registration.cjs');
const {tokenHash}=require('../server/security.cjs');

function fakeDatabase(){
 const state={challenge:null,attempts:[],accounts:[],archive:null,sessions:[]};
 async function query(sql,args=[]){
  if(sql.startsWith('SELECT count(*) FILTER'))return {rows:[{contact:0,peer:0,daily:0}]};
  if(sql.startsWith('SELECT 1 FROM accounts'))return {rowCount:0,rows:[]};
  if(sql.startsWith('INSERT INTO registration_attempts')){state.attempts.push(args);return {rowCount:1}}
  if(sql.startsWith('INSERT INTO registration_challenges')){state.challenge={token_hash:args[0],method:args[1],contact:args[2],password_hash:args[3],code_hash:args[4],attempts:0,valid:true};return {rowCount:1}}
  if(sql.startsWith('SELECT *,expires_at'))return {rows:state.challenge?.token_hash===args[0]?[state.challenge]:[]};
  if(sql.startsWith('UPDATE registration_challenges')){state.challenge.attempts++;return {rowCount:1}}
  if(sql.startsWith('INSERT INTO accounts')){state.accounts.push(args);return {rows:[{id:'7'}]}}
  if(sql.startsWith('INSERT INTO archives')){state.archive='9';return {rows:[{id:'9'}]}}
  if(sql.startsWith('INSERT INTO sessions')){state.sessions.push(args);return {rowCount:1}}
  if(sql.startsWith('DELETE FROM registration_challenges WHERE token_hash')){state.challenge=null;return {rowCount:1}}
  return {rows:[],rowCount:1};
 }
 return {state,query,async connect(){return {query,release(){}}}};
}
const env={PUBLIC_REGISTRATION:'true',REGISTRATION_EMAIL_ENABLED:'true',REGISTRATION_PHONE_ENABLED:'true',REGISTRATION_SECRET:'a'.repeat(48),SMTP_HOST:'smtp.example.org',SMTP_PORT:'465',SMTP_USER:'n',SMTP_PASSWORD:'p',SMTP_FROM:'x@example.org',SMSRU_API_ID:'configured'};

test('registration stays disabled unless explicitly enabled and providers configured',()=>{
 assert.equal(config({}).email,false);assert.equal(config({}).phone,false);assert.equal(config({...env,REGISTRATION_SECRET:'short'}).phone,false);assert.equal(config(env).email,true);assert.equal(config(env).phone,true);
});
test('email and phone identifiers are normalized and invalid contacts rejected',()=>{
 assert.equal(normalizeEmail(' User@Example.ORG '),'user@example.org');assert.equal(normalizeEmail('x\n@example.org'),null);
 assert.equal(normalizePhone('8 (900) 123-45-67'),'+79001234567');assert.equal(normalizePhone('+7 900 123-45-67'),'+79001234567');assert.equal(normalizePhone('123'),null);
});
test('a registration requires the delivered code, creates one account and cannot be replayed',async()=>{
 const pool=fakeDatabase();let delivered;
 const reg=createRegistration({pool,env,deliverEmail:async(_env,_cfg,contact,code)=>{delivered={contact,code}}});
 const start=await reg.start({method:'email',contact:'Person@Example.org',password:'a very strong password'},'127.0.0.1');
 assert.equal(start.status,202);assert.equal(delivered.contact,'person@example.org');assert.notEqual(pool.state.challenge.code_hash,delivered.code);assert.notEqual(pool.state.challenge.password_hash,'a very strong password');
 const wrong=await reg.verify({requestId:start.body.requestId,code:delivered.code==='000000'?'000001':'000000'});assert.equal(wrong.status,400);assert.equal(pool.state.challenge.attempts,1);assert.equal(pool.state.accounts.length,0);
 const verified=await reg.verify({requestId:start.body.requestId,code:delivered.code});assert.equal(verified.status,200);assert.equal(pool.state.accounts.length,1);assert.equal(pool.state.accounts[0][0],'person@example.org');assert.equal(pool.state.archive,'9');assert.equal(pool.state.sessions[0][0],tokenHash(verified.session));
 assert.equal((await reg.verify({requestId:start.body.requestId,code:delivered.code})).status,400);
});
test('failed delivery invalidates the registration challenge',async()=>{
 const pool=fakeDatabase();const reg=createRegistration({pool,env,deliverSms:async()=>{throw Error('delivery failed')}});
 const r=await reg.start({method:'phone',contact:'+79001234567',password:'a very strong password'},'127.0.0.1');assert.equal(r.status,503);assert.equal(pool.state.challenge,null);assert.equal(pool.state.accounts.length,0);
});
test('registration blocks further code attempts after five errors',async()=>{
 const pool=fakeDatabase();let delivered;const reg=createRegistration({pool,env,deliverSms:async(_env,_contact,code)=>{delivered=code}});
 const start=await reg.start({method:'phone',contact:'+79001234567',password:'a very strong password'},'127.0.0.1');const wrong=delivered==='000000'?'000001':'000000';
 for(let i=0;i<5;i++)assert.equal((await reg.verify({requestId:start.body.requestId,code:wrong})).status,400);
 assert.equal((await reg.verify({requestId:start.body.requestId,code:delivered})).status,429);assert.equal(pool.state.accounts.length,0);
});

test('SMS provider receives credentials in POST body and reports failures safely',async()=>{
 const {sendSms}=require('../server/registration.cjs');const original=global.fetch;let captured;
 try{
  global.fetch=async(url,options)=>{captured={url,options};return {ok:true,async json(){return {status:'OK',sms:{'79001234567':{status:'OK'}}}}}};
  await sendSms(env,'+79001234567','123456');assert.equal(captured.url,'https://sms.ru/sms/send');assert.equal(captured.options.method,'POST');assert.equal(captured.options.body.get('api_id'),'configured');assert.equal(captured.options.body.get('to'),'79001234567');
  global.fetch=async()=>({ok:true,async json(){return {status:'OK',sms:{'79001234567':{status:'ERROR'}}}}});
  await assert.rejects(sendSms(env,'+79001234567','123456'));
 }finally{global.fetch=original}
});
