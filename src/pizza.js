// Klassen-Pizza: Die Klasse belegt gemeinsam eine Pizza. Es zählt nur die Summe der Klasse, nie der Einzelne.
// Gezählt wird jedes erledigte Blatt aus der Bibliothek (abgegeben oder selbst kontrolliert) einmal, Prüfungen nicht.
// Einmal gezählt bleibt gezählt: Gibt die Lehrkraft ein Blatt zurück oder verlässt jemand die Klasse, verliert die
// Pizza keinen Belag. Nach dem Löschen bleibt nur eine Zeile ohne Bezug zum Blatt und zur Person.
const db = require('./db');
const auth = require('./auth');
const staff = require('./staff');
const { doneSql } = require('./selfcheck');

const JE_BELAG = 16;
const BELAEGE = ['Tomatensoße', 'Käse', 'Salami', 'Pilze', 'Paprika', 'Oliven', 'Mais', 'Basilikum'];

db.exec(`
CREATE TABLE IF NOT EXISTS pizza (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  copy_id INTEGER UNIQUE REFERENCES copies(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS pizza_klasse ON pizza (class_id);
`);

const nachtragen = db.prepare(`
  INSERT OR IGNORE INTO pizza (class_id, copy_id)
  SELECT s.class_id, c.id FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id
  WHERE s.class_id = ? AND s.kind IN ('pdf', 'webapp') AND sec.area = 'bibliothek'
    AND NOT EXISTS (SELECT 1 FROM pizza p WHERE p.copy_id = c.id) AND ${doneSql}`);

function stand(classId) {
  const c = db.prepare('SELECT name, archived FROM classes WHERE id = ?').get(classId);
  if (!c || staff.isStaffName(c.name)) return null;
  if (!c.archived) nachtragen.run(classId);
  const n = db.prepare('SELECT COUNT(*) FROM pizza WHERE class_id = ?').pluck().get(classId);
  const ganz = JE_BELAG * BELAEGE.length;
  return { classId, className: c.name, blaetter: n % ganz, ganz, fertig: Math.floor(n / ganz), jeBelag: JE_BELAG, belaege: BELAEGE };
}

function register(api) {
  api.get('/classes/:id/pizza', auth.requireUser, (req, res) => {
    const id = Number(req.params.id);
    const p = auth.memberOfClass(req.user, id) ? stand(id) : null;
    if (!p) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.json(p);
  });
}

module.exports = { register, stand };
