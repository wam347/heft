// SQLite-Datenbank mit dem Datenmodell aus dem Konzept (vereinfacht für den Prototyp).
const fs = require('fs');
const Database = require('better-sqlite3');
const cfg = require('./config');

fs.mkdirSync(cfg.DATA_DIR, { recursive: true });
fs.mkdirSync(cfg.PDF_DIR, { recursive: true });
fs.mkdirSync(cfg.IMG_DIR, { recursive: true });
fs.mkdirSync(cfg.FILE_DIR, { recursive: true });
fs.mkdirSync(cfg.AUDIO_DIR, { recursive: true });

// Eingespielte Sicherung (vom Admin hochgeladen) vor dem Öffnen an die Stelle der Datenbank setzen
const RESTORE = `${cfg.DB_FILE}.restore`;
if (fs.existsSync(RESTORE)) {
  for (const f of [cfg.DB_FILE, `${cfg.DB_FILE}-wal`, `${cfg.DB_FILE}-shm`]) fs.rmSync(f, { force: true });
  fs.renameSync(RESTORE, cfg.DB_FILE);
  console.log('[sicherung] eingespielte Sicherung übernommen');
}

const db = new Database(cfg.DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','teacher','student')),
  pw_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,           -- entspricht dem Ordnernamen im Material-Repo
  school_year TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS memberships (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('teacher','student')),
  PRIMARY KEY (user_id, class_id)
);

-- area: 'bibliothek' (Arbeitsblätter für alle), 'lehrer' (nur Lehrkräfte), 'eigene' (leere Seiten der Schüler)
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  folder TEXT NOT NULL,
  title TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT 'bibliothek',
  sort TEXT NOT NULL DEFAULT '',
  UNIQUE (class_id, folder)
);

-- kind: 'pdf' (aus dem Repo) oder 'blank' (leere Seite eines Schülers)
CREATE TABLE IF NOT EXISTS sheets (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'pdf',
  path TEXT UNIQUE,
  title TEXT NOT NULL,
  sort TEXT NOT NULL DEFAULT '',
  template TEXT,
  owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  current_version_id INTEGER,
  removed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY,
  sheet_id INTEGER NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  git_commit TEXT,
  pdf_file TEXT NOT NULL,
  pages_json TEXT NOT NULL,            -- [{w,h}] in PDF-Punkten
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS copies (
  id INTEGER PRIMARY KEY,
  sheet_id INTEGER NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version_id INTEGER REFERENCES versions(id),
  status TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen','begonnen','abgegeben','korrigiert')),
  started_at TEXT,
  submitted_at TEXT,
  corrected_at TEXT,
  update_available INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (sheet_id, student_id)
);

-- kind: 'student' (Schülerebene inkl. Notizfläche) oder 'teacher' (Korrektur-Ebene)
CREATE TABLE IF NOT EXISTS layers (
  copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('student','teacher')),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id),
  PRIMARY KEY (copy_id, kind)
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  by_user INTEGER REFERENCES users(id),
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sync_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  level TEXT NOT NULL,
  message TEXT NOT NULL
);
`);

// Nachträgliche Spalten für bestehende Datenbanken
function addColumn(table, column, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
addColumn('users', 'pw_changed', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'ldap', 'INTEGER NOT NULL DEFAULT 0'); // 1 = Passwort wird in LLDAP verwaltet
// Selbstkontrolle: Lösungsfelder je Version, Punkte je Kopie
addColumn('versions', 'fields_json', "TEXT NOT NULL DEFAULT '[]'");
addColumn('versions', 'meta_json', "TEXT NOT NULL DEFAULT '{}'");
addColumn('sheets', 'unlisted', 'INTEGER NOT NULL DEFAULT 0'); // 1 = nicht in der Übersicht (z. B. „_Lernkarten …“: nur im Reiter Lernkarten)
// Präsentieren: Was dürfen Schüler mit dem Tafelbild? (Normalfall: beides erlaubt)
addColumn('sheets', 'no_take', 'INTEGER NOT NULL DEFAULT 0'); // 1 = nicht ins eigene Lernportfolio übernehmen
addColumn('sheets', 'no_pdf', 'INTEGER NOT NULL DEFAULT 0'); // 1 = nicht als PDF speichern
// Selbstkorrektur (normal an) und Abgabepflicht (normal aus), siehe selfcheck.js
addColumn('sheets', 'no_selfcheck', 'INTEGER NOT NULL DEFAULT 0');
addColumn('sheets', 'must_submit', 'INTEGER NOT NULL DEFAULT 0');
addColumn('copies', 'solution_at', 'TEXT'); // Lösung vor der Abgabe selbst angesehen
addColumn('copies', 'score', 'REAL');
addColumn('copies', 'max_score', 'REAL');
addColumn('copies', 'results_json', 'TEXT');
addColumn('copies', 'result_at', 'TEXT');
addColumn('copies', 'kompetenz', 'INTEGER NOT NULL DEFAULT 0'); // Urteil der Lehrkraft: 1 = Kompetenz bestätigt, -1 = zurückgestellt (kompetenzen.js)
addColumn('layers', 'rev', 'INTEGER NOT NULL DEFAULT 0'); // Zähler für den Abgleich (offline, mehrere Geräte)

// Eigene Webapps mit gemeinsamem Schlüssel
db.exec(`
CREATE TABLE IF NOT EXISTS webapps (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  secret TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Gemeinsame Seiten (Zusammenarbeit): eine Ebene, die mehrere gleichzeitig bearbeiten
db.exec(`
CREATE TABLE IF NOT EXISTS boards (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  template TEXT NOT NULL DEFAULT 'kariert',
  version_id INTEGER REFERENCES versions(id),  -- Arbeitsblatt als Hintergrund (Gruppenarbeit)
  in_area INTEGER NOT NULL DEFAULT 0,          -- 1 = Zusammenarbeitsbereich der Klasse
  share_class INTEGER NOT NULL DEFAULT 0,      -- 1 = mit der ganzen Klasse geteilt
  page_count INTEGER NOT NULL DEFAULT 1,
  rev INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS board_shares (
  board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (board_id, user_id)
);
-- kind: s = Strich, t = Textfeld, m = Seiteneinstellung (Notizbreite)
CREATE TABLE IF NOT EXISTS board_items (
  board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  page INTEGER NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (board_id, id)
);
CREATE INDEX IF NOT EXISTS board_items_rev ON board_items (board_id, rev);
`);
// Nach einem Klassenwechsel: Was in der bisherigen Klasse bleibt, liest der Schüler dort weiter (siehe wechsel.js)
db.exec(`
CREATE TABLE IF NOT EXISTS fruehere_klassen (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  seit TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, class_id)
);
-- Wieder Mitglied: dann ist es keine frühere Klasse mehr
CREATE TRIGGER IF NOT EXISTS fruehere_klasse_zurueck AFTER INSERT ON memberships BEGIN
  DELETE FROM fruehere_klassen WHERE user_id = NEW.user_id AND class_id = NEW.class_id;
END;
`);
addColumn('classes', 'sharing_locked', 'INTEGER NOT NULL DEFAULT 0');
// Schuljahreswechsel: alte Klassen bleiben als Archiv (nur lesen)
addColumn('classes', 'archived', 'INTEGER NOT NULL DEFAULT 0');
addColumn('classes', 'archived_at', 'TEXT');
addColumn('classes', 'archived_name', 'TEXT');
// Klasse in den Webapps anlegen (app-klassen.js); app_id = feste, zufällige Kennung, auch nach einer Neuinstallation eindeutig
addColumn('classes', 'in_apps', 'INTEGER NOT NULL DEFAULT 0');
addColumn('classes', 'app_id', 'TEXT');
// Ausbildungsberuf (Deckblatt des Heft-PDFs)
addColumn('classes', 'beruf', 'TEXT');
// 1 = Schüler dürfen zwischen Liste, Pfad und Karte wählen (lernpfad.js)
addColumn('classes', 'lernpfad', 'INTEGER NOT NULL DEFAULT 0');

db.addColumn = addColumn;

addColumn('sheets', 'due_date', 'TEXT'); // Abgabetermin (Zieldatum)

// Einmalige Datenänderungen (laufen genau einmal je Datenbank)
db.exec('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)');
db.once = (key, fn) => {
  if (db.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(key)) return false;
  db.transaction(() => {
    fn();
    db.prepare("INSERT INTO app_meta (key, value) VALUES (?, datetime('now'))").run(key);
  })();
  return true;
};

// Ende des bayerischen Schuljahres: letzter Schultag vor den Sommerferien = letzter Freitag bis einschließlich 31. Juli
// (2027: Fr 30.07.). Ist er schon vorbei, gilt das nächste Schuljahr. Mit SCHULJAHRESENDE=JJJJ-MM-TT fest einstellbar.
db.schoolYearEnd = (now = new Date()) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(process.env.SCHULJAHRESENDE || '') && process.env.SCHULJAHRESENDE >= now.toISOString().slice(0, 10)) return process.env.SCHULJAHRESENDE;
  const lastFriday = (y) => {
    const d = new Date(Date.UTC(y, 6, 31));
    d.setUTCDate(31 - ((d.getUTCDay() + 2) % 7)); // 5 = Freitag
    return d.toISOString().slice(0, 10);
  };
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const end = lastFriday(now.getFullYear());
  return today <= end ? end : lastFriday(now.getFullYear() + 1);
};
// Dez 2026: alle Arbeitsblätter (Bibliothek, PDF/PowerPoint/HTML und Webapps) bekommen einmalig das Schuljahresende
// 30.07.2027 als Zieldatum; die Lehrkraft passt es je Blatt an
db.once('zieldatum-2027-07-30', () => {
  db.prepare(`UPDATE sheets SET due_date = '2027-07-30' WHERE removed = 0 AND kind IN ('pdf', 'webapp')
              AND section_id IN (SELECT id FROM sections WHERE area = 'bibliothek')`).run();
});
module.exports = db;
