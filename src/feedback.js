// Rückmeldung am Blatt: Kommentar, Stempel und Sprachnachricht der Lehrkraft. Schüler sehen sie im Blatt
// (bei Prüfungen erst nach der Freigabe).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cfg = require('./config');
const db = require('./db');
const auth = require('./auth');
const exams = require('./exams');
const push = require('./push');

db.exec(`
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY,
  copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text','stamp','audio')),
  text TEXT NOT NULL DEFAULT '',
  audio_file TEXT,
  audio_type TEXT,
  seconds REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  seen_at TEXT
);
CREATE INDEX IF NOT EXISTS feedback_copy ON feedback (copy_id);
`);

const STAMPS = ['Super!', 'Sehr gut', 'Gut gemacht', 'Sauber gearbeitet', 'Bitte verbessern', 'Bitte vervollständigen', 'Rücksprache', 'Gesehen'];
const AUDIO = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-m4a': 'm4a' };
const bad = (res, code, msg) => res.status(code).json({ error: msg });

function access(req, res) {
  const { copy, role, blocked } = auth.copyAccess(req.user, Number(req.params.id));
  if (!copy) {
    bad(res, blocked ? 403 : 404, blocked || 'Blatt nicht gefunden.');
    return {};
  }
  return { copy, role };
}
const visibleToStudent = (copy) => !exams.hideResults(copy);

function list(copyId) {
  return db
    .prepare(
      `SELECT f.id, f.kind, f.text, f.seconds, f.created_at at, f.seen_at seenAt, f.audio_file IS NOT NULL hasAudio, u.display_name author
       FROM feedback f LEFT JOIN users u ON u.id = f.author_id WHERE f.copy_id = ? ORDER BY f.id`
    )
    .all(copyId)
    .map((r) => ({ ...r, hasAudio: !!r.hasAudio, audioUrl: r.hasAudio ? `/api/feedback/${r.id}/audio` : null }));
}

// Anzahl ungelesener Rückmeldungen je Kopie eines Schülers
function unseenFor(studentId) {
  const rows = db
    .prepare(
      `SELECT f.copy_id, COUNT(*) n FROM feedback f JOIN copies c ON c.id = f.copy_id
       WHERE c.student_id = ? AND f.seen_at IS NULL GROUP BY f.copy_id`
    )
    .all(studentId);
  const m = new Map();
  for (const r of rows) {
    const copy = db.prepare('SELECT * FROM copies WHERE id = ?').get(r.copy_id);
    if (copy && visibleToStudent(copy)) m.set(r.copy_id, r.n);
  }
  return m;
}

function notify(copy) {
  if (visibleToStudent(copy)) push.corrected(copy, 'Rückmeldung');
}

// Audio kommt roh (vor express.json)
function registerRaw(app) {
  app.post('/api/copies/:id/feedback/audio', express.raw({ type: 'audio/*', limit: '10mb' }), (req, res) => {
    if (!req.user) return bad(res, 401, 'Bitte anmelden.');
    const { copy, role } = access(req, res);
    if (!copy) return;
    if (role !== 'teacher') return bad(res, 403, 'Nur Lehrkräfte.');
    const type = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = AUDIO[type];
    const buf = req.body;
    if (!ext || !Buffer.isBuffer(buf) || buf.length < 100) return bad(res, 400, 'Keine Sprachnachricht.');
    const file = `${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32)}.${ext}`;
    const p = path.join(cfg.AUDIO_DIR, file);
    if (!fs.existsSync(p)) fs.writeFileSync(p, buf);
    const seconds = Math.min(600, Math.max(0, Number(req.query.s) || 0)) || null;
    const id = db
      .prepare("INSERT INTO feedback (copy_id, author_id, kind, audio_file, audio_type, seconds) VALUES (?, ?, 'audio', ?, ?, ?)")
      .run(copy.id, req.user.id, file, type, seconds).lastInsertRowid;
    notify(copy);
    res.json({ ok: true, id, items: list(copy.id) });
  });
}

function register(api) {
  api.get('/feedback/stamps', auth.requireUser, (req, res) => res.json(STAMPS));

  api.get('/copies/:id/feedback', auth.requireUser, (req, res) => {
    const { copy, role } = access(req, res);
    if (!copy) return;
    if (role === 'student') {
      if (!visibleToStudent(copy)) return res.json({ items: [], hidden: true });
      if (req.query.seen !== '0') db.prepare("UPDATE feedback SET seen_at = datetime('now') WHERE copy_id = ? AND seen_at IS NULL").run(copy.id);
    }
    res.json({ items: list(copy.id), stamps: role === 'teacher' ? STAMPS : undefined });
  });

  api.post('/copies/:id/feedback', auth.requireUser, (req, res) => {
    const { copy, role } = access(req, res);
    if (!copy) return;
    if (role !== 'teacher') return bad(res, 403, 'Nur Lehrkräfte.');
    const kind = req.body?.kind === 'stamp' ? 'stamp' : 'text';
    const text = String(req.body?.text ?? '').trim().slice(0, kind === 'stamp' ? 40 : 2000);
    if (!text) return bad(res, 400, 'Kein Text.');
    db.prepare('INSERT INTO feedback (copy_id, author_id, kind, text) VALUES (?, ?, ?, ?)').run(copy.id, req.user.id, kind, text);
    notify(copy);
    res.json({ ok: true, items: list(copy.id) });
  });

  api.delete('/feedback/:fid', auth.requireUser, (req, res) => {
    const f = db.prepare('SELECT * FROM feedback WHERE id = ?').get(Number(req.params.fid));
    if (!f) return bad(res, 404, 'Nicht gefunden.');
    const { copy, role } = auth.copyAccess(req.user, f.copy_id);
    if (!copy || role !== 'teacher') return bad(res, 403, 'Nur Lehrkräfte.');
    db.prepare('DELETE FROM feedback WHERE id = ?').run(f.id);
    res.json({ ok: true, items: list(copy.id) });
  });

  api.get('/feedback/:fid/audio', auth.requireUser, (req, res) => {
    const f = db.prepare('SELECT * FROM feedback WHERE id = ?').get(Number(req.params.fid));
    if (!f || !f.audio_file) return bad(res, 404, 'Nicht gefunden.');
    const { copy, role } = auth.copyAccess(req.user, f.copy_id);
    if (!copy || (role === 'student' && !visibleToStudent(copy))) return bad(res, 404, 'Nicht gefunden.');
    const p = path.join(cfg.AUDIO_DIR, f.audio_file);
    if (!fs.existsSync(p)) return bad(res, 404, 'Datei fehlt.');
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.type(f.audio_type || 'application/octet-stream');
    res.sendFile(p);
  });
}

module.exports = { register, registerRaw, unseenFor, list, STAMPS };
