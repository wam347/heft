// Eigene Textbausteine für Kommentare in der Rückmeldung. Jede Lehrkraft hat ihre eigenen, andere sehen sie nicht.
const db = require('./db');
const auth = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS textbausteine (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS textbausteine_user ON textbausteine (user_id);
`);

const MAX = 60;
const bad = (res, code, msg) => res.status(code).json({ error: msg });
const liste = (userId) => db.prepare('SELECT id, text FROM textbausteine WHERE user_id = ? ORDER BY text COLLATE NOCASE, id').all(userId);

function register(api) {
  api.get('/textbausteine', auth.requireTeacher, (req, res) => res.json({ items: liste(req.user.id) }));
  api.post('/textbausteine', auth.requireTeacher, (req, res) => {
    const text = String(req.body?.text ?? '').trim();
    if (!text) return bad(res, 400, 'Bitte zuerst einen Text schreiben.');
    if (text.length > 500) return bad(res, 400, 'Ein Textbaustein hat höchstens 500 Zeichen.');
    const da = liste(req.user.id);
    if (da.some((x) => x.text === text)) return bad(res, 409, 'Diesen Textbaustein gibt es schon.');
    if (da.length >= MAX) return bad(res, 409, `Mehr als ${MAX} Textbausteine gehen nicht. Bitte zuerst einen löschen.`);
    db.prepare('INSERT INTO textbausteine (user_id, text) VALUES (?, ?)').run(req.user.id, text);
    res.json({ items: liste(req.user.id) });
  });
  api.delete('/textbausteine/:id', auth.requireTeacher, (req, res) => {
    if (!db.prepare('DELETE FROM textbausteine WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id).changes) return bad(res, 404, 'Nicht gefunden.');
    res.json({ items: liste(req.user.id) });
  });
}

module.exports = { register };
