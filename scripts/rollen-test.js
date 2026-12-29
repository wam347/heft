// Rollen der Lehrkräfte: Admin, Fachbereichsleitung, Klassenleitung, Lehrkraft.
// Prüft gegen einen echten Server, wer was sieht, korrigiert und festlegt.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 4300 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rollen-test-'));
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
  const job = 'titel: Auftrag NAME\n[Ticket A]\nbetreff: Hilfe\n';
  for (const [lf, no, name] of [['LF1 Grundlagen', '1.1', 'System'], ['LF2 Betriebssysteme', '2.1', 'Boot'], ['LF3 Netzwerktechnik', '3.1', 'Netz']]) {
    write(`TAI11/${lf}/${no} ${name}/${no}.1 AB ${name}.pdf`);
    write(`TAI11/${lf}/${no} ${name}/_Lehrer/${no}.1 PR ${name}.pdf`);
    write(`TAI11/${lf}/${no} ${name}/_Lernkarten ${no}.1.csv`, `Vorderseite;Rückseite;Hinweis\n${name};Text;\n`);
    write(`TAI11/${lf}/${no} ${name}/_Auftrag ${no}.1 ${name}.txt`, job.replace('NAME', name));
  }
  write('TAI11/Prüfungen/Kurzarbeit.pdf');
  write('IM11/LF1 Metall/1.1 Feilen/1.1.1 AB Feilen.pdf');

  await start();
  let admin = await login({ username: 'admin', password: 'admin-passwort' });
  const P = {};
  for (const n of ['Mario', 'Luigi', 'Peach', 'Toad', 'Yoshi']) P[n] = await admin('/teachers', { displayName: n });
  for (const u of (await admin('/fachbereiche')).lehrkraefte) P[u.name].id = u.id;
  const T = (await admin('/classes', { name: 'TAI11', schoolYear: '2026/27', joinAsTeacher: false })).id;
  const I = (await admin('/classes', { name: 'IM11', joinAsTeacher: false })).id;
  const kids = (await admin(`/classes/${T}/students`, { names: 'Olena Test' })).created;
  await admin('/sync', {});
  let over = await admin('/fachbereiche');
  const dep = (n) => over.fachbereiche.find((x) => x.name === n).id;
  assert.deepEqual(over.klassen.map((c) => [c.name, c.fachbereich]), [['IM11', dep('Metalltechnik')], ['TAI11', dep('Informatik')]]);
  step('Neue Klassen landen nach dem Namen im Fachbereich');

  // Umstellung: Stand von früher nachstellen (nur Mitgliedschaften), dann neu starten
  await stop();
  let db = new Database(path.join(DATA, fs.readdirSync(DATA).find((f) => /\.(db|sqlite)$/.test(f))));
  db.prepare("INSERT INTO memberships (user_id, class_id, role) VALUES (?, ?, 'teacher')").run(P.Luigi.id, T);
  db.prepare("DELETE FROM app_meta WHERE key = 'rollen-2026-12'").run();
  db.prepare('UPDATE classes SET department_id = NULL').run();
  db.close();
  await start();
  admin = await login({ username: 'admin', password: 'admin-passwort' });
  let v = await admin(`/classes/${T}/lehrkraefte`);
  assert.deepEqual(v.lehrkraefte.map((t) => [t.name, t.leader, t.faecher]), [['Luigi', true, ['*']]]);
  assert.equal(v.fachbereich.name, 'Informatik');
  await stop();
  await start();
  admin = await login({ username: 'admin', password: 'admin-passwort' });
  step('Umstellung: bisherige Lehrkraft wird Klassenleitung mit allen Fächern');

  // Betriebssysteme = LF1 und LF2 (gleiche Überschrift)
  let th = await admin(`/classes/${T}/themen`);
  for (const c of th.columns) await admin(`/classes/${T}/themen/spalten/${c.id}`, { title: c.title, fach: /LF3/.test(c.title) ? 'Netzwerktechnik' : 'Betriebssysteme' }, 'PUT');
  v = await admin(`/classes/${T}/lehrkraefte`);
  assert.deepEqual([...v.faecher].sort(), ['Betriebssysteme', 'Netzwerktechnik']);

  // ---------- Festlegen ----------
  const [mario, luigi, peach, toad, yoshi] = await Promise.all(['Mario', 'Luigi', 'Peach', 'Toad', 'Yoshi'].map((n) => login(P[n])));
  const set = (who, cls, n, body) => who(`/classes/${cls}/lehrkraefte/${P[n].id}`, body, 'PUT');
  for (const c of [mario, luigi, peach]) {
    assert.equal((await c('/fachbereiche')).code, 403);
    assert.equal((await c(`/fachbereiche/${dep('Informatik')}`, { leitung: [P.Peach.id] }, 'PUT')).code, 403);
    assert.equal((await c(`/classes/${T}/fachbereich`, { fachbereich: dep('Metalltechnik') }, 'PUT')).code, 403);
  }
  assert.equal((await mario(`/classes/${T}/notebook`)).code, 403);
  assert.equal((await mario('/classes', { name: 'IT10' })).code, 403);
  await admin(`/fachbereiche/${dep('Informatik')}`, { leitung: [P.Mario.id] }, 'PUT');
  assert.deepEqual((await mario('/classes')).list.map((c) => c.name), ['TAI11']);
  assert.equal((await mario(`/classes/${I}/notebook`)).code, 403);
  assert.equal((await mario('/classes', { name: 'IM10', fachbereich: dep('Metalltechnik') })).code, 403);
  assert.equal((await set(mario, I, 'Yoshi', { leader: true })).code, 404, 'fremder Fachbereich');
  assert.equal((await set(mario, T, 'Luigi', { faecher: [] })).code, 200);
  assert.equal((await set(luigi, T, 'Peach', { faecher: ['Betriebssysteme'] })).code, 200);
  assert.equal((await set(luigi, T, 'Toad', { faecher: ['Netzwerktechnik'] })).code, 200);
  assert.equal((await set(luigi, T, 'Peach', { leader: true })).code, 403, 'Klassenleitung legt keine Klassenleitung fest');
  assert.equal((await luigi(`/classes/${T}/members/${P.Luigi.id}`, null, 'DELETE')).code, 403);
  assert.equal((await set(luigi, T, 'Peach', { faecher: ['Kochen'] })).code, 400);
  assert.equal((await set(peach, T, 'Peach', { faecher: ['*'] })).code, 403, 'Lehrkraft gibt sich keine Fächer');
  assert.equal((await set(peach, T, 'Yoshi', { faecher: [] })).code, 403);
  assert.equal((await set(yoshi, T, 'Yoshi', { faecher: ['*'] })).code, 404);
  step('Festlegen: Admin, Fachbereichsleitung, Klassenleitung; niemand darf mehr als vorgesehen');

  // ---------- Sehen ----------
  const titles = async (c) => (await c(`/classes/${T}/notebook`)).sections.flatMap((s) => s.items.map((i) => i.title)).sort();
  const all = await titles(admin);
  assert.equal(all.length, 7, all.join('|') + log);
  assert.deepEqual(await titles(mario), all);
  assert.deepEqual(await titles(luigi), all);
  const bs = await titles(peach);
  assert.equal(bs.length, 4, bs.join('|'));
  assert.ok(bs.every((t) => /System|Boot/.test(t)));
  assert.deepEqual((await titles(toad)).filter((t) => !/Netz/.test(t)), []);
  const items = (await admin(`/classes/${T}/notebook`)).sections.flatMap((s) => s.items.map((i) => ({ ...i, area: s.area })));
  const sheet = (re) => items.find((i) => re.test(i.title));
  const [net, boot, exam] = [sheet(/AB Netz/), sheet(/AB Boot/), sheet(/Kurzarbeit/)];
  for (const p of ['', '/live', '/file.pdf', '/solution.pdf']) {
    const own = (await peach(`/sheets/${boot.id}${p}`)).code;
    assert.notEqual(own, 403, p);
    assert.equal((await peach(`/sheets/${net.id}${p}`)).code, 404, `fremdes Fach ${p}`);
  }
  assert.equal((await peach(`/sheets/${net.id}/due`, { date: '2027-01-10' }, 'PUT')).code, 404);
  assert.equal((await peach(`/sheets/${net.id}/abgabe`, { selfCheck: false }, 'PUT')).code, 404);
  assert.equal((await peach(`/sheets/${boot.id}/due`, { date: '2027-01-10' }, 'PUT')).code, 200);
  assert.deepEqual((await peach(`/classes/${T}/matrix`)).sheets.map((s) => s.title).filter((t) => /Netz/.test(t)), []);
  const mx = (await luigi(`/classes/${T}/matrix`)).sheets;
  assert.equal(mx.filter((s) => s.kind === 'pdf').length, 3);
  for (const p of ['/present/start', `/classes/${T}/boards`]) assert.ok([403, 404].includes((await peach(p, { classId: T, sheetId: net.id, inArea: true })).code), p);
  assert.ok(!JSON.stringify(await peach(`/classes/${T}/lernstand`)).includes('Netz'));
  assert.ok(!JSON.stringify(await peach(`/karten?class=${T}`)).includes('3.1.1'));
  assert.deepEqual((await peach(`/classes/${T}/auftraege`)).templates.map((t) => t.title).sort(), ['Auftrag Boot', 'Auftrag System']);
  const nj = (await luigi(`/classes/${T}/auftraege`)).templates.find((t) => /Netz/.test(t.title));
  assert.equal((await peach(`/classes/${T}/auftraege`, { templateId: nj.id, groups: [] })).code, 404);
  assert.ok(!(await peach('/search?q=Netz')).results.some((r) => /AB Netz|PR Netz/.test(r.title)));
  assert.ok((await toad('/search?q=Netz')).results.some((r) => /AB Netz/.test(r.title)));
  assert.equal((await yoshi(`/sheets/${boot.id}`)).code, 404);
  assert.equal((await peach(`/classes/${T}/boards`)).code, 200, 'gemeinsame Seiten für alle Lehrkräfte der Klasse');
  assert.equal((await yoshi(`/classes/${T}/boards`)).code, 403);
  step('Sehen: Leitungen alles, Lehrkräfte nur ihr Fach (Blätter, Matrix, Lernstand, Karten, Aufträge, Suche)');

  // ---------- Verwalten ----------
  const kid = (await luigi(`/classes/${T}/members`)).list.find((u) => u.role === 'student');
  for (const [p, body, m] of [[`/classes/${T}/students`, { names: 'X Y' }], [`/classes/${T}/daten`, { beruf: 'x' }, 'PUT'], [`/classes/${T}/zeitzuschlag`, { userId: kid.id, percent: 25 }, 'PUT'], [`/classes/${T}/members/${kid.id}`, null, 'DELETE'], [`/users/${kid.id}/reset-password`, {}], [`/classes/${T}/themen/spalten`, { title: 'LF9 X' }], [`/exams/${exam.id}/fach`, { fach: 'Betriebssysteme' }, 'PUT']])
    assert.ok([403, 404].includes((await peach(p, body, m)).code), p);
  assert.equal((await peach(`/classes/${T}/hochstufen`, { name: 'TAI12' })).code, 404);
  assert.equal((await luigi(`/classes/${T}/zeitzuschlag`)).code, 200);
  assert.equal((await luigi('/sync/purge', {})).code, 403);
  step('Verwalten: Schüler, Klassendaten, Spalten und Hochstufen erst ab Klassenleitung');

  // ---------- Themen ankreuzen ----------
  th = await peach(`/classes/${T}/themen`);
  assert.equal(th.leitung, false);
  const col = (re) => th.columns.find((c) => re.test(c.title));
  assert.deepEqual([col(/LF1/).eigen, col(/LF2/).eigen, col(/LF3/).eigen], [true, true, false]);
  const topic = (re) => th.groups.flatMap((g) => g.topics).find((t) => re.test(t.title));
  const put = (c, changes) => c(`/classes/${T}/themen`, { changes }, 'PUT');
  assert.equal((await put(peach, { [topic(/Netz/).src]: null })).code, 403);
  assert.equal((await put(peach, { [topic(/Netz/).src]: col(/LF1/).id })).code, 403);
  assert.equal((await put(peach, { [topic(/Boot/).src]: col(/LF3/).id })).code, 403);
  assert.equal((await put(peach, { [topic(/Boot/).src]: null })).code, 200);
  assert.ok(!(await titles(luigi)).some((t) => /Boot/.test(t)));
  assert.equal((await put(peach, { [topic(/Boot/).src]: col(/LF2/).id })).code, 200);
  assert.deepEqual(await titles(luigi), all);
  step('Themen: Lehrkraft kreuzt nur im eigenen Fach an');

  // ---------- Korrigieren ----------
  const olena = await login(kids[0]);
  const copies = (await olena(`/classes/${T}/notebook`)).sections.flatMap((s) => s.items);
  const copy = (re) => copies.find((i) => re.test(i.title)).copyId;
  for (const re of [/Netz/, /Boot/]) assert.equal((await olena(`/copies/${copy(re)}/submit`, {})).code, 200);
  const todo = async (c) => { const h = (await c('/home')).cockpit; return [h.toCorrect.map((r) => r.title).join(), h.toCorrectTotal, h.ohneLehrkraft.map((r) => r.fach).join()]; };
  assert.deepEqual(await todo(peach), [boot.title, 1, '']);
  assert.deepEqual(await todo(toad), [net.title, 1, '']);
  for (const c of [admin, mario, luigi]) assert.deepEqual(await todo(c), ['', 0, '']);
  assert.equal((await peach(`/copies/${copy(/Netz/)}`)).code, 404);
  assert.equal((await peach(`/copies/${copy(/Netz/)}/corrected`, {})).code, 404);
  // Fragen gehen an die Lehrkraft des Fachs
  await olena(`/copies/${copy(/Boot/)}/question`, { page: 0, text: 'Hilfe' });
  assert.equal((await peach('/questions')).items.length, 1);
  for (const c of [toad, luigi, mario, admin]) assert.equal((await c('/questions')).items.length, 0);
  // Zwei Lehrkräfte in einem Fach: einer korrigiert, für beide erledigt
  await set(luigi, T, 'Yoshi', { faecher: ['Betriebssysteme'] });
  assert.equal((await todo(yoshi))[1], 1);
  assert.equal((await yoshi(`/copies/${copy(/Boot/)}/corrected`, {})).code, 200);
  assert.equal((await todo(peach))[1], 0);
  // Fach ohne Lehrkraft: Hinweis bei der Klassenleitung, Vertretung darf korrigieren
  await luigi(`/classes/${T}/members/${P.Toad.id}`, null, 'DELETE');
  assert.equal((await toad(`/classes/${T}/notebook`)).code, 403);
  assert.deepEqual((await luigi(`/classes/${T}/lehrkraefte`)).ohneLehrkraft, ['Netzwerktechnik']);
  assert.deepEqual(await todo(luigi), ['', 0, 'Netzwerktechnik']);
  assert.deepEqual(await todo(admin), ['', 0, '']);
  assert.equal((await mario(`/copies/${copy(/Netz/)}/corrected`, {})).code, 200);
  assert.deepEqual(await todo(luigi), ['', 0, '']);
  // wieder eingetragen: ohne die alten Fächer
  assert.deepEqual((await set(luigi, T, 'Toad', {})).lehrkraefte.find((t) => t.name === 'Toad').faecher, []);
  assert.deepEqual(await titles(toad), []);
  step('Korrigieren: nur im eigenen Fach, gemeinsam, Vertretung und Hinweis ohne Lehrkraft');

  // ---------- Prüfungen ----------
  assert.equal((await peach(`/exams/${exam.id}`)).code, 404);
  assert.equal((await luigi(`/exams/${exam.id}/fach`, { fach: 'Betriebssysteme' }, 'PUT')).code, 200);
  assert.equal((await peach(`/exams/${exam.id}`)).code, 200);
  assert.equal((await toad(`/exams/${exam.id}`)).code, 404);
  assert.equal((await peach(`/exams/${exam.id}/start`, { minutes: 5 })).code, 200);
  assert.equal((await peach(`/exams/${exam.id}/collect`, {})).code, 200);
  step('Prüfungen: erst Leitungen, mit Fach auch die Lehrkraft');

  // ---------- Umbenennen und Hochstufen ----------
  for (const c of th.columns.filter((x) => !/LF3/.test(x.title))) await luigi(`/classes/${T}/themen/spalten/${c.id}`, { title: c.title, fach: 'Systeme' }, 'PUT');
  assert.deepEqual((await luigi(`/classes/${T}/lehrkraefte`)).lehrkraefte.find((t) => t.name === 'Peach').faecher, ['Systeme']);
  assert.equal((await titles(peach)).length, 5);
  const up = await luigi(`/classes/${T}/hochstufen`, { name: 'TAI12' });
  assert.equal(up.code, 200);
  v = await luigi(`/classes/${up.newClassId}/lehrkraefte`);
  assert.equal(v.fachbereich.name, 'Informatik');
  assert.deepEqual(v.lehrkraefte.map((t) => [t.name, t.leader, t.faecher.join()]), [['Luigi', true, ''], ['Peach', false, 'Systeme'], ['Toad', false, ''], ['Yoshi', false, 'Systeme']]);
  assert.equal((await set(luigi, T, 'Peach', { faecher: ['*'] })).code, 409, 'Archiv nur lesen');
  assert.equal((await titles(peach)).length, 5, 'Archiv: weiter nur das eigene Fach');
  step('Fach umbenennen und Hochstufen: Rollen bleiben');

  // ---------- Fachbereiche ----------
  const f = (await admin('/fachbereiche', { name: 'Gastronomie' })).fachbereiche.find((x) => x.name === 'Gastronomie');
  assert.deepEqual(over.fachbereiche.filter((x) => x.fest).map((x) => x.name), ['Bau- und Holztechnik', 'Berufsvorbereitung', 'Elektrotechnik', 'Fahrzeugtechnik', 'Informatik', 'Metalltechnik', 'Pflege']);
  assert.equal((await admin(`/fachbereiche/${dep('Pflege')}`, null, 'DELETE')).code, 409);
  assert.equal((await admin(`/fachbereiche/${dep('Pflege')}`, { name: 'Pflegeberufe' }, 'PUT')).code, 409);
  assert.equal((await admin('/fachbereiche', { name: 'elektrotechnik' })).code, 400);
  await admin(`/classes/${I}/fachbereich`, { fachbereich: f.id }, 'PUT');
  assert.equal((await admin(`/fachbereiche/${f.id}`, null, 'DELETE')).code, 409);
  await admin(`/classes/${I}/fachbereich`, { fachbereich: null }, 'PUT');
  assert.equal((await admin(`/fachbereiche/${f.id}`, null, 'DELETE')).code, 200);
  await admin(`/fachbereiche/${dep('Informatik')}`, { leitung: [] }, 'PUT');
  assert.deepEqual((await mario('/classes')).list, []);
  step('Fachbereiche: vorgegebene fest, weitere anlegen, zuordnen, löschen, Leitung abgeben');
  await stop();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Rollen-Tests bestanden.');
})().catch((e) => {
  console.error('✗', e, '\n', log.split('\n').filter((l) => !/\[sync\] info/.test(l)).slice(-20).join('\n'));
  server?.kill();
  process.exit(1);
});
