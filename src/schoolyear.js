// Schuljahreswechsel: Klasse hochstufen (neue Klasse mit denselben Schülern und Lehrkräften, die alte wird Archiv)
// oder nach der Ausbildung nur archivieren. Archiv = nur lesen; alle Hefte als ZIP herunterladen.
const db = require('./db');
const auth = require('./auth');
const staff = require('./staff');

const bad = (res, code, msg) => res.status(code).json({ error: msg });
const isArchived = (classId) => !!db.prepare('SELECT archived FROM classes WHERE id = ?').get(classId)?.archived;

function nextYear(sy) {
  const m = /^(\d{4})\s*\/\s*(\d{2,4})$/.exec(String(sy || '').trim());
  if (m) {
    const a = Number(m[1]) + 1;
    return `${a}/${String(a + 1).slice(-2)}`;
  }
  const d = new Date();
  const a = d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear();
  return `${a}/${String(a + 1).slice(-2)}`;
}
// IT10A → IT11A, TAI11 → TAI12
const nextName = (name) => String(name).replace(/(\d+)/, (n) => String(Number(n) + 1));

// Alte Klasse ins Archiv: neuer Name mit Schuljahr (der alte Name ist für die nächste Klasse frei),
// Blätter vom Material-Repo lösen (die neue Klasse gleichen Namens bekommt eigene)
function archive(cls) {
  const label = cls.school_year ? `${cls.name} (${cls.school_year})` : `${cls.name} (Archiv ${new Date().getFullYear()})`;
  let name = label;
  for (let i = 2; db.prepare('SELECT 1 FROM classes WHERE name = ? AND id != ?').get(name, cls.id); i++) name = `${label} ${i}`;
  db.prepare("UPDATE classes SET archived = 1, archived_at = datetime('now'), archived_name = ?, name = ?, exam_sheet_id = NULL WHERE id = ?").run(cls.name, name, cls.id);
  db.prepare("UPDATE sheets SET path = path || ' [Archiv ' || class_id || ']' WHERE class_id = ? AND path IS NOT NULL AND path NOT LIKE '% [Archiv %'").run(cls.id);
  return name;
}

function register(api) {
  // Übersicht für die Seite „Schuljahreswechsel“
  api.get('/schuljahr', auth.requireTeacher, (req, res) => {
    const all = db.prepare('SELECT * FROM classes ORDER BY name COLLATE NOCASE').all().filter((c) => !staff.isStaffName(c.name) && auth.leadsClass(req.user, c.id));
    const num = (n) => Number((/(\d+)/.exec(n) || [])[1] || 0);
    res.json({
      active: all
        .filter((c) => !c.archived)
        .sort((a, b) => num(b.name) - num(a.name) || a.name.localeCompare(b.name))
        .map((c) => ({
          id: c.id,
          name: c.name,
          schoolYear: c.school_year,
          students: db.prepare("SELECT COUNT(*) n FROM memberships WHERE class_id = ? AND role = 'student'").get(c.id).n,
          suggestName: nextName(c.name),
          suggestYear: nextYear(c.school_year),
          last: num(c.name) >= 12,
        })),
      archived: all.filter((c) => c.archived).map((c) => ({ id: c.id, name: c.name, archivedAt: c.archived_at, students: db.prepare("SELECT COUNT(*) n FROM memberships WHERE class_id = ? AND role = 'student'").get(c.id).n })),
    });
  });

  api.post('/classes/:id/hochstufen', auth.requireTeacher, (req, res) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    if (!cls || !auth.leadsClass(req.user, cls.id)) return bad(res, 404, 'Klasse nicht gefunden.');
    if (cls.archived) return bad(res, 409, 'Die Klasse ist schon im Archiv.');
    if (staff.isStaffName(cls.name)) return bad(res, 400, 'Die Lehrerklasse bleibt, wie sie ist.');
    if (require('./exams').runningExam(cls.id)) return bad(res, 409, 'In der Klasse läuft gerade eine Prüfung.');
    const onlyArchive = !!req.body?.nurArchivieren;
    const newName = String(req.body?.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const year = String(req.body?.schoolYear || '').trim().slice(0, 20);
    if (!onlyArchive) {
      if (!newName) return bad(res, 400, 'Bitte den neuen Klassennamen angeben.');
      const exists = db.prepare('SELECT * FROM classes WHERE name = ? COLLATE NOCASE').get(newName);
      if (exists && exists.id !== cls.id) return bad(res, 409, `Die Klasse ${newName} gibt es schon – bitte zuerst diese hochstufen oder archivieren (von oben nach unten).`);
    }
    let newId = null;
    let archivedAs;
    db.transaction(() => {
      archivedAs = archive(cls);
      if (!onlyArchive) {
        newId = db.prepare('INSERT INTO classes (name, school_year, beruf, department_id, in_apps, lernpfad) VALUES (?, ?, ?, ?, ?, ?)').run(newName, year || nextYear(cls.school_year), cls.beruf || null, cls.department_id, cls.in_apps, cls.lernpfad).lastInsertRowid;
        db.prepare('INSERT INTO memberships (user_id, class_id, role, leader) SELECT user_id, ?, role, leader FROM memberships WHERE class_id = ?').run(newId, cls.id);
        db.prepare('INSERT INTO teacher_subjects (user_id, class_id, fach) SELECT user_id, ?, fach FROM teacher_subjects WHERE class_id = ?').run(newId, cls.id);
        db.prepare('INSERT INTO time_extra (class_id, user_id, percent, minutes) SELECT ?, user_id, percent, minutes FROM time_extra WHERE class_id = ?').run(newId, cls.id);
        // Vokabelbuch (gemeinsam und persönlich) und eigene Lernkarten-Stapel samt Lernstand ziehen mit um
        db.prepare(`INSERT INTO vocab (class_id, owner_id, term, meaning, en, uk, tr, other, folder, created_by, updated_by, created_at, updated_at)
                    SELECT ?, owner_id, term, meaning, en, uk, tr, other, folder, created_by, updated_by, created_at, updated_at FROM vocab WHERE class_id = ?`).run(newId, cls.id);
        for (const d of db.prepare('SELECT * FROM decks WHERE class_id = ?').all(cls.id)) {
          const nid = db.prepare('INSERT INTO decks (user_id, class_id, title, cards, shared, class_deck) VALUES (?, ?, ?, ?, ?, ?)').run(d.user_id, newId, d.title, d.cards, d.shared, d.class_deck).lastInsertRowid;
          db.prepare(`INSERT INTO card_progress (user_id, deck, card, box, due, right_n, wrong_n, last_at)
                      SELECT user_id, ?, card, box, due, right_n, wrong_n, last_at FROM card_progress WHERE deck = ?`).run(`d${nid}`, `d${d.id}`);
        }
      }
    })();
    require('./loeschen').verlassenPruefen();
    // Material der neuen Klasse holen
    if (newId) require('./sync').syncAll().catch(() => {});
    res.json({ ok: true, archivedAs, newClassId: newId });
  });

  api.post('/classes/:id/reaktivieren', auth.requireTeacher, (req, res) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    if (!cls || !auth.leadsClass(req.user, cls.id) || !cls.archived) return bad(res, 404, 'Klasse nicht gefunden.');
    db.prepare('UPDATE classes SET archived = 0, archived_at = NULL WHERE id = ?').run(cls.id);
    require('./loeschen').verlassenPruefen();
    res.json({ ok: true });
  });

  // Alle Hefte einer Klasse als ZIP (je Schüler eine PDF)
  api.get('/classes/:id/hefte.zip', auth.requireTeacher, async (req, res) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    if (!cls || !auth.leadsClass(req.user, cls.id)) return bad(res, 404, 'Klasse nicht gefunden.');
    const { exportHeft } = require('./export');
    const JSZip = require('jszip');
    const zip = new JSZip();
    const safe = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '-').trim();
    const studs = db.prepare("SELECT u.id, u.display_name name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'student' ORDER BY u.display_name").all(cls.id);
    for (const s of studs) zip.file(`Lernportfolio ${safe(s.name)} ${safe(cls.name)}.pdf`, await exportHeft(s.id, cls.id));
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
    const name = `Lernportfolios ${safe(cls.name)}.zip`;
    res.set('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.type('application/zip').send(buf);
  });
}

module.exports = { register, isArchived, nextName, nextYear };
