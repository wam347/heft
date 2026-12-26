// Live-Blick: Lehrkraft sieht alle Schülerblätter eines Arbeitsblatts live (wer ist gerade dran, auf welcher Seite,
// was steht schon da). Frage-Knopf: Schüler meldet sich digital, die Lehrkraft sieht es sofort.
const db = require('./db');
const auth = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  sheet_id INTEGER NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
  page INTEGER,
  text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  resolved_by INTEGER
);
CREATE INDEX IF NOT EXISTS questions_open ON questions (class_id, resolved_at);
`);

const presence = new Map(); // copyId -> { page, at }
const ONLINE_MS = 45000;
const bad = (res, code, msg) => res.status(code).json({ error: msg });
const listeners = new Set();

function openQuestions(classIds) {
  if (!classIds.length) return [];
  return db
    .prepare(
      `SELECT q.id, q.copy_id copyId, q.class_id classId, q.sheet_id sheetId, q.page, q.text, q.created_at at, u.display_name name, s.title sheetTitle, c.name className
       FROM questions q JOIN users u ON u.id = q.user_id JOIN sheets s ON s.id = q.sheet_id JOIN classes c ON c.id = q.class_id
       WHERE q.resolved_at IS NULL AND q.class_id IN (${classIds.map(() => '?').join(',')}) ORDER BY q.id`
    )
    .all(...classIds);
}
const teachClasses = (user) =>
  (user.role === 'admin' ? db.prepare('SELECT id FROM classes').all() : db.prepare("SELECT class_id id FROM memberships WHERE user_id = ? AND role = 'teacher'").all(user.id)).map((r) => r.id);

function notify(classId) {
  for (const l of listeners) {
    if (!l.classes.includes(classId)) continue;
    try {
      l.res.write(`data: ${JSON.stringify({ type: 'questions', items: openQuestions(l.classes) })}\n\n`);
    } catch {}
  }
}

function register(api) {
  // Schüler: wo bin ich gerade (alle ~15 s und beim Seitenwechsel)
  api.post('/copies/:id/presence', auth.requireUser, (req, res) => {
    const { copy, role } = auth.copyAccess(req.user, Number(req.params.id));
    if (!copy || role !== 'student') return res.json({ ok: false });
    if (req.body?.gone) presence.delete(copy.id);
    else presence.set(copy.id, { page: Math.max(0, Math.min(199, Number(req.body?.page) || 0)), at: Date.now() });
    const q = db.prepare('SELECT id, page, text FROM questions WHERE copy_id = ? AND resolved_at IS NULL').get(copy.id);
    res.json({ ok: true, question: q || null });
  });

  // Frage-Knopf
  api.post('/copies/:id/question', auth.requireUser, (req, res) => {
    const { copy, role } = auth.copyAccess(req.user, Number(req.params.id));
    if (!copy || role !== 'student') return bad(res, 403, 'Nur der Schüler.');
    const open = db.prepare('SELECT id FROM questions WHERE copy_id = ? AND resolved_at IS NULL').get(copy.id);
    const page = Number.isInteger(req.body?.page) ? req.body.page : null;
    const text = String(req.body?.text || '').trim().slice(0, 200);
    if (open) db.prepare('UPDATE questions SET page = ?, text = ? WHERE id = ?').run(page, text, open.id);
    else db.prepare('INSERT INTO questions (copy_id, user_id, class_id, sheet_id, page, text) VALUES (?, ?, ?, ?, ?, ?)').run(copy.id, req.user.id, copy.class_id, copy.sheet_id, page, text);
    notify(copy.class_id);
    res.json({ ok: true });
  });
  api.delete('/copies/:id/question', auth.requireUser, (req, res) => {
    const { copy, role } = auth.copyAccess(req.user, Number(req.params.id));
    if (!copy) return bad(res, 404, 'Nicht gefunden.');
    db.prepare("UPDATE questions SET resolved_at = datetime('now'), resolved_by = ? WHERE copy_id = ? AND resolved_at IS NULL").run(req.user.id, copy.id);
    notify(copy.class_id);
    res.json({ ok: true, by: role });
  });
  api.get('/copies/:id/question', auth.requireUser, (req, res) => {
    const { copy } = auth.copyAccess(req.user, Number(req.params.id));
    if (!copy) return bad(res, 404, 'Nicht gefunden.');
    const q = db.prepare('SELECT id, page, text, created_at at FROM questions WHERE copy_id = ? AND resolved_at IS NULL').get(copy.id);
    res.json({ question: q || null });
  });

  // Lehrkraft: alle Blätter eines Arbeitsblatts auf einen Blick
  api.get('/sheets/:id/live', auth.requireTeacher, (req, res) => {
    const sheet = db.prepare('SELECT s.*, v.pages_json FROM sheets s LEFT JOIN versions v ON v.id = s.current_version_id WHERE s.id = ?').get(Number(req.params.id));
    if (!sheet || !auth.teachesClass(req.user, sheet.class_id)) return bad(res, 404, 'Nicht gefunden.');
    const rows = db
      .prepare(
        `SELECT c.id copyId, c.status, c.version_id versionId, c.score, c.max_score maxScore, u.display_name name, l.rev, l.updated_at updatedAt
         FROM copies c JOIN users u ON u.id = c.student_id LEFT JOIN layers l ON l.copy_id = c.id AND l.kind = 'student'
         WHERE c.sheet_id = ? ORDER BY u.display_name COLLATE NOCASE`
      )
      .all(sheet.id);
    const qs = new Map(openQuestions([sheet.class_id]).filter((q) => q.sheetId === sheet.id).map((q) => [q.copyId, q]));
    const now = Date.now();
    const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(sheet.class_id);
    res.json({
      sheet: { id: sheet.id, title: sheet.title, classId: sheet.class_id, className: cls?.name, pages: JSON.parse(sheet.pages_json || '[]').length },
      students: rows.map((r) => {
        const p = presence.get(r.copyId);
        const online = !!p && now - p.at < ONLINE_MS;
        return { ...r, rev: r.rev || 0, online, page: p ? p.page : 0, question: qs.get(r.copyId) || null };
      }),
    });
  });

  api.get('/questions', auth.requireUser, (req, res) => res.json({ items: openQuestions(teachClasses(req.user)) }));
  api.post('/questions/:id/resolve', auth.requireUser, (req, res) => {
    const q = db.prepare('SELECT * FROM questions WHERE id = ?').get(Number(req.params.id));
    if (!q || !auth.teachesClass(req.user, q.class_id)) return bad(res, 404, 'Nicht gefunden.');
    db.prepare("UPDATE questions SET resolved_at = datetime('now'), resolved_by = ? WHERE id = ?").run(req.user.id, q.id);
    notify(q.class_id);
    res.json({ ok: true });
  });

  // Lehrkräfte: Fragen sofort (Server-Sent Events)
  api.get('/questions/events', auth.requireUser, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const l = { res, classes: teachClasses(req.user) };
    listeners.add(l);
    res.write(`data: ${JSON.stringify({ type: 'questions', items: openQuestions(l.classes) })}\n\n`);
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {}
    }, 25000);
    req.on('close', () => {
      clearInterval(ping);
      listeners.delete(l);
    });
  });
}

module.exports = { register, openQuestions, teachClasses };
