// Gruppen-Chat eines Auftrags: Die Mitglieder der Gruppe stimmen sich ab. Lehrkräfte, die den Auftrag sehen, lesen mit
// und können Nachrichten löschen (steht für die Schüler oben im Chat).
// Nachrichten werden nicht gespeichert: Sie stehen nur im Arbeitsspeicher, höchstens STUNDEN lang. Sie sind weg, sobald der
// Auftrag abgeschlossen ist oder der Server neu startet, und kommen in keine Sicherung.
const db = require('./db');

const STUNDEN = 12;
const MAX_ZEICHEN = 500;
const MAX_PRO_MINUTE = 20;
const MAX_ANZEIGE = 300;

// Bis Dezember 2026 standen Nachrichten in der Datenbank: Inhalt überschreiben, Tabelle weg (auch nach dem Einspielen alter Sicherungen)
if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'job_chat'").get()) {
  db.pragma('secure_delete = ON');
  try { db.exec('DROP TABLE job_chat'); } finally { db.pragma('secure_delete = OFF'); }
  db.pragma('wal_checkpoint(TRUNCATE)');
}

const bad = (res, code, msg) => res.status(code).json({ error: msg });
const gruppen = new Map(); // Gruppe → { messages: [{ id, userId, text, deleted, at }], gelesen: Map(Konto → Nummer) }
let nummer = Date.now(); // auch nach einem Neustart steigend

function chatOf(groupId) {
  const c = gruppen.get(groupId) || { messages: [], gelesen: new Map() };
  const ab = Date.now() - STUNDEN * 3600e3;
  c.messages = c.messages.filter((m) => m.at > ab);
  return c;
}
function purge() {
  for (const id of gruppen.keys()) if (!chatOf(id).messages.length) gruppen.delete(id);
}
function removeJob(jobId) {
  for (const id of db.prepare('SELECT id FROM job_groups WHERE job_id = ?').pluck().all(jobId)) gruppen.delete(id);
}
const count = (groupId) => chatOf(groupId).messages.filter((m) => !m.deleted).length;
const unread = (groupId, userId) => {
  const c = chatOf(groupId);
  return c.messages.filter((m) => m.id > (c.gelesen.get(userId) || 0) && m.userId !== userId && !m.deleted).length;
};

// access(req, res): { group, job, member, teacher } oder null (Antwort ist dann schon verschickt)
function register(api, auth, { access, writable, lockReason }) {
  setInterval(purge, 600e3).unref();

  const open = (req, res) => {
    const a = access(req, res);
    if (!a) return null;
    if (!a.member && !a.teacher) { bad(res, 403, 'Kein Zugriff.'); return null; }
    if (a.group.makeup) { bad(res, 404, 'Wer allein arbeitet, hat keinen Gruppen-Chat.'); return null; }
    return a;
  };
  // Nur der Hinweis „es gibt etwas Neues“; den Text holt sich, wer ihn sehen darf
  const tell = (a, by, neu) => {
    const ids = db.prepare('SELECT user_id id FROM job_members WHERE group_id = ?').all(a.group.id).map((r) => r.id);
    require('./classroom').send(a.job.class_id, { type: 'chat', jobId: a.job.id, groupId: a.group.id, by, neu }, ids);
  };
  const name = (id) => db.prepare('SELECT display_name FROM users WHERE id = ?').pluck().get(id) || 'gelöschtes Konto';
  const view = (user, a) => ({
    messages: chatOf(a.group.id).messages.slice(-MAX_ANZEIGE).map((m) => ({ ...m, name: name(m.userId), at: new Date(m.at).toISOString() })),
    unread: a.member ? unread(a.group.id, user.id) : 0,
    canWrite: a.member && writable(a.job, a.group),
    teacher: a.teacher,
    stunden: STUNDEN,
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
    const c = chatOf(a.group.id);
    if (c.messages.filter((m) => m.userId === req.user.id && m.at > Date.now() - 60e3).length >= MAX_PRO_MINUTE) return bad(res, 429, 'Das waren viele Nachrichten. Bitte warte eine Minute.');
    c.messages.push({ id: ++nummer, userId: req.user.id, text, deleted: null, at: Date.now() });
    if (c.messages.length > 1000) c.messages.shift();
    gruppen.set(a.group.id, c);
    tell(a, req.user.id, true);
    res.json(view(req.user, a));
  });
  api.post('/auftrag-gruppen/:id/chat/gelesen', auth.requireUser, (req, res) => {
    const a = open(req, res);
    if (!a) return;
    const c = chatOf(a.group.id);
    const last = Math.min(Math.max(0, Math.floor(Number(req.body?.id)) || 0), c.messages.at(-1)?.id || 0);
    if (a.member) c.gelesen.set(req.user.id, Math.max(c.gelesen.get(req.user.id) || 0, last));
    res.json({ ok: true });
  });
  // Eigene Nachricht zurücknehmen; Lehrkräfte löschen jede
  api.delete('/auftrag-gruppen/:id/chat/:mid', auth.requireUser, (req, res) => {
    const a = open(req, res);
    if (!a) return;
    const m = chatOf(a.group.id).messages.find((x) => x.id === Number(req.params.mid));
    if (!m) return bad(res, 404, 'Nachricht nicht gefunden.');
    if (!a.teacher && m.userId !== req.user.id) return bad(res, 403, 'Du kannst nur eigene Nachrichten löschen.');
    if (!m.deleted) {
      Object.assign(m, { text: '', deleted: a.teacher ? 'lehrkraft' : 'selbst' });
      tell(a, req.user.id, false);
    }
    res.json(view(req.user, a));
  });
}

module.exports = { register, count, unread, removeJob, purge };
