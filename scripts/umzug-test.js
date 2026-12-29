// Material umziehen: _Umzug.txt (alter Pfad -> neuer Pfad) und Ordner „_Zusatz“.
// Kreuze, Abgaben, Punkte, Aufträge und eigene Vokabeln müssen mitkommen, auch im Archiv und im nächsten Schuljahr.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'umzug-test-'));
const M = path.join(tmp, 'material');
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.MATERIAL_DIR = M;
process.env.MATERIAL_REPO_URL = '';
const write = (rel, data) => {
  fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true });
  fs.writeFileSync(path.join(M, rel), data);
};
const mv = (a, b) => {
  fs.mkdirSync(path.dirname(path.join(M, b)), { recursive: true });
  fs.renameSync(path.join(M, a), path.join(M, b));
};
const step = (t) => console.log('✓', t);

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  const fill = (dir, no) => {
    for (const i of [1, 2]) {
      write(`${dir}/${no}.${i} AB Blatt.pdf`, pdf);
      write(`${dir}/_Lernkarten ${no}.${i}.csv`, 'Vorderseite;Rückseite;Hinweis\nLAN;Netz;\n');
      write(`${dir}/_${no}.${i} Wortspeicher.txt`, 'LAN;Netz;LAN;;;\n');
      write(`${dir}/_Auftrag ${no}.${i} Netz.txt`, 'titel: Netz\n[Ticket A]\nbetreff: Hilfe\n');
      write(`${dir}/_Lehrer/${no}.${i} PR Blatt.pdf`, pdf);
    }
  };
  // Dieselbe Nummer 2.4 in zwei Fächern, wie im echten Material
  const [NET, TEC, BS] = ['IT10/LF3 IT-Systeme/3.1 Einführung in das Netzwerk', 'IT10/LF2 IT-Technik/2.4 Komponenten', 'TAI11/LF2 Betriebssysteme/2.4 Bootprozess anpassen'];
  fill(NET, '3.1');
  fill(TEC, '2.4');
  fill(BS, '2.4');
  write('TAI11/LF3 Netzwerktechnik/_Verweis.txt', 'quelle: IT10/LF3 IT-Systeme\n');
  write('TAI11/Prüfungen/Kurzarbeit.pdf', pdf);

  const db = require('../src/db');
  require('../src/selfcheck');
  const { syncAll } = require('../src/sync');
  const themen = require('../src/themen');
  const jobsMod = require('../src/auftrag');
  require('../src/vocab');
  assert.ok(jobsMod);
  const mkUser = (n) => db.prepare("INSERT INTO users (username, display_name, role, pw_hash) VALUES (?, ?, 'student', 'x')").run(n, n).lastInsertRowid;
  const mario = mkUser('mario');
  const mkClass = (name) => {
    const id = db.prepare("INSERT INTO classes (name, school_year) VALUES (?, '2026/27')").run(name).lastInsertRowid;
    db.prepare("INSERT INTO memberships (class_id, user_id, role) VALUES (?, ?, 'student')").run(id, mario);
    return id;
  };
  const row = (id) => db.prepare('SELECT * FROM classes WHERE id = ?').get(id);
  const ok = async () => assert.equal((await syncAll()).fehler, 0);
  const state = (c) => ({
    blaetter: db.prepare('SELECT s.id, s.title, k.status, k.score FROM sheets s LEFT JOIN copies k ON k.sheet_id = s.id WHERE s.class_id = ? AND s.removed = 0 ORDER BY s.id').all(c),
    auftraege: db.prepare('SELECT COUNT(*) n FROM job_templates WHERE class_id = ? AND removed = 0').get(c).n,
    kreuze: db.prepare('SELECT COUNT(*) n FROM topic_picks WHERE class_id = ? AND column_id IS NOT NULL').get(c).n,
    abschnitte: db.prepare('SELECT COUNT(*) n FROM sections WHERE class_id = ?').get(c).n,
  });
  const T = mkClass('TAI11');
  const I = mkClass('IT10A');
  // Plan der Schule (nummern-test.js) hier ohne Wirkung
  for (const c of [T, I]) db.prepare("INSERT INTO topic_offered (class_id, fach) VALUES (?, 'plan-2026')").run(c);
  const OLD = mkClass('IT10');
  await ok();
  db.prepare("UPDATE copies SET status = 'abgegeben', score = 7, max_score = 10").run();
  const old = db.prepare('SELECT s.id, s.src FROM sheets s WHERE s.class_id = ? AND s.src = ?').get(OLD, `${NET}/3.1.1 AB Blatt.pdf`);
  db.prepare("UPDATE classes SET archived = 1, archived_name = 'IT10', name = 'IT10 (2025/26)' WHERE id = ?").run(OLD);
  db.prepare("UPDATE sheets SET path = path || ' [Archiv]' WHERE class_id = ?").run(OLD);
  // Ein Blatt weggelassen, eine eigene Vokabel und ein alter Auftrag im Kapitel
  db.prepare('INSERT INTO topic_picks (class_id, src, column_id) VALUES (?, ?, NULL)').run(I, `${TEC}/2.4.2 AB Blatt.pdf`);
  db.prepare('INSERT INTO vocab (class_id, owner_id, term, folder) VALUES (?, ?, ?, ?)').run(T, mario, 'Kernel', 'LF2 Betriebssysteme/2.4 Bootprozess anpassen/#2.4.1');
  db.prepare("INSERT INTO jobs (class_id, title, def, folder, day) VALUES (?, 'Alt', '{}', 'LF2 Betriebssysteme/2.4 Bootprozess anpassen', '2026-12-01')").run(T);
  await ok();
  const before = [T, I].map(state);
  assert.ok(before[0].blaetter.length === 17 && before[0].auftraege === 4, JSON.stringify(before[0]));

  // Umzug: neue Ordner, kürzere Namen, Zusatzdateien in „_Zusatz“, ein Blatt umbenannt
  const [NET2, TEC2, BS2] = ['Unterricht/Netzwerktechnik/3.1 Einführung', 'Unterricht/IT-Technik/2.4 Computer', 'Unterricht/Betriebssysteme/2.4 Bootprozess'];
  mv(NET, NET2);
  mv(TEC, TEC2);
  mv(BS, BS2);
  for (const dir of [NET2, TEC2, BS2]) for (const f of fs.readdirSync(path.join(M, dir))) if (f.startsWith('_') && f !== '_Lehrer') mv(`${dir}/${f}`, `${dir}/_Zusatz/${f}`);
  mv(`${NET2}/3.1.2 AB Blatt.pdf`, `${NET2}/3.1.2 AB Neuer Name.pdf`);
  for (const x of ['IT10', 'TAI11/LF2 Betriebssysteme', 'TAI11/LF3 Netzwerktechnik']) fs.rmSync(path.join(M, x), { recursive: true });

  // Ohne Umzugsliste (oder Material zu früh zusammengeführt): fast alles fehlt, der Schutz lässt es sichtbar
  await ok();
  assert.deepEqual([state(T).blaetter.length, state(I).blaetter.length], [before[0].blaetter.length, before[1].blaetter.length]);
  // Vom Admin bestätigt fehlen die Blätter …
  await syncAll({ ausblenden: true });
  assert.equal(state(T).blaetter.length, 1);
  assert.equal(state(I).blaetter.length, 0);
  // … mit der Liste ist alles wieder da
  write('_Umzug.txt', `# alt -> neu\r\n${NET} -> ${NET2}\r\n${TEC}/ -> ${TEC2}\r\n${BS} -> Unterricht/Betriebssysteme/2.4 Zwischenstand\r\nUnterricht/Betriebssysteme/2.4 Zwischenstand -> ${BS2}\r\n${NET2}/3.1.2 AB Blatt.pdf -> ${NET2}/3.1.2 AB Neuer Name.pdf\r\n`);
  await ok();
  await ok();
  const after = [T, I].map(state);
  for (const s of [before, after].flat()) s.blaetter.forEach((b) => delete b.title);
  assert.deepEqual(after, before);
  const folders = db.prepare('SELECT DISTINCT sec.folder FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.class_id = ? AND s.removed = 0 ORDER BY 1').all(T).map((r) => r.folder);
  assert.deepEqual(folders, ['LF2 Betriebssysteme/2.4 Bootprozess', 'LF2 Betriebssysteme/2.4 Bootprozess/_Lehrer', 'LF3 Netzwerktechnik/3.1 Einführung', 'LF3 Netzwerktechnik/3.1 Einführung/_Lehrer', 'Prüfungen']);
  assert.ok(!db.prepare("SELECT 1 FROM sheets WHERE class_id = ? AND removed = 0 AND src LIKE '%2.4.2 AB%'").get(I), 'weggelassenes Blatt bleibt weg');
  step('Umzug: dieselben Blätter, Abgaben, Punkte, Aufträge und Kreuze, „_Zusatz“ zählt zum Kapitel');

  assert.equal(db.prepare('SELECT folder FROM vocab').get().folder, 'LF2 Betriebssysteme/2.4 Bootprozess/#2.4.1');
  assert.equal(db.prepare('SELECT folder FROM jobs').get().folder, 'LF2 Betriebssysteme/2.4 Bootprozess');
  step('Eigene Vokabeln und alte Aufträge behalten ihr Kapitel');

  assert.equal(db.prepare('SELECT src FROM sheets WHERE id = ?').get(old.id).src, `${NET2}/3.1.1 AB Blatt.pdf`);
  const N = mkClass('IT10');
  await ok();
  assert.equal(state(N).kreuze, 2);
  assert.equal(state(N).blaetter.length, 16);
  step('Archiv und neue Klasse mit den Kreuzen vom Vorjahr');

  // Neues Thema in einem Fach, aus dem die Klasse schon etwas hat
  assert.equal(themen.waiting(row(T), { id: 0, role: 'admin' }), 0);
  fill('Unterricht/Betriebssysteme/2.5 Neu', '2.5');
  await ok();
  assert.deepEqual([themen.waiting(row(T), { id: 0, role: 'admin' }), themen.waiting(row(I), { id: 0, role: 'admin' })], [1, 0]);
  step('Hinweis auf neue Themen nur in den Fächern der Klasse');

  // Am alten Ort liegt später wieder etwas: Die Liste greift dort nicht ein
  fill(TEC, '2.4');
  const n = state(I).blaetter.length;
  await ok();
  assert.equal(state(I).blaetter.length, n);
  assert.ok(themen.catalog().topics.has(TEC) && themen.catalog().topics.has(TEC2));
  step('Alter Ordner neu belegt: nichts springt zurück');

  // Bereiche mit „00_Lehrer“ und „00_Prüfungen“ je Fach: Schüler bekommen davon nichts
  const L = mkClass('Lehrer');
  write('Lehrer/Fortbildung/Blatt.pdf', pdf);
  await ok();
  db.prepare("UPDATE copies SET status = 'abgegeben' WHERE sheet_id IN (SELECT id FROM sheets WHERE class_id = ?)").run(L);
  const lehrer = state(L).blaetter;
  const [EX, EX2] = ['Informatik/Betriebssysteme/00_Prüfungen/Kurzarbeit.pdf', 'Informatik/IT-Technik/00_Prüfungen/Test.pdf'];
  const exam = db.prepare("SELECT id FROM sheets WHERE class_id = ? AND src = 'TAI11/Prüfungen/Kurzarbeit.pdf'").get(T).id;
  mv('Unterricht', 'Informatik');
  mv('TAI11/Prüfungen/Kurzarbeit.pdf', EX);
  write(EX2, pdf);
  mv('Lehrer', '00_Lehrer');
  write('Informatik/00_Lehrer/Plan/Verteilung.pdf', pdf);
  write('Informatik/00_Lehrer/Lose.pdf', pdf);
  // Andere Schreibweise der Umlaute (Mac) wird auch erkannt
  write('Informatik/Betriebssysteme/00_Prüfungen/Mac.pdf'.normalize('NFD'), pdf);
  fs.appendFileSync(path.join(M, '_Umzug.txt'), 'Unterricht -> Informatik\nTAI11/Prüfungen -> Informatik/Betriebssysteme/00_Prüfungen\nLehrer -> 00_Lehrer\n');
  const kopien = state(T).blaetter;
  await ok();
  const hat = (c) => db.prepare('SELECT s.id, s.src, sec.folder, sec.area FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.class_id = ? AND s.removed = 0').all(c);
  const pr = (c) => hat(c).filter((s) => s.area === 'pruefung').map((s) => `${s.folder}|${s.src.split('/').pop()}`).sort();
  assert.deepEqual(state(T).blaetter.filter((b) => kopien.some((k) => k.id === b.id)), kopien, 'Umzug des obersten Ordners');
  assert.equal(hat(T).find((s) => s.src === EX).id, exam, 'Prüfung bleibt dieselbe');
  assert.deepEqual(pr(T), ['LF2 Betriebssysteme/00_Prüfungen|Kurzarbeit.pdf', 'LF2 Betriebssysteme/00_Prüfungen|Mac.pdf']);
  assert.deepEqual(pr(I), ['LF2 IT-Technik/00_Prüfungen|Test.pdf']);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id WHERE sec.area != 'bibliothek' AND s.class_id != ?").get(L).n, 0, 'keine Kopie für Schüler');
  for (const c of [T, I, N]) assert.ok(!hat(c).some((s) => /00_Lehrer/.test(s.src)));
  assert.ok(![...themen.catalog().topics.keys()].some((t) => /00_/.test(t)), 'weder Lehrerordner noch Prüfungen in der Tabelle');
  assert.deepEqual(state(L).blaetter.filter((b) => b.id === lehrer[0].id), lehrer, 'Arbeit in der Lehrerklasse zieht mit');
  assert.deepEqual(hat(L).map((s) => [s.folder, s.area]).sort(), [['Fortbildung', 'bibliothek'], ['Informatik', 'bibliothek'], ['Informatik/Plan', 'bibliothek']]);
  assert.equal(themen.waiting(row(T), { id: 0, role: 'admin' }), 1, 'Prüfungen zählen nicht als neues Thema');
  step('00_Lehrer nur für die Lehrerklasse, 00_Prüfungen je Fach und für Schüler verborgen');

  // Themen-Tabelle nach Fachbereich, allgemeinbildende Fächer für alle
  const admin = { id: 0, role: 'admin' };
  const AF = 'Allgemeinbildende Fächer';
  const MT = 'Metalltechnik/Instandhaltung/6.1 Druck';
  const dep = (n) => db.prepare('SELECT id FROM departments WHERE name = ?').get(n).id;
  const setDep = (c, n) => db.prepare('UPDATE classes SET department_id = ? WHERE id = ?').run(n && dep(n), c);
  const M1 = mkClass('IM11');
  setDep(T, 'Informatik');
  setDep(I, 'Informatik');
  setDep(M1, 'Metalltechnik');
  setDep(N, null);
  fill(MT, '6.1');
  for (const f of ['Deutsch', 'Religion und Ethik', 'Sport']) for (const o of ['00_Lehrer', '00_Prüfungen']) write(`${AF}/${f}/${o}/.gitkeep`, '');
  await ok();
  const spalten = (c) => themen.view(row(c), admin).columns.map((x) => x.title);
  const dirs = (c) => [...new Set(themen.view(row(c), admin).groups.map((g) => g.dir))];
  const gruppe = (c, k) => themen.view(row(c), admin).groups.find((g) => g.key === k);
  assert.deepEqual(dirs(T), ['Informatik', AF]);
  assert.deepEqual(dirs(M1), ['Metalltechnik', AF]);
  assert.ok(dirs(N).includes('Metalltechnik') && dirs(N).includes('Informatik'), 'ohne Fachbereich: alles');
  const PF = mkClass('PF10');
  setDep(PF, 'Pflege');
  write('Pflege/00_Lehrer/.gitkeep', '');
  await ok();
  assert.deepEqual(dirs(PF), [AF], 'vorgegebener Fachbereich ohne Fächer: nur Allgemeinbildendes');
  assert.deepEqual(gruppe(I, `${AF}/Sport`).topics, []);
  assert.deepEqual(spalten(I).slice(-3), ['Deutsch', 'Religion und Ethik', 'Sport']);
  assert.deepEqual(spalten(T).filter((x) => /Religion|Deutsch|Sport/.test(x)), ['Deutsch', 'Religion/Ethik', 'Sport'], 'keine doppelte Spalte');
  step('Tabelle zeigt Fachbereich und allgemeinbildende Fächer, jede Klasse hat die Spalten');

  // Kreuz aus einem anderen Fachbereich: bleibt samt Arbeit, bis es abgewählt wird
  const col = (c, t) => db.prepare('SELECT id FROM topic_columns WHERE class_id = ? AND title = ?').get(c, t).id;
  db.prepare('INSERT INTO topic_picks (class_id, src, column_id) VALUES (?, ?, ?)').run(I, MT, col(I, 'Sport'));
  await ok();
  assert.ok(hat(I).some((s) => s.src.startsWith(MT)));
  assert.equal(gruppe(I, 'Metalltechnik/Instandhaltung').topics.length, 1);
  db.prepare('DELETE FROM topic_picks WHERE class_id = ? AND src = ?').run(I, MT);
  await ok();
  assert.ok(!gruppe(I, 'Metalltechnik/Instandhaltung'));
  // Gelöschte Spalte kommt nicht wieder
  db.prepare('DELETE FROM topic_columns WHERE id = ?').run(col(I, 'Sport'));
  await ok();
  assert.ok(!spalten(I).includes('Sport') && spalten(T).includes('Sport'));
  step('Kreuz aus anderem Fachbereich bleibt sichtbar, gelöschte Spalte bleibt weg');

  // Inhalte im Fach: Prüfung für Klassen mit der Spalte, 00_Lehrer nur für die Lehrerklasse
  write(`${AF}/Sport/00_Prüfungen/Regeln.pdf`, pdf);
  write(`${AF}/Sport/00_Lehrer/Hallenplan.pdf`, pdf);
  await ok();
  assert.ok(pr(T).includes('Sport/00_Prüfungen|Regeln.pdf') && !pr(I).some((x) => x.includes('Regeln')));
  assert.deepEqual([T, I, N, M1].map((c) => hat(c).filter((s) => s.src.includes('Hallenplan')).length), [0, 0, 0, 0]);
  assert.equal(hat(L).find((s) => s.src.includes('Hallenplan')).folder, `${AF}/Sport`);
  assert.deepEqual(gruppe(T, `${AF}/Sport`).topics, []);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id WHERE sec.area != 'bibliothek' AND s.class_id != ?").get(L).n, 0, 'keine Kopie für Schüler');
  step('Fach mit 00_Prüfungen und 00_Lehrer: Schüler bekommen nichts');

  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error('✗', e);
  process.exit(1);
});
