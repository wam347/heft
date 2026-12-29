// Präsentation im Original öffnen: wer eine Adresse für PowerPoint bekommt und wie lange sie gilt.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const JSZip = require('jszip');
const Database = require('better-sqlite3');

const PORT = 4400 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'original-test-'));
const M = path.join(tmp, 'material');
const DATA = path.join(tmp, 'data');
const step = (t) => console.log('✓', t);
let server;
let log = '';

async function pptx() {
  const zip = new JSZip();
  const rel = (body) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
  const T = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const ns = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${T}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>');
  zip.file('_rels/.rels', rel(`<Relationship Id="rId1" Type="${T}/officeDocument" Target="ppt/presentation.xml"/>`));
  zip.file('ppt/presentation.xml', `<?xml version="1.0"?><p:presentation ${ns}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', rel(`<Relationship Id="rId1" Type="${T}/slide" Target="slides/slide1.xml"/>`));
  zip.file('ppt/slides/slide1.xml', `<?xml version="1.0"?><p:sld ${ns}><p:cSld><p:spTree/></p:cSld></p:sld>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

function client() {
  let cookie = '';
  return async (p, body, method) => {
    const res = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const json = (res.headers.get('content-type') || '').includes('json');
    const data = json ? await res.json() : { buf: Buffer.from(await res.arrayBuffer()) };
    return Array.isArray(data) ? { code: res.status, list: data } : { ...data, code: res.status, headers: res.headers };
  };
}
const login = async (u) => { const c = client(); assert.equal((await c('/login', { username: u.username, password: u.password })).code, 200); return c; };

(async () => {
  const d = await PDFDocument.create();
  d.addPage([960, 540]);
  const pdf = Buffer.from(await d.save());
  const gotenberg = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end(pdf)); });
  await new Promise((ok) => gotenberg.listen(0, '127.0.0.1', ok));
  const deck = await pptx();
  const write = (rel, data) => { fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true }); fs.writeFileSync(path.join(M, rel), data); };
  write('TAI11/LF2 Betriebssysteme/2.1 Boot/_Lehrer/2.1.1 PR Größe & Übung.pptx', deck);
  write('TAI11/LF2 Betriebssysteme/2.1 Boot/_Lehrer/2.1.2 PR Alt.pdf', pdf);
  write('TAI11/Prüfungen/Kurzarbeit.pptx', deck);

  server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT, DATA_DIR: DATA, MATERIAL_DIR: M, MATERIAL_REPO_URL: '', GOTENBERG_URL: `http://127.0.0.1:${gotenberg.address().port}`, ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_DIR: path.join(tmp, 'sicherung'), BACKUP_TIME: 'aus', HEFT_PUSH_TEST: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (x) => (log += x));
  server.stderr.on('data', (x) => (log += x));
  for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/me'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }

  const admin = await login({ username: 'admin', password: 'admin-passwort' });
  const P = {};
  for (const n of ['Mario', 'Luigi']) P[n] = await admin('/teachers', { displayName: n });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const cls = (await admin('/classes', { name: 'TAI11', joinAsTeacher: false })).id;
  const kid = (await admin(`/classes/${cls}/students`, { names: 'Olena Test' })).created[0];
  await admin('/sync', {});
  assert.equal((await admin(`/classes/${cls}/lehrkraefte/${P.Mario.id}`, { faecher: ['*'] }, 'PUT')).code, 200);
  const [mario, luigi, olena] = [await login(P.Mario), await login(P.Luigi), await login(kid)];
  const all = (await mario(`/classes/${cls}/notebook`)).sections.flatMap((s) => s.items);
  const id = (re) => all.find((i) => re.test(i.path)).id;
  const pr = id(/2\.1\.1/);

  // Wer bekommt eine Adresse?
  assert.equal((await client()(`/sheets/${pr}/oeffnen`, {})).code, 401);
  assert.equal((await client()(`/sheets/${pr}/original`)).code, 401);
  assert.equal((await olena(`/sheets/${pr}/oeffnen`, {})).code, 403);
  assert.equal((await olena(`/sheets/${pr}/original`)).code, 403);
  assert.equal((await luigi(`/sheets/${pr}/oeffnen`, {})).code, 404, 'Lehrkraft ohne diese Klasse');
  assert.equal((await luigi(`/sheets/${pr}/original`)).code, 404);
  assert.equal((await mario(`/sheets/${id(/2\.1\.2/)}/oeffnen`, {})).code, 404, 'PDF hat kein Original für PowerPoint');
  assert.equal((await mario(`/sheets/${id(/Kurzarbeit/)}/oeffnen`, {})).code, 404, 'keine Prüfungen');
  step('Adresse nur für Lehrkräfte mit dem Fach, nicht für Lernende, Prüfungen oder PDF');

  const dl = await mario(`/sheets/${pr}/original`);
  assert.ok(dl.buf.equals(deck));
  assert.match(dl.headers.get('content-disposition'), /^attachment; .*2\.1\.1%20PR%20Gr%C3%B6%C3%9Fe/);

  // PowerPoint: ohne Anmeldung, erst HEAD/OPTIONS, dann mehrmals GET
  const { path: url } = await mario(`/sheets/${pr}/oeffnen`, {});
  assert.match(url, /^\/api\/praesentation\/[a-f0-9]{48}\/2\.1\.1_PR_Groesse_Uebung\.pptx$/);
  const opt = await fetch(BASE + path.posix.dirname(url) + '/', { method: 'OPTIONS' });
  assert.deepEqual([opt.status, opt.headers.get('allow')], [200, 'GET, HEAD, OPTIONS']);
  assert.equal((await fetch(BASE + '/_vti_inf.html')).status, 404);
  assert.equal((await fetch(BASE + url, { method: 'HEAD' })).status, 200);
  for (let i = 0; i < 2; i++) {
    const r = await fetch(BASE + url);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /presentationml/);
    assert.ok(!/no-store/.test(r.headers.get('cache-control')));
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(deck));
  }
  assert.equal((await fetch(BASE + url, { method: 'PUT', body: 'x' })).status, 404);
  assert.equal((await fetch(BASE + url.replace(/[a-f0-9]{48}/, '0'.repeat(48)))).status, 404);
  step('PowerPoint lädt die Datei ohne Anmeldung, aber nur mit gültigem Schlüssel');

  // Rechte weg oder abgemeldet: Link sofort ungültig
  const next = async () => BASE + (await mario(`/sheets/${pr}/oeffnen`, {})).path;
  let link = await next();
  await admin(`/classes/${cls}/members/${P.Mario.id}`, null, 'DELETE');
  assert.equal((await fetch(link)).status, 404);
  await admin(`/classes/${cls}/lehrkraefte/${P.Mario.id}`, { faecher: ['*'] }, 'PUT');
  link = await next();
  await mario('/logout', {});
  assert.equal((await fetch(link)).status, 404);
  step('Ohne Rechte oder nach dem Abmelden führt der Link ins Leere');
  server.kill();

  // Ablauf mit gestellter Uhr
  process.env.DATA_DIR = DATA; process.env.MATERIAL_DIR = M;
  const real = Date.now;
  let shift = 0;
  Date.now = () => real() + shift;
  const express = require('express');
  const app = express();
  const db = new Database(path.join(DATA, 'heft.sqlite'));
  const session = db.prepare('SELECT token FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.username = ?').get('admin').token;
  db.close();
  app.use(require('cookie-parser')(), require('../src/auth').loadUser);
  require('../src/original').register(app);
  const s2 = app.listen(0, '127.0.0.1');
  await new Promise((ok) => s2.once('listening', ok));
  const B2 = `http://127.0.0.1:${s2.address().port}`;
  const make = async () => B2 + (await (await fetch(`${B2}/sheets/${pr}/oeffnen`, { method: 'POST', headers: { Cookie: `heft_session=${session}` } })).json()).path.replace('/api', '');
  link = await make();
  shift += 170e3;
  assert.equal((await fetch(link)).status, 200);
  shift += 5e3;
  assert.equal((await fetch(link)).status, 200);
  shift += 60e3;
  assert.equal((await fetch(link)).status, 404);
  link = await make();
  shift += 30e3;
  assert.equal((await fetch(link)).status, 200);
  shift += 61e3;
  assert.equal((await fetch(link)).status, 404, 'eine Minute nach dem ersten Laden');
  link = await make();
  shift += 181e3;
  assert.equal((await fetch(link)).status, 404, 'nie benutzt: nach drei Minuten');
  step('Link läuft ab: 3 Minuten, nach dem ersten Laden 1 Minute');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error(e, log.slice(-3000)); server?.kill(); process.exit(1); });
