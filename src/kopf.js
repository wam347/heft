// Blattkopf: „Name:“, „Datum:“ und „Klasse:“ füllt das Heft beim ersten Öffnen durch den Schüler aus.
//
// Die Datei im Material bleibt unverändert: Gesucht werden die drei Beschriftungen oben auf den Seiten des fertigen PDFs,
// geschrieben wird darüber (Ansicht, Live-Blick, PDF-Export). Die Einträge sind keine Lösungsfelder und zählen nicht als Arbeit.
// Datum und Klasse gelten ab dem ersten Öffnen und ändern sich danach nicht mehr (auch nicht beim Hochstufen).
const fs = require('fs');
const path = require('path');
const db = require('./db');
const cfg = require('./config');

db.addColumn('versions', 'kopf_json', 'TEXT'); // Lage: [{ page, k, label:{x,y,w}, cell:{x,y,w,h} }], NULL = noch nicht gesucht
db.addColumn('copies', 'kopf_json', 'TEXT'); // { datum: 'JJJJ-MM-TT', klasse, ohne: ['name'] }, NULL = noch nicht geöffnet

const KEYS = { name: 'name', datum: 'datum', klasse: 'klasse' };
const TOP = 0.15; // nur im oberen Teil der Seite suchen
const SIZE = 12;
const MIN = 8;

const berlin = (d) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const today = () => berlin(new Date());
const dayOf = (ts) => berlin(new Date(`${ts.replace(' ', 'T')}Z`)); // Zeitstempel der Datenbank (UTC)
const german = (iso) => iso.split('-').reverse().join('.');

const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

// Umrisse aller gezeichneten Formen einer Seite, Ursprung oben links
async function shapes(page, vp, OPS) {
  const out = [];
  const list = await page.getOperatorList();
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  list.fnArray.forEach((fn, i) => {
    const a = list.argsArray[i];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() || m;
    else if (fn === OPS.transform) m = mul(m, a);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(m);
      if (a?.[0]) m = mul(m, a[0]);
    } else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() || m;
    else if (fn === OPS.constructPath && a?.[2]) {
      const b = a[2];
      const p = [[b[0], b[1]], [b[2], b[3]]].map(([x, y]) => vp.convertToViewportPoint(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]));
      const x = Math.min(p[0][0], p[1][0]);
      const y = Math.min(p[0][1], p[1][1]);
      out.push({ x, y, w: Math.abs(p[0][0] - p[1][0]), h: Math.abs(p[0][1] - p[1][1]) });
    }
  });
  return out;
}

async function findHead(pdfBuf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBuf), isEvalSupported: false, useSystemFonts: false });
  const out = [];
  try {
    const doc = await task.promise;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const items = (await page.getTextContent()).items
        .filter((t) => String(t.str || '').trim())
        .map((t) => {
          const [x, y] = vp.convertToViewportPoint(t.transform[4], t.transform[5]);
          return { s: t.str.trim(), x, y, w: t.width };
        })
        .filter((t) => t.y < vp.height * TOP);
      const labels = {};
      for (const t of items) {
        const k = KEYS[/^(name|datum|klasse)\s*:$/i.exec(t.s)?.[1].toLowerCase()];
        if (k && !labels[k]) labels[k] = t;
      }
      // Ein einzelnes „Name:“ kann zu einer Aufgabe gehören: nur der ganze Kopf zählt
      if (Object.keys(labels).length < 3) continue;
      const rects = await shapes(page, vp, pdfjs.OPS);
      for (const [k, l] of Object.entries(labels)) {
        const inside = rects.filter((r) => r.x <= l.x + 1 && r.x + r.w > l.x + l.w && r.y < l.y - 2 && r.y + r.h > l.y && r.h >= 14 && r.h <= 70);
        let cell = inside.sort((a, b) => a.w * a.h - b.w * b.h)[0];
        if (!cell) {
          // Kopf ohne Kästen: bis zum nächsten Text rechts daneben
          const next = items.filter((t) => t !== l && t.x > l.x + l.w && Math.abs(t.y - l.y) < 24).map((t) => t.x);
          const right = Math.min(vp.width - 20, l.x + l.w + 160, ...next);
          cell = { x: l.x, y: l.y - 12, w: right - l.x, h: 15 };
        }
        const r1 = (n) => Math.round(n * 10) / 10;
        out.push({ page: i - 1, k, label: { x: r1(l.x), y: r1(l.y), w: r1(l.w) }, cell: { x: r1(cell.x), y: r1(cell.y), w: r1(cell.w), h: r1(cell.h) } });
      }
    }
  } finally {
    await task.destroy();
  }
  return out;
}

// Lage je Version nur einmal suchen, auch wenn eine ganze Klasse gleichzeitig öffnet
const searching = new Map();
async function headOf(versionId) {
  const v = versionId && db.prepare('SELECT id, pdf_file, meta_json, kopf_json FROM versions WHERE id = ?').get(versionId);
  if (!v || !/\.pdf$/i.test(v.pdf_file || '') || JSON.parse(v.meta_json || '{}').html) return [];
  if (v.kopf_json) return JSON.parse(v.kopf_json);
  if (!searching.has(v.id)) {
    searching.set(v.id, (async () => {
      try {
        const head = await findHead(fs.readFileSync(path.join(cfg.PDF_DIR, v.pdf_file)));
        db.prepare('UPDATE versions SET kopf_json = ? WHERE id = ?').run(JSON.stringify(head), v.id);
        return head;
      } catch (e) {
        // Das Blatt muss sich trotzdem öffnen lassen
        console.warn(`[kopf] Version ${v.id}: ${e.message}`);
        return [];
      } finally {
        searching.delete(v.id);
      }
    })());
  }
  return searching.get(v.id);
}

// ---------- Text in die Kästen setzen ----------
let font = null;
function width(text, size) {
  if (!font) {
    const dir = path.dirname(require.resolve('dejavu-fonts-ttf/package.json'));
    font = require('@pdf-lib/fontkit').create(fs.readFileSync(path.join(dir, 'ttf', 'DejaVuSans.ttf')));
  }
  return (font.layout(text).advanceWidth / font.unitsPerEm) * size;
}

// Zeilen mit Grundlinie: [{ page, k, x, y, s, t }]
function place(head, values) {
  const out = [];
  for (const { page, k, label, cell } of head) {
    const text = String(values[k] || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const right = cell.x + cell.w - 3;
    const below = cell.y + cell.h - label.y; // Platz unter der Beschriftung
    const beside = { x: label.x + label.w + 5, y: label.y };
    const fit = (t, w) => Math.min(SIZE, (SIZE * w) / width(t, SIZE));
    const push = (t, x, y, s) => out.push({ page, k, x, y: Math.round(y * 10) / 10, s: Math.floor(s * 10) / 10, t });
    if (k !== 'name' && below >= SIZE + 3) {
      push(text, label.x, cell.y + cell.h - 5, fit(text, right - label.x));
      continue;
    }
    const w = right - beside.x;
    const one = fit(text, w);
    const words = text.split(' ');
    if (one >= MIN || words.length < 2 || below < 11) {
      push(text, beside.x, beside.y, one);
      continue;
    }
    // Langer Name: zwei Zeilen, möglichst gleich lang
    const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
    const best = cuts.map((c) => ({ c, s: Math.min(10, fit(c[0], w), fit(c[1], w)) })).sort((a, b) => b.s - a.s)[0];
    push(best.c[0], beside.x, beside.y, best.s);
    push(best.c[1], beside.x, beside.y + Math.min(best.s * 1.15, below - 3), best.s);
  }
  return out;
}

const valuesOf = (copy, st) => {
  const name = db.prepare('SELECT display_name FROM users WHERE id = ?').get(copy.student_id)?.display_name;
  const v = { name, datum: german(st.datum), klasse: st.klasse };
  for (const k of st.ohne || []) delete v[k];
  return v;
};

// Hat der Schüler das Kästchen schon selbst beschriftet? Dann bleibt es, wie es ist.
function written(copyId, head) {
  const row = db.prepare("SELECT data FROM layers WHERE copy_id = ? AND kind = 'student'").get(copyId);
  if (!row) return [];
  const pages = JSON.parse(row.data).pages || [];
  const hit = ({ page, cell: c }) => {
    const p = pages[page] || {};
    const inside = (x, y) => x > c.x + 1 && x < c.x + c.w - 1 && y > c.y + 1 && y < c.y + c.h - 1;
    return (p.texts || []).some((t) => String(t.t || '').trim() && inside(t.x + 4, t.y + (t.s || 12) * 0.7))
      || (p.strokes || []).some((s) => (s.pts || []).some((x, i) => i % 2 === 0 && inside(x, s.pts[i + 1])))
      || (p.images || []).some((m) => m.x < c.x + c.w && m.x + m.w > c.x && m.y < c.y + c.h && m.y + m.h > c.y);
  };
  return [...new Set(head.filter(hit).map((f) => f.k))];
}

const open = (copy) => !copy.archived && !db.prepare('SELECT 1 FROM fruehere_klassen WHERE user_id = ? AND class_id = ?').get(copy.student_id, copy.class_id) && ['offen', 'begonnen'].includes(copy.status);

function firstState(copy, head, day) {
  // Schon vor dieser Funktion angefangen: das Datum von damals
  const datum = copy.started_at ? dayOf(copy.started_at) : day;
  return { datum, klasse: db.prepare('SELECT name FROM classes WHERE id = ?').get(copy.class_id)?.name || '', ohne: written(copy.id, head) };
}

// Der Schüler öffnet sein Blatt. day: Tag des Öffnens, wenn das ohne Verbindung war und erst jetzt gemeldet wird
async function opened(copy, day) {
  const head = await headOf(copy.version_id);
  if (!head.length || !open(copy)) return;
  const max = today();
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(day || '') && day <= max && day >= dayOf(copy.created_at);
  // nur einmal, auch wenn zwei Geräte gleichzeitig öffnen
  const state = ok ? { ...firstState(copy, head, day), datum: day } : firstState(copy, head, max);
  db.prepare('UPDATE copies SET kopf_json = ? WHERE id = ? AND kopf_json IS NULL').run(JSON.stringify(state), copy.id);
}

// Einträge für die Anzeige. preview: noch nie geöffnet – so sähe der Kopf heute aus (fürs Öffnen ohne Verbindung)
async function view(copyId, preview = false) {
  const copy = db.prepare('SELECT c.*, s.class_id, cl.archived FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN classes cl ON cl.id = s.class_id WHERE c.id = ?').get(copyId);
  if (!copy || (!copy.kopf_json && !(preview && open(copy)))) return { items: [], neu: false };
  const head = await headOf(copy.version_id);
  if (!head.length) return { items: [], neu: false };
  const state = copy.kopf_json ? JSON.parse(copy.kopf_json) : firstState(copy, head, today());
  return { items: place(head, valuesOf(copy, state)), neu: !copy.kopf_json, fest: !!copy.started_at };
}

module.exports = { opened, view, findHead, place, width };
