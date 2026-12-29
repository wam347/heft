// Kartenabfrage, Zielscheibe, Lerntempoduett, Helfersystem, „Das habe ich verpasst“ und Lernstand-Blatt am echten Server.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 4700 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'methoden-test-'));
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
  const c = async (p, body, method) => {
    const res = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    if ((res.headers.get('content-type') || '').includes('pdf')) return { code: res.status, pdf: Buffer.from(await res.arrayBuffer()) };
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : {};
    return { ...data, code: res.status };
  };
  c.cookie = () => cookie;
  return c;
}
const login = async (u) => { const c = client(); assert.equal((await c('/login', { username: u.username, password: u.password })).code, 200); return c; };

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  const write = (rel) => { fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true }); fs.writeFileSync(path.join(M, rel), pdf); };
  for (const lf of ['LF2 Betriebssysteme/2.1 Kapitel/2.1', 'LF3 Netzwerktechnik/3.1 Kapitel/3.1']) for (let i = 1; i <= 3; i++) write(`TAI11/${lf}.${i} AB Blatt ${i}.pdf`);
  write('TAI11/Prüfungen/Geheime Kurzarbeit.pdf');
  await start();
  const admin = await login({ username: 'admin', password: 'admin-passwort' });
  const P = {};
  for (const n of ['Luigi', 'Peach', 'Toad']) P[n] = await admin('/teachers', { displayName: n });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const T = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const F = (await admin('/classes', { name: 'IT10', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const kids = (await admin(`/classes/${T}/students`, { names: 'Olena Test\nMehmet Test\nOezge Test\nLina Test' })).created;
  const fremd = (await admin(`/classes/${F}/students`, { names: 'Amir Test' })).created;
  await admin('/sync', {});
  for (const c of (await admin(`/classes/${T}/themen`)).columns) await admin(`/classes/${T}/themen/spalten/${c.id}`, { title: c.title, fach: /LF3/.test(c.title) ? 'Netz' : 'System' }, 'PUT');
  await admin(`/classes/${T}/lehrkraefte/${P.Luigi.id}`, { leader: true, faecher: [] }, 'PUT');
  await admin(`/classes/${T}/lehrkraefte/${P.Peach.id}`, { faecher: ['Netz'] }, 'PUT');
  const [luigi, peach, toad] = await Promise.all(['Luigi', 'Peach', 'Toad'].map((n) => login(P[n])));
  const [olena, mehmet, oezge, lina] = await Promise.all(kids.map(login));
  const amir = await login(fremd[0]);
  const sdb = new Database(path.join(DATA, 'heft.sqlite'), { fileMustExist: true });
  const uid = (u) => sdb.prepare('SELECT id FROM users WHERE username = ?').pluck().get(u.username);
  const X = `/classes/${T}/methoden`;
  const los = async (art, body) => { const r = await peach(`${X}/${art}`, body); assert.equal(r.code, 200, r.error); return r.methoden[art].id; };
  const tu = (c, art, schritt, lauf, body = {}) => c(`${X}/${art}/${schritt}`, { lauf, ...body });
  const ok = async (...x) => { const r = await tu(...x); assert.equal(r.code, 200, r.error); return r.methoden[x[1]]; };
  const sicht = async (c, art) => (await c(X)).methoden[art];

  // ---------- Kartenabfrage ----------
  for (const c of [olena, amir, toad]) assert.equal((await c(`${X}/karten`, { titel: 'x' })).code, 403);
  assert.equal((await peach(`${X}/karten`, { titel: ' ' })).code, 409);
  assert.equal((await peach(`${X}/quatsch`, { titel: 'x' })).code, 404);
  let l = await los('karten', { titel: 'Was gehört zum Netz?', spalten: ['Geräte', '', 'Kabel'] });
  assert.equal((await luigi(`${X}/karten`, { titel: 'x' })).code, 409, 'nur einmal je Klasse');
  await ok(olena, 'karten', 'karte', l, { text: ' ein  Switch ' });
  await ok(mehmet, 'karten', 'karte', l, { text: 'Glasfaser' });
  assert.equal((await tu(amir, 'karten', 'karte', l, { text: 'x' })).code, 403);
  assert.equal((await tu(olena, 'karten', 'karte', 'alt', { text: 'x' })).code, 409);
  assert.equal((await tu(olena, 'karten', 'loeschen', l, { id: 2 })).code, 403);
  let v = await sicht(peach, 'karten');
  assert.deepEqual(v.karten.map((k) => k.text), ['ein Switch', 'Glasfaser']);
  assert.ok(!/Olena|Mehmet|userId/.test(JSON.stringify(v)), 'ohne Namen auch nicht für die Lehrkraft');
  v = await sicht(mehmet, 'karten');
  assert.deepEqual([v.meine.map((k) => k.text), v.karten], [['Glasfaser'], undefined]);
  assert.equal((await tu(mehmet, 'karten', 'zurueck', l, { id: 1 })).code, 409, 'nur die eigenen Karten');
  await ok(peach, 'karten', 'ordnen', l, { id: 1, spalte: 1 });
  assert.equal((await tu(peach, 'karten', 'ordnen', l, { id: 1, spalte: 9 })).code, 409);
  v = await ok(peach, 'karten', 'spalteWeg', l, { id: 1 });
  assert.equal(v.karten[0].spalte, 0);
  for (let i = 0; i < 9; i++) await ok(olena, 'karten', 'karte', l, { text: `Karte ${i}` });
  assert.equal((await tu(olena, 'karten', 'karte', l, { text: 'zu viel' })).code, 409);
  await ok(peach, 'karten', 'annahme', l, { offen: false });
  assert.equal((await tu(mehmet, 'karten', 'karte', l, { text: 'zu spät' })).code, 409);
  assert.equal((await olena(`${X}/karten`, undefined, 'DELETE')).code, 403);
  assert.deepEqual((await peach(`${X}/karten`, undefined, 'DELETE')).methoden, {});
  l = await los('karten', { titel: 'Mit Namen', namen: true });
  await ok(olena, 'karten', 'karte', l, { text: 'Router' });
  assert.equal((await sicht(peach, 'karten')).karten[0].name, 'Olena Test');
  assert.equal((await sicht(olena, 'karten')).namen, true, 'Schüler sehen vorher, dass der Name draufsteht');
  step('Kartenabfrage: schreiben, ordnen, zurücknehmen, ohne Namen anonym');

  // ---------- Zielscheibe ----------
  assert.equal((await peach(`${X}/ziel`, { aussagen: ['nur eine'] })).code, 409);
  l = await los('ziel', { aussagen: ['A', 'B'], stufen: 4 });
  for (const w of [[1], [0, 1], [5, 1], ['1', 1]]) assert.equal((await tu(olena, 'ziel', 'stimme', l, { werte: w })).code, 409);
  v = await ok(olena, 'ziel', 'stimme', l, { werte: [4, 1] });
  assert.deepEqual([v.dabei, v.punkte], [true, undefined]);
  assert.equal((await tu(olena, 'ziel', 'stimme', l, { werte: [4, 1] })).code, 409);
  await ok(mehmet, 'ziel', 'stimme', l, { werte: [4, 2] });
  v = await sicht(peach, 'ziel');
  assert.deepEqual([v.punkte, v.stimmen], [[[0, 0, 0, 2], [1, 1, 0, 0]], 2]);
  assert.ok(!/Olena|waren/.test(JSON.stringify(v)));
  await ok(peach, 'ziel', 'zeigen', l, { zeigen: true });
  assert.ok((await sicht(oezge, 'ziel')).punkte);
  step('Zielscheibe: einmal je Person, anonym, Ergebnis erst nach Freigabe');

  // ---------- Lerntempoduett ----------
  l = await los('tempo', { titel: '3.1', anzahl: 2, ort: 'Fenster' });
  assert.equal((await tu(olena, 'tempo', 'fertig', l, { nr: 1 })).code, 409);
  for (const c of [olena, mehmet, oezge]) await ok(c, 'tempo', 'dabei', l);
  assert.equal((await ok(olena, 'tempo', 'fertig', l, { nr: 1 })).ich.was, 'wartet');
  assert.equal((await ok(olena, 'tempo', 'verglichen', l, { nr: 1 })).ich.was, 'wartet', 'ohne Partner nur, wenn niemand nachkommt');
  assert.deepEqual((await ok(mehmet, 'tempo', 'fertig', l, { nr: 1 })).ich.partner, ['Olena Test']);
  assert.deepEqual((await sicht(olena, 'tempo')).ich.partner, ['Mehmet Test']);
  assert.equal((await sicht(olena, 'tempo')).leute, undefined);
  v = await ok(oezge, 'tempo', 'fertig', l, { nr: 1 });
  assert.deepEqual([v.ich.allein, v.ich.offenePaare.length], [true, 1]);
  v = await ok(oezge, 'tempo', 'dazu', l, { paar: v.ich.offenePaare[0].id });
  assert.equal(v.ich.partner.length, 2);
  await ok(olena, 'tempo', 'verglichen', l, { nr: 1 });
  v = await ok(mehmet, 'tempo', 'verglichen', l, { nr: 1 });
  assert.deepEqual([v.ich.aufgabe, v.ich.was], [2, 'arbeitet'], 'beide tippen: nichts wird übersprungen');
  await ok(olena, 'tempo', 'fertig', l, { nr: 2 });
  v = await ok(peach, 'tempo', 'weiter', l, { id: uid(kids[0]) });
  assert.equal(v.leute.find((x) => x.name === 'Olena Test').was, 'fertig');
  step('Lerntempoduett: Paare im selben Tempo, zu dritt, ohne Partner, Doppelklick');

  // ---------- Helfersystem ----------
  l = await los('helfer', { titel: '3.1', anzahl: 2 });
  await ok(olena, 'helfer', 'fertig', l, { aufgabe: 1 });
  await ok(oezge, 'helfer', 'fertig', l, { aufgabe: 1 });
  await ok(oezge, 'helfer', 'bereit', l, { hilft: false });
  await ok(mehmet, 'helfer', 'rufen', l, { aufgabe: 1 });
  assert.equal((await tu(mehmet, 'helfer', 'rufen', l, { aufgabe: 2 })).code, 409);
  assert.deepEqual((await sicht(oezge, 'helfer')).ich.gesucht, []);
  assert.ok(!JSON.stringify(await sicht(lina, 'helfer')).includes('Mehmet'), 'wer Hilfe braucht, sehen nicht alle');
  v = (await sicht(olena, 'helfer')).ich.gesucht;
  assert.deepEqual(v.map((x) => x.name), ['Mehmet Test']);
  assert.equal((await tu(lina, 'helfer', 'uebernehmen', l, { id: v[0].id })).code, 409);
  await ok(olena, 'helfer', 'uebernehmen', l, { id: v[0].id });
  assert.equal((await sicht(mehmet, 'helfer')).ich.ruf.helfer, 'Olena Test');
  assert.deepEqual((await sicht(peach, 'helfer')).helfer, [[], []], 'wer hilft, ist nicht frei');
  await ok(lina, 'helfer', 'ende', l, { id: v[0].id });
  assert.equal((await sicht(peach, 'helfer')).rufe.length, 1, 'Fremde beenden nichts');
  await ok(olena, 'helfer', 'ende', l, { id: v[0].id });
  assert.deepEqual((await sicht(peach, 'helfer')).helfer[0], ['Olena Test']);
  step('Helfersystem: anbieten, rufen, übernehmen, Rechte');

  const s = await fetch(BASE + '/api/classroom/events', { headers: { Cookie: lina.cookie() } });
  let strom = '';
  (async () => { try { for await (const b of s.body) strom += Buffer.from(b); } catch {} })();
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(strom.includes('"type":"methoden"'), 'neu geöffnetes Gerät bekommt den Stand');
  sdb.pragma('wal_checkpoint(TRUNCATE)');
  assert.ok(!fs.readFileSync(path.join(DATA, 'heft.sqlite')).includes('Glasfaser'), 'nichts in der Datenbank');
  assert.ok(!/Glasfaser|Olena/.test(log));

  // ---------- Das habe ich verpasst ----------
  const V = `/classes/${T}/verpasst`;
  const lokal = new Date().toLocaleDateString('sv');
  const kopien = async (c) => (await c(`/classes/${T}/notebook`)).sections.filter((x) => x.area === 'bibliothek').flatMap((x) => x.items);
  const gib = async (c, titel) => assert.equal((await c(`/copies/${(await kopien(c)).find((i) => i.title.includes(titel)).copyId}/submit`, {})).code, 200);
  const alle = (await kopien(olena)).map((i) => i.title);
  await gib(olena, alle[0]);
  await gib(mehmet, alle[0]);
  await gib(olena, alle[1]);
  sdb.prepare('INSERT OR REPLACE INTO attendance (class_id, user_id, day, present) VALUES (?, ?, ?, 0)').run(T, uid(kids[3]), lokal);
  let w = await lina(V);
  assert.deepEqual([w.gefehlt, w.blaetter], [[lokal], undefined]);
  w = await lina(`${V}?von=${lokal}`);
  assert.deepEqual(w.blaetter.map((b) => [b.titel, b.stand]), [[alle[0], 'offen']], 'nur was mehrere bearbeitet haben');
  assert.ok(!/Olena|Mehmet/.test(JSON.stringify(w)));
  await gib(lina, alle[0]);
  assert.equal((await lina(`${V}?von=${lokal}`)).blaetter[0].stand, 'erledigt');
  assert.deepEqual((await lina(`${V}?von=2025-01-01`)).blaetter, []);
  assert.equal((await lina(`${V}?von=2025-01-01&bis=2025-06-01`)).code, 400);
  assert.equal((await lina(`${V}?von=2025-01-05&bis=2025-01-01`)).code, 400);
  for (const c of [amir, peach]) assert.equal((await c(V)).code, 403);
  step('Das habe ich verpasst: Blätter der Klasse, eigener Stand, keine Namen');

  // ---------- Lernstand-Blatt ----------
  const L = `/classes/${T}/lernstand.pdf`;
  const seiten = async (r) => { assert.equal(r.code, 200, r.error); return (await PDFDocument.load(r.pdf)).getPageCount(); };
  assert.equal(await seiten(await luigi(L)), 4);
  assert.equal(await seiten(await admin(L)), 4);
  assert.equal(await seiten(await peach(`${L}?schueler=${uid(kids[0])}`)), 1);
  assert.equal((await peach(`${L}?schueler=${uid(fremd[0])}`)).code, 404);
  for (const c of [olena, amir, toad]) assert.ok([403, 404].includes((await c(L)).code));
  step('Lernstand-Blatt: eine Seite je Schüler, nur für Lehrkräfte der Klasse');

  // ---------- Prüfung ----------
  const ex = sdb.prepare("SELECT s.id FROM sheets s JOIN sections x ON x.id = s.section_id WHERE s.class_id = ? AND x.area = 'pruefung'").pluck().get(T);
  assert.equal((await luigi(`/exams/${ex}/start`, {})).code, 200);
  assert.deepEqual((await olena(X)).methoden, {});
  assert.equal((await peach(`${X}/ziel`, { aussagen: ['A', 'B'] })).code, 409);
  assert.equal((await lina(V)).code, 403);
  assert.equal((await luigi(`/exams/${ex}/collect`, { all: true })).code, 200);
  assert.deepEqual((await olena(X)).methoden, {}, 'kommt nach der Prüfung nicht zurück');
  w = await lina(`${V}?von=${lokal}`);
  assert.deepEqual(w.pruefungen, [lokal]);
  assert.ok(!JSON.stringify(w).includes('Geheime'), 'nur der Tag, kein Titel');
  step('Eine Prüfung beendet die Methoden und sperrt die Verpasst-Liste');

  sdb.close();
  await stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Methoden, Verpasst-Liste und Lernstand-Blatt geprüft.');
})().catch(async (e) => {
  console.error(e, '\n', log.slice(-2500));
  server?.kill();
  process.exit(1);
});
