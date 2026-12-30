// Reiter „Prüfungen“: Fach, Lernfelder des Fachs und Art. Gegen einen echten Server.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');

const PORT = 4500 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pruefungen-test-'));
const M = path.join(tmp, 'material');
const DATA = path.join(tmp, 'data');
const step = (t) => console.log('✓', t);
let server;
let log = '';

async function start() {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT, DATA_DIR: DATA, MATERIAL_DIR: M, MATERIAL_REPO_URL: '', ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_DIR: path.join(tmp, 'sicherung'), BACKUP_TIME: 'aus', HEFT_PUSH_TEST: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 80; i++) {
    try { await fetch(BASE + '/api/me'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('Server startet nicht');
}
const stop = () => new Promise((ok) => { server.once('exit', ok); server.kill(); });

function client() {
  let cookie = '';
  return async (p, body, method) => {
    const res = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : { buf: Buffer.from(await res.arrayBuffer()) };
    return Array.isArray(data) ? { code: res.status, list: data } : { ...data, code: res.status };
  };
}
const login = async (u) => { const c = client(); assert.equal((await c('/login', { username: u.username, password: u.password })).code, 200); return c; };

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  const write = (rel) => { fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true }); fs.writeFileSync(path.join(M, rel), pdf); };
  write('Informatik/Betriebssysteme/2.7 Rechte/2.7.1 AB Rechte.pdf');
  write('Informatik/Betriebssysteme/00_Prüfungen/Kurzarbeit BS Dateisysteme.pdf');
  write('Informatik/Betriebssysteme/00_Prüfungen/Schulaufgabe Linux praktisch.pdf');
  write('Allgemeinbildende Fächer/Deutsch/00_Prüfungen/Referat.pdf');
  write('TAI11/Prüfungen/Stegreifaufgabe Netz.pdf');
  await start();
  const admin = await login({ username: 'admin', password: 'admin-passwort' });
  const P = {};
  for (const n of ['Luigi', 'Peach', 'Toad']) P[n] = await admin('/teachers', { displayName: n });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const T = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  await admin('/sync', {});
  // Ein Thema ankreuzen: Dann kommen die Prüfungen des Fachs
  const th = await admin(`/classes/${T}/themen`);
  const col = (re) => th.columns.find((c) => re.test(c.title));
  const src = 'Informatik/Betriebssysteme/2.7 Rechte';
  assert.equal((await admin(`/classes/${T}/themen`, { changes: { [src]: col(/^LF2/).id } }, 'PUT')).code, 200);
  await admin(`/classes/${T}/lehrkraefte/${P.Luigi.id}`, { leader: true, faecher: [] }, 'PUT');
  await admin(`/classes/${T}/lehrkraefte/${P.Peach.id}`, { faecher: ['Betriebssysteme'] }, 'PUT');
  await admin(`/classes/${T}/lehrkraefte/${P.Toad.id}`, { faecher: ['Netzwerktechnik'] }, 'PUT');
  const [luigi, peach, toad] = await Promise.all(['Luigi', 'Peach', 'Toad'].map((n) => login(P[n])));
  const nb = (c) => c(`/classes/${T}/notebook`);
  const exam = async (re, c = luigi) => (await nb(c)).sections.filter((s) => s.area === 'pruefung').flatMap((s) => s.items).find((i) => re.test(i.title));
  const put = (c, it, body) => c(`/exams/${it.id}/angaben`, body, 'PUT');

  const cls = (await nb(luigi)).class;
  const felder = (f) => cls.pruefungsFaecher.find((x) => x.fach === f).lernfelder.map((l) => l.title.slice(0, 3));
  assert.deepEqual([felder('Betriebssysteme'), felder('Netzwerktechnik'), felder('Deutsch')], [['LF1', 'LF2'], ['LF3'], []]);
  assert.equal(cls.pruefungsArten.length, 5);
  step('Je Fach nur seine Lernfelder, Deutsch ohne Lernfeld');

  const [ka, sa, ref, steg] = [await exam(/Kurzarbeit/), await exam(/Schulaufgabe/), await exam(/Referat/), await exam(/Stegreif/)];
  assert.deepEqual([ka, sa, ref, steg].map((i) => [i.fach, i.art, i.lernfeld]), [
    ['Betriebssysteme', 'Kurzarbeit', col(/^LF2/).folder], ['Betriebssysteme', 'Schulaufgabe', col(/^LF2/).folder], ['Deutsch', '', ''], [null, 'Stegreifaufgabe', '']]);
  step('Vorgaben: Art aus dem Dateinamen, Lernfeld aus den Themen');

  assert.equal((await put(peach, ka, { lernfeld: col(/^LF1/).folder })).code, 200, 'Lehrkraft des Fachs');
  assert.equal((await put(peach, ka, { art: 'Praktische Note' })).code, 200);
  assert.deepEqual([(await exam(/Kurzarbeit/)).lernfeld, (await exam(/Kurzarbeit/)).art], [col(/^LF1/).folder, 'Praktische Note']);
  assert.equal((await put(luigi, ka, { lernfeld: col(/^LF3/).folder })).code, 400, 'Lernfeld eines anderen Fachs');
  assert.equal((await put(luigi, ref, { lernfeld: col(/^LF1/).folder })).code, 400, 'Deutsch hat kein Lernfeld');
  assert.equal((await put(luigi, ref, { art: 'Quatsch' })).code, 400);
  assert.equal((await put(luigi, ref, { art: 'Mündliche Note' })).code, 200);
  assert.equal((await put(toad, ka, { art: 'Kurzarbeit' })).code, 404, 'fremdes Fach');
  step('Wählen: nur im eigenen Fach und nur passende Lernfelder');

  // Klassenordner: erst mit einem Fach gibt es Lernfelder; wechselt es, gilt das alte Lernfeld nicht mehr
  const fach = (f) => luigi(`/exams/${steg.id}/fach`, { fach: f }, 'PUT');
  assert.equal((await put(luigi, steg, { lernfeld: col(/^LF3/).folder })).code, 400);
  await fach('Netzwerktechnik');
  assert.equal((await put(toad, steg, { lernfeld: col(/^LF3/).folder })).code, 200);
  assert.deepEqual([(await exam(/Stegreif/)).lernfeld, (await exam(/Stegreif/)).fachVonHand], [col(/^LF3/).folder, true]);
  await fach('Betriebssysteme');
  assert.equal((await exam(/Stegreif/)).lernfeld, '');
  step('Prüfung im Klassenordner: Lernfelder richten sich nach dem gewählten Fach');

  // Lernfeld umbenennen: Auswahl bleibt; neuer Abgleich ändert nichts
  const lf1 = col(/^LF1/);
  assert.equal((await luigi(`/classes/${T}/themen/spalten/${lf1.id}`, { title: 'LF1 Neuer Name', fach: 'Betriebssysteme' }, 'PUT')).code, 200);
  await admin('/sync', {});
  assert.deepEqual([(await exam(/Kurzarbeit/)).lernfeld, (await exam(/Kurzarbeit/)).art], ['LF1 Neuer Name', 'Praktische Note']);
  step('Umbenennen und Abgleich: Auswahl bleibt');
  await stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Prüfungen-Tests bestanden.');
})().catch((e) => {
  console.error('✗', e, '\n', log.split('\n').filter((l) => !/\[sync\] info/.test(l)).slice(-20).join('\n'));
  server?.kill();
  process.exit(1);
});
