// Konten, Klassen und Archive löschen: Rechte, Frist, Dateien, Sicherungen. Gegen einen echten Server.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 4900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loeschen-test-'));
const M = path.join(tmp, 'material'), DATA = path.join(tmp, 'data'), SICH = path.join(tmp, 'sicherung');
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
function client() {
  let cookie = '';
  return async (p, body, method, type) => {
    const res = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': type || 'application/json', Cookie: cookie }, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer());
    let j = {};
    try { j = JSON.parse(buf); } catch {}
    return Array.isArray(j) ? { list: j, code: res.status } : { ...j, code: res.status, buf };
  };
}
const login = async (u) => { const c = client(); assert.equal((await c('/login', { username: u.username, password: u.password })).code, 200); return c; };
const open = () => new Database(path.join(DATA, 'heft.sqlite'));
const sql = (q, ...a) => { const d = open(); try { const s = d.prepare(q); return s.reader ? s.all(...a) : s.run(...a); } finally { d.close(); } };
const n = (q, ...a) => Object.values(sql(q, ...a)[0])[0];
const png = (x) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(x)]);
const hat = (dir, name) => [DATA, path.join(SICH, 'dateien')].map((b) => fs.existsSync(path.join(b, dir, name)));

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  for (const k of ['TAI11', 'IT10']) { fs.mkdirSync(`${M}/${k}/LF1 A/1.1 T`, { recursive: true }); fs.writeFileSync(`${M}/${k}/LF1 A/1.1 T/1.1.1 AB X.pdf`, pdf); }
  await start();
  let admin = await login({ username: 'admin', password: 'admin-passwort' });
  const T = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const I = (await admin('/classes', { name: 'IT10', joinAsTeacher: false })).id;
  const luigi = await admin('/teachers', { displayName: 'Luigi' });
  luigi.id = n('SELECT id FROM users WHERE username = ?', luigi.username);
  await admin(`/classes/${T}/lehrkraefte/${luigi.id}`, { leader: true, faecher: ['*'] }, 'PUT');
  const kids = (await admin(`/classes/${T}/students`, { names: 'Peach Test\nToad Test\nYoshi Test' })).created;
  const boo = (await admin(`/classes/${I}/students`, { names: 'Boo Test' })).created[0];
  const [peach, toad, yoshi] = kids;
  for (const k of [...kids, boo]) k.id = n('SELECT id FROM users WHERE username = ?', k.username);
  await admin('/sync', {});
  for (let i = 0; i < 50 && n('SELECT COUNT(*) FROM copies') < 4; i++) await new Promise((r) => setTimeout(r, 100));
  const P = await login(peach), O = await login(toad), L = await login(luigi);
  const copyOf = (k) => n("SELECT c.id FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE c.student_id = ? AND s.kind = 'pdf'", k.id);

  // Peach arbeitet überall ein wenig
  const eigen = (await P('/images', png('nur Peach'), 'POST', 'image/png')).id;
  const beide = (await P('/images', png('beide'), 'POST', 'image/png')).id;
  const page = (text, ...src) => ({ data: { pages: [{ images: src.map((s) => ({ src: s })) }], answers: { a: text } } });
  assert.equal((await P(`/copies/${copyOf(peach)}/layer/student`, page('GEHEIMTEXT-PEACH', eigen, beide), 'PUT')).code, 200);
  assert.equal((await O(`/copies/${copyOf(toad)}/layer/student`, page('Toad', beide), 'PUT')).code, 200);
  assert.equal((await P(`/copies/${copyOf(peach)}/submit`, {})).code, 200);
  assert.equal((await L(`/copies/${copyOf(peach)}/layer/teacher`, { data: { pages: [] } }, 'PUT')).code, 200);
  assert.equal((await L(`/copies/${copyOf(peach)}/feedback/audio?s=2`, Buffer.alloc(300, 7), 'POST', 'audio/webm')).code, 200);
  const audio = n('SELECT audio_file FROM feedback');
  assert.ok((await P(`/classes/${T}/blank`, { title: 'Privat' })).copyId);
  await P(`/classes/${T}/boards`, { title: 'Meine Seite' });
  const deck = await P('/decks', { classId: T, title: 'Klasse', classDeck: true, cards: [{ f: 'a', b: 'b' }] });
  assert.equal(deck.code, 200);
  sql('UPDATE decks SET class_deck = 1');
  await O(`/decks/${n('SELECT id FROM decks')}/karte`, { f: 'c', b: 'd' });
  assert.ok((await admin('/backup/run', {})).ok);
  assert.deepEqual([hat('bilder', eigen), hat('audio', audio)], [[true, true], [true, true]]);
  const voll = (await admin('/backup/komplett.tar.gz')).buf;

  // ---------- Rechte und Bestätigung ----------
  for (const c of [client(), P, L]) for (const [p, b] of [['/loeschen'], ['/loeschen/suche?q=pe'], ['/loeschen/faellig', { ids: [peach.id] }], [`/loeschen/konto/${peach.id}`, { bestaetigung: peach.username }], [`/loeschen/klasse/${T}`, { bestaetigung: 'TAI11' }]]) assert.ok([401, 403].includes((await c(p, b)).code), p);
  assert.equal((await admin(`/loeschen/konto/${peach.id}`, { bestaetigung: 'falsch' })).code, 400);
  assert.equal((await admin(`/loeschen/konto/${peach.id}`, {})).code, 400);
  assert.equal((await admin(`/loeschen/klasse/${T}`, { bestaetigung: 'IT10' })).code, 400);
  assert.equal((await admin(`/loeschen/konto/${n("SELECT id FROM users WHERE username = 'admin'")}`, { bestaetigung: 'admin' })).code, 409);
  assert.equal((await admin('/loeschen/faellig', { ids: [peach.id] })).code, 409, 'nicht fällig');
  let v = await admin('/loeschen');
  assert.deepEqual([v.tage, v.faellig.length, v.spaeter.length], [30, 0, 0]);
  step('Nur der Admin löscht, nur mit Bestätigung; wer noch in der Schule ist, ist nie fällig');

  // ---------- Einzelnes Konto ----------
  const r = await admin(`/loeschen/konto/${peach.id}`, { bestaetigung: peach.username });
  assert.deepEqual([r.code, r.konten, r.dateien], [200, 1, 2], JSON.stringify(r.error));
  assert.equal((await P('/me')).code, 401, 'sofort abgemeldet');
  assert.deepEqual([hat('bilder', eigen), hat('audio', audio), hat('bilder', beide)], [[false, false], [false, false], [true, true]], 'eigene Dateien weg, gemeinsam benutzte bleiben');
  const db = open();
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all())
    for (const f of db.pragma(`table_info(${name})`)) {
      if (['user_id', 'student_id', 'owner_id', 'author_id', 'updated_by', 'by_user', 'created_by', 'started_by', 'resolved_by', 'teacher_id'].includes(f.name)) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${name} WHERE ${f.name} = ?`).pluck().get(peach.id), 0, `${name}.${f.name}`);
    }
  db.close();
  for (const f of ['heft.sqlite', 'heft.sqlite-wal']) assert.ok(!fs.existsSync(path.join(DATA, f)) || !fs.readFileSync(path.join(DATA, f)).includes('GEHEIMTEXT-PEACH'), `Inhalt ist auch in ${f} überschrieben`);
  const cards = JSON.parse(n('SELECT cards FROM decks'));
  assert.deepEqual([cards.length, cards.some((c) => c.by === peach.id), cards.some((c) => c.by === toad.id), n('SELECT user_id FROM decks')], [2, false, true, luigi.id]);
  assert.ok(!/Peach/i.test(fs.readFileSync(path.join(DATA, 'geloescht.json'), 'utf8')), 'Merkliste ohne Namen');
  assert.equal((await O(`/copies/${copyOf(toad)}`)).code, 200);
  step('Konto weg: Blätter, Bilder, Sprachnachricht, auch im Sicherungsordner; Gemeinsames bleibt ohne Namen');

  // ---------- Alte Sicherung ----------
  const einspielen = async (q = '') => {
    const exit = new Promise((ok) => server.once('exit', ok));
    const x = await admin(`/backup/einspielen${q}`, voll, 'POST', 'application/octet-stream');
    assert.equal(x.code, 200, x.error);
    await exit;
    await start();
    admin = await login({ username: 'admin', password: 'admin-passwort' });
  };
  await einspielen();
  assert.equal(n('SELECT COUNT(*) FROM users WHERE id = ?', peach.id), 0, 'bleibt gelöscht');
  assert.deepEqual([hat('bilder', eigen), hat('audio', audio)], [[false, false], [false, false]]);
  await einspielen('?geloeschte=zurueck');
  assert.equal(n('SELECT COUNT(*) FROM users WHERE id = ?', peach.id), 1, 'auf Wunsch zurück');
  assert.equal(hat('bilder', eigen)[0], true);
  step('Alte Sicherung einspielen: Gelöschtes bleibt gelöscht, nach einem Versehen auf Wunsch zurück');

  // ---------- Verlassen und Frist ----------
  assert.equal((await admin(`/classes/${T}/hochstufen`, { name: 'TAI12' })).code, 200);
  const T2 = n("SELECT id FROM classes WHERE name = 'TAI12'");
  assert.equal((await admin('/loeschen')).spaeter.length, 0, 'hochgestuft ist nicht verlassen');
  sql("UPDATE classes SET archived_at = datetime('now', '-3 years') WHERE archived = 1");
  await admin(`/classes/${T2}/members/${yoshi.id}`, undefined, 'DELETE');
  v = await admin('/loeschen');
  assert.deepEqual([v.faellig.length, v.spaeter.map((u) => u.id)], [0, [yoshi.id]], 'ausgetragen zählt ab heute, nicht ab dem alten Archiv');
  await admin(`/classes/${T2}/hochstufen`, { nurArchivieren: true });
  assert.equal((await admin('/loeschen')).spaeter.length, 3);
  await admin(`/classes/${T2}/reaktivieren`, {});
  assert.equal((await admin('/loeschen')).spaeter.length, 1, 'wieder da: Frist endet');
  await admin(`/classes/${T2}/hochstufen`, { nurArchivieren: true });
  // Verlassen am → fällig am: 30 Tage, von Juni bis September frühestens am 30. September
  const jahr = new Date().getFullYear();
  for (const [weg, soll] of [[`${jahr}-01-10`, `${jahr}-02-09`], [`${jahr}-05-31`, `${jahr}-06-30`], [`${jahr}-06-01`, `${jahr}-09-30`], [`${jahr}-07-31`, `${jahr}-09-30`], [`${jahr}-09-15`, `${jahr}-10-15`], [`${jahr}-09-30`, `${jahr}-10-30`]]) {
    sql('UPDATE users SET verlassen_am = ? WHERE id = ?', `${weg} 12:00:00`, toad.id);
    const w = await admin('/loeschen');
    assert.equal([...w.faellig, ...w.spaeter].find((u) => u.id === toad.id).faelligAm, soll, weg);
  }
  // In LLDAP gelöscht: wirklich weg, die Sommerregel gilt nicht
  sql("UPDATE users SET verlassen_am = ?, ldap_fehlt_seit = ? WHERE id = ?", `${jahr}-07-31 12:00:00`, `${jahr}-07-31 12:00:00`, toad.id);
  v = await admin('/loeschen');
  assert.equal([...v.faellig, ...v.spaeter].find((u) => u.id === toad.id).faelligAm, `${jahr}-08-30`);
  sql("UPDATE users SET ldap_fehlt_seit = NULL, verlassen_am = datetime('now', '-28 days') WHERE id = ?", toad.id);
  assert.equal((await admin('/loeschen/faellig', { ids: [toad.id] })).code, 409, 'zwei Tage zu früh');
  sql("UPDATE users SET verlassen_am = datetime('now', '-31 days') WHERE id IN (?, ?)", toad.id, peach.id);
  // Fällt der Testlauf selbst in den Sommer, weiter zurück
  if (!(await admin('/loeschen')).faellig.length) sql("UPDATE users SET verlassen_am = datetime('now', '-1 year', '-31 days') WHERE id IN (?, ?)", toad.id, peach.id);
  v = await admin('/loeschen');
  assert.deepEqual(v.faellig.map((u) => u.id).sort(), [peach.id, toad.id].sort());
  assert.equal((await admin('/loeschen/faellig', { ids: [toad.id, boo.id] })).code, 409, 'alles oder nichts');
  assert.equal(n('SELECT COUNT(*) FROM users WHERE id = ?', toad.id), 1);
  assert.equal((await admin('/loeschen/faellig', { ids: v.faellig.map((u) => u.id) })).konten, 2);
  assert.deepEqual([hat('bilder', beide), hat('bilder', eigen)], [[false, false], [false, false]]);
  step('Frist: 30 Tage ab dem Verlassen, im Sommer frühestens 30. September; der Server prüft selbst nach');

  // ---------- Klassen und Archive ----------
  const arch = n("SELECT id FROM classes WHERE name LIKE 'TAI11 (%'");
  const aName = n('SELECT name FROM classes WHERE id = ?', arch);
  v = await admin('/loeschen');
  assert.equal(v.klassen.find((c) => c.id === T2).nurHier, 0);
  assert.equal(v.klassen.find((c) => c.id === arch).nurHier, 1, 'Yoshi ist nur noch im Archiv');
  assert.deepEqual((({ code, klassen, konten }) => ({ code, klassen, konten }))(await admin(`/loeschen/klasse/${arch}`, { bestaetigung: aName, konten: true })), { code: 200, klassen: 1, konten: 1 });
  assert.equal(n('SELECT COUNT(*) FROM users WHERE id = ?', yoshi.id), 0);
  assert.equal((await admin(`/loeschen/klasse/${I}`, { bestaetigung: 'it10' })).code, 200);
  assert.equal(n('SELECT COUNT(*) FROM users WHERE id = ?', boo.id), 1, 'ohne Haken bleiben die Konten');
  assert.deepEqual((await admin('/loeschen')).spaeter.map((u) => u.id), [boo.id]);
  assert.equal(n('SELECT COUNT(*) FROM sheets WHERE class_id IN (?, ?)', arch, I), 0);
  assert.ok((await admin('/classes', { name: 'IT10', joinAsTeacher: false })).id, 'Name ist wieder frei');
  assert.equal((await admin(`/loeschen/konto/${luigi.id}`, { bestaetigung: luigi.username })).code, 200, 'Lehrkraft');
  const chk = open();
  assert.deepEqual(chk.pragma('foreign_key_check'), []);
  chk.close();
  step('Klassen und Archive, auf Wunsch mit den Konten, die sonst nirgends sind; Lehrkräfte');

  server.kill();
  // ---------- Unbenutzte Dateien ----------
  Object.assign(process.env, { DATA_DIR: DATA, BACKUP_DIR: SICH, MATERIAL_DIR: M, LLDAP_URL: 'aus' });
  await new Promise((ok) => setTimeout(ok, 300));
  const rest = `${'ab'.repeat(16)}.png`;
  fs.writeFileSync(path.join(DATA, 'bilder', rest), 'x');
  fs.writeFileSync(path.join(SICH, 'dateien', 'bilder', rest), 'x');
  require('../src/server');
  const l = require('../src/loeschen');
  assert.equal(l.resteAufraeumen(), 0);
  assert.deepEqual(hat('bilder', rest), [true, true], 'zuerst nur vorgemerkt');
  sql("UPDATE datei_reste SET seit = datetime('now', '-201 days') WHERE name = ?", rest);
  assert.equal(l.resteAufraeumen(), 1);
  assert.deepEqual(hat('bilder', rest), [false, false]);
  step('Unbenutzte Dateien: vorgemerkt, nach 200 Tagen weg');
  console.log('Löschen-Tests bestanden.');
  process.exit(0);
})().catch((e) => { console.error('✗', e); console.error(log.split('\n').slice(-15).join('\n')); server?.kill(); process.exit(1); });
