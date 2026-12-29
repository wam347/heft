// Name, Datum und Klasse im Blattkopf: beim ersten Öffnen eingetragen, danach fest.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const Database = require('better-sqlite3');

const PORT = 4600 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kopf-test-'));
const M = path.join(tmp, 'material');
const step = (t) => console.log('✓', t);
let server;
let log = '';

// Blatt wie aus der Vorlage: Kopf auf Seite 1, Seite 2 ohne Kopf
async function sheet(labels = ['Name:', 'Datum:', 'Klasse:']) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  const cells = { 'Name:': [102, 782, 199, 30, 110, 797], 'Datum:': [301, 812, 82, 30, 303, 831], 'Klasse:': [301, 782, 82, 30, 303, 801] };
  for (const l of labels) {
    const [x, y, width, height, tx, ty] = cells[l];
    p.drawRectangle({ x, y, width, height, borderWidth: 1 });
    p.drawText(l, { x: tx, y: ty, size: 10, font });
  }
  p.drawText('Aufgabe 1', { x: 60, y: 600, size: 14, font });
  d.addPage([595, 842]).drawText('Name:', { x: 60, y: 400, size: 14, font });
  return Buffer.from(await d.save());
}
async function textOf(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  let s = '';
  for (let i = 1; i <= doc.numPages; i++) s += (await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(' ');
  return s;
}
function client() {
  let cookie = '';
  return async (p, body, method, headers = {}) => {
    const res = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    if (!(res.headers.get('content-type') || '').includes('json')) return { code: res.status, buf: Buffer.from(await res.arrayBuffer()) };
    const data = await res.json();
    return Array.isArray(data) ? { code: res.status, list: data } : { ...data, code: res.status };
  };
}
const login = async (u) => { const c = client(); assert.equal((await c('/login', { username: u.username, password: u.password })).code, 200); return c; };
const iso = (d) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d);
const de = (s) => s.split('-').reverse().join('.');

(async () => {
  const write = (rel, data) => { fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true }); fs.writeFileSync(path.join(M, rel), data); };
  const LF = 'IT10/LF2 IT-Technik';
  for (const n of ['1.1 Eins', '1.2 Zwei', '1.3 Drei', '1.4 Vier', '1.5 Alt']) write(`${LF}/${n}.pdf`, await sheet());
  write(`${LF}/1.6 Ohne Kopf.pdf`, await sheet(['Name:']));
  write('IT10/Prüfungen/Kurzarbeit.pdf', await sheet());

  server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT, DATA_DIR: path.join(tmp, 'data'), MATERIAL_DIR: M, MATERIAL_REPO_URL: '', ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_DIR: path.join(tmp, 'sicherung'), BACKUP_TIME: 'aus', HEFT_PUSH_TEST: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (x) => (log += x));
  server.stderr.on('data', (x) => (log += x));
  for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/me'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const db = new Database(path.join(tmp, 'data', 'heft.sqlite'));

  const admin = await login({ username: 'admin', password: 'admin-passwort' });
  const cls = (await admin('/classes', { name: 'IT10' })).id;
  const LANG = 'Maximiliane-Alexandra Oleksandrivna Schewtschenko-Kowaltschuk';
  const kids = (await admin(`/classes/${cls}/students`, { names: `Olena Test\n${LANG}` })).created;
  await admin('/sync', {});
  const [olena, lang] = [await login(kids[0]), await login(kids[1])];
  const copies = async (c) => Object.fromEntries((await c(`/classes/${cls}/notebook`)).sections.flatMap((s) => s.items).map((i) => [i.title.replace(/^[\d.]+ /, ''), i.copyId]));
  const O = await copies(olena);
  const L = await copies(lang);
  const show = (c, id, day = '1') => c(`/copies/${id}`, null, 'GET', { 'X-Heft-Oeffnen': day });
  const vals = (r) => Object.fromEntries(['name', 'datum', 'klasse'].map((k) => [k, r.kopf.items.filter((t) => t.k === k).map((t) => t.t).join(' ')]));
  const row = (id) => db.prepare('SELECT * FROM copies WHERE id = ?').get(id);
  const heute = de(iso(new Date()));

  // Vorab-Laden ist kein Öffnen
  let r = await olena(`/copies/${O.Eins}`);
  assert.deepEqual([r.kopf.neu, vals(r).datum, row(O.Eins).kopf_json], [true, heute, null]);
  assert.deepEqual((await admin(`/copies/${O.Eins}`)).kopf.items, [], 'Lehrkraft: noch nicht geöffnet');
  step('Vorab-Laden und Blick der Lehrkraft gelten nicht als Öffnen');

  r = await show(olena, O.Eins);
  assert.deepEqual([r.kopf.neu, vals(r)], [false, { name: 'Olena Test', datum: heute, klasse: 'IT10' }]);
  assert.ok(r.kopf.items.every((t) => t.page === 0 && t.y < 62));
  assert.deepEqual([r.status, r.fields.length, row(O.Eins).started_at], ['offen', 0, null], 'zählt nicht als begonnen');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM layers WHERE copy_id = ?').get(O.Eins).n, 0);
  assert.deepEqual(vals(await admin(`/copies/${O.Eins}`)), vals(r), 'Lehrkraft sieht dasselbe');
  step('Erstes Öffnen: Name, Datum, Klasse; Status und Punkte unverändert');

  // Später öffnen, Klasse umbenannt, Name berichtigt
  const st = JSON.parse(row(O.Eins).kopf_json);
  db.prepare('UPDATE copies SET kopf_json = ? WHERE id = ?').run(JSON.stringify({ ...st, datum: '2026-10-05' }), O.Eins);
  db.prepare("UPDATE classes SET name = 'IT11' WHERE id = ?").run(cls);
  db.prepare("UPDATE users SET display_name = 'Olena Neu' WHERE username = ?").run(kids[0].username);
  assert.deepEqual(vals(await show(olena, O.Eins)), { name: 'Olena Neu', datum: '05.10.2026', klasse: 'IT10' });
  db.prepare("UPDATE classes SET name = 'IT10' WHERE id = ?").run(cls);
  let txt = await textOf((await olena(`/copies/${O.Eins}/export.pdf`)).buf);
  for (const w of ['Olena Neu', '05.10.2026', 'IT10']) assert.ok(txt.includes(w), `PDF: ${w}`);
  txt = await textOf((await olena(`/copies/${O.Zwei}/export.pdf`)).buf);
  assert.ok(!txt.includes('Olena'), 'nie geöffnet: Kopf leer');
  step('Datum und Klasse bleiben fest, Name aus dem Konto, auch im PDF');

  // Schon angefangen: Datum von damals, eigene Schrift bleibt
  const put = (c, id, data) => c(`/copies/${id}/layer/student`, { data }, 'PUT');
  await put(olena, O.Alt, { pages: [{ strokes: [{ pts: [150, 45, 180, 48], c: '#000000', w: 2 }], texts: [], images: [] }] });
  db.prepare("UPDATE copies SET started_at = '2026-11-02 23:30:00' WHERE id = ?").run(O.Alt);
  assert.deepEqual(vals(await show(olena, O.Alt)), { name: '', datum: '03.11.2026', klasse: 'IT10' });
  step('Angefangenes Blatt: Datum des Beginns (deutsche Zeit), selbst geschriebener Name bleibt');

  // Abgegeben: nichts mehr ändern
  await put(olena, O.Zwei, { pages: [] });
  await olena(`/copies/${O.Zwei}/submit`, {});
  assert.deepEqual((await show(olena, O.Zwei)).kopf.items, []);
  step('Abgegebene Blätter bleiben unverändert');

  // Ohne Verbindung geöffnet
  db.prepare("UPDATE copies SET created_at = '2026-01-10 08:00:00' WHERE id IN (?, ?, ?)").run(O.Drei, O.Vier, L.Drei);
  await put(olena, O.Drei, { pages: [] });
  assert.equal((await olena(`/copies/${O.Drei}/kopf`, { datum: '2026-02-03' })).code, 200);
  await olena(`/copies/${O.Drei}/kopf`, { datum: '2026-02-09' });
  assert.equal(vals(await show(olena, O.Drei)).datum, '03.02.2026');
  assert.equal(vals(await show(olena, O.Vier, '2999-01-01')).datum, heute, 'Zukunft zählt nicht');
  assert.equal(vals(await show(lang, L.Drei, '2025-01-01')).datum, heute, 'vor dem Austeilen zählt nicht');
  assert.equal((await lang(`/copies/${O.Vier}/kopf`, {})).code, 404);
  assert.equal((await admin(`/copies/${O.Vier}/kopf`, {})).code, 403);
  step('Ohne Verbindung: der Tag auf dem Gerät zählt, nur einmal und nur für das eigene Blatt');

  // Langer Name passt in den Kasten
  r = await show(lang, L.Eins);
  const names = r.kopf.items.filter((t) => t.k === 'name');
  assert.equal(names.map((t) => t.t).join(' '), LANG);
  assert.equal(names.length, 2);
  const { width } = require('../src/kopf');
  assert.ok(names.every((t) => t.x + width(t.t, t.s) <= 301 && t.y <= 60), JSON.stringify(names));
  step('Langer Name: zwei Zeilen im Kasten');

  assert.deepEqual((await show(olena, O['Ohne Kopf'])).kopf.items, []);
  step('Einzelnes „Name:“ ist kein Blattkopf');

  const ex = db.prepare("SELECT s.id FROM sheets s JOIN sections x ON x.id = s.section_id WHERE x.area = 'pruefung'").get().id;
  db.prepare("INSERT OR REPLACE INTO exams (sheet_id, state) VALUES (?, 'laeuft')").run(ex);
  await admin('/sync', {});
  const ec = db.prepare('SELECT c.id FROM copies c JOIN users u ON u.id = c.student_id WHERE c.sheet_id = ? AND u.username = ?').get(ex, kids[0].username).id;
  assert.equal(vals(await show(olena, ec)).datum, heute);
  step('Prüfung: ebenso');

  server.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Blattkopf: alles in Ordnung');
})().catch((e) => {
  console.error(e, log.slice(-1500));
  server?.kill();
  process.exit(1);
});
