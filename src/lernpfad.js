// Lernpfad und Lernkarte: dieselben Blätter wie in der Liste, nur anders gezeigt. Nichts ist gesperrt, niemand muss etwas anlegen.
// Station = Kompetenz („Ich kann …“ aus _Kompetenzen.txt, sonst das Thema), Stand = Regel aus kompetenzen.js.
// Die Reihenfolge macht die Oberfläche aus der Liste, also nach den Nummern der Klasse.
// classes.lernpfad = 1: Die Lernenden dürfen zwischen Liste, Pfad und Karte wählen.
const path = require('path');
const db = require('./db');
const auth = require('./auth');
const rollen = require('./rollen');
const staff = require('./staff');
const verweis = require('./verweis');
const komp = require('./kompetenzen');

const bad = (res, code, msg) => res.status(code).json({ error: msg });

// user: Lehrkraft (Vorschau ohne Lernstand, nur ihre Fächer); sonst der Schüler studentId
function stationen(cls, studentId, user) {
  const map = new Map();
  const rows = db.prepare(
    `SELECT s.id, s.src, s.kind, v.fields_json AS felder FROM sheets s JOIN sections sec ON sec.id = s.section_id LEFT JOIN versions v ON v.id = s.current_version_id
     WHERE s.class_id = ? AND s.removed != 1 AND s.unlisted = 0 AND s.src IS NOT NULL AND s.kind IN ('pdf', 'webapp', 'karten', 'file') AND sec.area = 'bibliothek' AND ${user ? rollen.sichtSql(user) : '1'}`
  ).all(cls.id).map((r) => {
    // Was in „_Zusatz“ liegt, gehört zum Thema darüber
    const src = String(r.src).normalize('NFC');
    return { ...r, z: komp.zuordnen(path.posix.join(verweis.withoutExtra(path.posix.dirname(src)), path.posix.basename(src))) };
  });
  if (user) {
    for (const r of rows) {
      if (!['pdf', 'webapp'].includes(r.kind) || !(r.z.eigen || r.kind === 'webapp' || komp.pruefbar(r.felder))) continue;
      if (!map.has(r.z.key)) map.set(r.z.key, { text: r.z.text, blaetter: [] });
    }
  } else {
    // Der Stand wie im Reiter „Lernstand“: Was in einer früheren Klasse erreicht wurde, zählt auch hier
    const stand = new Map(komp.daten(studentId).faecher.flatMap((f) => f.liste).map((k) => [k.key, k.stand]));
    for (const k of komp.inKlasse(studentId, cls, null)) {
      map.set(k.key, { text: k.text, stand: stand.get(k.key) || k.stand, geschafft: k.geschafft, noetig: k.noetig, nurLehrkraft: k.nurLehrkraft, urteil: k.urteil, blaetter: [] });
    }
  }
  for (const r of rows) map.get(r.z.key)?.blaetter.push(r.id);
  return [...map.values()].filter((s) => s.blaetter.length);
}

function register(api) {
  api.get('/classes/:id/lernpfad', auth.requireUser, (req, res) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    const lehrkraft = !!cls && auth.teachesClass(req.user, cls.id);
    if (!cls || staff.isStaffName(cls.name) || !(lehrkraft || auth.memberOfClass(req.user, cls.id) || auth.warInKlasse(req.user, cls.id))) return bad(res, 403, 'Kein Zugriff.');
    if (!cls.lernpfad) return bad(res, 404, 'Pfad und Karte sind für diese Klasse nicht eingeschaltet.');
    if (!lehrkraft && require('./exams').runningExam(cls.id)) return bad(res, 409, 'Während der Prüfung ist das übrige Lernportfolio gesperrt.');
    res.json({ gut: komp.GUT, stationen: stationen(cls, req.user.id, lehrkraft ? req.user : null) });
  });

  api.put('/classes/:id/lernpfad', auth.requireTeacher, (req, res) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    if (!cls || staff.isStaffName(cls.name) || !auth.teachesClass(req.user, cls.id)) return bad(res, 403, 'Kein Zugriff.');
    if (cls.archived) return bad(res, 409, 'Die Klasse ist im Archiv – nur lesen.');
    const an = req.body?.an ? 1 : 0;
    db.prepare('UPDATE classes SET lernpfad = ? WHERE id = ?').run(an, cls.id);
    res.json({ an: !!an });
  });
}

module.exports = { register };
