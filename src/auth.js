// Anmeldung, Sitzungen und Zugriffsrechte.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');
const cfg = require('./config');
const { lldapLogin } = require('./lldap');
const rollen = require('./rollen');

const COOKIE = 'heft_session';

function hashPassword(pw) {
  return bcrypt.hashSync(pw, 10);
}

function randomPassword() {
  // gut lesbar: keine 0/O, 1/l/I
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  const bytes = crypto.randomBytes(8);
  for (let i = 0; i < 8; i++) s += chars[bytes[i] % chars.length];
  return s.slice(0, 4) + '-' + s.slice(4);
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + cfg.SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  return { token, expires };
}

// Einfache Sperre gegen Passwort-Raten: 10 Fehlversuche je Benutzer/IP in 15 Minuten.
const failures = new Map();
function tooManyFailures(key) {
  const now = Date.now();
  const list = (failures.get(key) || []).filter((t) => now - t < 15 * 60e3);
  failures.set(key, list);
  return list.length >= 10;
}
function noteFailure(key) {
  const list = failures.get(key) || [];
  list.push(Date.now());
  failures.set(key, list);
}

// Heft-Klassen, deren Name zu einer LLDAP-Gruppe passt (ohne Leerzeichen, Groß-/Kleinschreibung egal)
const norm = (x) => String(x).toLowerCase().replace(/\s+/g, '');
function classesForGroups(groups) {
  const wanted = new Set(groups.map(norm));
  return db.prepare('SELECT id, name FROM classes').all().filter((c) => wanted.has(norm(c.name))).map((c) => c.id);
}

async function login(req, res) {
  const { username = '', password = '' } = req.body || {};
  const name = String(username).trim();
  const key = `${name.toLowerCase()}|${req.ip}`;
  if (tooManyFailures(key)) {
    return res.status(429).json({ error: 'Zu viele Fehlversuche. Bitte 15 Minuten warten.' });
  }
  const fail = (code = 401, error = 'Benutzername oder Passwort falsch.') => {
    noteFailure(key);
    return res.status(code).json({ error });
  };
  let user = db.prepare('SELECT * FROM users WHERE username = ?').get(name);

  // Lehrkräfte über LLDAP; das Admin-Konto bleibt immer lokal (Notfallzugang)
  if (cfg.LLDAP_URL && name.toLowerCase() !== cfg.ADMIN_USER.toLowerCase()) {
    const l = await lldapLogin(name, String(password));
    if (l.ok) {
      if (!l.groups.includes(cfg.LLDAP_GROUP)) {
        // Schüler: LLDAP-Gruppe mit dem Namen einer Heft-Klasse (z. B. „tai11“ → Klasse „TAI11“)
        const classIds = classesForGroups(l.groups);
        if (!classIds.length) {
          if (user && !user.ldap) return localLogin();
          return fail(403, 'Dein Konto gehört zu keiner Klasse in JBS. Bitte die Lehrkraft fragen.');
        }
        if (user && user.role !== 'student') return fail(409, `„${name}“ ist in JBS ein Lehrerkonto. Bitte den Admin fragen.`);
        if (!user) {
          const id = db
            .prepare("INSERT INTO users (username, display_name, role, pw_hash, ldap) VALUES (?, ?, 'student', 'ldap', 1)")
            .run(l.user.toLowerCase(), (l.name || l.user).slice(0, 80)).lastInsertRowid;
          user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
        } else {
          db.prepare("UPDATE users SET ldap = 1, pw_hash = 'ldap', active = 1 WHERE id = ?").run(user.id);
          if (l.name && user.display_name === user.username) db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(l.name.slice(0, 80), user.id);
          user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
        }
        // in fehlende Klassen aufnehmen und Blätter verteilen (aus Klassen wird niemand automatisch entfernt)
        const sync = require('./sync');
        for (const cid of classIds) {
          // Im Heft in eine andere Klasse gewechselt, die Gruppe in LLDAP ist noch die alte: nicht wieder aufnehmen
          if (db.prepare("SELECT 1 FROM fruehere_klassen f WHERE f.user_id = ? AND f.class_id = ? AND EXISTS (SELECT 1 FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = f.user_id AND c.archived = 0)").get(user.id, cid)) continue;
          const added = db.prepare("INSERT OR IGNORE INTO memberships (user_id, class_id, role) VALUES (?, ?, 'student')").run(user.id, cid).changes;
          if (added) sync.distributeToClass(cid);
        }
        return startSession();
      }
      if (user && user.role === 'student') return fail(409, `„${name}“ ist in JBS ein Schülerkonto. Bitte den Admin fragen.`);
      const role = cfg.LLDAP_ADMIN_GROUP && l.groups.includes(cfg.LLDAP_ADMIN_GROUP) ? 'admin' : null;
      if (!user) {
        const id = db
          .prepare("INSERT INTO users (username, display_name, role, pw_hash, ldap) VALUES (?, ?, ?, 'ldap', 1)")
          .run(l.user.toLowerCase(), (l.name || l.user).slice(0, 80), role || 'teacher').lastInsertRowid;
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      } else {
        // vorhandenes lokales Lehrerkonto wird übernommen (Klassen bleiben erhalten)
        db.prepare("UPDATE users SET ldap = 1, pw_hash = 'ldap', active = 1 WHERE id = ?").run(user.id);
        if (cfg.LLDAP_ADMIN_GROUP) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role || 'teacher', user.id);
        if (l.name && user.display_name === user.username) db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(l.name.slice(0, 80), user.id);
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      }
      return startSession();
    }
    if (user?.ldap) {
      return l.reason === 'offline'
        ? res.status(503).json({ error: 'Die zentrale Anmeldung (LLDAP) ist gerade nicht erreichbar. Bitte später erneut versuchen.' })
        : fail();
    }
  }
  return localLogin();

  function localLogin() {
    if (!user || !user.active || user.ldap || !bcrypt.compareSync(String(password), user.pw_hash)) return fail();
    return startSession();
  }
  function startSession() {
    failures.delete(key);
    if (user.role !== 'student') require('./staff').syncStaff();
    const { token, expires } = createSession(user.id);
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: cfg.COOKIE_SECURE,
      expires: new Date(expires),
    });
    res.json({ user: publicUser(user) });
  }
}

function logout(req, res) {
  const token = req.cookies && req.cookies[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(COOKIE);
  res.json({ ok: true });
}

function publicUser(u) {
  return { id: u.id, username: u.username, displayName: u.display_name, role: u.role, ldap: !!u.ldap, ...(mustChange(u) ? { mustChangePassword: true } : {}), fachbereiche: rollen.departmentsOf(u) };
}

// Startpasswort „lehrer“ steht öffentlich in der Anleitung: Der Admin muss es ändern, bevor irgendetwas anderes geht.
const START_PASSWORD = 'lehrer';
const mustChange = (u) => u.role === 'admin' && !u.ldap && !u.pw_changed && cfg.ADMIN_PASSWORD === START_PASSWORD && u.username.toLowerCase() === cfg.ADMIN_USER.toLowerCase();
const FREE_PATHS = new Set(['/api/me', '/api/me/password', '/api/login', '/api/logout']);

// Alle Sitzungen eines Benutzers beenden, auch offene Live-Verbindungen (Präsentation, Chat-Hinweise, gemeinsame Seiten)
const open = new Map(); // Benutzer → laufende Antworten
function endSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  for (const res of open.get(userId) || []) res.destroy();
}
function track(userId, res) {
  if (!open.has(userId)) open.set(userId, new Set());
  const set = open.get(userId);
  set.add(res);
  res.on('close', () => {
    set.delete(res);
    if (!set.size && open.get(userId) === set) open.delete(userId);
  });
}

// Middleware: hängt req.user an, wenn eine gültige Sitzung besteht.
function loadUser(req, res, next) {
  const token = req.cookies && req.cookies[COOKIE];
  if (token) {
    const row = db
      .prepare(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`
      )
      .get(token, new Date().toISOString());
    if (row) {
      req.user = row;
      if (/\/events$/.test(req.path)) track(row.id, res);
      if (row.role === 'student') require('./auftrag').markSeen(row);
      if (mustChange(row) && req.path.toLowerCase().startsWith('/api/') && !FREE_PATHS.has(req.path)) {
        return res.status(403).json({ error: 'Bitte zuerst das Startpasswort ändern.', mustChangePassword: true });
      }
    }
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Bitte anmelden.' });
  next();
}

function requireTeacher(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Bitte anmelden.' });
  if (req.user.role === 'student') return res.status(403).json({ error: 'Nur für Lehrkräfte.' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Bitte anmelden.' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Nur für Administratoren.' });
  next();
}

// Rollen und Fächer: siehe rollen.js. teachesClass reicht nur für gemeinsame Werkzeuge der Klasse;
// für Blätter und Abgaben gilt teachesSheet, für die Verwaltung der Klasse leadsClass.
const { teachesClass, teachesSheet, leadsClass } = rollen;

function memberOfClass(user, classId) {
  return teachesClass(user, classId) || !!db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ?').get(user.id, classId);
}

// Hat die Klasse gewechselt: liest seine Sachen in der früheren Klasse weiter, sonst nichts
const warInKlasse = (user, classId) => user.role === 'student' && !!db.prepare('SELECT 1 FROM fruehere_klassen WHERE user_id = ? AND class_id = ?').get(user.id, classId);

// Zugriff auf eine Schülerkopie: der Schüler selbst oder eine Lehrkraft, die das Fach sehen darf.
function copyAccess(user, copyId) {
  const copy = db
    .prepare(
      `SELECT c.*, s.class_id, s.kind AS sheet_kind, s.owner_id, cl.archived
       FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN classes cl ON cl.id = s.class_id WHERE c.id = ?`
    )
    .get(copyId);
  if (!copy) return { copy: null, role: null };
  if (copy.student_id === user.id) {
    if (warInKlasse(user, copy.class_id)) copy.archived = 1;
    const blocked = require('./exams').studentBlock(copy);
    if (blocked) return { copy: null, role: null, blocked };
    return { copy, role: 'student' };
  }
  if (teachesSheet(user, copy.sheet_id)) return { copy, role: 'teacher' };
  return { copy: null, role: null };
}

function ensureAdmin() {
  const pw = cfg.ADMIN_PASSWORD;
  const admin = db.prepare("SELECT * FROM users WHERE username = ? AND role = 'admin'").get(cfg.ADMIN_USER);
  if (admin) {
    // Solange der Admin sein Passwort nie selbst geändert hat, gilt bei jedem Start das Startpasswort.
    if (!admin.pw_changed && !bcrypt.compareSync(pw, admin.pw_hash)) {
      db.prepare('UPDATE users SET pw_hash = ?, active = 1 WHERE id = ?').run(hashPassword(pw), admin.id);
      console.log(` Admin-Passwort von "${cfg.ADMIN_USER}" auf das Startpasswort zurückgesetzt.`);
    }
    return;
  }
  db.prepare(
    "INSERT INTO users (username, display_name, role, pw_hash) VALUES (?, 'Administrator', 'admin', ?)"
  ).run(cfg.ADMIN_USER, hashPassword(pw));
  console.log('================================================');
  console.log(` Erster Start: Admin-Konto "${cfg.ADMIN_USER}" angelegt.`);
  console.log(` Startpasswort: ${pw}   (bitte nach dem ersten Login ändern)`);
  console.log('================================================');
}

module.exports = {
  hashPassword,
  randomPassword,
  login,
  logout,
  endSessions,
  mustChange,
  loadUser,
  requireUser,
  requireTeacher,
  requireAdmin,
  teachesClass,
  teachesSheet,
  leadsClass,
  memberOfClass,
  warInKlasse,
  copyAccess,
  publicUser,
  ensureAdmin,
};
