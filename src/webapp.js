// Eigene Webapps einbinden: signiertes Token für die automatische Anmeldung,
// signierte Rückmeldung der Ergebnisse.
//
// Ablauf:
// 1. Heft öffnet die Webapp im Notizbuch mit ?heft_token=<JWT> (HS256, Schlüssel = Secret der Webapp).
// 2. Die Webapp prüft das Token mit ihrem Secret und kennt damit Schüler, Klasse und Blatt.
// 3. Ergebnis: POST an payload.ret mit JSON {token, score, maxScore, done, details}
//    und Header X-Heft-Signature: sha256=<HMAC-SHA256 des Rohtexts mit dem Secret>.
const crypto = require('crypto');
const db = require('./db');
const cfg = require('./config');
const uebung = require('./uebung');

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const fromB64url = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function sign(payload, secret) {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

function decode(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(fromB64url(parts[1]).toString('utf8'));
  } catch {
    return null;
  }
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function verify(token, secret, { graceSeconds = 0 } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const expected = b64url(crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest());
  if (!safeEqual(expected, parts[2])) return null;
  const payload = decode(token);
  if (!payload || !payload.exp || payload.exp + graceSeconds < Date.now() / 1000) return null;
  return payload;
}

function newSecret() {
  return crypto.randomBytes(24).toString('hex');
}

function listApps() {
  return db.prepare('SELECT id, key, name, base_url AS baseUrl, secret, created_at AS createdAt FROM webapps ORDER BY name').all();
}

function getApp(key) {
  return db.prepare('SELECT * FROM webapps WHERE key = ?').get(key);
}

function createApp({ key, name, baseUrl }) {
  const k = String(key || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(k)) throw new Error('Kennung: nur Kleinbuchstaben, Ziffern, - und _ (z. B. netzwerk-rally).');
  const url = String(baseUrl || '').trim();
  if (!/^(https?:\/\/[^\s]+|\/[^\s]*)$/.test(url)) throw new Error('Adresse muss mit https:// (oder / für Apps auf diesem Server) beginnen.');
  if (getApp(k)) throw new Error('Diese Kennung gibt es schon.');
  const secret = newSecret();
  db.prepare('INSERT INTO webapps (key, name, base_url, secret) VALUES (?, ?, ?, ?)').run(k, String(name || k).trim(), url, secret);
  return getApp(k);
}

// Eingebaute Demo-App zum Ausprobieren
function ensureDemoApp() {
  if (!getApp('demo')) {
    db.prepare("INSERT INTO webapps (key, name, base_url, secret) VALUES ('demo', 'Demo-Quiz (eingebaut)', '/demo-webapp/', ?)").run(newSecret());
  }
}

function publicBase(req) {
  if (cfg.PUBLIC_URL) return cfg.PUBLIC_URL;
  return `${req.protocol}://${req.get('host')}`;
}

// "anmeldung: nein" in der .webapp-Datei: Die App kennt das Heft nicht. Sie wird ohne Registrierung und ohne Token geöffnet,
// bekommt also keine Schülerdaten und meldet nichts zurück. Fertig meldet der Schüler selbst.
// LearningApps und H5P laufen genauso, nur nimmt das Heft ihre Punkte im Browser entgegen (uebung.js).
const ohneAnmeldung = (meta) => !!uebung.art(meta) || String(meta?.anmeldung ?? '').trim().toLowerCase() === 'nein' || meta?.anmeldung === false;

// Startadresse für eine Kopie (Schüler) bzw. eine Vorschau (Lehrkraft).
function launchUrl(req, { meta, user, copyId, cls, role }) {
  const art = uebung.art(meta);
  if (art) return { url: art === 'h5p' ? uebung.startUrl(meta.h5p) : uebung.learningappsUrl(uebung.learningappsId(meta.url)), app: { key: null, name: meta.name || (art === 'h5p' ? 'H5P' : 'LearningApps') } };
  if (ohneAnmeldung(meta)) return { url: meta.url, app: { key: meta.app || null, name: meta.name || 'Webapp' } };
  const app = getApp(meta.app);
  if (!app) throw new Error(`Webapp "${meta.app}" ist nicht registriert.`);
  if (!String(meta.url).startsWith(app.base_url)) {
    throw new Error(`Die Adresse ${meta.url} gehört nicht zur registrierten Webapp (${app.base_url}).`);
  }
  const now = Math.floor(Date.now() / 1000);
  const firstName = String(user.display_name).split(/\s+/)[0];
  const payload = {
    iss: 'heft',
    aud: app.key,
    sub: `u${user.id}`,
    name: firstName,
    role,
    cls: cls.name,
    kid: require('./app-klassen').kennungFuer(role === 'student' ? user : {}, cls), // feste Kennung der Klasse, siehe app-klassen.js
    copy: copyId || null,
    ret: `${publicBase(req)}/api/webapp/result`,
    iat: now,
    exp: now + cfg.TOKEN_HOURS * 3600,
  };
  const token = sign(payload, app.secret);
  const sep = meta.url.includes('?') ? '&' : '?';
  return { url: `${meta.url}${sep}heft_token=${encodeURIComponent(token)}`, app: { key: app.key, name: app.name } };
}

/**
 * Ergebnis einer Webapp annehmen.
 * @param {Buffer} rawBody Rohtext der Anfrage
 * @param {string} signature Header X-Heft-Signature
 */
function acceptResult(rawBody, signature, { setStatus }) {
  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return { code: 400, error: 'Kein gültiges JSON.' };
  }
  const claimed = decode(body.token);
  if (!claimed || !claimed.aud) return { code: 400, error: 'Token fehlt oder ist ungültig.' };
  const app = getApp(claimed.aud);
  if (!app) return { code: 401, error: 'Unbekannte Webapp.' };
  const expectedSig = 'sha256=' + crypto.createHmac('sha256', app.secret).update(rawBody).digest('hex');
  if (!safeEqual(expectedSig, signature || '')) return { code: 401, error: 'Signatur ungültig.' };
  // Ergebnisse werden noch bis 2 Stunden nach Ablauf des Tokens angenommen.
  const payload = verify(body.token, app.secret, { graceSeconds: 7200 });
  if (!payload) return { code: 401, error: 'Token ungültig oder abgelaufen.' };
  if (payload.role !== 'student' || !payload.copy) return { code: 200, ignored: true, info: 'Vorschau einer Lehrkraft – nicht gespeichert.' };

  const copy = db
    .prepare("SELECT c.*, s.kind FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE c.id = ?")
    .get(payload.copy);
  if (!copy || `u${copy.student_id}` !== payload.sub || copy.kind !== 'webapp') return { code: 404, error: 'Blatt nicht gefunden.' };

  const score = Number.isFinite(Number(body.score)) ? Number(body.score) : null;
  const maxScore = Number.isFinite(Number(body.maxScore)) ? Number(body.maxScore) : null;
  // Bestes Ergebnis behalten, falls mehrfach gespielt wird.
  const better = score != null && (copy.score == null || score >= copy.score);
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  // Punkte: das beste Ergebnis zählt. Auswertung (details): immer die des letzten Versuchs.
  if (better || copy.score == null) {
    db.prepare('UPDATE copies SET score = ?, max_score = ? WHERE id = ?').run(score ?? copy.score, maxScore ?? copy.max_score, copy.id);
  }
  if (body.details != null) {
    db.prepare('UPDATE copies SET results_json = ? WHERE id = ?').run(JSON.stringify(body.details).slice(0, 20000), copy.id);
  }
  db.prepare('UPDATE copies SET result_at = ? WHERE id = ?').run(ts, copy.id);
  const userId = Number(payload.sub.slice(1));
  if (body.done && ['offen', 'begonnen'].includes(copy.status)) setStatus(copy.id, copy.status, 'abgegeben', userId);
  else if (copy.status === 'offen') setStatus(copy.id, 'offen', 'begonnen', userId);
  return { code: 200, ok: true, stored: better || copy.score == null };
}

module.exports = { sign, verify, decode, listApps, getApp, createApp, newSecret, ensureDemoApp, ohneAnmeldung, launchUrl, acceptResult };
