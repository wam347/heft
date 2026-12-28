// Lösungsfelder aus PowerPoint: Erkennung der Feldarten
const assert = require('assert');
const { parseField: p, checkField } = require('../src/pptx');
assert.equal(p('X').type, 'check');
assert.equal(p('X').expected, true);
assert.equal(p('✓').expected, true);
assert.equal(p('✗').expected, false);
assert.equal(p('–').expected, false);
assert.equal(p('[ ]').expected, false);
assert.deepEqual([p('4 Steckplätze').type, p('4 Steckplätze').value], ['zahl', 4]);
assert.deepEqual([p('256 GB (höchstens 64 GB pro Modul)').type, p('256 GB (höchstens 64 GB pro Modul)').value], ['zahl', 256]);
assert.equal(p('C').type, 'text');
const e = p('DDR5_A2 und DDR5_B2 oder A2 und B2 (dann läuft Dual-Channel)');
assert.equal(e.type, 'text');
assert.ok(e.alternatives.includes('A2 und B2'));
if (checkField) {
  assert.ok(checkField({ ...p('4 Steckplätze'), id: 'a' }, '4'));
  assert.ok(checkField({ ...e, id: 'b' }, 'a2 und b2'));
}
console.log('✓ Lösungsfelder: Kreuz/Häkchen, Zahl mit Wort-Einheit, Klammerzusatz, Alternativen');
{
  // Ankreuzaufgabe ohne Kreuz gibt keine Punkte
  const { evaluate, checkGroups } = require('../src/pptx');
  const box = (id, x, y, expected) => ({ id, page: 0, x, y, w: 14, h: 14, type: 'check', expected, points: 1 });
  const ids = (l) => checkGroups(l).map((g) => g.map((f) => f.id).sort().join('')).sort().join(' ');
  const table = [box('a', 300, 100, true), box('b', 390, 100, false), box('c', 300, 125, false), box('d', 390, 125, true)];
  assert.equal(evaluate(table, {}).score, 0);
  assert.deepEqual(evaluate(table, {}).results, { a: false, b: false, c: false, d: false });
  assert.equal(evaluate(table, { a: true }).score, 2, 'nur die bearbeitete Zeile zählt');
  assert.equal(evaluate(table, { a: true, d: true }).score, 4);
  assert.equal(evaluate(table, { b: true, d: true }).score, 2);
  // zwei Fragen nebeneinander, zwei Listen untereinander, Zeile ohne richtiges Kreuz
  assert.equal(ids([box('a', 208, 10, true), box('b', 240, 10, false), box('c', 435, 10, false), box('d', 467, 10, true)]), 'ab cd');
  assert.equal(ids([box('a', 64, 103, false), box('b', 64, 125, true), box('c', 64, 148, false), box('d', 64, 196, true), box('e', 64, 219, false)]), 'abc de');
  assert.equal(ids([...table, box('e', 300, 150, false), box('f', 390, 150, false)]), 'ab cdef');
  console.log('✓ Ankreuzaufgaben: ohne Kreuz 0 Punkte, je Zeile bzw. Liste');
}
