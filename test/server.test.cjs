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
