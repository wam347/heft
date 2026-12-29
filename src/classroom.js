// Unterrichts-Werkzeuge: Blitzumfrage, Timer (Beamer, Schülergeräte, Prüfung einsammeln) und Gruppenseiten.
// Live-Meldungen an alle Geräte der Klasse über Server-Sent Events.
const db = require('./db');
const auth = require('./auth');
const jobs = require('./auftrag');
const rollen = require('./rollen');

db.exec(`
CREATE TABLE IF NOT EXISTS polls (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  kind TEXT NOT NULL,              -- daumen | ampel | auswahl | wort
  options TEXT NOT NULL DEFAULT '[]',
  open INTEGER NOT NULL DEFAULT 1,
  show_results INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
`);

const bad = (res, code, msg) => res.status(code).json({ error: msg });
const umfrage = require('./umfrage');
const KIND_OPTIONS = { daumen: ['👍 Ja / verstanden', '🤷 Teilweise', '👎 Nein / nicht verstanden'], ampel: ['🟢 Alles klar', '🟡 Geht so', '🔴 Hilfe'] };
const listeners = new Set(); // { res, user, classes: Set }
const timers = new Map(); // classId -> { endsAt, total, label, pausedLeft, collect, by, handle }

const memberClasses = (user) => new Set(rollen.classesOf(user).map((c) => c.id));
const students = (classId) => db.prepare("SELECT COUNT(*) n FROM memberships WHERE class_id = ? AND role = 'student'").get(classId).n;

function currentPoll(classId) {
  return db.prepare('SELECT * FROM polls WHERE class_id = ? AND (open = 1 OR closed_at > datetime(\'now\', \'-30 minutes\')) ORDER BY id DESC LIMIT 1').get(classId) || null;
}

function pollView(p, user) {
  if (!p) return null;
  const teacher = auth.teachesClass(user, p.class_id);
  const votes = umfrage.zaehlen(p.id);
  const options = JSON.parse(p.options);
  const out = { id: p.id, classId: p.class_id, question: p.question, kind: p.kind, options, open: !!p.open, showResults: !!p.show_results, dabei: umfrage.hat(p.id, user.id), voted: votes.reduce((n, v) => n + v.n, 0), total: students(p.class_id) };
  if (teacher || p.show_results) {
    if (p.kind === 'wort') {
      out.words = votes.map((v) => ({ w: v.answer, n: v.n })).sort((a, b) => b.n - a.n).slice(0, 60);
    } else {
      out.counts = options.map((_, i) => votes.find((v) => v.answer === String(i))?.n || 0);
    }
  }
  return out;
}

// Zeitzuschlag eines Schülers in ms (nur bei Timern zu einer Prüfung)
function personalExtra(classId, t, userId) {
  if (!t.examSheet || !userId) return 0;
  const ex = require('./exams');
  return ex.extraMs(ex.extraOf(classId, t.examSheet, userId), t.total);
}

function timerView(classId, user = null) {
  const t = timers.get(classId);
  if (!t) return null;
  const v = { endsAt: t.endsAt, total: t.total, label: t.label, pausedLeft: t.pausedLeft, collect: !!t.collect, exam: !!t.examSheet, now: Date.now() };
  if (user && !auth.teachesClass(user, classId)) {
    v.extraMs = personalExtra(classId, t, user.id);
    // eigene Abgabe schon eingesammelt: Timer nicht mehr zeigen
    if (t.examSheet) {
      const c = db.prepare('SELECT status FROM copies WHERE sheet_id = ? AND student_id = ?').get(t.examSheet, user.id);
      if (c && ['abgegeben', 'korrigiert'].includes(c.status)) v.submitted = true;
    }
  }
  return v;
}
const timerFor = (classId) => timerView(classId);

function broadcast(classId) {
  for (const l of listeners) {
    if (!l.classes.has(classId)) continue;
    try {
      l.res.write(`data: ${JSON.stringify({ type: 'class', classId, poll: pollView(currentPoll(classId), l.user), timer: timerView(classId, l.user), job: jobs.brief(classId, l.user) })}\n\n`);
    } catch {}
  }
}

// Eigene Meldung für jedes verbundene Gerät der Klasse (Live-Quiz: jeder sieht nur seinen Stand)
function each(classId, build) {
  for (const l of listeners) {
    if (!l.classes.has(classId)) continue;
    try {
      l.res.write(`data: ${JSON.stringify(build(l.user))}\n\n`);
    } catch {}
  }
}

// Meldung an bestimmte Personen und die Lehrkräfte der Klasse
function send(classId, msg, userIds) {
  const ids = new Set(userIds);
  for (const l of listeners) {
    if (!ids.has(l.user.id) && !(l.user.role !== 'student' && auth.teachesClass(l.user, classId))) continue;
    try {
      l.res.write(`data: ${JSON.stringify({ classId, ...msg })}\n\n`);
    } catch {}
  }
}

// Timer von anderer Stelle setzen (Phasen eines Auftrags); 0 Sekunden = stoppen
function setTimer(classId, sec, label = '', by = null) {
  const old = timers.get(classId);
  if (old) clearTimeout(old.handle);
  timers.delete(classId);
  if (sec > 0) {
    timers.set(classId, { endsAt: Date.now() + sec * 1000, total: sec, label, pausedLeft: null, collect: false, examSheet: null, by });
    armTimer(classId);
  }
  broadcast(classId);
}

function armTimer(classId) {
  const t = timers.get(classId);
  if (!t) return;
  clearTimeout(t.handle);
  if (t.pausedLeft != null) return;
  t.handle = setTimeout(() => {
    if (timers.get(classId) !== t) return;
    if (t.collect && t.examSheet) {
      // alle ohne Zeitzuschlag einsammeln; wer Zuschlag hat, schreibt weiter (siehe check)
      try {
        const n = require('./exams').collectRunning(classId, t.by, { ohneZuschlag: true });
        if (n) console.log(`[timer] Klasse ${classId}: ${n} Prüfungsblätter eingesammelt`);
      } catch (e) {
        console.warn('[timer]', e.message);
      }
    }
    t.done = true;
    broadcast(classId);
  }, Math.max(0, t.endsAt - Date.now()));
  t.handle.unref?.();
}

// Alle 2 s: Zeitzuschläge auslaufen lassen (einsammeln, wenn automatisch), abgelaufene Timer ausblenden
setInterval(() => {
  const now = Date.now();
  for (const [classId, t] of timers) {
    if (t.pausedLeft != null || now < t.endsAt) continue;
    const ex = require('./exams');
    let maxEnd = t.endsAt;
    let running = false;
    if (t.examSheet && ex.examState(t.examSheet) === 'laeuft') {
      const open = db.prepare("SELECT student_id FROM copies WHERE sheet_id = ? AND status IN ('offen', 'begonnen')").all(t.examSheet);
      const due = [];
      for (const c of open) {
        const end = t.endsAt + personalExtra(classId, t, c.student_id);
        maxEnd = Math.max(maxEnd, end);
        if (end <= now) due.push(c.student_id);
        else running = true;
      }
      if (t.collect && due.length) {
        try {
          ex.collectRunning(classId, t.by, { students: due });
        } catch (e) {
          console.warn('[timer]', e.message);
        }
      } else if (due.length < open.length) running = true;
    }
    // ohne laufende Zeitzuschläge: nach einer Minute „Zeit ist um“ ausblenden
    if (!running && now > maxEnd + 60000) {
      timers.delete(classId);
      broadcast(classId);
    }
  }
}, 2000).unref();

function register(api) {
  const teacherClass = (req, res) => {
    const id = Number(req.params.id);
    if (!auth.teachesClass(req.user, id)) {
      bad(res, 403, 'Nur Lehrkräfte der Klasse.');
      return null;
    }
    return id;
  };

  api.get('/classroom/events', auth.requireUser, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const l = { res, user: req.user, classes: memberClasses(req.user) };
    listeners.add(l);
    for (const c of l.classes) {
      const p = currentPoll(c), t = timerView(c, req.user), j = jobs.brief(c, req.user);
      if (p || t || j) res.write(`data: ${JSON.stringify({ type: 'class', classId: c, poll: pollView(p, req.user), timer: t, job: j })}\n\n`);
      // immer, auch ohne Quiz: Nach einer unterbrochenen Verbindung verschwindet so ein beendetes Quiz vom Gerät
      res.write(`data: ${JSON.stringify({ type: 'quiz', classId: c, quiz: require('./quiz').view(c, req.user) })}\n\n`);
      res.write(`data: ${JSON.stringify(require('./methoden').meldung(c, req.user))}\n\n`);
    }
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {}
    }, 25000);
    req.on('close', () => {
      clearInterval(ping);
      listeners.delete(l);
    });
  });

  // ---------- Blitzumfrage ----------
  api.get('/classes/:id/poll', auth.requireUser, (req, res) => {
    const id = Number(req.params.id);
    if (!auth.memberOfClass(req.user, id)) return bad(res, 403, 'Kein Zugriff.');
    res.json({ poll: pollView(currentPoll(id), req.user) });
  });
  api.post('/classes/:id/poll', auth.requireUser, (req, res) => {
    const id = teacherClass(req, res);
    if (!id) return;
    const kind = ['daumen', 'ampel', 'auswahl', 'wort'].includes(req.body?.kind) ? req.body.kind : 'daumen';
    const question = String(req.body?.question || '').trim().slice(0, 300) || (kind === 'wort' ? 'Ein Wort dazu?' : 'Alles verstanden?');
    let options = KIND_OPTIONS[kind] || [];
    if (kind === 'auswahl') {
      options = (Array.isArray(req.body?.options) ? req.body.options : []).map((o) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 6);
      if (options.length < 2) return bad(res, 400, 'Mindestens zwei Antworten angeben.');
    }
    for (const p of db.prepare('SELECT id FROM polls WHERE class_id = ? AND open = 1').all(id)) umfrage.vergessen(p.id);
    db.prepare("UPDATE polls SET open = 0, closed_at = datetime('now') WHERE class_id = ? AND open = 1").run(id);
    const pid = db.prepare('INSERT INTO polls (class_id, teacher_id, question, kind, options) VALUES (?, ?, ?, ?, ?)').run(id, req.user.id, question, kind, JSON.stringify(options)).lastInsertRowid;
    broadcast(id);
    res.json({ id: pid, poll: pollView(currentPoll(id), req.user) });
  });
  api.post('/polls/:pid/vote', auth.requireUser, (req, res) => {
    const p = db.prepare('SELECT * FROM polls WHERE id = ?').get(Number(req.params.pid));
    if (!p || !auth.memberOfClass(req.user, p.class_id)) return bad(res, 404, 'Umfrage nicht gefunden.');
    if (!p.open) return bad(res, 409, 'Die Umfrage ist schon beendet.');
    if (auth.teachesClass(req.user, p.class_id)) return bad(res, 403, 'Lehrkräfte stimmen nicht ab.');
    if (umfrage.hat(p.id, req.user.id)) return bad(res, 409, 'Du hast schon abgestimmt.');
    let answer = req.body?.answer;
    if (p.kind === 'wort') {
      answer = String(answer || '').trim().slice(0, 40);
      if (!answer) return bad(res, 400, 'Bitte ein Wort eingeben.');
    } else {
      const n = JSON.parse(p.options).length;
      answer = Number(answer);
      if (!Number.isInteger(answer) || answer < 0 || answer >= n) return bad(res, 400, 'Ungültige Antwort.');
      answer = String(answer);
    }
    umfrage.stimme(p, req.user.id, answer);
    broadcast(p.class_id);
    res.json({ ok: true, poll: pollView(p, req.user) });
  });
  const teacherPoll = (req, res) => {
    const p = db.prepare('SELECT * FROM polls WHERE id = ?').get(Number(req.params.pid));
    if (!p || !auth.teachesClass(req.user, p.class_id)) {
      bad(res, 404, 'Umfrage nicht gefunden.');
      return null;
    }
    return p;
  };
  api.post('/polls/:pid/show', auth.requireUser, (req, res) => {
    const p = teacherPoll(req, res);
    if (!p) return;
    db.prepare('UPDATE polls SET show_results = ? WHERE id = ?').run(req.body?.show === false ? 0 : 1, p.id);
    broadcast(p.class_id);
    res.json({ ok: true });
  });
  api.post('/polls/:pid/close', auth.requireUser, (req, res) => {
    const p = teacherPoll(req, res);
    if (!p) return;
    db.prepare("UPDATE polls SET open = 0, closed_at = datetime('now') WHERE id = ?").run(p.id);
    umfrage.vergessen(p.id);
    if (req.body?.hide) db.prepare("UPDATE polls SET closed_at = datetime('now', '-1 hour') WHERE id = ?").run(p.id);
    broadcast(p.class_id);
    res.json({ ok: true });
  });

  // ---------- Timer ----------
  // Während einer Prüfung stellt ihn nur, wer die Prüfung sehen darf (er kann sie einsammeln)
  const timerClass = (req, res) => {
    const id = teacherClass(req, res);
    const exam = id && (timers.get(id)?.examSheet || require('./exams').runningExam(id));
    if (!exam || auth.teachesSheet(req.user, exam)) return id;
    bad(res, 403, 'Gerade läuft eine Prüfung in einem anderen Fach.');
    return null;
  };
  api.get('/classes/:id/timer', auth.requireUser, (req, res) => {
    const id = Number(req.params.id);
    if (!auth.memberOfClass(req.user, id)) return bad(res, 403, 'Kein Zugriff.');
    res.json({ timer: timerView(id) });
  });
  api.post('/classes/:id/timer', auth.requireUser, (req, res) => {
    const id = timerClass(req, res);
    if (!id) return;
    const sec = Math.round(Number(req.body?.seconds));
    if (!(sec >= 5 && sec <= 6 * 3600)) return bad(res, 400, 'Zeit zwischen 5 Sekunden und 6 Stunden.');
    const old = timers.get(id);
    if (old) clearTimeout(old.handle);
    const examSheet = require('./exams').runningExam(id);
    const collect = !!req.body?.collect && !!examSheet;
    timers.set(id, { endsAt: Date.now() + sec * 1000, total: sec, label: String(req.body?.label || '').trim().slice(0, 80), pausedLeft: null, collect, examSheet, by: req.user.id });
    armTimer(id);
    broadcast(id);
    res.json({ timer: timerView(id) });
  });
  api.post('/classes/:id/timer/:action', auth.requireUser, (req, res) => {
    const id = timerClass(req, res);
    if (!id) return;
    const t = timers.get(id);
    if (!t) return bad(res, 404, 'Kein Timer.');
    const a = req.params.action;
    if (a === 'pause' && t.pausedLeft == null) {
      t.pausedLeft = Math.max(0, t.endsAt - Date.now());
      clearTimeout(t.handle);
    } else if (a === 'weiter' && t.pausedLeft != null) {
      t.endsAt = Date.now() + t.pausedLeft;
      t.pausedLeft = null;
      armTimer(id);
    } else if (a === 'plus') {
      const add = Math.max(10, Math.min(3600, Number(req.body?.seconds) || 60)) * 1000;
      if (t.pausedLeft != null) t.pausedLeft += add;
      else t.endsAt += add;
      t.total += add / 1000;
      t.done = false;
      armTimer(id);
    } else if (a === 'minus') {
      // Zeit abziehen, aber nie unter eine Minute – sonst wäre z. B. eine Prüfung versehentlich zu Ende (dafür gibt es Stopp)
      const rest = t.pausedLeft != null ? t.pausedLeft : t.endsAt - Date.now();
      const cut = Math.min(Math.max(10, Math.min(3600, Number(req.body?.seconds) || 60)) * 1000, rest - 60000);
      if (cut <= 0) return bad(res, 409, 'Es ist höchstens noch eine Minute übrig. Zum Beenden „Stopp“ nehmen.');
      if (t.pausedLeft != null) t.pausedLeft -= cut;
      else t.endsAt -= cut;
      t.total = Math.max(60, t.total - Math.round(cut / 1000));
      armTimer(id);
    } else if (a === 'stop') {
      clearTimeout(t.handle);
      timers.delete(id);
    } else return bad(res, 400, 'Unbekannte Aktion.');
    broadcast(id);
    res.json({ timer: timerView(id) });
  });

  // ---------- Gruppenseiten ----------
  api.post('/classes/:id/gruppen', auth.requireUser, (req, res) => {
    const id = teacherClass(req, res);
    if (!id) return;
    const groups = Array.isArray(req.body?.groups) ? req.body.groups.slice(0, 40) : [];
    if (!groups.length) return bad(res, 400, 'Keine Gruppen.');
    const studentIds = new Set(db.prepare("SELECT user_id FROM memberships WHERE class_id = ? AND role = 'student'").all(id).map((r) => r.user_id));
    let versionId = null;
    if (req.body?.sheetId) {
      const s = db.prepare('SELECT current_version_id FROM sheets WHERE id = ? AND class_id = ?').get(Number(req.body.sheetId), id);
      if (!auth.teachesSheet(req.user, Number(req.body.sheetId))) return bad(res, 404, 'Blatt nicht gefunden.');
      versionId = s?.current_version_id || null;
    }
    const title = String(req.body?.title || 'Gruppenarbeit').trim().slice(0, 60) || 'Gruppenarbeit';
    const ids = [];
    db.transaction(() => {
      groups.forEach((g, i) => {
        const members = (Array.isArray(g.members) ? g.members : []).map(Number).filter((u) => studentIds.has(u));
        const name = String(g.name || `Gruppe ${i + 1}`).slice(0, 30);
        const bid = db.prepare('INSERT INTO boards (class_id, owner_id, title, template, version_id, in_area) VALUES (?, ?, ?, ?, ?, 0)').run(id, req.user.id, `${title} – ${name}`, 'kariert', versionId).lastInsertRowid;
        for (const u of members) db.prepare('INSERT OR IGNORE INTO board_shares (board_id, user_id) VALUES (?, ?)').run(bid, u);
        ids.push(bid);
      });
      // merken, wer zusammen war – beim nächsten Auslosen wird neu gemischt
      jobs.logPairs(groups.map((g) => (Array.isArray(g.members) ? g.members : []).map(Number).filter((u) => studentIds.has(u))));
    })();
    res.json({ boards: ids });
  });
}

module.exports = { register, changed: (classId) => broadcast(classId), timerFor, setTimer, send, each };
