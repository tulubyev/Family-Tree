'use strict';
const { createHmac, randomInt, timingSafeEqual }=require('node:crypto');
const { token, tokenHash, hashPassword }=require('./security.cjs');
const nodemailer=require('nodemailer');

function normalizeEmail(value){
 if(typeof value!=='string')return null;const email=value.trim().toLowerCase();
 return email.length<=254&&/^[^\s@\x00-\x1f]+@[^\s@\x00-\x1f]+\.[^\s@\x00-\x1f]+$/.test(email)?email:null;
}
function normalizePhone(value){
 if(typeof value!=='string'||value.length>40||!/^[+\d\s()\-]+$/.test(value))return null;
 let digits=value.replace(/[\s()\-]/g,'');
 if(/^8\d{10}$/.test(digits))digits='+7'+digits.slice(1);
 else if(/^7\d{10}$/.test(digits))digits='+'+digits;
 return /^\+[1-9]\d{7,14}$/.test(digits)?digits:null;
}
function digest(secret,...parts){return createHmac('sha256',secret).update(JSON.stringify(parts)).digest('hex')}
function equalHash(a,b){if(!/^[a-f0-9]{64}$/.test(String(a))||!/^[a-f0-9]{64}$/.test(String(b)))return false;return timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'))}
function config(env){
 const secret=env.REGISTRATION_SECRET||'';const base=secret.length>=32&&env.PUBLIC_REGISTRATION==='true';
 const port=Number(env.SMTP_PORT||465);
 const email=Boolean(base&&env.REGISTRATION_EMAIL_ENABLED==='true'&&env.SMTP_HOST&&env.SMTP_USER&&env.SMTP_PASSWORD&&env.SMTP_FROM&&[465,587].includes(port));
 const phone=Boolean(base&&env.REGISTRATION_PHONE_ENABLED==='true'&&env.SMSRU_API_ID);
 return {email,phone,secret,port};
}
async function sendEmail(env,settings,contact,code){
 const transport=nodemailer.createTransport({host:env.SMTP_HOST,port:settings.port,secure:settings.port===465,requireTLS:true,auth:{user:env.SMTP_USER,pass:env.SMTP_PASSWORD},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});
 try{await transport.sendMail({from:env.SMTP_FROM,to:contact,subject:'Код регистрации You Family',text:`Ваш код подтверждения You Family: ${code}. Код действителен 15 минут. Если вы не регистрировались, проигнорируйте это письмо.`})}finally{transport.close()}
}
async function sendSms(env,contact,code){
 const params=new URLSearchParams({api_id:env.SMSRU_API_ID,to:contact.slice(1),msg:`Код регистрации You Family: ${code}`,json:'1'});
 if(env.SMSRU_SENDER)params.set('from',env.SMSRU_SENDER);
 const response=await fetch('https://sms.ru/sms/send',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:params,signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('SMS provider unavailable');const data=await response.json();
 if(data.status!=='OK'||data.sms?.[contact.slice(1)]?.status!=='OK')throw Error('SMS provider rejected message');
}
function failure(status,error){return {status,body:{error}}}
function createRegistration({pool,env=process.env,deliverEmail=sendEmail,deliverSms=sendSms}){
 const settings=config(env);
 async function start(data,peer){
  const method=data?.method;if(!['email','phone'].includes(method))return failure(400,'Выберите способ регистрации.');
  if(!settings[method])return failure(503,'Регистрация этим способом пока недоступна.');
  const contact=method==='email'?normalizeEmail(data.contact):normalizePhone(data.contact),password=data?.password;
  if(!contact)return failure(400,method==='email'?'Укажите корректный email.':'Введите номер в международном формате, например +7…');
  if(typeof password!=='string'||password.length<12||password.length>256||password.includes('\0'))return failure(400,'Пароль должен содержать от 12 до 256 символов.');
  const ch=digest(settings.secret,'contact',method,contact),ph=digest(settings.secret,'peer',peer||'unknown');
  const client=await pool.connect();let exists=false;
  try{
   await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(763515831)');
   await client.query("DELETE FROM registration_attempts WHERE created_at < now() - interval '1 day'");
   await client.query('DELETE FROM registration_challenges WHERE expires_at < now()');
   const limits=await client.query("SELECT count(*) FILTER(WHERE contact_hash=$1 AND created_at>now()-interval '1 hour')::int AS contact, count(*) FILTER(WHERE peer_hash=$2 AND created_at>now()-interval '1 hour')::int AS peer, count(*) FILTER(WHERE method=$3)::int AS daily FROM registration_attempts",[ch,ph,method]);
   const row=limits.rows[0];if(row.contact>=3||row.peer>=25||row.daily>=(method==='phone'?20:100)){await client.query('ROLLBACK');return failure(429,'Слишком много попыток. Попробуйте позже.');}
   await client.query('INSERT INTO registration_attempts(method,contact_hash,peer_hash) VALUES($1,$2,$3)',[method,ch,ph]);
   const found=await client.query('SELECT 1 FROM accounts WHERE ($1=\'email\' AND lower(email)=$2) OR ($1=\'phone\' AND phone=$2)',[method,contact]);exists=found.rowCount>0;
   await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
  const requestId=token();
  if(exists)return {status:202,body:{requestId,message:'Если регистрация доступна для указанного контакта, код отправлен.'}};
  const code=String(randomInt(0,1000000)).padStart(6,'0'),passhash=await hashPassword(password),hash=tokenHash(requestId);
  await pool.query("INSERT INTO registration_challenges(token_hash,method,contact,password_hash,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '15 minutes')",[hash,method,contact,passhash,digest(settings.secret,'code',requestId,code)]);
  try{if(method==='email')await deliverEmail(env,settings,contact,code);else await deliverSms(env,contact,code)}
  catch{await pool.query('DELETE FROM registration_challenges WHERE token_hash=$1',[hash]);return failure(503,'Не удалось отправить код. Попробуйте позже.');}
  return {status:202,body:{requestId,message:'Если регистрация доступна для указанного контакта, код отправлен.'}};
 }
 async function verify(data){
  const requestId=data?.requestId,code=data?.code;
  if(typeof requestId!=='string'||!/^[a-f0-9]{64}$/.test(requestId)||typeof code!=='string'||!/^\d{6}$/.test(code))return failure(400,'Введите шестизначный код.');
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   const result=await client.query('SELECT *,expires_at>now() AS valid FROM registration_challenges WHERE token_hash=$1 FOR UPDATE',[tokenHash(requestId)]);const row=result.rows[0];
   if(!row||!row.valid){await client.query('ROLLBACK');return failure(400,'Код недействителен или срок его действия истёк.');}
   if(!settings[row.method]){await client.query('ROLLBACK');return failure(503,'Регистрация этим способом пока недоступна.');}
   if(row.attempts>=5){await client.query('ROLLBACK');return failure(429,'Превышено число попыток. Запросите новый код позже.');}
   if(!equalHash(row.code_hash,digest(settings.secret,'code',requestId,code))){await client.query('UPDATE registration_challenges SET attempts=attempts+1 WHERE token_hash=$1',[tokenHash(requestId)]);await client.query('COMMIT');return failure(400,'Неверный код подтверждения.');}
   const account=await client.query("INSERT INTO accounts(email,phone,password_hash,email_verified_at,phone_verified_at) VALUES($1,$2,$3,CASE WHEN $1::text IS NULL THEN NULL ELSE now() END,CASE WHEN $2::text IS NULL THEN NULL ELSE now() END) RETURNING id",[row.method==='email'?row.contact:null,row.method==='phone'?row.contact:null,row.password_hash]);
   const archive=await client.query('INSERT INTO archives(name) VALUES($1) RETURNING id',['Семейный архив']);
   await client.query("INSERT INTO archive_members(archive_id,account_id,role) VALUES($1,$2,'owner')",[archive.rows[0].id,account.rows[0].id]);
   const session=token();await client.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES($1,$2,now()+interval '7 days')",[tokenHash(session),account.rows[0].id]);
   await client.query('DELETE FROM registration_challenges WHERE token_hash=$1',[tokenHash(requestId)]);
   await client.query('COMMIT');return {status:200,body:{ok:true},session};
  }catch(e){await client.query('ROLLBACK');if(e.code==='23505')return failure(409,'Регистрация не завершена. Попробуйте войти или используйте другой контакт.');throw e}finally{client.release()}
 }
 return {settings,start,verify};
}
module.exports={normalizeEmail,normalizePhone,digest,equalHash,config,sendEmail,sendSms,createRegistration};
