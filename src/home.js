// Startseite: Weiterarbeiten, Termine, ToDos, wichtige Links, Pinnwand, Klassenübersicht und Lehrer-Cockpit.
const db = require('./db');
const auth = require('./auth');
const { doneSql } = require('./selfcheck');
const staff = require('./staff');
const rollen = require('./rollen');

db.exec(`
CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  copy_id INTEGER REFERENCES copies(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Termine einer Klasse (class_id) oder eigene (user_id)
CREATE TABLE IF NOT EXISTS termine (
  id INTEGER PRIMARY KEY,
  class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY,
  class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notepads (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL DEFAULT '',
  strokes TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pins (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
{
  const cols = db.prepare('PRAGMA table_info(sheets)').all().map((c) => c.name);
  if (!cols.includes('due_date')) db.exec('ALTER TABLE sheets ADD COLUMN due_date TEXT');
  const tc = db.prepare('PRAGMA table_info(termine)').all().map((c) => c.name);
  // 1 = Prüfung/Kurzarbeit (Countdown auf der Startseite)
  if (!tc.includes('exam')) db.exec('ALTER TABLE termine ADD COLUMN exam INTEGER NOT NULL DEFAULT 0');
}
const EXAM_WORDS = /pr(ü|ue)fung|kurzarbeit|schulaufgabe|stegreif|klausur|\btest\b|leistungsnachweis|\bex\b|abschlusspr/i;

const bad = (res, code, msg) => res.status(code).json({ error: msg });
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
// Abgabetermine erscheinen bei den Terminen erst 3 Wochen vorher – sonst stünden alle Blätter mit dem
// voreingestellten Schuljahresende das ganze Jahr in der Liste
const TERMIN_TAGE = 21;
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function normUrl(u) {
  let s = String(u || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  try {
    const url = new URL(s);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function classesOf(user) {
  return rollen.classesOf(user).map((c) => ({ id: c.id, name: c.name, archived: c.archived, role: c.my_role, staff: staff.isStaffName(c.name) }));
}

// Termine, Links und Pinnwand einer Klasse pflegen: Lehrkräfte der Klasse; in der Lehrerklasse alle Lehrkräfte
function canManage(user, classId) {
  if (auth.teachesClass(user, classId)) return true;
  if (user.role === 'student') return false;
  const c = db.prepare('SELECT name FROM classes WHERE id = ?').get(classId);
  return !!c && staff.isStaffName(c.name) && !!db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ?').get(user.id, classId);
}

const inList = (ids) => (ids.length ? ids.map(() => '?').join(',') : 'NULL');

function homeData(user) {
  const all = classesOf(user);
  const classes = all.filter((c) => !c.archived);
  const ids = classes.map((c) => c.id);
  const studentIds = classes.filter((c) => c.role === 'student' && user.role === 'student').map((c) => c.id);
  const teachIds = classes.filter((c) => auth.teachesClass(user, c.id) && !c.staff).map((c) => c.id);
  const t = today();
  const out = { today: t, classes: [], termine: [], todos: [], links: [], pins: [], last: null, cockpit: null, exams: [], archived: all.filter((c) => c.archived).map((c) => ({ id: c.id, name: c.name })) };

  // Klassen mit Fortschritt (Schüler) bzw. Zahlen (Lehrkräfte)
  for (const c of classes) {
    const item = { id: c.id, name: c.name, staff: c.staff, canManage: canManage(user, c.id) };
    if (user.role === 'student') {
      const r = db
        .prepare(
          `SELECT COUNT(*) total,
             SUM(${doneSql}) done,
             SUM(NOT ${doneSql}) open,
             SUM(c.status = 'offen' AND NOT EXISTS (SELECT 1 FROM layers l WHERE l.copy_id = c.id)) fresh
           FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id
           WHERE c.student_id = ? AND s.class_id = ? AND s.removed = 0 AND s.kind IN ('pdf','webapp') AND sec.area = 'bibliothek'`
        )
        .get(user.id, c.id);
      item.pizza = require('./pizza').stand(c.id);
      Object.assign(item, { total: r.total || 0, done: r.done || 0, open: r.open || 0, fresh: r.fresh || 0 });
    } else if (teachIds.includes(c.id)) {
      const r = db
        .prepare(
          `SELECT SUM(c.status = 'abgegeben' AND ${rollen.pflichtSql(user)}) toCorrect, COUNT(DISTINCT c.student_id) students
           FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ? AND s.removed != 1`
        )
        .get(c.id);
      Object.assign(item, { toCorrect: r.toCorrect || 0, students: db.prepare("SELECT COUNT(*) n FROM memberships WHERE class_id = ? AND role = 'student'").get(c.id).n });
    }
    const ex = db.prepare('SELECT exam_sheet_id FROM classes WHERE id = ?').get(c.id)?.exam_sheet_id;
    if (ex) {
      const s = db.prepare('SELECT id, title FROM sheets WHERE id = ?').get(ex);
      if (s) out.exams.push({ classId: c.id, className: c.name, sheetId: s.id, title: s.title });
    }
    out.classes.push(item);
  }

  // Zuletzt bearbeitet
  if (user.role === 'student') {
    const l = db
      .prepare(
        `SELECT c.id copyId, s.title, cl.name className, l.updated_at at FROM layers l
         JOIN copies c ON c.id = l.copy_id JOIN sheets s ON s.id = c.sheet_id JOIN classes cl ON cl.id = s.class_id
         WHERE c.student_id = ? AND l.kind = 'student' AND s.removed = 0 ORDER BY l.updated_at DESC LIMIT 1`
      )
      .get(user.id);
    if (l) out.last = l;
  }

  // Termine: Klasse, eigene, Abgabetermine von Blättern
  const termRows = db
    .prepare(
      `SELECT t.id, t.title, t.date, t.time, t.exam, t.class_id classId, cl.name className, t.user_id IS NOT NULL own
       FROM termine t LEFT JOIN classes cl ON cl.id = t.class_id
       WHERE t.date >= ? AND (t.user_id = ? OR t.class_id IN (${inList(ids)}))
       ORDER BY t.date, t.time LIMIT 40`
    )
    .all(daysAgo(0), user.id, ...ids);
  for (const r of termRows)
    out.termine.push({ ...r, own: !!r.own, exam: !!r.exam || EXAM_WORDS.test(r.title), kind: 'termin', canDelete: r.own || (r.classId && canManage(user, r.classId)) });
  if (user.role === 'student' && studentIds.length) {
    const due = db
      .prepare(
        `SELECT s.id sheetId, s.title, s.due_date date, cl.name className, s.class_id classId, c.id copyId, c.status, ${doneSql} finished
         FROM sheets s JOIN copies c ON c.sheet_id = s.id AND c.student_id = ? JOIN classes cl ON cl.id = s.class_id
         WHERE s.due_date IS NOT NULL AND s.removed = 0 AND s.class_id IN (${inList(studentIds)})
           AND (s.due_date >= ? OR NOT ${doneSql}) AND s.due_date <= ?`
      )
      .all(user.id, ...studentIds, daysAgo(14), daysAgo(-TERMIN_TAGE));
    for (const d of due) out.termine.push({ ...d, kind: 'abgabe', done: !!d.finished });
  }
  if (teachIds.length) {
    const due = db
      .prepare(
        `SELECT s.id sheetId, s.title, s.due_date date, cl.name className, s.class_id classId,
           (SELECT COUNT(*) FROM copies c WHERE c.sheet_id = s.id AND ${doneSql}) doneCount,
           (SELECT COUNT(*) FROM copies c WHERE c.sheet_id = s.id) total
         FROM sheets s JOIN classes cl ON cl.id = s.class_id
         WHERE s.due_date IS NOT NULL AND s.removed = 0 AND s.due_date >= ? AND s.due_date <= ? AND s.class_id IN (${inList(teachIds)}) AND ${rollen.sichtSql(user)}`
      )
      .all(daysAgo(7), daysAgo(-TERMIN_TAGE), ...teachIds);
    for (const d of due) out.termine.push({ ...d, kind: 'abgabe' });
  }
  out.termine.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));

  out.todos = db
    .prepare(
      `SELECT t.id, t.text, t.done, t.copy_id copyId, s.title copyTitle FROM todos t
       LEFT JOIN copies c ON c.id = t.copy_id LEFT JOIN sheets s ON s.id = c.sheet_id
       WHERE t.user_id = ? ORDER BY t.done, t.id DESC LIMIT 100`
    )
    .all(user.id)
    .map((r) => ({ ...r, done: !!r.done }));

  out.links = db
    .prepare(
      `SELECT l.id, l.title, l.url, l.class_id classId, cl.name className, l.user_id IS NOT NULL own FROM links l
       LEFT JOIN classes cl ON cl.id = l.class_id WHERE l.user_id = ? OR l.class_id IN (${inList(ids)})
       ORDER BY l.class_id IS NULL, cl.name, l.id`
    )
    .all(user.id, ...ids)
    .map((r) => ({ ...r, own: !!r.own, canDelete: !!r.own || canManage(user, r.classId) }));

  out.pins = db
    .prepare(
      `SELECT p.id, p.text, p.created_at at, p.class_id classId, cl.name className, u.display_name author FROM pins p
       JOIN classes cl ON cl.id = p.class_id LEFT JOIN users u ON u.id = p.created_by
       WHERE p.class_id IN (${inList(ids)}) ORDER BY p.id DESC LIMIT 8`
    )
    .all(...ids)
    .map((r) => ({ ...r, canDelete: canManage(user, r.classId) }));

  // Heute dran: neue Blätter, Abgaben heute/morgen, neue Rückmeldungen, Termine heute
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  out.heute = [];
  for (const tr of out.termine) {
    if (tr.date === t && tr.kind === 'termin') out.heute.push({ kind: 'termin', title: tr.title, time: tr.time, className: tr.className, exam: tr.exam });
    if (tr.kind === 'abgabe' && !tr.done && (tr.date === t || tr.date === tomorrow) && user.role === 'student')
      out.heute.push({ kind: 'abgabe', title: tr.title, when: tr.date === t ? 'heute' : 'morgen', copyId: tr.copyId, className: tr.className });
    if (tr.kind === 'abgabe' && tr.date === t && user.role !== 'student')
      out.heute.push({ kind: 'abgabe-l', title: tr.title, classId: tr.classId, className: tr.className, doneCount: tr.doneCount, total: tr.total });
  }
  if (user.role === 'student' && studentIds.length) {
    const fresh = db
      .prepare(
        `SELECT c.id copyId, s.title, cl.name className FROM copies c JOIN sheets s ON s.id = c.sheet_id
         JOIN sections sec ON sec.id = s.section_id JOIN classes cl ON cl.id = s.class_id
         WHERE c.student_id = ? AND c.status = 'offen' AND s.removed = 0 AND sec.area = 'bibliothek' AND s.kind IN ('pdf','webapp')
           AND c.created_at >= datetime('now','-1 day') AND s.class_id IN (${inList(studentIds)})
         ORDER BY c.id DESC LIMIT 6`
      )
      .all(user.id, ...studentIds);
    const listed = new Set(out.heute.filter((x) => x.copyId).map((x) => x.copyId));
    for (const f of fresh) if (!listed.has(f.copyId)) out.heute.push({ kind: 'neu', ...f });
    const unseen = require('./feedback').unseenFor(user.id);
    for (const [copyId, n] of unseen) {
      const s = db.prepare('SELECT s.title FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE c.id = ?').get(copyId);
      if (s) out.heute.push({ kind: 'rueckmeldung', copyId, title: s.title, n });
    }
  }
  // Lernkarten mit fälligen Karten
  try {
    for (const dk of require('./cards').dueFor(user).slice(0, 4)) out.heute.push({ kind: 'karten', key: dk.key, title: dk.title, due: dk.due, learned: dk.learned, total: dk.total });
  } catch {}
  // Countdown zur nächsten Prüfung / Kurzarbeit
  const next = out.termine.find((x) => x.kind === 'termin' && x.exam && x.date >= t);
  if (next) {
    const days = Math.round((new Date(next.date + 'T12:00:00') - new Date(t + 'T12:00:00')) / 864e5);
    out.countdown = { title: next.title, date: next.date, time: next.time, className: next.className, days };
  }

  const np = db.prepare('SELECT text, strokes, updated_at FROM notepads WHERE user_id = ?').get(user.id);
  out.notepad = np ? { text: np.text, strokes: JSON.parse(np.strokes), updatedAt: np.updated_at } : { text: '', strokes: [] };

  // Lehrer-Cockpit
  if (teachIds.length) {
    const toCorrect = db
      .prepare(
        `SELECT s.id sheetId, s.title, cl.id classId, cl.name className, COUNT(*) n, MAX(c.submitted_at) last FROM copies c
         JOIN sheets s ON s.id = c.sheet_id JOIN classes cl ON cl.id = s.class_id
         WHERE c.status = 'abgegeben' AND s.removed != 1 AND s.class_id IN (${inList(teachIds)}) AND ${rollen.pflichtSql(user)}
         GROUP BY s.id ORDER BY last DESC`
      )
      .all(...teachIds);
    // Abgaben in Fächern, für die niemand eingetragen ist: Hinweis an die Klassenleitung, damit nichts liegen bleibt
    const hint = rollen.hintClasses(user);
    const ohneLehrkraft = db
      .prepare(
        `SELECT cl.id classId, cl.name className, ${rollen.fachSql('s')} fach, COUNT(*) n FROM copies c
         JOIN sheets s ON s.id = c.sheet_id JOIN classes cl ON cl.id = s.class_id
         WHERE c.status = 'abgegeben' AND s.removed != 1 AND s.class_id IN (${inList(hint)}) AND ${rollen.ohneLehrkraftSql('s')}
         GROUP BY cl.id, fach ORDER BY cl.name, fach`
      )
      .all(...hint);
    // Wer hängt hinterher? Offene Blätter, deren Abgabetermin vorbei ist oder die seit über 14 Tagen verteilt sind
    const behind = db
      .prepare(
        `SELECT u.id, u.display_name name, cl.id classId, cl.name className, COUNT(*) n FROM copies c
         JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id
         JOIN users u ON u.id = c.student_id JOIN classes cl ON cl.id = s.class_id
         WHERE NOT ${doneSql} AND s.removed = 0 AND sec.area = 'bibliothek' AND s.kind IN ('pdf','webapp')
           AND s.class_id IN (${inList(teachIds)}) AND ${rollen.sichtSql(user)}
           AND ((s.due_date IS NOT NULL AND s.due_date < ?) OR (s.due_date IS NULL AND c.created_at < datetime('now','-14 days')))
         GROUP BY u.id, cl.id HAVING n >= 2 ORDER BY n DESC LIMIT 6`
      )
      .all(t, ...teachIds);
    out.cockpit = { toCorrect: toCorrect.slice(0, 8), toCorrectTotal: toCorrect.reduce((a, r) => a + r.n, 0), ohneLehrkraft, behind, questions: require('./live').questionsFor(user) };
  }
  return out;
}

function register(api) {
  api.get('/home', auth.requireUser, (req, res) => res.json(homeData(req.user)));

  // ToDos (immer nur die eigenen)
  api.post('/todos', auth.requireUser, (req, res) => {
    const text = clean(req.body?.text, 200);
    if (!text) return bad(res, 400, 'Bitte etwas eintragen.');
    let copyId = req.body?.copyId ? Number(req.body.copyId) : null;
    if (copyId) {
      const c = auth.copyAccess(req.user, copyId).copy;
      if (!c) copyId = null;
    }
    const id = db.prepare('INSERT INTO todos (user_id, text, copy_id, done) VALUES (?, ?, ?, ?)').run(req.user.id, text, copyId, req.body?.done ? 1 : 0).lastInsertRowid;
    res.json({ id });
  });
  api.patch('/todos/:id', auth.requireUser, (req, res) => {
    const t = db.prepare('SELECT * FROM todos WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
    if (!t) return bad(res, 404, 'Nicht gefunden.');
    const text = req.body?.text != null ? clean(req.body.text, 200) || t.text : t.text;
    const done = req.body?.done != null ? (req.body.done ? 1 : 0) : t.done;
    db.prepare('UPDATE todos SET text = ?, done = ? WHERE id = ?').run(text, done, t.id);
    res.json({ ok: true });
  });
  api.delete('/todos/:id', auth.requireUser, (req, res) => {
    db.prepare('DELETE FROM todos WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
    res.json({ ok: true });
  });
  api.post('/todos/clear-done', auth.requireUser, (req, res) => {
    db.prepare('DELETE FROM todos WHERE user_id = ? AND done = 1').run(req.user.id);
    res.json({ ok: true });
  });

  // Termine: eigene oder (Lehrkraft) für eine Klasse
  api.post('/termine', auth.requireUser, (req, res) => {
    const title = clean(req.body?.title, 120);
    const date = String(req.body?.date || '');
    const time = req.body?.time ? String(req.body.time) : null;
    if (!title || !DATE_RE.test(date) || (time && !TIME_RE.test(time))) return bad(res, 400, 'Bitte Titel und Datum angeben.');
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    if (classId && !canManage(req.user, classId)) return bad(res, 403, 'Termine für die Klasse tragen nur Lehrkräfte ein.');
    const id = db
      .prepare('INSERT INTO termine (class_id, user_id, title, date, time, created_by, exam) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(classId, classId ? null : req.user.id, title, date, time, req.user.id, req.body?.exam ? 1 : 0).lastInsertRowid;
    res.json({ id });
  });
  api.delete('/termine/:id', auth.requireUser, (req, res) => {
    const t = db.prepare('SELECT * FROM termine WHERE id = ?').get(Number(req.params.id));
    if (!t || (t.user_id ? t.user_id !== req.user.id : !canManage(req.user, t.class_id))) return bad(res, 404, 'Nicht gefunden.');
    db.prepare('DELETE FROM termine WHERE id = ?').run(t.id);
    res.json({ ok: true });
  });

  // Wichtige Links
  api.post('/links', auth.requireUser, (req, res) => {
    const url = normUrl(req.body?.url);
    if (!url) return bad(res, 400, 'Bitte eine Adresse mit http:// oder https:// angeben.');
    const title = clean(req.body?.title, 60) || new URL(url).hostname;
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    if (classId && !canManage(req.user, classId)) return bad(res, 403, 'Links für die Klasse tragen nur Lehrkräfte ein.');
    const id = db
      .prepare('INSERT INTO links (class_id, user_id, title, url, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(classId, classId ? null : req.user.id, title, url, req.user.id).lastInsertRowid;
    res.json({ id });
  });
  api.delete('/links/:id', auth.requireUser, (req, res) => {
    const l = db.prepare('SELECT * FROM links WHERE id = ?').get(Number(req.params.id));
    if (!l || (l.user_id ? l.user_id !== req.user.id : !canManage(req.user, l.class_id))) return bad(res, 404, 'Nicht gefunden.');
    db.prepare('DELETE FROM links WHERE id = ?').run(l.id);
    res.json({ ok: true });
  });

  // Pinnwand (nur Lehrkräfte schreiben)
  api.post('/pins', auth.requireUser, (req, res) => {
    const text = String(req.body?.text ?? '').trim().slice(0, 500);
    const classId = Number(req.body?.classId);
    if (!text || !classId) return bad(res, 400, 'Bitte Klasse und Text angeben.');
    if (!canManage(req.user, classId)) return bad(res, 403, 'Auf die Pinnwand schreiben nur Lehrkräfte.');
    const id = db.prepare('INSERT INTO pins (class_id, text, created_by) VALUES (?, ?, ?)').run(classId, text, req.user.id).lastInsertRowid;
    require('./push').pin(classId, text, req.user.id);
    res.json({ id });
  });
  api.delete('/pins/:id', auth.requireUser, (req, res) => {
    const p = db.prepare('SELECT * FROM pins WHERE id = ?').get(Number(req.params.id));
    if (!p || !canManage(req.user, p.class_id)) return bad(res, 404, 'Nicht gefunden.');
    db.prepare('DELETE FROM pins WHERE id = ?').run(p.id);
    res.json({ ok: true });
  });

  // Notizblock (persönlich): Text und Stiftstriche
  api.put('/notepad', auth.requireUser, (req, res) => {
    const text = String(req.body?.text ?? '').slice(0, 50000);
    const strokes = req.body?.strokes;
    if (!Array.isArray(strokes) || strokes.length > 5000) return bad(res, 400, 'Ungültige Daten.');
    for (const st of strokes) {
      if (!st || !Array.isArray(st.pts) || st.pts.length > 20000 || st.pts.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return bad(res, 400, 'Ungültige Daten.');
    }
    const json = JSON.stringify(strokes.map((st) => ({ c: String(st.c || '#0B3D91').slice(0, 9), w: Math.max(0.5, Math.min(30, Number(st.w) || 2)), pts: st.pts })));
    if (json.length > 2e6) return bad(res, 413, 'Der Notizblock ist zu voll.');
    db.prepare(
      `INSERT INTO notepads (user_id, text, strokes, updated_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT (user_id) DO UPDATE SET text = excluded.text, strokes = excluded.strokes, updated_at = excluded.updated_at`
    ).run(req.user.id, text, json);
    res.json({ ok: true });
  });

  // Abgabetermin eines Blatts
  api.put('/sheets/:id/due', auth.requireTeacher, (req, res) => {
    const s = db.prepare('SELECT * FROM sheets WHERE id = ?').get(Number(req.params.id));
    if (!s || !auth.teachesSheet(req.user, s.id)) return bad(res, 404, 'Nicht gefunden.');
    const date = req.body?.date ? String(req.body.date) : null;
    if (date && !DATE_RE.test(date)) return bad(res, 400, 'Ungültiges Datum.');
    db.prepare('UPDATE sheets SET due_date = ? WHERE id = ?').run(date, s.id);
    res.json({ ok: true, date });
  });
}

module.exports = { register, homeData, normUrl };
