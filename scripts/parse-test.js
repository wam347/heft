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
