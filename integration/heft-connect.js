// heft-connect – Anbindung einer eigenen Webapp an das Heft (Node.js ≥ 18, keine Abhängigkeiten)
//
// In die eigene App kopieren und das Secret aus dem Heft (Startseite → Webapps) als Umgebungsvariable setzen:
//   HEFT_SECRET=...
//
// Beispiel (Express):
//   const heft = require('./heft-connect');
//   app.get('/', (req, res) => {
//     const user = heft.verifyToken(req.query.heft_token, process.env.HEFT_SECRET);
//     if (!user) return res.status(401).send('Bitte aus dem Heft öffnen.');
//     // user.sub = eindeutige Kennung, user.name = Vorname, user.cls = Klasse, user.role = 'student' | 'teacher'
//     res.render('spiel', { user, token: req.query.heft_token });
//   });
//   // am Ende des Spiels (auf dem Server!):
//   await heft.sendResult(token, { score: 7, maxScore: 10, done: true }, process.env.HEFT_SECRET);
const crypto = require('crypto');

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** Prüft das Token aus ?heft_token=… und gibt die Angaben zurück (oder null). */
function verifyToken(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !secret) return null;
  const expected = b64url(crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest());
  const a = Buffer.from(expected);
  const b = Buffer.from(parts[2]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload.exp || payload.exp < Date.now() / 1000) return null;
  return payload;
}

/**
 * Meldet ein Ergebnis an das Heft. Muss auf dem Server laufen, weil das Secret geheim bleiben muss.
 * @param {string} token   das Token, mit dem die App geöffnet wurde
 * @param {{score?:number, maxScore?:number, done?:boolean, details?:any}} result
 * @param {string} secret  Secret der Webapp
 */
async function sendResult(token, result, secret) {
  const payload = verifyToken(token, secret);
  if (!payload) throw new Error('Token ungültig oder abgelaufen.');
  if (payload.role !== 'student') return { ignored: true }; // Vorschau einer Lehrkraft
  const body = JSON.stringify({ token, ...result });
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
  const res = await fetch(payload.ret, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Heft-Signature': signature },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Heft antwortet mit ${res.status}`);
  return data;
}

module.exports = { verifyToken, sendResult };
