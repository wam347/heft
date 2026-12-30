// Webapps ohne Anmeldung ("anmeldung: nein"): ohne Registrierung, ohne Token, Schüler meldet selbst fertig.
const { spawn } = require('child_process');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 5800 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webapp-offen-'));
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, was) => { for (let i = 0; i < 80; i++) { if (await f()) return; await warte(100); } throw new Error('Nicht eingetreten: ' + was); };
const step = (t) => console.log('✓', t);
function client() {
  let cookie = '';
  return async (p, body) => {
    const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    return { code: r.status, ...(await r.json()) };
  };
}

(async () => {
  const dir = path.join(tmp, 'material', 'TAI11', 'LF3 Netze');
  fs.mkdirSync(dir, { recursive: true });
  const url = 'https://osi.example.de/?level=2';
  fs.writeFileSync(path.join(dir, '3.1 Frames.webapp'), `name: OSI-Frames: Felder\napp: osi-frames\nurl: ${url}\nanmeldung: nein\n`);
  fs.writeFileSync(path.join(dir, '3.2 Ohne Kennung.webapp'), 'name: Ohne Kennung\nurl: https://chat.example.de/\nanmeldung: Nein\n');
  fs.writeFileSync(path.join(dir, '3.3 Kaputt.webapp'), 'name: Kaputt\nurl: osi.example.de\nanmeldung: nein\n');
  fs.writeFileSync(path.join(dir, '3.4 Normal.webapp'), 'name: Normal\napp: demo\nurl: /demo-webapp/\n');
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT, DATA_DIR: path.join(tmp, 'data'), MATERIAL_DIR: path.join(tmp, 'material'), MATERIAL_REPO_URL: '', ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_DIR: path.join(tmp, 's'), BACKUP_TIME: 'aus', OCR_LANG: 'aus', LLDAP_URL: 'aus' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    await bis(() => fetch(BASE + '/api/me').then(() => true, () => false), 'Serverstart');
    const admin = client();
    await admin('/login', { username: 'admin', password: 'admin-passwort' });
    const id = (await admin('/classes', { name: 'TAI11' })).id;
    const s = (await admin(`/classes/${id}/students`, { names: 'Olena Test' })).created[0];
    assert.equal((await admin('/sync', {})).fehler, 1, 'nur die Datei ohne vollständige Adresse ist fehlerhaft');
    const olena = client();
    await olena('/login', { username: s.username, password: s.password });
    const items = (await olena(`/classes/${id}/notebook`)).sections.flatMap((x) => x.items);
    const von = (t) => items.find((i) => i.title === t);
    assert.ok(von('Ohne Kennung') && !von('Kaputt'));
    step('Einlesen ohne Registrierung, auch ohne Kennung');

    const copy = von('OSI-Frames: Felder').copyId;
    assert.equal((await admin(`/copies/${copy}/launch`)).url, url);
    assert.equal((await admin(`/copies/${copy}`)).status, 'offen', 'Lehrkraft ändert den Status nicht');
    assert.deepEqual(await olena(`/copies/${copy}/launch`), { code: 200, url, app: { key: 'osi-frames', name: 'OSI-Frames: Felder' } });
    let c = await olena(`/copies/${copy}`);
    assert.equal(c.status, 'begonnen');
    assert.equal(c.webapp.selbstFertig, true);
    step('Adresse ohne Token, Öffnen zählt als begonnen');

    assert.equal((await admin(`/copies/${copy}/submit`, {})).code, 403);
    assert.equal((await olena(`/copies/${copy}/submit`, {})).status, 'abgegeben');
    assert.equal((await olena(`/copies/${copy}/submit`, {})).code, 409);
    c = await olena(`/copies/${copy}`);
    assert.equal(c.status, 'abgegeben');
    assert.equal(c.score, null);
    step('Schüler meldet selbst fertig, ohne Punkte');

    const normal = von('Normal').copyId;
    assert.match((await olena(`/copies/${normal}/launch`)).url, /heft_token=/);
    assert.equal((await olena(`/copies/${normal}`)).webapp.selbstFertig, false);
    assert.equal((await olena(`/copies/${normal}/submit`, {})).code, 400);
    step('Andere Webapps bleiben, wie sie waren');
  } finally {
    server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
