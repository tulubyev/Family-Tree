const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadApp() {
  const elements = new Map();
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', innerHTML: '', textContent: '', files: [],
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {}, setAttribute() {}, querySelector: element,
      querySelectorAll() { return []; }, click() {}
    });
    return elements.get(selector);
  }
  const context = {
    document: { querySelector: element, querySelectorAll() { return []; }, body: { classList: { add() {} } } },
    localStorage: { getItem() { return null; }, setItem() {} },
    window: { addEventListener() {} }, location: { protocol: 'file:' }, console, setTimeout, clearTimeout,
    requestAnimationFrame() {}, alert() {}, confirm() { return true; }, Blob, URL
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);
  return context;
}

test('GEDCOM imports family links, dates and inline notes', () => {
  const app = loadApp();
  app.input = `0 HEAD
0 @I1@ INDI
1 NAME Иван /Петров/
1 BIRT
2 DATE 1900
2 PLAC Иркутск
1 NOTE Первая строка
2 CONT Вторая строка
0 @I2@ INDI
1 NAME Мария /Петрова/
0 @I3@ INDI
1 NAME Анна /Петрова/
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
0 TRLR`;
  const result = vm.runInContext('parseGedcom(input)', app);
  assert.equal(result.length, 3);
  assert.equal(result[0].name, 'Иван Петров');
  assert.equal(result[0].birth, '1900');
  assert.equal(result[0].place, 'Иркутск');
  assert.equal(result[0].story, 'Первая строка\nВторая строка');
  assert.equal(result[0].spouse, '@I2@');
  assert.equal(result[2].father, '@I1@');
  assert.equal(result[2].mother, '@I2@');
});

test('CSV accepts commas and newlines inside quoted fields', () => {
  const app = loadApp();
  app.input = 'name,story\nАнна,"текст,\nистория"';
  assert.equal(vm.runInContext('parseCsv(input)[0].story', app), 'текст,\nистория');
});

test('import rejects duplicate IDs and GEDCOM without people', () => {
  const app = loadApp();
  assert.throws(() => vm.runInContext('normalize([{id:"x"},{id:"x"}])', app));
  assert.throws(() => vm.runInContext('parseGedcom("0 HEAD\\n0 TRLR")', app));
});

test('GEDCOM imports unnamed records and structured names without losing their links', () => {
  const app = loadApp();
  app.input = `0 HEAD
0 @I1@ INDI
1 NAME
2 GIVN Иван
2 SURN Петров
0 @I2@ INDI
0 @I3@ INDI
1 NAME Анна /Петрова/
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
0 TRLR`;
  const result = vm.runInContext('normalize(parseGedcom(input))', app);
  assert.equal(result[0].name, 'Иван Петров');
  assert.equal(result[1].name, 'Имя не указано');
  assert.equal(result[2].father, '@I1@');
  assert.equal(result[2].mother, '@I2@');
  assert.doesNotThrow(() => require('../server/validation.cjs').validatePeople(JSON.parse(JSON.stringify(result))));
});

test('JSON import gives empty IDs and names usable values', () => {
  const app=loadApp();
  const result=vm.runInContext('normalize([{id:" ", name:"  "}])',app);
  assert.ok(result[0].id.trim());
  assert.equal(result[0].name,'Имя не указано');
});
