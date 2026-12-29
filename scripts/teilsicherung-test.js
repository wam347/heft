// Ein Konto oder eine Klasse einzeln aus einer Sicherung zurückholen. Gegen einen echten Server.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 5000 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teil-test-'));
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
  for (const k of ['TAI11', 'IT10']) {
    fs.mkdirSync(`${M}/${k}/LF1 A/1.1 T`, { recursive: true });
    for (const b of ['1.1.1 AB X', '1.1.2 AB Y']) fs.writeFileSync(`${M}/${k}/LF1 A/1.1 T/${b}.pdf`, pdf);
  }
  await start();
  let admin = await login({ username: 'admin', password: 'admin-passwort' });
  const T = (await admin('/classes', { name: 'IT10', joinAsTeacher: false })) && (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const I = n("SELECT id FROM classes WHERE name = 'IT10'");
  const luigi = await admin('/teachers', { displayName: 'Luigi' });
  luigi.id = n('SELECT id FROM users WHERE username = ?', luigi.username);
  await admin(`/classes/${T}/lehrkraefte/${luigi.id}`, { leader: true, faecher: ['*'] }, 'PUT');
  const boo = (await admin(`/classes/${I}/students`, { names: 'Boo Test' })).created[0];
  const [toad, peach] = (await admin(`/classes/${T}/students`, { names: 'Toad Test\nPeach Test' })).created;
  for (const k of [peach, toad, boo]) k.id = n('SELECT id FROM users WHERE username = ?', k.username);
  await admin('/sync', {});
  for (let i = 0; i < 50 && n('SELECT COUNT(*) FROM copies') < 6; i++) await new Promise((r) => setTimeout(r, 100));
  let P = await login(peach);
  const O = await login(toad), B = await login(boo), L = await login(luigi);
  const copyOf = (k, blatt = 'X') => n("SELECT c.id FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE c.student_id = ? AND s.path LIKE ?", k.id, `%AB ${blatt}.pdf%`);
  const page = (text, ...src) => ({ data: { pages: [{ images: src.map((s) => ({ src: s })) }], answers: { a: text } } });
  const write = async (c, k, blatt, text, ...img) => assert.equal((await c(`/copies/${copyOf(k, blatt)}/layer/student`, page(text, ...img), 'PUT')).code, 200);
  const text = (k, blatt) => JSON.parse(sql("SELECT data FROM layers WHERE kind = 'student' AND copy_id = ?", copyOf(k, blatt))[0]?.data || '{"answers":{}}').answers.a;

  // ---------- Stand der Sicherung ----------
  const bild = (await P('/images', png('Peach'), 'POST', 'image/png')).id;
  await write(P, peach, 'X', 'Peach alt', bild);
  await write(O, toad, 'X', 'Toad alt');
  await write(B, boo, 'X', 'Boo alt');
  assert.equal((await P(`/copies/${copyOf(peach)}/submit`, {})).code, 200);
  assert.equal((await L(`/copies/${copyOf(peach)}/feedback/audio?s=2`, Buffer.alloc(300, 7), 'POST', 'audio/webm')).code, 200);
  const audio = n('SELECT audio_file FROM feedback');
  const leer = (await P(`/classes/${T}/blank`, { title: 'Privat' })).copyId;
  assert.equal((await P(`/copies/${leer}/layer/student`, page('eigene Seite'), 'PUT')).code, 200);
  assert.equal((await P(`/classes/${T}/boards`, { title: 'Meine Seite' })).code, 200);
  const board = n('SELECT id FROM boards');
  sql("INSERT INTO board_items (board_id, id, page, kind, data, rev, author_id) VALUES (?, 'i1', 0, 'text', '{\"t\":\"auf der Seite\"}', 1, ?)", board, peach.id);
  sql('UPDATE boards SET rev = 1');
  assert.equal((await P('/decks', { classId: T, title: 'Stapel', cards: [{ f: 'a', b: 'b' }] })).code, 200);
  const deck = n('SELECT id FROM decks');
  sql("INSERT INTO card_progress (user_id, deck, card, box) VALUES (?, ?, 'k', 3)", peach.id, `d${deck}`);
  sql("INSERT INTO todos (user_id, text, copy_id) VALUES (?, 'lernen', ?)", peach.id, copyOf(peach));
  sql("INSERT INTO notepads (user_id, text) VALUES (?, 'Notiz Peach')", peach.id);
  sql("INSERT INTO vocab (class_id, owner_id, term) VALUES (?, NULL, 'Klassenwort'), (?, ?, 'Peachwort')", T, T, peach.id);
  sql("INSERT INTO jobs (id, class_id, teacher_id, title, def, day) VALUES (1, ?, ?, 'Auftrag', '{}', '2026-12-29')", T, luigi.id);
  sql("INSERT INTO job_groups (id, job_id, name) VALUES (1, 1, 'A')");
  sql('INSERT INTO job_members (job_id, group_id, user_id) VALUES (1, 1, ?), (1, 1, ?)', peach.id, toad.id);
  sql("INSERT INTO job_fields (group_id, key, value, by_user) VALUES (1, 'x', 'Gruppe alt', ?)", peach.id);
  assert.ok((await admin('/backup/run', {})).ok);
  const liste = (await admin('/backup')).list[0].file;
  const voll = (await admin('/backup/komplett.tar.gz')).buf;
  const nacht = fs.readFileSync(path.join(SICH, 'db', liste));
  const oeffnen = async (full) => {
    const r = full ? await admin('/backup/auswahl', voll, 'POST', 'application/octet-stream') : await admin(`/backup/auswahl/${liste}`, undefined, 'POST');
    assert.equal(r.code, 200, r.error);
    return r;
  };
  const heil = () => { const x = open(); try { assert.deepEqual(x.pragma('foreign_key_check'), []); assert.equal(x.pragma('integrity_check', { simple: true }), 'ok'); } finally { x.close(); } };
  const neustart = async () => {
    const exit = new Promise((ok) => server.once('exit', ok));
    server.kill();
    await exit;
    await start();
    admin = await login({ username: 'admin', password: 'admin-passwort' });
  };

  // Ältere Sicherung ohne neuere Spalten und Tabellen
  const uralt = path.join(tmp, 'uralt.sqlite');
  fs.writeFileSync(uralt, require('zlib').gunzipSync(nacht));
  const ua = new Database(uralt);
  ua.pragma('foreign_keys = OFF');
  for (const [t, c] of [['users', 'verlassen_am'], ['users', 'ldap'], ['classes', 'archived'], ['boards', 'share_class'], ['decks', 'class_deck'], ['copies', 'kopf_json']]) ua.exec(`ALTER TABLE ${t} DROP COLUMN ${c}`);
  for (const t of ['job_members', 'job_fields', 'job_groups', 'jobs', 'polls', 'poll_counts', 'time_extra']) ua.exec(`DROP TABLE ${t}`);
  ua.close();
  let alt = await admin('/backup/auswahl', fs.readFileSync(uralt), 'POST', 'application/octet-stream');
  assert.deepEqual([alt.code, alt.klassen.length, alt.konten.length], [200, 2, 4], alt.error);
  for (const x of [{ art: 'konto', id: peach.id }, { art: 'klasse', id: T }]) {
    const y = await admin('/backup/teil', { token: alt.token, ...x });
    assert.deepEqual([y.code, y.konten, y.klassen], [200, 0, 0], y.error);
  }
  step('Sicherung einer älteren Version lässt sich öffnen');

  // ---------- Rechte ----------
  let s = await oeffnen();
  for (const c of [client(), P, L]) for (const [p, b, m] of [[`/backup/auswahl/${liste}`, undefined, 'POST'], ['/backup/auswahl', {}, 'POST'], ['/backup/auswahl', undefined, 'DELETE'], ['/backup/teil', { token: s.token, art: 'konto', id: peach.id }]]) assert.ok([401, 403].includes((await c(p, b, m)).code), p);
  assert.equal((await admin('/backup/teil', { token: 'falsch', art: 'konto', id: peach.id })).code, 409);
  assert.equal((await admin('/backup/teil', { token: s.token, art: 'x', id: 1 })).code, 400);
  assert.equal((await admin('/backup/teil', { token: s.token, art: 'konto', id: 9999 })).code, 409);
  assert.equal((await admin('/backup/auswahl', Buffer.from('kein backup'), 'POST', 'application/octet-stream')).code, 400);
  assert.ok(!s.konten.some((u) => u.username === 'admin'));
  step('Nur der Admin, nur mit geöffneter Sicherung');

  // ---------- Vorhandenes Konto ----------
  sql("UPDATE layers SET data = replace(data, 'Peach alt', 'Peach kaputt'), rev = rev + 1 WHERE kind = 'student' AND copy_id = ?", copyOf(peach));
  assert.equal(text(peach, 'X'), 'Peach kaputt');
  await write(P, peach, 'Y', 'Peach neu');
  await write(O, toad, 'X', 'Toad neu');
  const revVor = n("SELECT rev FROM layers WHERE kind = 'student' AND copy_id = ?", copyOf(peach));
  s = await oeffnen();
  assert.equal(s.konten.find((u) => u.id === peach.id).stand, 'da');
  let r = await admin('/backup/teil', { token: s.token, art: 'konto', id: peach.id });
  assert.deepEqual([r.code, r.blaetter, r.konten], [200, 1, 0], r.error);
  assert.deepEqual([text(peach, 'X'), text(peach, 'Y'), text(toad, 'X'), text(boo, 'X')], ['Peach alt', 'Peach neu', 'Toad neu', 'Boo alt'], 'nur Peach, und nur was in der Sicherung bearbeitet war');
  assert.ok(n("SELECT rev FROM layers WHERE kind = 'student' AND copy_id = ?", copyOf(peach)) > revVor, 'offene Geräte merken es');
  assert.equal((await P('/me')).code, 200, 'Anmeldung bleibt');
  assert.equal(n('SELECT COUNT(*) FROM feedback'), 1);
  assert.deepEqual(['decks', 'todos', 'notepads', 'boards'].map((t) => n(`SELECT COUNT(*) FROM ${t}`)), [1, 1, 1, 1], 'nichts doppelt');
  r = await admin('/backup/teil', { token: s.token, art: 'konto', id: peach.id });
  assert.equal(r.blaetter, 0, 'zweites Mal: schon gleich');
  heil();
  assert.ok(fs.readFileSync(path.join(SICH, 'db', liste)).equals(nacht), 'Sicherung unverändert');
  assert.ok((await admin('/backup')).list.some((f) => f.art === 'vor-einspielen'), 'vorher gesichert');
  step('Vorhandenes Konto: alter Stand zurück, später Bearbeitetes und alle anderen bleiben');

  // ---------- Gelöschtes Konto, Nummer inzwischen neu vergeben ----------
  assert.equal((await admin(`/loeschen/konto/${peach.id}`, { bestaetigung: peach.username })).code, 200);
  const yoshi = (await admin(`/classes/${I}/students`, { names: 'Yoshi Neu' })).created[0];
  yoshi.id = n('SELECT id FROM users WHERE username = ?', yoshi.username);
  assert.equal(yoshi.id, peach.id, 'dieselbe Nummer');
  sql("UPDATE users SET created_at = '2027-01-01 00:00:00' WHERE id = ?", yoshi.id);
  s = await oeffnen();
  assert.equal(s.konten.find((u) => u.username === peach.username).stand, 'weg');
  const alteNr = peach.id;
  r = await admin('/backup/teil', { token: s.token, art: 'konto', id: alteNr });
  assert.deepEqual([r.code, r.konten, r.blaetter, r.fehlen], [200, 1, 2, 2], r.error);
  peach.id = n('SELECT id FROM users WHERE username = ?', peach.username);
  assert.notEqual(peach.id, yoshi.id);
  assert.equal(n('SELECT display_name FROM users WHERE id = ?', yoshi.id), 'Yoshi Neu');
  assert.equal(n('SELECT COUNT(*) FROM layers l JOIN copies c ON c.id = l.copy_id WHERE c.student_id = ?', yoshi.id), 0, 'nichts beim falschen Konto');
  assert.equal(text(peach, 'X'), 'Peach alt');
  s = await oeffnen(true);
  assert.equal(s.konten.find((u) => u.username === peach.username).stand, 'da', 'auch mit neuer Nummer wiedererkannt');
  r = await admin('/backup/teil', { token: s.token, art: 'konto', id: alteNr });
  assert.deepEqual([r.dateien, r.fehlen, hat('bilder', bild)[0], hat('audio', audio)[0]], [2, 0, true, true], 'Dateien aus der kompletten Sicherung');
  P = await login(peach);
  assert.equal((await P(`/copies/${copyOf(peach)}`)).code, 200);
  assert.deepEqual([n('SELECT text FROM notepads WHERE user_id = ?', peach.id), n('SELECT COUNT(*) FROM decks WHERE user_id = ?', peach.id), n('SELECT COUNT(*) FROM boards WHERE owner_id = ?', peach.id), n('SELECT COUNT(*) FROM vocab WHERE owner_id = ?', peach.id), n('SELECT COUNT(*) FROM todos WHERE user_id = ? AND copy_id = ?', peach.id, copyOf(peach)), n('SELECT COUNT(*) FROM job_members WHERE user_id = ?', peach.id)], ['Notiz Peach', 1, 1, 1, 1, 1]);
  assert.equal(n('SELECT deck FROM card_progress WHERE user_id = ?', peach.id), `d${n('SELECT id FROM decks WHERE user_id = ?', peach.id)}`);
  heil();
  await neustart();
  assert.equal(n('SELECT COUNT(*) FROM users WHERE username = ?', peach.username), 1, 'gilt nicht mehr als gelöscht');
  step('Gelöschtes Konto kommt mit Blättern, Bildern und Stapeln zurück, auch wenn die Nummer vergeben ist');

  // Eine Klassenliste entsteht in derselben Sekunde: Toad darf nicht auf Peachs neue Nummer fallen
  assert.equal(n('SELECT COUNT(DISTINCT created_at) FROM users WHERE id IN (?, ?)', peach.id, toad.id), 1);
  assert.equal((await admin(`/loeschen/konto/${toad.id}`, { bestaetigung: toad.username })).code, 200);
  const peachBlaetter = sql('SELECT l.* FROM layers l JOIN copies c ON c.id = l.copy_id WHERE c.student_id = ?', peach.id);
  s = await oeffnen();
  r = await admin('/backup/teil', { token: s.token, art: 'konto', id: s.konten.find((u) => u.username === toad.username).id });
  assert.deepEqual([r.code, r.konten], [200, 1], r.error);
  toad.id = n('SELECT id FROM users WHERE username = ?', toad.username);
  assert.deepEqual(sql('SELECT l.* FROM layers l JOIN copies c ON c.id = l.copy_id WHERE c.student_id = ?', peach.id), peachBlaetter);
  assert.equal(text(toad, 'X'), 'Toad alt');
  step('Konten aus derselben Klassenliste werden nicht verwechselt');

  // ---------- Klasse ----------
  assert.equal((await admin(`/loeschen/klasse/${T}`, { bestaetigung: 'TAI11', konten: true })).code, 200);
  assert.equal(n('SELECT COUNT(*) FROM users WHERE username IN (?, ?)', peach.username, toad.username), 0);
  const Z = (await admin('/classes', { name: 'TAI11', schoolYear: '2027/28', joinAsTeacher: false })).id;
  sql("UPDATE classes SET created_at = '2027-01-01 00:00:00' WHERE id = ?", Z);
  s = await oeffnen(true);
  const alteKlasse = s.klassen.find((c) => c.name === 'TAI11');
  assert.deepEqual([alteKlasse.stand, alteKlasse.kontenWeg], ['weg', 2]);
  const zaehlen = () => ['users', 'classes', 'sheets', 'copies', 'layers', 'boards', 'memberships'].map((t) => n(`SELECT COUNT(*) FROM ${t}`));
  for (let i = 0; i < 20; i++) await new Promise((ok) => setTimeout(ok, 50));
  const vor = zaehlen();
  r = await admin('/backup/teil', { token: s.token, art: 'klasse', id: alteKlasse.id, konten: true });
  assert.equal(r.code, 409);
  assert.match(r.error, /zuerst archivieren/);
  assert.deepEqual(zaehlen(), vor, 'nach einem Fehler ist nichts geändert');
  assert.equal((await admin(`/classes/${Z}/hochstufen`, { nurArchivieren: true })).code, 200);
  const booVor = sql('SELECT l.* FROM layers l JOIN copies c ON c.id = l.copy_id WHERE c.student_id = ?', boo.id);
  r = await admin('/backup/teil', { token: s.token, art: 'klasse', id: alteKlasse.id, konten: true });
  assert.deepEqual([r.code, r.klassen, r.konten, r.fehlen, r.ohneBlatt], [200, 1, 2, 0, 0], r.error);
  const T3 = n("SELECT id FROM classes WHERE name = 'TAI11'");
  assert.notEqual(T3, Z);
  for (const k of [peach, toad]) k.id = n('SELECT id FROM users WHERE username = ?', k.username);
  assert.equal(n("SELECT COUNT(*) FROM memberships WHERE class_id = ? AND role = 'student'", T3), 2);
  assert.equal(n('SELECT COUNT(*) FROM memberships WHERE class_id = ? AND user_id = ?', T3, luigi.id), 1);
  assert.equal(n('SELECT COUNT(*) FROM teacher_subjects WHERE class_id = ?', T3), 1);
  assert.deepEqual([text(peach, 'X'), text(toad, 'X')], ['Peach alt', 'Toad alt']);
  assert.deepEqual([n('SELECT value FROM job_fields'), n('SELECT COUNT(*) FROM job_members'), n('SELECT COUNT(*) FROM vocab WHERE class_id = ?', T3), n('SELECT COUNT(*) FROM boards WHERE class_id = ?', T3), n("SELECT COUNT(*) FROM board_items WHERE data LIKE '%auf der Seite%' AND deleted = 0"), n('SELECT COUNT(*) FROM decks WHERE class_id = ?', T3)], ['Gruppe alt', 2, 2, 1, 1, 1]);
  assert.deepEqual(sql('SELECT l.* FROM layers l JOIN copies c ON c.id = l.copy_id WHERE c.student_id = ?', boo.id), booVor, 'andere Klasse unverändert');
  heil();
  P = await login(peach);
  assert.equal((await P(`/copies/${copyOf(peach)}`)).code, 200);
  await neustart();
  await admin('/sync', {});
  await new Promise((ok) => setTimeout(ok, 1500));
  assert.deepEqual([n("SELECT COUNT(*) FROM sheets WHERE class_id = ? AND kind = 'pdf' AND removed = 0", T3), n("SELECT COUNT(*) FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ? AND s.kind = 'pdf'", T3)], [2, 4], 'das Material findet seine Blätter wieder, nichts doppelt');
  assert.deepEqual([text(peach, 'X'), n('SELECT COUNT(*) FROM users WHERE username = ?', toad.username)], ['Peach alt', 1]);
  heil();
  step('Gelöschte Klasse samt Konten zurück, ohne die anderen zu berühren; bei gleichem Namen passiert nichts');

  // ---------- Vorhandene Klasse ----------
  await write(await login(toad), toad, 'X', 'Toad kaputt');
  s = await oeffnen(true);
  r = await admin('/backup/teil', { token: s.token, art: 'klasse', id: alteKlasse.id });
  assert.deepEqual([r.code, r.blaetter, r.klassen, r.konten, text(toad, 'X')], [200, 1, 0, 0, 'Toad alt'], r.error);
  sql("UPDATE classes SET exam_sheet_id = (SELECT id FROM sheets WHERE class_id = ? LIMIT 1) WHERE id = ?", T3, T3);
  for (const x of [{ art: 'klasse', id: alteKlasse.id }, { art: 'konto', id: alteNr }]) assert.equal((await admin('/backup/teil', { token: s.token, ...x })).code, 409, 'nicht während einer Prüfung');
  heil();
  await admin('/backup/auswahl', undefined, 'DELETE');
  assert.ok(!fs.existsSync(path.join(os.tmpdir(), `heft-auswahl-${PORT}`)), 'geöffnete Sicherung ist wieder weg');
  step('Vorhandene Klasse: nur geänderte Blätter; nicht während einer Prüfung');
  console.log('Teilsicherungs-Tests bestanden.');
  server.kill();
  process.exit(0);
})().catch((e) => { console.error('✗', e); console.error(log.split('\n').slice(-15).join('\n')); server?.kill(); process.exit(1); });
