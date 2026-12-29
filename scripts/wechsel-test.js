// Klassenwechsel und Aufstieg (nichts geht verloren), verschlüsselte Sicherungen. Gegen einen echten Server.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 5400 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wechsel-test-'));
const M = path.join(tmp, 'material');
let DATA = path.join(tmp, 'data'), SICH = path.join(tmp, 'sicherung');
const step = (t) => console.log('✓', t);
let server, log = '';
async function start() {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT, DATA_DIR: DATA, MATERIAL_DIR: M, MATERIAL_REPO_URL: '', ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_DIR: SICH, BACKUP_TIME: 'aus', OCR_LANG: 'aus', LLDAP_URL: 'aus' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/me'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  throw new Error('Server startet nicht');
}
const ende = () => new Promise((ok) => (server.exitCode !== null ? ok() : server.once('exit', ok)));
const stop = () => { server.kill(); return ende(); };
function client() {
  let cookie = '';
  return async (p, body, method, type, extra = {}) => {
    const res = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': type || 'application/json', Cookie: cookie, ...extra }, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer());
    let j = {};
    try { j = JSON.parse(buf); } catch {}
    return Array.isArray(j) ? { list: j, code: res.status } : { ...j, code: res.status, buf };
  };
}
const login = async (u) => { const c = client(); assert.equal((await c('/login', { username: u.username, password: u.password })).code, 200); return c; };
const ADMIN = { username: 'admin', password: 'admin-passwort' };
const sql = (q, ...a) => { const d = new Database(path.join(DATA, 'heft.sqlite')); try { const s = d.prepare(q); return s.reader ? s.all(...a) : s.run(...a); } finally { d.close(); } };
const n = (q, ...a) => { const r = sql(q, ...a)[0]; return r && Object.values(r)[0]; };
const alle = (dir) => fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  // TAI11A und TAI11B nutzen denselben Ordner TAI11
  for (const f of ['LF1 A/1.1 T/1.1.1 AB X', 'LF1 A/1.1 T/1.1.2 AB Y', 'LF1 A/1.1 T/1.1.3 AB Z', '90_Prüfungen/01_Kurzarbeit']) {
    fs.mkdirSync(path.dirname(`${M}/TAI11/${f}`), { recursive: true });
    fs.writeFileSync(`${M}/TAI11/${f}.pdf`, pdf);
  }
  await start();
  let admin = await login(ADMIN);
  const A = (await admin('/classes', { name: 'TAI11A', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const Bk = (await admin('/classes', { name: 'TAI11B', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const luigi = await admin('/teachers', { displayName: 'Luigi' });
  luigi.id = n('SELECT id FROM users WHERE username = ?', luigi.username);
  await admin(`/classes/${A}/lehrkraefte/${luigi.id}`, { leader: true, faecher: ['*'] }, 'PUT');
  const [toad, peach] = (await admin(`/classes/${A}/students`, { names: 'Toad Test\nPeach Test' })).created;
  for (const k of [toad, peach]) k.id = n('SELECT id FROM users WHERE username = ?', k.username);
  await admin('/sync', {});
  const src = sql('SELECT class_id, src, title FROM sheets WHERE removed = 0');
  assert.equal(src.filter((s) => s.class_id === A).length, src.filter((s) => s.class_id === Bk).length, 'beide Klassen haben dasselbe Material');
  const L = await login(luigi);
  let T = await login(toad), P = await login(peach);
  const kopie = (u, k, blatt) => n('SELECT c.id FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE c.student_id = ? AND s.class_id = ? AND s.src LIKE ?', u.id, k, `%${blatt}.pdf%`);
  const seite = (text) => ({ data: { pages: [{}], answers: { a: text } } });
  const schreibe = async (c, id, text) => (await c(`/copies/${id}/layer/student`, seite(text), 'PUT')).code;
  const text = (id) => JSON.parse(n("SELECT data FROM layers WHERE kind = 'student' AND copy_id = ?", id) || '{"answers":{}}').answers.a;

  // ---------- Klassenwechsel ----------
  const x = kopie(toad, A, 'AB X'), y = kopie(toad, A, 'AB Y');
  assert.equal(await schreibe(T, x, 'Toad X'), 200);
  assert.equal(await schreibe(T, y, 'Toad Y'), 200);
  await schreibe(P, kopie(peach, A, 'AB X'), 'Peach X');
  await L(`/copies/${x}/feedback`, { kind: 'text', text: 'Gut' });
  await admin(`/classes/${A}/zeitzuschlag`, { userId: toad.id, percent: 25, minutes: 0 }, 'PUT');
  const E = n("SELECT s.id FROM sheets s JOIN sections c ON c.id = s.section_id WHERE s.class_id = ? AND c.area = 'pruefung'", A);
  assert.equal((await L(`/exams/${E}/start`, {})).code, 200);
  const ex = kopie(toad, A, 'Kurzarbeit');
  assert.equal(await schreibe(T, ex, 'Prüfung Toad'), 200);
  assert.equal((await admin(`/classes/${A}/wechsel`, { userId: toad.id, nach: Bk })).code, 409, 'nicht während der Prüfung');
  await L(`/exams/${E}/collect`, {});
  sql("INSERT INTO decks (user_id, class_id, title, cards) VALUES (?, ?, 'Meine Karten', '[]')", toad.id, A);
  // Blatt Y fehlt in der neuen Klasse zuerst
  const yB = n('SELECT id FROM sheets WHERE class_id = ? AND src LIKE ?', Bk, '%AB Y.pdf%');
  sql('UPDATE sheets SET removed = 1 WHERE id = ?', yB);

  assert.equal((await L(`/classes/${A}/wechsel`, { userId: toad.id, nach: Bk })).code, 403, 'nur wer beide Klassen leitet');
  assert.equal((await T(`/classes/${A}/wechsel`, { userId: toad.id, nach: Bk })).code, 403);
  assert.deepEqual((await admin(`/classes/${A}/wechsel`)).klassen.map((c) => c.name), ['TAI11B']);
  const anzahl = () => n('SELECT COUNT(*) FROM layers');
  const vorher = anzahl();
  const w = await admin(`/classes/${A}/wechsel`, { userId: toad.id, nach: Bk });
  assert.deepEqual([w.code, w.mit, w.dort, w.doppelt], [200, 1, 2, 0]);
  assert.equal(kopie(toad, Bk, 'AB X'), x, 'gleiche Kopie, neue Klasse');
  assert.equal(text(x), 'Toad X');
  assert.equal(anzahl(), vorher, 'kein Eintrag verloren');
  assert.equal(n('SELECT COUNT(*) FROM feedback WHERE copy_id = ?', x), 1);
  assert.equal(n('SELECT percent FROM time_extra WHERE class_id = ? AND user_id = ?', Bk, toad.id), 25);
  assert.equal(n("SELECT class_id FROM decks WHERE title = 'Meine Karten'"), Bk);
  assert.equal(await schreibe(T, x, 'Toad X weiter'), 200, 'schreibt in der neuen Klasse weiter');
  const nb = await T(`/classes/${Bk}/notebook`);
  assert.equal(nb.code, 200);
  assert.ok(!nb.class.archived);
  step('Klassenwechsel: Stand, Korrektur, Karten und Zeitzuschlag kommen mit, Rechte geprüft');

  // ---------- Frühere Klasse: lesen ja, schreiben nein ----------
  const alt = await T(`/classes/${A}/notebook`);
  assert.deepEqual([alt.code, alt.class.archived, alt.class.frueher], [200, true, true]);
  assert.equal((await T(`/copies/${y}`)).code, 200);
  assert.equal((await T(`/copies/${ex}`)).code, 403, 'eingesammelt, noch nicht freigegeben');
  assert.equal((await L(`/exams/${E}/release`, {})).code, 200);
  assert.equal((await T(`/copies/${ex}`)).code, 200);
  assert.notEqual(await schreibe(T, y, 'geht nicht'), 200);
  assert.equal(text(y), 'Toad Y');
  assert.equal((await T(`/copies/${kopie(peach, A, 'AB X')}`)).code, 404);
  assert.equal((await T(`/classes/${A}/members`)).code, 403);
  assert.equal((await T(`/classes/${A}/heft.pdf`)).code, 200);
  assert.equal((await P(`/classes/${Bk}/notebook`)).code, 403);
  assert.ok((await T('/home')).archived.some((c) => c.id === A), 'steht auf der Startseite im Archiv');
  assert.equal(n('SELECT COUNT(*) FROM users WHERE id = ? AND verlassen_am IS NOT NULL', toad.id), 0, 'keine Löschfrist');
  // Alte Klasse lässt sich nicht löschen
  const liste = (await admin('/loeschen')).klassen.find((c) => c.id === A);
  assert.equal(liste.behalten, 1);
  assert.equal((await admin(`/loeschen/klasse/${A}`, { bestaetigung: 'TAI11A' })).code, 409);
  // Die neue Klasse bekommt Y später: Der Stand zieht nach
  sql('UPDATE sheets SET removed = 0 WHERE id = ?', yB);
  await admin('/sync', {});
  assert.equal(kopie(toad, Bk, 'AB Y'), y);
  assert.equal(text(y), 'Toad Y');
  assert.equal(await schreibe(T, y, 'Toad Y weiter'), 200);
  step('Frühere Klasse nur lesen, nicht löschbar; ein später verteiltes Blatt übernimmt den Stand');

  // Zurück, inzwischen in beiden Klassen bearbeitet
  assert.equal((await admin(`/classes/${Bk}/wechsel`, { userId: toad.id, nach: A })).code, 200);
  assert.equal(text(kopie(toad, A, 'AB X')), 'Toad X weiter');
  sql("INSERT INTO memberships (user_id, class_id, role) VALUES (?, ?, 'student')", toad.id, Bk);
  await admin('/sync', {});
  assert.equal(await schreibe(T, kopie(toad, Bk, 'AB X'), 'Toad in B'), 200);
  const zwei = await admin(`/classes/${A}/wechsel`, { userId: toad.id, nach: Bk });
  assert.deepEqual([zwei.code, zwei.doppelt], [200, 1]);
  assert.deepEqual([text(kopie(toad, A, 'AB X')), text(kopie(toad, Bk, 'AB X'))], ['Toad X weiter', 'Toad in B']);
  step('Zurück wechseln; in beiden Klassen bearbeitet: beide Stände bleiben');

  // ---------- Aufstieg ----------
  await admin(`/classes/${Bk}/zeitzuschlag`, { userId: toad.id, percent: 30, minutes: 0 }, 'PUT');
  const auf = await admin(`/classes/${Bk}/hochstufen`, { name: 'TAI12B', schoolYear: '2027/28' });
  assert.equal(auf.code, 200, JSON.stringify(auf.error));
  const N = n("SELECT id FROM classes WHERE name = 'TAI12B'");
  assert.equal(n('SELECT percent FROM time_extra WHERE class_id = ? AND user_id = ?', N, toad.id), 30);
  assert.equal(text(kopie(toad, Bk, 'AB X')), 'Toad in B');
  assert.equal((await T(`/copies/${kopie(toad, Bk, 'AB X')}`)).code, 200);
  assert.equal((await admin('/loeschen')).klassen.find((c) => c.id === Bk).behalten, 1);
  step('Aufstieg: alles bleibt lesbar, Zeitzuschlag kommt mit, Archiv nicht löschbar');

  // ---------- Verschlüsselte Sicherung ----------
  const PW1 = 'Pilz Wolke Rohr Stern 1', PW2 = 'Neues Passwort 99';
  await admin('/images', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('GEHEIMBILD')]), 'POST', 'image/png');
  assert.ok((await admin('/backup/run', {})).ok);
  assert.ok(alle(`${SICH}/dateien`).some((f) => fs.readFileSync(f).includes('GEHEIMBILD')));
  assert.equal((await L('/backup/passwort', { passwort: PW1, wiederholung: PW1, aufgehoben: true })).code, 403);
  for (const b of [{ passwort: 'kurz', wiederholung: 'kurz', aufgehoben: true }, { passwort: 'Pilz-Königreich 2026', wiederholung: 'Pilz-Königreich 2026', aufgehoben: true }, { passwort: PW1, wiederholung: 'x', aufgehoben: true }, { passwort: PW1, wiederholung: PW1 }]) assert.equal((await admin('/backup/passwort', b)).code, 400);
  let r = await admin('/backup/passwort', { passwort: PW1, wiederholung: PW1, aufgehoben: true });
  assert.ok(r.ok && r.gesichert, JSON.stringify(r));
  const lesbar = () => alle(`${SICH}/dateien`).filter((f) => !f.endsWith('.sicher.zip') && !f.endsWith('geloescht.json'));
  assert.deepEqual(lesbar(), []);
  assert.ok(!alle(SICH).some((f) => fs.readFileSync(f).includes('GEHEIMBILD')));
  assert.ok(!alle(SICH).some((f) => /passwort/.test(f)), 'Passwort liegt nicht bei der Sicherung');
  assert.equal(fs.statSync(path.join(DATA, 'sicherung-passwort.json')).mode & 0o077, 0);
  assert.ok(!fs.existsSync(path.join(DATA, 'heft.sqlite.sicherung')), 'kein lesbarer Rest');
  let st = await admin('/backup');
  assert.ok(st.passwort && !st.buf.includes(PW1));
  const erste = st.list.find((f) => f.geheim).file;
  assert.ok(/^heft-.*\.zip$/.test(erste) && st.list.some((f) => !f.geheim), 'alte Sicherungen bleiben');
  const kopfzeile = (...p) => ({ 'x-sicherung-passwort': Buffer.from(JSON.stringify(p)).toString('base64') });
  const ganz = (await admin('/backup/komplett')).buf;
  assert.equal(ganz.toString('latin1', 0, 2), 'PK');
  const sieben = ['7z', '7zz'].find((x) => !spawnSync(x, ['i']).error);
  if (sieben) {
    const G = path.join(tmp, 'g');
    fs.mkdirSync(G);
    fs.writeFileSync(`${G}/x.zip`, ganz);
    assert.notEqual(spawnSync(sieben, ['t', '-pfalsch', `${G}/x.zip`]).status, 0);
    const z = spawnSync(sieben, ['x', `-p${PW1}`, `-o${G}/aus`, `${G}/x.zip`]);
    assert.equal(z.status, 0, String(z.stdout));
    const l = alle(`${G}/aus`);
    assert.ok(fs.existsSync(`${G}/aus/heft.sqlite`) && l.some((f) => fs.readFileSync(f).includes('GEHEIMBILD')) && !l.some((f) => /passwort/.test(f)));
    for (const f of [path.join(SICH, 'db', erste), alle(`${SICH}/dateien`).find((x) => x.endsWith('.sicher.zip'))]) assert.equal(spawnSync(sieben, ['t', `-p${PW1}`, f]).status, 0, f);
    // Umgekehrt: mit 7-Zip neu gepackt lässt sie sich auch öffnen
    spawnSync(sieben, ['a', '-tzip', '-mem=AES256', `-p${PW1}`, `${G}/neu.zip`, '.'], { cwd: `${G}/aus` });
    const w = await admin('/backup/auswahl', fs.readFileSync(`${G}/neu.zip`), 'POST', 'application/octet-stream', kopfzeile(PW1));
    assert.ok(w.code === 200 && w.mitDateien, w.error);
    step('Sicherung geht mit 7-Zip auf und enthält das Passwort nicht');
  }
  step('Passwort festgelegt: alles im Sicherungsordner verschlüsselt');

  await new Promise((ok) => setTimeout(ok, 1100)); // Dateiname enthält die Sekunde
  // Passwort ändern, ältere Sicherung mit altem Passwort einzeln öffnen
  r = await admin('/backup/passwort', { passwort: PW2, wiederholung: PW2, aufgehoben: true });
  assert.ok(r.ok && r.gesichert, JSON.stringify(r));
  assert.ok(!fs.readFileSync(path.join(DATA, 'sicherung-passwort.json'), 'utf8').includes(PW1), 'altes Passwort vergessen');
  r = await admin(`/backup/auswahl/${erste}`, undefined, 'POST');
  assert.deepEqual([r.code, r.passwort], [400, true]);
  r = await admin(`/backup/auswahl/${erste}`, undefined, 'POST', null, kopfzeile('falsch falsch', PW1));
  assert.equal(r.code, 200, r.error);
  await schreibe(P, kopie(peach, A, 'AB X'), 'Peach kaputt');
  r = await admin('/backup/teil', { token: r.token, art: 'konto', id: peach.id });
  assert.equal(r.code, 200, r.error);
  assert.equal(text(kopie(peach, A, 'AB X')), 'Peach X');
  assert.equal(n('SELECT COUNT(*) FROM fruehere_klassen WHERE user_id = ?', toad.id), 1);
  // Alles einspielen aus der Liste
  r = await admin(`/backup/einspielen/${erste}`, undefined, 'POST');
  assert.deepEqual([r.code, r.passwort], [400, true]);
  r = await admin(`/backup/einspielen/${erste}`, undefined, 'POST', null, kopfzeile(PW1));
  assert.equal(r.code, 200, r.error);
  await ende();
  await start();
  admin = await login(ADMIN);
  assert.equal(text(kopie(toad, Bk, 'AB X')), 'Toad in B');
  assert.ok((await admin('/backup')).passwort, 'Passwort bleibt nach dem Einspielen');
  step('Passwort geändert, ältere Sicherung mit dem alten geöffnet, einzeln und ganz eingespielt');

  // Neuer Server
  await stop();
  DATA = path.join(tmp, 'data2');
  SICH = path.join(tmp, 'sicherung2');
  await start();
  admin = await login(ADMIN);
  const hoch = (h) => admin('/backup/einspielen', ganz, 'POST', 'application/octet-stream', h);
  r = await hoch({});
  assert.deepEqual([r.code, r.passwort], [400, true]);
  r = await admin('/backup/einspielen', ganz.subarray(0, ganz.length - 50), 'POST', 'application/octet-stream', kopfzeile(PW1));
  assert.ok(r.code === 400 && !r.passwort && /beschädigt/.test(r.error), r.error);
  r = await hoch(kopfzeile(PW1));
  assert.equal(r.code, 200, r.error);
  await ende();
  await start();
  T = await login(toad);
  assert.equal(text(kopie(toad, Bk, 'AB X')), 'Toad in B');
  assert.equal((await T(`/copies/${kopie(toad, Bk, 'AB X')}`)).code, 200);
  assert.ok(alle(DATA).some((f) => fs.readFileSync(f).includes('GEHEIMBILD')));
  assert.ok(!fs.existsSync(path.join(DATA, 'sicherung-passwort.json')));
  step('Umzug auf einen neuen Server mit Passwort, beschädigte Datei abgelehnt');

  await stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Tests für Klassenwechsel und Verschlüsselung bestanden.');
})().catch((e) => {
  console.error('✗', e, '\n', log.split('\n').filter((l) => !/\[sync\] info/.test(l)).slice(-20).join('\n'));
  server?.kill();
  process.exit(1);
});
