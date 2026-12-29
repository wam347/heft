// Verweise im Material (_Verweis.txt): Inhalte liegen einmal, Blätter und Abgaben sind je Klasse getrennt.
// Sie bestimmen den ersten Stand der Themen-Tabelle; danach gelten die Kreuze (siehe themen-test.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verweis-test-'));
const M = path.join(tmp, 'material');
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.MATERIAL_DIR = M;
process.env.MATERIAL_REPO_URL = '';
fs.mkdirSync(M, { recursive: true });
const { matches, parseVerweis } = require('../src/verweis');

for (const [p, rel, want] of [
  ['2.4', '2.4 Komponenten/2.4.3_AB_Prozessor.pptx', true],
  ['2.4', '2.40 Anderes/2.40.1 AB.pptx', false],
  ['2.1', '2.10 Lieferung/2.10 AB.pptx', false],
  ['2.4.1', '2.4 K/2.4.10 AB Drucker.pptx', false],
  ['2.4.6', '2.4 K/2.4.6a AB Netzteile.pptx', true],
  ['2.4.6a', '2.4 K/2.4.6b AB Kühlung.pptx', false],
  ['2.4.3', '2.4 K/_2.4.3 Wortspeicher Prozessor.txt', true],
  ['2.4.3', '2.4 K/_Auftrag 2.4.3 Der PC.txt', true],
  ['2.4.3', '2.4 K/_Lernkarten 2.4.3 Prozessor.csv', true],
  ['2.4.3', '2.4 K/_Lehrer/2.4.3 PR Prozessor.pptx', true],
  ['2.4 K/2.4.3 x.pdf', '2.4 K/2.4.3 x.pdf', true],
  ['2.4.3 X.pdf', '2.4 K/2.4.3 x.pdf', true],
]) assert.equal(matches(p, rel), want, `${p} ~ ${rel}`);
assert.equal(parseVerweis('ohne: 2.1\nquatsch').warnings.length, 3);
console.log('✓ Kapitelnummern und Namen in ohne:/nur:');

const write = (rel, data) => {
  const f = path.join(M, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};
const rm = (rel) => fs.rmSync(path.join(M, rel), { recursive: true });

(async () => {
  const pdf = async (n) => {
    const d = await PDFDocument.create();
    for (let i = 0; i < n; i++) d.addPage([595, 842]);
    return Buffer.from(await d.save());
  };
  const one = await pdf(1);
  const cards = 'Vorderseite;Rückseite;Hinweis\nLAN;lokales Netz;\n';
  for (const c of ['IT10/LF3 IT-Systeme', 'TAI11/LF3 Netzwerktechnik']) {
    write(`${c}/3.1 Einführung/3.1.1 AB LAN.pdf`, one);
    write(`${c}/3.1 Einführung/3.1.2 AB WAN.pdf`, one);
    write(`${c}/3.1 Einführung/_Lernkarten 3.1.1 LAN.csv`, cards);
    write(`${c}/3.1 Einführung/_Auftrag 3.1.1 Netz.txt`, 'titel: Netz\nblatt: 3.1.1 AB LAN.pdf\n[Ticket A]\nDas Netz geht nicht.\n');
    write(`${c}/3.1 Einführung/_Lehrer/3.1.1 PR LAN.pdf`, one);
  }
  const db = require('../src/db');
  const { syncAll } = require('../src/sync');
  const cls = {};
  for (const [i, name] of ['IT10', 'TAI11', 'IT11'].entries()) {
    cls[name] = db.prepare('INSERT INTO classes (name, school_year) VALUES (?, ?)').run(name, '2026/27').lastInsertRowid;
    const u = db.prepare("INSERT INTO users (username, display_name, role, pw_hash) VALUES (?, ?, 'student', 'x')").run(`s${i}`, `S${i}`).lastInsertRowid;
    db.prepare("INSERT INTO memberships (class_id, user_id, role) VALUES (?, ?, 'student')").run(cls[name], u);
  }
  const sheets = (c) => db.prepare('SELECT id, path, title FROM sheets WHERE class_id = ? AND removed = 0 ORDER BY path').all(cls[c]);
  const jobs = (c) => db.prepare('SELECT id, path FROM job_templates WHERE class_id = ? AND removed = 0 ORDER BY path').all(cls[c]);
  const warned = () => db.prepare("SELECT message FROM sync_log WHERE level = 'warn' ORDER BY id DESC").all().map((r) => r.message).join('\n');
  // jedes Mal wie beim ersten Start mit der Themen-Tabelle
  const ok = async () => {
    db.exec('DELETE FROM topic_picks; DELETE FROM topic_known; UPDATE classes SET themen = 0');
    assert.equal((await syncAll()).fehler, 0);
  };

  await ok();
  const before = { s: sheets('TAI11'), j: jobs('TAI11') };
  assert.equal(before.s.length, 4);
  db.prepare("UPDATE copies SET status = 'abgegeben' WHERE sheet_id = ?").run(before.s[0].id);
  const copies = () => db.prepare('SELECT c.id, c.sheet_id, c.status FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ? ORDER BY c.id').all(cls.TAI11);
  const copiesBefore = copies();

  rm('TAI11/LF3 Netzwerktechnik/3.1 Einführung');
  write('TAI11/LF3 Netzwerktechnik/_Verweis.txt', 'quelle: IT10/LF3 IT-Systeme\n');
  await ok();
  assert.deepEqual({ s: sheets('TAI11'), j: jobs('TAI11') }, before);
  assert.deepEqual(copies(), copiesBefore);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sections WHERE class_id = ? AND area = 'lehrer'").get(cls.TAI11).n, 1);
  console.log('✓ Kopie durch Verweis ersetzt: gleiche Blätter, Aufträge und Abgaben');

  write('IT10/LF3 IT-Systeme/3.1 Einführung/3.1.1 AB LAN.pdf', await pdf(2));
  await ok();
  const pages = (c) => JSON.parse(db.prepare("SELECT v.pages_json p FROM sheets s JOIN versions v ON v.id = s.current_version_id WHERE s.class_id = ? AND s.path LIKE '%3.1.1 AB LAN.pdf'").get(cls[c]).p).length;
  assert.equal(pages('IT10'), 2);
  assert.equal(pages('TAI11'), 2);
  assert.ok(copies().every((c, i) => c.status === copiesBefore[i].status));
  console.log('✓ Einmal geändert, in beiden Klassen neu');

  // Mehrinhalt nur für TAI11, später in IT11; ein Thema weglassen
  write('TAI11/LF3 Netzwerktechnik/3.1 Einführung/3.1.9 AB VPN.pdf', one);
  write('TAI11/LF3 Netzwerktechnik/_Verweis.txt', 'quelle: IT10/LF3 IT-Systeme\nohne: 3.1.2\nohne: 7.7\n');
  write('IT11/LF9 Netze/_Verweis.txt', 'quelle: TAI11/LF3 Netzwerktechnik\n');
  await ok();
  const names = (c) => sheets(c).map((s) => path.basename(s.path));
  assert.ok(names('TAI11').includes('3.1.9 AB VPN.pdf') && !names('TAI11').includes('3.1.2 AB WAN.pdf'));
  assert.ok(!names('IT10').includes('3.1.9 AB VPN.pdf') && names('IT10').includes('3.1.2 AB WAN.pdf'));
  assert.deepEqual(names('IT11'), ['3.1.9 AB VPN.pdf']);
  assert.match(warned(), /„7\.7“ passt zu keiner Datei/);
  console.log('✓ Mehrinhalt, ohne: und IT11 mit genau dem Mehrinhalt');

  write('TAI11/LF3 Netzwerktechnik/_Verweis.txt', 'quelle: IT10/LF3 IT-Systeme\nnur: 3.1.2\n');
  await ok();
  assert.deepEqual(names('TAI11').sort(), ['3.1.2 AB WAN.pdf', '3.1.9 AB VPN.pdf']);
  console.log('✓ nur:');

  const last = sheets('TAI11');
  for (const q of ['IT10/LF3 Tippfehler', '../../etc', 'IT10/../..']) {
    write('TAI11/LF3 Netzwerktechnik/_Verweis.txt', `quelle: ${q}\n`);
    await ok();
    assert.deepEqual(sheets('TAI11'), last, q);
    assert.ok(warned().includes(`Quelle „${q}“ gibt es nicht`));
  }
  console.log('✓ Quelle fehlt: Warnung, Blätter bleiben stehen');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error('✗', e);
  process.exit(1);
});
