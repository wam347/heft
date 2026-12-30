// Klassen an die Webapps schicken (src/app-klassen.js): Auswahl, Signatur, Änderungen, Hochstufen, Fehler, Kennung im Token.
// Heft läuft als echter Server gegen nachgebaute Apps.
const { spawn } = require('child_process');
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const PORT = 5700 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'app-klassen-'));
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, was) => { for (let i = 0; i < 80; i++) { if (await f()) return; await warte(100); } throw new Error('Nicht eingetreten: ' + was); };
const step = (t) => console.log('✓', t);

// App, die Klassen kennt. secret wird nach dem Registrieren gesetzt.
function app(antwort) {
  const a = { secret: '', da: [], pfade: [] };
  a.server = http.createServer((req, res) => {
    const teile = [];
    req.on('data', (d) => teile.push(d));
    req.on('end', () => {
      const roh = Buffer.concat(teile);
      a.pfade.push(req.url);
      const gut = req.headers['x-heft-signature'] === 'sha256=' + crypto.createHmac('sha256', a.secret).update(roh).digest('hex');
      const [status, body] = antwort(gut);
      if (gut) a.da.push(JSON.parse(roh));
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    });
  });
  return new Promise((r) => a.server.listen(0, '127.0.0.1', () => { a.url = `http://127.0.0.1:${a.server.address().port}/spiel/`; r(a); }));
}
function client() {
  let cookie = '';
  return async (p, body, method) => {
    const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    return { code: r.status, ...(await r.json()) };
  };
}
const sql = (q, ...a) => { const d = new Database(path.join(tmp, 'data', 'heft.sqlite')); try { const s = d.prepare(q); return s.reader ? s.all(...a) : s.run(...a); } finally { d.close(); } };

(async () => {
  let kaputt = false;
  const neu = await app((gut) => (kaputt ? [502, {}] : gut ? [200, { art: 'klassen', ok: true, neu: ['TAI11 2026/2027'], verbunden: [], belegt: [] }] : [401, { art: 'klassen', error: 'Signatur ungültig' }]));
  const alt = await app(() => [401, { error: 'Bitte anmelden.' }]);
  // Ein Blatt im Material, damit Schüler eine Webapp öffnen können
  fs.mkdirSync(path.join(tmp, 'material', 'TAI11', 'LF1 A'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'material', 'TAI11', 'LF1 A', '1.1 Spiel.webapp'), `name: Spiel\napp: spiel\nurl: ${neu.url}?level=1\n`);
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT, DATA_DIR: path.join(tmp, 'data'), MATERIAL_DIR: path.join(tmp, 'material'), MATERIAL_REPO_URL: '', ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_DIR: path.join(tmp, 's'), BACKUP_TIME: 'aus', OCR_LANG: 'aus', LLDAP_URL: 'aus', APP_KLASSEN_SEKUNDEN: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    await bis(() => fetch(BASE + '/api/me').then(() => true, () => false), 'Serverstart');
    const admin = client();
    assert.equal((await admin('/login', { username: 'admin', password: 'admin-passwort' })).code, 200);
    neu.secret = (await admin('/webapps', { key: 'spiel', name: 'Spiel', baseUrl: neu.url })).secret;
    await admin('/webapps', { key: 'alt', name: 'Alte App', baseUrl: alt.url });
    const A = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
    const B = (await admin('/classes', { name: 'IT10', joinAsTeacher: false })).id;
    await admin('/classes', { name: 'Lehrer' });

    await warte(1500);
    assert.equal(neu.da.length + alt.pfade.length, 0);
    let d = await admin('/webapps/klassen');
    assert.deepEqual(d.klassen.map((k) => [k.name, k.an]), [['IT10', false], ['TAI11', false]], 'ohne Lehrerklasse');
    assert.deepEqual(d.apps.map((a) => a.key).sort(), ['alt', 'spiel'], 'ohne Demo');
    step('Ohne Auswahl wird nichts gesendet');

    d = await admin('/webapps/klassen', { ids: [A] }, 'PUT');
    const [m] = neu.da;
    assert.equal(neu.pfade[0], '/spiel/api/heft/klassen');
    assert.deepEqual(Object.keys(m).sort(), ['art', 'klassen', 'zeit']);
    const idA = m.klassen[0].id;
    assert.match(idA, /^[0-9a-f]{16}$/);
    assert.deepEqual(m.klassen, [{ id: idA, name: 'TAI11', jahr: '2026/2027', archiv: false }], 'nur diese vier Angaben');
    const stand = (x, key) => x.apps.find((a) => a.key === key).stand;
    assert.deepEqual([stand(d, 'spiel').ok, stand(d, 'spiel').text], [true, 'neu: TAI11 2026/2027']);
    assert.equal(stand(d, 'alt').ok, false);
    assert.match(stand(d, 'alt').text, /kann noch keine Klassen/);
    await warte(2500);
    assert.equal(neu.da.length, 1, 'unverändert: nicht noch einmal');
    step('Auswahl kommt signiert an, eine ältere App wird gemeldet');

    const [toad] = (await admin(`/classes/${A}/students`, { names: 'Toad Test' })).created;
    await admin('/sync', {});
    await bis(() => sql("SELECT 1 FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.kind = 'webapp'").length, 'Blatt verteilt');
    const T = client();
    await T('/login', { username: toad.username, password: toad.password });
    const uid = sql('SELECT id FROM users WHERE username = ?', toad.username)[0].id;
    const kopie = sql('SELECT c.id FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE c.student_id = ? AND s.class_id = ?', uid, A)[0].id;
    const kid = async () => { const r = await T(`/copies/${kopie}/launch`); assert(r.url, JSON.stringify(r)); return JSON.parse(Buffer.from(new URL(r.url).searchParams.get('heft_token').split('.')[1], 'base64url')).kid; };
    assert.equal(await kid(), idA);
    sql("INSERT INTO memberships (user_id, class_id, role) VALUES (?, ?, 'student')", uid, B);
    assert.equal(await kid(), undefined, 'in zwei Klassen: keine Kennung');
    sql('DELETE FROM memberships WHERE user_id = ? AND class_id = ?', uid, B);
    assert.equal((await T('/webapps/klassen')).code, 403);
    assert.equal((await T('/webapps/klassen', { ids: [] }, 'PUT')).code, 403);
    step('Kennung der Klasse im Token, Auswahl nur für den Admin');

    kaputt = true;
    const h = await admin(`/classes/${A}/hochstufen`, { name: 'TAI12', schoolYear: '2027/28' });
    assert.equal(h.code, 200);
    await bis(async () => /Fehler 502/.test(stand(await admin('/webapps/klassen'), 'spiel').text), 'Fehler steht in der Übersicht');
    kaputt = false;
    await bis(() => neu.da.at(-1).klassen.length === 2, 'Wiederholung nach dem Fehler');
    assert.deepEqual(neu.da.at(-1).klassen.map((k) => [k.name, k.jahr, k.archiv]), [['TAI12', '2027/2028', false], ['TAI11', '2026/2027', true]]);
    assert.equal(neu.da.at(-1).klassen[1].id, idA, 'die alte Klasse behält ihre Kennung');
    assert.equal(await kid(), undefined, 'Blatt der archivierten Klasse: keine Kennung');
    step('Hochstufen: neue Klasse und Archiv kommen von selbst an, nach einem Ausfall später');

    const { secret } = await admin('/webapps/spiel/secret', {});
    await bis(async () => !stand(await admin('/webapps/klassen'), 'spiel').ok, 'neues Secret passt nicht mehr');
    neu.secret = secret;
    d = await admin('/webapps/klassen', { ids: [B, h.newClassId] }, 'PUT');
    assert.equal(stand(d, 'spiel').ok, true);
    assert.deepEqual(neu.da.at(-1).klassen.map((k) => [k.name, k.jahr]), [['IT10', ''], ['TAI12', '2027/2028']], 'ohne Schuljahr bleibt es leer');
    step('Neues Secret, geänderte Auswahl');
    console.log('Klassen an die Apps: alles in Ordnung.');
  } finally {
    server.kill();
    for (const a of [neu, alt]) { a.server.close(); a.server.closeAllConnections(); }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
