// Datenschutz: anonyme Umfragen (auch aus alten Datenbanken), Prüfung sichern und löschen, Protokoll, Zeitzuschlag. Gegen einen echten Server.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 5100 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'datenschutz-test-'));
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
  const c = async (p, body, method, type) => {
    const res = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': type || 'application/json', Cookie: cookie }, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer());
    let j = {};
    try { j = JSON.parse(buf); } catch {}
    return Array.isArray(j) ? { list: j, code: res.status } : { ...j, code: res.status, buf };
  };
  c.roh = (p) => fetch(BASE + '/api' + p, { headers: { Cookie: cookie } });
  return c;
}
const login = async (u) => { const c = client(); assert.equal((await c('/login', { username: u.username, password: u.password })).code, 200); return c; };
const open = () => new Database(path.join(DATA, 'heft.sqlite'));
const sql = (q, ...a) => { const d = open(); try { const s = d.prepare(q); return s.reader ? s.all(...a) : s.run(...a); } finally { d.close(); } };
const n = (q, ...a) => Object.values(sql(q, ...a)[0])[0];
const stop = () => new Promise((ok) => { server.once('exit', ok); server.kill(); });

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  fs.mkdirSync(`${M}/TAI11/90_Prüfungen`, { recursive: true });
  fs.mkdirSync(`${M}/TAI11/LF1 A/1.1 T`, { recursive: true });
  fs.writeFileSync(`${M}/TAI11/LF1 A/1.1 T/1.1.1 AB X.pdf`, pdf);
  fs.writeFileSync(`${M}/TAI11/90_Prüfungen/01_Kurzarbeit.pdf`, pdf);
  await start();
  let admin = await login({ username: 'admin', password: 'admin-passwort' });
  const T = (await admin('/classes', { name: 'TAI11', joinAsTeacher: false })).id;
  const lehrer = async (name, rechte) => {
    const u = await admin('/teachers', { displayName: name });
    u.id = n('SELECT id FROM users WHERE username = ?', u.username);
    if (rechte) await admin(`/classes/${T}/lehrkraefte/${u.id}`, rechte, 'PUT');
    return u;
  };
  const luigi = await lehrer('Luigi', { leader: true, faecher: ['*'] });
  const mario = await lehrer('Mario');
  const wario = await lehrer('Wario');
  const kids = (await admin(`/classes/${T}/students`, { names: 'Toad Test\nToad Test\nYoshi Test' })).created;
  for (const k of kids) k.id = n('SELECT id FROM users WHERE username = ?', k.username);
  await admin('/sync', {});
  const fach = (await admin(`/classes/${T}/lehrkraefte`)).faecher.map((f) => f.key || f.fach || f)[0];
  assert.equal((await admin(`/classes/${T}/lehrkraefte/${mario.id}`, { leader: false, faecher: [fach] }, 'PUT')).code, 200);
  let L = await login(luigi);
  const Ma = await login(mario), W = await login(wario);
  let K = [];
  for (const k of kids) K.push(await login(k));

  // ---------- Umfrage ----------
  const poll = await L(`/classes/${T}/poll`, { kind: 'auswahl', question: 'Frage?', options: ['a', 'b'] });
  for (const [i, a] of [[0, 1], [1, 1], [2, 0]]) assert.equal((await K[i](`/polls/${poll.id}/vote`, { answer: a })).code, 200);
  assert.equal((await K[0](`/polls/${poll.id}/vote`, { answer: 0 })).code, 409, 'nur einmal');
  assert.deepEqual((await L(`/classes/${T}/poll`)).poll.counts, [1, 2]);
  assert.deepEqual(sql('PRAGMA table_info(poll_counts)').map((c) => c.name), ['poll_id', 'answer', 'n'], 'kein Konto, keine Uhrzeit');
  assert.equal(n("SELECT COUNT(*) FROM sqlite_master WHERE name = 'poll_votes'"), 0);
  await stop();
  // Datenbank der früheren Fassung: Stimmen mit Benutzer
  const x = open();
  x.exec(`DELETE FROM poll_counts; CREATE TABLE poll_votes (poll_id INTEGER, user_id INTEGER, answer TEXT, PRIMARY KEY (poll_id, user_id));
    INSERT INTO polls (id, class_id, kind, question, options, open) VALUES (900, ${T}, 'wort', 'Wort?', '[]', 0)`);
  const add = x.prepare('INSERT INTO poll_votes VALUES (?, ?, ?)');
  for (const [i, k] of kids.entries()) { add.run(poll.id, k.id, String(i % 2)); add.run(900, k.id, i ? 'Altstimme  Geheim' : 'altstimme geheim '); }
  x.close();
  await start();
  assert.equal(n("SELECT COUNT(*) FROM sqlite_master WHERE name = 'poll_votes'"), 0, 'alte Tabelle weg');
  assert.deepEqual(sql('SELECT poll_id AS p, answer AS a, n FROM poll_counts ORDER BY p, a'), [{ p: poll.id, a: '0', n: 2 }, { p: poll.id, a: '1', n: 1 }, { p: 900, a: 'altstimme geheim', n: 3 }]);
  for (const f of ['heft.sqlite', 'heft.sqlite-wal']) assert.ok(!fs.existsSync(path.join(DATA, f)) || !fs.readFileSync(path.join(DATA, f)).includes('Altstimme  Geheim'), `Einzelstimme in ${f} überschrieben`);
  assert.equal(n('SELECT open FROM polls WHERE id = ?', poll.id), 0, 'offene Umfrage nach Neustart beendet');
  step('Umfrage: nur Zählwerte, eine Stimme je Person; alte Stimmen werden umgerechnet und gelöscht');

  // ---------- Zeitzuschlag ----------
  assert.equal((await L(`/classes/${T}/zeitzuschlag`, { userId: kids[0].id, percent: 25, minutes: 0 }, 'PUT')).code, 200);
  for (const [w, c] of Object.entries({ admin, L, Ma })) { const r = await c(`/classes/${T}/zeitzuschlag`); assert.equal(r.list?.[0]?.percent, 25, w + JSON.stringify(r)); }
  assert.equal((await W(`/classes/${T}/zeitzuschlag`)).code, 403, 'andere Klasse');
  assert.equal((await K[1](`/classes/${T}/zeitzuschlag`)).code, 403);
  assert.equal((await Ma(`/classes/${T}/zeitzuschlag`, { userId: kids[0].id, percent: 0 }, 'PUT')).code, 403, 'ändern nur Leitung');
  step('Zeitzuschlag: alle Lehrkräfte der Klasse sehen ihn, ändern nur die Leitung');

  // ---------- Prüfung sichern und löschen ----------
  const E = n("SELECT s.id FROM sheets s JOIN sections x ON x.id = s.section_id WHERE x.area = 'pruefung'");
  const item = async (c) => (await c(`/classes/${T}/notebook`)).sections.find((s) => s.area === 'pruefung')?.items[0];
  const weg = (c, stand) => c(`/exams/${E}/loeschen`, { gesichert: true, stand });
  const zip = async (c) => {
    const r = await c.roh(`/exams/${E}/export.zip`);
    return { stand: r.headers.get('X-Heft-Stand'), laenge: Number(r.headers.get('Content-Length')), buf: Buffer.from(await r.arrayBuffer()), code: r.status };
  };
  assert.equal((await L(`/exams/${E}/start`, {})).code, 200);
  assert.equal((await weg(L, 'x')).code, 409, 'nicht während der Prüfung');
  await L(`/exams/${E}/collect`, {});
  const kopien = sql('SELECT id, student_id FROM copies WHERE sheet_id = ? ORDER BY id', E);
  assert.equal(kopien.length, 3);
  assert.equal((await L(`/copies/${kopien[0].id}/feedback`, { kind: 'text', text: 'Gut erklärt → weiter so 👍' })).code, 200);
  assert.equal((await L(`/copies/${kopien[0].id}/feedback/audio?s=2`, Buffer.alloc(300, 7), 'POST', 'audio/webm')).code, 200);
  const audio = n('SELECT audio_file FROM feedback WHERE audio_file IS NOT NULL');
  assert.ok((await admin('/backup/run', {})).ok);
  const voll = (await admin('/backup/komplett.tar.gz')).buf;
  assert.equal((await weg(L, undefined)).code, 409, 'ohne Download geht nichts');
  assert.equal((await weg(L, null)).code, 409);
  let z = await zip(L);
  assert.equal(z.laenge, z.buf.length);
  const files = Object.keys((await require('jszip').loadAsync(z.buf)).files);
  assert.equal(files.filter((f) => f.startsWith('Toad Test (')).length, 3, 'gleiche Namen überschreiben sich nicht, Sprachnachricht dabei');
  assert.deepEqual([files.length, files.filter((f) => f.startsWith('_')).sort()], [6, ['_Alle - Kurzarbeit.pdf', '_Ergebnisse - Kurzarbeit.pdf']], files.join());
  await L(`/copies/${kopien[1].id}/feedback`, { kind: 'text', text: 'Nachtrag' });
  assert.equal((await weg(L, z.stand)).code, 409, 'nach dem Download geändert');
  z = await zip(L);
  for (const c of [client(), K[0], W, Ma]) assert.ok([401, 403, 404].includes((await weg(c, z.stand)).code));
  assert.equal((await L(`/exams/${E}/loeschen`, { stand: z.stand })).code, 400, 'ohne Häkchen');
  assert.equal(n('SELECT COUNT(*) FROM copies WHERE sheet_id = ?', E), 3, 'bis hier nichts gelöscht');
  const r = await weg(L, z.stand);
  assert.deepEqual([r.code, r.abgaben], [200, 3], r.error);
  assert.equal(n('SELECT COUNT(*) FROM copies WHERE sheet_id = ?', E), 0);
  assert.ok(!fs.existsSync(path.join(DATA, 'audio', audio)));
  assert.ok(n('SELECT COUNT(*) FROM copies') > 0, 'andere Blätter bleiben');
  assert.equal(await item(K[0]), undefined);
  const nach = await item(L);
  assert.deepEqual([nach.examState, !!nach.examDeletedAt], ['bereit', true]);
  step('Prüfung: löschen erst nach vollständigem Download des heutigen Stands');

  // ---------- Alte Sicherung ----------
  const exit = new Promise((ok) => server.once('exit', ok));
  assert.equal((await admin('/backup/einspielen', voll, 'POST', 'application/octet-stream')).code, 200);
  await exit;
  await start();
  admin = await login({ username: 'admin', password: 'admin-passwort' });
  L = await login(luigi);
  assert.equal(n('SELECT COUNT(*) FROM copies WHERE sheet_id = ?', E), 0, 'bleibt gelöscht');
  assert.equal((await L(`/exams/${E}/start`, {})).code, 200, 'lässt sich neu starten');
  assert.equal(n('SELECT COUNT(*) FROM copies WHERE sheet_id = ?', E), 3);
  await L(`/exams/${E}/collect`, {});
  step('Alte Sicherung: gelöschte Prüfung bleibt weg, Neustart der Prüfung geht');

  // ---------- Fällige Konten mit Prüfungen ----------
  await admin(`/classes/${T}/members/${kids[2].id}`, undefined, 'DELETE');
  await admin('/loeschen');
  sql("UPDATE users SET verlassen_am = '2025-01-10 12:00:00' WHERE id = ?", kids[2].id);
  const f = (await admin('/loeschen')).faellig;
  if (f[0]?.pruefungen) {
    assert.equal((await admin('/loeschen/faellig', { ids: [kids[2].id] })).code, 409, 'Prüfungen noch da');
    assert.equal((await admin('/loeschen/faellig', { ids: [kids[2].id], mitPruefungen: true })).code, 200);
  } else assert.fail('Prüfung am ausgetragenen Konto nicht erkannt');
  step('Konten mit Prüfungen: erst Hinweis, dann löschen');

  // ---------- Protokoll ----------
  assert.equal((await admin(`/users/${kids[0].id}/reset-password`, {})).code, 200);
  const p = await admin('/protokoll');
  const da = (art, re, wer) => assert.ok(p.items.some((e) => e.art === art && re.test(e.text) && e.wer === wer), `${art} ${re}\n${JSON.stringify(p.items, null, 1)}`);
  da('loeschen', /^Prüfung gelöscht: Kurzarbeit, TAI11 \(3 Abgaben\)/, 'Luigi');
  assert.ok(!p.items.some((e) => e.art === 'download' || /heruntergeladen/.test(e.text)), 'Downloads stehen nicht im Protokoll');
  da('sicherung', /eingespielt/, 'Administrator');
  da('rechte', /./, 'Administrator');
  da('loeschen', /Frist abgelaufen: 1 Konto/, 'Administrator');
  assert.ok(p.items.some((e) => e.art === 'konto' && e.betrifft === 'Toad Test'));
  assert.ok(!/Toad|Yoshi|Luigi/.test(JSON.stringify(sql('SELECT text FROM protokoll'))), 'keine Namen im Text');
  assert.ok((await admin('/protokoll?art=rechte')).items.every((e) => e.art === 'rechte'));
  for (const c of [client(), K[0], L]) assert.ok([401, 403].includes((await c('/protokoll')).code));
  assert.ok((await admin('/backup/run', {})).ok);
  const dir = path.join(SICH, 'db');
  const neu = path.join(dir, fs.readdirSync(dir).map((a) => [fs.statSync(path.join(dir, a)).mtimeMs, a]).sort((a, b) => b[0] - a[0])[0][1]);
  const s = path.join(tmp, 's.sqlite');
  fs.writeFileSync(s, require('zlib').gunzipSync(fs.readFileSync(neu)));
  const sd = new Database(s);
  assert.equal(sd.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name = 'protokoll'").pluck().get() ? sd.prepare('SELECT COUNT(*) FROM protokoll').pluck().get() : 0, 0, 'nicht in Sicherungen');
  sd.close();
  sql("UPDATE protokoll SET at = datetime('now', '-91 days') WHERE art = 'rechte'");
  assert.equal((await admin('/protokoll?art=rechte')).items.length, 0);
  step('Protokoll: nur Admin, ohne Namen im Text, nicht in Sicherungen, nach 90 Tagen weg');
  console.log('Datenschutz-Tests bestanden.');
  server.kill();
  process.exit(0);
})().catch((e) => { console.error('✗', e); console.error(log.split('\n').slice(-15).join('\n')); server?.kill(); process.exit(1); });
