// Klassen-Pizza: Die Klasse belegt gemeinsam eine Pizza. Es zählt nur die Summe der Klasse, nie der Einzelne.
// Gezählt wird jedes erledigte Blatt aus der Bibliothek (abgegeben oder selbst kontrolliert) einmal, Prüfungen nicht.
// Einmal gezählt bleibt gezählt: Gibt die Lehrkraft ein Blatt zurück oder verlässt jemand die Klasse, verliert die
// Pizza keinen Belag. Nach dem Löschen bleibt nur eine Zeile ohne Bezug zum Blatt und zur Person.
const db = require('./db');
const auth = require('./auth');
const staff = require('./staff');
const { doneSql } = require('./selfcheck');

const JE_BELAG = 16;
// Die Speisekarte: Die Klasse backt die Pizzen in dieser Reihenfolge, jede fertige bleibt auf der Karte stehen.
// Ist die Karte voll, beginnt die nächste Runde. Neue Pizzen nur hinten anfügen, sonst ändern sich schon fertige.
// Jeder Belag braucht ein Bild mit genau diesem Namen in public/pizza-ui.js.
const KARTE = [
  { name: 'Margherita', belaege: ['Tomatensoße', 'Käse', 'Tomaten', 'Basilikum'] },
  { name: 'Salami', belaege: ['Tomatensoße', 'Käse', 'Salami', 'Oregano'] },
  { name: 'Funghi', belaege: ['Tomatensoße', 'Käse', 'Pilze', 'Petersilie'] },
  { name: 'Hawaii', belaege: ['Tomatensoße', 'Käse', 'Schinken', 'Ananas'] },
  { name: 'Tonno', belaege: ['Tomatensoße', 'Käse', 'Thunfisch', 'Zwiebeln', 'Oliven'] },
  { name: 'Spinaci', belaege: ['Tomatensoße', 'Käse', 'Spinat', 'Feta', 'Knoblauch'] },
  { name: 'Quattro Formaggi', belaege: ['Sahnesoße', 'Käse', 'Gorgonzola', 'Feta', 'Parmesan'] },
  { name: 'Verdura', belaege: ['Tomatensoße', 'Käse', 'Zucchini', 'Paprika', 'Zwiebeln', 'Mais'] },
  { name: 'Diavolo', belaege: ['Tomatensoße', 'Käse', 'Salami', 'Zwiebeln', 'Peperoni', 'Oliven'] },
  { name: 'Pollo', belaege: ['Grillsoße', 'Käse', 'Hähnchen', 'Paprika', 'Mais', 'Petersilie'] },
  { name: 'Frutti di Mare', belaege: ['Tomatensoße', 'Käse', 'Tintenfisch', 'Garnelen', 'Muscheln', 'Zitrone', 'Petersilie'] },
  { name: 'Mario Spezial', belaege: ['Tomatensoße', 'Käse', 'Salami', 'Schinken', 'Pilze', 'Paprika', 'Oliven', 'Basilikum'] },
];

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

// Aus der Summe aller Blätter: welche Pizza gerade im Ofen ist und wie oft jede schon fertig wurde
function verteilen(n) {
  const runde = JE_BELAG * KARTE.reduce((a, z) => a + z.belaege.length, 0);
  const voll = Math.floor(n / runde);
  let rest = n % runde;
  let nr = 0;
  while (rest >= KARTE[nr].belaege.length * JE_BELAG) rest -= KARTE[nr++].belaege.length * JE_BELAG;
  return {
    nr, name: KARTE[nr].name, belaege: KARTE[nr].belaege, blaetter: rest, ganz: KARTE[nr].belaege.length * JE_BELAG,
    fertig: voll * KARTE.length + nr,
    karte: KARTE.map((z, i) => ({ ...z, mal: voll + (i < nr ? 1 : 0) })),
  };
}

function stand(classId) {
  const c = db.prepare('SELECT name, archived FROM classes WHERE id = ?').get(classId);
  if (!c || staff.isStaffName(c.name)) return null;
  if (!c.archived) nachtragen.run(classId);
  const n = db.prepare('SELECT COUNT(*) FROM pizza WHERE class_id = ?').pluck().get(classId);
  return { classId, className: c.name, jeBelag: JE_BELAG, ...verteilen(n) };
}

function register(api) {
  api.get('/classes/:id/pizza', auth.requireUser, (req, res) => {
    const id = Number(req.params.id);
    const p = auth.memberOfClass(req.user, id) ? stand(id) : null;
    if (!p) return res.status(404).json({ error: 'Nicht gefunden.' });
    res.json(p);
  });
}

module.exports = { register, stand, verteilen, KARTE, JE_BELAG };
