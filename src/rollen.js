// Rollen der Lehrkräfte: Wer sieht welche Klasse und welches Fach, wer korrigiert, wer legt wen fest?
//
// Admin               users.role = 'admin'        alles
// Fachbereichsleitung department_leaders          alle Klassen des Fachbereichs, alle Fächer
// Klassenleitung      memberships.leader = 1      ihre Klasse, alle Fächer
// Lehrkraft           teacher_subjects            nur ihr Fach in der Klasse ('*' = alle Fächer)
//
// Eine Person kann mehrere Rollen haben. Korrigieren muss nur, wer für das Fach eingetragen ist (teacher_subjects);
// Admin und Leitungen dürfen korrigieren (Vertretung), haben die Blätter aber nicht in ihrer Liste.
//
// Fach = Überschrift der Spalte im Reiter „Themen“, ohne Überschrift ihr Name. Blätter gehören über ihren obersten
// Ordner zu einer Spalte; bei Prüfungen im Ordner „Prüfungen“ der Klasse wählt die Leitung das Fach (sheets.fach).
const cfg = require('./config');
const db = require('./db');
const staff = require('./staff');

db.addColumn('memberships', 'leader', 'INTEGER NOT NULL DEFAULT 0');
db.addColumn('sheets', 'fach', 'TEXT');
db.addColumn('sheets', 'lernfeld', 'TEXT'); // nur Prüfungen: gewähltes Lernfeld (Ordner der Spalte)
db.exec(`
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS department_leaders (
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (department_id, user_id)
);
CREATE TABLE IF NOT EXISTS teacher_subjects (
  user_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  fach TEXT NOT NULL,
  PRIMARY KEY (user_id, class_id, fach),
  -- Aus der Klasse entfernt: Fächer gehen mit
  FOREIGN KEY (user_id, class_id) REFERENCES memberships(user_id, class_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS teacher_subjects_class ON teacher_subjects (class_id, fach);
`);
db.addColumn('classes', 'department_id', 'INTEGER REFERENCES departments(id) ON DELETE SET NULL');

const ALLE = '*';
const bad = (res, code, msg) => res.status(code).json({ error: msg });

// ---------- Fachbereiche ----------
// Vorgegeben: heißen genau wie die Ordner auf oberster Ebene im Material, daher weder umbenennen noch löschen
const FACHBEREICHE = ['Informatik', 'Metalltechnik', 'Elektrotechnik', 'Fahrzeugtechnik', 'Bau- und Holztechnik', 'Pflege', 'Berufsvorbereitung'];
const isFixed = (name) => FACHBEREICHE.includes(name);
for (const name of FACHBEREICHE) {
  db.prepare('INSERT OR IGNORE INTO departments (name) VALUES (?)').run(name);
  // Von Hand angelegt, nur anders groß geschrieben: Schreibweise des Ordners übernehmen
  db.prepare('UPDATE departments SET name = @name WHERE name = @name AND name != @name COLLATE BINARY').run({ name });
}

// Vorschlag nach dem Klassennamen: IT10, TAI11 → Informatik, IM11 → Metalltechnik
function guessDepartment(name) {
  const want = /^(IT|TAI)\s*\d/i.test(name) ? 'Informatik' : /^IM\s*\d/i.test(name) ? 'Metalltechnik' : null;
  return want ? db.prepare('SELECT id FROM departments WHERE name = ?').get(want)?.id ?? null : null;
}

// Umstellung (genau einmal): Wer heute Lehrkraft einer Klasse ist, leitet sie und unterrichtet dort alle Fächer
db.once('rollen-2026-12', () => {
  for (const c of db.prepare('SELECT * FROM classes').all()) {
    if (staff.isStaffName(c.name)) continue;
    db.prepare('UPDATE classes SET department_id = ? WHERE id = ?').run(guessDepartment(c.archived_name || c.name), c.id);
    db.prepare("UPDATE memberships SET leader = 1 WHERE class_id = ? AND role = 'teacher'").run(c.id);
    db.prepare("INSERT OR IGNORE INTO teacher_subjects (user_id, class_id, fach) SELECT user_id, class_id, ? FROM memberships WHERE class_id = ? AND role = 'teacher'").run(ALLE, c.id);
  }
});

const departmentsOf = (user) =>
  user.role === 'admin'
    ? db.prepare('SELECT id, name FROM departments ORDER BY name').all()
    : user.role === 'teacher'
      ? db.prepare('SELECT d.id, d.name FROM departments d JOIN department_leaders l ON l.department_id = d.id WHERE l.user_id = ? ORDER BY d.name').all(user.id)
      : [];

// ---------- Rechte in einer Klasse ----------
const teacherRow = (userId, classId) => db.prepare("SELECT leader FROM memberships WHERE user_id = ? AND class_id = ? AND role = 'teacher'").get(userId, classId);

// Admin oder Leitung des Fachbereichs: darf auch Klassenleitungen festlegen
function leadsDepartment(user, classId) {
  if (user.role === 'admin') return true;
  if (user.role !== 'teacher') return false;
  return !!db.prepare('SELECT 1 FROM classes c JOIN department_leaders l ON l.department_id = c.department_id WHERE c.id = ? AND l.user_id = ?').get(classId, user.id);
}
// … oder Klassenleitung: sieht alle Fächer der Klasse, verwaltet Schüler, legt Lehrkräfte fest
const leadsClass = (user, classId) => leadsDepartment(user, classId) || (user.role === 'teacher' && !!teacherRow(user.id, classId)?.leader);
// … oder Lehrkraft in der Klasse: gemeinsame Werkzeuge der Klasse (Pinnwand, Timer, gemeinsame Seiten), Blätter nur im eigenen Fach
const teachesClass = (user, classId) => leadsClass(user, classId) || (user.role === 'teacher' && !!teacherRow(user.id, classId));

const subjectsOf = (userId, classId) => db.prepare('SELECT fach FROM teacher_subjects WHERE user_id = ? AND class_id = ? ORDER BY fach').all(userId, classId).map((r) => r.fach);

// fach: Name; '' = gehört der ganzen Klasse; null = noch keinem Fach zugeordnet (nur Leitungen und „alle Fächer“)
function mayFach(user, classId, fach) {
  if (leadsClass(user, classId)) return true;
  if (!teachesClass(user, classId)) return false;
  if (fach === '') return true;
  const own = subjectsOf(user.id, classId);
  return own.includes(ALLE) || (fach != null && own.includes(fach));
}

// Alle Klassen, die der Benutzer sieht, mit seiner Rolle darin
function classesOf(user) {
  if (user.role === 'admin') return db.prepare("SELECT c.*, 'teacher' AS my_role FROM classes c ORDER BY c.name").all();
  return db
    .prepare(
      `SELECT c.*, CASE WHEN l.user_id IS NOT NULL THEN 'teacher' ELSE m.role END AS my_role FROM classes c
       LEFT JOIN memberships m ON m.class_id = c.id AND m.user_id = @id
       LEFT JOIN department_leaders l ON l.department_id = c.department_id AND l.user_id = @id AND @teacher = 1
       WHERE m.user_id IS NOT NULL OR l.user_id IS NOT NULL ORDER BY c.name`
    )
    .all({ id: user.id, teacher: user.role === 'teacher' ? 1 : 0 })
    // Nach einem Klassenwechsel: die frühere Klasse steht beim Schüler im Archiv, solange dort noch etwas von ihm liegt
    .concat(user.role !== 'student' ? [] : db.prepare(`SELECT c.*, 1 AS archived, 1 AS frueher, 'student' AS my_role FROM fruehere_klassen f JOIN classes c ON c.id = f.class_id WHERE f.user_id = @id AND (
      EXISTS (SELECT 1 FROM copies k JOIN sheets s ON s.id = k.sheet_id WHERE k.student_id = @id AND s.class_id = c.id)
      OR EXISTS (SELECT 1 FROM boards b WHERE b.owner_id = @id AND b.class_id = c.id)
      OR EXISTS (SELECT 1 FROM job_members m JOIN jobs j ON j.id = m.job_id WHERE m.user_id = @id AND j.class_id = c.id)) ORDER BY c.name`).all({ id: user.id }));
}

// ---------- Fach eines Blatts (SQL, s = Alias von sheets) ----------
const KEY = (c) => `COALESCE(NULLIF(${c}.fach, ''), ${c}.title)`;
const fachSql = (s = 's') => `COALESCE(NULLIF(${s}.fach, ''),
  (SELECT ${KEY('tcx')} FROM topic_columns tcx JOIN sections sfx ON sfx.id = ${s}.section_id
     WHERE tcx.class_id = ${s}.class_id AND (sfx.folder = tcx.folder OR substr(sfx.folder, 1, length(tcx.folder) + 1) = tcx.folder || '/') LIMIT 1),
  (SELECT '' FROM sections sgx WHERE sgx.id = ${s}.section_id AND (sgx.folder = '' OR (sgx.area = 'lehrer' AND lower(ltrim(sgx.folder, '0123456789_- ')) LIKE 'lehrer%'))))`;
const subjectSql = (userId, s) => `EXISTS (SELECT 1 FROM teacher_subjects tsx WHERE tsx.user_id = ${Number(userId)} AND tsx.class_id = ${s}.class_id AND (tsx.fach = '${ALLE}' OR tsx.fach = ${fachSql(s)}))`;

// Blätter, die der Benutzer als Lehrkraft sehen darf
function sichtSql(user, s = 's') {
  if (user.role === 'admin') return '1';
  if (user.role !== 'teacher') return '0';
  const u = Number(user.id);
  return `(EXISTS (SELECT 1 FROM memberships mx WHERE mx.user_id = ${u} AND mx.class_id = ${s}.class_id AND mx.role = 'teacher' AND mx.leader = 1)
    OR EXISTS (SELECT 1 FROM classes cx JOIN department_leaders lx ON lx.department_id = cx.department_id WHERE cx.id = ${s}.class_id AND lx.user_id = ${u})
    OR ${subjectSql(u, s)}
    OR (${fachSql(s)} = '' AND EXISTS (SELECT 1 FROM memberships mx WHERE mx.user_id = ${u} AND mx.class_id = ${s}.class_id AND mx.role = 'teacher')))`;
}
// Blätter, die der Benutzer korrigieren muss: nur in den eigenen Fächern, auch als Admin oder Leitung
const pflichtSql = (user, s = 's') => subjectSql(user.id, s);
// Blätter, für die niemand eingetragen ist
const ohneLehrkraftSql = (s = 's') => `NOT EXISTS (SELECT 1 FROM teacher_subjects tsx WHERE tsx.class_id = ${s}.class_id AND (tsx.fach = '${ALLE}' OR tsx.fach = ${fachSql(s)}))`;

// Darf der Benutzer dieses Blatt als Lehrkraft öffnen? Eigene Seiten der Schüler sehen nur die Leitungen.
function teachesSheet(user, sheetId) {
  const s = db.prepare(`SELECT s.class_id, sec.area, ${fachSql('s')} AS fach FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.id = ?`).get(Number(sheetId));
  if (!s) return false;
  return s.area === 'eigene' ? leadsClass(user, s.class_id) : mayFach(user, s.class_id, s.fach);
}

// Fach eines Ordners im Lernportfolio (Aufträge)
function fachOfFolder(classId, folder) {
  if (!folder) return '';
  const top = String(folder).split('/')[0];
  return db.prepare(`SELECT ${KEY('c')} AS k FROM topic_columns c WHERE c.class_id = ? AND c.folder = ?`).get(classId, top)?.k ?? null;
}
const mayFolder = (user, classId, folder) => mayFach(user, classId, fachOfFolder(classId, folder));

// Wer bekommt den Hinweis „Fach ohne Lehrkraft“? Die Klassenleitung, sonst die Fachbereichsleitung, sonst der Admin.
function hintClasses(user) {
  if (user.role === 'student') return [];
  return classesOf(user)
    .filter((c) => {
      if (c.archived || staff.isStaffName(c.name)) return false;
      if (teacherRow(user.id, c.id)?.leader) return true;
      if (db.prepare("SELECT 1 FROM memberships WHERE class_id = ? AND role = 'teacher' AND leader = 1").get(c.id)) return false;
      const heads = db.prepare('SELECT user_id FROM department_leaders WHERE department_id = ?').all(c.department_id ?? -1).map((r) => r.user_id);
      return heads.length ? heads.includes(user.id) : user.role === 'admin';
    })
    .map((c) => c.id);
}

// ---------- Fächer ----------
const columnKeys = (classId) => [...new Set(db.prepare(`SELECT ${KEY('c')} AS k FROM topic_columns c WHERE c.class_id = ? ORDER BY c.sort, c.id`).all(classId).map((r) => r.k))];
// Fächer der Klasse mit ihren Lernfeldern. Spalten ohne Überschrift (Deutsch, Mathematik …) sind selbst das Fach und haben keine.
function faecherMitLernfeldern(classId) {
  const out = new Map();
  for (const c of db.prepare('SELECT fach, title, folder FROM topic_columns WHERE class_id = ? ORDER BY sort, id').all(classId)) {
    const fach = c.fach || c.title;
    if (!out.has(fach)) out.set(fach, []);
    if (c.fach) out.get(fach).push({ folder: c.folder, title: c.title });
  }
  return [...out].map(([fach, lernfelder]) => ({ fach, lernfelder }));
}
// Ordner einer Spalte heißt anders: gewählte Lernfelder der Prüfungen mitnehmen
const renameLernfeld = (classId, from, to) => from !== to && db.prepare('UPDATE sheets SET lernfeld = ? WHERE class_id = ? AND lernfeld = ?').run(to, classId, from);
// Spalten, in denen der Benutzer ankreuzen darf (null = alle)
function ownColumns(user, classId) {
  if (leadsClass(user, classId)) return null;
  const own = subjectsOf(user.id, classId);
  if (own.includes(ALLE)) return null;
  return new Set(db.prepare(`SELECT c.id, ${KEY('c')} AS k FROM topic_columns c WHERE c.class_id = ?`).all(classId).filter((c) => own.includes(c.k)).map((c) => c.id));
}
// Fach heißt anders: Wer es unterrichtet, behält es. Gibt es den alten Namen noch in einer anderen Spalte, bleibt alles.
function renameFach(classId, from, to) {
  if (from === to || columnKeys(classId).includes(from)) return;
  db.prepare('UPDATE OR IGNORE teacher_subjects SET fach = ? WHERE class_id = ? AND fach = ?').run(to, classId, from);
  db.prepare('DELETE FROM teacher_subjects WHERE class_id = ? AND fach = ?').run(classId, from);
  db.prepare('UPDATE sheets SET fach = ? WHERE class_id = ? AND fach = ?').run(to, classId, from);
}

// ---------- Festlegen ----------
// Lehrkraft in der Klasse eintragen oder ändern; nicht genannte Angaben bleiben, wie sie sind
function setTeacher(classId, userId, { leader, subjects } = {}) {
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO memberships (user_id, class_id, role) VALUES (?, ?, 'teacher')").run(userId, classId);
    if (leader !== undefined) db.prepare("UPDATE memberships SET leader = ? WHERE user_id = ? AND class_id = ? AND role = 'teacher'").run(leader ? 1 : 0, userId, classId);
    if (subjects !== undefined) {
      db.prepare('DELETE FROM teacher_subjects WHERE user_id = ? AND class_id = ?').run(userId, classId);
      for (const f of subjects.includes(ALLE) ? [ALLE] : subjects) db.prepare('INSERT OR IGNORE INTO teacher_subjects (user_id, class_id, fach) VALUES (?, ?, ?)').run(userId, classId, f);
    }
  })();
}

const people = (sql, ...args) => db.prepare(sql).all(...args).map((r) => ({ id: r.id, name: r.name }));
const headsOf = (departmentId) =>
  people('SELECT u.id, u.display_name AS name FROM department_leaders l JOIN users u ON u.id = l.user_id WHERE l.department_id = ? AND u.active = 1 ORDER BY u.display_name', departmentId ?? -1);

function register(api, auth) {
  const load = (req, res, may, msg) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    if (!cls || !teachesClass(req.user, cls.id)) return void bad(res, 404, 'Klasse nicht gefunden.');
    if (staff.isStaffName(cls.name)) return void bad(res, 400, 'In der Lehrerklasse sind alle Lehrkräfte Teilnehmende.');
    if (may && !may(req.user, cls.id)) return void bad(res, 403, msg);
    return cls;
  };
  const isTeacher = (id) => db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('teacher', 'admin') AND active = 1").get(Number(id));

  // ---------- Lehrkräfte einer Klasse ----------
  function classView(user, cls) {
    if (!cls.archived) require('./themen').ensureFor(cls);
    const rows = db
      .prepare("SELECT u.id, u.display_name AS name, u.username, m.leader FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'teacher' ORDER BY m.leader DESC, u.display_name")
      .all(cls.id)
      .map((r) => ({ ...r, leader: !!r.leader, faecher: subjectsOf(r.id, cls.id) }));
    const taken = new Set(rows.flatMap((r) => r.faecher));
    const faecher = columnKeys(cls.id);
    const lead = leadsClass(user, cls.id);
    return {
      faecher,
      lehrkraefte: rows,
      ohneLehrkraft: taken.has(ALLE) ? [] : faecher.filter((f) => !taken.has(f)),
      fachbereich: db.prepare('SELECT id, name FROM departments WHERE id = ?').get(cls.department_id ?? -1) || null,
      fachbereichsleitung: headsOf(cls.department_id),
      darf: { lehrkraefte: lead && !cls.archived, klassenleitung: leadsDepartment(user, cls.id) && !cls.archived },
      auswahl: lead ? people("SELECT id, display_name AS name FROM users WHERE role IN ('teacher', 'admin') AND active = 1 ORDER BY display_name") : [],
    };
  }
  api.get('/classes/:id/lehrkraefte', auth.requireTeacher, (req, res) => {
    const cls = load(req, res);
    if (cls) res.json(classView(req.user, cls));
  });

  api.put('/classes/:id/lehrkraefte/:userId', auth.requireTeacher, (req, res) => {
    const cls = load(req, res, leadsClass, 'Lehrkräfte legt die Klassenleitung fest.');
    if (!cls) return;
    if (cls.archived) return bad(res, 409, 'Die Klasse ist im Archiv – nur lesen.');
    const u = isTeacher(req.params.userId);
    if (!u) return bad(res, 404, 'Lehrkraft nicht gefunden.');
    if (db.prepare("SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ? AND role != 'teacher'").get(u.id, cls.id)) return bad(res, 409, 'Dieses Konto ist in der Klasse schon Schüler.');
    const { leader, faecher } = req.body || {};
    const now = !!teacherRow(u.id, cls.id)?.leader;
    if (leader !== undefined && !!leader !== now && !leadsDepartment(req.user, cls.id)) return bad(res, 403, 'Klassenleitungen legt die Fachbereichsleitung oder der Admin fest.');
    if (faecher !== undefined) {
      const known = new Set([ALLE, ...classView(req.user, cls).faecher, ...subjectsOf(u.id, cls.id)]);
      if (!Array.isArray(faecher) || !faecher.every((f) => known.has(f))) return bad(res, 400, 'Dieses Fach gibt es in der Klasse nicht.');
    }
    setTeacher(cls.id, u.id, { leader, subjects: faecher });
    require('./protokoll').merken(req.user, 'rechte', `${cls.name}: ${[leader !== undefined ? (leader ? 'Klassenleitung' : 'keine Klassenleitung') : '', faecher !== undefined ? `Fächer: ${faecher.includes(ALLE) ? 'alle' : faecher.join(', ') || 'keine'}` : ''].filter(Boolean).join(', ') || 'als Lehrkraft eingetragen'}`, u.id);
    res.json(classView(req.user, cls));
  });

  // Prüfung im Ordner „Prüfungen“: Fach wählen (Leitungen)
  api.put('/exams/:id/fach', auth.requireTeacher, (req, res) => {
    const s = db.prepare("SELECT s.* FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.id = ? AND sec.area = 'pruefung'").get(Number(req.params.id));
    if (!s || !teachesSheet(req.user, s.id)) return bad(res, 404, 'Prüfung nicht gefunden.');
    if (!leadsClass(req.user, s.class_id)) return bad(res, 403, 'Das Fach einer Prüfung legt die Klassenleitung fest.');
    const fach = String(req.body?.fach || '');
    if (fach && !columnKeys(s.class_id).includes(fach)) return bad(res, 400, 'Dieses Fach gibt es in der Klasse nicht.');
    db.prepare('UPDATE sheets SET fach = ? WHERE id = ?').run(fach || null, s.id);
    res.json({ ok: true, fach: fach || null });
  });

  // ---------- Fachbereiche und Übersicht (Admin) ----------
  function overview() {
    const classes = db.prepare('SELECT id, name, department_id AS fachbereich FROM classes WHERE archived = 0 ORDER BY name COLLATE NOCASE').all().filter((c) => !staff.isStaffName(c.name));
    const members = db.prepare("SELECT user_id, class_id, leader FROM memberships WHERE role = 'teacher'").all();
    return {
      fachbereiche: db.prepare('SELECT id, name FROM departments ORDER BY name').all().map((d) => ({ ...d, fest: isFixed(d.name), leitung: headsOf(d.id) })),
      klassen: classes,
      lehrkraefte: db
        .prepare("SELECT id, username, display_name AS name, role FROM users WHERE role IN ('teacher', 'admin') AND active = 1 ORDER BY display_name")
        .all()
        .filter((u) => u.username.toLowerCase() !== cfg.ADMIN_USER.toLowerCase())
        .map((u) => ({
          id: u.id,
          name: u.name,
          admin: u.role === 'admin',
          klassen: classes
            .map((c) => ({ c, m: members.find((m) => m.user_id === u.id && m.class_id === c.id) }))
            .filter((x) => x.m)
            .map(({ c, m }) => ({ id: c.id, name: c.name, leader: !!m.leader, faecher: subjectsOf(u.id, c.id) })),
        })),
    };
  }
  const nameOf = (req) => String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const taken = (name, id = 0) => db.prepare('SELECT 1 FROM departments WHERE name = ? AND id != ?').get(name, id);

  api.get('/fachbereiche', auth.requireAdmin, (_req, res) => res.json(overview()));
  api.post('/fachbereiche', auth.requireAdmin, (req, res) => {
    const name = nameOf(req);
    if (!name) return bad(res, 400, 'Bitte einen Namen angeben.');
    if (taken(name)) return bad(res, 400, 'Diesen Fachbereich gibt es schon.');
    db.prepare('INSERT INTO departments (name) VALUES (?)').run(name);
    res.json(overview());
  });
  api.put('/fachbereiche/:id', auth.requireAdmin, (req, res) => {
    const d = db.prepare('SELECT * FROM departments WHERE id = ?').get(Number(req.params.id));
    if (!d) return bad(res, 404, 'Fachbereich nicht gefunden.');
    const { leitung } = req.body || {};
    if (leitung !== undefined && (!Array.isArray(leitung) || !leitung.every(isTeacher))) return bad(res, 400, 'Lehrkraft nicht gefunden.');
    const name = req.body?.name === undefined ? d.name : nameOf(req);
    if (!name) return bad(res, 400, 'Bitte einen Namen angeben.');
    if (name !== d.name && isFixed(d.name)) return bad(res, 409, 'Dieser Fachbereich ist vorgegeben und behält seinen Namen.');
    if (taken(name, d.id)) return bad(res, 400, 'Diesen Fachbereich gibt es schon.');
    db.transaction(() => {
      db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(name, d.id);
      if (leitung === undefined) return;
      const vorher = new Set(db.prepare('SELECT user_id FROM department_leaders WHERE department_id = ?').pluck().all(d.id));
      const jetzt = new Set(leitung.map(Number));
      const { merken } = require('./protokoll');
      for (const id of jetzt) if (!vorher.has(id)) merken(req.user, 'rechte', `Leitung im Fachbereich ${name} vergeben`, id);
      for (const id of vorher) if (!jetzt.has(id)) merken(req.user, 'rechte', `Leitung im Fachbereich ${name} entzogen`, id);
      db.prepare('DELETE FROM department_leaders WHERE department_id = ?').run(d.id);
      for (const id of leitung) db.prepare('INSERT OR IGNORE INTO department_leaders (department_id, user_id) VALUES (?, ?)').run(d.id, Number(id));
    })();
    res.json(overview());
  });
  api.delete('/fachbereiche/:id', auth.requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (isFixed(db.prepare('SELECT name FROM departments WHERE id = ?').get(id)?.name)) return bad(res, 409, 'Dieser Fachbereich ist vorgegeben und lässt sich nicht löschen.');
    if (db.prepare('SELECT 1 FROM classes WHERE department_id = ? AND archived = 0').get(id)) return bad(res, 409, 'Zu diesem Fachbereich gehören noch Klassen.');
    db.prepare('DELETE FROM departments WHERE id = ?').run(id);
    res.json(overview());
  });
  api.put('/classes/:id/fachbereich', auth.requireAdmin, (req, res) => {
    const cls = load(req, res);
    if (!cls) return;
    const id = req.body?.fachbereich ? Number(req.body.fachbereich) : null;
    if (id && !db.prepare('SELECT 1 FROM departments WHERE id = ?').get(id)) return bad(res, 404, 'Fachbereich nicht gefunden.');
    db.prepare('UPDATE classes SET department_id = ? WHERE id = ?').run(id, cls.id);
    res.json(overview());
  });
}

module.exports = {
  ALLE, FACHBEREICHE, register, guessDepartment, departmentsOf, leadsDepartment, leadsClass, teachesClass, teachesSheet, subjectsOf, mayFach, mayFolder, fachOfFolder,
  classesOf, fachSql, sichtSql, pflichtSql, ohneLehrkraftSql, hintClasses, columnKeys, faecherMitLernfeldern, ownColumns, renameFach, renameLernfeld, setTeacher,
};
