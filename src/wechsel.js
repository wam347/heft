// Klassenwechsel: Der Schüler nimmt seinen Stand mit. Blätter, die es in der neuen Klasse auch gibt (gleiche Datei im Material),
// ziehen samt Einträgen, Korrektur und Punkten um, dazu eigene Seiten, Lernkarten, Vokabeln und Zeitzuschlag.
// Alles andere (Prüfungen, Aufträge, Blätter, die die neue Klasse nicht hat, geteilte Seiten) bleibt in der bisherigen Klasse.
// Der Schüler liest es dort weiter, wie in einem Archiv (Tabelle fruehere_klassen, siehe auth.js).
const db = require('./db');
const auth = require('./auth');
const staff = require('./staff');
const { workedSql } = require('./themen');

const BEARBEITET = `(${workedSql('k')} OR EXISTS (SELECT 1 FROM feedback f WHERE f.copy_id = k.id) OR EXISTS (SELECT 1 FROM questions q WHERE q.copy_id = k.id))`;
const bad = (res, code, msg) => res.status(code).json({ error: msg });

// Fassung des Blatts in der neuen Klasse: dieselbe Datei, sonst mitnehmen, damit die Einträge an ihrer Stelle bleiben
function fassung(versionId, sheetId) {
  const v = db.prepare('SELECT * FROM versions WHERE id = ?').get(versionId);
  if (!v) return null;
  const da = db.prepare('SELECT id FROM versions WHERE sheet_id = ? AND hash = ? ORDER BY id DESC').pluck().get(sheetId, v.hash);
  if (da) return da;
  const { id, ...row } = { ...v, sheet_id: sheetId };
  const k = Object.keys(row);
  return db.prepare(`INSERT INTO versions (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid;
}
// 'mit' = umgezogen, 'doppelt' = in beiden Klassen bearbeitet, dann bleiben beide Stände
function umziehen(copy, sheet) {
  const da = db.prepare(`SELECT k.id, ${BEARBEITET} AS bearbeitet FROM copies k WHERE k.sheet_id = ? AND k.student_id = ?`).get(sheet.id, copy.student_id);
  if (da?.bearbeitet) return 'doppelt';
  if (da) db.prepare('DELETE FROM copies WHERE id = ?').run(da.id);
  const version = fassung(copy.version_id, sheet.id);
  db.prepare('UPDATE copies SET sheet_id = ?, version_id = ?, update_available = ? WHERE id = ?').run(sheet.id, version, version !== sheet.current_version_id ? 1 : 0, copy.id);
  db.prepare('UPDATE questions SET class_id = ?, sheet_id = ? WHERE copy_id = ?').run(sheet.class_id, sheet.id, copy.id);
  return 'mit';
}
const ZIEL = "SELECT s.* FROM sheets s JOIN sections x ON x.id = s.section_id WHERE s.class_id = ? AND s.src = ? AND s.kind = ? AND s.removed = 0 AND x.area = 'bibliothek'";

function wechseln(userId, von, nach) {
  const zahl = { mit: 0, doppelt: 0, dort: 0 };
  db.transaction(() => {
    db.prepare('DELETE FROM fruehere_klassen WHERE user_id = ? AND class_id = ?').run(userId, nach);
    db.prepare("INSERT OR IGNORE INTO memberships (user_id, class_id, role) VALUES (?, ?, 'student')").run(userId, nach);
    db.prepare('DELETE FROM memberships WHERE user_id = ? AND class_id = ?').run(userId, von);
    db.prepare('INSERT OR REPLACE INTO fruehere_klassen (user_id, class_id) VALUES (?, ?)').run(userId, von);

    // Blätter
    for (const c of db.prepare(`SELECT k.*, s.src, s.kind, x.area FROM copies k JOIN sheets s ON s.id = k.sheet_id JOIN sections x ON x.id = s.section_id
                                WHERE k.student_id = ? AND s.class_id = ? AND s.owner_id IS NULL AND ${BEARBEITET}`).all(userId, von)) {
      const sheet = c.area === 'bibliothek' && c.src && db.prepare(ZIEL).get(nach, c.src, c.kind);
      zahl[sheet ? umziehen(c, sheet) : 'dort']++;
    }
    // Leere Blätter der alten Klasse, noch nie geöffnet
    db.prepare(`DELETE FROM copies WHERE id IN (SELECT k.id FROM copies k JOIN sheets s ON s.id = k.sheet_id JOIN sections x ON x.id = s.section_id
                WHERE k.student_id = ? AND s.class_id = ? AND s.owner_id IS NULL AND x.area = 'bibliothek' AND NOT ${BEARBEITET})`).run(userId, von);

    // Eigene leere Seiten und Notizen
    if (db.prepare('SELECT 1 FROM sheets WHERE class_id = ? AND owner_id = ?').get(von, userId)) {
      db.prepare("INSERT OR IGNORE INTO sections (class_id, folder, title, area, sort) VALUES (?, '__eigene__', 'Eigene Seiten', 'eigene', 'zzz')").run(nach);
      const sec = db.prepare("SELECT id FROM sections WHERE class_id = ? AND folder = '__eigene__'").pluck().get(nach);
      db.prepare('UPDATE sheets SET class_id = ?, section_id = ? WHERE class_id = ? AND owner_id = ?').run(nach, sec, von, userId);
    }
    // Eigene Seiten, die mit niemandem geteilt sind
    for (const b of db.prepare(`SELECT id, version_id FROM boards WHERE class_id = ? AND owner_id = ? AND in_area = 0 AND share_class = 0
                                AND NOT EXISTS (SELECT 1 FROM board_shares t WHERE t.board_id = boards.id) AND NOT EXISTS (SELECT 1 FROM job_groups g WHERE g.board_id = boards.id)`).all(von, userId)) {
      db.prepare('UPDATE boards SET class_id = ? WHERE id = ?').run(nach, b.id);
    }

    // Lernkarten: eigene Stapel ziehen um; von einem geteilten bleibt der Klasse das Original, der Schüler bekommt eine Kopie
    db.prepare('UPDATE decks SET class_id = ? WHERE class_id = ? AND user_id = ? AND shared = 0 AND class_deck = 0').run(nach, von, userId);
    for (const d of db.prepare('SELECT * FROM decks WHERE class_id = ? AND ((user_id = ? AND shared = 1) OR class_deck = 1)').all(von, userId)) {
      const stand = db.prepare('SELECT 1 FROM card_progress WHERE user_id = ? AND deck = ?').get(userId, `d${d.id}`);
      if (d.class_deck && !stand) continue; // Stapel der Klasse nur, wenn er damit gelernt hat
      const nid = db.prepare('INSERT INTO decks (user_id, class_id, title, cards) VALUES (?, ?, ?, ?)').run(userId, nach, d.title, d.cards).lastInsertRowid;
      db.prepare('UPDATE card_progress SET deck = ? WHERE user_id = ? AND deck = ?').run(`d${nid}`, userId, `d${d.id}`);
    }
    // Lernstand bei Stapeln der Lehrkraft: gleiche Datei in der neuen Klasse
    for (const s of db.prepare("SELECT DISTINCT s.id, s.src FROM sheets s JOIN card_progress p ON p.deck = 's' || s.id WHERE p.user_id = ? AND s.class_id = ? AND s.src IS NOT NULL").all(userId, von)) {
      const ziel = db.prepare('SELECT id FROM sheets WHERE class_id = ? AND src = ? AND removed = 0').pluck().get(nach, s.src);
      if (ziel) db.prepare('UPDATE OR IGNORE card_progress SET deck = ? WHERE user_id = ? AND deck = ?').run(`s${ziel}`, userId, `s${s.id}`);
    }
    // Persönliches Vokabelbuch, eigene Termine und Links, Zeitzuschlag
    db.prepare('UPDATE vocab SET class_id = ? WHERE class_id = ? AND owner_id = ?').run(nach, von, userId);
    for (const k of [von, nach]) db.prepare('INSERT INTO vocab_rev (class_id, owner_id, rev) VALUES (?, ?, 1) ON CONFLICT (class_id, owner_id) DO UPDATE SET rev = rev + 1').run(k, userId);
    for (const t of ['termine', 'links']) db.prepare(`UPDATE ${t} SET class_id = ? WHERE class_id = ? AND user_id = ?`).run(nach, von, userId);
    db.prepare('INSERT OR IGNORE INTO time_extra (class_id, user_id, percent, minutes) SELECT ?, user_id, percent, minutes FROM time_extra WHERE class_id = ? AND user_id = ?').run(nach, von, userId);
    db.prepare('DELETE FROM time_extra WHERE class_id = ? AND user_id = ?').run(von, userId);
  })();
  require('./sync').distributeToClass(nach);
  require('./loeschen').verlassenPruefen();
  for (const k of [von, nach]) require('./classroom').changed(k);
  return zahl;
}

// Die neue Klasse bekommt das Blatt erst später: Wer es in der früheren Klasse schon bearbeitet hat, bekommt seinen Stand (sync.js)
function mitbringen(userId, sheet) {
  if (!sheet.src || sheet.area !== 'bibliothek' || !db.prepare('SELECT 1 FROM fruehere_klassen WHERE user_id = ?').get(userId)) return false;
  const c = db.prepare(`SELECT k.* FROM fruehere_klassen fk JOIN classes c ON c.id = fk.class_id AND c.archived = 0 JOIN sheets s ON s.class_id = fk.class_id JOIN copies k ON k.sheet_id = s.id AND k.student_id = fk.user_id
                        JOIN sections x ON x.id = s.section_id WHERE fk.user_id = ? AND s.class_id != ? AND s.src = ? AND s.kind = ? AND x.area = 'bibliothek' AND ${BEARBEITET} ORDER BY fk.seit DESC LIMIT 1`)
    .get(userId, sheet.class_id, sheet.src, sheet.kind);
  return !!c && umziehen(c, sheet) === 'mit';
}

function register(api) {
  const ziele = (user, von) =>
    db.prepare('SELECT id, name FROM classes WHERE archived = 0 AND id != ? ORDER BY name COLLATE NOCASE').all(von).filter((c) => !staff.isStaffName(c.name) && auth.leadsClass(user, c.id));
  api.get('/classes/:id/wechsel', auth.requireTeacher, (req, res) => {
    const von = Number(req.params.id);
    if (!auth.leadsClass(req.user, von)) return bad(res, 403, 'Schüler verwaltet die Klassenleitung.');
    res.json({ klassen: ziele(req.user, von) });
  });
  api.post('/classes/:id/wechsel', auth.requireTeacher, (req, res) => {
    const von = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    const nach = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.body?.nach));
    const uid = Number(req.body?.userId);
    if (!von || !auth.leadsClass(req.user, von.id)) return bad(res, 403, 'Schüler verwaltet die Klassenleitung.');
    if (!nach || !ziele(req.user, von.id).some((c) => c.id === nach.id)) return bad(res, 403, 'In diese Klasse kannst du nicht wechseln lassen. Das macht, wer beide Klassen leitet.');
    if (von.archived) return bad(res, 409, 'Die Klasse ist im Archiv – nur lesen.');
    if (!db.prepare("SELECT 1 FROM memberships WHERE class_id = ? AND user_id = ? AND role = 'student'").get(von.id, uid)) return bad(res, 404, 'Schüler nicht gefunden.');
    if (db.prepare("SELECT 1 FROM memberships WHERE class_id = ? AND user_id = ? AND role != 'student'").get(nach.id, uid)) return bad(res, 409, 'Dieses Konto ist dort Lehrkraft.');
    if (von.exam_sheet_id || nach.exam_sheet_id) return bad(res, 409, 'In einer der beiden Klassen läuft gerade eine Prüfung.');
    res.json({ ok: true, ...wechseln(uid, von.id, nach.id) });
  });
}

module.exports = { register, wechseln, mitbringen };
