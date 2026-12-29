// Material leer, halb weg oder neuer Server ohne Dateien: Blätter und Abgaben dürfen nicht verschwinden.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'schutz-test-'));
const M = path.join(tmp, 'material');
const PORT = 5100 + Math.floor(Math.random() * 90);
Object.assign(process.env, { PORT, DATA_DIR: path.join(tmp, 'data'), MATERIAL_DIR: M, MATERIAL_REPO_URL: '', ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_TIME: 'aus', OCR_LANG: 'aus', LLDAP_URL: 'aus' });
const step = (t) => console.log('✓', t);
const DIR = path.join(M, 'TAI11/LF1 Netz/1.1 Thema');
const blatt = (i) => path.join(DIR, `1.1.${i} AB Blatt ${i}.pdf`);
function client() {
  let cookie = '';
  return async (p, body, method) => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { ...(await res.json().catch(() => ({}))), code: res.status };
  };
}

(async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  const pdf = Buffer.from(await d.save());
  const fuellen = () => {
    fs.mkdirSync(DIR, { recursive: true });
    for (let i = 1; i <= 30; i++) fs.writeFileSync(blatt(i), Buffer.concat([pdf, Buffer.from(`\n%${i}`)]));
    fs.writeFileSync(path.join(DIR, '1.1.40 Vorlage.zip'), 'zip');
    fs.writeFileSync(path.join(DIR, '_Auftrag 1.1.txt'), 'titel: Netz\n[Ticket A]\nbetreff: Hilfe\n');
  };
  fuellen();
  require('../src/server');
  const db = require('../src/db');
  const cfg = require('../src/config');
  const { syncAgain } = require('../src/sync');
  await new Promise((r) => setTimeout(r, 500));
  const admin = client();
  assert.equal((await admin('/login', { username: 'admin', password: 'admin-passwort' })).code, 200);
  const T = (await admin('/classes', { name: 'TAI11', joinAsTeacher: false })).id;
  const luigi = await admin('/teachers', { displayName: 'Luigi' });
  const peach = (await admin(`/classes/${T}/students`, { names: 'Peach Test' })).created[0];
  const sync = async (o) => assert.equal((await syncAgain(o)).fehler, 0);
  await sync();
  const L = client(), P = client();
  await L('/login', { username: luigi.username, password: luigi.password });
  await P('/login', { username: peach.username, password: peach.password });
  const n = (q, ...a) => db.prepare(q).pluck().get(...a);
  const sichtbar = () => n("SELECT COUNT(*) FROM sheets WHERE removed = 0 AND kind = 'pdf'");
  const auftraege = () => n('SELECT COUNT(*) FROM job_templates WHERE removed = 0');
  const copy = (i) => n('SELECT c.id FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.path LIKE ?', `%AB Blatt ${i}.pdf`);
  assert.deepEqual([sichtbar(), auftraege()], [30, 1]);
  assert.equal((await P(`/copies/${copy(1)}/layer/student`, { data: { pages: [], answers: { a: 'Antwort' } } }, 'PUT')).code, 200);
  assert.equal((await P(`/copies/${copy(1)}/submit`, {})).code, 200);

  // ---------- Leer ----------
  fs.rmSync(path.join(M, 'TAI11'), { recursive: true });
  await sync();
  assert.deepEqual([sichtbar(), auftraege()], [30, 1], 'nichts ausgeblendet');
  assert.equal((await admin('/sync/log')).fehlend.fehlen, 31);
  await sync();
  assert.equal(n("SELECT COUNT(*) FROM sync_log WHERE message LIKE '%fehlen plötzlich%'"), 1, 'Warnung nur einmal im Protokoll');
  assert.equal((await admin('/sync/purge', {})).deleted, 0);
  fuellen();
  await sync();
  assert.deepEqual([sichtbar(), auftraege(), (await admin('/sync/log')).fehlend], [30, 1, null]);
  step('Leeres Material: alles bleibt sichtbar, danach geht es normal weiter');

  // ---------- Einzelne und viele ----------
  for (const i of [1, 2, 3]) fs.rmSync(blatt(i));
  await sync();
  assert.equal(sichtbar(), 27, 'einzelne gelöschte Blätter werden wie bisher ausgeblendet');
  const r = await admin('/sync/purge', {});
  assert.equal(r.deleted, 2);
  assert.equal(n("SELECT data FROM layers WHERE copy_id = ? AND kind = 'student'", copy(1)).includes('Antwort'), true, 'Abgabe bleibt');
  assert.deepEqual((await admin('/sync/removed')).items.map((x) => x.worked), [1]);
  step('„Endgültig löschen“ lässt Blätter mit Schülerarbeit stehen');

  for (let i = 4; i <= 25; i++) fs.rmSync(blatt(i));
  await sync();
  assert.equal(sichtbar(), 27, 'mehr als die Hälfte auf einmal: Schutz');
  assert.equal((await L('/sync', { ausblenden: true })).code, 403);
  assert.equal(sichtbar(), 27);
  assert.equal((await admin('/sync', { ausblenden: true })).code, 200);
  assert.deepEqual([sichtbar(), (await admin('/sync/log')).fehlend], [5, null]);
  assert.equal((await P(`/copies/${copy(1)}`)).code, 200);
  step('Mehr als die Hälfte weg: erst nach Bestätigung durch den Admin');

  // ---------- Dateien fehlen ----------
  const pdfs = fs.readdirSync(cfg.PDF_DIR).length;
  fs.rmSync(cfg.PDF_DIR, { recursive: true });
  fs.rmSync(cfg.FILE_DIR, { recursive: true });
  fs.mkdirSync(cfg.PDF_DIR);
  fs.mkdirSync(cfg.FILE_DIR);
  const versionen = n('SELECT COUNT(*) FROM versions');
  await sync();
  for (const v of db.prepare('SELECT v.pdf_file, s.kind FROM sheets s JOIN versions v ON v.id = s.current_version_id WHERE s.removed = 0 AND v.pdf_file != \'\'').all()) assert.ok(fs.existsSync(path.join(v.kind === 'file' ? cfg.FILE_DIR : cfg.PDF_DIR, v.pdf_file)), v.pdf_file);
  assert.equal(n('SELECT COUNT(*) FROM versions'), versionen, 'keine neue Fassung');
  assert.ok(pdfs > 5);
  step('Fehlende PDFs und Downloads kommen aus dem Material zurück');
  console.log('Material-Schutz-Tests bestanden.');
  process.exit(0);
})().catch((e) => { console.error('✗', e); process.exit(1); });
