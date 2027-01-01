// Heft – Online-Notizbuch (Prototyp)
const fs = require('fs');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const cfg = require('./config');
const protokoll = require('./protokoll');
const db = require('./db');
const auth = require('./auth');
const sync = require('./sync');
const themen = require('./themen');
const { renderHtmlSheet } = require('./html');
const { exportCopy, exportHeft, exportBoard } = require('./export');
const webapp = require('./webapp');
const uebung = require('./uebung');
const { evaluate, publicFields } = require('./pptx');
const boards = require('./boards');
const selfcheck = require('./selfcheck');
const staff = require('./staff');
const rollen = require('./rollen');
const exams = require('./exams');
const kopf = require('./kopf');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Webhook braucht den Rohtext für die Signaturprüfung, deshalb vor express.json().
app.post('/api/webhook', express.raw({ type: '*/*', limit: '2mb' }), (req, res) => {
  if (!sync.verifyWebhook(req.body, req.get('x-hub-signature-256'))) {
    return res.status(401).json({ error: 'Signatur ungültig oder WEBHOOK_SECRET nicht gesetzt.' });
  }
  sync.syncAll().catch((e) => sync.log('error', e.message));
  res.json({ ok: true });
});

// Ergebnis einer eigenen Webapp (signiert mit dem Secret der Webapp)
app.post('/api/webapp/result', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  const r = webapp.acceptResult(req.body || Buffer.alloc(0), req.get('x-heft-signature'), { setStatus });
  const { code, ...rest } = r;
  res.status(code).json(rest);
});

// Eingebaute Demo-App: spielt eine fremde Webapp, signiert ihr Ergebnis serverseitig mit dem Demo-Secret.
app.post('/demo-webapp/api/result', express.json(), (req, res) => {
  const app_ = webapp.getApp('demo');
  const raw = Buffer.from(JSON.stringify({ token: req.body?.token, score: req.body?.score, maxScore: req.body?.maxScore, done: !!req.body?.done, details: req.body?.details }));
  const sig = 'sha256=' + require('crypto').createHmac('sha256', app_.secret).update(raw).digest('hex');
  const r = webapp.acceptResult(raw, sig, { setStatus });
  const { code, ...rest } = r;
  res.status(code).json(rest);
});

// H5P-Übungen laufen ohne Cookie und ohne Zugriff auf das Heft, deshalb vor der Anmeldung
uebung.register(app);

app.use(cookieParser());
app.use(auth.loadUser);

// ---------- Bilder (Zwischenablage, Fotos, Kamera) ----------
// Gespeichert nach Inhalt (Hash), Datei-Kennung ist nicht zu erraten. Nur angemeldete Benutzer.
app.post('/api/images', express.raw({ type: 'image/*', limit: '12mb' }), (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Bitte anmelden.' });
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 8) return res.status(400).json({ error: 'Kein Bild.' });
  const ext = buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : null;
  if (!ext) return res.status(400).json({ error: 'Nur JPEG- oder PNG-Bilder.' });
  const id = `${require('crypto').createHash('sha256').update(buf).digest('hex').slice(0, 32)}.${ext}`;
  const file = path.join(cfg.IMG_DIR, id);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  // gescannte Seite: Text erkennen (im Hintergrund)
  if (req.query.ocr === '1') require('./ocr').queue(id);
  res.json({ id });
});

app.get('/api/images/:id', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Bitte anmelden.' });
  if (!/^[a-f0-9]{32}\.(jpg|png)$/.test(req.params.id)) return res.status(404).end();
  const file = path.join(cfg.IMG_DIR, req.params.id);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(file);
});

require('./feedback').registerRaw(app);

app.use(express.json({ limit: '15mb' }));

const api = express.Router();
app.use('/api', api);

// ---------- Hilfsfunktionen ----------
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function bad(res, code, msg) {
  res.status(code).json({ error: msg });
}

function makeUsername(displayName) {
  const map = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'ae', Ö: 'oe', Ü: 'ue', ı: 'i', İ: 'i' };
  let base = displayName
    .trim()
    .replace(/[äöüßÄÖÜıİ]/g, (c) => map[c])
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9.\-]/g, '')
    .replace(/\.+/g, '.')
    .replace(/^\.|\.$/g, '');
  if (!base) base = 'schueler';
  let name = base;
  for (let i = 2; db.prepare('SELECT 1 FROM users WHERE username = ?').get(name); i++) name = `${base}${i}`;
  return name;
}

function setStatus(copyId, from, to, userId) {
  const col = { begonnen: 'started_at', abgegeben: 'submitted_at', korrigiert: 'corrected_at' }[to];
  const sets = ['status = ?'];
  const args = [to];
  if (col) {
    sets.push(`${col} = ?`);
    args.push(now());
  }
  db.prepare(`UPDATE copies SET ${sets.join(', ')} WHERE id = ?`).run(...args, copyId);
  db.prepare('INSERT INTO events (copy_id, from_status, to_status, by_user, at) VALUES (?, ?, ?, ?, ?)').run(
    copyId,
    from,
    to,
    userId,
    now()
  );
}

function classOr404(req, res, { frueher = false } = {}) {
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
  if (!cls) {
    bad(res, 404, 'Klasse nicht gefunden.');
    return null;
  }
  if (!auth.memberOfClass(req.user, cls.id) && !(frueher && auth.warInKlasse(req.user, cls.id))) {
    bad(res, 403, 'Kein Zugriff auf diese Klasse.');
    return null;
  }
  return cls;
}

function sendPdf(res, buf, filename) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.send(buf);
}

const safeName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '-').trim();

// ---------- Anmeldung ----------
api.post('/login', auth.login);
api.post('/logout', auth.logout);
api.get('/me', auth.requireUser, (req, res) => res.json({ user: auth.publicUser(req.user) }));
api.post('/me/password', auth.requireUser, async (req, res) => {
  const { oldPassword = '', newPassword = '' } = req.body || {};
  if (req.user.ldap) {
    // Zentrales Konto: in LLDAP ändern, gilt danach für alle Dienste
    if (String(newPassword).length < 8) return bad(res, 400, 'Das neue Passwort braucht mindestens 8 Zeichen.');
    if (String(newPassword) === String(oldPassword)) return bad(res, 400, 'Das neue Passwort muss sich vom alten unterscheiden.');
    try {
      await require('./ldap-passwd').changePassword({
        url: cfg.LLDAP_LDAP_URL,
        baseDn: cfg.LLDAP_BASE_DN,
        username: req.user.username,
        oldPassword: String(oldPassword),
        newPassword: String(newPassword),
      });
      console.log(`Passwort in LLDAP geändert: ${req.user.username}`);
      return res.json({ ok: true, central: true });
    } catch (e) {
      return bad(res, e.code === 'wrong' ? 400 : 502, e.message);
    }
  }
  const bcrypt = require('bcryptjs');
  if (!bcrypt.compareSync(String(oldPassword), req.user.pw_hash)) return bad(res, 400, 'Altes Passwort stimmt nicht.');
  if (String(newPassword).length < 8) return bad(res, 400, 'Das neue Passwort braucht mindestens 8 Zeichen.');
  if (String(newPassword) === String(oldPassword)) return bad(res, 400, 'Das neue Passwort muss sich vom alten unterscheiden.');
  db.prepare('UPDATE users SET pw_hash = ?, pw_changed = 1 WHERE id = ?').run(auth.hashPassword(String(newPassword)), req.user.id);
  res.json({ ok: true });
});

// ---------- Lehrkräfte (Admin) ----------
api.get('/teachers', auth.requireTeacher, (_req, res) => {
  res.json(
    db.prepare("SELECT id, username, display_name AS displayName, role, ldap FROM users WHERE role IN ('teacher','admin') AND active = 1 ORDER BY display_name").all()
  );
});

api.post('/teachers', auth.requireAdmin, (req, res) => {
  const displayName = String(req.body?.displayName || '').trim();
  if (!displayName) return bad(res, 400, 'Name fehlt.');
  const username = String(req.body?.username || '').trim() || makeUsername(displayName);
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return bad(res, 400, 'Benutzername vergeben.');
  const password = auth.randomPassword();
  db.prepare("INSERT INTO users (username, display_name, role, pw_hash) VALUES (?, ?, 'teacher', ?)").run(
    username,
    displayName,
    auth.hashPassword(password)
  );
  staff.syncStaff();
  protokoll.merken(req.user, 'konto', 'Konto für eine Lehrkraft angelegt', db.prepare('SELECT id FROM users WHERE username = ?').pluck().get(username));
  res.json({ username, displayName, password });
});

api.post('/users/:id/reset-password', auth.requireTeacher, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!user) return bad(res, 404, 'Benutzer nicht gefunden.');
  if (user.ldap) return bad(res, 400, 'Dieses Konto wird über LLDAP verwaltet. Das Passwort dort zurücksetzen.');
  let allowed = req.user.role === 'admin';
  if (!allowed && user.role === 'student') {
    const classes = db.prepare("SELECT class_id FROM memberships WHERE user_id = ? AND role = 'student'").all(user.id);
    allowed = classes.some((c) => auth.leadsClass(req.user, c.class_id));
  }
  if (!allowed) return bad(res, 403, 'Kein Zugriff.');
  protokoll.merken(req.user, 'konto', 'Passwort zurückgesetzt', user.id);
  const password = auth.randomPassword();
  db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(auth.hashPassword(password), user.id);
  auth.endSessions(user.id);
  res.json({ username: user.username, displayName: user.display_name, password });
});

// ---------- Klassen ----------
api.get('/classes', auth.requireUser, (req, res) => {
  const rows = rollen.classesOf(req.user);
  res.json(
    rows.map((c) => ({
      id: c.id,
      name: c.name,
      schoolYear: c.school_year,
      myRole: c.my_role,
      archived: !!c.archived,
      staff: staff.isStaffName(c.name),
      students: db.prepare("SELECT COUNT(*) n FROM memberships WHERE class_id = ? AND role = 'student'").get(c.id).n,
      teachers: db
        .prepare("SELECT u.display_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'teacher' ORDER BY u.display_name")
        .all(c.id)
        .map((t) => t.display_name),
    }))
  );
});

// Klassendaten: Schuljahr und Ausbildungsberuf
api.put('/classes/:id/daten', auth.requireTeacher, (req, res) => {
  const cls = classOr404(req, res);
  if (!cls) return;
  if (!auth.leadsClass(req.user, cls.id)) return bad(res, 403, 'Klassendaten ändert die Klassenleitung.');
  const schoolYear = String(req.body?.schoolYear ?? cls.school_year ?? '').trim().slice(0, 20);
  const beruf = String(req.body?.beruf ?? cls.beruf ?? '').trim().slice(0, 120);
  db.prepare('UPDATE classes SET school_year = ?, beruf = ? WHERE id = ?').run(schoolYear, beruf, cls.id);
  res.json({ ok: true, schoolYear, beruf });
});

api.post('/classes', auth.requireTeacher, (req, res) => {
  const deps = rollen.departmentsOf(req.user);
  if (!deps.length && req.user.role !== 'admin') return bad(res, 403, 'Klassen legt die Fachbereichsleitung oder der Admin an.');
  const name = String(req.body?.name || '').trim();
  if (!/^[\wÄÖÜäöüß.\- ]{1,40}$/.test(name)) return bad(res, 400, 'Bitte einen Klassennamen wie im Material-Repo angeben (z. B. TAI11).');
  if (db.prepare('SELECT 1 FROM classes WHERE name = ?').get(name)) return bad(res, 400, 'Diese Klasse gibt es schon.');
  const isStaff = staff.isStaffName(name);
  if (isStaff && req.user.role !== 'admin') return bad(res, 403, 'Die Lehrerklasse legt der Admin an.');
  // Fachbereich: gewählt, sonst nach dem Namen (IT, TAI → Informatik), sonst der einzige eigene
  const guess = rollen.guessDepartment(name);
  const dep = req.body?.fachbereich ? Number(req.body.fachbereich) : deps.some((d) => d.id === guess) ? guess : deps.length === 1 ? deps[0].id : null;
  if (!isStaff && dep !== null && !deps.some((d) => d.id === dep)) return bad(res, 403, 'Für diesen Fachbereich darfst du keine Klassen anlegen.');
  if (!isStaff && dep === null && req.user.role !== 'admin') return bad(res, 400, 'Bitte den Fachbereich wählen.');
  const id = db.prepare('INSERT INTO classes (name, school_year, department_id) VALUES (?, ?, ?)').run(name, String(req.body?.schoolYear || ''), isStaff ? null : dep).lastInsertRowid;
  if (isStaff) {
    // Lehrerklasse: alle Lehrkräfte sind Teilnehmende, verwaltet wird sie vom Admin
    staff.syncStaff();
  } else if (req.body?.joinAsTeacher !== false) {
    // Wer selbst dort unterrichtet: Klassenleitung und alle Fächer, unter „Mitglieder“ änderbar
    rollen.setTeacher(id, req.user.id, { leader: true, subjects: [rollen.ALLE] });
  }
  // Material für die neue Klasse gleich übernehmen
  sync.syncAll().catch((e) => sync.log('error', e.message));
  res.json({ id, name });
});

api.get('/classes/:id/members', auth.requireTeacher, (req, res) => {
  const cls = classOr404(req, res);
  if (!cls) return;
  if (!auth.teachesClass(req.user, cls.id)) return bad(res, 403, 'Kein Zugriff.');
  res.json(
    db
      .prepare(
        `SELECT u.id, u.username, u.display_name AS displayName, m.role, u.ldap FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.class_id = ? ORDER BY m.role DESC, u.display_name`
      )
      .all(cls.id)
  );
});

// Schüler anlegen: eine Zeile je Schüler ("Vorname Nachname").
api.post('/classes/:id/students', auth.requireTeacher, (req, res) => {
  const cls = classOr404(req, res);
  if (!cls) return;
  if (!auth.leadsClass(req.user, cls.id)) return bad(res, 403, 'Schüler verwaltet die Klassenleitung.');
  const names = String(req.body?.names || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!names.length) return bad(res, 400, 'Keine Namen angegeben.');
  const created = [];
  const tx = db.transaction(() => {
    for (const displayName of names.slice(0, 200)) {
      const username = makeUsername(displayName);
      const password = auth.randomPassword();
      const id = db
        .prepare("INSERT INTO users (username, display_name, role, pw_hash) VALUES (?, ?, 'student', ?)")
        .run(username, displayName, auth.hashPassword(password)).lastInsertRowid;
      db.prepare("INSERT INTO memberships (user_id, class_id, role) VALUES (?, ?, 'student')").run(id, cls.id);
      created.push({ displayName, username, password });
    }
  });
  tx();
  sync.distributeToClass(cls.id);
  res.json({ created });
});

api.delete('/classes/:id/members/:userId', auth.requireTeacher, (req, res) => {
  const cls = classOr404(req, res);
  if (!cls) return;
  if (!auth.leadsClass(req.user, cls.id)) return bad(res, 403, 'Mitglieder verwaltet die Klassenleitung.');
  const m = db.prepare('SELECT * FROM memberships WHERE class_id = ? AND user_id = ?').get(cls.id, Number(req.params.userId));
  if (m?.leader && !rollen.leadsDepartment(req.user, cls.id)) return bad(res, 403, 'Klassenleitungen legt die Fachbereichsleitung oder der Admin fest.');
  db.prepare('DELETE FROM memberships WHERE class_id = ? AND user_id = ?').run(cls.id, Number(req.params.userId));
  loeschung.verlassenPruefen({ sofort: true });
  res.json({ ok: true });
});

const naturalCollator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const natural = (a, b) => naturalCollator.compare(String(a ?? ''), String(b ?? ''));

// Notizbuch-Struktur: Abschnitte mit Blättern (Lehrkraft) bzw. eigenen Kopien (Schüler).
api.get('/classes/:id/notebook', auth.requireUser, (req, res) => {
  const cls = classOr404(req, res, { frueher: true });
  if (!cls) return;
  const frueher = auth.warInKlasse(req.user, cls.id);
  const teacher = auth.teachesClass(req.user, cls.id);
  const lead = auth.leadsClass(req.user, cls.id);
  // Reihenfolge alphanumerisch wie im Dateimanager: 2.4.3 vor 2.4.10, 9_ vor 10_
  const AREA = { pruefung: -1, bibliothek: 0, lehrer: 1, eigene: 2 };
  const sections = db.prepare('SELECT * FROM sections WHERE class_id = ?').all(cls.id)
    .sort((a, b) => (AREA[a.area] ?? 0) - (AREA[b.area] ?? 0) || natural(a.sort, b.sort));
  const result = [];
  const running = !frueher && exams.runningExam(cls.id);
  const faecher = teacher ? rollen.faecherMitLernfeldern(cls.id) : [];
  for (const sec of sections) {
    if (sec.area === 'lehrer' && !teacher) continue;
    // Während einer Prüfung sehen Schüler nur die Prüfung
    if (running && !teacher && sec.area !== 'pruefung') continue;
    let items;
    if (teacher) {
      if (sec.area === 'eigene') continue;
      items = db
        .prepare(
          `SELECT s.id, s.title, s.path, s.kind, s.sort AS sortKey, s.due_date AS dueDate, s.no_take AS noTake, s.no_pdf AS noPdf, s.no_selfcheck AS noSelfCheck, s.must_submit AS mustSubmit, v.git_commit AS gitCommit, v.created_at AS versionAt,
             (SELECT json_array_length(v.fields_json)) AS fieldCount, json_extract(v.meta_json, '$.html') AS html,
             ${rollen.fachSql('s')} AS fach,
             (SELECT COUNT(*) FROM copies c WHERE c.sheet_id = s.id) AS copies,
             (SELECT COUNT(*) FROM copies c WHERE c.sheet_id = s.id AND c.status = 'abgegeben') AS submitted,
             (SELECT COUNT(*) FROM copies c WHERE c.sheet_id = s.id AND c.status = 'korrigiert') AS corrected,
             (SELECT COUNT(*) FROM copies c WHERE c.sheet_id = s.id AND c.status IN ('offen', 'begonnen') AND ${selfcheck.runsSql} > 0) AS checked
           FROM sheets s LEFT JOIN versions v ON v.id = s.current_version_id
           WHERE s.section_id = ? AND s.removed = 0 AND s.unlisted = 0 AND s.kind NOT IN ('blank', 'vokabeln') AND ${rollen.sichtSql(req.user)} ORDER BY s.sort, s.id`
        )
        .all(sec.id);
    } else {
      items = db
        .prepare(
          `SELECT c.id AS copyId, s.id, s.title, s.kind, s.sort AS sortKey, s.due_date AS dueDate, c.status,
                  (SELECT json_extract(v2.meta_json, '$.html') FROM versions v2 WHERE v2.id = c.version_id) AS html, c.update_available AS updateAvailable, c.score, c.max_score AS maxScore,
                  c.submitted_at AS submittedAt, c.corrected_at AS correctedAt, s.removed, s.must_submit AS mustSubmit,
                  ${selfcheck.doneSql} AS done, ${selfcheck.runsSql} AS runs,
                  (SELECT COUNT(*) FROM feedback f WHERE f.copy_id = c.id AND f.seen_at IS NULL) AS feedbackNew
           FROM copies c JOIN sheets s ON s.id = c.sheet_id
           WHERE s.section_id = ? AND c.student_id = ? AND s.unlisted = 0 AND s.kind != 'vokabeln'
             -- aus dem Material entfernte Blätter nur zeigen, wenn der Schüler schon daran gearbeitet hat
             AND (s.removed = 0 OR c.status != 'offen'
                  OR EXISTS (SELECT 1 FROM layers l WHERE l.copy_id = c.id AND length(l.data) > 60))
           ORDER BY s.sort, s.id`
        )
        .all(sec.id, req.user.id);
    }
    if (sec.area !== 'eigene') items.sort((x, y) => natural(String(x.sortKey ?? '').replace(/^_+/, ''), String(y.sortKey ?? '').replace(/^_+/, '')) || x.id - y.id);
    if (sec.area === 'pruefung') {
      for (const it of items) {
        it.examState = exams.examState(it.id);
        it.examHidden = exams.isHidden(it.id);
        if (teacher) Object.assign(it, { examDeletedAt: exams.deletedAt(it.id) }, exams.angaben(it.id, it.fach, faecher, sec.folder));
        if (!teacher && it.examState !== 'freigegeben') it.feedbackNew = 0;
      }
      if (!teacher) items = items.filter((it) => !it.examHidden);
      if (running && !teacher) items = items.filter((it) => it.id === running);
    }
    if (items.length || sec.area === 'eigene') result.push({ id: sec.id, title: sec.title, area: sec.area, folder: sec.folder, items });
  }
  res.json({ class: { id: cls.id, name: cls.name, schoolYear: cls.school_year, beruf: cls.beruf || '', berufGuess: require('./export').guessBeruf(cls.archived_name || cls.name), sharingLocked: !!cls.sharing_locked, lernpfad: !!cls.lernpfad, examRunning: running || null, archived: !!cls.archived || frueher, frueher, lernfelder: themen.subjectsOf(cls.id), ...(teacher ? { themen: !staff.isStaffName(cls.name), neueThemen: themen.waiting(cls, req.user), leitung: lead, faecher: lead ? rollen.columnKeys(cls.id) : [], pruefungsFaecher: faecher, pruefungsArten: exams.ARTEN } : {}) }, teacher, sections: result });
});

// Leere Seite (kariert/liniert/blanko) im eigenen Heft anlegen.
api.post('/classes/:id/blank', auth.requireUser, (req, res) => {
  const cls = classOr404(req, res);
  if (!cls) return;
  const member = db.prepare("SELECT 1 FROM memberships WHERE class_id = ? AND user_id = ? AND role = 'student'").get(cls.id, req.user.id);
  if (!member) return bad(res, 403, 'Nur Schüler haben ein eigenes Lernportfolio.');
  const template = ['kariert', 'liniert', 'blanko', 'punktiert', 'millimeter', 'cornell', 'isometrisch'].includes(req.body?.template) ? req.body.template : 'kariert';
  const title = String(req.body?.title || '').trim().slice(0, 80) || `Notizen ${new Date().toLocaleDateString('de-DE')}`;
  let sec = db.prepare("SELECT * FROM sections WHERE class_id = ? AND folder = '__eigene__'").get(cls.id);
  if (!sec) {
    const id = db
      .prepare("INSERT INTO sections (class_id, folder, title, area, sort) VALUES (?, '__eigene__', 'Eigene Seiten', 'eigene', 'zzz')")
      .run(cls.id).lastInsertRowid;
    sec = { id };
  }
  const sheetId = db
    .prepare("INSERT INTO sheets (class_id, section_id, kind, title, sort, template, owner_id) VALUES (?, ?, 'blank', ?, ?, ?, ?)")
    .run(cls.id, sec.id, title, now(), template, req.user.id).lastInsertRowid;
  const copyId = db
    .prepare("INSERT INTO copies (sheet_id, student_id, status) VALUES (?, ?, 'begonnen')")
    .run(sheetId, req.user.id).lastInsertRowid;
  res.json({ copyId });
});

// Statusmatrix: Schüler × Blätter
api.get('/classes/:id/matrix', auth.requireTeacher, (req, res) => {
  const cls = classOr404(req, res);
  if (!cls) return;
  if (!auth.teachesClass(req.user, cls.id)) return bad(res, 403, 'Kein Zugriff.');
  const students = db
    .prepare("SELECT u.id, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'student' ORDER BY u.display_name")
    .all(cls.id);
  const sheets = db
    .prepare(
      `SELECT s.id, s.title, s.kind, sec.title AS section FROM sheets s JOIN sections sec ON sec.id = s.section_id
       WHERE s.class_id = ? AND s.kind NOT IN ('blank', 'vokabeln') AND (s.removed = 0 OR (s.removed = 2 AND EXISTS (SELECT 1 FROM copies k WHERE k.sheet_id = s.id AND ${themen.workedSql('k')}))) AND sec.area = 'bibliothek' AND ${rollen.sichtSql(req.user)} ORDER BY sec.sort, s.sort, s.id`
    )
    .all(cls.id);
  const cells = db
    .prepare(
      `SELECT c.id, c.sheet_id AS sheetId, c.student_id AS studentId, c.status, c.started_at AS startedAt,
              c.submitted_at AS submittedAt, c.corrected_at AS correctedAt, c.score, c.max_score AS maxScore,
              (SELECT updated_at FROM layers l WHERE l.copy_id = c.id AND l.kind = 'student') AS lastEdit
       FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ? AND s.kind != 'blank' AND ${rollen.sichtSql(req.user)}`
    )
    .all(cls.id);
  // Durchgänge der Selbstkorrektur
  const byCopy = new Map(cells.map((c) => [c.id, c]));
  for (const r of db.prepare('SELECT k.* FROM checks k JOIN copies c ON c.id = k.copy_id JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ? ORDER BY k.id').all(cls.id)) {
    const c = byCopy.get(r.copy_id);
    if (c) (c.runs ||= []).push(selfcheck.publicRun(r));
  }
  res.json({ class: { id: cls.id, name: cls.name }, students, sheets, cells });
});

api.get('/classes/:id/heft.pdf', auth.requireUser, async (req, res) => {
  const cls = classOr404(req, res, { frueher: true });
  if (!cls) return;
  const studentId = req.query.student ? Number(req.query.student) : req.user.id;
  if (studentId !== req.user.id && !auth.teachesClass(req.user, cls.id)) return bad(res, 403, 'Kein Zugriff.');
  const student = db.prepare('SELECT display_name FROM users WHERE id = ?').get(studentId);
  if (!student) return bad(res, 404, 'Schüler nicht gefunden.');
  const buf = await exportHeft(studentId, cls.id, { forStudent: !auth.teachesClass(req.user, cls.id), viewer: studentId === req.user.id ? null : req.user });
  sendPdf(res, buf, `Lernportfolio ${safeName(student.display_name)} ${safeName(cls.name)}.pdf`);
});

// ---------- Blätter (Vorschau für Lehrkräfte) ----------
api.get('/sheets/:id', auth.requireTeacher, (req, res) => {
  const sheet = db
    .prepare('SELECT s.*, v.pages_json, v.git_commit, v.fields_json, v.meta_json FROM sheets s LEFT JOIN versions v ON v.id = s.current_version_id WHERE s.id = ?')
    .get(Number(req.params.id));
  if (!sheet || !auth.teachesSheet(req.user, sheet.id)) return bad(res, 404, 'Blatt nicht gefunden.');
  const copies = db
    .prepare(
      `SELECT c.id, c.status, c.score, c.max_score AS maxScore, u.display_name AS name FROM copies c JOIN users u ON u.id = c.student_id
       WHERE c.sheet_id = ? ORDER BY u.display_name`
    )
    .all(sheet.id);
  res.json({
    id: sheet.id,
    classId: sheet.class_id,
    title: sheet.title,
    path: sheet.path,
    gitCommit: sheet.git_commit,
    kind: sheet.kind,
    pages: JSON.parse(sheet.pages_json || '[]'),
    fields: JSON.parse(sheet.fields_json || '[]'),
    pdfUrl: sheet.kind === 'pdf' ? `/api/sheets/${sheet.id}/file.pdf` : null,
    solutionUrl: sheet.kind === 'pdf' && JSON.parse(sheet.fields_json || '[]').length ? `/api/sheets/${sheet.id}/solution.pdf` : null,
    htmlUrl: sheet.kind === 'pdf' && JSON.parse(sheet.meta_json || '{}').html ? `/api/sheets/${sheet.id}/sheet.html` : null,
    exam: exams.isExamSheet(sheet.id) ? { state: exams.examState(sheet.id) } : null,
    download: sheet.kind === 'file' ? { url: `/api/sheets/${sheet.id}/download`, ...JSON.parse(sheet.meta_json || '{}') } : null,
    webapp: sheet.kind === 'webapp' ? (() => {
      const meta = JSON.parse(sheet.meta_json || '{}');
      const reg = webapp.getApp(meta.app);
      return { ...meta, art: uebung.art(meta), registered: !!reg || webapp.ohneAnmeldung(meta), name: meta.name || sheet.title };
    })() : null,
    noSelfCheck: sheet.no_selfcheck,
    mustSubmit: sheet.must_submit,
    noTake: sheet.no_take,
    noPdf: sheet.no_pdf,
    copies,
  });
});

// Vorschau einer Webapp für Lehrkräfte (Token mit Rolle teacher, Ergebnisse werden nicht gespeichert)
api.get('/sheets/:id/launch', auth.requireTeacher, (req, res) => {
  const sheet = db
    .prepare('SELECT s.*, v.meta_json FROM sheets s JOIN versions v ON v.id = s.current_version_id WHERE s.id = ?')
    .get(Number(req.params.id));
  if (!sheet || sheet.kind !== 'webapp' || !auth.teachesSheet(req.user, sheet.id)) return bad(res, 404, 'Nicht gefunden.');
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(sheet.class_id);
  try {
    res.json(webapp.launchUrl(req, { meta: JSON.parse(sheet.meta_json), user: req.user, copyId: null, cls, role: 'teacher' }));
  } catch (e) {
    bad(res, 400, e.message);
  }
});

// PDF einer Version: unveränderlich, darf auf dem Gerät bleiben (offline)
api.get('/versions/:id/file.pdf', auth.requireUser, (req, res) => {
  const v = db.prepare('SELECT v.*, s.class_id, s.id AS sheet_id, s.no_pdf FROM versions v JOIN sheets s ON s.id = v.sheet_id WHERE v.id = ?').get(Number(req.params.id));
  if (!v) return bad(res, 404, 'Nicht gefunden.');
  const u = req.user;
  let ok = auth.teachesSheet(u, v.sheet_id);
  if (!ok) {
    const c = db.prepare('SELECT id FROM copies WHERE sheet_id = ? AND student_id = ?').get(v.sheet_id, u.id);
    if (c) ok = !!auth.copyAccess(u, c.id).copy; // Prüfungssperren gelten auch hier
    if (!ok) {
      // Gruppenarbeit mit dem Blatt als Hintergrund
      ok = !!db.prepare(
        `SELECT 1 FROM boards b WHERE b.version_id = ? AND ${v.no_pdf ? 0 : 1} AND (b.owner_id = ? OR (b.share_class = 1 OR b.in_area = 1) AND b.class_id IN (SELECT class_id FROM memberships WHERE user_id = ?)
           OR EXISTS (SELECT 1 FROM board_shares bs WHERE bs.board_id = b.id AND bs.user_id = ?))`
      ).get(v.id, u.id, u.id, u.id);
    }
  }
  if (!ok) return bad(res, 404, 'Nicht gefunden.');
  const file = v.pdf_file ? path.join(cfg.PDF_DIR, v.pdf_file) : null;
  if (!file || !fs.existsSync(file) || !/\.pdf$/i.test(v.pdf_file)) return bad(res, 404, 'Kein PDF zu diesem Blatt.');
  if (exams.isExamSheet(v.sheet_id)) res.set('X-Heft-No-Cache', '1');
  else res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(file);
});

// Was soll ein Gerät für den Offline-Betrieb vorhalten? Aktuelle und offene Blätter der eigenen Klassen.
api.get('/offline/list', auth.requireUser, (req, res) => {
  const u = req.user;
  const urls = new Set(['/api/me', '/api/classes', '/api/home']);
  const classes = rollen.classesOf(u);
  for (const c of classes) {
    urls.add(`/api/classes/${c.id}/notebook`);
    urls.add(`/api/classes/${c.id}/boards`);
    if (c.lernpfad && !exams.runningExam(c.id)) urls.add(`/api/classes/${c.id}/lernpfad`);
  }
  const addCopy = (c) => {
    urls.add(`/api/copies/${c.id}`);
    if (c.pdf_file && /\.pdf$/i.test(c.pdf_file)) urls.add(`/api/versions/${c.version_id}/file.pdf`);
    if (c.html) urls.add(`/api/copies/${c.id}/sheet.html`);
    for (const kind of ['student', 'teacher']) {
      const d = readLayer(c.id, kind).data;
      for (const p of d.pages || []) for (const im of p.images || []) if (/^[a-f0-9]{32}\.(jpg|png)$/.test(im.src || '')) urls.add(`/api/images/${im.src}`);
    }
  };
  const base = `SELECT c.id, c.version_id, v.pdf_file, json_extract(v.meta_json, '$.html') AS html FROM copies c
    JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id LEFT JOIN versions v ON v.id = c.version_id
    WHERE s.removed = 0 AND s.kind IN ('pdf', 'blank') AND sec.area IN ('bibliothek', 'eigene')`;
  let rows;
  if (u.role === 'student') {
    rows = db
      .prepare(`${base} AND c.student_id = ? AND (c.status IN ('offen','begonnen') OR c.created_at > datetime('now','-28 days')
        OR EXISTS (SELECT 1 FROM layers l WHERE l.copy_id = c.id AND l.updated_at > datetime('now','-28 days')))
        ORDER BY c.id DESC LIMIT 200`)
      .all(u.id);
  } else {
    const ids = classes.filter((c) => auth.teachesClass(u, c.id)).map((c) => c.id);
    rows = ids.length
      ? db.prepare(`${base} AND s.class_id IN (${ids.map(() => '?').join(',')}) AND ${rollen.pflichtSql(u)} AND c.status = 'abgegeben' AND c.submitted_at > datetime('now','-28 days')
          ORDER BY c.submitted_at DESC LIMIT 300`).all(...ids)
      : [];
  }
  for (const r of rows) addCopy(r);
  res.json({ urls: [...urls] });
});

// Lösungsblatt zum Drucken (nur Lehrkräfte)
api.get('/sheets/:id/solution.pdf', auth.requireTeacher, async (req, res) => {
  const sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(Number(req.params.id));
  if (!sheet || !auth.teachesSheet(req.user, sheet.id)) return bad(res, 404, 'Nicht gefunden.');
  try {
    const pdf = await sync.solutionPdf(sheet.id);
    if (!pdf) return bad(res, 404, 'Für dieses Blatt gibt es keine Lösungen.');
    res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(`${sheet.title} - Lösung.pdf`)}`);
    res.type('application/pdf').send(pdf);
  } catch (e) {
    bad(res, 500, `Lösungsblatt nicht erzeugt: ${e.message}`);
  }
});

// HTML-Arbeitsblatt im eigenen Fenster
function htmlSource(version) {
  const meta = JSON.parse(version?.meta_json || '{}');
  if (!meta.html) return null;
  const file = path.join(cfg.FILE_DIR, meta.html);
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}
function sendHtml(res, html) {
  res.set('Cache-Control', 'private, no-store');
  res.type('html').send(html);
}

api.get('/sheets/:id/sheet.html', auth.requireTeacher, (req, res) => {
  const sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(Number(req.params.id));
  if (!sheet || !auth.teachesSheet(req.user, sheet.id)) return bad(res, 404, 'Nicht gefunden.');
  const src = htmlSource(db.prepare('SELECT * FROM versions WHERE id = ?').get(sheet.current_version_id));
  if (!src) return bad(res, 404, 'Kein HTML-Arbeitsblatt.');
  sendHtml(res, renderHtmlSheet(src, { solutions: true, editable: true, save: null, back: `/#/vorschau/${sheet.id}`, note: 'Vorschau Lehrkraft – wird nicht gespeichert' }));
});

api.get('/copies/:id/sheet.html', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  const sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(copy.sheet_id);
  const src = htmlSource(copy.version_id ? db.prepare('SELECT * FROM versions WHERE id = ?').get(copy.version_id) : null);
  if (!src) return bad(res, 404, 'Kein HTML-Arbeitsblatt.');
  const data = readLayer(copy.id, 'student').data;
  const submitted = ['abgegeben', 'korrigiert'].includes(copy.status);
  const evaluated = submitted && copy.results_json != null && !(role === 'student' && exams.hideResults(copy));
  const showResults = role === 'teacher' || evaluated;
  const isEx = exams.isExamSheet(sheet.id);
  const selfOk = role === 'student' && !submitted && !isEx && !sheet.no_selfcheck && !copy.archived;
  const live = selfOk ? selfcheck.liveState(copy, data.answers || {}) : null;
  const student = db.prepare('SELECT display_name FROM users WHERE id = ?').get(copy.student_id);
  if (exams.isExamSheet(sheet.id)) res.set('X-Heft-No-Cache', '1');
  sendHtml(
    res,
    renderHtmlSheet(src, {
      // Lösungen erst nach der Abgabe (Prüfungen erst nach der Freigabe); Lehrkräfte immer
      solutions: role === 'teacher' || evaluated || !!live?.solution,
      check: selfOk ? `/api/copies/${copy.id}/kontrolle` : null,
      reveal: live && !live.solution ? `/api/copies/${copy.id}/loesung` : null,
      optional: !isEx && !sheet.must_submit,
      editable: role === 'student' && !submitted,
      save: role === 'student' && !submitted ? `/api/copies/${copy.id}/html-state` : null,
      submit: role === 'student' && !submitted ? `/api/copies/${copy.id}/submit` : null,
      back: `/#/klasse/${copy.class_id}`,
      answers: data.answers || {},
      extra: data.htmlExtra || {},
      ink: data.htmlInk || null,
      results: showResults ? JSON.parse(copy.results_json || 'null') : live?.results || null,
      score: showResults ? copy.score : live?.score ?? null,
      maxScore: showResults ? copy.max_score : live?.max ?? null,
      status: copy.status,
      note: role === 'teacher' ? `${student.display_name} – ${sheet.title}` : sheet.title,
      // Prüfungen dürfen Schüler nie drucken
      noPrint: role === 'student' && exams.isExamSheet(sheet.id),
    })
  );
});

// Eingaben aus dem HTML-Fenster: Antworten, sonstige Felder und Stiftstriche (Heft-Ebene bleibt erhalten)
api.put('/copies/:id/html-state', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  if (role !== 'student') return bad(res, 403, 'Nur der Schüler speichert hier.');
  if (['abgegeben', 'korrigiert'].includes(copy.status)) return bad(res, 409, 'Das Blatt ist abgegeben und gesperrt.');
  if (copy.archived) return bad(res, 409, 'Das Lernportfolio ist im Archiv – nur lesen.');
  const b = req.body || {};
  const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  if (!isObj(b.answers) || (b.extra != null && !isObj(b.extra)) || (b.ink != null && !isObj(b.ink))) return bad(res, 400, 'Ungültige Daten.');
  if (JSON.stringify(b).length > 3e6) return bad(res, 413, 'Zu viele Daten.');
  const data = readLayer(copy.id, 'student').data;
  data.pages = data.pages || [];
  data.answers = { ...(data.answers || {}), ...b.answers };
  if (b.extra) data.htmlExtra = b.extra;
  if (b.ink) data.htmlInk = b.ink;
  const ts = now();
  db.prepare(
    `INSERT INTO layers (copy_id, kind, data, updated_at, updated_by, rev) VALUES (?, 'student', ?, ?, ?, 1)
     ON CONFLICT (copy_id, kind) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by, rev = layers.rev + 1`
  ).run(copy.id, JSON.stringify(data), ts, req.user.id);
  let status = copy.status;
  if (status === 'offen') {
    setStatus(copy.id, 'offen', 'begonnen', req.user.id);
    status = 'begonnen';
  }
  res.json({ ok: true, updatedAt: ts, status });
});

// Original-PDF; mit ?felder=1 als ausfüllbares PDF (Formularfelder an den Stellen der Selbstkontrolle)
async function sendOriginal(res, file, fieldsJson, title, withFields) {
  const fields = JSON.parse(fieldsJson || '[]');
  if (!withFields || !fields.length) {
    res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(`${title}.pdf`)}`);
    return res.sendFile(file);
  }
  const pdf = await require('./export').exportFillable(fs.readFileSync(file), fields);
  res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${title} - zum Ausfüllen.pdf`)}`);
  res.type('application/pdf').send(pdf);
}

api.get('/sheets/:id/file.pdf', auth.requireTeacher, async (req, res) => {
  const row = db
    .prepare('SELECT s.id, s.title, v.pdf_file, v.fields_json FROM sheets s JOIN versions v ON v.id = s.current_version_id WHERE s.id = ?')
    .get(Number(req.params.id));
  if (!row || !auth.teachesSheet(req.user, row.id)) return bad(res, 404, 'Nicht gefunden.');
  const file = row.pdf_file ? path.join(cfg.PDF_DIR, row.pdf_file) : null;
  if (!file || !fs.existsSync(file)) return bad(res, 404, 'Kein PDF zu diesem Blatt.');
  try {
    await sendOriginal(res, file, row.fields_json, row.title, req.query.felder === '1');
  } catch (e) {
    bad(res, 500, `PDF nicht erzeugt: ${e.message}`);
  }
});

// ---------- Schülerkopien ----------
function copyOr404(req, res) {
  const { copy, role, blocked } = auth.copyAccess(req.user, Number(req.params.id));
  if (copy) sync.healCopyVersion(copy, db.prepare('SELECT * FROM sheets WHERE id = ?').get(copy.sheet_id));
  if (!copy) {
    if (blocked) bad(res, 403, blocked);
    else bad(res, 404, 'Blatt nicht gefunden.');
    return {};
  }
  return { copy, role };
}

function readLayer(copyId, kind) {
  const row = db.prepare('SELECT data, updated_at, rev FROM layers WHERE copy_id = ? AND kind = ?').get(copyId, kind);
  return row ? { data: JSON.parse(row.data), updatedAt: row.updated_at, rev: row.rev } : { data: { pages: [] }, updatedAt: null, rev: 0 };
}

// Ohne Verbindung geöffnet: das Gerät meldet den Tag nach, sobald es wieder online ist
api.post('/copies/:id/kopf', auth.requireUser, async (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  if (role !== 'student') return bad(res, 403, 'Nur der Schüler.');
  if (!copy.kopf_json) await kopf.opened(copy, String(req.body?.datum || ''));
  res.json({ ok: true });
});

api.get('/copies/:id', auth.requireUser, async (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  // Name, Datum und Klasse beim ersten Öffnen. Nur die Blattansicht schickt diese Kennung, das Vorab-Laden nicht.
  if (role === 'student' && !copy.kopf_json && req.get('x-heft-oeffnen')) await kopf.opened(copy, req.get('x-heft-oeffnen'));
  const head = await kopf.view(copy.id, role === 'student');
  const sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(copy.sheet_id);
  const version = copy.version_id ? db.prepare('SELECT * FROM versions WHERE id = ?').get(copy.version_id) : null;
  const student = db.prepare('SELECT display_name FROM users WHERE id = ?').get(copy.student_id);
  const studentLayer = readLayer(copy.id, 'student');
  const fields = version ? JSON.parse(version.fields_json || '[]') : [];
  const evaluated = ['abgegeben', 'korrigiert'].includes(copy.status) && copy.results_json != null && sheet.kind === 'pdf' && !(role === 'student' && exams.hideResults(copy));
  const isExam = exams.isExamSheet(sheet.id);
  // Selbstkorrektur vor der Abgabe
  const cfgS = selfcheck.settings(sheet);
  const live = version && sheet.kind === 'pdf' && !isExam && (role === 'teacher' || cfgS.selfCheck) ? selfcheck.liveState(copy, studentLayer.data.answers) : null;
  // Prüfungen nie auf dem Gerät speichern (nur online)
  if (isExam) res.set('X-Heft-No-Cache', '1');
  const pages = version
    ? JSON.parse(version.pages_json)
    : Array.from({ length: Math.max(1, studentLayer.data.pages?.length || 1) }, () => ({ w: 595.28, h: 841.89 }));
  res.json({
    id: copy.id,
    classId: copy.class_id,
    archived: !!copy.archived,
    role,
    status: copy.status,
    startedAt: copy.started_at,
    submittedAt: copy.submitted_at,
    correctedAt: copy.corrected_at,
    updateAvailable: !!copy.update_available,
    sheet: { id: sheet.id, title: sheet.title, kind: sheet.kind, template: sheet.template },
    studentName: student.display_name,
    pages,
    kopf: head,
    pdfUrl: sheet.kind === 'pdf' && version && version.pdf_file ? `/api/versions/${version.id}/file.pdf` : null,
    layers: { student: studentLayer, teacher: readLayer(copy.id, 'teacher') },
    // Lösungen sehen Schüler erst nach der Abgabe
    fields: version ? (role === 'teacher' || evaluated || live?.solution ? fields : publicFields(fields)) : [],
    selfCheck: !isExam && sheet.kind === 'pdf' && fields.length > 0 && cfgS.selfCheck,
    mustSubmit: isExam || cfgS.mustSubmit,
    runs: isExam ? [] : selfcheck.runsOf(copy.id),
    solutionAt: copy.solution_at,
    ki: !isExam && sheet.kind === 'pdf' && require('./ki').an() && fields.some((f) => f.type === 'frei'),
    // Urteile der Lehrkraft zu Freitexten: Schüler sehen sie erst, wenn das Blatt korrigiert ist
    freitext: !isExam && sheet.kind === 'pdf' && (role === 'teacher' || copy.status === 'korrigiert') ? require('./ki').urteile(copy) : {},
    results: live ? live.results : evaluated || role === 'teacher' || sheet.kind === 'webapp' ? JSON.parse(copy.results_json || 'null') : null,
    score: live ? live.score : evaluated || role === 'teacher' || sheet.kind === 'webapp' ? copy.score : null,
    maxScore: live ? live.max : evaluated || role === 'teacher' || sheet.kind === 'webapp' ? copy.max_score : null,
    resultAt: copy.result_at,
    webapp: sheet.kind === 'webapp' && version ? { name: sheet.title, selbstFertig: webapp.ohneAnmeldung(JSON.parse(version.meta_json || '{}')), art: uebung.art(JSON.parse(version.meta_json || '{}')) } : null,
    exam: isExam ? { state: exams.examState(sheet.id) } : null,
    download: sheet.kind === 'file' ? { url: `/api/copies/${copy.id}/download`, ...JSON.parse(version?.meta_json || '{}') } : null,
    htmlUrl: sheet.kind === 'pdf' && JSON.parse(version?.meta_json || '{}').html ? `/api/copies/${copy.id}/sheet.html` : null,
  });
});

// Datei zum Herunterladen (immer die aktuelle Version); beim Schüler zählt das als „begonnen“
function sendDownload(res, sheet) {
  const v = db.prepare('SELECT * FROM versions WHERE id = ?').get(sheet.current_version_id);
  const file = v && path.join(cfg.FILE_DIR, v.pdf_file);
  if (!v || !fs.existsSync(file)) return bad(res, 404, 'Datei nicht gefunden.');
  const name = JSON.parse(v.meta_json || '{}').name || `${sheet.title}`;
  const ascii = name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'datei';
  res.set('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.set('Cache-Control', 'private, no-cache');
  res.type(path.extname(name) || 'application/octet-stream');
  res.sendFile(file);
}

api.get('/copies/:id/download', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  const sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(copy.sheet_id);
  if (sheet.kind !== 'file') return bad(res, 400, 'Keine Datei zum Herunterladen.');
  if (role === 'student') {
    db.prepare('UPDATE copies SET version_id = ?, update_available = 0 WHERE id = ?').run(sheet.current_version_id, copy.id);
    if (copy.status === 'offen') setStatus(copy.id, 'offen', 'begonnen', req.user.id);
  }
  sendDownload(res, sheet);
});

api.get('/sheets/:id/download', auth.requireTeacher, (req, res) => {
  const sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(Number(req.params.id));
  if (!sheet || sheet.kind !== 'file' || !auth.teachesSheet(req.user, sheet.id)) return bad(res, 404, 'Nicht gefunden.');
  sendDownload(res, sheet);
});

// Startadresse der Webapp mit frischem Token
api.get('/copies/:id/launch', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  const version = db.prepare('SELECT * FROM versions WHERE id = ?').get(copy.version_id);
  if (copy.sheet_kind !== 'webapp' || !version) return bad(res, 400, 'Keine Webapp.');
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(copy.class_id);
  const student = db.prepare('SELECT * FROM users WHERE id = ?').get(copy.student_id);
  try {
    // Lehrkräfte öffnen die App mit eigenem Token (Rolle teacher), Ergebnisse zählen dann nicht.
    const user = role === 'student' ? student : req.user;
    const meta = JSON.parse(version.meta_json);
    const start = webapp.launchUrl(req, { meta, user, copyId: role === 'student' ? copy.id : null, cls, role });
    // Ohne Anmeldung meldet die App nie etwas zurück: Öffnen zählt als begonnen
    if (role === 'student' && !copy.archived && copy.status === 'offen' && webapp.ohneAnmeldung(meta)) setStatus(copy.id, 'offen', 'begonnen', req.user.id);
    res.json(start);
  } catch (e) {
    bad(res, 400, e.message);
  }
});

// Punkte einer Übung aus LearningApps oder H5P, gemeldet vom Browser des Schülers
api.post('/copies/:id/uebung', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  const version = db.prepare('SELECT meta_json FROM versions WHERE id = ?').get(copy.version_id);
  if (copy.sheet_kind !== 'webapp' || !uebung.art(JSON.parse(version?.meta_json || '{}')) || exams.isExamSheet(copy.sheet_id)) return bad(res, 400, 'Keine Übung mit Punkten.');
  if (role !== 'student') return bad(res, 403, 'Nur der Schüler sammelt Punkte.');
  if (copy.archived) return bad(res, 409, 'Das Lernportfolio ist im Archiv – nur lesen.');
  const { code, ...rest } = uebung.ergebnis(copy, req.body, setStatus, req.user.id);
  res.status(code).json(rest);
});

api.get('/copies/:id/file.pdf', auth.requireUser, async (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  const v = db.prepare('SELECT pdf_file, fields_json FROM versions WHERE id = ?').get(copy.version_id);
  const file = v && v.pdf_file ? path.join(cfg.PDF_DIR, v.pdf_file) : null;
  if (!file || !fs.existsSync(file)) return bad(res, 404, 'Kein PDF zu diesem Blatt.');
  const withFields = req.query.felder === '1';
  // Prüfungen: Schüler bekommen nie eine Datei zum Herunterladen
  if (withFields && role === 'student' && exams.isExamSheet(copy.sheet_id)) return bad(res, 403, 'Prüfungen lassen sich nicht herunterladen.');
  const title = db.prepare('SELECT title FROM sheets WHERE id = ?').get(copy.sheet_id)?.title || 'Arbeitsblatt';
  try {
    await sendOriginal(res, file, v.fields_json, title, withFields);
  } catch (e) {
    bad(res, 500, `PDF nicht erzeugt: ${e.message}`);
  }
});

function validLayer(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.pages)) return false;
  if (data.answers != null && (typeof data.answers !== 'object' || Array.isArray(data.answers))) return false;
  // Bilder nur als hochgeladene Datei (offline eingefügte lädt das Gerät vorher hoch)
  for (const p of data.pages) for (const im of p?.images || []) if (typeof im?.src !== 'string' || im.src.startsWith('data:')) return false;
  return data.pages.length <= 200;
}

api.put('/copies/:id/layer/:kind', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  const kind = req.params.kind;
  if (kind !== role) return bad(res, 403, kind === 'teacher' ? 'Nur Lehrkräfte schreiben in die Korrektur-Ebene.' : 'Das ist die Ebene des Schülers.');
  if (kind === 'student' && ['abgegeben', 'korrigiert'].includes(copy.status)) {
    return bad(res, 409, 'Das Blatt ist abgegeben und gesperrt.');
  }
  if (kind === 'student' && copy.archived) return bad(res, 409, 'Das Lernportfolio ist im Archiv – nur lesen.');
  if (!validLayer(req.body?.data)) return bad(res, 400, 'Ungültige Daten.');
  const ts = now();
  // Abgleich: Wurde die Ebene inzwischen woanders gespeichert (anderes Gerät, offline), führt der Browser zusammen
  const cur = db.prepare('SELECT data, rev FROM layers WHERE copy_id = ? AND kind = ?').get(copy.id, kind);
  const baseRev = req.body?.baseRev;
  if (baseRev != null && cur && Number(baseRev) !== cur.rev) {
    return res.status(409).json({ error: 'Inzwischen woanders geändert.', conflict: true, data: JSON.parse(cur.data), rev: cur.rev });
  }
  const rev = (cur?.rev || 0) + 1;
  db.prepare(
    `INSERT INTO layers (copy_id, kind, data, updated_at, updated_by, rev) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (copy_id, kind) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by, rev = excluded.rev`
  ).run(copy.id, kind, JSON.stringify(req.body.data), ts, req.user.id, rev);
  let status = copy.status;
  if (kind === 'student' && status === 'offen') {
    setStatus(copy.id, 'offen', 'begonnen', req.user.id);
    status = 'begonnen';
  }
  res.json({ ok: true, updatedAt: ts, status, rev });
});

api.post('/copies/:id/submit', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  if (role !== 'student') return bad(res, 403, 'Nur der Schüler kann abgeben.');
  if (copy.archived) return bad(res, 409, 'Das Lernportfolio ist im Archiv – nur lesen.');
  if (copy.sheet_kind === 'blank') return bad(res, 400, 'Eigene Seiten werden nicht abgegeben.');
  const version = db.prepare('SELECT fields_json, meta_json FROM versions WHERE id = ?').get(copy.version_id);
  if (copy.sheet_kind === 'webapp' && !webapp.ohneAnmeldung(JSON.parse(version?.meta_json || '{}'))) return bad(res, 400, 'Webapps melden ihr Ergebnis selbst.');
  if (!['offen', 'begonnen'].includes(copy.status)) return bad(res, 409, 'Schon abgegeben.');
  // Selbstkontrolle auswerten
  const fields = JSON.parse(version?.fields_json || '[]');
  let result = null;
  if (fields.length) {
    const answers = readLayer(copy.id, 'student').data.answers || {};
    result = evaluate(fields, answers);
    if (!exams.isExamSheet(copy.sheet_id)) selfcheck.record(copy, fields, answers, result, 'abgabe');
    db.prepare('UPDATE copies SET score = ?, max_score = ?, results_json = ?, result_at = ? WHERE id = ?').run(
      result.score,
      result.max,
      JSON.stringify(result.results),
      now(),
      copy.id
    );
  }
  setStatus(copy.id, copy.status, 'abgegeben', req.user.id);
  require('./ki').automatisch(copy);
  if (exams.hideResults(copy)) return res.json({ ok: true, status: 'abgegeben', score: null, maxScore: null, exam: true });
  res.json({ ok: true, status: 'abgegeben', score: result?.score ?? null, maxScore: result?.max ?? null });
});

api.post('/copies/:id/return', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  if (role !== 'teacher') return bad(res, 403, 'Nur Lehrkräfte.');
  setStatus(copy.id, copy.status, 'begonnen', req.user.id);
  res.json({ ok: true, status: 'begonnen' });
});

api.post('/copies/:id/corrected', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  if (role !== 'teacher') return bad(res, 403, 'Nur Lehrkräfte.');
  setStatus(copy.id, copy.status, 'korrigiert', req.user.id);
  if (!exams.hideResults(copy)) require('./push').corrected(copy);
  res.json({ ok: true, status: 'korrigiert' });
});

api.post('/copies/:id/accept-update', auth.requireUser, (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  if (role !== 'student') return bad(res, 403, 'Nur der Schüler.');
  const sheet = db.prepare('SELECT current_version_id FROM sheets WHERE id = ?').get(copy.sheet_id);
  db.prepare('UPDATE copies SET version_id = ?, update_available = 0 WHERE id = ?').run(sheet.current_version_id, copy.id);
  res.json({ ok: true });
});

api.get('/copies/:id/history', auth.requireUser, (req, res) => {
  const { copy } = copyOr404(req, res);
  if (!copy) return;
  res.json(
    db
      .prepare(
        `SELECT e.from_status AS fromStatus, e.to_status AS toStatus, e.at, u.display_name AS byName
         FROM events e LEFT JOIN users u ON u.id = e.by_user WHERE e.copy_id = ? ORDER BY e.id`
      )
      .all(copy.id)
  );
});

api.get('/copies/:id/export.pdf', auth.requireUser, async (req, res) => {
  const { copy, role } = copyOr404(req, res);
  if (!copy) return;
  if (role === 'student' && exams.isExamSheet(copy.sheet_id)) return bad(res, 403, 'Prüfungen können nicht als PDF gespeichert werden.');
  const sheet = db.prepare('SELECT title FROM sheets WHERE id = ?').get(copy.sheet_id);
  const student = db.prepare('SELECT display_name FROM users WHERE id = ?').get(copy.student_id);
  sendPdf(res, await exportCopy(copy.id), `${safeName(sheet.title)} - ${safeName(student.display_name)}.pdf`);
});

// ---------- Webapps (Admin) ----------
require('./app-klassen').register(api);
api.get('/webapps', auth.requireTeacher, (req, res) => {
  const apps = webapp.listApps();
  res.json(apps.map((a) => (req.user.role === 'admin' ? a : { ...a, secret: undefined })));
});

api.post('/webapps', auth.requireAdmin, (req, res) => {
  try {
    res.json(webapp.createApp(req.body || {}));
  } catch (e) {
    bad(res, 400, e.message);
  }
});

api.post('/webapps/:key/secret', auth.requireAdmin, (req, res) => {
  const app_ = webapp.getApp(req.params.key);
  if (!app_) return bad(res, 404, 'Nicht gefunden.');
  const secret = webapp.newSecret();
  db.prepare('UPDATE webapps SET secret = ? WHERE id = ?').run(secret, app_.id);
  res.json({ key: app_.key, secret });
});

api.delete('/webapps/:key', auth.requireAdmin, (req, res) => {
  if (req.params.key === 'demo') return bad(res, 400, 'Die Demo-App bleibt erhalten.');
  db.prepare('DELETE FROM webapps WHERE key = ?').run(req.params.key);
  res.json({ ok: true });
});

// ---------- Material-Abgleich ----------
// ausblenden: Der Admin bestätigt, dass die vielen fehlenden Blätter wirklich weg sind (siehe Schutz in sync.js)
api.post('/sync', auth.requireTeacher, async (req, res) => {
  if (req.body?.ausblenden === true) {
    if (req.user.role !== 'admin') return bad(res, 403, 'Das darf nur der Admin.');
    return res.json(await sync.syncAgain({ ausblenden: true }));
  }
  res.json(await sync.syncAll());
});

// Aus dem Material entfernte Blätter endgültig löschen. Nur Admin. Blätter, an denen jemand gearbeitet hat, bleiben.
api.get('/sync/removed', auth.requireTeacher, (req, res) => {
  if (req.user.role !== 'admin') return res.json({ items: [] });
  res.json({
    items: db
      .prepare(
        `SELECT s.id, s.path, s.title, c.name AS className,
           (SELECT COUNT(*) FROM copies k WHERE k.sheet_id = s.id AND ${themen.workedSql('k')}) AS worked
         FROM sheets s JOIN classes c ON c.id = s.class_id WHERE s.removed = 1 AND s.kind != 'blank' ORDER BY s.path`
      )
      .all(),
  });
});

api.post('/sync/purge', auth.requireAdmin, (req, res) => {
  const ids = db.prepare(`SELECT id FROM sheets s WHERE removed = 1 AND kind != 'blank' AND NOT EXISTS (SELECT 1 FROM copies k WHERE k.sheet_id = s.id AND ${themen.workedSql('k')})`).all().map((r) => r.id);
  const del = db.transaction(() => {
    for (const id of ids) {
      db.prepare('UPDATE boards SET version_id = NULL WHERE version_id IN (SELECT id FROM versions WHERE sheet_id = ?)').run(id);
      db.prepare('UPDATE copies SET version_id = NULL WHERE sheet_id = ?').run(id);
      db.prepare('DELETE FROM sheets WHERE id = ?').run(id);
    }
    // leere Abschnitte (keine Blätter mehr) aufräumen
    db.prepare("DELETE FROM sections WHERE area != 'eigene' AND NOT EXISTS (SELECT 1 FROM sheets s WHERE s.section_id = sections.id)").run();
  });
  del();
  res.json({ ok: true, deleted: ids.length });
});

api.get('/sync/log', auth.requireTeacher, (_req, res) => {
  res.json({
    repo: cfg.MATERIAL_REPO_URL ? sync.hideSecrets(cfg.MATERIAL_REPO_URL) : null,
    dir: cfg.MATERIAL_DIR,
    fehlend: sync.fehlend(),
    intervalMin: cfg.SYNC_INTERVAL_MIN,
    webhook: !!cfg.WEBHOOK_SECRET,
    color: cfg.LOESUNGSFARBE,
    log: db.prepare('SELECT at, level, message FROM sync_log ORDER BY id DESC LIMIT 60').all(),
  });
});

// ---------- Gemeinsame Seiten ----------
boards.register(api);
require('./home').register(api);
require('./wetter').register(api, auth);
themen.register(api);
require('./upload').register(api);
rollen.register(api, auth);
require('./feedback').register(api);
require('./search').register(api);
require('./stickers').register(api);
require('./cards').register(api);
require('./vocab').register(api);
require('./present').register(api);
require('./original').register(api);
require('./live').register(api);
require('./ocr').register(api);
require('./classroom').register(api);
require('./quiz').register(api);
require('./fehler').register(api);
require('./ki').register(api);
require('./textbausteine').register(api);
require('./woche').register(api);
require('./pizza').register(api);
require('./methoden').register(api);
require('./verpasst').register(api);
require('./standblatt').register(api);
require('./kompetenzen').register(api);
require('./lernpfad').register(api);
require('./auftrag').register(api);
require('./progress').register(api);
require('./schoolyear').register(api);
require('./wechsel').register(api);
require('./push').register(api);
require('./backup').register(api, auth);
const loeschung = require('./loeschen');
loeschung.register(api, auth);
protokoll.register(api, auth);

// Punkte einer Klasse als Excel (ein Reiter pro Lernfeld)
api.get('/classes/:id/punkte.xlsx', auth.requireTeacher, async (req, res) => {
  const cls = classOr404(req, res);
  if (!cls) return;
  if (!auth.teachesClass(req.user, cls.id)) return bad(res, 403, 'Nur Lehrkräfte der Klasse.');
  const wb = await require('./points').buildWorkbook(cls, req.user);
  const buf = await wb.xlsx.writeBuffer();
  const name = `Punkte_${safeName(cls.name)}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.set('Content-Disposition', `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.set('Cache-Control', 'private, no-store');
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(buf));
});

selfcheck.register(api, { evaluate, readLayer, setStatus });

// ---------- Prüfungen ----------
exams.register(api, { evaluate, readLayer, setStatus, distributeSheet: require('./sync').distributeSheet, exportCopy, exportExamOverview: require('./export').exportExamOverview });

api.get('/boards/:id/export.pdf', auth.requireUser, async (req, res) => {
  const r = boards.access(req.user, Number(req.params.id));
  if (!r.board || !r.can) return bad(res, 404, 'Seite nicht gefunden.');
  if (r.role !== 'teacher' && !require('./present').rightsOf(r.board).mayPdf) return bad(res, 403, 'Die Lehrkraft hat das PDF für diese Präsentation nicht erlaubt.');
  sendPdf(res, await exportBoard(r.board.id), `${safeName(r.board.title)}.pdf`);
});

// Dokumentation eines Auftrags als PDF (mit Skizzen und Fotos der Gruppe)
api.get('/auftrag-gruppen/:id/doku.pdf', auth.requireUser, async (req, res) => {
  const a = require('./auftrag').groupAccess(req.user, req.params.id);
  if (!a.group || (a.member && exams.runningExam(a.job.class_id))) return bad(res, 404, 'Auftrag nicht gefunden.');
  sendPdf(res, await require('./export').exportJobDoc(a.group.id), `${safeName(`Auftrag ${a.job.title} ${a.group.name}`)}.pdf`);
});

api.use((req, res) => bad(res, 404, 'Unbekannte Adresse.'));

// ---------- Oberfläche ----------
// Office fragt vor dem Öffnen nach alten SharePoint-Adressen: klar verneinen statt die Startseite zu schicken
app.all(/^\/_vti_/, (_req, res) => res.status(404).end());
// Legacy-Build von PDF.js: läuft auch in Safari auf dem iPad zuverlässig
app.use('/vendor/pdfjs', express.static(path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'legacy', 'build')));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use((req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.use((err, _req, res, _next) => {
  console.error(err);
  bad(res, 500, 'Interner Fehler: ' + err.message);
});

loeschung.start(); // vor allem anderen: aus einer Sicherung zurückgekommene, gelöschte Konten entfernen
protokoll.start();
auth.ensureAdmin();
staff.syncStaff();
webapp.ensureDemoApp();
app.listen(cfg.PORT, () => {
  console.log(`Heft läuft auf Port ${cfg.PORT}`);
  sync.syncAll().catch((e) => sync.log('error', e.message));
  sync.startTimer();
  require('./backup').schedule();
  require('./push').schedule();
  require('./search').schedule();
  require('./lldap-abgleich').schedule();
  require('./app-klassen').schedule();
});

module.exports = app;
