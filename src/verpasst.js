// „Das habe ich verpasst“: Was war in der Klasse an den Tagen dran, an denen ich gefehlt habe, und was davon ist noch offen?
// Heft kennt keinen Stundenplan. Als „dran“ gilt ein Blatt, an dem an diesem Tag mehrere aus der Klasse gearbeitet haben.
// Der Schüler sieht nur das Blatt und seinen eigenen Stand, nie wer oder wie viele. Es wird nichts zusätzlich gespeichert.
const db = require('./db');
const auth = require('./auth');
const rollen = require('./rollen');
const { doneSql } = require('./selfcheck');

const MAX_TAGE = 31;
const utc = (d) => d.toISOString().replace('T', ' ').slice(0, 19);
const tag = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const lokal = (s) => tag(new Date(`${s.replace(' ', 'T')}Z`));
function lesen(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  const d = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d && tag(d) === s ? d : null;
}

function verpasst(user, classId, von, bis) {
  const ende = new Date(bis.getFullYear(), bis.getMonth(), bis.getDate() + 1);
  const p = { k: classId, u: user.id, von: utc(von), bis: utc(ende) };
  const andere = db.prepare("SELECT COUNT(*) FROM memberships WHERE class_id = ? AND role = 'student' AND user_id != ?").pluck().get(classId, user.id);
  const noetig = Math.max(2, Math.ceil(andere / 4));

  // Je Blatt und Tag: wie viele andere waren dran?
  const spuren = db.prepare(
    `SELECT c.sheet_id AS sheet, c.student_id AS wer, x.at FROM (
       SELECT copy_id, at FROM events WHERE to_status IN ('begonnen', 'abgegeben') AND by_user IS NOT NULL AND at >= @von AND at < @bis
       UNION ALL SELECT copy_id, at FROM checks WHERE at >= @von AND at < @bis
       UNION ALL SELECT copy_id, updated_at FROM layers WHERE kind = 'student' AND updated_at >= @von AND updated_at < @bis
     ) x JOIN copies c ON c.id = x.copy_id JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id
     WHERE s.class_id = @k AND c.student_id != @u AND s.removed = 0 AND s.kind IN ('pdf', 'webapp') AND sec.area = 'bibliothek'`
  ).all(p);
  const jeTag = new Map();
  for (const r of spuren) {
    const key = `${lokal(r.at)}|${r.sheet}`;
    if (!jeTag.has(key)) jeTag.set(key, new Set());
    jeTag.get(key).add(r.wer);
  }
  const tage = new Map(); // Blatt → Tage
  for (const [key, wer] of jeTag) {
    if (wer.size < noetig) continue;
    const [t, sheet] = key.split('|');
    if (!tage.has(Number(sheet))) tage.set(Number(sheet), []);
    tage.get(Number(sheet)).push(t);
  }
  const blatt = db.prepare(
    `SELECT s.id, s.title AS titel, s.sort, c.id AS copyId, c.status, ${doneSql} AS fertig, s.due_date AS termin, sec.folder AS pfad, sec.title AS ordner, sec.sort AS secSort, ${rollen.fachSql('s')} AS fach
     FROM sheets s JOIN sections sec ON sec.id = s.section_id JOIN copies c ON c.sheet_id = s.id AND c.student_id = ? WHERE s.id = ?`
  );
  const c = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
  const blaetter = [...tage].map(([id, t]) => {
    const b = blatt.get(user.id, id);
    return b && { ...b, tage: t.sort(), stand: b.fertig ? 'erledigt' : b.status === 'offen' ? 'offen' : 'begonnen' };
  }).filter(Boolean).sort((a, b) => c.compare(a.secSort, b.secSort) || c.compare(a.sort, b.sort))
    .map(({ sort, secSort, fertig, status, ...b }) => b);

  // Aufträge der Klasse an diesen Tagen; mit = selbst in einer Gruppe
  const auftraege = db.prepare(
    'SELECT j.id, j.title AS titel, j.day AS tag, EXISTS (SELECT 1 FROM job_members m WHERE m.job_id = j.id AND m.user_id = ?) AS mit FROM jobs j WHERE j.class_id = ? AND j.day >= ? AND j.day <= ? ORDER BY j.day, j.id'
  ).all(user.id, classId, tag(von), tag(bis)).map((j) => ({ ...j, mit: !!j.mit }));
  // Leistungsnachweise nur mit dem Tag: Titel und Blatt können noch gesperrt sein
  const pruefungen = [...new Set(db.prepare('SELECT x.started_at FROM exams x JOIN sheets s ON s.id = x.sheet_id WHERE s.class_id = ? AND x.started_at >= ? AND x.started_at < ?').pluck().all(classId, p.von, p.bis).map(lokal))].sort();
  const nachrichten = db.prepare('SELECT text, created_at AS at FROM pins WHERE class_id = ? AND created_at >= ? AND created_at < ? ORDER BY id').all(classId, p.von, p.bis).map((n) => ({ text: n.text, tag: lokal(n.at) }));
  return { blaetter, auftraege, pruefungen, nachrichten };
}

function register(api) {
  api.get('/classes/:id/verpasst', auth.requireUser, (req, res) => {
    const id = Number(req.params.id);
    if (req.user.role !== 'student' || !auth.memberOfClass(req.user, id)) return res.status(403).json({ error: 'Kein Zugriff.' });
    if (require('./exams').runningExam(id)) return res.status(403).json({ error: 'Während der Prüfung ist das übrige Lernportfolio gesperrt.' });
    // Tage, an denen die Lehrkraft jemanden als abwesend eingetragen hat (werden nach 14 Tagen gelöscht)
    const gefehlt = db.prepare('SELECT day FROM attendance WHERE class_id = ? AND user_id = ? AND present = 0 ORDER BY day').pluck().all(id, req.user.id);
    const cls = db.prepare('SELECT id, name FROM classes WHERE id = ?').get(id);
    const von = lesen(req.query.von);
    if (!von) return res.json({ class: cls, gefehlt, heute: tag(new Date()), maxTage: MAX_TAGE });
    const bis = lesen(req.query.bis) || von;
    if (bis < von) return res.status(400).json({ error: 'Der letzte Tag liegt vor dem ersten.' });
    if ((bis - von) / 864e5 > MAX_TAGE) return res.status(400).json({ error: `Bitte höchstens ${MAX_TAGE} Tage auf einmal wählen.` });
    res.json({ class: cls, gefehlt, heute: tag(new Date()), maxTage: MAX_TAGE, von: tag(von), bis: tag(bis), ...verpasst(req.user, id, von, bis) });
  });
}

module.exports = { register, verpasst };
