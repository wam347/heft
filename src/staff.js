// Lehrerklasse: eine Klasse (Standard „Lehrer“) als gemeinsamer Bereich nur für Lehrkräfte.
// Alle Lehrerkonten sind dort automatisch Teilnehmende: Sie bekommen die Blätter, spielen Webapps,
// teilen Seiten und nutzen den Zusammenarbeitsbereich. Verwaltet wird die Klasse vom Admin.
const cfg = require('./config');
const db = require('./db');

function staffClass() {
  if (!cfg.LEHRER_KLASSE) return null;
  return db.prepare('SELECT * FROM classes WHERE lower(name) = lower(?)').get(cfg.LEHRER_KLASSE) || null;
}

function isStaffName(name) {
  return !!cfg.LEHRER_KLASSE && String(name || '').trim().toLowerCase() === cfg.LEHRER_KLASSE.toLowerCase();
}

// Fehlende Lehrkräfte aufnehmen; aus der Klasse wird niemand automatisch entfernt.
function syncStaff() {
  const cls = staffClass();
  if (!cls) return 0;
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO memberships (user_id, class_id, role)
       SELECT id, ?, 'student' FROM users
       WHERE role IN ('teacher', 'admin') AND active = 1 AND lower(username) != lower(?)`
    )
    .run(cls.id, cfg.ADMIN_USER);
  // wer die Klasse als Lehrkraft angelegt hat, wird ebenfalls Teilnehmender (Verwaltung: Admin)
  const u = db
    .prepare(
      `UPDATE memberships SET role = 'student' WHERE class_id = ? AND role = 'teacher'
       AND user_id IN (SELECT id FROM users WHERE role = 'teacher')`
    )
    .run(cls.id);
  const changed = r.changes + u.changes;
  if (changed) require('./sync').distributeToClass(cls.id);
  return changed;
}

module.exports = { staffClass, isStaffName, syncStaff };
