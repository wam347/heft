// Lernpfad und Lernkarte am echten Server: Schalter, Stationen, Lernstand, Fächer, Prüfung, Hochstufen.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 4800 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lernpfad-test-'));
const M = path.join(tmp, 'material');
const DATA = path.join(tmp, 'data');
process.env.DATA_DIR = path.join(tmp, 'data2'); // für die Module, die der Test selbst lädt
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
  const c = async (p, body, method) => {
    const res = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : {};
    return Array.isArray(data) ? { code: res.status, list: data } : { ...data, code: res.status };
  };
  c.cookie = () => cookie;
  return c;
}
const login = async (u) => { const c = client(); assert.equal((await c('/login', { username: u.username, password: u.password })).code, 200); return c; };

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  const write = (rel, data = pdf) => { fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true }); fs.writeFileSync(path.join(M, rel), data); };
  const NETZ = 'TAI11/LF3 Netzwerktechnik/3.1 Adressen';
  for (const i of [1, 2, 3]) write(`${NETZ}/3.1.${i} AB Blatt ${i}.pdf`);
  write(`${NETZ}/_Zusatz/_Lernkarten 3.1.1 Blatt 1.csv`, 'Vorderseite;Rückseite;Hinweis\nIP;Adresse;\n');
  write(`${NETZ}/_Zusatz/_Kompetenzen.txt`, '3.1.1, 3.1.2: Ich kann IP-Adressen planen.\n3.1.3: Ich kann MAC-Adressen erklären.\n');
  write('TAI11/LF2 Betriebssysteme/2.1 Aufbau/2.1.1 AB System.pdf');
  write('TAI11/LF2 Betriebssysteme/2.1 Aufbau/2.1.2 IB Spickzettel.pdf');
  write('TAI11/Prüfungen/Kurzarbeit.pdf');
  await start();
  const admin = await login({ username: 'admin', password: 'admin-passwort' });
  const P = {};
  for (const n of ['Peach', 'Toad']) P[n] = await admin('/teachers', { displayName: n });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const T = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const kids = (await admin(`/classes/${T}/students`, { names: 'Olena Test\nMehmet Test' })).created;
  await admin('/sync', {});
  for (const c of (await admin(`/classes/${T}/themen`)).columns) await admin(`/classes/${T}/themen/spalten/${c.id}`, { title: c.title, fach: /LF3/.test(c.title) ? 'Netz' : 'System' }, 'PUT');
  await admin(`/classes/${T}/lehrkraefte/${P.Peach.id}`, { faecher: ['Netz'] }, 'PUT');
  const [peach, toad] = await Promise.all(['Peach', 'Toad'].map((n) => login(P[n])));
  const [olena, mehmet] = await Promise.all(kids.map(login));
  const sdb = new Database(path.join(DATA, 'heft.sqlite'), { fileMustExist: true });
  const o = sdb.prepare('SELECT id FROM users WHERE username = ?').pluck().get(kids[0].username);
  sdb.prepare("UPDATE versions SET fields_json = ? WHERE sheet_id IN (SELECT id FROM sheets WHERE path NOT LIKE '%2.1.2%')").run(JSON.stringify([{ id: 'a', type: 'text' }]));
  const punkte = (nr, score) => assert.equal(sdb.prepare("UPDATE copies SET score = ?, max_score = 10, status = 'abgegeben' WHERE student_id = ? AND sheet_id = (SELECT id FROM sheets WHERE class_id = ? AND path LIKE ?)").run(score, o, T, `%/${nr} %`).changes, 1);
  const L = `/classes/${T}/lernpfad`;
  const IP = 'Ich kann IP-Adressen planen.', MAC = 'Ich kann MAC-Adressen erklären.', AUF = 'Ich kann Aufgaben zum Thema „Aufbau“ lösen.';
  const flach = (r) => Object.fromEntries(r.stationen.map((s) => [s.text, s]));

  // ---------- Schalter ----------
  assert.equal((await olena(`/classes/${T}/notebook`)).class.lernpfad, false, 'am Anfang aus');
  assert.equal((await olena(L)).code, 404);
  assert.equal((await olena(L, { an: true }, 'PUT')).code, 403);
  assert.equal((await toad(L, { an: true }, 'PUT')).code, 403, 'fremde Klasse');
  assert.equal((await peach(L, { an: true }, 'PUT')).an, true);
  assert.equal((await olena(`/classes/${T}/notebook`)).class.lernpfad, true);
  assert.ok((await olena('/offline/list')).urls.includes(`/api${L}`), 'auch offline');
  step('Schalter je Klasse, nur Lehrkräfte der Klasse');

  // ---------- Stationen ----------
  const titel = Object.fromEntries((await olena(`/classes/${T}/notebook`)).sections.flatMap((s) => s.items).map((i) => [i.id, i.title]));
  let r = flach(await olena(L));
  assert.deepEqual(Object.keys(r).sort(), [AUF, IP, MAC].sort());
  assert.equal(r[IP].blaetter.length, 2, 'Lernkarten haben ihren eigenen Reiter');
  assert.ok(r[IP].blaetter.every((id) => titel[id]), 'jedes Blatt steht auch in der Liste');
  assert.equal(r[IP].stand, 'offen');
  punkte('3.1.1', 9);
  punkte('3.1.2', 5);
  r = flach(await olena(L));
  assert.deepEqual([r[IP].stand, r[IP].geschafft, r[IP].noetig], ['unterwegs', 1, 2]);
  punkte('3.1.2', 8);
  assert.equal(flach(await olena(L))[IP].stand, 'erreicht');
  assert.equal(flach(await mehmet(L))[IP].stand, 'offen', 'jeder sieht nur seinen Stand');
  step('Stationen und Lernstand wie bei den Kompetenzen');

  // ---------- Lehrkraft ----------
  r = flach(await peach(L));
  assert.deepEqual(Object.keys(r).sort(), [IP, MAC].sort(), 'nur das eigene Fach');
  assert.ok(Object.values(r).every((s) => s.stand === undefined), 'ohne Lernstand');
  assert.equal((await toad(L)).code, 403);
  step('Vorschau für Lehrkräfte');

  // ---------- Prüfung und Schuljahr ----------
  sdb.prepare("UPDATE classes SET exam_sheet_id = (SELECT id FROM sheets WHERE class_id = ? AND path LIKE '%Kurzarbeit%') WHERE id = ?").run(T, T);
  assert.equal((await olena(L)).code, 409);
  sdb.prepare('UPDATE classes SET exam_sheet_id = NULL WHERE id = ?').run(T);
  const neu = (await admin(`/classes/${T}/hochstufen`, { name: 'TAI12', schoolYear: '2027/28' })).newClassId;
  assert.equal((await olena(`/classes/${neu}/notebook`)).class.lernpfad, true, 'zieht mit um');
  assert.equal((await olena(L)).code, 200, 'Archiv bleibt lesbar');
  assert.equal((await admin(L, { an: false }, 'PUT')).code, 409);
  step('Prüfung sperrt, Hochstufen nimmt den Schalter mit');
  sdb.close();
  await stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\nAlles in Ordnung.');
  process.exit(0);
})().catch((e) => { console.error(e); console.error(log.slice(-2000)); server?.kill(); process.exit(1); });
