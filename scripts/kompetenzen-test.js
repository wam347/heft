// Kompetenzen und Zertifikat am echten Server: Regel, Aufträge, Lehrkraft, Fächer, frühere Klassen, PDF.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 4700 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kompetenzen-test-'));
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
  for (const i of [1, 2, 3, 4, 5]) write(`${NETZ}/3.1.${i} AB Blatt ${i}.pdf`);
  write('TAI11/LF2 Betriebssysteme/2.1 Aufbau/2.1.1 AB System.pdf');
  write('TAI11/LF2 Betriebssysteme/2.2 Info/2.2.1 IB Spickzettel.pdf');
  write(`${NETZ}/_Zusatz/_Kompetenzen.txt`, '# Notiz\n3.1.1, 3.1.2, 3.1.3: Ich kann IP-Adressen planen.\n3.1.4: Ich kann MAC-Adressen erklären.\n3.1.5: Ich kann ein Netz vorstellen.\n');
  write(`${NETZ}/_Zusatz/_Auftrag 3.1.4 Netz.txt`, 'titel: Netz\nblatt: 3.1.4 AB Blatt 4.pdf\n[Ticket A]\nbetreff: Hilfe\nsoll: Punkt eins\nsoll: Punkt zwei\n');
  write('TAI11/Prüfungen/Kurzarbeit.pdf');
  await start();
  const admin = await login({ username: 'admin', password: 'admin-passwort' });
  const P = {};
  for (const n of ['Luigi', 'Peach', 'Toad']) P[n] = await admin('/teachers', { displayName: n });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const T = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const kids = (await admin(`/classes/${T}/students`, { names: 'Olena Test\nMehmet Test' })).created;
  await admin('/sync', {});
  for (const c of (await admin(`/classes/${T}/themen`)).columns) await admin(`/classes/${T}/themen/spalten/${c.id}`, { title: c.title, fach: /LF3/.test(c.title) ? 'Netz' : 'System' }, 'PUT');
  await admin(`/classes/${T}/lehrkraefte/${P.Luigi.id}`, { leader: true, faecher: [] }, 'PUT');
  await admin(`/classes/${T}/lehrkraefte/${P.Peach.id}`, { faecher: ['Netz'] }, 'PUT');
  const [luigi, peach, toad] = await Promise.all(['Luigi', 'Peach', 'Toad'].map((n) => login(P[n])));
  const [olena, mehmet] = await Promise.all(kids.map(login));
  const sdb = new Database(path.join(DATA, 'heft.sqlite'), { fileMustExist: true });
  const uid = (k) => sdb.prepare('SELECT id FROM users WHERE username = ?').pluck().get(k.username);
  const [o, m] = kids.map(uid);
  sdb.prepare("UPDATE versions SET fields_json = ? WHERE sheet_id IN (SELECT id FROM sheets WHERE path NOT LIKE '%3.1.5%' AND path NOT LIKE '%2.2.1%')").run(JSON.stringify([{ id: 'a', type: 'text' }]));
  const punkte = (nr, score, wer = o, status = 'abgegeben') => assert.equal(sdb.prepare('UPDATE copies SET score = ?, max_score = 10, status = ? WHERE student_id = ? AND sheet_id = (SELECT id FROM sheets WHERE class_id = ? AND path LIKE ?)').run(score, status, wer, T, `%/${nr} %`).changes, 1);
  const K = `/classes/${T}/kompetenzen`;
  const flach = (r) => Object.fromEntries(r.faecher.flatMap((f) => f.liste).map((k) => [k.text, k]));
  const IP = 'Ich kann IP-Adressen planen.', MAC = 'Ich kann MAC-Adressen erklären.', VOR = 'Ich kann ein Netz vorstellen.', AUF = 'Ich kann Aufgaben zum Thema „Aufbau“ lösen.';

  // ---------- Regel ----------
  let r = await olena(K);
  assert.deepEqual([r.erreicht, r.gesamt], [0, 4], 'Infoblatt ohne Satz ist keine Kompetenz, Prüfung zählt nicht');
  assert.deepEqual(r.faecher.map((f) => f.fach), ['System', 'Netz']);
  assert.equal((await olena(`/classes/${T}/zertifikat.pdf`)).code, 404);
  punkte('3.1.1', 7);
  punkte('3.1.2', 6.9);
  r = flach(await olena(K));
  assert.deepEqual([r[IP].stand, r[IP].geschafft, r[IP].noetig], ['unterwegs', 1, 2], '69 % reicht nicht');
  punkte('3.1.3', 9);
  assert.equal(flach(await olena(K))[IP].stand, 'erreicht', 'zwei von drei');
  punkte('2.1.1', 8, o, 'begonnen');
  assert.equal(flach(await olena(K))[AUF].stand, 'offen', 'noch nicht kontrolliert oder abgegeben');
  punkte('2.1.1', 8);
  assert.equal(flach(await olena(K))[AUF].stand, 'erreicht');
  assert.equal((await mehmet(K)).erreicht, 0);
  step('Regel: 70 Prozent und zwei Drittel der Nummern');

  // ---------- Auftrag ----------
  const tpl = (await luigi(`/classes/${T}/auftraege`)).templates[0];
  const job = await luigi(`/classes/${T}/auftraege`, { templateId: tpl.id, timer: false, groups: [{ members: [{ id: o }] }, { members: [{ id: m }] }] });
  const ja = (i, keys) => keys.forEach((k) => sdb.prepare("INSERT OR REPLACE INTO job_fields (group_id, key, value) VALUES (?, ?, 'ja')").run(job.groups[i].id, k));
  ja(0, ['4.soll0', '4.soll1']);
  ja(1, ['4.soll0']);
  assert.equal(flach(await olena(K))[MAC].stand, 'offen', 'läuft noch');
  assert.equal((await luigi(`/auftraege/${job.id}/fertig`, { done: true })).code, 200);
  r = flach(await olena(K))[MAC];
  assert.deepEqual([r.stand, r.nachweise.map((n) => [n.art, n.prozent])], ['erreicht', [['auftrag', 100]]]);
  assert.equal(flach(await mehmet(K))[MAC].stand, 'unterwegs', 'nur die Hälfte erfüllt');
  step('Aufträge zählen nach dem Abschluss');

  // ---------- Lehrkraft ----------
  const alle = await luigi(K);
  assert.deepEqual(alle.liste.map((s) => [s.name, s.erreicht, s.gesamt]), [['Mehmet Test', 0, 4], ['Olena Test', 3, 4]]);
  assert.deepEqual((await peach(K)).liste.map((s) => s.gesamt), [3, 3], 'nur das eigene Fach');
  assert.equal((await toad(K)).code, 403);
  assert.equal((await olena(`${K}?schueler=${m}`)).code, 403);
  assert.equal((await olena(`/classes/${T}/zertifikat.pdf?schueler=${m}`)).code, 403);
  const bei = async (c, wer) => flach(await c(`${K}?schueler=${wer}`));
  const vor = (await bei(peach, m))[VOR];
  assert.equal(vor.nurLehrkraft, true);
  const setze = (c, key, urteil, wer = m) => c(`${K}/${wer}`, { key, urteil }, 'PUT');
  assert.equal((await setze(mehmet, vor.key, 1)).code, 403);
  assert.equal((await setze(peach, (await bei(luigi, m))[AUF].key, 1)).code, 404, 'anderes Fach');
  assert.equal((await setze(peach, vor.key, 5)).code, 400);
  assert.equal((await setze(peach, vor.key, 1)).code, 200);
  assert.deepEqual([flach(await mehmet(K))[VOR].stand, flach(await mehmet(K))[VOR].urteil], ['erreicht', 1]);
  assert.equal(flach(await olena(K))[VOR].stand, 'offen', 'gilt nur für einen');
  await setze(luigi, r.key, -1, o);
  assert.equal(flach(await olena(K))[MAC].stand, 'unterwegs', 'zurückgestellt geht vor der Regel');
  await setze(luigi, r.key, 0, o);
  assert.equal(flach(await olena(K))[MAC].stand, 'erreicht');
  step('Lehrkraft bestätigt und stellt zurück, nur im eigenen Fach');

  // ---------- Zertifikat ----------
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const holen = async (c, q = '', k = T) => {
    const res = await fetch(`${BASE}/api/classes/${k}/zertifikat.pdf${q}`, { headers: { Cookie: c.cookie() } });
    assert.equal(res.status, 200);
    const doc = await getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise;
    let text = '';
    for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ');
    return { seiten: doc.numPages, text };
  };
  let z = await holen(olena);
  assert.equal(z.seiten, 1);
  for (const t of ['Olena Test', 'Klasse TAI11', 'IP-Adressen planen', 'MAC-Adressen erklären', '1 Auftrag im Team abgeschlossen']) assert.ok(z.text.includes(t), t);
  assert.ok(!/ein Netz vorstellen|Mehmet|%/.test(z.text), 'nur Erreichtes, keine Prozente');
  assert.equal((await holen(luigi)).seiten, 2, 'eine Seite je Schüler');
  z = await holen(peach, `?schueler=${o}`);
  assert.ok(!z.text.includes('Aufbau') && z.text.includes('nur die Fächer der ausstellenden Lehrkraft'));
  // Viele Kompetenzen: engere Zeilen sparen eine Seite nur für die Unterschrift
  const P2 = require('../src/printpdf');
  const { zertifikat } = require('../src/kompetenzen');
  const seiten = [];
  for (const n of [14, 23, 60]) {
    const ctx = await P2.newDoc('x');
    zertifikat(P2, ctx, { name: 'TAI11', school_year: '2026/27' }, 'Olena Test', { faecher: [{ fach: 'Netz', liste: Array.from({ length: n }, (_, i) => ({ stand: 'erreicht', text: `Ich kann Punkt ${i} planen.` })) }] }, ['3 Übungen in Lern-Apps'], false);
    seiten.push(ctx.doc.getPageCount());
    await ctx.doc.save();
  }
  assert.deepEqual(seiten, [1, 1, 2]);
  step('Zertifikat als PDF, einzeln und für die Klasse');

  // ---------- Nächstes Schuljahr ----------
  const neu = (await admin(`/classes/${T}/hochstufen`, { name: 'TAI12', schoolYear: '2027/28' })).newClassId;
  r = await olena(`/classes/${neu}/kompetenzen`);
  assert.equal(r.erreicht, 3, 'Kompetenzen der alten Klasse bleiben');
  assert.ok((await holen(olena, '', neu)).text.includes('Klasse TAI12'));
  assert.equal((await setze(luigi, vor.key, 0)).code, 409, 'Archiv nur lesen');
  step('Frühere Klassen zählen mit');
  sdb.close();
  await stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\nAlles in Ordnung.');
  process.exit(0);
})().catch((e) => { console.error(e); console.error(log.slice(-2000)); server?.kill(); process.exit(1); });
