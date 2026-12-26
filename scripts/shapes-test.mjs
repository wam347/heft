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
// Freihand-Kreise: wackelig, mit Lücke oder Überlappung, beliebiger Anfang
for (let n = 0; n < 40; n++) {
  const r = 30 + Math.abs(rnd()) * 80, a0 = rnd() * 7, sweep = 2 * Math.PI * (0.88 + Math.abs(rnd()) * 0.25), sq = 1 + rnd() * 0.12;
  const pts = [];
  const steps = 30 + Math.round(Math.abs(rnd()) * 60);
  for (let k = 0; k <= steps; k++) {
    const t = a0 + (sweep * k) / steps;
    const w = 1 + 0.07 * Math.sin(t * 3 + n) + rnd() * 0.04;
    pts.push(200 + Math.cos(t) * r * w * sq, 200 + Math.sin(t) * r * w);
  }
  const got = type(pts);
  assert.ok(got === 'circle' || got === 'ellipse', `Freihand-Kreis ${n} wurde ${got}`);
}
// Fünfeck bleibt Vieleck
assert.equal(type(along([[100, 20], [180, 80], [150, 170], [50, 170], [20, 80], [98, 22]], 12)), 'polygon');
// Stillhalten am Ende (Apple Pencil zittert): Linie bleibt Linie, Dreieck bleibt Dreieck
const hold = (pts) => { const x = pts[pts.length - 2], y = pts[pts.length - 1]; for (let k = 0; k < 60; k++) pts.push(x + rnd() * 3, y + rnd() * 3); return pts; };
assert.equal(type(hold(along([[20, 20], [260, 90]], 30))), 'line', 'Linie mit Zittern am Ende');
assert.equal(type(hold(along([[50, 150], [120, 30], [190, 150], [52, 148]]))), 'triangle', 'Dreieck mit Zittern');
assert.equal(type(hold(along([[50, 50], [200, 50], [200, 150], [50, 150], [52, 52]]))), 'rect', 'Rechteck mit Zittern');
// schräge Ellipse
const tilt = [];
for (let k = 0; k <= 60; k++) { const t = k / 9.3, x = Math.cos(t) * 90, y = Math.sin(t) * 35; tilt.push(200 + x * 0.8 - y * 0.6, 200 + x * 0.6 + y * 0.8); }
const te = recognizeShape(hold(jitter(tilt, 3)));
assert.equal(te?.type, 'ellipse', 'schräge Ellipse');
console.log('✓ Formerkennung: Linie (eingerastet), Rechteck, Dreieck, Kreis, Ellipse, Pfeil, Gekritzel bleibt, Zittern beim Halten, schräge Ellipse');
