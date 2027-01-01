// Fehlerübersicht, Textbausteine, Live-Quiz, Wochenrückblick und Klassen-Pizza am echten Server.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');
const { parseField } = require('../src/pptx');

const PORT = 4600 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'funktionen-test-'));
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
  const N = 9; // Blätter je Fach
  for (const [lf, no] of [['LF2 Betriebssysteme', '2.1'], ['LF3 Netzwerktechnik', '3.1']]) for (let i = 1; i <= N; i++) write(`TAI11/${lf}/${no} Kapitel/${no}.${i} AB Blatt ${i}.pdf`);
  write('TAI11/LF3 Netzwerktechnik/3.1 Kapitel/_3.1 Lernkarten Netz.csv', '\uFEFFVorderseite;Rückseite\n' + ['DHCP;vergibt Adressen', 'DNS;löst Namen auf', 'ARP;findet die MAC-Adresse', 'NAT;übersetzt Adressen', 'VLAN;trennt Netze', 'VPN;baut einen Tunnel'].join('\n') + '\n');
  write('TAI11/LF3 Netzwerktechnik/3.1 Kapitel/_3.1 Wortspeicher Netz.txt', 'Begriff;Bedeutung;Englisch\nder Schalter;verbindet Geräte;switch\ndas Kabel;leitet Signale;cable\nder Anschluss;nimmt Stecker auf;port\ndas Netz;verbindet Rechner;network\n');
  write('TAI11/Prüfungen/Kurzarbeit.pdf');
  await start();
  const admin = await login({ username: 'admin', password: 'admin-passwort' });
  const P = {};
  for (const n of ['Luigi', 'Peach', 'Toad']) P[n] = await admin('/teachers', { displayName: n });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const T = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const F = (await admin('/classes', { name: 'IT10', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const kids = (await admin(`/classes/${T}/students`, { names: 'Olena Test\nMehmet Test\nOezge Test' })).created;
  const fremd = (await admin(`/classes/${F}/students`, { names: 'Amir Test' })).created;
  await admin('/sync', {});
  for (const c of (await admin(`/classes/${T}/themen`)).columns) await admin(`/classes/${T}/themen/spalten/${c.id}`, { title: c.title, fach: /LF3/.test(c.title) ? 'Netz' : 'System' }, 'PUT');
  const role = (n, body) => admin(`/classes/${T}/lehrkraefte/${P[n].id}`, body, 'PUT');
  await role('Luigi', { leader: true, faecher: [] });
  await role('Peach', { faecher: ['Netz'] });
  await role('Toad', { faecher: ['System'] });
  const [luigi, peach, toad] = await Promise.all(['Luigi', 'Peach', 'Toad'].map((n) => login(P[n])));
  const [olena, mehmet, oezge] = await Promise.all(kids.map(login));
  const amir = await login(fremd[0]);
  const sdb = new Database(path.join(DATA, 'heft.sqlite'), { fileMustExist: true });
  const items = async (c) => (await c(`/classes/${T}/notebook`)).sections.filter((s) => s.area === 'bibliothek').flatMap((s) => s.items);

  // ---------- Fehlerübersicht ----------
  const netz = sdb.prepare("SELECT * FROM sheets WHERE class_id = ? AND path LIKE '%3.1.1 AB%'").get(T);
  const feld = (id, text, x, y) => ({ id, page: 0, x, y, w: 60, h: 20, points: 1, ...parseField(text) });
  const fields = [feld('a', 'NTFS', 50, 100), feld('b', '#24', 50, 200), feld('c', '[x]', 50, 300), feld('d', '[ ]', 150, 300), feld('e', '?frei', 50, 400)];
  sdb.prepare('UPDATE versions SET fields_json = ? WHERE id = ?').run(JSON.stringify(fields), netz.current_version_id);
  const kopie = (u) => sdb.prepare('SELECT c.id FROM copies c JOIN users u ON u.id = c.student_id WHERE c.sheet_id = ? AND u.username = ?').pluck().get(netz.id, u.username);
  const antwort = async (c, kid, answers) => {
    assert.equal((await c(`/copies/${kopie(kid)}/layer/student`, { data: { pages: [{ strokes: [], texts: [] }], answers } }, 'PUT')).code, 200);
    assert.equal((await c(`/copies/${kopie(kid)}/kontrolle`, {})).code, 200);
  };
  await antwort(olena, kids[0], { a: 'FAT32', b: '24', c: true, e: 'mein Text' });
  await antwort(olena, kids[0], { a: 'NTFS', b: '24', c: true, e: 'mein Text' });
  await antwort(mehmet, kids[1], { a: 'fat32', b: '12', d: true });
  let f = await peach(`/sheets/${netz.id}/fehler`);
  assert.equal(f.code, 200);
  assert.deepEqual(f.units.map((u) => u.ids), [['a'], ['b'], ['c', 'd']], 'Kästchen zählen zusammen, Freitext nicht');
  assert.deepEqual([f.schueler, f.erst.length], [3, 2]);
  const zahl = (art, i) => f[art].filter((s) => s[i] === 'f').length;
  assert.deepEqual([0, 1, 2].map((i) => zahl('erst', i)), [2, 1, 1]);
  assert.deepEqual([0, 1, 2].map((i) => zahl('letzt', i)), [1, 1, 1]);
  assert.deepEqual(f.falsch.erst[0].map((x) => x.n), [2], 'FAT32 und fat32 sind dieselbe Antwort');
  assert.ok(!/Olena|Mehmet|Oezge|mein Text/.test(JSON.stringify(f)), 'keine Namen, kein Freitext');
  assert.equal((await toad(`/sheets/${netz.id}/fehler`)).code, 404, 'anderes Fach');
  assert.equal((await luigi(`/sheets/${netz.id}/fehler`)).code, 200);
  for (const c of [olena, amir, client()]) assert.ok([401, 403].includes((await c(`/sheets/${netz.id}/fehler`)).code));
  step('Fehlerübersicht: erster Versuch und letzter Stand, ohne Namen, nur für Lehrkräfte des Fachs');

  // ---------- Textbausteine ----------
  let t = await peach('/textbausteine', { text: '  Bitte ganze Sätze.  ' });
  assert.deepEqual(t.items.map((x) => x.text), ['Bitte ganze Sätze.']);
  assert.equal((await peach('/textbausteine', { text: 'Bitte ganze Sätze.' })).code, 409);
  assert.equal((await peach('/textbausteine', { text: ' ' })).code, 400);
  assert.equal((await peach('/textbausteine', { text: 'x'.repeat(501) })).code, 400);
  assert.deepEqual((await toad('/textbausteine')).items, []);
  assert.equal((await toad(`/textbausteine/${t.items[0].id}`, undefined, 'DELETE')).code, 404);
  assert.equal((await olena('/textbausteine')).code, 403);
  await toad('/textbausteine', { text: 'Von Toad' });
  assert.deepEqual((await peach(`/textbausteine/${t.items[0].id}`, undefined, 'DELETE')).items, []);
  step('Textbausteine: jede Lehrkraft nur ihre eigenen');

  // ---------- Live-Quiz ----------
  const Q = `/classes/${T}/quiz`;
  const ev = async (c) => {
    const s = await fetch(BASE + '/api/classroom/events', { headers: { Cookie: c.cookie() } });
    const out = { text: '' };
    (async () => { try { for await (const b of s.body) out.text += Buffer.from(b); } catch {} })();
    return out;
  };
  const [evM, evA] = [await ev(mehmet), await ev(amir)];
  for (const c of [olena, amir]) assert.equal((await c(`${Q}/quellen`)).code, 403);
  const src = await peach(`${Q}/quellen`);
  assert.deepEqual(src.quellen.map((x) => [x.art, x.n]).sort(), [['karten', 6], ['vokabeln', 4]]);
  assert.ok(src.quellen.every((x) => /LF3.*\/3\.1 Kapitel$/.test(x.pfad) && x.ordner.split(' › ').length === 2), 'Lernkarten und Wortspeicher im selben Ordner');
  assert.equal((await olena(Q, { quellen: src.quellen.map((x) => x.key) })).code, 403);
  assert.equal((await peach(Q, { quellen: [] })).code, 400);
  let q = (await peach(Q, { quellen: src.quellen.map((x) => x.key), anzahl: 5, sekunden: 15 })).quiz;
  assert.deepEqual([q.phase, q.anzahl], ['lobby', 5]);
  assert.equal((await luigi(Q, { quellen: src.quellen.map((x) => x.key) })).code, 409, 'nur ein Quiz je Klasse');
  assert.equal((await amir(`${Q}/dabei`, { quiz: q.id })).code, 403);
  assert.equal((await peach(`${Q}/dabei`, { quiz: q.id })).code, 403, 'Lehrkraft spielt nicht mit');
  await olena(`${Q}/dabei`, { quiz: q.id });
  await mehmet(`${Q}/dabei`, { quiz: q.id });
  assert.deepEqual((await peach(Q)).quiz.namen, ['Olena Test', 'Mehmet Test']);
  assert.equal((await mehmet(Q)).quiz.namen, undefined);
  const paare = Object.fromEntries([['DHCP', 'vergibt Adressen'], ['DNS', 'löst Namen auf'], ['ARP', 'findet die MAC-Adresse'], ['NAT', 'übersetzt Adressen'], ['VLAN', 'trennt Netze'], ['VPN', 'baut einen Tunnel'], ['verbindet Geräte', 'der Schalter'], ['leitet Signale', 'das Kabel'], ['nimmt Stecker auf', 'der Anschluss'], ['verbindet Rechner', 'das Netz']]);
  for (let nr = 1; nr <= 5; nr++) {
    const von = `${q.phase}:${q.nr}`;
    q = (await peach(`${Q}/weiter`, { von })).quiz;
    assert.deepEqual([q.phase, q.nr], ['frage', nr]);
    assert.equal((await peach(`${Q}/weiter`, { von })).quiz.nr, nr, 'Doppelklick überspringt nichts');
    const s = (await olena(Q)).quiz;
    assert.ok(s.richtig === undefined && s.top === undefined && s.verteilung === undefined, 'Lösung erst nach dem Auflösen');
    assert.equal(new Set(s.antworten).size, 4);
    const ok = s.antworten.indexOf(paare[s.frage]);
    assert.ok(ok >= 0, s.frage);
    assert.equal((await olena(`${Q}/antwort`, { quiz: q.id, nr, antwort: ok })).code, 200);
    assert.equal((await olena(`${Q}/antwort`, { quiz: q.id, nr, antwort: ok })).code, 409);
    assert.equal((await oezge(`${Q}/antwort`, { quiz: q.id, nr, antwort: ok })).code, 409, 'ohne Mitspielen keine Antwort');
    await mehmet(`${Q}/antwort`, { quiz: q.id, nr, antwort: (ok + 1) % 4 });
    q = (await peach(Q)).quiz;
    if (q.phase === 'frage') q = (await peach(`${Q}/weiter`, { von: `frage:${nr}` })).quiz;
    assert.deepEqual([q.phase, q.richtig, q.verteilung[ok]], ['loesung', ok, 1]);
  }
  q = (await peach(`${Q}/weiter`, { von: 'loesung:5' })).quiz;
  assert.equal(q.phase, 'ende');
  assert.deepEqual(q.top.map((x) => x.name), ['Olena Test'], 'null Punkte stehen nicht am Beamer');
  const m = (await mehmet(Q)).quiz;
  assert.deepEqual([m.ich.platz, m.ich.richtige, m.ich.punkte], [2, 0, 0]);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(evM.text.includes('"type":"quiz"') && !evA.text.includes(q.id), 'nur die Klasse bekommt das Quiz');
  assert.equal((await peach(Q, undefined, 'DELETE')).code, 200);
  assert.equal((await olena(Q)).quiz, null);
  for (const { name } of sdb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) assert.ok(!/quiz/i.test(name));
  assert.ok(!log.includes('Olena'), 'nichts im Serverprotokoll');
  step('Live-Quiz: Ablauf, Punkte, Rechte, keine Speicherung');

  const ex = sdb.prepare("SELECT s.id FROM sheets s JOIN sections x ON x.id = s.section_id WHERE s.class_id = ? AND x.area = 'pruefung'").pluck().get(T);
  const nochmal = () => luigi(Q, { quellen: src.quellen.map((x) => x.key), anzahl: 5 });
  q = (await nochmal()).quiz;
  await olena(`${Q}/dabei`, { quiz: q.id });
  assert.equal((await luigi(`/exams/${ex}/start`, {})).code, 200);
  assert.equal((await olena(Q)).quiz, null);
  assert.equal((await nochmal()).code, 409);
  assert.equal((await olena('/woche')).code, 403, 'Rückblick in der Prüfung gesperrt');
  assert.equal((await luigi(`/exams/${ex}/collect`, { all: true })).code, 200);
  assert.equal((await olena(Q)).quiz, null, 'das alte Quiz kommt nicht zurück');
  step('Eine Prüfung beendet das Quiz und sperrt den Rückblick');

  // ---------- Wochenrückblick ----------
  let w = await olena('/woche');
  assert.equal(w.code, 200);
  assert.ok(w.punkte.some((p) => p.titel.includes('Blatt 1') && p.fach === 'Netz'));
  assert.ok(!/score|punkte":\d|max/.test(JSON.stringify(w)), 'keine Punkte');
  assert.ok(!(await oezge('/woche')).punkte.some((p) => p.titel.includes('Blatt 1')), 'nur die eigenen');
  assert.deepEqual((await olena('/woche?montag=2025-03-03')).punkte, []);
  assert.equal((await olena('/woche?montag=2025-03-05')).montag, '2025-03-03');
  assert.equal((await olena('/woche?montag=quatsch')).montag, w.montag);
  assert.equal((await peach('/woche')).code, 403);
  step('Wochenrückblick: eigene Arbeit der Woche, ohne Punkte, nicht für Lehrkräfte');

  // ---------- Klassen-Pizza ----------
  const Z = `/classes/${T}/pizza`;
  let p = await peach(Z);
  assert.deepEqual([p.blaetter, p.fertig, p.jeBelag, p.ganz, p.belaege.length], [2, 0, 16, 64, 4], 'zwei selbst kontrollierte Blätter, die Prüfung zählt nicht');
  assert.equal((await amir(Z)).code, 404);
  assert.equal((await client()(Z)).code, 401);
  assert.deepEqual(Object.keys(p).sort(), ['belaege', 'blaetter', 'className', 'classId', 'code', 'fertig', 'ganz', 'jeBelag', 'karte', 'name', 'nr'].sort(), 'nur die Summe');
  assert.equal((await olena('/home')).classes[0].pizza.blaetter, 2);
  assert.equal((await peach('/home')).classes[0].pizza, undefined);
  const mine = (await items(mehmet)).filter((i) => i.kind === 'pdf' && i.id !== netz.id).slice(0, 14);
  assert.equal(mine.length, 14);
  for (const it of mine) assert.equal((await mehmet(`/copies/${it.copyId}/submit`, {})).code, 200);
  p = await peach(Z);
  assert.equal(p.blaetter, 16, 'der erste Belag ist drauf');
  await peach(Z);
  assert.equal((await peach(Z)).blaetter, 16, 'nichts doppelt');
  assert.equal((await luigi(`/copies/${mine[0].copyId}/return`, {})).code, 200);
  assert.equal((await peach(Z)).blaetter, 16, 'zurückgegeben: der Belag bleibt');
  await mehmet(`/copies/${mine[0].copyId}/submit`, {});
  assert.equal((await peach(Z)).blaetter, 16, 'zweite Abgabe zählt nicht noch einmal');
  sdb.pragma('foreign_keys = ON');
  sdb.prepare('DELETE FROM copies WHERE id = ?').run(mine[1].copyId);
  assert.equal((await peach(Z)).blaetter, 16, 'gelöscht: der Belag bleibt ohne Bezug');
  const fuellen = sdb.prepare('INSERT INTO pizza (class_id, copy_id) VALUES (?, NULL)');
  const bis = async (von, n) => { for (let i = von; i < n; i++) fuellen.run(T); return olena(Z); };
  const auf = (x) => x.karte.filter((z) => z.mal).map((z) => z.name);
  p = await bis(16, 63);
  assert.deepEqual([p.name, p.blaetter, p.fertig, auf(p)], ['Margherita', 63, 0, []]);
  p = await bis(63, 66);
  assert.deepEqual([p.name, p.blaetter, p.fertig, auf(p)], ['Salami', 2, 1, ['Margherita']], 'nach 64 Blättern steht die erste auf der Karte');
  p = await bis(66, 1023);
  assert.deepEqual([p.name, p.blaetter, p.fertig, auf(p).length], ['Mario Spezial', 127, 11, 11]);
  p = await bis(1023, 1024 + 65);
  assert.deepEqual([p.name, p.blaetter, p.fertig, p.karte[0].mal, p.karte[1].mal], ['Salami', 1, 13, 2, 1], 'Karte voll: zweite Runde');
  // Jeder Belag auf der Karte hat ein Bild
  const ui = fs.readFileSync(path.join(__dirname, '..', 'public', 'pizza-ui.js'), 'utf8');
  for (const z of p.karte) for (const b of z.belaege) assert.ok(ui.includes(`\n  '${b}': `), `Bild fehlt: ${b}`);
  step('Klassen-Pizza: Summe der Klasse, bleibt erhalten, Speisekarte');

  sdb.close();
  await stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Alle neuen Funktionen geprüft.');
})().catch(async (e) => {
  console.error(e, '\n', log.slice(-2500));
  server?.kill();
  process.exit(1);
});
