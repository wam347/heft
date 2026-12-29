// Gruppen-Chat eines Auftrags: Die Mitglieder der Gruppe stimmen sich ab. Lehrkräfte, die den Auftrag sehen, lesen mit
// und können Nachrichten löschen (steht für die Schüler oben im Chat). Der Chat gehört nicht zur Doku.
// Nachrichten werden nach CHAT_TAGE gelöscht und kommen nicht in die Sicherung.
const db = require('./db');

const CHAT_TAGE = 30;
const MAX_ZEICHEN = 500;
const MAX_PRO_MINUTE = 20;
const MAX_ANZEIGE = 300;

db.exec(`
CREATE TABLE IF NOT EXISTS job_chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- nie wiederverwenden: chat_seen zählt danach
  group_id INTEGER NOT NULL REFERENCES job_groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  deleted TEXT,                         -- 'selbst' | 'lehrkraft' (der Text ist dann leer)
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS job_chat_group ON job_chat (group_id, id);
CREATE INDEX IF NOT EXISTS job_chat_user ON job_chat (user_id, at);
`);
db.addColumn('job_members', 'chat_seen', 'INTEGER NOT NULL DEFAULT 0'); // letzte gelesene Nachricht

const bad = (res, code, msg) => res.status(code).json({ error: msg });

// Gelöschten Text in der Datei überschreiben, nicht nur freigeben
function wipe(fn, d = db) {
  d.pragma('secure_delete = ON');
  try { return fn(); } finally { d.pragma('secure_delete = OFF'); }
}
const purge = () => wipe(() => db.prepare(`DELETE FROM job_chat WHERE at < datetime('now', '-${CHAT_TAGE} days')`).run().changes);
const removeJob = (jobId) => wipe(() => db.prepare('DELETE FROM job_chat WHERE group_id IN (SELECT id FROM job_groups WHERE job_id = ?)').run(jobId));
// Kopie der Datenbank für die Sicherung: ohne Chats und ohne Protokoll, sonst lägen sie dort noch Monate
function stripFile(file) {
  const d = new (require('better-sqlite3'))(file);
  try { wipe(() => { d.prepare('DELETE FROM job_chat').run(); d.prepare('DELETE FROM protokoll').run(); }, d); } finally { d.close(); }
}

const count = (groupId) => db.prepare('SELECT COUNT(*) n FROM job_chat WHERE group_id = ? AND deleted IS NULL').get(groupId).n;
const unread = (groupId, userId) =>
  db.prepare('SELECT COUNT(*) n FROM job_chat c JOIN job_members m ON m.group_id = c.group_id AND m.user_id = ? WHERE c.group_id = ? AND c.id > m.chat_seen AND c.user_id != m.user_id AND c.deleted IS NULL').get(userId, groupId).n;

// access(req, res): { group, job, member, teacher } oder null (Antwort ist dann schon verschickt)
function register(api, auth, { access, writable, lockReason }) {
  purge();
  setInterval(purge, 6 * 3600e3).unref();

  const open = (req, res) => {
    const a = access(req, res);
    if (!a) return null;
    if (a.group.makeup) { bad(res, 404, 'Wer allein arbeitet, hat keinen Gruppen-Chat.'); return null; }
    return a;
  };
  // Nur der Hinweis „es gibt etwas Neues“; den Text holt sich, wer ihn sehen darf
  const tell = (a, by, neu) => {
    const ids = db.prepare('SELECT user_id id FROM job_members WHERE group_id = ?').all(a.group.id).map((r) => r.id);
    require('./classroom').send(a.job.class_id, { type: 'chat', jobId: a.job.id, groupId: a.group.id, by, neu }, ids);
  };
  const view = (user, a) => ({
    messages: db
      .prepare('SELECT * FROM (SELECT c.id, c.user_id AS userId, u.display_name AS name, c.text, c.deleted, c.at FROM job_chat c JOIN users u ON u.id = c.user_id WHERE c.group_id = ? ORDER BY c.id DESC LIMIT ?) ORDER BY id')
      .all(a.group.id, MAX_ANZEIGE)
      .map((m) => ({ ...m, at: `${m.at.replace(' ', 'T')}Z` })),
    unread: a.member ? unread(a.group.id, user.id) : 0,
    canWrite: a.member && writable(a.job, a.group),
    teacher: a.teacher,
    days: CHAT_TAGE,
    max: MAX_ZEICHEN,
  });

  api.get('/auftrag-gruppen/:id/chat', auth.requireUser, (req, res) => {
    const a = open(req, res);
    if (a) res.json(view(req.user, a));
  });
  api.post('/auftrag-gruppen/:id/chat', auth.requireUser, (req, res) => {
    const a = open(req, res);
    if (!a) return;
    if (!a.member) return bad(res, 403, 'Nur die Gruppe schreibt hier.');
    if (!writable(a.job, a.group)) return bad(res, 409, lockReason(a.job.class_id) || 'Der Auftrag ist abgeschlossen.');
    const text = String(req.body?.text ?? '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) return bad(res, 400, 'Bitte zuerst etwas schreiben.');
    if (text.length > MAX_ZEICHEN) return bad(res, 400, `Die Nachricht ist zu lang (höchstens ${MAX_ZEICHEN} Zeichen).`);
    if (db.prepare("SELECT COUNT(*) n FROM job_chat WHERE user_id = ? AND at > datetime('now', '-1 minute')").get(req.user.id).n >= MAX_PRO_MINUTE) return bad(res, 429, 'Das waren viele Nachrichten. Bitte warte eine Minute.');
    db.prepare('INSERT INTO job_chat (group_id, user_id, text) VALUES (?, ?, ?)').run(a.group.id, req.user.id, text);
    tell(a, req.user.id, true);
    res.json(view(req.user, a));
  });
  api.post('/auftrag-gruppen/:id/chat/gelesen', auth.requireUser, (req, res) => {
    const a = open(req, res);
    if (!a) return;
    const last = Math.min(Math.max(0, Math.floor(Number(req.body?.id)) || 0), db.prepare('SELECT COALESCE(MAX(id), 0) n FROM job_chat WHERE group_id = ?').get(a.group.id).n);
    if (a.member) db.prepare('UPDATE job_members SET chat_seen = MAX(chat_seen, ?) WHERE group_id = ? AND user_id = ?').run(last, a.group.id, req.user.id);
    res.json({ ok: true });
  });
  // Eigene Nachricht zurücknehmen; Lehrkräfte löschen jede
  api.delete('/auftrag-gruppen/:id/chat/:mid', auth.requireUser, (req, res) => {
    const a = open(req, res);
    if (!a) return;
    const m = db.prepare('SELECT * FROM job_chat WHERE id = ? AND group_id = ?').get(Number(req.params.mid), a.group.id);
    if (!m) return bad(res, 404, 'Nachricht nicht gefunden.');
    if (!a.teacher && m.user_id !== req.user.id) return bad(res, 403, 'Du kannst nur eigene Nachrichten löschen.');
    if (!m.deleted) {
      wipe(() => db.prepare("UPDATE job_chat SET text = '', deleted = ? WHERE id = ?").run(a.teacher ? 'lehrkraft' : 'selbst', m.id));
      tell(a, req.user.id, false);
    }
    res.json(view(req.user, a));
  });
}

module.exports = { register, count, unread, removeJob, purge, stripFile };
