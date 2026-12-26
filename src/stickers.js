// Eigene Sticker: Auswahl aus dem Heft (Striche, Texte, Bilder) speichern und überall wieder einfügen.
const db = require('./db');
const auth = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS stickers (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS stickers_user ON stickers (user_id);
`);

const bad = (res, code, msg) => res.status(code).json({ error: msg });
const isArr = (a) => Array.isArray(a);

function register(api) {
  api.get('/stickers', auth.requireUser, (req, res) => {
    res.json(
      db
        .prepare('SELECT id, name, data FROM stickers WHERE user_id = ? ORDER BY id DESC')
        .all(req.user.id)
        .map((r) => ({ id: r.id, name: r.name, ...JSON.parse(r.data) }))
    );
  });
  api.post('/stickers', auth.requireUser, (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40) || 'Sticker';
    const d = req.body?.data || {};
    const data = { strokes: isArr(d.strokes) ? d.strokes : [], texts: isArr(d.texts) ? d.texts : [], images: isArr(d.images) ? d.images : [] };
    if (!data.strokes.length && !data.texts.length && !data.images.length) return bad(res, 400, 'Der Sticker ist leer.');
    if (data.images.some((im) => typeof im?.src !== 'string' || im.src.startsWith('data:'))) return bad(res, 400, 'Bilder bitte erst hochladen.');
    const json = JSON.stringify(data);
    if (json.length > 300000) return bad(res, 413, 'Der Sticker ist zu groß.');
    if (db.prepare('SELECT COUNT(*) n FROM stickers WHERE user_id = ?').get(req.user.id).n >= 200) return bad(res, 409, 'Höchstens 200 eigene Sticker.');
    const id = db.prepare('INSERT INTO stickers (user_id, name, data) VALUES (?, ?, ?)').run(req.user.id, name, json).lastInsertRowid;
    res.json({ id });
  });
  api.delete('/stickers/:id', auth.requireUser, (req, res) => {
    const r = db.prepare('DELETE FROM stickers WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
    if (!r.changes) return bad(res, 404, 'Nicht gefunden.');
    res.json({ ok: true });
  });
}

module.exports = { register };
