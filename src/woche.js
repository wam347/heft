// Wochenrückblick für Schüler: Was habe ich in dieser Woche gemacht? Als Text zum Kopieren, z. B. für das Berichtsheft.
// Nur für den Schüler selbst, ohne Punkte. Liest vorhandene Zeitstempel, speichert nichts.
const db = require('./db');
const auth = require('./auth');
const rollen = require('./rollen');

const utc = (d) => d.toISOString().replace('T', ' ').slice(0, 19);
const tag = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const lokal = (s) => tag(new Date(`${s.replace(' ', 'T')}Z`)); // Zeitstempel der Datenbank (UTC) → Tag in der Schule
function montagVon(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  let d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  if (Number.isNaN(d.getTime()) || (m && tag(d) !== s)) d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}
function kw(montag) {
  const d = new Date(Date.UTC(montag.getFullYear(), montag.getMonth(), montag.getDate() + 3)); // Donnerstag entscheidet
  return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}

function rueckblick(userId, montag) {
  const ende = new Date(montag.getFullYear(), montag.getMonth(), montag.getDate() + 7);
  const von = utc(montag), bis = utc(ende);
  const punkte = []; // { classId, className, fach, lernfeld, titel, was, tag }

  // Blätter, Web-Apps, Downloads, eigene leere Seiten und Prüfungen
  const rows = db.prepare(
    `SELECT s.id, s.title, s.kind, s.class_id AS classId, cl.name AS className, sec.title AS section, sec.area, c.started_at AS begonnen, ${rollen.fachSql('s')} AS fach,
       (SELECT MAX(at) FROM events e WHERE e.copy_id = c.id AND e.by_user = @u AND e.to_status IN ('begonnen', 'abgegeben') AND e.at >= @von AND e.at < @bis) AS ereignis,
       (SELECT MAX(at) FROM events e WHERE e.copy_id = c.id AND e.to_status = 'abgegeben' AND e.at >= @von AND e.at < @bis) AS abgegeben,
       (SELECT MAX(at) FROM checks k WHERE k.copy_id = c.id AND k.at >= @von AND k.at < @bis) AS kontrolle,
       (SELECT updated_at FROM layers l WHERE l.copy_id = c.id AND l.kind = 'student' AND l.updated_at >= @von AND l.updated_at < @bis) AS ebene,
       CASE WHEN s.kind = 'webapp' AND c.result_at >= @von AND c.result_at < @bis THEN c.result_at END AS ergebnis
     FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id JOIN classes cl ON cl.id = s.class_id
     LEFT JOIN exams x ON x.sheet_id = s.id
     WHERE c.student_id = @u AND s.kind != 'karten' AND s.kind != 'vokabeln' AND COALESCE(x.hidden, 0) = 0`
  ).all({ u: userId, von, bis });
  for (const r of rows) {
    // Eingesammelt wird auch bei allen, die gefehlt haben: Nur wer die Prüfung geöffnet und beschrieben hat, war da
    const pruefung = r.area === 'pruefung';
    const am = pruefung ? r.begonnen && r.abgegeben : [r.ereignis, r.kontrolle, r.ebene, r.ergebnis].filter(Boolean).sort().at(-1);
    if (!am) continue;
    punkte.push({
      classId: r.classId, className: r.className, fach: r.fach || '', lernfeld: ['eigene', 'pruefung'].includes(r.area) ? '' : (r.section || '').split(' › ')[0],
      titel: r.title, tag: lokal(am),
      was: pruefung ? 'Leistungsnachweis geschrieben' : r.kind === 'webapp' ? 'Lern-App' : r.kind === 'file' ? 'heruntergeladen' : r.area === 'eigene' ? 'eigene Notizen' : r.abgegeben ? 'bearbeitet und abgegeben' : r.kontrolle ? 'bearbeitet und kontrolliert' : 'bearbeitet',
    });
  }

  // Aufträge: am Tag der Durchführung oder wenn die eigene Eingabe in diese Woche fällt
  const jobs = db.prepare(
    `SELECT j.title, j.day, j.folder, j.class_id AS classId, cl.name AS className,
       (SELECT MAX(f.at) FROM job_fields f WHERE f.group_id = m.group_id AND f.by_user = @u AND f.at >= @von AND f.at < @bis) AS eingabe
     FROM job_members m JOIN jobs j ON j.id = m.job_id JOIN classes cl ON cl.id = j.class_id WHERE m.user_id = @u`
  ).all({ u: userId, von, bis });
  for (const j of jobs) {
    const amTag = j.day >= tag(montag) && j.day < tag(ende);
    if (!amTag && !j.eingabe) continue;
    // Name des Lernfelds wie im Lernportfolio
    const sec = db.prepare("SELECT title FROM sections WHERE class_id = ? AND (folder = ? OR substr(folder, 1, length(?) + 1) = ? || '/') ORDER BY length(folder) LIMIT 1").pluck().get(j.classId, j.folder, j.folder, j.folder);
    const lernfeld = (sec || j.folder.split('/')[0] || '').split(' › ')[0];
    punkte.push({ classId: j.classId, className: j.className, fach: fachVon(j.classId, lernfeld), lernfeld, titel: j.title, tag: j.eingabe ? lokal(j.eingabe) : j.day, was: 'Auftrag in der Gruppe' });
  }

  // Lernkarten (gespeichert ist nur der letzte Tag je Karte, ältere Wochen können deshalb zu wenig zeigen)
  const karten = db.prepare('SELECT deck, COUNT(*) AS n, MAX(last_at) AS am FROM card_progress WHERE user_id = ? AND last_at >= ? AND last_at < ? GROUP BY deck').all(userId, von, bis);
  for (const k of karten) {
    const id = Number(k.deck.slice(1));
    const d = k.deck[0] === 's'
      ? db.prepare(`SELECT s.title, s.class_id AS classId, cl.name AS className, sec.title AS section, ${rollen.fachSql('s')} AS fach FROM sheets s JOIN sections sec ON sec.id = s.section_id JOIN classes cl ON cl.id = s.class_id WHERE s.id = ?`).get(id)
      : db.prepare("SELECT d.title, d.class_id AS classId, cl.name AS className, '' AS section, '' AS fach FROM decks d JOIN classes cl ON cl.id = d.class_id WHERE d.id = ?").get(id);
    if (d) punkte.push({ classId: d.classId, className: d.className, fach: d.fach || '', lernfeld: d.section.split(' › ')[0], titel: d.title, tag: lokal(k.am), was: `${k.n} ${k.n === 1 ? 'Lernkarte' : 'Lernkarten'} geübt` });
  }
  const c = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
  punkte.sort((a, b) => c.compare(a.className, b.className) || !a.lernfeld - !b.lernfeld || c.compare(a.lernfeld, b.lernfeld) || c.compare(a.titel, b.titel));
  const letzter = new Date(ende.getFullYear(), ende.getMonth(), ende.getDate() - 1);
  return { montag: tag(montag), sonntag: tag(letzter), kw: kw(montag), heute: tag(new Date()), punkte };
}
const fachVon = (classId, lernfeld) => db.prepare("SELECT fach FROM topic_columns WHERE class_id = ? AND title = ?").pluck().get(classId, lernfeld) || '';

function register(api) {
  api.get('/woche', auth.requireUser, (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Den Wochenrückblick gibt es nur für Schüler.' });
    // Während einer Prüfung ist das übrige Lernportfolio gesperrt
    if (db.prepare("SELECT 1 FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ? AND m.role = 'student' AND c.exam_sheet_id IS NOT NULL").get(req.user.id)) return res.status(403).json({ error: 'Während der Prüfung ist das übrige Lernportfolio gesperrt.' });
    res.json(rueckblick(req.user.id, montagVon(req.query.montag)));
  });
}

module.exports = { register, rueckblick, montagVon, kw };
