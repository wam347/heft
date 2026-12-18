// Anmeldung, Sitzungen und Zugriffsrechte.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');
const cfg = require('./config');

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

function login(req, res) {
  const { username = '', password = '' } = req.body || {};
  const key = `${String(username).toLowerCase()}|${req.ip}`;
  if (tooManyFailures(key)) {
    return res.status(429).json({ error: 'Zu viele Fehlversuche. Bitte 15 Minuten warten.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username).trim());
  if (!user || !bcrypt.compareSync(String(password), user.pw_hash)) {
    noteFailure(key);
    return res.status(401).json({ error: 'Benutzername oder Passwort falsch.' });
  }
  failures.delete(key);
  const { token, expires } = createSession(user.id);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cfg.COOKIE_SECURE,
    expires: new Date(expires),
  });
  res.json({ user: publicUser(user) });
}

function logout(req, res) {
  const token = req.cookies && req.cookies[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(COOKIE);
  res.json({ ok: true });
}

function publicUser(u) {
  return { id: u.id, username: u.username, displayName: u.display_name, role: u.role };
}

// Middleware: hängt req.user an, wenn eine gültige Sitzung besteht.
function loadUser(req, _res, next) {
  const token = req.cookies && req.cookies[COOKIE];
  if (token) {
    const row = db
      .prepare(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`
      )
      .get(token, new Date().toISOString());
    if (row) req.user = row;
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

// Darf der Benutzer die Klasse als Lehrkraft verwalten?
function teachesClass(user, classId) {
  if (user.role === 'admin') return true;
  if (user.role !== 'teacher') return false;
  return !!db
    .prepare("SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ? AND role = 'teacher'")
    .get(user.id, classId);
}

function memberOfClass(user, classId) {
  if (user.role === 'admin') return true;
  return !!db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ?').get(user.id, classId);
}

// Zugriff auf eine Schülerkopie: der Schüler selbst oder eine Lehrkraft der Klasse.
function copyAccess(user, copyId) {
  const copy = db
    .prepare(
      `SELECT c.*, s.class_id, s.kind AS sheet_kind, s.owner_id
       FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE c.id = ?`
    )
    .get(copyId);
  if (!copy) return { copy: null, role: null };
  if (copy.student_id === user.id) return { copy, role: 'student' };
  if (teachesClass(user, copy.class_id)) return { copy, role: 'teacher' };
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
  loadUser,
  requireUser,
  requireTeacher,
  requireAdmin,
  teachesClass,
  memberOfClass,
  copyAccess,
  publicUser,
  ensureAdmin,
};
