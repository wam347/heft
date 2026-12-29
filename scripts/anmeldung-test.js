// Startpasswort ändern erzwingen, in LLDAP gelöschte Konten abmelden, Wetter ohne Standort. Mit nachgebautem LLDAP.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const PORT = 4700 + Math.floor(Math.random() * 45) * 2;
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'anmeldung-test-'));
const step = (t) => console.log('✓', t);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// LLDAP-Ersatz
const konten = { pruefung: ['lldap_strict_readonly'], luigi: ['lehrer'], peach: ['tai11'], toad: ['tai11'] };
let kaputt = false;
const jwt = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;
const lldap = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (kaputt) return send(500, {});
    const b = JSON.parse(raw || '{}');
    if (req.url === '/auth/simple/login') return konten[b.username] && b.password === 'geheim-123' ? send(200, { token: jwt({ user: b.username, groups: konten[b.username] }) }) : send(401, {});
    const who = JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url')).user;
    if (/users\{/.test(b.query)) return who === 'pruefung' ? send(200, { data: { users: Object.entries(konten).map(([id, g]) => ({ id, groups: g.map((displayName) => ({ displayName })) })) } }) : send(200, { errors: [{}] });
    send(200, { data: { user: { displayName: who } } });
  });
});

function client() {
  let cookie = '';
  const f = async (p, body, method) => {
    const r = await fetch(`${BASE}/api${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    return { ...(await r.json().catch(() => ({}))), code: r.status };
  };
  f.stream = (p) => fetch(`${BASE}/api${p}`, { headers: { Cookie: cookie } });
  return f;
}
async function until(fn, msg) {
  for (let i = 0; i < 60; i++) { if (await fn()) return; await wait(100); }
  throw new Error(msg);
}

let server;
(async () => {
  await new Promise((ok) => lldap.listen(PORT + 1, ok));
  fs.mkdirSync(path.join(tmp, 'material'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT, DATA_DIR: path.join(tmp, 'data'), MATERIAL_DIR: path.join(tmp, 'material'), MATERIAL_REPO_URL: '', ADMIN_PASSWORD: '', SYNC_INTERVAL_MIN: '0', BACKUP_TIME: 'aus',
      LLDAP_URL: `http://127.0.0.1:${PORT + 1}`, LLDAP_CHECK_USER: 'pruefung', LLDAP_CHECK_PASSWORD: 'geheim-123', LLDAP_CHECK_SECONDS: '1' },
    stdio: 'ignore',
  });
  await until(() => fetch(`${BASE}/api/me`).then(() => true, () => false), 'Server startet nicht');

  const admin = client();
  const first = await admin('/login', { username: 'admin', password: 'lehrer' });
  assert.equal(first.user.mustChangePassword, true);
  for (const p of ['/home', '/classes', '/backup', '/teachers']) assert.equal((await admin(p)).code, 403, p);
  assert.equal((await admin('/teachers', { displayName: 'X' })).mustChangePassword, true);
  assert.equal((await admin('/me')).code, 200);
  assert.equal((await admin('/me/password', { oldPassword: 'lehrer', newPassword: 'kurz' })).code, 400);
  assert.equal((await admin('/classes')).code, 403);
  assert.equal((await admin('/me/password', { oldPassword: 'lehrer', newPassword: 'ein-neues-Passwort' })).code, 200);
  assert.equal((await admin('/classes')).code, 200);
  assert.equal((await admin('/me')).user.mustChangePassword, undefined);
  step('Startpasswort „lehrer“: erst ändern, dann weiter');

  assert.ok((await admin('/classes', { name: 'TAI11', joinAsTeacher: false })).id);
  const c = {};
  for (const n of ['luigi', 'peach', 'toad']) { c[n] = client(); assert.equal((await c[n]('/login', { username: n, password: 'geheim-123' })).code, 200, n); }
  await wait(1500);
  for (const n of ['luigi', 'peach', 'toad']) assert.equal((await c[n]('/me')).code, 200, 'vorhandene Konten bleiben angemeldet');

  kaputt = true;
  await wait(1500);
  assert.equal((await c.peach('/me')).code, 200, 'LLDAP weg: niemand wird abgemeldet');
  kaputt = false;
  step('LLDAP nicht erreichbar: alle bleiben angemeldet');

  const live = await c.peach.stream('/classroom/events');
  const zu = (async () => { const r = live.body.getReader(); try { while (!(await r.read()).done); } catch {} return true; })();
  delete konten.peach;
  await until(async () => (await c.peach('/me')).code === 401, 'gelöschtes Konto bleibt angemeldet');
  assert.equal(await Promise.race([zu, wait(3000).then(() => false)]), true, 'Live-Verbindung wird getrennt');
  assert.equal((await c.peach('/login', { username: 'peach', password: 'geheim-123' })).code, 401);
  assert.equal((await c.toad('/me')).code, 200);
  assert.equal((await admin('/me')).code, 200, 'lokaler Admin bleibt');
  konten.luigi = [];
  await until(async () => (await c.luigi('/me')).code === 401, 'Lehrkraft ohne Lehrergruppe bleibt angemeldet');
  step('In LLDAP gelöscht oder nicht mehr in der Lehrergruppe: abgemeldet, auch Live-Verbindungen');

  assert.equal((await client()('/wetter')).code, 401);
  assert.equal((await client()('/wetter/ort?q=Ulm')).code, 401);
  assert.equal((await c.toad('/wetter/ort?q=')).code, 400);
  assert.ok(!/geolocation|open-meteo\.com|bigdatacloud/.test(fs.readFileSync(path.join(__dirname, '..', 'public', 'weather.js'), 'utf8')), 'das Gerät fragt weder Standort noch Wetterdienst');
  step('Wetter: nur angemeldet, über den Server, ohne Standort');
  console.log('Anmeldung-Tests bestanden.');
  server.kill();
  process.exit(0);
})().catch((e) => { console.error('✗', e); server?.kill(); process.exit(1); });
