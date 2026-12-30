const {test}=require('node:test');
const assert=require('node:assert/strict');
const {zipSync,strToU8}=require('fflate');
const {parseGedcom,exportGedcom,dateParts}=require('../server/gedcom.cjs');
const {parseGedzip,makeGedzip,resolveMedia}=require('../server/gedzip.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const people=[{id:'p',name:'Иван Петров',birth:'12 мая 1900',story:'Первая строка\nВторая строка'},{id:'m',name:'Мария Петрова'},{id:'c',name:'Ребёнок',father:'p',mother:'m'}];
test('GEDCOM export preserves people, parents and multiline story on round trip',()=>{
 const parsed=parseGedcom(exportGedcom(people));assert.equal(parsed.people.length,3);assert.equal(parsed.people[0].name,'Иван Петров');assert.equal(parsed.people[0].birth,'12 MAY 1900');assert.equal(parsed.people[0].story,'Первая строка\nВторая строка');assert.equal(parsed.people[2].father,parsed.people[0].id);assert.equal(parsed.people[2].mother,parsed.people[1].id);
});
test('unknown dates are preserved in an event note instead of an invalid GEDCOM date',()=>{
 const ged=exportGedcom([{id:'p',name:'Имя',birth:'начало прошлого века'}]);const parsed=parseGedcom(ged);assert.equal(parsed.people[0].birth,'начало прошлого века');assert.equal(dateParts('1900').valid,'1900');
});
test('GEDZIP round trip carries media and their person references',async()=>{
 const output=makeGedzip(people,[{person_id:'p',mime_type:'image/png',content:png}]);const result=await parseGedzip(output);assert.equal(result.people.length,3);assert.equal(result.photos.length,1);assert.equal(result.photos[0].person_id,result.people[0].id);assert.deepEqual(result.photos[0].content,png);assert.equal(result.photos[0].is_cover,true);
});
test('ZIP rejects unsafe paths, missing photos and duplicate GEDCOM files',async()=>{
 const unsafe=Buffer.from(zipSync({'../evil':strToU8('bad'),'gedcom.ged':strToU8('0 @I1@ INDI\n1 NAME X\n0 TRLR')}));await assert.rejects(parseGedzip(unsafe));
 const missing=Buffer.from(zipSync({'gedcom.ged':strToU8('0 @I1@ INDI\n1 NAME X\n1 OBJE @M1@\n0 @M1@ OBJE\n1 FILE media/missing.png\n0 TRLR')}));await assert.rejects(parseGedzip(missing),/отсутствует фотография/);
 const duplicate=Buffer.from(zipSync({'gedcom.ged':strToU8('0 @I1@ INDI\n1 NAME X\n0 TRLR'),'other.ged':strToU8('x')}));await assert.rejects(parseGedzip(duplicate),/ровно один/);
 assert.throws(()=>resolveMedia('https://example.com/photo.jpg','gedcom.ged'));
 assert.throws(()=>resolveMedia('%2E%2E/file.png','gedcom.ged'));
});

test('export preserves selected spouse separately from another co-parent family',async()=>{
 const family=[{id:'p',name:'Родитель',spouse:'s'},{id:'s',name:'Супруг',spouse:'p'},{id:'other',name:'Другой родитель'},{id:'child',name:'Ребёнок',father:'p',mother:'other'}];
 const result=await parseGedzip(makeGedzip(family,[]));
 assert.equal(result.people[0].spouse,result.people[1].id);
 assert.equal(result.people[2].spouse,'');
 assert.equal(result.people[3].father,result.people[0].id);
 assert.equal(result.people[3].mother,result.people[2].id);
});

test('impossible dates are retained in a note rather than exported as valid dates',()=>{
 assert.equal(dateParts('2023-02-31').valid,'');
 const result=parseGedcom(exportGedcom([{id:'p',name:'Имя',birth:'2023-02-31'}]));
 assert.equal(result.people[0].birth,'2023-02-31');
});
