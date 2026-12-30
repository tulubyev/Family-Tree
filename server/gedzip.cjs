'use strict';
const path=require('node:path').posix;
const yauzl=require('yauzl');
const crc32=require('buffer-crc32');
const { zipSync, strToU8 }=require('fflate');
const { exportGedcom, parseGedcom }=require('./gedcom.cjs');
const ZIP_LIMIT=50*1024*1024, TOTAL_LIMIT=100*1024*1024, FILE_LIMIT=5*1024*1024, ENTRY_LIMIT=5000;
function mimeFromBytes(bytes){
  if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
  if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'image/png';
  if(bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
  return null;
}
function validPath(name){return typeof name==='string' && name.length>0 && name.length<=1024 && !name.startsWith('/') && !name.includes('\\') && !name.includes('\0') && !name.split('/').some(v=>v==='..'||v==='.') && !/^[a-zA-Z]:/.test(name);}
async function unzipEntries(input){
  if(!Buffer.isBuffer(input)||input.length>ZIP_LIMIT)throw Error('Размер пакета превышает 50 МБ.');
  return new Promise((resolve,reject)=>{
    const entries=new Map();let total=0,count=0,ended=false,failed=false;
    function fail(e){if(failed)return;failed=true;reject(e instanceof Error?e:Error(String(e)))}
    yauzl.fromBuffer(input,{lazyEntries:true,autoClose:true,validateEntrySizes:true,strictFileNames:true},(error,zip)=>{
      if(error)return fail(Error('Не удалось открыть ZIP-пакет.'));
      zip.on('error',e=>fail(Error('Ошибка чтения ZIP: '+e.message)));
      zip.on('end',()=>{ended=true;resolve(entries)});
      zip.on('close',()=>{if(!ended&&!failed)fail(Error('ZIP-пакет завершился неожиданно.'))});
      zip.on('entry',entry=>{
        count++;const name=entry.fileName;
        if(count>ENTRY_LIMIT||!validPath(name)||entry.generalPurposeBitFlag&1||![0,8].includes(entry.compressionMethod)){zip.close();return fail(Error('Пакет содержит недопустимый путь, способ сжатия или слишком много файлов.'))}
        if(name.endsWith('/'))return zip.readEntry();
        if(entries.has(name)){zip.close();return fail(Error('В пакете повторяется путь к файлу.'))}
        if(entry.uncompressedSize>FILE_LIMIT || (total+=entry.uncompressedSize)>TOTAL_LIMIT){zip.close();return fail(Error('Файл в пакете больше 5 МБ или распакованный пакет больше 100 МБ.'))}
        const mode=(entry.externalFileAttributes>>>16)&0xf000;if(mode===0xa000){zip.close();return fail(Error('Символические ссылки в пакете не поддерживаются.'))}
        zip.openReadStream(entry,(err,stream)=>{
          if(err){zip.close();return fail(Error('Ошибка чтения файла пакета.'))}
          const chunks=[];let size=0;
          stream.on('data',chunk=>{size+=chunk.length;if(size>FILE_LIMIT){stream.destroy();zip.close();return fail(Error('Файл в пакете больше 5 МБ.'))}chunks.push(chunk)});
          stream.on('error',()=>{zip.close();fail(Error('Ошибка распаковки файла.'))});
          stream.on('end',()=>{if(failed)return;const data=Buffer.concat(chunks);if(size!==entry.uncompressedSize||crc32.unsigned(data)!==entry.crc32){zip.close();return fail(Error('Контрольная сумма файла в пакете не совпадает.'))}entries.set(name,data);zip.readEntry()});
        });
      });
      zip.readEntry();
    });
  });
}
function resolveMedia(file,gedPath){
  let decoded;try{decoded=decodeURIComponent(file)}catch{throw Error('В GEDCOM некорректный путь к фотографии.')}
  if(!validPath(decoded)||/^[a-z][a-z0-9+.-]*:/i.test(decoded)||decoded.includes('?')||decoded.includes('#'))throw Error('В GEDCOM есть внешние или абсолютные пути к фотографиям. Перенесите файлы в пакет с относительными путями.');
  const dir=path.dirname(gedPath);const resolved=dir==='.'?decoded:path.join(dir,decoded);
  if(!validPath(resolved))throw Error('Недопустимый путь к медиа.');return resolved;
}
async function parseGedzip(input){
  const entries=await unzipEntries(input);const candidates=[...entries.keys()].filter(name=>/\.ged$/i.test(name));
  const gedPath=entries.has('gedcom.ged')?'gedcom.ged':candidates.length===1?candidates[0]:null;
  if(!gedPath||candidates.length!==1)throw Error('В пакете должен быть ровно один файл GEDCOM.');
  const content=new TextDecoder('utf-8',{fatal:true}).decode(entries.get(gedPath));
  const {people,links}=parseGedcom(content);const photos=[],seen=new Set(),used=new Set([gedPath]),counts=new Map();let total=0;
  for(const link of links){
    const name=resolveMedia(link.path,gedPath),key=link.person_id+'\0'+name;
    if(seen.has(key))continue;seen.add(key);
    used.add(name);const data=entries.get(name);if(!data)throw Error(`В пакете отсутствует фотография: ${name}`);
    const mime=mimeFromBytes(data);if(!mime)throw Error(`Не поддерживается фотография: ${name}. Допустимы JPEG, PNG и WebP.`);
    const count=(counts.get(link.person_id)||0)+1;if(count>20)throw Error('В одной карточке более 20 фотографий.');counts.set(link.person_id,count);
    if((total+=data.length)>TOTAL_LIMIT)throw Error('Фотографии занимают больше 100 МБ.');
    photos.push({person_id:link.person_id,mime_type:mime,content:data,is_cover:count===1});
  }
  return {people,photos,ignoredFiles:[...entries.keys()].filter(name=>!used.has(name)).length};
}
function makeGedzip(people,photos){
  if(photos.length>ENTRY_LIMIT-1)throw Error('Слишком много файлов для одного пакета.');let total=0;
  const types={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
  const files={},meta=photos.map((p,i)=>{if(!types[p.mime_type]||!Buffer.isBuffer(p.content)||mimeFromBytes(p.content)!==p.mime_type)throw Error('Не удалось прочитать фотографию.');if(p.content.length>FILE_LIMIT||(total+=p.content.length)>TOTAL_LIMIT)throw Error('Фотоархив превышает доступный размер 100 МБ.');const name=`media/photo-${i+1}.${types[p.mime_type]}`;files[name]=new Uint8Array(p.content);return {person_id:p.person_id,mime_type:p.mime_type,path:name,xref:`@M${i+1}@`}});
  const ged=Buffer.from(exportGedcom(people,meta),'utf8');if(ged.length>FILE_LIMIT)throw Error('GEDCOM больше 5 МБ.');
  files['gedcom.ged']=strToU8(ged.toString('utf8'));const result=Buffer.from(zipSync(files,{level:0}));if(result.length>ZIP_LIMIT)throw Error('Готовый пакет больше 50 МБ.');return result;
}
module.exports={unzipEntries,resolveMedia,parseGedzip,makeGedzip,mimeFromBytes,ZIP_LIMIT};
