// Lernkarten: Stapel der Lehrkraft (Datei mit „Lernkarten“ im Namen im Material-Repo, CSV oder Excel) und eigene
// Stapel (im Heft angelegt, auch aus Markiertem). Lernen nach dem Karteikasten (Leitner): 5 Fächer,
// gewusst → ein Fach weiter, nicht gewusst → zurück ins erste Fach.
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS decks (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  cards TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS card_progress (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  deck TEXT NOT NULL,          -- s<Blatt> oder d<eigener Stapel>
  card TEXT NOT NULL,
  box INTEGER NOT NULL DEFAULT 0,
  due TEXT,
  right_n INTEGER NOT NULL DEFAULT 0,
  wrong_n INTEGER NOT NULL DEFAULT 0,
  last_at TEXT,
  PRIMARY KEY (user_id, deck, card)
);
`);
db.addColumn('decks', 'shared', 'INTEGER NOT NULL DEFAULT 0'); // 1 = mit der Klasse geteilt (nur lesen)
db.addColumn('decks', 'class_deck', 'INTEGER NOT NULL DEFAULT 0'); // 1 = Stapel der Klasse: alle fügen Karten hinzu, je Karte steht, wer sie eingestellt hat

const INTERVAL = [0, 1, 2, 4, 8, 16]; // Tage bis zur nächsten Wiederholung je Fach
const LEARNED = 4; // ab Fach 4 gilt eine Karte als gelernt
const bad = (res, code, msg) => res.status(code).json({ error: msg });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const addDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const cardId = (f, i) => crypto.createHash('sha1').update(String(f || '').trim().toLowerCase() || `#${i}`).digest('hex').slice(0, 12);
const clean = (s, n = 1000) => String(s ?? '').replace(/\r/g, '').trim().slice(0, n);
const IMG = /^[a-f0-9]{32}\.(jpg|png)$/;

// ---------- Einlesen (CSV / Excel) ----------
function parseCsv(text) {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/)[0] || '';
  const delim = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function parseXlsx(buf) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  const rows = [];
  ws.eachRow((r) => rows.push(r.values.slice(1).map((v) => (v && typeof v === 'object' ? v.text ?? v.result ?? (v.richText ? v.richText.map((x) => x.text).join('') : '') : v ?? '')).map(String)));
  return rows;
}

function rowsToCards(rows) {
  let r = rows.filter((x) => x.some((c) => String(c).trim()));
  if (r.length && /^(vorderseite|frage|begriff|vorne|front|deutsch)/i.test(String(r[0][0]).trim())) r = r.slice(1);
  return r
    .filter((x) => String(x[0] || '').trim() && String(x[1] || '').trim())
    .slice(0, 2000)
    .map((x, i) => ({ id: cardId(x[0], i), f: clean(x[0]), b: clean(x[1]), ...(String(x[2] || '').trim() ? { h: clean(x[2], 300) } : {}) }));
}

async function readDeckFile(buf, ext) {
  const rows = ext === '.xlsx' ? await parseXlsx(buf) : parseCsv(buf.toString('utf8'));
  return rowsToCards(rows);
}

const isCardFile = (name) => /lernkarten/i.test(name) && /\.(csv|txt|xlsx)$/i.test(name);

// ---------- Zugriff ----------
// key: s<sheetId> (Stapel der Lehrkraft) oder d<deckId> (eigener Stapel)
function loadDeck(user, key) {
  const m = /^([sd])(\d+)$/.exec(String(key));
  if (!m) return null;
  const id = Number(m[2]);
  if (m[1] === 's') {
    const s = db
      .prepare("SELECT s.id, s.title, s.class_id, v.meta_json FROM sheets s JOIN versions v ON v.id = s.current_version_id WHERE s.id = ? AND s.kind = 'karten'")
      .get(id);
    if (!s) return null;
    const teacher = auth.teachesSheet(user, s.id);
    const copy = db.prepare('SELECT * FROM copies WHERE sheet_id = ? AND student_id = ?').get(id, user.id);
    if (!teacher && !copy) return null;
    return { key, kind: 'sheet', id, title: s.title, classId: s.class_id, cards: JSON.parse(s.meta_json || '{}').cards || [], editable: false, copy, teacher };
  }
  const d = db.prepare('SELECT d.*, u.display_name owner FROM decks d JOIN users u ON u.id = d.user_id WHERE d.id = ?').get(id);
  if (!d) return null;
  if (d.class_deck) {
    if (!inClass(user, d.class_id)) return null;
    const archived = !!db.prepare('SELECT archived FROM classes WHERE id = ?').get(d.class_id)?.archived;
    const manage = d.user_id === user.id || auth.teachesClass(user, d.class_id);
    return { key, kind: 'class', id, title: d.title, classId: d.class_id, cards: withNames(JSON.parse(d.cards)), editable: !archived, manage: manage && !archived, owner: d.owner, ownerId: d.user_id };
  }
  if (d.user_id === user.id)
    return { key, kind: 'own', id, title: d.title, classId: d.class_id, cards: JSON.parse(d.cards), editable: true, shared: !!d.shared, owner: d.owner };
  // geteilter Stapel: alle aus der Klasse dürfen ihn lernen (mit eigenem Lernstand), aber nicht ändern
  if (!d.shared || !inClass(user, d.class_id)) return null;
  return { key, kind: 'shared', id, title: d.title, classId: d.class_id, cards: JSON.parse(d.cards), editable: false, shared: true, owner: d.owner };
}

// Karten eines Klassenstapels: Name dazu, wer die Karte eingestellt hat
function withNames(cards) {
  const ids = [...new Set(cards.map((c) => c.by).filter(Boolean))];
  const names = new Map(ids.length ? db.prepare(`SELECT id, display_name FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((u) => [u.id, u.display_name]) : []);
  return cards.map((c) => (c.by ? { ...c, byName: names.get(c.by) || 'unbekannt' } : c));
}

const inClass = (user, classId) =>
  !!classId && (auth.teachesClass(user, classId) || !!db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ?').get(user.id, classId));

function progressOf(userId, key) {
  const m = {};
  for (const r of db.prepare('SELECT card, box, due, right_n r, wrong_n w FROM card_progress WHERE user_id = ? AND deck = ?').all(userId, key)) m[r.card] = r;
  return m;
}

function stats(userId, deck) {
  const p = progressOf(userId, deck.key);
  const t = today();
  let due = 0, learned = 0, fresh = 0;
  const boxes = [0, 0, 0, 0, 0, 0];
  for (const c of deck.cards) {
    const x = p[c.id];
    if (!x) { fresh++; due++; boxes[0]++; continue; }
    boxes[x.box]++;
    if (x.box >= LEARNED) learned++;
    if (!x.due || x.due <= t) due++;
  }
  return { total: deck.cards.length, due, learned, fresh, boxes };
}

// Fortschritt beim Stapel der Lehrkraft in der Kopie vermerken (Statusmatrix: gelernt / gesamt)
function markCopy(user, deck) {
  if (deck.kind !== 'sheet' || !deck.copy) return;
  const st = stats(user.id, deck);
  if (deck.copy.status === 'offen') {
    db.prepare("UPDATE copies SET status = 'begonnen', started_at = datetime('now') WHERE id = ?").run(deck.copy.id);
    db.prepare("INSERT INTO events (copy_id, from_status, to_status, by_user, at) VALUES (?, 'offen', 'begonnen', ?, datetime('now'))").run(deck.copy.id, user.id);
  }
  db.prepare("UPDATE copies SET score = ?, max_score = ?, result_at = datetime('now') WHERE id = ?").run(st.learned, st.total, deck.copy.id);
}

// alphanumerisch wie im Dateimanager: 2.4.3 vor 2.4.10
const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const natural = (a, b) => collator.compare(String(a ?? ''), String(b ?? ''));

function decksFor(user, classId) {
  const out = [];
  const teacher = auth.teachesClass(user, classId);
  // Stapel aus dem Material: mit Ordner (für den Baum wie im Lernportfolio), sortiert nach Ordner und Dateiname
  const SEL = "SELECT s.id, s.sort, sec.folder, sec.sort AS secSort, sec.title AS section, sec.area FROM sheets s JOIN sections sec ON sec.id = s.section_id";
  const sheets = (teacher
    ? db.prepare(`${SEL} WHERE s.class_id = ? AND s.kind = 'karten' AND s.removed = 0`).all(classId)
    : db.prepare(`${SEL} JOIN copies c ON c.sheet_id = s.id AND c.student_id = ? WHERE s.class_id = ? AND s.kind = 'karten' AND s.removed = 0 AND sec.area <> 'lehrer'`).all(user.id, classId))
    .sort((a, b) => (a.area === 'lehrer') - (b.area === 'lehrer') || natural(a.secSort, b.secSort) || natural(a.sort.replace(/^_+/, ''), b.sort.replace(/^_+/, '')));
  for (const s of sheets) {
    const d = loadDeck(user, `s${s.id}`);
    if (d) out.push({ key: d.key, title: d.title, kind: d.kind, folder: s.folder || '', section: s.section || '', ...stats(user.id, d) });
  }
  const own = [];
  for (const r of db.prepare('SELECT id FROM decks WHERE user_id = ? AND class_id = ? AND class_deck = 0').all(user.id, classId)) {
    const d = loadDeck(user, `d${r.id}`);
    own.push({ key: d.key, title: d.title, kind: d.kind, shared: d.shared, ...stats(user.id, d) });
  }
  out.push(...own.sort((a, b) => natural(a.title, b.title)));
  const others = [];
  for (const r of db.prepare('SELECT id FROM decks WHERE class_id = ? AND (class_deck = 1 OR (shared = 1 AND user_id <> ?))').all(classId, user.id)) {
    const d = loadDeck(user, `d${r.id}`);
    if (!d) continue;
    const people = d.kind === 'class' ? new Set(d.cards.map((c) => c.by).filter(Boolean)).size : 0;
    others.push({ key: d.key, title: d.title, kind: d.kind, owner: d.owner, people, mine: d.ownerId === user.id, ...stats(user.id, d) });
  }
  out.push(...others.sort((a, b) => natural(a.title, b.title) || natural(a.owner, b.owner)));
  return out;
}

// Für die Startseite: Stapel mit fälligen Karten
function dueFor(user) {
  const classes = db.prepare('SELECT class_id FROM memberships WHERE user_id = ?').all(user.id).map((r) => r.class_id);
  const out = [];
  for (const c of classes) for (const d of decksFor(user, c)) if (d.due && (d.kind === 'own' || d.fresh < d.total)) out.push(d); // fremde Stapel erst, wenn man damit angefangen hat
  // Stapel der Lehrkraft, mit denen noch nicht begonnen wurde, zählen als „neu“ (nicht als fällig)
  return out;
}

function cleanCards(list) {
  if (!Array.isArray(list)) return null;
  const seen = new Set();
  const out = [];
  for (const [i, c] of list.slice(0, 2000).entries()) {
    const f = clean(c?.f), b = clean(c?.b);
    const fi = IMG.test(c?.fi || '') ? c.fi : undefined, bi = IMG.test(c?.bi || '') ? c.bi : undefined;
    if (!(f || fi) || !(b || bi)) continue;
    let id = typeof c.id === 'string' && /^[\w-]{4,24}$/.test(c.id) ? c.id : cardId(f || fi, i);
    while (seen.has(id)) id = id + 'x';
    seen.add(id);
    out.push({ id, f, b, ...(fi ? { fi } : {}), ...(bi ? { bi } : {}), ...(clean(c?.h, 300) ? { h: clean(c.h, 300) } : {}), ...(Number.isInteger(c?.by) ? { by: c.by } : {}) });
  }
  return out;
}

// ---------- Druck ----------
async function printDeck(deck, mode) {
  const P = require('./printpdf');
  const { A4, C } = P;
  const ctx = await P.newDoc(`Lernkarten – ${deck.title}`);
  const { doc, fonts } = ctx;
  const cache = new Map();
  const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(deck.classId);
  const sub = [cls?.name, `${deck.cards.length} Karten`, deck.owner && deck.kind === 'shared' ? `von ${deck.owner}` : deck.kind === 'class' ? `Stapel der Klasse, angelegt von ${deck.owner}` : null, `Stand ${P.stamp()}`].filter(Boolean).join(' · ');

  // eine Kartenseite in ein Rechteck setzen: Bild oben, Text so groß wie möglich, mittig
  async function side(page, x, y, w, h, c, which, no) {
    const text = which === 'f' ? c.f : c.b;
    const imgId = which === 'f' ? c.fi : c.bi;
    const pad = 12;
    page.drawText(P.safe(fonts.regular, `${which === 'f' ? 'Vorderseite' : 'Rückseite'} · ${no}`), { x: x + pad, y: y + h - pad - 6, size: 6.5, font: fonts.regular, color: C.quiet });
    let top = y + h - pad - 14, bottom = y + pad;
    if (which === 'f' && c.h) {
      const hl = P.wrap(`Hinweis: ${c.h}`, fonts.regular, 7, w - 2 * pad).slice(0, 2);
      hl.forEach((l, i) => page.drawText(l, { x: x + pad, y: bottom + (hl.length - 1 - i) * 9, size: 7, font: fonts.regular, color: C.quiet }));
      bottom += hl.length * 9 + 4;
    }
    const im = await P.image(doc, cache, imgId);
    if (im) {
      const maxH = text ? (top - bottom) * 0.55 : top - bottom;
      const sc = Math.min((w - 2 * pad) / im.width, maxH / im.height);
      const iw = im.width * sc, ih = im.height * sc;
      page.drawImage(im, { x: x + (w - iw) / 2, y: top - ih, width: iw, height: ih });
      top -= ih + 6;
    }
    if (!text) return;
    const width = w - 2 * pad, height = top - bottom;
    let size = which === 'f' ? 17 : 13, lines;
    for (;;) {
      lines = P.wrap(text, which === 'f' ? fonts.bold : fonts.regular, size, width);
      if (lines.length * size * 1.25 <= height || size <= 6) break;
      size -= 0.5;
    }
    const font = which === 'f' ? fonts.bold : fonts.regular;
    const lh = size * 1.25;
    const maxLines = Math.max(1, Math.floor(height / lh));
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += ' …'; }
    let ty = bottom + height / 2 + (lines.length * lh) / 2 - size;
    for (const l of lines) {
      page.drawText(l, { x: x + (w - font.widthOfTextAtSize(l, size)) / 2, y: ty, size, font, color: C.ink });
      ty -= lh;
    }
  }

  if (mode === 'liste') {
    const colW = [28, 215, 280];
    const x0 = 36;
    let page, y;
    const newPage = () => {
      page = doc.addPage([A4.w, A4.h]);
      y = P.header(page, ctx, `Lernkarten: ${deck.title}`, sub);
      page.drawRectangle({ x: x0, y: y - 16, width: A4.w - 72, height: 18, color: C.light });
      ['Nr.', 'Vorderseite', 'Rückseite'].forEach((t, i) =>
        page.drawText(t, { x: x0 + 4 + colW.slice(0, i).reduce((a, b) => a + b, 0), y: y - 11, size: 9, font: fonts.bold, color: C.blue }));
      y -= 22;
    };
    newPage();
    for (const [i, c] of deck.cards.entries()) {
      const f = P.wrap(c.f || (c.fi ? '[Bild]' : ''), fonts.bold, 9.5, colW[1] - 10);
      const b = P.wrap((c.b || (c.bi ? '[Bild]' : '')) + (c.h ? `\nHinweis: ${c.h}` : ''), fonts.regular, 9.5, colW[2] - 10);
      const rows = Math.max(f.length, b.length);
      const rh = rows * 12 + 8;
      if (y - rh < 40) newPage();
      page.drawText(String(i + 1), { x: x0 + 4, y: y - 12, size: 9, font: fonts.regular, color: C.quiet });
      f.forEach((l, k) => page.drawText(l, { x: x0 + colW[0] + 4, y: y - 12 - k * 12, size: 9.5, font: fonts.bold, color: C.ink }));
      b.forEach((l, k) => page.drawText(l, { x: x0 + colW[0] + colW[1] + 4, y: y - 12 - k * 12, size: 9.5, font: fonts.regular, color: C.ink }));
      y -= rh;
      page.drawLine({ start: { x: x0, y: y + 2 }, end: { x: A4.w - 36, y: y + 2 }, thickness: 0.4, color: C.line });
    }
  } else if (mode === 'falten') {
    // einseitig: links Vorderseite, rechts Rückseite – in der Mitte falten, außen ausschneiden
    const rows = 5, mx = 28, top = A4.h - 56, bottom = 40;
    const ch = (top - bottom) / rows, cw = (A4.w - 2 * mx) / 2;
    for (let i = 0; i < deck.cards.length; i += rows) {
      const page = doc.addPage([A4.w, A4.h]);
      page.drawText(P.safe(fonts.bold, `${deck.title}`), { x: mx, y: A4.h - 34, size: 11, font: fonts.bold, color: C.blue });
      page.drawText('✂ außen ausschneiden · in der Mitte falten', { x: A4.w - mx - fonts.regular.widthOfTextAtSize('✂ außen ausschneiden · in der Mitte falten', 8), y: A4.h - 34, size: 8, font: fonts.regular, color: C.quiet });
      const n = Math.min(rows, deck.cards.length - i);
      for (let r = 0; r < n; r++) {
        const y = top - (r + 1) * ch;
        const c = deck.cards[i + r];
        await side(page, mx, y, cw, ch, c, 'f', i + r + 1);
        await side(page, mx + cw, y, cw, ch, c, 'b', i + r + 1);
      }
      for (let r = 0; r <= n; r++) P.dashed(page, mx, top - r * ch, A4.w - mx, top - r * ch);
      P.dashed(page, mx, top, mx, top - n * ch);
      P.dashed(page, A4.w - mx, top, A4.w - mx, top - n * ch);
      page.drawLine({ start: { x: mx + cw, y: top }, end: { x: mx + cw, y: top - n * ch }, thickness: 0.8, color: C.blue, dashArray: [1, 3] });
    }
  } else {
    // beidseitig (lange Kante wenden): Vorderseiten, dann Rückseiten gespiegelt auf der nächsten Seite
    const cols = 2, rows = 4, mx = 28, top = A4.h - 40, bottom = 40;
    const cw = (A4.w - 2 * mx) / cols, ch = (top - bottom) / rows;
    const per = cols * rows;
    for (let i = 0; i < deck.cards.length; i += per) {
      const chunk = deck.cards.slice(i, i + per);
      for (const which of ['f', 'b']) {
        const page = doc.addPage([A4.w, A4.h]);
        const note = which === 'f' ? `${deck.title} – Vorderseiten (beidseitig drucken, an der langen Kante wenden)` : `${deck.title} – Rückseiten`;
        page.drawText(P.safe(fonts.regular, note), { x: mx, y: A4.h - 26, size: 8, font: fonts.regular, color: C.quiet });
        for (const [k, c] of chunk.entries()) {
          const r = Math.floor(k / cols);
          const col = which === 'f' ? k % cols : cols - 1 - (k % cols);
          await side(page, mx + col * cw, top - (r + 1) * ch, cw, ch, c, which, i + k + 1);
        }
        for (let r = 0; r <= rows; r++) P.dashed(page, mx, top - r * ch, A4.w - mx, top - r * ch);
        for (let c = 0; c <= cols; c++) P.dashed(page, mx + c * cw, top, mx + c * cw, bottom);
      }
    }
  }
  if (!deck.cards.length) {
    const page = doc.addPage([A4.w, A4.h]);
    P.header(page, ctx, `Lernkarten: ${deck.title}`, sub);
    page.drawText('Dieser Stapel hat noch keine Karten.', { x: 36, y: A4.h - 120, size: 11, font: fonts.regular, color: C.quiet });
  }
  P.footer(doc, fonts, `JBS Memmingen · Lernkarten „${deck.title}“`);
  return doc.save();
}

function register(api) {
  api.get('/karten', auth.requireUser, (req, res) => {
    const classId = Number(req.query.classId);
    if (!classId) return res.json({ decks: [], due: dueFor(req.user) });
    if (!auth.teachesClass(req.user, classId) && !db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ?').get(req.user.id, classId))
      return bad(res, 403, 'Kein Zugriff.');
    res.json({ decks: decksFor(req.user, classId) });
  });

  api.get('/karten/:key', auth.requireUser, (req, res) => {
    const d = loadDeck(req.user, req.params.key);
    if (!d) return bad(res, 404, 'Stapel nicht gefunden.');
    const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(d.classId);
    res.json({ key: d.key, title: d.title, classId: d.classId, className: cls?.name, editable: d.editable, manage: !!d.manage, me: req.user.id, teacher: auth.teachesClass(req.user, d.classId), kind: d.kind, shared: !!d.shared, owner: d.owner, cards: d.cards, progress: progressOf(req.user.id, d.key), stats: stats(req.user.id, d), today: today() });
  });

  api.post('/karten/:key/antwort', auth.requireUser, (req, res) => {
    const d = loadDeck(req.user, req.params.key);
    if (!d) return bad(res, 404, 'Stapel nicht gefunden.');
    const card = String(req.body?.card || '');
    if (!d.cards.some((c) => c.id === card)) return bad(res, 404, 'Karte nicht gefunden.');
    const ok = !!req.body?.ok;
    const cur = db.prepare('SELECT * FROM card_progress WHERE user_id = ? AND deck = ? AND card = ?').get(req.user.id, d.key, card);
    const box = ok ? Math.min(5, (cur?.box || 0) + 1) : 1;
    const due = ok ? addDays(INTERVAL[box]) : today();
    db.prepare(
      `INSERT INTO card_progress (user_id, deck, card, box, due, right_n, wrong_n, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT (user_id, deck, card) DO UPDATE SET box = excluded.box, due = excluded.due,
         right_n = card_progress.right_n + excluded.right_n, wrong_n = card_progress.wrong_n + excluded.wrong_n, last_at = excluded.last_at`
    ).run(req.user.id, d.key, card, box, due, ok ? 1 : 0, ok ? 0 : 1);
    markCopy(req.user, d);
    res.json({ box, due, stats: stats(req.user.id, d) });
  });

  api.post('/karten/:key/zuruecksetzen', auth.requireUser, (req, res) => {
    const d = loadDeck(req.user, req.params.key);
    if (!d) return bad(res, 404, 'Stapel nicht gefunden.');
    db.prepare('DELETE FROM card_progress WHERE user_id = ? AND deck = ?').run(req.user.id, d.key);
    markCopy(req.user, d);
    res.json({ ok: true });
  });

  // Stapel kopieren: in die eigenen Stapel (auch in eine andere eigene Klasse, z. B. Lehrkraft → Parallelklasse)
  api.post('/karten/:key/kopie', auth.requireUser, (req, res) => {
    const d = loadDeck(req.user, req.params.key);
    if (!d) return bad(res, 404, 'Stapel nicht gefunden.');
    const classId = Number(req.body?.classId) || d.classId;
    if (!inClass(req.user, classId)) return bad(res, 403, 'Kein Zugriff auf die Klasse.');
    const title = clean(req.body?.title, 80) || (d.kind === 'own' && classId === d.classId ? `${d.title} (Kopie)` : d.title);
    const share = req.body?.share && auth.teachesClass(req.user, classId) ? 1 : 0;
    const id = db.prepare('INSERT INTO decks (user_id, class_id, title, cards, shared) VALUES (?, ?, ?, ?, ?)').run(req.user.id, classId, title, JSON.stringify(d.cards), share).lastInsertRowid;
    res.json({ id, key: `d${id}` });
  });

  // Drucken: Karten zum Ausschneiden (beidseitig), zum Falten (einseitig) oder als Liste
  api.get('/karten/:key/druck.pdf', auth.requireUser, async (req, res, next) => {
    try {
      const d = loadDeck(req.user, req.params.key);
      if (!d) return bad(res, 404, 'Stapel nicht gefunden.');
      const mode = ['karten', 'falten', 'liste'].includes(req.query.art) ? req.query.art : 'karten';
      const buf = await printDeck(d, mode);
      const name = `${d.title.replace(/[^\wäöüÄÖÜß -]+/g, '').trim() || 'Lernkarten'} - ${mode}.pdf`;
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
      res.send(Buffer.from(buf));
    } catch (e) { next(e); }
  });

  // Eigene Stapel
  api.post('/decks', auth.requireUser, (req, res) => {
    const classId = Number(req.body?.classId);
    if (!classId || !db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ?').get(req.user.id, classId) && !auth.teachesClass(req.user, classId))
      return bad(res, 403, 'Kein Zugriff auf die Klasse.');
    const title = clean(req.body?.title, 80) || 'Lernkarten';
    const classDeck = req.body?.classDeck ? 1 : 0;
    if (classDeck && db.prepare('SELECT archived FROM classes WHERE id = ?').get(classId)?.archived) return bad(res, 403, 'Archivierte Klasse – nur lesen.');
    const cards = (cleanCards(req.body?.cards || []) || []).map((c) => (classDeck ? { ...c, by: req.user.id } : c));
    const id = db.prepare('INSERT INTO decks (user_id, class_id, title, cards, class_deck) VALUES (?, ?, ?, ?, ?)').run(req.user.id, classId, title, JSON.stringify(cards), classDeck).lastInsertRowid;
    res.json({ id, key: `d${id}` });
  });
  api.put('/decks/:id', auth.requireUser, (req, res) => {
    const cd = loadDeck(req.user, `d${Number(req.params.id)}`);
    if (cd?.kind === 'class') {
      if (!cd.editable) return bad(res, 403, 'Archivierte Klasse – nur lesen.');
      const teacher = auth.teachesClass(req.user, cd.classId);
      const mayEdit = (c) => c.by === req.user.id || teacher || (!c.by && cd.ownerId === req.user.id);
      const row = db.prepare('SELECT cards, title FROM decks WHERE id = ?').get(cd.id);
      const current = JSON.parse(row.cards);
      let cards = current;
      if (req.body?.cards !== undefined) {
        const sent = cleanCards(req.body.cards);
        if (!sent) return bad(res, 400, 'Ungültige Karten.');
        // zusammenführen: eigene Karten (bzw. als Lehrkraft alle) ändern oder löschen, neue anhängen, fremde bleiben stehen
        const byId = new Map(sent.map((c) => [c.id, c]));
        const known = new Set(current.map((c) => c.id));
        cards = [];
        for (const c of current) {
          if (!mayEdit(c)) { cards.push(c); continue; }
          const n = byId.get(c.id);
          if (n) cards.push({ ...n, ...(c.by ? { by: c.by } : {}) });
        }
        for (const c of sent) if (!known.has(c.id)) cards.push({ ...c, by: req.user.id });
      }
      const title = req.body?.title !== undefined && cd.manage ? clean(req.body.title, 80) || row.title : row.title;
      db.prepare("UPDATE decks SET title = ?, cards = ?, updated_at = datetime('now') WHERE id = ?").run(title, JSON.stringify(cards), cd.id);
      return res.json({ ok: true, cards: withNames(cards) });
    }
    const d = db.prepare('SELECT * FROM decks WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
    if (!d) return bad(res, 404, 'Stapel nicht gefunden.');
    const cards = req.body?.cards !== undefined ? cleanCards(req.body.cards) : JSON.parse(d.cards);
    if (!cards) return bad(res, 400, 'Ungültige Karten.');
    const title = req.body?.title !== undefined ? clean(req.body.title, 80) || d.title : d.title;
    const shared = req.body?.shared !== undefined ? (req.body.shared ? 1 : 0) : d.shared;
    db.prepare("UPDATE decks SET title = ?, cards = ?, shared = ?, updated_at = datetime('now') WHERE id = ?").run(title, JSON.stringify(cards), shared, d.id);
    res.json({ ok: true, cards, shared: !!shared });
  });
  api.post('/decks/:id/karte', auth.requireUser, (req, res) => {
    const cd = loadDeck(req.user, `d${Number(req.params.id)}`);
    const d = cd?.kind === 'class' && cd.editable ? db.prepare('SELECT * FROM decks WHERE id = ?').get(cd.id) : db.prepare('SELECT * FROM decks WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
    if (!d) return bad(res, 404, 'Stapel nicht gefunden.');
    const list = JSON.parse(d.cards);
    const add = cleanCards([{ ...req.body, id: crypto.randomBytes(5).toString('hex'), ...(d.class_deck ? { by: req.user.id } : {}) }]);
    if (!add?.length) return bad(res, 400, 'Vorder- und Rückseite ausfüllen.');
    list.push(add[0]);
    db.prepare("UPDATE decks SET cards = ?, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(list), d.id);
    res.json({ ok: true, count: list.length });
  });
  api.delete('/decks/:id', auth.requireUser, (req, res) => {
    const cd = loadDeck(req.user, `d${Number(req.params.id)}`);
    if (cd?.kind === 'class') {
      if (!cd.manage) return bad(res, 403, 'Löschen kann nur, wer den Stapel angelegt hat, oder die Lehrkraft.');
      db.prepare('DELETE FROM decks WHERE id = ?').run(cd.id);
      db.prepare('DELETE FROM card_progress WHERE deck = ?').run(`d${cd.id}`);
      return res.json({ ok: true });
    }
    const r = db.prepare('DELETE FROM decks WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
    if (!r.changes) return bad(res, 404, 'Stapel nicht gefunden.');
    db.prepare('DELETE FROM card_progress WHERE user_id = ? AND deck = ?').run(req.user.id, `d${req.params.id}`);
    res.json({ ok: true });
  });
}

function createDeck(userId, classId, title, cards) {
  return db.prepare('INSERT INTO decks (user_id, class_id, title, cards) VALUES (?, ?, ?, ?)').run(userId, classId, title, JSON.stringify(cleanCards(cards) || [])).lastInsertRowid;
}

module.exports = { register, readDeckFile, isCardFile, decksFor, loadDeck, dueFor, createDeck, printDeck, parseCsv, parseXlsx };
