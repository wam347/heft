// Protokoll: Wer hat Daten gelöscht, eine Sicherung benutzt, Passwörter zurückgesetzt oder Rechte geändert?
// Nur Admins sehen es. Einträge verfallen nach TAGE. Namen stehen nur als Verweis auf das Konto darin: Ist das Konto gelöscht,
// ist auch der Name weg. Das Protokoll kommt nicht in die Sicherung und überlebt das Einspielen einer alten Sicherung.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');

const TAGE = 90;
const UEBERNAHME = path.join(cfg.DATA_DIR, 'heft.sqlite.protokoll'); // Name mit „heft.sqlite“: nie Teil einer Sicherung

db.exec(`
CREATE TABLE IF NOT EXISTS protokoll (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,        -- wer
  betroffen_id INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- um wen es geht (wenn genau eine Person)
  art TEXT NOT NULL,                                              -- loeschen | sicherung | konto | rechte
  text TEXT NOT NULL                                              -- ohne Namen von Personen
);
CREATE INDEX IF NOT EXISTS protokoll_at ON protokoll (at);
`);

const ARTEN = ['loeschen', 'sicherung', 'konto', 'rechte'];

function merken(user, art, text, betroffen = null) {
  if (!ARTEN.includes(art)) throw new Error(`Protokoll: ${art}?`);
  db.prepare('INSERT INTO protokoll (user_id, betroffen_id, art, text) VALUES (?, ?, ?, ?)').run(user?.id ?? null, betroffen, art, String(text).slice(0, 300));
}
const purge = () => db.prepare(`DELETE FROM protokoll WHERE at < datetime('now', '-${TAGE} days')`).run().changes;

// Vor dem Einspielen einer Sicherung: Einträge beiseitelegen. Die Anlagezeit des Kontos gehört dazu, weil Nummern neu vergeben sein können.
function mitnehmen() {
  const rows = db.prepare(
    `SELECT p.at, p.art, p.text, p.user_id, u.created_at AS user_seit, p.betroffen_id, b.created_at AS betroffen_seit
     FROM protokoll p LEFT JOIN users u ON u.id = p.user_id LEFT JOIN users b ON b.id = p.betroffen_id ORDER BY p.id`
  ).all();
  fs.writeFileSync(UEBERNAHME, JSON.stringify(rows), { mode: 0o600 });
}
function uebernehmen() {
  if (!fs.existsSync(UEBERNAHME)) return;
  try {
    const rows = JSON.parse(fs.readFileSync(UEBERNAHME, 'utf8'));
    const da = (id, seit) => (id != null && db.prepare('SELECT 1 FROM users WHERE id = ? AND created_at = ?').get(id, seit) ? id : null);
    db.transaction(() => {
      db.prepare('DELETE FROM protokoll').run();
      const add = db.prepare('INSERT INTO protokoll (at, user_id, betroffen_id, art, text) VALUES (?, ?, ?, ?, ?)');
      for (const r of rows) add.run(r.at, da(r.user_id, r.user_seit), da(r.betroffen_id, r.betroffen_seit), r.art, r.text);
    })();
  } catch (e) {
    console.error('[protokoll] nicht übernommen:', e.message);
  }
  fs.rmSync(UEBERNAHME, { force: true });
}

// Die Kopie für die Sicherung enthält kein Protokoll
function stripFile(file) {
  const d = new (require('better-sqlite3'))(file);
  try {
    d.pragma('secure_delete = ON');
    d.prepare('DELETE FROM protokoll').run();
  } finally { d.close(); }
}

function start() {
  uebernehmen();
  // Downloads standen nur kurz im Protokoll
  db.prepare("DELETE FROM protokoll WHERE art = 'download' OR (art = 'sicherung' AND text LIKE '%heruntergeladen%')").run();
  purge();
  setInterval(purge, 6 * 3600e3).unref();
}

function register(api, auth) {
  api.get('/protokoll', auth.requireAdmin, (req, res) => {
    purge();
    const art = ARTEN.includes(req.query.art) ? req.query.art : null;
    const vor = Number(req.query.vor) || Number.MAX_SAFE_INTEGER;
    const items = db.prepare(
      `SELECT p.id, p.at, p.art, p.text, u.display_name AS wer, b.display_name AS betrifft
       FROM protokoll p LEFT JOIN users u ON u.id = p.user_id LEFT JOIN users b ON b.id = p.betroffen_id
       WHERE p.id < ? ${art ? 'AND p.art = ?' : ''} ORDER BY p.id DESC LIMIT 51`
    ).all(...(art ? [vor, art] : [vor]));
    res.json({ tage: TAGE, items: items.slice(0, 50), mehr: items.length > 50 });
  });
}

module.exports = { TAGE, merken, mitnehmen, stripFile, start, register, purge };
