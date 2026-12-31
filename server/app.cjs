'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { token, tokenHash, verifyPassword } = require('./security.cjs');
const { validatePeople } = require('./validation.cjs');
const { findMatches, findAllMatches } = require('./matches.cjs');
const { exportGedcom } = require('./gedcom.cjs');
const { parseGedzip, makeGedzip, mimeFromBytes, ZIP_LIMIT } = require('./gedzip.cjs');
const { createRegistration, normalizeEmail, normalizePhone } = require('./registration.cjs');

const databaseUrl = process.env.DATABASE_URL;
const siteOrigin = process.env.SITE_ORIGIN;
if (!databaseUrl || !siteOrigin) throw Error('DATABASE_URL and SITE_ORIGIN are required.');
const parsedOrigin = new URL(siteOrigin);
if (parsedOrigin.origin !== siteOrigin || (process.env.NODE_ENV === 'production' && parsedOrigin.protocol !== 'https:')) throw Error('SITE_ORIGIN must be an origin (HTTPS in production).');
const pool = new Pool({ connectionString: databaseUrl, max: 5 });
const registration=createRegistration({pool});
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
async function readBytes(req, limit = 5 * 1024 * 1024) {
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) { const e = Error('Файл слишком большой.'); e.status=413; throw e; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function body(req) {
  const data = await readBytes(req);
  try { return JSON.parse(data.toString('utf8')); }
  catch { const e=Error('Некорректный JSON.');e.status=400;throw e; }
}
async function account(req, archiveId = null) {
  const raw = cookie(req); if (!raw) return null;
  const result = await pool.query(`SELECT s.account_id, m.archive_id, m.role FROM sessions s JOIN archive_members m ON m.account_id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now() AND ($2::bigint IS NULL OR m.archive_id=$2) ORDER BY m.archive_id LIMIT 1`,[tokenHash(raw),archiveId]);
  return result.rows[0] || null;
}
function loginKey(identifier){return require('node:crypto').createHash('sha256').update(identifier.toLowerCase().trim()).digest('hex')}
function limitLogin(identifier) {
  const key=loginKey(identifier);
  const now=Date.now();for(const [k,v] of loginAttempts)if(now-v.start>15*60*1000)loginAttempts.delete(k);
  let global=loginAttempts.get('global');if(!global){global={start:now,count:0};loginAttempts.set('global',global)}
  let item=loginAttempts.get(key);if(!item){if(loginAttempts.size>=5000)return false;item={start:now,count:0};loginAttempts.set(key,item)}
  global.count++;item.count++;return global.count<=300&&item.count<=10;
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
  if(req.method==='GET' && url.pathname==='/api/registration/options')return respond(res,200,{email:registration.settings.email,phone:registration.settings.phone});
  if(req.method==='POST' && url.pathname==='/api/registration/start'){
    const result=await registration.start(await body(req),req.socket.remoteAddress);return respond(res,result.status,result.body);
  }
  if(req.method==='POST' && url.pathname==='/api/registration/verify'){
    const result=await registration.verify(await body(req));return respond(res,result.status,result.body,result.session?{'Set-Cookie':cookieHeader(result.session,604800)}:{});
  }
  if (req.method==='POST' && url.pathname==='/api/login') {
    const data=await body(req);
    const identifier=typeof data?.identifier==='string'?data.identifier:data?.email;
    if (typeof identifier!=='string' || typeof data?.password!=='string' || identifier.length>254 || data.password.length>1024) return respond(res,400,{error:'Неверные данные.'});
    const email=normalizeEmail(identifier),phone=normalizePhone(identifier);
    if(!limitLogin(email||phone||identifier))return respond(res,429,{error:'Слишком много попыток. Попробуйте через 15 минут.'});
    if(!email&&!phone)return respond(res,401,{error:'Неверные данные для входа.'});
    const result=await pool.query('SELECT id,password_hash FROM accounts WHERE (lower(email)=$1 AND email_verified_at IS NOT NULL) OR (phone=$2 AND phone_verified_at IS NOT NULL)',[email,phone]);
    const user=result.rows[0];
    if (!user || !(await verifyPassword(data.password,user.password_hash))) return respond(res,401,{error:'Неверные данные для входа.'});
    loginAttempts.delete(loginKey(email||phone));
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
    const archiveId=url.searchParams.get('archive');
    if(archiveId!==null && (!/^[1-9][0-9]{0,17}$/.test(archiveId)))return respond(res,400,{error:'Неверный архив.'});
    const user=await account(req,archiveId); if(!user)return respond(res,401,{error:'Нет доступа к архиву или сеанс закончился.'});
    if(req.method==='GET' && url.pathname==='/api/archives'){
      const rows=await pool.query('SELECT a.id,a.name,m.role FROM archive_members m JOIN archives a ON a.id=m.archive_id WHERE m.account_id=$1 ORDER BY a.id',[user.account_id]);
      return respond(res,200,{archives:rows.rows});
    }
    if(req.method==='POST' && url.pathname==='/api/archives'){
      const data=await body(req); const name=typeof data?.name==='string'?data.name.trim():'';
      if(!name||name.length>120)return respond(res,400,{error:'Введите название дерева (до 120 символов).'});
      const client=await pool.connect();
      try{await client.query('BEGIN');const a=await client.query('INSERT INTO archives(name) VALUES($1) RETURNING id,name',[name]);await client.query("INSERT INTO archive_members(archive_id,account_id,role) VALUES($1,$2,'owner')",[a.rows[0].id,user.account_id]);await client.query('COMMIT');return respond(res,201,{archive:{...a.rows[0],role:'owner'}})}
      catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
    }
    if(req.method==='DELETE' && url.pathname==='/api/archives'){
      if(!archiveId)return respond(res,400,{error:'Выберите дерево для удаления.'});
      if(user.role!=='owner')return respond(res,403,{error:'Удалить дерево может только владелец.'});
      const client=await pool.connect();
      try{
        await client.query('BEGIN');await client.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[user.account_id]);
        const owned=await client.query("SELECT a.id FROM archives a JOIN archive_members m ON m.archive_id=a.id WHERE a.id=$1 AND m.account_id=$2 AND m.role='owner' FOR UPDATE OF a",[archiveId,user.account_id]);
        if(!owned.rows.length){await client.query('ROLLBACK');return respond(res,403,{error:'Нет доступа к удалению дерева.'})}
        const members=await client.query('SELECT count(*) AS count FROM archive_members WHERE archive_id=$1',[archiveId]);
        if(Number(members.rows[0].count)>1){await client.query('ROLLBACK');return respond(res,409,{error:'Нельзя удалить дерево, доступное другим участникам.'})}
        const available=await client.query('SELECT count(*) AS count FROM archive_members WHERE account_id=$1',[user.account_id]);
        if(Number(available.rows[0].count)<2){await client.query('ROLLBACK');return respond(res,409,{error:'Последнее доступное дерево удалить нельзя. Сначала создайте другое.'})}
        await client.query('DELETE FROM archives WHERE id=$1',[archiveId]);await client.query('COMMIT');return respond(res,200,{ok:true});
      }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
    }
    if(req.method==='GET' && url.pathname==='/api/matches'){
      if(user.role!=='owner')return respond(res,403,{error:'Совпадения доступны владельцу дерева.'});
      const other=url.searchParams.get('other'),scope=url.searchParams.get('scope');
      if(scope!==null&&scope!=='all')return respond(res,400,{error:'Неверный режим сравнения.'});
      if(other!==null&&(!/^[1-9][0-9]{0,17}$/.test(other)||other===String(user.archive_id)))return respond(res,400,{error:'Выберите другое дерево.'});
      if(scope==='all'){
        const all=await pool.query("SELECT p.id,p.name,p.birth,a.id AS archive_id,a.name AS archive_name FROM archive_members m JOIN archives a ON a.id=m.archive_id JOIN people p ON p.archive_id=a.id WHERE m.account_id=$1 AND m.role='owner' ORDER BY a.id,p.id",[user.account_id]);
        return respond(res,200,{...findAllMatches(all.rows),checked:all.rows.length});
      }
      const current=await pool.query('SELECT p.id,p.name,p.birth,a.id AS archive_id,a.name AS archive_name FROM people p JOIN archives a ON a.id=p.archive_id WHERE p.archive_id=$1',[user.archive_id]);
      const others=await pool.query("SELECT p.id,p.name,p.birth,a.id AS archive_id,a.name AS archive_name FROM archive_members m JOIN archives a ON a.id=m.archive_id JOIN people p ON p.archive_id=a.id WHERE m.account_id=$1 AND m.role='owner' AND a.id<>$2 AND ($3::bigint IS NULL OR a.id=$3) ORDER BY a.id,p.id",[user.account_id,user.archive_id,other]);
      return respond(res,200,{...findMatches(current.rows,others.rows),checked:current.rows.length});
    }
    if(url.pathname==='/api/photos' || url.pathname==='/api/photo'){
      const personId=url.searchParams.get('person');const photoId=url.searchParams.get('photo');
      if(!personId || personId.length>200 || personId.includes('\0'))return respond(res,400,{error:'Неверная карточка.'});
      if(photoId!==null&&!/^[1-9][0-9]{0,17}$/.test(photoId))return respond(res,400,{error:'Неверная фотография.'});
      if(req.method==='GET' && url.pathname==='/api/photos'){
        const photos=await pool.query('SELECT id,is_cover FROM person_photos WHERE archive_id=$1 AND person_id=$2 ORDER BY id',[user.archive_id,personId]);
        return respond(res,200,{photos:photos.rows});
      }
      if(req.method==='GET' && url.pathname==='/api/photo'){
        const photo=await pool.query('SELECT mime_type,content FROM person_photos WHERE archive_id=$1 AND person_id=$2 AND (($3::bigint IS NULL AND is_cover) OR id=$3)',[user.archive_id,personId,photoId]);
        if(!photo.rowCount)return respond(res,404,{error:'Фотография не найдена.'});
        res.writeHead(200,{'Content-Type':photo.rows[0].mime_type,'Cache-Control':'private, no-store'});return res.end(photo.rows[0].content);
      }
      if(user.role==='viewer')return respond(res,403,{error:'Нет прав на изменение архива.'});
      if((req.method==='POST' && url.pathname==='/api/photos')||(['PATCH','DELETE'].includes(req.method)&&url.pathname==='/api/photo'&&photoId)){
        let content=null, mime=null;
        if(req.method==='POST'){
          content=await readBytes(req);mime=(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
          if(!mimeFromBytes(content)||mimeFromBytes(content)!==mime)return respond(res,400,{error:'Выберите фотографию JPEG, PNG или WebP.'});
        }
        const client=await pool.connect();
        try{
          await client.query('BEGIN');await client.query('SELECT id FROM archives WHERE id=$1 FOR UPDATE',[user.archive_id]);
          const exists=await client.query('SELECT 1 FROM people WHERE archive_id=$1 AND id=$2',[user.archive_id,personId]);
          if(!exists.rowCount){await client.query('ROLLBACK');return respond(res,404,{error:'Сначала сохраните карточку.'})}
          if(req.method==='POST'){
            const existing=await client.query('SELECT count(*)::int AS count FROM person_photos WHERE archive_id=$1 AND person_id=$2',[user.archive_id,personId]);
            if(existing.rows[0].count>=20){await client.query('ROLLBACK');return respond(res,400,{error:'В карточке может быть не более 20 фотографий.'})}
            await client.query('INSERT INTO person_photos(archive_id,person_id,mime_type,content,is_cover) VALUES($1,$2,$3,$4,$5)',[user.archive_id,personId,mime,content,existing.rows[0].count===0]);
          }else if(req.method==='PATCH'){
            const selected=await client.query('SELECT 1 FROM person_photos WHERE archive_id=$1 AND person_id=$2 AND id=$3',[user.archive_id,personId,photoId]);
            if(!selected.rowCount){await client.query('ROLLBACK');return respond(res,404,{error:'Фотография не найдена.'})}
            await client.query('UPDATE person_photos SET is_cover=false WHERE archive_id=$1 AND person_id=$2 AND is_cover',[user.archive_id,personId]);
            await client.query('UPDATE person_photos SET is_cover=true WHERE archive_id=$1 AND person_id=$2 AND id=$3',[user.archive_id,personId,photoId]);
          }else{
            const deleted=await client.query('DELETE FROM person_photos WHERE archive_id=$1 AND person_id=$2 AND id=$3 RETURNING is_cover',[user.archive_id,personId,photoId]);
            if(!deleted.rowCount){await client.query('ROLLBACK');return respond(res,404,{error:'Фотография не найдена.'})}
            if(deleted.rows[0].is_cover)await client.query('UPDATE person_photos SET is_cover=true WHERE id=(SELECT id FROM person_photos WHERE archive_id=$1 AND person_id=$2 ORDER BY id LIMIT 1)',[user.archive_id,personId]);
          }
          await client.query('COMMIT');return respond(res,200,{ok:true});
        }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
      }
    }
    if(req.method==='GET' && ['/api/export/gedcom','/api/export/gedzip'].includes(url.pathname)){
      const client=await pool.connect();
      try{
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const people=await client.query("SELECT id,name,birth,death,birthplace AS place,story,COALESCE(father_id,'') AS father,COALESCE(mother_id,'') AS mother,COALESCE(spouse_id,'') AS spouse FROM people WHERE archive_id=$1 ORDER BY created_at,id",[user.archive_id]);
        let output,mime,filename;
        if(url.pathname==='/api/export/gedzip'){
          const totals=await client.query('SELECT count(*)::int AS count,COALESCE(sum(octet_length(content)),0)::bigint AS bytes FROM person_photos WHERE archive_id=$1',[user.archive_id]);
          if(Number(totals.rows[0].count)>4999||Number(totals.rows[0].bytes)>ZIP_LIMIT){await client.query('ROLLBACK');return respond(res,400,{error:'Архив содержит более 4999 фотографий или более 50 МБ медиа. Для полной копии используйте резервное копирование базы.'})}
          const photos=await client.query('SELECT person_id,mime_type,content FROM person_photos WHERE archive_id=$1 ORDER BY person_id,is_cover DESC,id',[user.archive_id]);
          try{output=makeGedzip(people.rows,photos.rows)}catch(e){await client.query('ROLLBACK');return respond(res,400,{error:e.message})}
          mime='application/zip';filename='family-tree.gdz';
        }else{
          try{output=Buffer.from(exportGedcom(people.rows),'utf8')}catch(e){await client.query('ROLLBACK');return respond(res,400,{error:e.message})}
          mime='text/plain; charset=utf-8';filename='family-tree.ged';
        }
        await client.query('COMMIT');res.writeHead(200,{'Content-Type':mime,'Content-Disposition':`attachment; filename="${filename}"`,'Cache-Control':'private, no-store'});return res.end(output);
      }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
    }
    if(req.method==='POST' && url.pathname==='/api/import/gedzip'){
      if(user.role==='viewer')return respond(res,403,{error:'Нет прав на изменение архива.'});
      const revision=url.searchParams.get('revision');if(!revision||!/^\d+$/.test(revision))return respond(res,400,{error:'Неверная версия архива.'});
      const bytes=await readBytes(req,ZIP_LIMIT);let imported;
      try{imported=await parseGedzip(bytes)}catch(e){return respond(res,400,{error:e.message||'Не удалось прочитать пакет.'})}
      const client=await pool.connect();
      try{
        await client.query('BEGIN');const current=await client.query('SELECT revision FROM archives WHERE id=$1 FOR UPDATE',[user.archive_id]);
        if(current.rows[0].revision!==revision){await client.query('ROLLBACK');return respond(res,409,{error:'Архив изменился в другой вкладке. Обновите страницу и повторите импорт.'})}
        const existing=await client.query('SELECT 1 FROM person_photos WHERE archive_id=$1 LIMIT 1',[user.archive_id]);
        if(existing.rowCount){await client.query('ROLLBACK');return respond(res,409,{error:'В дереве есть фотографии. Создайте новое дерево для импорта пакета.'})}
        await client.query('DELETE FROM people WHERE archive_id=$1',[user.archive_id]);
        for(const p of imported.people)await client.query('INSERT INTO people(archive_id,id,name,birth,death,birthplace,story,father_id,mother_id,spouse_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[user.archive_id,p.id,p.name,p.birth,p.death,p.place,p.story,p.father||null,p.mother||null,p.spouse||null]);
        for(const p of imported.photos)await client.query('INSERT INTO person_photos(archive_id,person_id,mime_type,content,is_cover) VALUES($1,$2,$3,$4,$5)',[user.archive_id,p.person_id,p.mime_type,p.content,p.is_cover]);
        const updated=await client.query('UPDATE archives SET revision=revision+1,updated_at=now() WHERE id=$1 RETURNING revision',[user.archive_id]);await client.query('COMMIT');
        return respond(res,200,{revision:updated.rows[0].revision,people:imported.people.length,photos:imported.photos.length,ignoredFiles:imported.ignoredFiles});
      }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
    }
    if(req.method==='GET' && url.pathname==='/api/archive'){
      const client=await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const a=await client.query('SELECT revision FROM archives WHERE id=$1',[user.archive_id]);
        const p=await client.query("SELECT p.id,p.name,p.birth,p.death,p.birthplace AS place,p.story,COALESCE(p.father_id,'') AS father,COALESCE(p.mother_id,'') AS mother,COALESCE(p.spouse_id,'') AS spouse,EXISTS(SELECT 1 FROM person_photos ph WHERE ph.archive_id=p.archive_id AND ph.person_id=p.id) AS has_photo FROM people p WHERE p.archive_id=$1 ORDER BY p.created_at,p.id",[user.archive_id]);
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
        await client.query('DELETE FROM person_photos ph WHERE ph.archive_id=$1 AND NOT EXISTS (SELECT 1 FROM people p WHERE p.archive_id=ph.archive_id AND p.id=ph.person_id)',[user.archive_id]);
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
