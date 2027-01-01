// Übungen aus LearningApps (SCORM-Paket, Link) und H5P: einlesen, hochladen, abgeschottet ausliefern, Punkte annehmen.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const JSZip = require('jszip');
const { PDFDocument } = require('pdf-lib');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uebung-test-'));
const M = path.join(tmp, 'material');
const PORT = 5500 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, { PORT, DATA_DIR: path.join(tmp, 'data'), MATERIAL_DIR: M, MATERIAL_REPO_URL: '', ADMIN_PASSWORD: 'admin-passwort', SYNC_INTERVAL_MIN: '0', BACKUP_DIR: path.join(tmp, 's'), BACKUP_TIME: 'aus', OCR_LANG: 'aus', LLDAP_URL: 'aus', GOTENBERG_URL: 'http://127.0.0.1:9' });
const step = (t) => console.log('✓', t);
function client() {
  let cookie = '';
  return async (p, body, method, raw = false) => {
    const res = await fetch(`${BASE}/api${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', Cookie: cookie }, body: raw ? body : body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { ...(await res.json().catch(() => ({}))), code: res.status };
  };
}
const zip = (files) => { const z = new JSZip(); for (const [k, v] of Object.entries(files)) z.file(k, typeof v === 'string' ? v : JSON.stringify(v)); return z.generateAsync({ type: 'nodebuffer' }); };
const scormZip = (id, titel) => zip({
  'index.html': `<html><body><div><iframe id="frame" src ="https://LearningApps.org/show?id=${id}&fullscreen=1"></iframe></div></body></html>`,
  'imsmanifest.xml': `<manifest><organizations><organization><title>LearningApps.org</title><item identifier="x"><title>${titel}</title></item></organization></organizations></manifest>`,
});
const h5pZip = (text, mehr = {}) => zip({
  'h5p.json': { title: 'Test', mainLibrary: 'H5P.Test', preloadedDependencies: [{ machineName: 'H5P.Test', majorVersion: 1, minorVersion: 0 }] },
  'content/content.json': { text },
  'H5P.Test-1.0/library.json': { machineName: 'H5P.Test', majorVersion: 1, minorVersion: 0, preloadedJs: [{ path: 'test.js' }] },
  'H5P.Test-1.0/test.js': 'H5P.Test = function () {};',
  ...mehr,
});

(async () => {
  const u = require('../src/uebung');
  for (const [text, id] of [
    ['https://learningapps.org/watch?v=p1xp1fi0a25', 'p1xp1fi0a25'], ['https://learningapps.org/show?id=p1xp1fi0a25&fullscreen=1', 'p1xp1fi0a25'], ['learningapps.org/1234567', '1234567'],
    ['https://www.learningapps.org/view1234567', '1234567'], ['https://learningapps.org/watch?app=1234567', '1234567'],
    ['<iframe src="https://learningapps.org/watch?v=pabc123&amp;allowFullscreen=1" style="border:0"></iframe>', 'pabc123'],
    ['https://learningapps.org/', null], ['https://learningapps.org/user/mario', null], ['https://example.org/show?id=p1xp1fi0a25', null], ['https://learningapps.org.example.de/show?id=p1xp1fi0a25', null], ['', null],
  ]) assert.equal(u.learningappsId(text), id, text);
  step('Kennung aus Links und Einbettungscode');

  const THEMA = 'Informatik/Computersysteme/2.4 Hardware';
  const write = (rel, data) => { fs.mkdirSync(path.dirname(path.join(M, rel)), { recursive: true }); fs.writeFileSync(path.join(M, rel), data); };
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  write(`${THEMA}/2.4.1 AB Blatt.pdf`, Buffer.from(await d.save()));
  write(`${THEMA}/2.4.2 Wartung.zip`, await scormZip('p1xp1fi0a25', 'PC Wartung'));
  write(`${THEMA}/LearningApp_SCORM_5642d16eb4a58c62.zip`, await scormZip('pabc123', 'RAM &amp; ROM'));
  write(`${THEMA}/2.4.3 Vorlage.zip`, await zip({ 'a.txt': 'x' }));
  write(`${THEMA}/2.4.4 Fremd.zip`, await zip({ 'imsmanifest.xml': '<manifest/>', 'index.html': '<iframe src="https://example.org/"></iframe>' }));
  write(`${THEMA}/Downloads/2.4.5 Paket.zip`, await scormZip('pdownload1', 'Nur laden'));
  write(`${THEMA}/2.4.6 Link.webapp`, 'name: Link im Repo\nurl: https://learningapps.org/watch?v=prepo123\n');
  write(`${THEMA}/2.4.7 Quiz.h5p`, await h5pZip('eins', { 'content/boese.html': '<script></script>', 'content/bild.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' }));
  write(`${THEMA}/2.4.8 Luecke.h5p`, await zip({ 'h5p.json': { mainLibrary: 'H5P.Test', preloadedDependencies: [{ machineName: 'H5P.Test', majorVersion: 1, minorVersion: 0 }] }, 'content/content.json': {} }));
  write('Informatik/Computersysteme/00_Prüfungen/1 Test.h5p', await h5pZip('pruefung'));
  require('../src/server');
  const db = require('../src/db');
  const { syncAgain } = require('../src/sync');
  await new Promise((r) => setTimeout(r, 400));
  const admin = client();
  await admin('/login', { username: 'admin', password: 'admin-passwort' });
  const k = (await admin('/classes', { name: 'IT10' })).id;
  const peach = (await admin(`/classes/${k}/students`, { names: 'Peach Test' })).created[0];
  const col = (await admin(`/classes/${k}/themen/spalten`, { title: 'Computersysteme' })).id || (await admin(`/classes/${k}/themen`)).columns[0].id;
  assert.equal((await admin(`/classes/${k}/themen`, { changes: { [THEMA]: col } }, 'PUT')).code, 200);
  assert.equal((await syncAgain()).fehler, 2, 'Paket ohne Bausteine und Übung im Prüfungsordner');
  const fehler = db.prepare("SELECT message FROM sync_log WHERE level = 'error'").pluck().all().join('\n');
  assert.match(fehler, /fehlen Bausteine: H5P\.Test-1\.0/);
  assert.match(fehler, /nicht als Prüfung/);
  const P = client();
  await P('/login', { username: peach.username, password: peach.password });
  const items = async () => (await P(`/classes/${k}/notebook`)).sections.flatMap((x) => x.items);
  const von = async (t) => (await items()).find((i) => i.title === t);
  const arten = Object.fromEntries((await items()).map((i) => [i.title, i.kind]));
  assert.deepEqual(arten, { '2.4.1 AB Blatt': 'pdf', '2.4.2 Wartung': 'webapp', 'RAM & ROM': 'webapp', '2.4.3 Vorlage': 'file', '2.4.4 Fremd': 'file', '2.4.5 Paket': 'file', 'Link im Repo': 'webapp', '2.4.7 Quiz': 'webapp' });
  step('Aus dem Repo: SCORM-Paket, Link und H5P werden Seiten, andere ZIPs bleiben Downloads');

  // ---------- LearningApps: Punkte ----------
  const la = (await von('2.4.2 Wartung')).copyId;
  assert.equal((await P(`/copies/${la}/launch`)).url, 'https://learningapps.org/show?id=p1xp1fi0a25&fullscreen=1');
  let c = await P(`/copies/${la}`);
  assert.deepEqual([c.status, c.webapp.art, c.score], ['begonnen', 'learningapps', null]);
  const melden = (x, body, who = P) => who(`/copies/${x}/uebung`, body);
  for (const b of [{}, { score: 101, max: 100 }, { score: -1, max: 100 }, { score: '90', max: 100 }, { score: 1, max: 0 }, { score: 1 }]) assert.equal((await melden(la, b)).code, 400, JSON.stringify(b));
  assert.equal((await melden(la, { score: 100, max: 100, fertig: true }, admin)).code, 403);
  assert.equal((await melden(la, { score: 60, max: 100 })).code, 200);
  c = await P(`/copies/${la}`);
  assert.deepEqual([c.status, c.score, c.maxScore], ['begonnen', 60, 100]);
  await melden(la, { score: 40, max: 100 });
  assert.equal((await P(`/copies/${la}`)).score, 60, 'das beste Ergebnis bleibt');
  await melden(la, { score: 100, max: 100, fertig: true });
  c = await P(`/copies/${la}`);
  assert.deepEqual([c.status, c.score], ['abgegeben', 100]);
  const m = (await admin(`/classes/${k}/matrix`));
  assert.ok(JSON.stringify(m).includes('"score":100'), 'Statusmatrix');
  const blatt = (await von('2.4.1 AB Blatt')).copyId;
  assert.equal((await melden(blatt, { score: 1, max: 1 })).code, 400, 'nur Übungen');
  step('Punkte: bestes Ergebnis zählt, nur vom Schüler, nur bei Übungen');

  // Nachrichten von LearningApps auswerten (punkteAus in public/viewer.js)
  const quelle = /  function punkteAus\(e\) \{[\s\S]*?\n  \}\n/.exec(fs.readFileSync(path.join(__dirname, '../public/viewer.js'), 'utf8'))[0];
  const punkteAus = new Function('art', '$frame', `${quelle}; return punkteAus;`)('learningapps', null);
  const aus = (data, origin = 'https://learningapps.org') => { const x = punkteAus({ data, origin }); return x && [x.score, x.fertig]; };
  assert.deepEqual(aus('AppSolved|p1|100|9|1'), [100, true]);
  assert.deepEqual(aus('AppChecked|p1|10|1;1;1;0;1;1;1;1;1;1;1;1|1'), [91, false]);
  assert.deepEqual(aus('AppChecked|p1|10|0;0|1'), [0, false]);
  assert.deepEqual(aus('AppChecked|p1|10|75|1'), [75, false]);
  for (const t of ['AppChecked|p1|10|1|1', 'AppChecked|p1|10|a;b|1', 'AppSolved|p1|100|9|3', 'AppCompleted|p1|10|1']) assert.equal(aus(t), null, t);
  assert.equal(aus('AppSolved|p1|100|9|1', 'https://example.org'), null);
  step('LearningApps: auch Teilpunkte');

  // ---------- H5P ----------
  const quiz = (await von('2.4.7 Quiz')).copyId;
  const url = (await P(`/copies/${quiz}/launch`)).url;
  assert.match(url, /^\/h5p\/[a-f0-9]{40}-\d+-[a-f0-9]{40}\/$/);
  const hole = (p) => fetch(BASE + p, { redirect: 'manual' });
  // fetch kürzt ../ selbst, deshalb die Adresse unverändert schicken
  const roh = (p) => new Promise((ok, nein) => require('http').get({ host: '127.0.0.1', port: PORT, path: p }, (x) => { x.resume(); ok(x.statusCode); }).on('error', nein));
  let r = await hole(url);
  assert.equal(r.status, 200);
  const seite = await r.text();
  const skript = /<script>([\s\S]*)<\/script><\/body>/.exec(seite)[1];
  new (require('vm').Script)(skript); // die Vorlage ergibt gültiges JavaScript
  for (const s of ['preventH5PInit: false', 'reportingIsEnabled: true', 'H5P.jQuery(function ()']) assert.ok(skript.includes(s), s);
  const yt = new RegExp(/var id = \(\/(.+)\/\.exec\(quellen/.exec(skript)[1]);
  for (const a of ['https://www.youtube.com/watch?v=l4o8qTg4iRQ', 'https://youtu.be/l4o8qTg4iRQ?t=5', 'https://www.youtube.com/watch?app=desktop&v=l4o8qTg4iRQ', 'https://www.youtube.com/embed/l4o8qTg4iRQ']) assert.equal(yt.exec(a)?.[1], 'l4o8qTg4iRQ', a);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /^sandbox allow-scripts /);
  assert.ok(!csp.includes('allow-same-origin') && !/youtube/.test(csp));
  assert.equal(r.headers.get('set-cookie'), null);
  r = await hole(`${url}paket/content/content.json`);
  assert.deepEqual([(await r.json()).text, r.headers.get('access-control-allow-origin')], ['eins', '*']);
  assert.match((await hole(`${url}paket/content/bild.svg`)).headers.get('content-security-policy'), /^sandbox/);
  for (const p of [`${url}paket/content/boese.html`, `${url}paket/%2e%2e/%2e%2e/%2e%2e/heft.sqlite`, `${url}paket/..%2f..%2f..%2fheft.sqlite`, `${url}anderes`]) assert.equal(await roh(p) >= 400, true, p);
  assert.equal((await hole(url.replace(/.\/$/, (x) => (x[0] === '0' ? '1/' : '0/')))).status, 403, 'falsche Signatur');
  assert.equal((await hole(url.replace(/-(\d+)-/, (_, n) => `-${Number(n) + 86400}-`))).status, 403, 'Ablauf verändert');
  fs.rmSync(path.join(process.env.DATA_DIR, 'tmp', 'h5p'), { recursive: true });
  assert.deepEqual((await Promise.all([1, 2, 3].map(() => hole(`${url}paket/h5p.json`)))).map((x) => x.status), [200, 200, 200], 'wird bei Bedarf neu entpackt');
  await melden(quiz, { score: 3, max: 4, fertig: true });
  assert.deepEqual([(await P(`/copies/${quiz}`)).status, (await P(`/copies/${quiz}`)).score], ['abgegeben', 3]);
  step('H5P: abgeschottet, nur mit gültiger Adresse, entpackt sich neu');

  // Neue Fassung mit anderer Punktzahl
  write(`${THEMA}/2.4.7 Quiz.h5p`, await h5pZip('zwei'));
  await syncAgain();
  const url2 = (await P(`/copies/${quiz}/launch`)).url;
  assert.equal((await (await hole(`${url2}paket/content/content.json`)).json()).text, 'zwei', 'auch wer schon fertig ist, bekommt die neue Fassung');
  await melden(quiz, { score: 5, max: 10, fertig: true });
  assert.deepEqual([(await P(`/copies/${quiz}`)).score, (await P(`/copies/${quiz}`)).maxScore], [3, 4], '75 % schlagen 50 %');
  await melden(quiz, { score: 9, max: 10, fertig: true });
  assert.deepEqual([(await P(`/copies/${quiz}`)).score, (await P(`/copies/${quiz}`)).maxScore], [9, 10]);
  step('Neue Fassung kommt bei allen an, das beste Ergebnis bleibt');

  // ---------- Hochladen ----------
  const hoch = (q, data = Buffer.alloc(0), method = 'POST', id = '') => admin(`/classes/${k}/hochladen${id}?${new URLSearchParams(q)}`, data, method, true);
  const fertig = () => admin(`/classes/${k}/hochladen/fertig`, { srcs: [] });
  assert.equal((await hoch({ thema: THEMA, name: '2.4.9 Falsch', link: 'https://example.org/' })).code, 400);
  assert.equal((await hoch({ thema: THEMA, name: '', link: 'https://learningapps.org/1234567' })).code, 400);
  assert.equal((await hoch({ thema: THEMA, name: '_x', link: 'https://learningapps.org/1234567' })).code, 400);
  assert.equal((await hoch({ thema: THEMA, name: 'kaputt.h5p' }, Buffer.from('PK nein'))).code, 400);
  const offen = await hoch({ thema: THEMA, name: 'leer.h5p' }, await zip({ 'h5p.json': { mainLibrary: 'X', preloadedDependencies: [{ machineName: 'X', majorVersion: 1, minorVersion: 2 }] }, 'content/content.json': {} }));
  assert.deepEqual([offen.code, /fehlen Bausteine: X-1\.2/.test(offen.error)], [400, true]);
  const l = await hoch({ thema: THEMA, name: '2.4.9 PC Wartung', link: 'https://learningapps.org/1234567' });
  assert.equal(l.src, `${THEMA}/2.4.9 PC Wartung.webapp`, l.error);
  assert.equal((await hoch({ thema: THEMA, name: '2.4.10 Scorm.zip' }, await scormZip('pneu12345', 'Egal'))).code, 200);
  assert.equal((await hoch({ thema: THEMA, name: '2.4.11 H5P.h5p' }, await h5pZip('hoch'))).code, 200);
  await fertig();
  const link = await von('2.4.9 PC Wartung');
  assert.equal((await P(`/copies/${link.copyId}/launch`)).url, 'https://learningapps.org/watch?app=1234567');
  assert.equal((await von('2.4.10 Scorm')).kind, 'webapp');
  assert.equal((await von('2.4.11 H5P')).kind, 'webapp');
  const files = (await admin(`/classes/${k}/themen`)).groups.flatMap((g) => g.topics).find((t) => t.src === THEMA).files;
  assert.deepEqual(files.filter((f) => f.download).map((f) => f.title), ['2.4.3 Vorlage', '2.4.4 Fremd', '2.4.5 Paket']);
  const id = `/${files.find((f) => f.src === l.src).upload.id}`;
  assert.equal((await hoch({ link: 'nein' }, undefined, 'PUT', id)).code, 400);
  assert.equal((await hoch({ link: 'https://learningapps.org/watch?v=pandere99' }, undefined, 'PUT', id)).code, 200);
  await fertig();
  assert.equal((await P(`/copies/${link.copyId}/launch`)).url, 'https://learningapps.org/show?id=pandere99&fullscreen=1');
  step('Hochladen: Link, SCORM-Paket und H5P; Link ändern');

  const pdf = await fetch(`${BASE}/api/classes/${k}/matrix`);
  assert.equal(pdf.status, 401, 'ohne Anmeldung bleibt das Heft zu');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
