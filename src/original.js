// Präsentation im Original in PowerPoint öffnen oder herunterladen (LibreOffice, OpenOffice) – nur Lehrkräfte.
// PowerPoint lädt die Datei selbst und kennt die Anmeldung im Heft nicht. Es bekommt deshalb eine kurzlebige Adresse
// mit Zufallsschlüssel, die nur für diese Datei gilt. Rechte und Sitzung werden bei jedem Laden neu geprüft.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const auth = require('./auth');

const EXT = ['.pptx', '.ppt', '.odp'];
const FIRST_MS = 3 * 60e3; // so lange darf der erste Abruf dauern (Rückfrage des Browsers, Start von PowerPoint)
const AFTER_MS = 60e3; // danach noch so lange, Office lädt oft mehrmals
const keys = new Map(); // Schlüssel -> { sheetId, session, until, used }

const bad = (res, code, msg) => res.status(code).json({ error: msg });

// Datei im Material, wenn diese Lehrkraft sie öffnen darf
function original(user, sheetId) {
  const s = db.prepare("SELECT * FROM sheets WHERE id = ? AND kind = 'pdf' AND removed = 0").get(sheetId);
  if (!s || user.role === 'student' || !auth.teachesSheet(user, s.id) || require('./exams').isExamSheet(s.id)) return null;
  const file = require('./sync').materialFile(s.src);
  return file && EXT.includes(path.extname(file).toLowerCase()) ? file : null;
}

// Name in der Adresse nur aus einfachen Zeichen: Office kommt mit Umlauten und Leerzeichen darin nicht sicher zurecht
function plainName(file) {
  const map = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue' };
  const ext = path.extname(file).toLowerCase();
  const base = path.basename(file, path.extname(file)).normalize('NFC').replace(/[äöüßÄÖÜ]/g, (c) => map[c]).replace(/[^A-Za-z0-9.-]+/g, '_').replace(/^[_.]+|[_.]+$/g, '').slice(0, 80);
  return `${base || 'Praesentation'}${ext}`;
}

function register(api) {
  const forTeacher = (req, res) => {
    const file = original(req.user, Number(req.params.id));
    if (!file || !fs.existsSync(file)) return bad(res, 404, 'Zu diesem Blatt gibt es keine PowerPoint-Datei.'), null;
    return file;
  };

  api.get('/sheets/:id/original', auth.requireTeacher, (req, res) => {
    const file = forTeacher(req, res);
    if (!file) return;
    res.set('Cache-Control', 'private, no-cache');
    res.set('Content-Disposition', `attachment; filename="${plainName(file)}"; filename*=UTF-8''${encodeURIComponent(path.basename(file).normalize('NFC'))}`);
    res.type(path.extname(file)).send(fs.readFileSync(file));
  });

  api.post('/sheets/:id/oeffnen', auth.requireTeacher, (req, res) => {
    const file = forTeacher(req, res);
    if (!file) return;
    for (const [k, v] of keys) if (v.until < Date.now()) keys.delete(k);
    const key = crypto.randomBytes(24).toString('hex');
    keys.set(key, { sheetId: Number(req.params.id), session: req.cookies.heft_session, until: Date.now() + FIRST_MS, used: false });
    res.set('Cache-Control', 'no-store');
    res.json({ path: `/api/praesentation/${key}/${plainName(file)}` });
  });

  // Office fragt vorher nach den Möglichkeiten des Servers: nur lesen
  api.options('/praesentation{/*rest}', (_req, res) => res.set('Allow', 'GET, HEAD, OPTIONS').status(200).end());

  // Ohne Anmeldung, nur mit gültigem Schlüssel. Immer 404 statt 401, sonst fragt Office nach einem Passwort.
  api.get('/praesentation/:key/:name', (req, res) => {
    const k = keys.get(req.params.key);
    const user = k && k.until > Date.now() && db
      .prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ? AND u.active = 1')
      .get(k.session, new Date().toISOString());
    const file = user && original(user, k.sheetId);
    if (!file || !fs.existsSync(file)) return bad(res, 404, 'Dieser Link ist abgelaufen. Bitte die Präsentation im Lernportfolio neu öffnen.');
    if (req.method === 'GET' && !k.used) {
      k.used = true;
      k.until = Math.min(k.until, Date.now() + AFTER_MS);
    }
    // kein „no-store“: damit können manche Office-Fassungen die Datei nicht öffnen
    res.set('Cache-Control', 'private, max-age=0');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Last-Modified', fs.statSync(file).mtime.toUTCString());
    res.type(path.extname(file)).send(fs.readFileSync(file));
  });
}

module.exports = { register };
