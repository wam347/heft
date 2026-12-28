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

// Tausenderpunkt: "3.939,30" ist 3939,3
const ok = (loesung, antwort) => checkField({ ...p(loesung), id: 'z' }, antwort);
for (const a of ['3939,30', '3.939,30', '3.939,30 €', '€ 3.939,3', '3 939,30', '3939.30']) assert.ok(ok('#3939,30 €', a), a);
for (const a of ['3.939', '3,939', '39.393,0', '3.939,31']) assert.ok(!ok('#3939,30 €', a), a);
assert.deepEqual([p('#3.939,30 €').value, p('#3.939,30 €').unit], [3939.3, '€']);
assert.equal(p('#1.234.567 ±1.000').value, 1234567);
assert.equal(p('#1.234.567 ±1.000').tol, 1000);
assert.deepEqual([p('1.024 MB').type, p('1.024 MB').value], ['zahl', 1024]);
assert.ok(ok('#1500', '1.500') && ok('#1,5', '1.500') && ok('#1,5', '1.5') && ok('#-1500', '-1.500'));
assert.ok(ok('100 MHz × 46 = 4600 MHz = 4,6 GHz', '100 × 46 = 4.600 MHz'));
for (const a of ['1.450 €', '1450', '1450 €', '1.450', '1.450,00 Euro']) assert.ok(ok('1.450 €', a), a);
for (const a of ['1,45', '145', '1.451 €', '']) assert.ok(!ok('1.450 €', a), a);
// Punkte, die keine Tausender trennen, bleiben, was sie sind
assert.ok(!ok('#125', '0.125'));
assert.ok(ok('#0,125', '0.125'));
for (const t of ['192.168.20.1', '192.168.178.100', '2.1.3', '2.10.4', 'TPM 2.0', '02.07.2023']) assert.equal(p(t).type, 'text', t);
assert.ok(ok('192.168.20.1', '192.168.20.1') && !ok('192.168.20.1', '192168201'));
assert.ok(ok('192.168.178.100', '192.168.178.100') && !ok('192.168.178.100', '192168178100'));
console.log('✓ Zahlen mit Tausenderpunkt, IP-Adressen und Kapitelnummern unverändert');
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
