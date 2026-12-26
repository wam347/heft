// Formerkennung: Nach dem Zeichnen kurz halten → aus der Linie wird eine gerade Linie, ein Kreis/eine Ellipse,
// ein Rechteck, ein Dreieck, ein Vieleck oder ein Linienzug (z. B. Pfeil). Ergebnis als Punktliste in PDF-Punkten.
// k: 'poly' = gerade Verbindungen (Ecken bleiben spitz), sonst geglättet wie Handschrift.

const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;
const r1 = (v) => Math.round(v * 10) / 10;

function toPoints(pts) {
  const p = [];
  for (let i = 0; i < pts.length; i += 2) p.push([pts[i], pts[i + 1]]);
  return p;
}
const flat = (p) => p.flatMap(([x, y]) => [r1(x), r1(y)]);

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  let t = len ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// Douglas-Peucker
function simplify(p, eps) {
  if (p.length < 3) return p.slice();
  let idx = 0, max = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = segDist(p[i], p[0], p[p.length - 1]);
    if (d > max) { max = d; idx = i; }
  }
  if (max <= eps) return [p[0], p[p.length - 1]];
  const a = simplify(p.slice(0, idx + 1), eps);
  const b = simplify(p.slice(idx), eps);
  return a.slice(0, -1).concat(b);
}

// mittlere Abweichung der Punkte vom Linienzug
function fitError(p, poly) {
  let sum = 0;
  for (const q of p) {
    let best = Infinity;
    for (let i = 0; i < poly.length - 1; i++) best = Math.min(best, segDist(q, poly[i], poly[i + 1]));
    sum += best;
  }
  return sum / p.length;
}

// Winkel nahe 0°, 45°, 90° … einrasten
function snapDir(a, b, tol = 6) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const s = Math.round(deg(ang) / 45) * 45;
  if (Math.abs(deg(ang) - s) > tol) return b;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [a[0] + Math.cos(rad(s)) * len, a[1] + Math.sin(rad(s)) * len];
}

export function snapLine(x0, y0, x1, y1) {
  const [x, y] = snapDir([x0, y0], [x1, y1]);
  return [r1(x0), r1(y0), r1(x), r1(y)];
}

function ellipsePts(cx, cy, rx, ry, rot = 0) {
  const out = [];
  const n = 72;
  for (let k = 0; k <= n + 1; k++) {
    const t = (k / n) * Math.PI * 2;
    const x = Math.cos(t) * rx, y = Math.sin(t) * ry;
    out.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
  }
  return out;
}

// Rechteck aus vier ungefähren Ecken: Ausrichtung nach der längsten Kante, nahe waagerecht/senkrecht einrasten
function regularRect(v, pts) {
  let best = 0, bi = 0;
  for (let i = 0; i < 4; i++) {
    const a = v[i], b = v[(i + 1) % 4];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) { best = l; bi = i; }
  }
  let th = Math.atan2(v[(bi + 1) % 4][1] - v[bi][1], v[(bi + 1) % 4][0] - v[bi][0]);
  const near = Math.round(deg(th) / 90) * 90;
  if (Math.abs(deg(th) - near) < 9) th = rad(near);
  const c = Math.cos(th), s = Math.sin(th);
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const [x, y] of pts) {
    const u = x * c + y * s, w = -x * s + y * c;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w);
  }
  const back = (u, w) => [u * c - w * s, u * s + w * c];
  const r = [back(u0, w0), back(u1, w0), back(u1, w1), back(u0, w1)];
  return [...r, r[0]];
}

const angleAt = (a, b, c) => {
  const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
  const d = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1);
  return deg(Math.acos(Math.max(-1, Math.min(1, d))));
};

export function recognizeShape(pts, { lineOnly = false } = {}) {
  const p = toPoints(pts);
  if (p.length < 4) return null;
  let L = 0;
  for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  if (L < 14) return null;
  const first = p[0], last = p[p.length - 1];
  const D = Math.hypot(last[0] - first[0], last[1] - first[1]);
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of p) { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); }
  const diag = Math.hypot(x2 - x1, y2 - y1) || 1;

  // Gerade
  if (D / L > 0.9 || (lineOnly && D / L > 0.6)) {
    const end = snapDir(first, last);
    return { type: 'line', k: 'poly', pts: flat([first, end]) };
  }
  if (lineOnly) return null;

  const closed = D < 0.36 * diag;
  if (closed) {
    const ring = [...p, p[0]];
    const v = simplify(ring, Math.max(3, 0.07 * diag));
    const verts = v.slice(0, -1);
    const errP = fitError(p, v);
    // Ellipse: Mitte = Schwerpunkt entlang der Linie, Radien aus der Ausdehnung
    let sx = 0, sy = 0, sl = 0;
    for (let i = 1; i < p.length; i++) {
      const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      sx += ((p[i][0] + p[i - 1][0]) / 2) * l;
      sy += ((p[i][1] + p[i - 1][1]) / 2) * l;
      sl += l;
    }
    const cx = sl ? sx / sl : (x1 + x2) / 2, cy = sl ? sy / sl : (y1 + y2) / 2;
    const rx = (x2 - x1) / 2 || 1, ry = (y2 - y1) / 2 || 1;
    const rmean = (rx + ry) / 2;
    const errE = (p.reduce((a, [x, y]) => a + Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1), 0) / p.length) * rmean;
    // Ecken: echte Vielecke haben deutlich spitzere Ecken als ein gezeichneter Kreis
    const sharp = verts.length >= 3 && verts.every((_, i) => angleAt(verts[(i + verts.length - 1) % verts.length], verts[i], verts[(i + 1) % verts.length]) < 125);
    if ((verts.length === 3 || verts.length === 4) && errP < 0.035 * diag && (errP < errE * 0.75 || sharp)) {
      if (verts.length === 4) {
        const angs = verts.map((_, i) => angleAt(verts[(i + 3) % 4], verts[i], verts[(i + 1) % 4]));
        if (angs.every((a) => Math.abs(a - 90) < 18)) return { type: 'rect', k: 'poly', pts: flat(regularRect(verts, p)) };
      }
      return { type: verts.length === 3 ? 'triangle' : 'polygon', k: 'poly', pts: flat([...verts, verts[0]]) };
    }
    if (verts.length >= 5 && verts.length <= 8 && sharp && errP < 0.035 * diag && errP < errE * 0.55) return { type: 'polygon', k: 'poly', pts: flat([...verts, verts[0]]) };
    if (errE < 0.075 * diag) {
      if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.18) {
        const r = rmean;
        return { type: 'circle', pts: flat(ellipsePts((x1 + x2) / 2, (y1 + y2) / 2, r, r)) };
      }
      return { type: 'ellipse', pts: flat(ellipsePts((x1 + x2) / 2, (y1 + y2) / 2, rx, ry)) };
    }
    if (verts.length >= 5 && verts.length <= 8 && errP < 0.035 * diag && sharp) return { type: 'polygon', k: 'poly', pts: flat([...verts, verts[0]]) };
    return null;
  }

  // Offener Linienzug (Winkel, Pfeil, Zickzack)
  const v = simplify(p, Math.max(2.5, 0.05 * diag));
  if (v.length >= 3 && v.length <= 7 && fitError(p, v) < 0.03 * diag) {
    const out = [v[0]];
    for (let i = 1; i < v.length; i++) out.push(snapDir(out[i - 1], v[i], 5));
    return { type: 'polyline', k: 'poly', pts: flat(out) };
  }
  return null;
}
