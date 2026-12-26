// Mitgelieferte Sticker: Netzwerksymbole und Schichtenmodelle als Striche und Text (bleiben bearbeitbar,
// lassen sich umfärben und vergrößern). Koordinaten in PDF-Punkten, Ursprung oben links.

const rect = (x1, y1, x2, y2) => ({ k: 'poly', pts: [x1, y1, x2, y1, x2, y2, x1, y2, x1, y1] });
const line = (...pts) => ({ k: 'poly', pts });
function ellipse(cx, cy, rx, ry, a0 = 0, a1 = 360, mod = null) {
  const pts = [];
  const n = Math.max(8, Math.round(Math.abs(a1 - a0) / 6));
  for (let k = 0; k <= n; k++) {
    const t = ((a0 + ((a1 - a0) * k) / n) * Math.PI) / 180;
    const f = mod ? mod(t) : 1;
    pts.push(Math.round((cx + Math.cos(t) * rx * f) * 10) / 10, Math.round((cy + Math.sin(t) * ry * f) * 10) / 10);
  }
  return { pts };
}
const arrowHead = (x, y, dir, s = 6) => {
  const a = (dir * Math.PI) / 180;
  const p = (da) => [Math.round((x - Math.cos(a + da) * s) * 10) / 10, Math.round((y - Math.sin(a + da) * s) * 10) / 10];
  return line(...p(0.5), x, y, ...p(-0.5));
};
const label = (t, w = 60, y = 64) => ({ x: Math.max(0, w / 2 - t.length * 2.7), y, s: 9, t });

const BRICKS = [];
for (let r = 0; r < 4; r++) {
  const y1 = 10 + r * 10;
  for (const x of r % 2 ? [10, 23, 36, 49] : [17, 30, 43]) BRICKS.push(line(x, y1, x, y1 + 10));
}

export const STICKERS = [
  { id: 'pc', name: 'PC', strokes: [rect(5, 5, 55, 40), rect(9, 9, 51, 36), line(30, 40, 30, 48), line(18, 49, 42, 49)], texts: [label('PC')] },
  { id: 'laptop', name: 'Laptop', strokes: [rect(11, 10, 49, 36), line(5, 40, 55, 40, 51, 46, 9, 46, 5, 40), line(11, 36, 5, 40), line(49, 36, 55, 40)], texts: [label('Laptop')] },
  { id: 'server', name: 'Server', strokes: [rect(16, 2, 44, 56), line(21, 12, 39, 12), line(21, 19, 39, 19), line(21, 26, 39, 26), ellipse(30, 46, 2.5, 2.5)], texts: [label('Server')] },
  {
    id: 'switch', name: 'Switch',
    strokes: [rect(2, 18, 58, 42), line(12, 26, 48, 26), arrowHead(48, 26, 0), line(48, 34, 12, 34), arrowHead(12, 34, 180)],
    texts: [label('Switch')],
  },
  {
    id: 'router', name: 'Router',
    strokes: [ellipse(30, 30, 24, 24), line(13, 30, 47, 30), arrowHead(47, 30, 0), arrowHead(13, 30, 180), line(30, 13, 30, 47), arrowHead(30, 47, 90), arrowHead(30, 13, 270)],
    texts: [label('Router')],
  },
  { id: 'firewall', name: 'Firewall', strokes: [rect(4, 10, 56, 50), line(4, 20, 56, 20), line(4, 30, 56, 30), line(4, 40, 56, 40), ...BRICKS], texts: [label('Firewall')] },
  { id: 'internet', name: 'Internet', strokes: [ellipse(30, 32, 25, 15, 0, 360, (t) => 1 + 0.16 * Math.abs(Math.sin(3.5 * t)))], texts: [label('Internet')] },
  {
    id: 'ap', name: 'Access Point',
    strokes: [rect(17, 42, 43, 52), line(30, 42, 30, 26), ellipse(30, 26, 8, 8, 225, 315), ellipse(30, 26, 14, 14, 225, 315), ellipse(30, 26, 20, 20, 225, 315)],
    texts: [label('Access Point')],
  },
  { id: 'drucker', name: 'Drucker', strokes: [rect(6, 22, 54, 44), rect(16, 8, 44, 22), rect(16, 44, 44, 56), line(44, 30, 49, 30)], texts: [label('Drucker')] },
  { id: 'handy', name: 'Smartphone', strokes: [rect(20, 4, 40, 56), line(26, 50, 34, 50), line(20, 10, 40, 10)], texts: [label('Smartphone')] },
  {
    id: 'db', name: 'Datenbank',
    strokes: [ellipse(30, 12, 18, 6), line(12, 12, 12, 48), line(48, 12, 48, 48), ellipse(30, 48, 18, 6, 0, 180), ellipse(30, 30, 18, 6, 0, 180)],
    texts: [label('Datenbank')],
  },
  { id: 'nas', name: 'NAS', strokes: [rect(10, 6, 50, 54), rect(15, 12, 45, 24), rect(15, 28, 45, 40), ellipse(41, 47, 2, 2)], texts: [label('NAS')] },
  { id: 'person', name: 'Benutzer', strokes: [ellipse(30, 16, 8, 8), line(14, 52, 16, 38, 24, 30, 36, 30, 44, 38, 46, 52)], texts: [label('Benutzer')] },
  { id: 'kabel', name: 'Verbindung', strokes: [line(4, 30, 56, 30), ellipse(4, 30, 2.5, 2.5), ellipse(56, 30, 2.5, 2.5)], texts: [] },
];

// Schichtenmodelle
function stack(id, name, rows, w = 150) {
  const strokes = [];
  const texts = [];
  const hgt = 16;
  rows.forEach((r, i) => {
    strokes.push(rect(0, i * hgt, w, (i + 1) * hgt));
    texts.push({ x: 5, y: i * hgt + 1, s: 9.5, t: r });
  });
  return { id, name, strokes, texts, wide: true };
}
export const MODELS = [
  stack('osi', 'OSI-Modell', ['7  Anwendung', '6  Darstellung', '5  Sitzung', '4  Transport', '3  Vermittlung', '2  Sicherung', '1  Bitübertragung']),
  stack('tcpip', 'TCP/IP-Modell', ['4  Anwendung', '3  Transport', '2  Internet', '1  Netzzugang']),
  stack('osi-leer', 'OSI leer zum Ausfüllen', ['7', '6', '5', '4', '3', '2', '1']),
];
