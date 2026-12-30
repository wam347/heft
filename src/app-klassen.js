// Klassen an die eigenen Webapps schicken, damit sie dort nicht von Hand angelegt werden müssen.
// Der Admin kreuzt die Klassen an (Startseite, Webapps). Das Heft schickt sie signiert mit dem Secret der App an
// <Adresse der App>/api/heft/klassen: nur Kennung, Name, Schuljahr und ob die Klasse im Archiv ist, keine Schülerdaten.
// Gesendet wird bei jeder Änderung (Prüfung jede Minute). Siehe WEBAPPS.md, „Klassen übernehmen“.
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');
const staff = require('./staff');
const webapp = require('./webapp');

db.addColumn('webapps', 'klassen_hash', 'TEXT'); // zuletzt angenommener Stand
db.addColumn('webapps', 'klassen_stand', 'TEXT'); // JSON { zeit, ok, text } für die Anzeige

const TAKT = Math.max(1, Number(process.env.APP_KLASSEN_SEKUNDEN) || 60) * 1000;
const PAUSE = 10 * TAKT; // nach einem Fehler
const naechster = new Map(); // App → frühester nächster Versuch

// „2026/27“ → „2026/2027“; unklare Angaben → '' (die App nimmt das laufende Schuljahr)
function schuljahr(s) {
  const m = /^\s*(20\d{2})\s*[/–-]\s*(\d{2}|\d{4})\s*$/.exec(String(s || ''));
  if (!m) return '';
  const a = Number(m[1]);
  return Number(m[2]) % 100 === (a + 1) % 100 ? `${a}/${a + 1}` : '';
}

const waehlbar = () => db.prepare('SELECT * FROM classes ORDER BY archived, name COLLATE NOCASE').all().filter((c) => !staff.isStaffName(c.archived_name || c.name));
function liste() {
  return waehlbar().filter((c) => c.in_apps).map((c) => {
    if (!c.app_id) {
      c.app_id = crypto.randomBytes(8).toString('hex');
      db.prepare('UPDATE classes SET app_id = ? WHERE id = ?').run(c.app_id, c.id);
    }
    return { id: c.app_id, name: c.archived_name || c.name, jahr: schuljahr(c.school_year), archiv: !!c.archived };
  });
}

// Eigene Seiten des Hefts (Demo) haben keine Klassen
const apps = () => webapp.listApps().filter((a) => /^https?:\/\//.test(a.baseUrl));
const zeile = db.prepare('SELECT klassen_hash AS hash, klassen_stand AS stand FROM webapps WHERE id = ?');

function hinweis(a) {
  const teile = [];
  if (a.neu?.length) teile.push(`neu: ${a.neu.join(', ')}`);
  if (a.verbunden?.length) teile.push(`verbunden: ${a.verbunden.join(', ')}`);
  if (a.belegt?.length) teile.push(`Name schon vergeben, bitte in der App prüfen: ${a.belegt.join(', ')}`);
  return teile.join(' · ') || 'nichts zu tun';
}

async function sende(app, klassen, hash) {
  const roh = JSON.stringify({ art: 'klassen', zeit: Math.floor(Date.now() / 1000), klassen });
  let ok = false;
  let text;
  try {
    const r = await fetch(new URL('api/heft/klassen', app.baseUrl.replace(/[?#].*$/, '').replace(/\/*$/, '/')), {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-Heft-Signature': 'sha256=' + crypto.createHmac('sha256', app.secret).update(roh).digest('hex') },
      body: roh,
    });
    const a = await r.json().catch(() => null);
    if (a?.art !== 'klassen') text = r.status >= 500 ? `Die App antwortet nicht richtig (Fehler ${r.status}).` : 'Diese App kann noch keine Klassen übernehmen. Ist sie auf dem neuesten Stand?';
    else {
      ok = r.ok && !!a.ok;
      text = ok ? hinweis(a) : String(a.error || `Fehler ${r.status}`).slice(0, 200);
    }
  } catch (e) {
    text = e.name === 'TimeoutError' ? 'Die App antwortet nicht.' : `Die App ist nicht erreichbar (${e.cause?.code || e.message}).`;
  }
  db.prepare('UPDATE webapps SET klassen_stand = ?, klassen_hash = COALESCE(?, klassen_hash) WHERE id = ?').run(JSON.stringify({ zeit: new Date().toISOString(), ok, text }), ok ? hash : null, app.id);
  if (ok) naechster.delete(app.id);
  else naechster.set(app.id, Date.now() + PAUSE);
}

// sofort: auch ohne Änderung und ohne Wartezeit nach einem Fehler
let laeuft = Promise.resolve();
function abgleichen({ sofort = false } = {}) {
  laeuft = laeuft.then(async () => {
    const klassen = liste();
    if (!klassen.length) return;
    await Promise.all(apps().map((app) => {
      const hash = crypto.createHash('sha256').update(JSON.stringify([klassen, app.baseUrl, app.secret])).digest('hex');
      if (!sofort && (zeile.get(app.id)?.hash === hash || (naechster.get(app.id) || 0) > Date.now())) return null;
      return sende(app, klassen, hash);
    }));
  }).catch((e) => console.warn('Klassen an die Apps:', e.message));
  return laeuft;
}

// Kennung der Klasse fürs Token: nur wenn der Schüler jetzt in genau dieser einen laufenden Klasse ist.
// Blätter einer früheren oder archivierten Klasse sollen ihn in der App nicht zurücksetzen.
function kennungFuer(user, cls) {
  if (user.role !== 'student' || !cls.in_apps || !cls.app_id || cls.archived) return undefined;
  const meine = db.prepare("SELECT c.id, c.name FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ? AND m.role = 'student' AND c.archived = 0").all(user.id).filter((c) => !staff.isStaffName(c.name));
  return meine.length === 1 && meine[0].id === cls.id ? cls.app_id : undefined;
}

function stand() {
  return {
    klassen: waehlbar().filter((c) => !c.archived || c.in_apps).map((c) => ({ id: c.id, name: c.name, schoolYear: c.school_year, archived: !!c.archived, an: !!c.in_apps })),
    apps: apps().map((a) => ({ key: a.key, name: a.name, stand: JSON.parse(zeile.get(a.id)?.stand || 'null') })),
  };
}

function register(api) {
  api.get('/webapps/klassen', auth.requireAdmin, (_req, res) => res.json(stand()));
  // Auswahl speichern und gleich senden. Abwählen löscht in den Apps nichts.
  api.put('/webapps/klassen', auth.requireAdmin, async (req, res) => {
    if (!Array.isArray(req.body?.ids)) return res.status(400).json({ error: 'Keine Auswahl.' });
    const an = new Set(req.body.ids.map(Number));
    db.transaction(() => {
      for (const c of waehlbar()) if (!!c.in_apps !== an.has(c.id)) db.prepare('UPDATE classes SET in_apps = ? WHERE id = ?').run(an.has(c.id) ? 1 : 0, c.id);
    })();
    await abgleichen({ sofort: true });
    res.json(stand());
  });
}

function schedule() {
  setTimeout(abgleichen, Math.min(TAKT, 5000)).unref();
  setInterval(abgleichen, TAKT).unref();
}

module.exports = { register, schedule, abgleichen, kennungFuer, schuljahr };
