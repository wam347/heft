// Material im Browser hochladen: Rechte, Verteilen, Ersetzen, Löschen, Zusammenspiel mit dem Repo und der Sicherung.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const JSZip = require('jszip');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-test-'));
const M = path.join(tmp, 'material');
const SICH = path.join(tmp, 'sicherung');
const PORT = 5300 + Math.floor(Math.random() * 90);
Object.assign(process.env, { PORT, DATA_DIR: path.join(tmp, 'data'), MATERIAL_DIR: M, MATERIAL_REPO_URL: '', ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_DIR: SICH, BACKUP_TIME: 'aus', OCR_LANG: 'aus', LLDAP_URL: 'aus', GOTENBERG_URL: 'http://127.0.0.1:9' });
const step = (t) => console.log('✓', t);
function client() {
  let cookie = '';
  return async (p, body, method, raw = false) => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', Cookie: cookie }, body: raw ? body : body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    if (!(res.headers.get('content-type') || '').includes('json')) return { code: res.status, buf: Buffer.from(await res.arrayBuffer()), headers: res.headers };
    return { ...(await res.json().catch(() => ({}))), code: res.status };
  };
}

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const base = Buffer.from(await d.save());
  const pdf = (x) => Buffer.concat([base, Buffer.from(`\n%${x}`)]);
  const write = (rel, data = pdf(rel)) => { fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true }); fs.writeFileSync(path.join(M, rel), data); };
  const NETZ = 'Informatik/Netzwerktechnik';
  const fuellen = () => {
    for (let i = 1; i <= 6; i++) write(`${NETZ}/3.4 Strukturen/3.4.${i} AB Blatt ${i}.pdf`);
    write('Informatik/IT-Technik/2.1 Hardware/2.1.1 AB Hardware.pdf');
    write('Metalltechnik/Instandhaltung/7.1 Getriebe/7.1.1 AB Getriebe.pdf');
    write('Allgemeinbildende Fächer/Mathematik/.gitkeep', '');
  };
  fuellen();
  require('../src/server');
  const db = require('../src/db');
  const { syncAgain, materialFile } = require('../src/sync');
  await new Promise((r) => setTimeout(r, 400));
  const n = (q, ...a) => db.prepare(q).pluck().get(...a);
  const admin = client();
  await admin('/login', { username: 'admin', password: 'admin-passwort' });
  const klasse = async (name) => (await admin('/classes', { name, joinAsTeacher: false })).id;
  const [A, B] = [await klasse('IT10'), await klasse('IT11')];
  const P = {};
  for (const x of ['Mario', 'Luigi', 'Toad']) P[x] = await admin('/teachers', { displayName: x });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const peach = (await admin(`/classes/${A}/students`, { names: 'Peach Test' })).created[0];
  const yoshi = (await admin(`/classes/${B}/students`, { names: 'Yoshi Test' })).created[0];
  const spalte = async (k, title) => (await admin(`/classes/${k}/themen/spalten`, { title })).id || (await admin(`/classes/${k}/themen`)).columns.find((c) => c.title === title).id;
  const col = {};
  for (const k of [A, B]) col[k] = { netz: await spalte(k, 'Netzwerktechnik'), it: await spalte(k, 'IT-Technik') };
  const THEMA = `${NETZ}/3.4 Strukturen`;
  for (const k of [A, B]) assert.equal((await admin(`/classes/${k}/themen`, { changes: { [THEMA]: col[k].netz } }, 'PUT')).code, 200);
  // Mario: Netzwerktechnik in IT10. Luigi: Netzwerktechnik in IT11. Toad: Mathematik in IT10.
  await admin(`/classes/${A}/lehrkraefte/${P.Mario.id}`, { faecher: ['Netzwerktechnik'] }, 'PUT');
  await admin(`/classes/${B}/lehrkraefte/${P.Luigi.id}`, { faecher: ['Netzwerktechnik'] }, 'PUT');
  await admin(`/classes/${A}/lehrkraefte/${P.Toad.id}`, { faecher: ['Mathematik'] }, 'PUT');
  const C = {};
  for (const [k, u] of Object.entries({ mario: P.Mario, luigi: P.Luigi, toad: P.Toad, peach, yoshi })) { C[k] = client(); assert.equal((await C[k]('/login', { username: u.username, password: u.password })).code, 200); }
  const url = (k, q) => `/classes/${k}/hochladen?${new URLSearchParams(q)}`;
  const hoch = (c, k, q, data = pdf(q.name)) => c(url(k, q), data, 'POST', true);
  const fertig = (c, k, srcs = []) => c(`/classes/${k}/hochladen/fertig`, { srcs });
  const thema = async (c, k, src = THEMA) => (await c(`/classes/${k}/themen`)).groups.flatMap((g) => g.topics).find((t) => t.src === src);
  const blatt = (k, src) => db.prepare('SELECT * FROM sheets WHERE class_id = ? AND src = ?').get(k, src);
  const abgleich = async () => assert.equal((await syncAgain()).fehler, 0);

  // ---------- Rechte ----------
  const q = { thema: THEMA, name: '3.4.9 AB Größe.pdf' };
  assert.equal((await hoch(client(), A, q)).code, 401);
  assert.equal((await hoch(C.peach, A, q)).code, 403);
  assert.equal((await hoch(C.luigi, A, q)).code, 404, 'nicht seine Klasse');
  assert.equal((await hoch(C.toad, A, q)).code, 403, 'nicht sein Fach');
  assert.equal((await hoch(C.mario, A, { fach: 'Metalltechnik/Instandhaltung', neu: '7.9 Neu', name: 'a.pdf' })).code, 403);
  assert.equal((await hoch(C.mario, A, { fach: 'Informatik/IT-Technik', neu: '2.9 Neu', name: 'a.pdf' })).code, 403);
  assert.deepEqual([(await thema(C.mario, A)).hoch, (await thema(C.toad, A)).hoch], [{ sofort: ['IT10'], spaeter: ['IT11'] }, null]);
  step('Hochladen nur für Lehrkräfte und nur im eigenen Fach');

  for (const [name, data] of [['x.html'], ['y.webapp'], ['_z.pdf'], ['ohne'], ['Lernkarten 3.4.csv'], ['kaputt.pptx', Buffer.from('nein')], ['kaputt.pdf', Buffer.from('nein')], ['leer.pdf', Buffer.alloc(0)], ['3.4.1 AB Blatt 1.pdf'], ['3.4.1 ab blatt 1.PDF'], [`${'ä'.repeat(90)}.pdf`]])
    assert.equal((await hoch(C.mario, A, { thema: THEMA, name }, data)).code, 400, name);
  assert.equal((await hoch(C.mario, A, { thema: THEMA, name: '3.4.1 AB Blatt 1.pdf' }, Buffer.alloc(30e6, 1))).code, 400, 'Absage kommt auch bei großen Dateien an');
  const frech = await hoch(C.mario, A, { thema: THEMA, name: 'a/../../b.pdf' });
  assert.equal(frech.src, `${THEMA}/a-..-..-b.pdf`, 'Pfade im Namen werden entschärft');
  const ablage = (src) => path.join(process.env.DATA_DIR, 'hochgeladen', n('SELECT ablage FROM uploads WHERE src = ?', src));
  assert.ok(fs.existsSync(ablage(frech.src)));
  step('Falsche Namen und Inhalte werden abgelehnt');

  // ---------- Verteilen ----------
  const neu = await hoch(C.mario, A, q);
  assert.equal(neu.code, 200);
  const S = neu.src;
  assert.equal(S, `${THEMA}/3.4.9 AB Größe.pdf`);
  assert.equal((await hoch(C.mario, A, q)).code, 400, 'zweimal derselbe Name');
  let r = await fertig(C.mario, A, [S]);
  assert.deepEqual([r.fertig, r.fehler], [true, []]);
  const kopie = (k, src) => n('SELECT c.id FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ? AND s.src = ?', k, src);
  assert.ok(kopie(A, S), 'Peach hat das Blatt');
  assert.equal(blatt(B, S), undefined, 'IT11 wartet auf Luigis Kreuz');
  let t = await thema(C.luigi, B);
  let f = t.files.find((x) => x.src === S);
  assert.deepEqual([f.pick, f.upload.von, f.upload.darf], [null, 'Mario', false]);
  assert.equal((await C.luigi(`/classes/${B}/themen`, { changes: { [S]: 'erben' } }, 'PUT')).code, 200);
  assert.ok(kopie(B, S));
  assert.ok(!fs.existsSync(path.join(M, S)), 'nichts im Ordner des Repos');
  step('Eigene Klassen bekommen das Blatt sofort, fremde nach ihrem Kreuz');

  const pr = (await hoch(C.mario, A, { thema: THEMA, name: '3.4.9 PR Strukturen.pdf', lehrer: '1' })).src;
  const loes = (await hoch(C.mario, A, { thema: THEMA, name: '3.4.9 AB Größe Lösung.pdf' })).src;
  await fertig(C.mario, A);
  for (const src of [pr, loes]) {
    assert.equal(kopie(A, src), undefined, 'nicht für Lernende');
    assert.equal(n('SELECT x.area FROM sheets s JOIN sections x ON x.id = s.section_id WHERE s.class_id = ? AND s.src = ?', A, src), 'lehrer');
  }
  t = await thema(C.mario, A);
  assert.deepEqual(t.weitere.map((x) => x.name).sort(), ['3.4.9 AB Größe Lösung.pdf', '3.4.9 PR Strukturen.pdf']);
  step('Dateien nur für Lehrkräfte und Lösungen bleiben im Lehrerbereich');

  // Neues Thema, auch in einem Fach ohne Material und ohne Kreuz (Mathematik)
  const mathe = await hoch(C.toad, A, { fach: 'Allgemeinbildende Fächer/Mathematik', neu: '1.1 Brüche', name: '1.1.1 AB Brüche.pdf' });
  assert.equal(mathe.code, 200, mathe.error);
  assert.equal((await hoch(C.toad, A, { fach: 'Allgemeinbildende Fächer/Mathematik', neu: '1.1 brüche', name: '1.1.2 AB Mehr.pdf' })).thema, mathe.thema, 'gleicher Name, gleiches Thema');
  for (const x of ['_Lehrer', '00_Prüfungen', 'LF4 Neu', 'Downloads', ' .. ']) assert.equal((await hoch(C.toad, A, { fach: 'Allgemeinbildende Fächer/Mathematik', neu: x, name: 'a.pdf' })).code, 400, x);
  await fertig(C.toad, A);
  assert.equal(blatt(A, mathe.src), undefined, 'neues Thema wartet auf ein Kreuz');
  const mcol = (await C.toad(`/classes/${A}/themen`)).columns.find((c) => c.eigen).id;
  assert.equal((await C.toad(`/classes/${A}/themen`, { changes: { [mathe.thema]: mcol } }, 'PUT')).code, 200);
  assert.ok(kopie(A, mathe.src));
  step('Neues Thema im eigenen Fach, mit Kreuz bei den Lernenden');

  // ---------- Ersetzen ----------
  const uid = (src) => n('SELECT id FROM uploads WHERE src = ?', src);
  const ersetzen = (c, k, id, name, data) => c(`/classes/${k}/hochladen/${id}?${new URLSearchParams({ name })}`, data, 'PUT', true);
  assert.equal((await C.peach(`/copies/${kopie(A, S)}/layer/student`, { data: { pages: [], answers: { a: 'Antwort' } } }, 'PUT')).code, 200);
  assert.equal((await C.peach(`/copies/${kopie(A, S)}/submit`, {})).code, 200);
  const alt = ablage(S);
  assert.equal((await ersetzen(C.luigi, B, uid(S), 'neu.pdf', pdf('neu'))).code, 403, 'Datei einer anderen Lehrkraft, auch in fremder Klasse');
  assert.equal((await ersetzen(C.toad, A, uid(S), 'neu.pdf', pdf('neu'))).code, 404);
  assert.equal((await ersetzen(C.mario, A, uid(S), 'neu.docx', pdf('neu'))).code, 400);
  const v = blatt(A, S).current_version_id;
  assert.equal((await ersetzen(C.mario, A, uid(S), 'neu.pdf', pdf('neu'))).code, 200);
  await fertig(C.mario, A, [S]);
  assert.notEqual(blatt(A, S).current_version_id, v);
  assert.ok(!fs.existsSync(alt) && fs.existsSync(ablage(S)));
  assert.equal(n('SELECT update_available FROM copies WHERE id = ?', kopie(A, S)), 1, 'angefangen: nur ein Hinweis');
  assert.equal(n('SELECT version_id FROM copies WHERE id = ?', kopie(B, S)), blatt(B, S).current_version_id, 'nicht angefangen: neue Fassung');
  step('Ersetzen wirkt wie eine geänderte Datei im Repo');

  // ---------- Herunterladen ----------
  const o = await C.luigi(`/classes/${B}/hochladen/${uid(S)}/original`);
  assert.ok(o.buf.equals(pdf('neu')));
  assert.match(o.headers.get('content-disposition'), /^attachment; .*3\.4\.9%20AB%20Gr%C3%B6%C3%9Fe\.pdf/);
  assert.equal((await C.peach(`/classes/${A}/hochladen/${uid(S)}/original`)).code, 403);
  assert.equal((await C.toad(`/classes/${A}/hochladen/${uid(S)}/original`)).code, 404);
  const z = await JSZip.loadAsync((await C.mario(`/classes/${A}/hochgeladen.zip`)).buf);
  assert.deepEqual(Object.values(z.files).filter((x) => !x.dir).map((x) => x.name.normalize('NFC')).sort(), [S, pr, loes, frech.src].sort(), 'nur das eigene Fach');
  step('Originale einzeln und als ZIP');

  // ---------- Repo und Hochgeladenes nebeneinander ----------
  fs.rmSync(path.join(M, 'Informatik'), { recursive: true });
  fs.rmSync(path.join(M, 'Metalltechnik'), { recursive: true });
  await abgleich();
  assert.equal(n(`SELECT COUNT(*) FROM sheets WHERE class_id = ${A} AND removed = 0 AND src LIKE '%AB Blatt%'`), 6, 'leeres Repo blendet nichts aus, obwohl Hochgeladenes da ist');
  assert.ok((await admin('/sync/log')).fehlend);
  fuellen();
  await abgleich();
  assert.equal((await admin('/sync/log')).fehlend, null);
  step('Schutz vor leerem Repo gilt weiter');

  const aid = kopie(A, S);
  write(S, pdf('aus dem Repo'));
  await abgleich();
  assert.equal(kopie(A, S), aid, 'dasselbe Blatt');
  assert.ok(fs.readFileSync(materialFile(S)).equals(pdf('aus dem Repo')));
  t = await thema(C.mario, A);
  assert.equal(t.files.find((x) => x.src === S).upload, null);
  assert.equal(t.weitere.find((x) => x.name === path.basename(S)).verdeckt, true);
  assert.equal((await C.mario(`/classes/${A}/hochladen/${uid(S)}`, null, 'DELETE')).code, 200);
  await abgleich();
  assert.deepEqual([blatt(A, S).removed, kopie(A, S)], [0, aid], 'das Blatt aus dem Repo bleibt');
  assert.equal((await C.mario(`/classes/${A}/hochladen/99999`, null, 'DELETE')).code, 404, 'Dateien aus dem Repo haben keine Nummer');
  fs.rmSync(path.join(M, S));
  await abgleich();
  assert.equal(blatt(A, S).removed, 1);
  step('Gleicher Platz: die Datei aus dem Repo gilt');

  // Ordner im Repo umbenannt: erst über die Nummer, dann über _Umzug.txt
  assert.equal((await hoch(C.mario, A, q)).code, 200);
  await fertig(C.mario, A, [S]);
  assert.deepEqual([blatt(A, S).removed, kopie(A, S)], [0, aid], 'wieder hochgeladen: Abgabe ist wieder da');
  assert.equal(blatt(B, S).removed, 0, 'auch in der Klasse, die es schon hatte');
  fs.renameSync(path.join(M, THEMA), path.join(M, `${NETZ}/3.4 Netzaufbau`));
  await abgleich();
  const S2 = S.replace('3.4 Strukturen', '3.4 Netzaufbau');
  assert.deepEqual([blatt(A, S), blatt(A, S2).removed, kopie(A, S2)], [undefined, 0, aid]);
  assert.equal(uid(S), undefined);
  assert.equal((await thema(C.mario, A, `${NETZ}/3.4 Netzaufbau`)).files.length, 8);
  fs.mkdirSync(path.join(M, 'Informatik/Netze'));
  fs.renameSync(path.join(M, `${NETZ}/3.4 Netzaufbau`), path.join(M, 'Informatik/Netze/5.1 Aufbau'));
  write('_Umzug.txt', `${NETZ}/3.4 Netzaufbau -> Informatik/Netze/5.1 Aufbau\n`);
  await abgleich();
  const S3 = 'Informatik/Netze/5.1 Aufbau/3.4.9 AB Größe.pdf';
  assert.deepEqual([blatt(A, S3).removed, kopie(A, S3), !!materialFile(S3)], [0, aid, true]);
  assert.ok((await thema(C.mario, A, 'Informatik/Netze/5.1 Aufbau')).pick, 'Kreuz zieht mit');
  step('Umbenannter Ordner im Repo nimmt Hochgeladenes, Kreuze und Abgaben mit');

  // ---------- Löschen ----------
  assert.equal((await C.luigi(`/classes/${B}/hochladen/${uid(S3)}`, null, 'DELETE')).code, 403);
  const weg = ablage(S3);
  const sicher = await require('../src/backup').run('von Hand');
  assert.equal(sicher.ok, true);
  const inSicherung = path.join(SICH, 'dateien', path.relative(process.env.DATA_DIR, weg));
  assert.ok(fs.existsSync(inSicherung), 'Original liegt in der Sicherung');
  // Nur die Datenbank eingespielt: Datei fehlt
  fs.renameSync(weg, `${weg}.x`);
  await abgleich();
  assert.equal(blatt(A, S3).removed, 0, 'fehlt nur auf der Platte: Blatt bleibt');
  await abgleich();
  assert.equal(n("SELECT COUNT(*) FROM sync_log WHERE message LIKE '%fehlt auf dem Server%'"), 1);
  assert.equal((await C.mario(`/classes/${A}/hochladen/${uid(S3)}/original`)).code, 404);
  fs.renameSync(`${weg}.x`, weg);
  await abgleich();
  assert.equal((await C.mario(`/classes/${A}/hochladen/${uid(S3)}`, null, 'DELETE')).code, 200);
  assert.equal(blatt(A, S3).removed, 1);
  await abgleich();
  assert.equal((await admin('/sync/log')).fehlend, null, 'Löschen löst den Schutz nicht aus');
  assert.ok(!fs.existsSync(weg) && fs.existsSync(inSicherung));
  await admin('/sync/purge', {});
  assert.ok(n("SELECT data FROM layers WHERE copy_id = ? AND kind = 'student'", aid).includes('Antwort'), 'Abgabe bleibt');
  step('Löschen blendet aus, Abgaben bleiben, die Sicherung hat das Original');

  // Umwandlung klappt nicht: Meldung statt Stille
  const pp = await new JSZip().file('a.txt', 'x').generateAsync({ type: 'nodebuffer' });
  const kaputt = (await hoch(C.mario, A, { thema: 'Informatik/Netze/5.1 Aufbau', name: '5.1.9 AB Kaputt.docx' }, pp)).src;
  r = await fertig(C.mario, A, [kaputt]);
  assert.equal(r.fehler.length, 1);
  step('Fehler beim Umwandeln werden gemeldet');

  // Archiv und Konto gelöscht
  db.prepare('DELETE FROM users WHERE id = ?').run(P.Toad.id);
  assert.equal(n('SELECT user_id FROM uploads WHERE src = ?', mathe.src), null, 'Datei bleibt ohne Namen');
  db.prepare('UPDATE classes SET archived = 1 WHERE id = ?').run(A);
  assert.equal((await hoch(admin, A, { ...q, thema: 'Informatik/Netze/5.1 Aufbau' })).code, 409);
  step('Archivierte Klassen sind nur zum Lesen');
  console.log('Upload-Tests bestanden.');
  process.exit(0);
})().catch((e) => { console.error('✗', e); process.exit(1); });
