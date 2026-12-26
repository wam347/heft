// Suche über Blätter (Titel und Text der PDFs), eigene Eintragungen (Textfelder), Seiten, Notizblock,
// ToDos, Termine, Links und Pinnwand. Jeder findet nur, was er sehen darf.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');
const auth = require('./auth');
const exams = require('./exams');
const boards = require('./boards');

{
  const cols = db.prepare('PRAGMA table_info(versions)').all().map((c) => c.name);
  if (!cols.includes('text_content')) db.exec('ALTER TABLE versions ADD COLUMN text_content TEXT');
  // 2 = Seiten mit \f getrennt (für Treffer mit Seitenzahl); ältere Erfassungen werden neu eingelesen
  if (!cols.includes('text_v')) db.exec('ALTER TABLE versions ADD COLUMN text_v INTEGER NOT NULL DEFAULT 0');
}
const TEXT_V = 2;

// ---------- Text der PDFs (einmal je Version, im Hintergrund) ----------
let indexing = null;
async function extractText(file) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  let out = '';
  try {
    for (let i = 1; i <= Math.min(doc.numPages, 60) && out.length < 200000; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      out += (i > 1 ? '\f' : '') + tc.items.map((it) => it.str).join(' ');
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  // unsichtbare Feldmarken der HTML-Blätter entfernen
  return out.replace(/QQ[\w.-]*?QQ/g, ' ').replace(/[ \t\n\r\u00a0]+/g, ' ').trim().slice(0, 200000);
}

function indexPending(limit = 40) {
  if (indexing) return indexing;
  indexing = (async () => {
    const rows = db
      .prepare("SELECT id, pdf_file FROM versions WHERE (text_content IS NULL OR text_v < ?) AND pdf_file LIKE '%.pdf' ORDER BY id DESC LIMIT ?")
      .all(TEXT_V, limit);
    let n = 0;
    for (const r of rows) {
      const file = path.join(cfg.PDF_DIR, r.pdf_file);
      let text = '';
      try {
        if (fs.existsSync(file)) text = await extractText(file);
      } catch (e) {
        console.warn('[suche]', r.pdf_file, e.message);
      }
      db.prepare('UPDATE versions SET text_content = ?, text_v = ? WHERE id = ?').run(text, TEXT_V, r.id);
      n++;
    }
    return n;
  })().finally(() => {
    indexing = null;
  });
  return indexing;
}

function schedule() {
  const run = () => indexPending().then((n) => n >= 40 && setTimeout(run, 2000)).catch(() => {});
  setTimeout(run, 15e3);
  setInterval(run, 10 * 60e3).unref();
}

// ---------- Suche ----------
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss');

// Normalisierter Text mit Zuordnung jeder Stelle zur Stelle im Original (ß → ss ändert die Länge)
function normMap(raw) {
  let out = '';
  const map = [];
  for (let i = 0; i < raw.length; i++) {
    const n = norm(raw[i]);
    for (let k = 0; k < n.length; k++) {
      out += n[k];
      map.push(i);
    }
  }
  return { out, map };
}

function matcher(q) {
  const words = norm(q).split(/\s+/).filter((w) => w.length >= 2).slice(0, 6);
  return {
    // Alle Fundstellen: Stellen des ersten Worts, an denen alle Wörter in der Nähe stehen (sonst jede Stelle eines Worts)
    hits: (text, max = 25) => {
      const raw = String(text || '');
      if (!raw || !words.length) return [];
      const { out, map } = normMap(raw);
      const positions = (w) => {
        const p = [];
        for (let i = out.indexOf(w); i >= 0 && p.length < 500; i = out.indexOf(w, i + w.length)) p.push(i);
        return p;
      };
      const near = (i) => words.every((w) => out.slice(Math.max(0, i - 160), i + 160 + w.length).includes(w));
      let pos = positions(words[0]).filter(near);
      if (!pos.length) pos = [...new Set(words.flatMap(positions))].sort((a, b) => a - b);
      const res = [];
      let lastEnd = -1;
      for (const np of pos) {
        const at = map[np];
        if (at < lastEnd) continue; // überlappt mit dem vorigen Ausschnitt
        const page = (raw.slice(0, at).match(/\f/g) || []).length;
        const pageStart = raw.lastIndexOf('\f', at) + 1;
        let pageEnd = raw.indexOf('\f', at);
        if (pageEnd < 0) pageEnd = raw.length;
        const start = Math.max(pageStart, at - 60);
        const end = Math.min(pageEnd, at + 110);
        res.push({ page, snippet: (start > pageStart ? '…' : '') + raw.slice(start, end).trim() + (end < pageEnd ? '…' : '') });
        lastEnd = end;
        if (res.length >= max) break;
      }
      return res;
    },
    words,
    test: (text) => {
      const t = norm(text);
      return words.length > 0 && words.every((w) => t.includes(w));
    },
    snippet: (text) => {
      const raw = String(text || '').replace(/\s+/g, ' ');
      if (!raw) return '';
      const t = norm(raw);
      const i = Math.max(0, t.indexOf(words[0]));
      const start = Math.max(0, i - 50);
      return (start > 0 ? '…' : '') + raw.slice(start, start + 140).trim() + (start + 140 < raw.length ? '…' : '');
    },
  };
}

// Textfelder des Schülers, Seiten mit \f getrennt (Seitenzahl der Fundstelle)
const ocrText = (src) => (typeof src === 'string' && /^[a-f0-9]{32}\.(jpg|png)$/.test(src) ? require('./ocr').textOf(src) : '');
const pagesOfLayer = (data) =>
  (data?.pages || [])
    .map((p) => [...(p?.texts || []).map((t) => t?.t || ''), ...(p?.images || []).map((im) => ocrText(im?.src))].filter(Boolean).join(' · '))
    .join('\f');
const answersOfLayer = (data) => Object.values(data?.answers || {}).filter((v) => typeof v === 'string' && v.trim()).join(' · ');

function search(user, q) {
  const m = matcher(q);
  if (!m.words.length) return { q, results: [] };
  const results = [];
  const push = (r) => results.length < 80 && results.push(r);
  const isStudent = user.role === 'student';
  const classes =
    user.role === 'admin'
      ? db.prepare("SELECT id, name, 'teacher' role FROM classes").all()
      : db.prepare('SELECT c.id, c.name, m.role FROM classes c JOIN memberships m ON m.class_id = c.id WHERE m.user_id = ?').all(user.id);
  const teachIds = classes.filter((c) => auth.teachesClass(user, c.id)).map((c) => c.id);
  const className = new Map(classes.map((c) => [c.id, c.name]));

  // Blätter
  if (teachIds.length) {
    const rows = db
      .prepare(
        `SELECT s.id, s.title, s.class_id classId, s.kind, sec.title secTitle, v.text_content text FROM sheets s
         JOIN sections sec ON sec.id = s.section_id LEFT JOIN versions v ON v.id = s.current_version_id
         WHERE s.removed = 0 AND s.kind != 'blank' AND s.class_id IN (${teachIds.map(() => '?').join(',')})`
      )
      .all(...teachIds);
    for (const r of rows) {
      const inTitle = m.test(`${r.title} ${r.secTitle}`);
      if (inTitle || m.test(r.text)) {
        const pdf = r.kind === 'file' ? null : `/api/sheets/${r.id}/file.pdf`;
        push({
          type: 'blatt',
          title: r.title,
          sub: `${className.get(r.classId)} · ${r.secTitle}`,
          url: r.kind === 'file' ? `#/klasse/${r.classId}` : `#/vorschau/${r.id}`,
          // Lehrkräfte: Fundstelle im Original-PDF (springt zur Seite)
          hits: m.hits(r.text).map((x) => ({ ...x, href: pdf ? `${pdf}#page=${x.page + 1}` : null })),
          score: inTitle ? 3 : 1,
        });
      }
    }
  }
  if (isStudent) {
    const rows = db
      .prepare(
        `SELECT c.id copyId, c.status, s.id sheetId, s.title, s.class_id classId, s.kind, sec.title secTitle, sec.area, v.text_content text, l.data layer
         FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id
         LEFT JOIN versions v ON v.id = c.version_id LEFT JOIN layers l ON l.copy_id = c.id AND l.kind = 'student'
         WHERE c.student_id = ? AND sec.area != 'lehrer' AND (s.removed = 0 OR c.status != 'offen')`
      )
      .all(user.id);
    for (const r of rows) {
      if (r.area === 'pruefung' && (exams.isHidden(r.sheetId) || exams.examState(r.sheetId) === 'bereit')) continue;
      const layer = r.layer ? JSON.parse(r.layer) : null;
      const minePages = pagesOfLayer(layer);
      const answers = answersOfLayer(layer);
      const inTitle = m.test(`${r.title} ${r.secTitle}`);
      const inMine = m.test(minePages) || m.test(answers);
      if (inTitle || inMine || m.test(r.text)) {
        const base = r.kind === 'file' ? `#/klasse/${r.classId}` : `#/blatt/${r.copyId}`;
        const hits = [
          ...m.hits(r.text),
          ...m.hits(minePages).map((x) => ({ ...x, mine: true })),
          ...m.hits(answers).map((x) => ({ ...x, page: null, mine: true })),
        ]
          .sort((a, b) => (a.page ?? 1e9) - (b.page ?? 1e9))
          .slice(0, 30)
          .map((x) => ({ ...x, url: r.kind === 'file' ? base : x.page != null ? `${base}/${x.page + 1}` : base }));
        push({
          type: !inTitle && inMine && !m.test(r.text) ? 'eintrag' : 'blatt',
          title: r.title,
          sub: `${className.get(r.classId) || ''} · ${r.secTitle}`,
          url: base,
          hits,
          score: inTitle ? 3 : inMine ? 2 : 1,
        });
      }
    }
  }

  // Seiten (eigene, geteilte, Zusammenarbeit)
  const ids = classes.map((c) => c.id);
  if (ids.length) {
    const cand = db
      .prepare(
        `SELECT b.id, b.title, b.class_id classId FROM boards b WHERE b.class_id IN (${ids.map(() => '?').join(',')})
         ORDER BY b.updated_at DESC LIMIT 400`
      )
      .all(...ids);
    for (const b of cand) {
      if (!boards.access(user, b.id)?.can) continue;
      const byPage = [];
      for (const it of db.prepare("SELECT page, kind, data FROM board_items WHERE board_id = ? AND kind IN ('t', 'i') AND deleted = 0").all(b.id)) {
        let t = '';
        try {
          const d = JSON.parse(it.data);
          // Textfelder; bei Bildern (z. B. gescannte Seiten) der erkannte Text
          t = it.kind === 't' ? d.t || '' : ocrText(d.src);
        } catch {}
        if (t) (byPage[it.page] = byPage[it.page] || []).push(t);
      }
      const texts = Array.from(byPage, (x) => (x || []).join(' · ')).join('\f');
      const inTitle = m.test(b.title);
      if (inTitle || m.test(texts))
        push({
          type: 'seite',
          title: b.title,
          sub: className.get(b.classId),
          url: `#/seite/${b.id}`,
          hits: m.hits(texts).map((x) => ({ ...x, url: `#/seite/${b.id}` })),
          score: inTitle ? 3 : 2,
        });
    }
  }

  // Startseite: Notizblock, ToDos, Termine, Links, Pinnwand
  const np = db.prepare('SELECT text FROM notepads WHERE user_id = ?').get(user.id);
  if (np && m.test(np.text)) push({ type: 'notiz', title: 'Notizblock', url: '#/', hits: m.hits(np.text).map((x) => ({ snippet: x.snippet, page: null, url: '#/' })), score: 2 });
  for (const t of db.prepare('SELECT text, done FROM todos WHERE user_id = ?').all(user.id))
    if (m.test(t.text)) push({ type: 'todo', title: t.text, sub: t.done ? 'erledigt' : 'offen', url: '#/', score: 2 });
  const inIds = ids.length ? ids.map(() => '?').join(',') : 'NULL';
  for (const t of db.prepare(`SELECT title, date, class_id classId FROM termine WHERE user_id = ? OR class_id IN (${inIds})`).all(user.id, ...ids))
    if (m.test(t.title)) push({ type: 'termin', title: t.title, sub: `${t.date.split('-').reverse().join('.')}${t.classId ? ' · ' + className.get(t.classId) : ''}`, url: '#/', score: 2 });
  for (const l of db.prepare(`SELECT title, url, class_id classId FROM links WHERE user_id = ? OR class_id IN (${inIds})`).all(user.id, ...ids))
    if (m.test(`${l.title} ${l.url}`)) push({ type: 'link', title: l.title, sub: l.url, href: l.url, score: 2 });
  for (const p of db.prepare(`SELECT text, class_id classId FROM pins WHERE class_id IN (${inIds})`).all(...ids))
    if (m.test(p.text)) push({ type: 'pinnwand', title: m.snippet(p.text), sub: className.get(p.classId), url: '#/', score: 2 });

  results.sort((a, b) => b.score - a.score);
  return { q, results, indexing: !!db.prepare("SELECT 1 FROM versions WHERE (text_content IS NULL OR text_v < ?) AND pdf_file LIKE '%.pdf' LIMIT 1").get(TEXT_V) };
}

function register(api) {
  api.get('/search', auth.requireUser, (req, res) => res.json(search(req.user, String(req.query.q || '').slice(0, 100))));
}

module.exports = { register, schedule, indexPending, search };
