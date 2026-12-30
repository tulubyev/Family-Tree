'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { token, tokenHash, verifyPassword } = require('./security.cjs');
const { validatePeople } = require('./validation.cjs');

const databaseUrl = process.env.DATABASE_URL;
const siteOrigin = process.env.SITE_ORIGIN;
if (!databaseUrl || !siteOrigin) throw Error('DATABASE_URL and SITE_ORIGIN are required.');
const parsedOrigin = new URL(siteOrigin);
if (parsedOrigin.origin !== siteOrigin || (process.env.NODE_ENV === 'production' && parsedOrigin.protocol !== 'https:')) throw Error('SITE_ORIGIN must be an origin (HTTPS in production).');
const pool = new Pool({ connectionString: databaseUrl, max: 5 });
const root = path.resolve(__dirname, '..');
const assets = { '/': ['index.html','text/html; charset=utf-8'], '/index.html':['index.html','text/html; charset=utf-8'], '/style.css':['style.css','text/css; charset=utf-8'], '/app.js':['app.js','application/javascript; charset=utf-8'] };
const loginAttempts = new Map();
const cookieName = 'family_session';
function respond(res, status, data, extra = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control':'no-store', ...extra });
  res.end(body);
}
function cookie(req) {
  const part = (req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='));
  const value = part?.slice(cookieName.length+1);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
}
function cookieHeader(value, maxAge) {
  return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${parsedOrigin.protocol === 'https:' ? '; Secure' : ''}`;
}
async function body(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 5 * 1024 * 1024) { const e = Error('Файл слишком большой.'); e.status=413; throw e; }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { const e=Error('Некорректный JSON.');e.status=400;throw e; }
}
async function account(req) {
  const raw = cookie(req); if (!raw) return null;
  const result = await pool.query(`SELECT s.account_id, m.archive_id, m.role FROM sessions s JOIN archive_members m ON m.account_id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now() ORDER BY m.archive_id LIMIT 1`,[tokenHash(raw)]);
  return result.rows[0] || null;
}
function limitLogin(req) {
  const key = req.socket.remoteAddress || 'unknown'; const now=Date.now();
  for (const [k,v] of loginAttempts) if (now-v.start > 15*60*1000) loginAttempts.delete(k);
  let item = loginAttempts.get(key);
  if (!item) { item={start:now,count:0}; loginAttempts.set(key,item); }
  item.count++; return item.count <= 10;
}
async function handler(req,res) {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  const url = new URL(req.url,siteOrigin);
  if (['POST','PUT','PATCH','DELETE'].includes(req.method) && req.headers.origin !== siteOrigin) return respond(res,403,{error:'Неверный источник запроса.'});
  if (req.method==='GET' && url.pathname==='/api/health') {
    await pool.query('SELECT 1'); return respond(res,200,{status:'ok'});
  }
  if (req.method==='POST' && url.pathname==='/api/login') {
    if (!limitLogin(req)) return respond(res,429,{error:'Слишком много попыток. Попробуйте через 15 минут.'});
    const data=await body(req);
    if (typeof data?.email!=='string' || typeof data?.password!=='string' || data.email.length>254 || data.password.length>1024) return respond(res,400,{error:'Неверные данные.'});
    const result=await pool.query('SELECT id,password_hash FROM accounts WHERE lower(email)=lower($1)',[data.email.trim()]);
    const user=result.rows[0];
    if (!user || !(await verifyPassword(data.password,user.password_hash))) return respond(res,401,{error:'Неверная почта или пароль.'});
    const raw=token();
    await pool.query("DELETE FROM sessions WHERE expires_at < now()");
    await pool.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES($1,$2,now()+interval '7 days')",[tokenHash(raw),user.id]);
    return respond(res,200,{ok:true},{'Set-Cookie':cookieHeader(raw,604800)});
  }
  if (req.method==='POST' && url.pathname==='/api/logout') {
    const raw=cookie(req);if(raw)await pool.query('DELETE FROM sessions WHERE token_hash=$1',[tokenHash(raw)]);
    return respond(res,200,{ok:true},{'Set-Cookie':cookieHeader('',0)});
  }
  if (url.pathname.startsWith('/api/')) {
    const user=await account(req); if(!user)return respond(res,401,{error:'Войдите в архив.'});
    if(req.method==='GET' && url.pathname==='/api/archive'){
      const client=await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const a=await client.query('SELECT revision FROM archives WHERE id=$1',[user.archive_id]);
        const p=await client.query("SELECT id,name,birth,death,birthplace AS place,story,COALESCE(father_id,'') AS father,COALESCE(mother_id,'') AS mother,COALESCE(spouse_id,'') AS spouse FROM people WHERE archive_id=$1 ORDER BY created_at,id",[user.archive_id]);
        await client.query('COMMIT');
        return respond(res,200,{revision:a.rows[0].revision,people:p.rows});
      } catch(e) {await client.query('ROLLBACK');throw e;} finally {client.release()}

    }
    if(req.method==='PUT' && url.pathname==='/api/archive'){
      if(user.role==='viewer')return respond(res,403,{error:'Нет прав на изменение архива.'});
      const data=await body(req);let list;try{list=validatePeople(data?.people)}catch(e){return respond(res,400,{error:e.message})}
      if(typeof data.revision!=='string' || !/^\d+$/.test(data.revision))return respond(res,400,{error:'Неверная версия архива.'});
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const current=await client.query('SELECT revision FROM archives WHERE id=$1 FOR UPDATE',[user.archive_id]);
        if(current.rows[0].revision!==data.revision){await client.query('ROLLBACK');return respond(res,409,{error:'Архив изменился в другой вкладке. Скачайте свои изменения и обновите страницу.'})}
        await client.query('DELETE FROM people WHERE archive_id=$1',[user.archive_id]);
        for(const p of list) await client.query('INSERT INTO people(archive_id,id,name,birth,death,birthplace,story,father_id,mother_id,spouse_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[user.archive_id,p.id,p.name,p.birth,p.death,p.place,p.story,p.father||null,p.mother||null,p.spouse||null]);
        const updated=await client.query('UPDATE archives SET revision=revision+1,updated_at=now() WHERE id=$1 RETURNING revision',[user.archive_id]);
        await client.query('COMMIT');return respond(res,200,{revision:updated.rows[0].revision});
      } catch(e) {await client.query('ROLLBACK');throw e;} finally {client.release()}
    }
    return respond(res,404,{error:'Не найдено.'});
  }
  if(req.method==='GET' && assets[url.pathname]){
    const [file,mime]=assets[url.pathname];const content=await fs.readFile(path.join(root,file));res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-cache'});return res.end(content);
  }
  return respond(res,404,{error:'Не найдено.'});
}
if (require.main === module) {
  const server=http.createServer((req,res)=>handler(req,res).catch(e=>{console.error('Request error:',e.message);if(!res.headersSent)respond(res,e.status||500,{error:e.status?e.message:'Ошибка сервера.'});else res.end()}));
  const port=Number(process.env.PORT||3000);server.listen(port,'0.0.0.0',()=>console.log(`Family Tree listening on ${port}`));
  process.on('SIGTERM',()=>server.close(()=>pool.end()));
}
module.exports={ handler, pool };
