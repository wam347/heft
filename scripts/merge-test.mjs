// Test: Zusammenführen zweier Stände (offline / zwei Geräte)
import assert from 'node:assert/strict';
import fs from 'node:fs';
// public/merge.js ist ein Browser-Modul (ESM), das Repo ist CommonJS: als ES-Modul laden
const src = fs.readFileSync(new URL('../public/merge.js', import.meta.url), 'utf8');
const { mergeLayer } = await import('data:text/javascript,' + encodeURIComponent(src));

const s = (id, x = 0) => ({ id, c: '#000', w: 1, pts: [x, 0, x + 1, 1] });
const base = { pages: [{ strokes: [s('a'), s('b')], texts: [], images: [] }], answers: { f1: '1', f2: 'x' }, answersAt: { f1: 1, f2: 1 } };
// Gerät A (offline): c neu, b gelöscht, a verschoben, f1 geändert (später)
const mine = { pages: [{ strokes: [s('a', 5), s('c')], texts: [], images: [] }], answers: { f1: '2', f2: 'x' }, answersAt: { f1: 300, f2: 1 } };
// Server (Gerät B): d neu, f1 und f2 geändert (f1 früher als A)
const theirs = { pages: [{ strokes: [s('a'), s('b'), s('d')], texts: [{ id: 't1', x: 1, y: 1, t: 'Hallo' }], images: [] }, { strokes: [s('e')], texts: [], images: [] }],
  answers: { f1: '3', f2: 'y' }, answersAt: { f1: 200, f2: 250 } };
const m = mergeLayer(base, mine, theirs);
const ids = m.pages[0].strokes.map((x) => x.id).sort();
assert.deepEqual(ids, ['a', 'c', 'd'], 'neu von beiden, Löschung von A bleibt');
assert.equal(m.pages[0].strokes.find((x) => x.id === 'a').pts[0], 5, 'Verschiebung von A');
assert.equal(m.pages[0].texts.length, 1);
assert.equal(m.pages.length, 2, 'zweite Seite von B bleibt');
assert.equal(m.answers.f1, '2', 'gleiches Feld: neuere Eingabe (A) gewinnt');
assert.equal(m.answers.f2, 'y', 'nur B hat f2 geändert');
// B neuer als A bei gleichem Feld
const m2 = mergeLayer(base, { ...mine, answersAt: { f1: 100 } }, theirs);
assert.equal(m2.answers.f1, '3');
// Striche ohne Kennung (ältere Daten)
const old = { pages: [{ strokes: [{ c: '#000', w: 1, pts: [1, 1] }], texts: [], images: [] }] };
const m3 = mergeLayer(old, { pages: [{ strokes: [{ c: '#000', w: 1, pts: [1, 1] }, s('n')], texts: [], images: [] }] }, old);
assert.equal(m3.pages[0].strokes.length, 2);
console.log('✓ Zusammenführen (offline, zwei Geräte)');
