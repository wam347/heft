// Stimmen der Blitzumfrage, vollständig anonym: Gespeichert wird nur, wie oft eine Antwort gewählt wurde.
// Wer schon abgestimmt hat, steht nur im Arbeitsspeicher und nur, solange die Umfrage läuft (gegen doppelte Stimmen).
// Nach einem Neustart fehlt diese Liste, deshalb werden offene Umfragen beim Start beendet.
const db = require('./db');

// WITHOUT ROWID: nach Antwort sortiert, die Reihenfolge der Stimmen ist nicht zu erkennen
const TABELLE = `CREATE TABLE IF NOT EXISTS poll_counts (
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  answer TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (poll_id, answer)
) WITHOUT ROWID`;

const wort = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 40);

// Frühere Fassung (poll_votes mit Benutzer): in Zählwerte umrechnen, dann die Tabelle löschen und ihren Inhalt überschreiben.
// Läuft bei jedem Start und auch für eine geöffnete Sicherung, denn alte Sicherungen bringen die Tabelle wieder mit.
function umstellen(d = db) {
  const da = (t) => d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  if (!da('polls')) return false;
  d.exec(TABELLE);
  if (!da('poll_votes')) return false;
  d.pragma('secure_delete = ON');
  try {
    d.transaction(() => {
      const add = d.prepare('INSERT INTO poll_counts (poll_id, answer, n) VALUES (?, ?, 1) ON CONFLICT (poll_id, answer) DO UPDATE SET n = n + 1');
      for (const v of d.prepare('SELECT v.poll_id, v.answer, p.kind FROM poll_votes v JOIN polls p ON p.id = v.poll_id').all()) add.run(v.poll_id, v.kind === 'wort' ? wort(v.answer) : v.answer);
      d.exec('DROP TABLE poll_votes');
    })();
  } finally {
    d.pragma('secure_delete = OFF');
  }
  if (d === db) d.pragma('wal_checkpoint(TRUNCATE)');
  return true;
}
umstellen();
db.prepare("UPDATE polls SET open = 0, closed_at = datetime('now') WHERE open = 1").run();

const dabei = new Map(); // Umfrage → Konten, die schon abgestimmt haben
const hat = (pollId, userId) => !!dabei.get(pollId)?.has(userId);
function stimme(poll, userId, answer) {
  db.prepare('INSERT INTO poll_counts (poll_id, answer, n) VALUES (?, ?, 1) ON CONFLICT (poll_id, answer) DO UPDATE SET n = n + 1').run(poll.id, poll.kind === 'wort' ? wort(answer) : answer);
  if (!dabei.has(poll.id)) dabei.set(poll.id, new Set());
  dabei.get(poll.id).add(userId);
}
const vergessen = (pollId) => dabei.delete(pollId);
const zaehlen = (pollId) => db.prepare('SELECT answer, n FROM poll_counts WHERE poll_id = ?').all(pollId);

module.exports = { umstellen, hat, stimme, vergessen, zaehlen };
