// Eigene Nummern je Klasse und Lernfelder aus dem Verteilungsplan: nur die Beschriftung ändert sich.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const express = require('express');
const { PDFDocument } = require('pdf-lib');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nummern-test-'));
const M = path.join(tmp, 'material');
Object.assign(process.env, { DATA_DIR: path.join(tmp, 'data'), MATERIAL_DIR: M, MATERIAL_REPO_URL: '' });
fs.mkdirSync(M, { recursive: true });
const write = (rel, data) => {
  const f = path.join(M, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};
const step = (t) => console.log('✓', t);
console.info = () => {};

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  const [BS, IT, NT] = ['Betriebssysteme', 'IT-Technik', 'Netzwerktechnik'].map((f) => `Informatik/${f}`);
  const fill = (dir, no, name) => {
    write(`${dir}/${no} AB ${name}.pdf`, pdf);
    write(`${dir}/_Zusatz/_Lernkarten ${no} ${name}.csv`, 'Vorderseite;Rückseite;Hinweis\nA;B;\n');
    write(`${dir}/_Zusatz/_${no} Wortspeicher ${name}.txt`, 'Kernel;der Kern;;;;\n');
    write(`${dir}/_Zusatz/_Auftrag ${no} ${name}.txt`, `titel: ${no} Hilfe bei ${name}\n[Ticket A]\nbetreff: Hilfe\n`);
    write(`${dir}/_Lehrer/${no} PR ${name}.pdf`, pdf);
  };
  const T21 = `${BS}/2.1 Aufbau`;
  const T210 = `${BS}/2.10 Shell`;
  const T24 = `${IT}/2.4 Computer`;
  const T38 = `${NT}/3.8 Sicherheit`;
  fill(T21, '2.1.1', 'Grundlagen');
  fill(T210, '2.10.1', 'Shell');
  fill(T210, '2.10.5', 'Automatik');
  fill(T24, '2.4.2', 'Mainboard');
  fill(T24, '2.4.6a', 'Netzteile');
  fill(T38, '3.8.1', 'RAID');
  write(`${T38}/TAI11_LF3_3.8.9_AB_Ports_LSG.pdf`, pdf);
  write(`${T38}/3.8 Übung.pka`, 'x');
  write(`${BS}/2.6 Linux/2.6.1 Terminal/2.6.1.1 AB Start.pdf`, pdf);

  const db = require('../src/db');
  require('../src/selfcheck');
  const { syncAll, displayTitle } = require('../src/sync');
  const themen = require('../src/themen');
  const rollen = require('../src/rollen');
  const vocab = require('../src/vocab');
  let user;
  const app = express().use(express.json()).use((req, _res, next) => ((req.user = user), next()));
  themen.register(app);
  vocab.register(app);
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const call = async (p, method = 'GET', body) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { code: r.status, ...(await r.json()) };
  };
  const mkUser = (name, role) => db.prepare('SELECT * FROM users WHERE id = ?').get(db.prepare("INSERT INTO users (username, display_name, role, pw_hash) VALUES (?, ?, ?, 'x')").run(name, name, role).lastInsertRowid);
  const chef = mkUser('leitung', 'teacher');
  const mario = mkUser('mario', 'student');
  user = chef;
  const mkClass = (name) => {
    const id = db.prepare("INSERT INTO classes (name, school_year) VALUES (?, '2026/27')").run(name).lastInsertRowid;
    rollen.setTeacher(id, chef.id, { leader: true, subjects: ['*'] });
    db.prepare("INSERT INTO memberships (class_id, user_id, role) VALUES (?, ?, 'student')").run(id, mario.id);
    return id;
  };
  const ok = async () => assert.equal((await syncAll()).fehler, 0);
  const save = async (c, changes, nummern) => {
    const r = await call(`/classes/${c}/themen`, 'PUT', { changes, nummern });
    assert.deepEqual([r.code, r.fehler], [200, 0], JSON.stringify(r));
  };
  const view = (c) => call(`/classes/${c}/themen`);
  const topic = async (c, src) => (await view(c)).groups.flatMap((g) => g.topics).find((t) => t.src === src);
  const shown = (c, src) => {
    const r = db.prepare('SELECT s.title, sec.title AS sec FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.class_id = ? AND s.src = ? AND s.removed = 0').get(c, src);
    return r && `${r.sec} › ${r.title}`;
  };
  const job = (c, re) => db.prepare('SELECT title FROM job_templates WHERE class_id = ? AND removed = 0').all(c).map((r) => r.title).find((t) => re.test(t));

  assert.equal(displayTitle('TAI11_LF3_3.3.4_AB_TCP_LSG'), '3.3.4 AB TCP');
  assert.equal(displayTitle('TAI11_LF3_01M_Einführung'), 'Einführung');
  assert.equal(displayTitle('3.7a AB Komponenten'), '3.7a AB Komponenten');
  assert.equal(displayTitle('2.4 AB PC'), '2.4 AB PC');

  // TAI11 mit dem Stand vor den Nummern: alles aus Betriebssysteme steht in LF2
  const T = mkClass('TAI11');
  const I = mkClass('IT10');
  const Z = mkClass('TAI12');
  await ok();
  const cols = async (c) => Object.fromEntries((await view(c)).columns.map((x) => [/^LF\d+/.exec(x.title)?.[0] || x.title, x.id]));
  const t = await cols(T);
  await save(T, { [T21]: t.LF2, [T210]: t.LF2, [T24]: t.LF4, [T38]: t.LF3, [`${BS}/2.6 Linux`]: t.LF2 });
  db.prepare("DELETE FROM topic_offered WHERE class_id = ? AND fach = 'plan-2026'").run(T);
  db.prepare('DELETE FROM topic_numbers WHERE class_id = ?').run(T);
  const LF2 = 'LF2 Lokale Administration von Betriebssystemen';
  db.prepare("INSERT INTO vocab (class_id, owner_id, term, folder) VALUES (?, ?, 'Kernel', ?)").run(T, mario.id, `${LF2}/2.1 Aufbau/#2.1.1`);
  const S211 = `${T21}/2.1.1 AB Grundlagen.pdf`;
  const copyOf = (c, src) => db.prepare('SELECT c.id, c.status, c.score, c.version_id FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ? AND s.src = ?').get(c, src);
  db.prepare("UPDATE copies SET status = 'abgegeben', score = 7, max_score = 10 WHERE id = ?").run(copyOf(T, S211).id);
  const before = copyOf(T, S211);
  await ok();
  assert.equal(shown(T, S211), 'LF1 Betriebssysteme und Hardware › 1.1 Aufbau › 1.1.1 AB Grundlagen');
  assert.equal(shown(T, `${T210}/2.10.1 AB Shell.pdf`), `${LF2} › 2.3 Shell › 2.3.1 AB Shell`);
  assert.equal(shown(T, `${T210}/_Lernkarten 2.10.1 Shell.csv`), `${LF2} › 2.3 Shell › Lernkarten 2.3.1 Shell`);
  assert.equal(shown(T, `${T210}/_Lehrer/2.10.1 PR Shell.pdf`), `Lehrerbereich › ${LF2} › 2.3 Shell › 2.3.1 PR Shell`);
  assert.equal(shown(T, `${T24}/2.4.6a AB Netzteile.pdf`), 'LF4 Computersysteme bereitstellen › 4.3 Computer › 4.3.6a AB Netzteile');
  assert.equal(shown(T, `${T38}/TAI11_LF3_3.8.9_AB_Ports_LSG.pdf`)?.split(' › ').pop(), '3.12.9 AB Ports');
  assert.equal(shown(T, `${T38}/3.8 Übung.pka`)?.split(' › ').pop(), '3.12 Übung');
  assert.equal(shown(T, `${BS}/2.6 Linux/2.6.1 Terminal/2.6.1.1 AB Start.pdf`), `${LF2} › 2.14 Linux › 2.14.1 Terminal › 2.14.1.1 AB Start`);
  assert.equal(job(T, /Shell/), '2.3.1 Hilfe bei Shell');
  assert.deepEqual(copyOf(T, S211), before);
  assert.equal(db.prepare('SELECT folder FROM vocab').get().folder, 'LF1 Betriebssysteme und Hardware/2.1 Aufbau/#2.1.1');
  step('TAI11: Lernfelder und Nummern aus dem Plan, Abgaben, Punkte und Vokabeln bleiben');

  const v = await call(`/vokabeln?classId=${T}&scope=lehrkraft`);
  if (v.folders) {
    assert.ok(v.folders.some((f) => f.folder.endsWith('/2.10 Shell/#2.10.1') && f.title === '2.3.1 Shell'), JSON.stringify(v.folders));
    assert.ok(v.folders.findIndex((f) => /^1\.1 /.test(f.title)) < v.folders.findIndex((f) => /^2\.3 /.test(f.title)));
  } else assert.fail(JSON.stringify(v));
  step('Vokabelbuch zeigt die Nummern der Klasse');

  // IT10 behält die heutigen Nummern, bekommt aber alle Lernfelder
  assert.deepEqual((await view(I)).columns.map((c) => c.title.slice(0, 3)), ['LF1', 'LF2', 'LF4', 'LF3', 'LF5']);
  const i = await cols(I);
  await save(I, { [T24]: i.LF2, [T38]: i.LF3 });
  assert.equal(shown(I, `${T24}/2.4.2 AB Mainboard.pdf`), 'LF2 Arbeitsplätze nach Kundenwunsch ausstatten › 2.4 Computer › 2.4.2 AB Mainboard');
  // TAI12: nur ein Blatt aus dem Thema, mit eigener Nummer; Zusatzdateien gehen mit
  const z = await cols(Z);
  const S381 = `${T38}/3.8.1 AB RAID.pdf`;
  await save(Z, { [S381]: z.LF6, [T210]: z.LF3 });
  assert.equal(shown(Z, S381), 'LF6 IT-Sicherheit › 3.8 Sicherheit › 6.8.1 AB RAID');
  assert.equal(job(Z, /RAID/), '6.8.1 Hilfe bei RAID');
  assert.equal(shown(Z, `${T210}/2.10.5 AB Automatik.pdf`)?.split(' › ').pop(), '3.8.1 AB Automatik');
  assert.equal(shown(Z, `${T210}/2.10.1 AB Shell.pdf`)?.split(' › ').pop(), '3.1.1 AB Shell');
  assert.equal(shown(I, S381)?.split(' › ').pop(), '3.8.1 AB RAID');
  step('Dasselbe Blatt: IT10 3.8.1, TAI12 6.8.1');

  // Fach als Überschrift über den Lernfeldern, allgemeinbildende Fächer ohne
  const faecher = (c) => Object.fromEntries(themen.subjectsOf(c).map((l) => [/^LF\d+/.exec(l.title)?.[0] || l.title, l.fach]));
  assert.equal(faecher(I).LF2, 'IT-Technik');
  assert.equal(faecher(I).LF3, 'IT-Systeme');
  assert.deepEqual(faecher(T), { LF1: 'Betriebssysteme', LF2: 'Betriebssysteme', LF3: 'Netzwerktechnik', LF4: 'Computersysteme', LF5: 'Anwendungsentwicklung', LF6: 'Anwendungsentwicklung' });
  const { subjectGroups } = await import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(path.join(__dirname, '../public/folds.js'), 'utf8'))}`);
  const groups = subjectGroups({ lernfelder: [{ title: 'LF2 A', folder: 'LF2', fach: 'X' }, { title: 'LF3 B', folder: 'LF3', fach: 'Y' }, { title: 'LF4 C', folder: 'LF4', fach: 'X' }] }, ['Deutsch', 'LF2 A', 'LF3', 'LF4 C'], (n) => [n]);
  assert.deepEqual(groups, [{ fach: 'X', items: ['LF2 A', 'LF4 C'] }, { fach: 'Y', items: ['LF3'] }, { fach: '', items: ['Deutsch'] }]);
  step('Fach steht als Überschrift über den Lernfeldern');

  // Von Hand ändern und zurücknehmen; keine neue Version
  const S242 = `${T24}/2.4.2 AB Mainboard.pdf`;
  const ver = copyOf(T, S242).version_id;
  let p = await call(`/classes/${T}/themen/vorschau`, 'POST', { changes: {}, nummern: { [T24]: '4.1', [S242]: '4.9' } });
  assert.deepEqual(p.aenderungen, [{ art: 'nummer', thema: 'Computer', von: '4.3', nach: '4.1' }, { art: 'nummer', thema: 'AB Mainboard', von: '4.3.2', nach: '4.9' }]);
  p = await call(`/classes/${T}/themen/vorschau`, 'POST', { changes: {}, nummern: { [`${BS}/2.6 Linux`]: '2.3' } });
  assert.deepEqual(p.doppelt, [{ nummer: '2.3', themen: ['Linux', 'Shell'] }]);
  await save(T, {}, { [T24]: '4.1', [S242]: '4.9' });
  assert.equal(shown(T, S242), 'LF4 Computersysteme bereitstellen › 4.1 Computer › 4.9 AB Mainboard');
  assert.equal(shown(T, `${T24}/_2.4.2 Wortspeicher Mainboard.txt`)?.split(' › ').pop(), '4.9 Wortspeicher Mainboard');
  await save(T, {}, { [T24]: '', [S242]: null });
  assert.equal(shown(T, S242)?.split(' › ').slice(1).join(' › '), '2.4 Computer › 2.4.2 AB Mainboard');
  await ok();
  assert.equal((await topic(T, T24)).nummer, null, 'der Plan kommt nicht zurück');
  assert.equal(copyOf(T, S242).version_id, ver);
  for (const bad of ['abc', '4', '4..3', '<b>']) assert.equal((await call(`/classes/${T}/themen`, 'PUT', { changes: {}, nummern: { [T24]: bad } })).code, 409);
  step('Nummer von Hand ändern und zurücknehmen, ohne neue Version');

  // Lernfeld anders nennen: im Lernportfolio sofort sichtbar
  await call(`/classes/${T}/themen/spalten/${t.LF3}`, 'PUT', { title: 'LF3 Netze', fach: 'Netzwerktechnik' });
  await ok();
  assert.ok(shown(T, S381).startsWith('LF3 Netze › 3.12 Sicherheit'));
  // Lehrkraft nur für Netzwerktechnik
  const luigi = mkUser('luigi', 'teacher');
  rollen.setTeacher(T, luigi.id, { leader: false, subjects: ['Netzwerktechnik'] });
  user = luigi;
  assert.equal((await call(`/classes/${T}/themen`, 'PUT', { changes: {}, nummern: { [T24]: '4.8' } })).code, 403);
  await save(T, {}, { [T38]: '3.5' });
  user = chef;
  step('Lernfeld umbenennen, Lehrkräfte ändern nur Nummern im eigenen Fach');

  // Lernfeld-Ordner im Fach: Themen sind die Ordner darin. Vorher war der Lernfeld-Ordner selbst das Thema.
  const LF4 = 'Informatik/Computersysteme/LF4 Bereitstellen';
  const DT = `${LF4}/2000 Digitaltechnik`;
  const ET = `${LF4}/3000 Elektrotechnik`;
  fill(DT, '4.2.1', 'Bits');
  fill(DT, '4.2.2', 'Raten');
  write(`${ET}/3000 AB Grundlagen.pdf`, pdf);
  write(`${ET}/3100 AB Messen.pdf`, pdf);
  write(`${ET}/Testboy-2200.pdf`, pdf);
  await ok();
  assert.ok(await topic(T, DT));
  assert.equal(await topic(T, LF4), undefined);
  await save(T, { [DT]: t.LF4, [ET]: t.LF4 });
  const BITS = `${DT}/4.2.1 AB Bits.pdf`;
  const old = copyOf(T, BITS);
  const field = db.prepare("SELECT s.id, s.path, sec.id sec, sec.folder FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.class_id = ? AND s.src = ?").get(T, BITS);
  assert.ok(field.folder.endsWith('/2000 Digitaltechnik'));
  // Stand vor der Änderung nachstellen
  const up = field.folder.replace('/2000 Digitaltechnik', '/LF4 Bereitstellen/2000 Digitaltechnik');
  db.prepare('UPDATE sections SET folder = ?, sort = ? WHERE id = ?').run(up, up, field.sec);
  db.prepare("UPDATE sheets SET path = replace(path, '/2000 Digitaltechnik', '/LF4 Bereitstellen/2000 Digitaltechnik') WHERE class_id = ? AND src LIKE ?").run(T, `${DT}/%`);
  db.prepare("INSERT INTO vocab (class_id, term, meaning, folder) VALUES (?, 'Bit', 'kleinste Einheit', ?)").run(T, `${up}/#4.2.1`);
  for (const table of ['topic_picks', 'topic_known']) db.prepare(`DELETE FROM ${table} WHERE class_id = ? AND src LIKE ?`).run(T, `${LF4}/%`);
  db.prepare('INSERT INTO topic_picks (class_id, src, column_id) VALUES (?, ?, ?)').run(T, LF4, t.LF4);
  db.prepare('INSERT INTO topic_known (class_id, src) VALUES (?, ?)').run(T, LF4);
  await ok();
  assert.equal((await topic(T, DT)).pick, t.LF4);
  assert.equal((await topic(T, ET)).neu, false);
  assert.deepEqual(copyOf(T, BITS), old, 'gleiche Kopie, gleiche Version');
  assert.equal(db.prepare('SELECT path FROM sheets WHERE id = ?').get(field.id).path, field.path);
  assert.equal(db.prepare("SELECT folder FROM vocab WHERE term = 'Bit'").get().folder, `${field.folder}/#4.2.1`);
  assert.equal(shown(T, BITS), 'LF4 Computersysteme bereitstellen › Digitaltechnik › 4.2.1 AB Bits');
  step('Lernfeld-Ordner im Fach: Themen darunter einzeln, Kreuz und Abgaben bleiben');

  await save(T, {}, { [DT]: '4.5', [ET]: '4.6', [`${ET}/3000 AB Grundlagen.pdf`]: '4.6.2', [`${ET}/3100 AB Messen.pdf`]: '4.6.1', [`${ET}/Testboy-2200.pdf`]: '4.6.3' });
  assert.equal(shown(T, BITS), 'LF4 Computersysteme bereitstellen › 4.5 Digitaltechnik › 4.5.1 AB Bits');
  assert.equal(shown(T, `${DT}/_Lehrer/4.2.2 PR Raten.pdf`)?.split(' › ').pop(), '4.5.2 PR Raten');
  assert.equal(job(T, /Bits/), '4.5.1 Hilfe bei Bits');
  assert.equal(shown(T, `${ET}/3100 AB Messen.pdf`), 'LF4 Computersysteme bereitstellen › 4.6 Elektrotechnik › 4.6.1 AB Messen');
  assert.equal(shown(T, `${ET}/Testboy-2200.pdf`)?.split(' › ').pop(), '4.6.3 Testboy-2200');
  const order = db.prepare('SELECT s.title, s.sort FROM sheets s WHERE s.class_id = ? AND s.src LIKE ?').all(T, `${ET}/%`).sort((x, y) => x.sort.localeCompare(y.sort, 'de', { numeric: true })).map((x) => x.title);
  assert.deepEqual(order, ['4.6.1 AB Messen', '4.6.2 AB Grundlagen', '4.6.3 Testboy-2200']);
  step('Nummern auch für 2000 Digitaltechnik und 3000 Elektrotechnik, Reihenfolge folgt der Nummer');

  // Ordner im Thema
  const LX = `${BS}/2.6 Linux`;
  const START = `${LX}/2.6.1 Terminal/2.6.1.1 AB Start.pdf`;
  await save(T, { [LX]: t.LF2 }, { [LX]: '2.14', [`${LX}/2.6.1 Terminal`]: '' });
  assert.equal(shown(T, START)?.split(' › ').slice(1).join(' › '), '2.14 Linux › 2.14.1 Terminal › 2.14.1.1 AB Start');
  await save(T, {}, { [`${LX}/2.6.1 Terminal`]: '2.14.3' });
  assert.equal(shown(T, START)?.split(' › ').slice(1).join(' › '), '2.14 Linux › 2.14.3 Terminal › 2.14.3.1 AB Start');
  p = await call(`/classes/${T}/themen/vorschau`, 'POST', { changes: {}, nummern: { [`${LX}/2.6.1 Terminal`]: '2.14.4' } });
  assert.deepEqual(p.aenderungen, [{ art: 'nummer', thema: 'Terminal', von: '2.14.3', nach: '2.14.4' }]);
  user = luigi;
  assert.equal((await call(`/classes/${T}/themen`, 'PUT', { changes: {}, nummern: { [`${LX}/2.6.1 Terminal`]: '2.14.5' } })).code, 403);
  user = chef;
  step('Eigene Nummer auch für Ordner in einem Thema');

  // Umzug im Material und nächstes Schuljahr
  fs.renameSync(path.join(M, T38), path.join(M, NT, '3.8 Schutz'));
  write('_Umzug.txt', `${T38} -> ${NT}/3.8 Schutz\n`);
  await ok();
  assert.equal(shown(T, `${NT}/3.8 Schutz/3.8.1 AB RAID.pdf`)?.split(' › ').slice(1).join(' › '), '3.5 Schutz › 3.5.1 AB RAID');
  assert.equal(shown(Z, `${NT}/3.8 Schutz/3.8.1 AB RAID.pdf`)?.split(' › ').pop(), '6.8.1 AB RAID');
  const B = mkClass('TAI11B');
  await ok();
  assert.equal(shown(B, `${NT}/3.8 Schutz/3.8.1 AB RAID.pdf`)?.split(' › ').pop(), '3.5.1 AB RAID');
  assert.equal(shown(B, S242)?.split(' › ').pop(), '2.4.2 AB Mainboard');
  step('Nummern ziehen beim Umzug und in die nächste Klasse mit');

  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error('✗', e);
  process.exit(1);
});
