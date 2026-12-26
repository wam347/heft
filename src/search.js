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
}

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
      out += tc.items.map((it) => it.str).join(' ') + '\n';
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  // unsichtbare Feldmarken der HTML-Blätter entfernen
  return out.replace(/QQ[\w.-]*?QQ/g, ' ').replace(/[ \t\u00a0]+/g, ' ').trim().slice(0, 200000);
}

function indexPending(limit = 40) {
  if (indexing) return indexing;
  indexing = (async () => {
    const rows = db
      .prepare("SELECT id, pdf_file FROM versions WHERE text_content IS NULL AND pdf_file LIKE '%.pdf' ORDER BY id DESC LIMIT ?")
      .all(limit);
    let n = 0;
    for (const r of rows) {
      const file = path.join(cfg.PDF_DIR, r.pdf_file);
      let text = '';
      try {
        if (fs.existsSync(file)) text = await extractText(file);
      } catch (e) {
        console.warn('[suche]', r.pdf_file, e.message);
      }
      db.prepare('UPDATE versions SET text_content = ? WHERE id = ?').run(text, r.id);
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

function matcher(q) {
  const words = norm(q).split(/\s+/).filter((w) => w.length >= 2).slice(0, 6);
  return {
    words,
    test: (text) => {
      const t = norm(text);
      return words.length > 0 && words.every((w) => t.includes(w));
    },
    snippet: (text) => {
      const raw = String(text || '').replace(/\s+/g, ' ');
      const t = norm(raw);
      const i = Math.max(0, t.indexOf(words[0]));
      const start = Math.max(0, i - 50);
      return (start > 0 ? '…' : '') + raw.slice(start, start + 140).trim() + (start + 140 < raw.length ? '…' : '');
    },
  };
}

function textsOfLayer(data) {
  const out = [];
  for (const p of data?.pages || []) for (const t of p?.texts || []) if (t?.t) out.push(t.t);
  for (const v of Object.values(data?.answers || {})) if (typeof v === 'string' && v.trim()) out.push(v);
  return out.join(' \n ');
}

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
        push({
          type: 'blatt',
          title: r.title,
          sub: `${className.get(r.classId)} · ${r.secTitle}`,
          snippet: inTitle ? '' : m.snippet(r.text),
          url: r.kind === 'file' ? `#/klasse/${r.classId}` : `#/vorschau/${r.id}`,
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
      const mine = r.layer ? textsOfLayer(JSON.parse(r.layer)) : '';
      const inTitle = m.test(`${r.title} ${r.secTitle}`);
      const inMine = !inTitle && m.test(mine);
      if (inTitle || inMine || m.test(r.text)) {
        push({
          type: inMine ? 'eintrag' : 'blatt',
          title: r.title,
          sub: `${className.get(r.classId) || ''} · ${r.secTitle}`,
          snippet: inTitle ? '' : m.snippet(inMine ? mine : r.text),
          url: r.kind === 'file' ? `#/klasse/${r.classId}` : `#/blatt/${r.copyId}`,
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
      const texts = db
        .prepare("SELECT data FROM board_items WHERE board_id = ? AND kind = 't' AND deleted = 0")
        .all(b.id)
        .map((r) => {
          try {
            return JSON.parse(r.data).t || '';
          } catch {
            return '';
          }
        })
        .join(' \n ');
      const inTitle = m.test(b.title);
      if (inTitle || m.test(texts)) push({ type: 'seite', title: b.title, sub: className.get(b.classId), snippet: inTitle ? '' : m.snippet(texts), url: `#/seite/${b.id}`, score: inTitle ? 3 : 2 });
    }
  }

  // Startseite: Notizblock, ToDos, Termine, Links, Pinnwand
  const np = db.prepare('SELECT text FROM notepads WHERE user_id = ?').get(user.id);
  if (np && m.test(np.text)) push({ type: 'notiz', title: 'Notizblock', snippet: m.snippet(np.text), url: '#/', score: 2 });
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
  return { q, results, indexing: !!db.prepare("SELECT 1 FROM versions WHERE text_content IS NULL AND pdf_file LIKE '%.pdf' LIMIT 1").get() };
}

function register(api) {
  api.get('/search', auth.requireUser, (req, res) => res.json(search(req.user, String(req.query.q || '').slice(0, 100))));
}

module.exports = { register, schedule, indexPending, search };
