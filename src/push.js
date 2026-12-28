// Benachrichtigungen aufs Gerät (Web Push). Auf dem iPad nur, wenn das Heft als App auf dem Home-Bildschirm liegt (ab iPadOS 16.4).
// Arten: blatt (neues Blatt, Abgabetermin naht), korrektur (Korrektur/Rückmeldung da), pinnwand (neue Pinnwand-Nachricht)
const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const cfg = require('./config');
const db = require('./db');
const auth = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_ok TEXT
);
CREATE TABLE IF NOT EXISTS push_prefs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  blatt INTEGER NOT NULL DEFAULT 1,
  korrektur INTEGER NOT NULL DEFAULT 1,
  pinnwand INTEGER NOT NULL DEFAULT 1
);
-- schon verschickt (z. B. „Abgabe morgen“ nur einmal)
CREATE TABLE IF NOT EXISTS push_sent (
  key TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

const KINDS = ['blatt', 'korrektur', 'pinnwand'];
const KEY_FILE = path.join(cfg.DATA_DIR, 'vapid.json');
let keys;
function vapid() {
  if (keys) return keys;
  try {
    keys = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));
  } catch {
    keys = webpush.generateVAPIDKeys();
    fs.writeFileSync(KEY_FILE, JSON.stringify(keys), { mode: 0o600 });
  }
  webpush.setVapidDetails(cfg.PUSH_CONTACT, keys.publicKey, keys.privateKey);
  return keys;
}

function prefs(userId) {
  const r = db.prepare('SELECT blatt, korrektur, pinnwand FROM push_prefs WHERE user_id = ?').get(userId);
  return r ? { blatt: !!r.blatt, korrektur: !!r.korrektur, pinnwand: !!r.pinnwand } : { blatt: true, korrektur: true, pinnwand: true };
}

// Für Tests: verschickte Nachrichten mitschreiben statt senden
const outbox = [];
const TEST = process.env.HEFT_PUSH_TEST === '1';

async function sendTo(userIds, kind, msg) {
  const ids = [...new Set(userIds)].filter((id) => !kind || prefs(id)[kind]);
  if (!ids.length) return 0;
  const subs = db.prepare(`SELECT * FROM push_subs WHERE user_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  if (!subs.length) return 0;
  vapid();
  const payload = JSON.stringify({ title: msg.title, body: msg.body || '', url: msg.url || '/', tag: msg.tag || kind || 'heft' });
  let ok = 0;
  await Promise.all(
    subs.map(async (s) => {
      if (TEST) {
        outbox.push({ userId: s.user_id, kind, ...msg });
        ok++;
        return;
      }
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 24 * 3600, urgency: 'normal' });
        db.prepare("UPDATE push_subs SET last_ok = datetime('now') WHERE id = ?").run(s.id);
        ok++;
      } catch (e) {
        // Gerät abgemeldet oder App gelöscht
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE id = ?').run(s.id);
        else console.warn('[push]', e.statusCode || '', e.message);
      }
    })
  );
  return ok;
}

// Nicht auf die Antwort warten lassen
const fire = (...a) => {
  sendTo(...a).catch((e) => console.warn('[push]', e.message));
};

const studentsOf = (classId) => db.prepare("SELECT user_id FROM memberships WHERE class_id = ? AND role = 'student'").all(classId).map((r) => r.user_id);
const membersOf = (classId) => db.prepare('SELECT user_id FROM memberships WHERE class_id = ?').all(classId).map((r) => r.user_id);

// ---------- Auslöser ----------
// Neue Blätter einer Klasse (nach dem Abgleich mit dem Material-Repo gesammelt)
function newSheets(classId, titles) {
  if (!titles.length) return;
  const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(classId);
  if (!cls) return;
  fire(studentsOf(classId), 'blatt', {
    title: titles.length === 1 ? `Neues Blatt in ${cls.name}` : `${titles.length} neue Blätter in ${cls.name}`,
    body: titles.slice(0, 4).join(' · ') + (titles.length > 4 ? ' …' : ''),
    url: `/#/klasse/${classId}`,
    tag: `neu-${classId}`,
  });
}

function corrected(copy, what = 'Korrektur') {
  const s = db.prepare('SELECT s.title, s.class_id FROM sheets s WHERE s.id = ?').get(copy.sheet_id);
  if (!s) return;
  fire([copy.student_id], 'korrektur', {
    title: what === 'Korrektur' ? 'Dein Blatt ist korrigiert' : 'Neue Rückmeldung',
    body: s.title,
    url: `/#/blatt/${copy.id}`,
    tag: `korr-${copy.id}`,
  });
}

function pin(classId, text, byUserId) {
  const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(classId);
  if (!cls) return;
  fire(membersOf(classId).filter((id) => id !== byUserId), 'pinnwand', {
    title: `Pinnwand ${cls.name}`,
    body: text.length > 140 ? text.slice(0, 137) + '…' : text,
    url: '/#/',
    tag: `pin-${classId}`,
  });
}

// Abgabetermin morgen: einmal am Vortag ab 15 Uhr an alle, die noch nicht abgegeben haben
function dueReminders(nowDate = new Date()) {
  if (nowDate.getHours() < 15) return 0;
  const d = new Date(nowDate);
  d.setDate(d.getDate() + 1);
  const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const rows = db
    .prepare(
      `SELECT c.student_id, s.id sheetId, s.title, c.id copyId FROM sheets s JOIN copies c ON c.sheet_id = s.id
       WHERE s.due_date = ? AND s.removed = 0 AND NOT ${require('./selfcheck').doneSql}`
    )
    .all(tomorrow);
  let n = 0;
  // je Schüler: bis zu zwei Blätter einzeln, mehr als eine Sammelnachricht (z. B. am Schuljahresende)
  const byStudent = new Map();
  for (const r of rows) {
    const key = `due:${r.sheetId}:${r.student_id}:${tomorrow}`;
    if (db.prepare('SELECT 1 FROM push_sent WHERE key = ?').get(key)) continue;
    db.prepare('INSERT INTO push_sent (key) VALUES (?)').run(key);
    if (!byStudent.has(r.student_id)) byStudent.set(r.student_id, []);
    byStudent.get(r.student_id).push(r);
  }
  for (const [sid, list] of byStudent) {
    if (list.length <= 2) {
      for (const r of list) fire([sid], 'blatt', { title: 'Abgabe morgen', body: r.title, url: `/#/blatt/${r.copyId}`, tag: `due-${r.sheetId}` });
    } else {
      fire([sid], 'blatt', { title: `Abgabe morgen: ${list.length} Blätter`, body: list.slice(0, 3).map((r) => r.title).join(', ') + (list.length > 3 ? ' …' : ''), url: '/#/', tag: `due-${tomorrow}` });
    }
    n += list.length;
  }
  db.prepare("DELETE FROM push_sent WHERE at < datetime('now','-60 days')").run();
  return n;
}

function schedule() {
  const t = setInterval(() => {
    try {
      dueReminders();
    } catch (e) {
      console.warn('[push]', e.message);
    }
  }, 15 * 60e3);
  t.unref();
}

function register(api) {
  const bad = (res, code, msg) => res.status(code).json({ error: msg });
  api.get('/push', auth.requireUser, (req, res) => {
    res.json({
      publicKey: vapid().publicKey,
      prefs: prefs(req.user.id),
      devices: db.prepare('SELECT COUNT(*) n FROM push_subs WHERE user_id = ?').get(req.user.id).n,
    });
  });
  api.post('/push/subscribe', auth.requireUser, (req, res) => {
    const s = req.body?.subscription;
    const ep = String(s?.endpoint || '');
    if (!/^https:\/\//.test(ep) || ep.length > 1000 || !s.keys?.p256dh || !s.keys?.auth) return bad(res, 400, 'Ungültiges Abo.');
    db.prepare(
      `INSERT INTO push_subs (user_id, endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device`
    ).run(req.user.id, ep, String(s.keys.p256dh).slice(0, 200), String(s.keys.auth).slice(0, 100), String(req.body?.device || '').slice(0, 80));
    res.json({ ok: true });
  });
  api.post('/push/unsubscribe', auth.requireUser, (req, res) => {
    db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').run(String(req.body?.endpoint || ''), req.user.id);
    res.json({ ok: true });
  });
  api.put('/push/prefs', auth.requireUser, (req, res) => {
    const p = { ...prefs(req.user.id) };
    for (const k of KINDS) if (typeof req.body?.[k] === 'boolean') p[k] = req.body[k];
    db.prepare(
      `INSERT INTO push_prefs (user_id, blatt, korrektur, pinnwand) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET blatt = excluded.blatt, korrektur = excluded.korrektur, pinnwand = excluded.pinnwand`
    ).run(req.user.id, +p.blatt, +p.korrektur, +p.pinnwand);
    res.json({ ok: true, prefs: p });
  });
  api.post('/push/test', auth.requireUser, async (req, res) => {
    const n = await sendTo([req.user.id], null, { title: 'JBS', body: 'Benachrichtigungen funktionieren ✓', url: '/#/', tag: 'test' });
    res.json({ ok: n > 0, sent: n });
  });
  if (TEST) api.get('/push/_outbox', (req, res) => res.json(outbox));
}

module.exports = { register, schedule, newSheets, corrected, pin, dueReminders, sendTo };
