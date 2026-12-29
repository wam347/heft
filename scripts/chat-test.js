// Gruppen-Chat der Aufträge: Wer liest, schreibt und löscht? Löschfrist, Prüfung, Sicherung ohne Chats.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 4500 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-test-'));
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
  const write = (rel, data = pdf) => { fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true }); fs.writeFileSync(path.join(M, rel), data); };
  for (const [lf, no, name] of [['LF2 Betriebssysteme', '2.1', 'Boot'], ['LF3 Netzwerktechnik', '3.1', 'Netz']]) {
    write(`TAI11/${lf}/${no} ${name}/${no}.1 AB ${name}.pdf`);
    write(`TAI11/${lf}/${no} ${name}/_Auftrag ${no}.1 ${name}.txt`, `titel: Auftrag ${name}\n[Ticket A]\nbetreff: Hilfe\n`);
  }
  write('TAI11/Prüfungen/Kurzarbeit.pdf');
  await start();
  const admin = await login({ username: 'admin', password: 'admin-passwort' });
  const P = {};
  for (const n of ['Luigi', 'Peach', 'Toad']) P[n] = await admin('/teachers', { displayName: n });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const T = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const kids = (await admin(`/classes/${T}/students`, { names: 'Olena Test\nMehmet Test\nOezge Test\nAmir Test' })).created;
  await admin('/sync', {});
  for (const c of (await admin(`/classes/${T}/themen`)).columns) await admin(`/classes/${T}/themen/spalten/${c.id}`, { title: c.title, fach: /LF3/.test(c.title) ? 'Netz' : 'System' }, 'PUT');
  const role = (n, body) => admin(`/classes/${T}/lehrkraefte/${P[n].id}`, body, 'PUT');
  await role('Luigi', { leader: true, faecher: [] });
  await role('Peach', { faecher: ['Netz'] });
  await role('Toad', { faecher: ['System'] });
  const [luigi, peach, toad] = await Promise.all(['Luigi', 'Peach', 'Toad'].map((n) => login(P[n])));
  const [olena, mehmet, oezge, amir] = await Promise.all(kids.map(login));
  const id = async (c) => (await c('/me')).user.id;
  const [o, m, z, a] = await Promise.all([olena, mehmet, oezge, amir].map(id));

  const tpl = (await peach(`/classes/${T}/auftraege`)).templates.find((t) => /Netz/.test(t.title));
  const job = await peach(`/classes/${T}/auftraege`, { templateId: tpl.id, timer: false, groups: [{ members: [{ id: o }, { id: m }] }, { members: [{ id: z }] }] });
  const C = `/auftrag-gruppen/${job.groups[0].id}/chat`;

  // Live-Verbindung von Oezge (andere Gruppe) und Mehmet mitlesen
  const listen = async (kid) => {
    const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(kid) });
    const s = await fetch(BASE + '/api/classroom/events', { headers: { Cookie: r.headers.get('set-cookie').split(';')[0] } });
    const out = { text: '' };
    (async () => { try { for await (const c of s.body) out.text += Buffer.from(c); } catch {} })();
    return out;
  };
  const [evM, evZ] = [await listen(kids[1]), await listen(kids[2])];

  // ---------- Schreiben und lesen ----------
  let v = await olena(C, { text: '  Ich prüfe das Kabel. Привіт <b>  ' });
  assert.equal(v.code, 200);
  assert.deepEqual(v.messages.map((x) => [x.name, x.text]), [['Olena Test', 'Ich prüfe das Kabel. Привіт <b>']]);
  v = await mehmet(C);
  assert.deepEqual([v.unread, v.canWrite, v.teacher, v.days], [1, true, false, 30]);
  assert.equal((await olena(C)).unread, 0, 'eigene zählen nicht');
  await mehmet(`${C}/gelesen`, { id: 999999 });
  await olena(C, { text: 'Fertig' });
  assert.equal((await mehmet(C)).unread, 1, 'nur bis zur letzten vorhandenen Nachricht gelesen');
  assert.equal((await olena(C, { text: '   ' })).code, 400);
  assert.equal((await olena(C, { text: 'x'.repeat(501) })).code, 400);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(evM.text.includes('"type":"chat"') && !evM.text.includes('Kabel'), 'Live-Meldung ohne Text');
  assert.ok(!evZ.text.includes('"type":"chat"'), 'andere Gruppe erfährt nichts');
  step('Gruppe schreibt und liest, Zahl neuer Nachrichten, Live-Meldung ohne Inhalt');

  // ---------- Rechte ----------
  const first = v.messages[0].id;
  for (const c of [oezge, amir, toad]) {
    assert.equal((await c(C)).code, 404);
    assert.equal((await c(C, { text: 'x' })).code, 404);
    assert.equal((await c(`${C}/${first}`, null, 'DELETE')).code, 404);
  }
  for (const c of [peach, luigi, admin]) {
    v = await c(C);
    assert.deepEqual([v.messages.length, v.teacher, v.canWrite], [2, true, false]);
    assert.equal((await c(C, { text: 'x' })).code, 403);
  }
  assert.equal((await mehmet(`${C}/${first}`, null, 'DELETE')).code, 403);
  assert.equal((await oezge(`/auftrag-gruppen/${job.groups[1].id}/chat/${first}`, null, 'DELETE')).code, 404, 'nicht über die eigene Gruppe');
  v = await peach(`${C}/${first}`, null, 'DELETE');
  assert.deepEqual([v.messages[0].text, v.messages[0].deleted], ['', 'lehrkraft']);
  v = await olena(`${C}/${v.messages[1].id}`, null, 'DELETE');
  assert.equal(v.messages[1].deleted, 'selbst');
  assert.equal((await mehmet(C)).unread, 0, 'gelöschte zählen nicht');
  step('Rechte: fremde Gruppen und Fächer nichts, Lehrkräfte lesen und löschen, Schüler nur eigene');

  // ---------- Allein, Flut, Prüfung, Abschluss ----------
  const solo = (await peach(`/auftraege/${job.id}/mitglied`, { userId: a, group: 'neu' })).groups.find((g) => g.makeup);
  assert.equal((await amir(`/auftrag-gruppen/${solo.id}/chat`)).code, 404);
  let last;
  for (let i = 0; i < 25; i++) last = await mehmet(C, { text: `Nr ${i}` });
  assert.equal(last.code, 429);
  assert.equal((await peach(`/auftraege/${job.id}`)).groups[0].chat, 20);
  const exam = (await luigi(`/classes/${T}/notebook`)).sections.flatMap((s) => s.items).find((i) => /Kurzarbeit/.test(i.title));
  assert.equal((await luigi(`/exams/${exam.id}/start`, { minutes: 5 })).code, 200);
  assert.equal((await olena(C)).code, 403);
  assert.equal((await olena(C, { text: 'Lösung?' })).code, 403);
  await luigi(`/exams/${exam.id}/collect`, {});
  assert.equal((await olena(C)).code, 200);
  await peach(`/auftraege/${job.id}/fertig`, { done: true });
  assert.equal((await olena(C)).canWrite, false);
  assert.equal((await olena(C, { text: 'noch was' })).code, 409);
  step('Kein Chat allein, Bremse bei vielen Nachrichten, gesperrt in der Prüfung, nach dem Abschluss nur lesen');

  // ---------- Sicherung und Löschfrist ----------
  assert.ok((await admin('/backup/run', {})).ok);
  const dir = path.join(tmp, 'sicherung', 'db');
  const raw = require('zlib').gunzipSync(fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith('.gz')))));
  assert.ok(!raw.includes('Nr 7'), 'Text auch nicht in freien Seiten');
  fs.writeFileSync(path.join(tmp, 'x.sqlite'), raw);
  const b = new Database(path.join(tmp, 'x.sqlite'));
  assert.equal(b.prepare('SELECT COUNT(*) n FROM job_chat').get().n, 0);
  assert.ok(b.prepare('SELECT COUNT(*) n FROM jobs').get().n === 1 && b.pragma('integrity_check', { simple: true }) === 'ok');
  b.close();
  await stop();
  const db = new Database(path.join(DATA, 'heft.sqlite'));
  db.prepare("UPDATE job_chat SET at = datetime('now', '-31 days') WHERE text = 'Nr 3'").run();
  db.prepare("UPDATE job_chat SET at = datetime('now', '-29 days') WHERE text = 'Nr 4'").run();
  db.close();
  await start();
  const texts = (await olena(C)).messages.map((x) => x.text);
  assert.ok(!texts.includes('Nr 3') && texts.includes('Nr 4'));
  assert.equal((await peach(`/auftraege/${job.id}`, null, 'DELETE')).code, 200);
  await stop();
  const e = new Database(path.join(DATA, 'heft.sqlite'), { readonly: true });
  assert.equal(e.prepare('SELECT COUNT(*) n FROM job_chat').get().n, 0);
  e.close();
  step('Sicherung ohne Chats, nach 30 Tagen gelöscht, mit dem Auftrag sofort');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Chat-Tests bestanden.');
})().catch((e) => {
  console.error('✗', e, '\n', log.split('\n').filter((l) => !/\[sync\] info/.test(l)).slice(-20).join('\n'));
  server?.kill();
  process.exit(1);
});
