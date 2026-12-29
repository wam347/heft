// Themen je Klasse ankreuzen: erster Stand, abwählen, wieder ankreuzen, Lernfeld wechseln, nächstes Schuljahr.
// Schülerarbeiten und Punkte dürfen dabei nie verloren gehen.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const express = require('express');
const { PDFDocument } = require('pdf-lib');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'themen-test-'));
const M = path.join(tmp, 'material');
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.MATERIAL_DIR = M;
process.env.MATERIAL_REPO_URL = '';
fs.mkdirSync(M, { recursive: true });
const write = (rel, data) => {
  const f = path.join(M, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};
const mv = (a, b) => fs.renameSync(path.join(M, a), path.join(M, b));
const step = (t) => console.log('✓', t);

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  const cards = 'Vorderseite;Rückseite;Hinweis\nLAN;Netz;\n';
  const job = 'titel: Netz\n[Ticket A]\nbetreff: Hilfe\n';
  const NET = 'IT10/LF3 IT-Systeme';
  const TEC = 'IT10/LF2 IT-Technik';
  for (const [dir, no] of [[`${NET}/3.1 Einführung`, '3.1'], [`${NET}/3.9 Strom`, '3.9'], [`${TEC}/2.3 Auswahl`, '2.3'], [`${TEC}/2.4 Komponenten`, '2.4'], ['TAI11/LF2 Betriebssysteme/2.4 Bootprozess', '2.4']]) {
    for (const i of [1, 2, 3]) {
      write(`${dir}/${no}.${i} AB Blatt.pdf`, pdf);
      write(`${dir}/_Lernkarten ${no}.${i}.csv`, cards);
      write(`${dir}/_Auftrag ${no}.${i} Netz.txt`, job);
      write(`${dir}/_Lehrer/${no}.${i} PR Blatt.pdf`, pdf);
    }
  }
  write('TAI11/LF3 Netzwerktechnik/_Verweis.txt', `quelle: ${NET}\n`);
  write('TAI11/LF4 Computersysteme/_Verweis.txt', `quelle: ${TEC}\nnur: 2.4\nohne: 2.4.3 AB Blatt.pdf\n\nquelle: ${TEC}/2.4 Komponenten\nnur: 2.4.3 AB Blatt.pdf\n`);
  write('TAI11/Prüfungen/Kurzarbeit.pdf', pdf);

  const db = require('../src/db');
  require('../src/selfcheck');
  const { syncAll } = require('../src/sync');
  const themen = require('../src/themen');
  const points = require('../src/points');
  const progress = require('../src/progress');

  let user;
  const app = express().use(express.json()).use((req, _res, next) => ((req.user = user), next()));
  themen.register(app);
  require('../src/schoolyear').register(app);
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const call = async (p, method = 'GET', body) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { code: r.status, ...(await r.json()) };
  };
  const mkUser = (name, role) => db.prepare('SELECT * FROM users WHERE id = ?').get(db.prepare("INSERT INTO users (username, display_name, role, pw_hash) VALUES (?, ?, ?, 'x')").run(name, name, role).lastInsertRowid);
  const teacher = mkUser('lehrkraft', 'teacher');
  user = teacher;
  const mkClass = (name, students = []) => {
    const id = db.prepare("INSERT INTO classes (name, school_year) VALUES (?, '2026/27')").run(name).lastInsertRowid;
    db.prepare("INSERT INTO memberships (class_id, user_id, role) VALUES (?, ?, 'teacher')").run(id, teacher.id);
    require('../src/rollen').setTeacher(id, teacher.id, { leader: true, subjects: ['*'] });
    for (const s of students) db.prepare("INSERT INTO memberships (class_id, user_id, role) VALUES (?, ?, 'student')").run(id, s.id);
    return id;
  };
  const [mario, luigi] = [mkUser('mario', 'student'), mkUser('luigi', 'student')];
  const T = mkClass('TAI11', [mario, luigi]);
  const I = mkClass('IT10A');
  const sheets = (c, where = 'removed = 0') => db.prepare(`SELECT id, path, src FROM sheets WHERE class_id = ? AND ${where} ORDER BY path`).all(c);
  const jobs = (c) => db.prepare('SELECT path FROM job_templates WHERE class_id = ? AND removed = 0 ORDER BY path').all(c).map((r) => r.path);
  const one = (c, src) => db.prepare('SELECT s.*, sec.folder FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.class_id = ? AND s.src = ?').get(c, src);
  const work = (c, src, who, status = 'abgegeben', score = 7) =>
    db.prepare('UPDATE copies SET status = ?, score = ?, max_score = 10 WHERE sheet_id = ? AND student_id = ?').run(status, score, one(c, src).id, who.id);
  const copy = (c, src, who) => db.prepare('SELECT id, status, score FROM copies WHERE sheet_id = ? AND student_id = ?').get(one(c, src).id, who.id);
  const ok = async () => assert.equal((await syncAll()).fehler, 0);
  const save = async (c, changes) => {
    const r = await call(`/classes/${c}/themen`, 'PUT', { changes });
    assert.deepEqual([r.code, r.fertig, r.fehler], [200, true, 0], JSON.stringify(r));
  };
  const view = (c) => call(`/classes/${c}/themen`);
  const col = async (c, re) => (await view(c)).columns.find((x) => re.test(x.title)).id;
  const topic = async (c, src) => (await view(c)).groups.flatMap((g) => g.topics).find((t) => t.src === src);

  // Stand der bisherigen Fassung nachstellen: gleiche Pfade, keine Quelle, Abgabe vorhanden
  await ok();
  assert.equal(sheets(T).length, 4 * 9 + 1);
  assert.equal(sheets(I).length, 4 * 9);
  assert.ok(sheets(I).every((s) => s.path.endsWith(' → IT10A') && s.path.startsWith('IT10/')));
  let v = await view(T);
  assert.equal(v.columns.length, 11, 'Spalten der TAI11 ohne Doppelte');
  assert.deepEqual(v.columns.slice(0, 4).map((c) => c.folder), ['LF1 Betriebssysteme und Hardware', 'LF2 Betriebssysteme', 'LF3 Netzwerktechnik', 'LF4 Computersysteme']);
  const [lf2, lf3, lf4] = v.columns.slice(1, 4).map((c) => c.id);
  assert.equal((await topic(T, `${NET}/3.1 Einführung`)).pick, lf3);
  assert.equal((await topic(T, `${TEC}/2.4 Komponenten`)).pick, lf4);
  assert.ok((await topic(T, `${TEC}/2.4 Komponenten`)).files.every((f) => f.pick === 'erben'));
  assert.equal((await topic(T, `${TEC}/2.3 Auswahl`)).pick, null);
  assert.equal((await topic(T, 'TAI11/LF2 Betriebssysteme/2.4 Bootprozess')).pick, lf2);
  step('Erster Stand: Ordner und Verweis-Dateien sind angekreuzt, Spalten der TAI11');

  // Bestand aus der bisherigen Fassung (Pfad 2.4.3 direkt im Lernfeld, ohne Quelle)
  const S243 = `${TEC}/2.4 Komponenten/2.4.3 AB Blatt.pdf`;
  db.exec('DELETE FROM topic_picks; DELETE FROM topic_known; DELETE FROM topic_columns; UPDATE classes SET themen = 0');
  db.prepare("UPDATE sheets SET path = 'TAI11/LF4 Computersysteme/2.4.3 AB Blatt.pdf' WHERE id = ?").run(one(T, S243).id);
  work(T, S243, mario);
  const before = copy(T, S243, mario);
  db.exec('UPDATE sheets SET src = NULL');
  const ids = [T, I].map((c) => sheets(c).map((s) => s.id).sort());
  await ok();
  assert.deepEqual([T, I].map((c) => sheets(c).map((s) => s.id).sort()), ids, 'keine neuen und keine fehlenden Blätter');
  assert.deepEqual(copy(T, S243, mario), before);
  step('Umstieg: dieselben Blätter, Abgaben und Punkte');

  // Abwählen: wer gearbeitet hat, behält Blatt und Punkte
  const T39 = `${NET}/3.9 Strom`;
  const S391 = `${T39}/3.9.1 AB Blatt.pdf`;
  work(T, S391, mario);
  const c391 = copy(T, S391, mario);
  const p = await call(`/classes/${T}/themen/vorschau`, 'POST', { changes: { [T39]: null } });
  assert.deepEqual(p.aenderungen, [{ art: 'weg', thema: '3.9 Strom', blaetter: 3, nach: null, bearbeitet: 1 }]);
  assert.equal(p.students, 2);
  assert.equal(sheets(T).filter((s) => s.src?.startsWith(T39)).length, 9, 'Vorschau ändert nichts');
  const excel = async () => {
    const wb = await points.buildWorkbook(db.prepare('SELECT * FROM classes WHERE id = ?').get(T));
    return JSON.stringify(wb.getWorksheet('LF3 Netzwerke planen und realis')?.getSheetValues() || []);
  };
  await save(T, { [T39]: null });
  assert.ok(sheets(T).every((s) => !s.src?.startsWith(T39)));
  assert.ok(jobs(T).every((x) => !x.includes('3.9')) && jobs(I).some((x) => x.includes('3.9')));
  assert.equal(sheets(T, 'removed = 1').length, 0, '„Endgültig löschen“ darf nichts davon finden');
  assert.deepEqual(copy(T, S391, mario), c391);
  assert.ok((await excel()).includes('3.9.1 AB Blatt') && !(await excel()).includes('3.9.2 AB Blatt'), 'Punkte bleiben in der Excel-Liste');
  await ok();
  assert.deepEqual(copy(T, S391, mario), c391);
  step('Kreuz entfernt: Arbeit, Punkte und Excel bleiben, „Endgültig löschen“ greift nicht');

  await save(T, { [T39]: lf3 });
  assert.equal(sheets(T).filter((s) => s.src?.startsWith(T39)).length, 9);
  assert.deepEqual(copy(T, S391, mario), c391);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM copies WHERE sheet_id = ?').get(one(T, S391).id).n, 2);
  step('Kreuz wieder gesetzt: alles ist wieder da');

  // Anderes Lernfeld: Abgaben wandern mit, auch bei gleichem Ordnernamen
  await save(T, { [T39]: lf4 });
  assert.equal(one(T, S391).folder, 'LF4 Computersysteme/3.9 Strom');
  assert.deepEqual(copy(T, S391, mario), c391);
  assert.ok(jobs(T).includes('TAI11/LF4 Computersysteme/3.9 Strom/_Auftrag 3.9.1 Netz.txt'));
  assert.ok(!jobs(T).includes('TAI11/LF3 Netzwerktechnik/3.9 Strom/_Auftrag 3.9.1 Netz.txt'));
  await save(T, { [T39]: lf3 });
  assert.deepEqual(copy(T, S391, mario), c391);
  step('Lernfeld gewechselt: Abgaben und Punkte wandern mit');

  // Einzelnes Blatt weglassen: Karten, Auftrag und Präsentation gehen mit
  await save(T, { [`${T39}/3.9.2 AB Blatt.pdf`]: null });
  assert.equal(sheets(T).filter((s) => s.src?.startsWith(T39)).length, 6);
  assert.ok(!sheets(T).some((s) => s.src?.includes('3.9.2')) && !jobs(T).some((x) => x.includes('3.9.2')));
  write(`${T39}/3.9.4 AB Neu.pdf`, pdf);
  await ok();
  assert.ok(one(T, `${T39}/3.9.4 AB Neu.pdf`), 'neues Blatt im angekreuzten Thema kommt von selbst');
  step('Einzelnes Blatt weggelassen, neues Blatt kommt automatisch');

  // Neues Thema wartet
  write('TAI11/LF2 Betriebssysteme/2.13 Neu/2.13.1 AB Neu.pdf', pdf);
  await ok();
  assert.ok(!one(T, 'TAI11/LF2 Betriebssysteme/2.13 Neu/2.13.1 AB Neu.pdf'));
  assert.equal(themen.waiting(db.prepare('SELECT * FROM classes WHERE id = ?').get(T), teacher), 1);
  assert.equal((await topic(T, 'TAI11/LF2 Betriebssysteme/2.13 Neu')).neu, true);
  await save(T, { 'TAI11/LF2 Betriebssysteme/2.13 Neu': lf2 });
  assert.equal(themen.waiting(db.prepare('SELECT * FROM classes WHERE id = ?').get(T), teacher), 0);
  assert.equal(one(T, 'TAI11/LF2 Betriebssysteme/2.13 Neu/2.13.1 AB Neu.pdf').removed, 0);
  step('Neues Thema wartet auf ein Kreuz');

  // Ordner umbenannt (Thema, dann Lernfeld)
  mv(T39, `${NET}/3.9 Stromversorgung`);
  await ok();
  const S391b = `${NET}/3.9 Stromversorgung/3.9.1 AB Blatt.pdf`;
  assert.deepEqual(copy(T, S391b, mario), c391);
  mv(NET, 'IT10/LF3 Netze');
  await ok();
  const S391c = 'IT10/LF3 Netze/3.9 Stromversorgung/3.9.1 AB Blatt.pdf';
  assert.deepEqual(copy(T, S391c, mario), c391);
  assert.equal(one(I, S391c).folder, 'LF3 Netze/3.9 Stromversorgung');
  assert.equal(one(I, S391c).removed, 0);
  assert.ok(!sheets(T).some((s) => s.src?.includes('3.9.2')), 'weggelassenes Blatt bleibt weg');
  step('Ordner umbenannt: Kreuze und Abgaben ziehen mit');

  // Gleiches Ziel aus zwei Quellen
  write('TAI11/LF3 Netzwerktechnik/3.1 Einführung/3.1.1 AB Blatt.pdf', pdf);
  await save(T, {});
  const own = 'TAI11/LF3 Netzwerktechnik/3.1 Einführung';
  await ok();
  await save(T, { [own]: lf3 });
  const two = ['IT10/LF3 Netze/3.1 Einführung', own].map((x) => one(T, `${x}/3.1.1 AB Blatt.pdf`));
  assert.ok(two.every((s) => s && s.removed === 0) && two[0].id !== two[1].id);
  const paths = two.map((s) => s.path);
  await ok();
  assert.deepEqual(two.map((s) => one(T, s.src).path), paths, 'Pfade springen nicht hin und her');
  step('Gleicher Name aus zwei Ordnern: zwei Blätter');

  // Spalten
  let r = await call(`/classes/${T}/themen/spalten`, 'POST', { title: 'Sport' });
  assert.equal(r.code, 200);
  assert.equal((await call(`/classes/${T}/themen/spalten`, 'POST', { title: 'sport' })).code, 400);
  assert.equal((await call(`/classes/${T}/themen/spalten`, 'POST', { title: 'Prüfungen' })).code, 400);
  await save(T, { [`${TEC}/2.3 Auswahl`]: r.id });
  assert.equal((await call(`/classes/${T}/themen/spalten/${r.id}`, 'DELETE')).code, 409);
  assert.equal(one(T, `${TEC}/2.3 Auswahl/2.3.1 AB Blatt.pdf`).folder, 'Sport/2.3 Auswahl');
  await save(T, { [`${TEC}/2.3 Auswahl`]: null });
  assert.equal((await call(`/classes/${T}/themen/spalten/${r.id}`, 'DELETE')).code, 200);
  assert.equal((await call(`/classes/${T}/themen/spalten/${lf3}`, 'DELETE')).code, 409);
  assert.equal((await call(`/classes/${T}/themen`, 'PUT', { changes: { 'IT10/../../etc': lf3 } })).code, 409);
  assert.equal((await call(`/classes/${T}/themen`, 'PUT', { changes: { [own]: 999999 } })).code, 409);
  user = mario;
  assert.equal((await call(`/classes/${T}/themen`)).code, 403);
  user = mkUser('fremd', 'teacher');
  assert.equal((await call(`/classes/${T}/themen`, 'PUT', { changes: {} })).code, 404);
  user = teacher;
  step('Fächer anlegen und löschen, ungültige Eingaben, Rechte');

  // Lernstand zählt abgewählte Blätter nur bei denen, die daran gearbeitet haben
  await save(T, { 'IT10/LF3 Netze/3.9 Stromversorgung': null });
  const done = Object.fromEntries(progress.compute(T).students.map((s) => [s.name, s.lf['LF3 Netzwerke planen und realisieren']]));
  assert.equal(done.mario.total, done.luigi.total + 1);
  await save(T, { 'IT10/LF3 Netze/3.9 Stromversorgung': lf3 });

  // Nächstes Schuljahr
  const standard = (await view(T)).groups.flatMap((g) => g.topics).filter((t) => t.pick).map((t) => t.src);
  assert.equal((await call(`/classes/${T}/hochstufen`, 'POST', { name: 'TAI12', schoolYear: '2027/28' })).code, 200);
  await ok();
  assert.deepEqual(copy(T, S391c, mario), c391, 'Archiv unverändert');
  const T2 = mkClass('TAI11', [luigi]);
  await ok();
  v = await view(T2);
  assert.deepEqual(v.groups.flatMap((g) => g.topics).filter((t) => t.pick).map((t) => t.src), standard);
  assert.deepEqual(v.columns.map((c) => c.title), (await view(T)).columns.map((c) => c.title));
  assert.ok(!sheets(T2).some((s) => s.src?.includes('3.9.2')), 'auch weggelassene Blätter bleiben weg');
  assert.equal(copy(T2, S391c, luigi).status, 'offen');
  const B = mkClass('IT10B');
  await save(I, { [`${TEC}/2.3 Auswahl`]: null });
  const C = mkClass('IT10C');
  await ok();
  assert.ok(sheets(B).length && !sheets(C).some((s) => s.src?.includes('2.3 Auswahl')), 'Parallelklasse startet mit den Kreuzen der anderen');
  const X = mkClass('IT11');
  await ok();
  assert.equal(sheets(X).length, 0);
  r = await call(`/classes/${X}/themen/spalten`, 'POST', { title: 'LF9 Netze', fach: 'Netzwerktechnik' });
  await save(X, { [own]: r.id });
  assert.deepEqual(sheets(X).map((s) => s.path), ['IT11/LF9 Netze/3.1 Einführung/3.1.1 AB Blatt.pdf']);
  step('Nächstes Schuljahr, Parallelklassen und eine Klasse ohne eigenen Ordner');

  // Material kurz nicht da (leerer Ordner): Kreuze bleiben
  mv('', '../weg');
  fs.mkdirSync(M);
  await syncAll();
  fs.rmdirSync(M);
  fs.renameSync(path.join(tmp, 'weg'), M);
  await ok();
  assert.deepEqual((await view(T2)).groups.flatMap((g) => g.topics).filter((t) => t.pick).map((t) => t.src), standard);
  assert.equal(copy(T2, S391c, luigi).status, 'offen');
  step('Material fehlt vorübergehend: Kreuze und Blätter kommen zurück');

  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error('✗', e);
  process.exit(1);
});
