// Formerkennung mit gezeichneten (verwackelten) Formen prüfen
import assert from 'assert';
import fs from 'fs';
const src = fs.readFileSync(new URL('../public/shapes.js', import.meta.url), 'utf8');
const { recognizeShape } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
const jitter = (pts, a = 1.5) => pts.map((v) => v + rnd() * a);
const along = (corners, n = 15) => {
  const out = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const [x0, y0] = corners[i], [x1, y1] = corners[i + 1];
    for (let k = 0; k < n; k++) out.push(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n);
  }
  out.push(...corners[corners.length - 1]);
  return jitter(out);
};
const type = (pts, o) => recognizeShape(pts, o)?.type || null;

assert.equal(type(along([[10, 10], [200, 14]])), 'line');
const ln = recognizeShape(along([[10, 10], [200, 13]]));
assert.equal(ln.pts[1], ln.pts[3], 'fast waagerecht → waagerecht');
assert.equal(type(along([[50, 50], [200, 50], [200, 150], [50, 150], [52, 52]])), 'rect');
assert.equal(type(along([[50, 150], [120, 30], [190, 150], [52, 148]])), 'triangle');
const circ = [];
for (let k = 0; k <= 60; k++) circ.push(100 + Math.cos(k / 9.3) * 60, 100 + Math.sin(k / 9.3) * 58);
assert.equal(type(jitter(circ, 3)), 'circle');
const ell = [];
for (let k = 0; k <= 60; k++) ell.push(100 + Math.cos(k / 9.3) * 90, 100 + Math.sin(k / 9.3) * 40);
assert.equal(type(jitter(ell, 3)), 'ellipse');
// Pfeil in einem Zug: Schaft, Spitze
assert.equal(type(along([[20, 100], [200, 100], [180, 85], [200, 100], [180, 115]], 12)), 'polyline');
// Gekritzel bleibt Handschrift
const scr = [];
for (let k = 0; k < 120; k++) scr.push(20 + k * 2, 100 + Math.sin(k / 2) * 20 + Math.cos(k / 3.3) * 15);
assert.equal(type(scr), null);
assert.equal(type(along([[10, 10], [200, 18]]), { lineOnly: true }), 'line', 'Textmarker: gerade Linie');
assert.equal(type(along([[50, 50], [200, 50], [200, 150], [50, 150], [52, 52]]), { lineOnly: true }), null, 'Textmarker: keine Formen');
console.log('✓ Formerkennung: Linie (eingerastet), Rechteck, Dreieck, Kreis, Ellipse, Pfeil, Gekritzel bleibt');
