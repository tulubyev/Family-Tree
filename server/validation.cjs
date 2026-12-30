'use strict';
function validatePeople(data) {
  if (!Array.isArray(data) || data.length > 10000) throw Error('Ожидался список не более 10000 человек.');
  const ids = new Set();
  const limits = { id: 200, name: 200, birth: 200, death: 200, place: 500, story: 50000, father: 200, mother: 200, spouse: 200 };
  const result = data.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('Неверная карточка.');
    const p = {};
    for (const [field, limit] of Object.entries(limits)) {
      const val = item[field] ?? '';
      if (typeof val !== 'string' || val.length > limit || val.includes('\0')) throw Error('Неверное поле: ' + field);
      p[field] = val;
    }
    if (!p.id.trim()) throw Error('У карточки отсутствует идентификатор.');
    if (!p.name.trim()) throw Error('У карточки отсутствует имя.');
    if (ids.has(p.id)) throw Error('В архиве есть повторяющиеся идентификаторы карточек.');
    ids.add(p.id);
    if ([p.father,p.mother,p.spouse].includes(p.id) || (p.father && p.father === p.mother)) throw Error('Некорректная родственная связь.');
    return p;
  });
  for (const p of result) for (const relation of [p.father,p.mother,p.spouse]) if (relation && !ids.has(relation)) throw Error('Связь указывает на отсутствующего человека.');
  const byId = new Map(result.map(p => [p.id,p]));
  const state = new Map();
  for (const p of result) {
    const stack = [[p.id, false]];
    while (stack.length) {
      const [id, finished] = stack.pop();
      if (finished) { state.set(id, 2); continue; }
      if (state.get(id) === 2) continue;
      if (state.get(id) === 1) throw Error('Обнаружен замкнутый круг родственных связей.');
      state.set(id, 1); stack.push([id,true]);
      const person = byId.get(id);
      for (const parent of [person.father,person.mother]) if (parent) stack.push([parent,false]);
    }
  }
  return result;
}
module.exports = { validatePeople };
