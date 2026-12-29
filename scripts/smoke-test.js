// Durchlauf der wichtigsten Abläufe gegen einen frisch gestarteten Server.
// Aufruf: npm test
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'heft-test-'));
const material = path.join(tmp, 'material');
// Nur das feste Beispielmaterial verwenden (weitere Ordner im Repo würden die Zählungen verändern)
for (const folder of ['01_LF2 Betriebssysteme', '_Lehrer']) {
  fs.cpSync(path.join(__dirname, '..', 'beispiel-material', 'TAI11', folder), path.join(material, 'TAI11', folder), { recursive: true });
}

// PowerPoint-Umwandlung: echtes Gotenberg (GOTENBERG_URL) oder lokales LibreOffice als Ersatz
const GOTENBERG_PORT = PORT + 100;
let gotenberg = null;
let server;
let serverLog = '';
function startServer() {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: {
      ...process.env,
      PORT,
      DATA_DIR: path.join(tmp, 'data'),
      MATERIAL_DIR: material,
      ADMIN_PASSWORD: 'admin-passwort',
      SYNC_INTERVAL_MIN: '0',
      WEBHOOK_SECRET: 'geheim',
      GOTENBERG_URL: process.env.GOTENBERG_URL || `http://127.0.0.1:${GOTENBERG_PORT}`,
      BACKUP_DIR: path.join(tmp, 'sicherung'),
      BACKUP_TIME: 'aus',
      HEFT_PUSH_TEST: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
}

function client() {
  let cookie = '';
  return async function call(p, { method, body, raw, bin, type } = {}) {
    const res = await fetch(BASE + p, {
      method: method || (body || bin ? 'POST' : 'GET'),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(bin ? { 'Content-Type': type } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: bin || (body ? JSON.stringify(body) : undefined),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    if (raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
    const data = await res.json().catch(() => ({}));
    return { ...data, code: res.status, _data: data };
  };
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(BASE + '/api/me');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('Server startet nicht:\n' + serverLog);
}

// Neue Themen im eigenen Klassenordner ankreuzen (Reiter „Themen“), jeweils im Lernfeld ihres Ordners
async function kreuze(teacher, classId) {
  const v = await teacher(`/api/classes/${classId}/themen`);
  const changes = {};
  for (const g of v.groups) for (const t of g.topics) if (g.own && t.neu) changes[t.src] = v.columns.find((c) => c.folder === g.key.split('/')[1]).id;
  assert.ok(Object.keys(changes).length, 'neue Themen warten auf ein Kreuz');
  assert.equal((await teacher(`/api/classes/${classId}/themen`, { method: 'PUT', body: { changes } })).fertig, true);
}

const step = (t) => console.log('✓', t);

(async () => {
  if (!process.env.GOTENBERG_URL) gotenberg = await require('./mock-gotenberg').start(GOTENBERG_PORT);
  startServer();
  await waitForServer();
  const admin = client();
  assert.equal((await admin('/api/login', { body: { username: 'admin', password: 'falsch' } })).code, 401);
  assert.equal((await admin('/api/login', { body: { username: 'admin', password: 'admin-passwort' } })).code, 200);
  step('Admin-Login');

  const t = await admin('/api/teachers', { body: { displayName: 'Marcus Walinski' } });
  assert.equal(t.username, 'marcus.walinski');
  const t2 = await admin('/api/teachers', { body: { displayName: 'Anna Huber' } });
  step('Lehrkräfte angelegt');

  const teacher = client();
  assert.equal((await teacher('/api/login', { body: { username: t.username, password: t.password } })).code, 200);
  assert.equal((await teacher('/api/classes', { body: { name: 'TAI11' } })).code, 403, 'Klassen legen Admin und Fachbereichsleitung an');
  const staffList = (await admin('/api/fachbereiche')).lehrkraefte;
  for (const x of [t, t2]) x.id = staffList.find((u) => u.name === (x === t ? 'Marcus Walinski' : 'Anna Huber')).id;
  const informatik = (await admin('/api/fachbereiche')).fachbereiche.find((d) => d.name === 'Informatik');
  assert.equal((await admin(`/api/fachbereiche/${informatik.id}`, { method: 'PUT', body: { leitung: [t.id] } })).code, 200);
  const cls = await teacher('/api/classes', { body: { name: 'TAI11', schoolYear: '2026/27' } });
  assert.ok(cls.id);
  const st = await teacher(`/api/classes/${cls.id}/students`, { body: { names: 'Olena Kovalenko\nMehmet Yılmaz\nÖzge Şahin' } });
  assert.equal(st.created.length, 3);
  assert.equal(st.created[1].username, 'mehmet.yilmaz');
  assert.equal(st.created[2].username, 'oezge.sahin');
  step('Klasse und Schüler angelegt');

  const s1 = await teacher('/api/sync', { body: {} });
  assert.equal(s1.fehler, 0, serverLog);
  const nbT = await teacher(`/api/classes/${cls.id}/notebook`);
  const lib = nbT.sections.find((s) => s.area === 'bibliothek');
  assert.equal(lib.title, 'LF2 Lokale Administration von Betriebssystemen');
  assert.equal(lib.items.length, 4);
  const pptxSheet = lib.items.find((i) => i.title === 'Selbstkontrolle Dateisysteme');
  assert.equal(pptxSheet.fieldCount, 9, serverLog);
  assert.ok(lib.items.some((i) => i.kind === 'webapp'));
  assert.ok(nbT.sections.some((s) => s.area === 'lehrer'));
  step('Material abgeglichen, Bibliothek und Lehrerbereich vorhanden');

  const olena = client();
  await olena('/api/login', { body: { username: st.created[0].username, password: st.created[0].password } });
  const nbS = await olena(`/api/classes/${cls.id}/notebook`);
  assert.ok(!nbS.sections.some((s) => s.area === 'lehrer'), 'Schüler darf den Lehrerbereich nicht sehen');
  const copyId = nbS.sections[0].items[0].copyId;
  const copy = await olena(`/api/copies/${copyId}`);
  assert.equal(copy.status, 'offen');
  assert.equal(copy.pages.length, 1);
  step('Schüler sieht seine Kopien');

  const layer = {
    pages: [
      {
        nw: 540,
        strokes: [{ c: '#1d2430', w: 1.6, a: 1, pts: [60, 140, 120, 150, 200, 145] }, { c: '#ffd400', w: 12, a: 0.35, pts: [40, 100, 300, 100] }],
        texts: [{ x: 70, y: 112, s: 12, c: '#1f5fd1', t: 'NTFS, APFS, ext4 – Привіт' }, { x: 650, y: 200, s: 12, c: '#1d2430', t: 'Notiz rechts\nzweite Zeile' }],
      },
    ],
  };
  const put = await olena(`/api/copies/${copyId}/layer/student`, { method: 'PUT', body: { data: layer } });
  assert.equal(put.status, 'begonnen');
  assert.equal((await olena(`/api/copies/${copyId}/layer/teacher`, { method: 'PUT', body: { data: layer } })).code, 403);
  step('Schreiben speichert, Status → begonnen; Korrektur-Ebene gesperrt');

  const mehmet = client();
  await mehmet('/api/login', { body: { username: st.created[1].username, password: st.created[1].password } });
  assert.equal((await mehmet(`/api/copies/${copyId}`)).code, 404);
  assert.equal((await mehmet(`/api/copies/${copyId}/export.pdf`, { raw: true })).status, 404);
  step('Fremde Kopie nicht sichtbar');

  assert.equal((await olena(`/api/copies/${copyId}/submit`, { body: {} })).code, 200);
  assert.equal((await olena(`/api/copies/${copyId}/layer/student`, { method: 'PUT', body: { data: layer } })).code, 409);
  step('Abgabe sperrt das Blatt');

  const teacherLayer = { pages: [{ strokes: [{ c: '#d32f2f', w: 2, a: 1, pts: [50, 160, 70, 180, 110, 130] }], texts: [{ x: 420, y: 160, s: 12, c: '#d32f2f', t: 'Gut!' }] }] };
  assert.equal((await teacher(`/api/copies/${copyId}/layer/teacher`, { method: 'PUT', body: { data: teacherLayer } })).code, 200);
  assert.equal((await teacher(`/api/copies/${copyId}/corrected`, { body: {} })).status, 'korrigiert');
  const matrix = await teacher(`/api/classes/${cls.id}/matrix`);
  assert.equal(matrix.students.length, 3);
  assert.equal(matrix.sheets.length, 4);
  const cell = matrix.cells.find((c) => c.id === copyId);
  assert.equal(cell.status, 'korrigiert');
  assert.ok(cell.startedAt && cell.submittedAt && cell.correctedAt);
  const hist = await olena(`/api/copies/${copyId}/history`);
  assert.deepEqual(hist._data.map((e) => e.toStatus), ['offen', 'begonnen', 'abgegeben', 'korrigiert']);
  step('Korrektur, Statusmatrix mit Zeitstempeln, Verlauf');

  const pdf = await olena(`/api/copies/${copyId}/export.pdf`, { raw: true });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.buf.subarray(0, 4).toString(), '%PDF');
  fs.writeFileSync(path.join(tmp, 'blatt.pdf'), pdf.buf);
  step(`Blatt-Export (${Math.round(pdf.buf.length / 1024)} KB)`);

  const blank = await olena(`/api/classes/${cls.id}/blank`, { body: { template: 'kariert', title: 'Subnetting-Notizen' } });
  await olena(`/api/copies/${blank.copyId}/layer/student`, {
    method: 'PUT',
    body: { data: { pages: [{ strokes: [{ c: '#1d2430', w: 1.6, a: 1, pts: [100, 100, 300, 300] }], texts: [] }, { strokes: [], texts: [{ x: 60, y: 60, s: 12, c: '#1d2430', t: 'Seite 2' }] }] } },
  });
  const heft = await olena(`/api/classes/${cls.id}/heft.pdf`, { raw: true });
  assert.equal(heft.status, 200);
  fs.writeFileSync(path.join(tmp, 'heft.pdf'), heft.buf);
  const { PDFDocument, PDFName } = require('pdf-lib');
  const heftDoc = await PDFDocument.load(heft.buf);
  // Deckblatt + Gesamtinhalt + Inhalt LF2 + 2 Arbeitsblätter + Selbstkontrolle + Webapp + Inhalt „Eigene Seiten“ + 2 eigene Seiten
  assert.equal(heftDoc.getPageCount(), 10);
  assert.ok(heftDoc.getPages().some((pg) => pg.getWidth() > 595.28 + 100), 'Notizfläche verbreitert die Seite');
  const annots = (i) => heftDoc.getPage(i).node.Annots()?.size() || 0;
  assert.equal(annots(1), 2, 'Gesamtinhalt: je Lernfeld ein Link');
  assert.equal(annots(2), 6, 'Inhalt LF2: je Blatt ein Link, dazu ↑ Gesamtinhalt oben und ↑ Inhalt unten');
  assert.equal(annots(7), 3, 'Inhalt Eigene Seiten');
  {
    // Lesezeichen: ganz oben Deckblatt und Inhalt, das Lernfeld springt auf seine Inhaltsseite
    const ol = heftDoc.catalog.lookup(PDFName.of('Outlines'));
    const first = ol.lookup(PDFName.of('First'));
    assert.equal(first.lookup(PDFName.of('Title')).decodeText(), 'Deckblatt');
    const second = first.lookup(PDFName.of('Next'));
    assert.equal(second.lookup(PDFName.of('Title')).decodeText(), 'Inhalt');
    const lf = second.lookup(PDFName.of('Next'));
    assert.equal(lf.lookup(PDFName.of('Title')).decodeText(), 'LF2 Lokale Administration von Betriebssystemen');
    assert.equal(lf.lookup(PDFName.of('Dest')).get(0).toString(), heftDoc.getPage(2).ref.toString(), 'Lernfeld → seine Inhaltsseite');
  }
  assert.equal((await mehmet(`/api/classes/${cls.id}/heft.pdf?student=1`, { raw: true })).status, 403);
  step('Eigene Seiten und Heft-Export mit Deckblatt und Inhaltsseiten je Lernfeld (10 Seiten, verlinkt)');
  {
    // Papiervorlagen je Seite, Lesezeichen, erkannte Formen (gerade Kanten) im Export
    const tb = await mehmet(`/api/classes/${cls.id}/blank`, { body: { template: 'punktiert', title: 'Vorlagen' } });
    const tpls = [undefined, 'millimeter', 'cornell', 'isometrisch'];
    const rect = { c: '#d32f2f', w: 1.6, a: 1, k: 'poly', pts: [100, 100, 300, 100, 300, 200, 100, 200, 100, 100] };
    await mehmet(`/api/copies/${tb.copyId}/layer/student`, { method: 'PUT', body: { data: { pages: tpls.map((t, i) => ({ strokes: i ? [] : [rect], texts: [], ...(t ? { tpl: t } : {}), ...(i === 2 ? { bm: 1 } : {}) })) } } });
    const got = await mehmet(`/api/copies/${tb.copyId}`);
    assert.equal(got.layers.student.data.pages[2].bm, 1);
    const tpdf = await mehmet(`/api/copies/${tb.copyId}/export.pdf`, { raw: true });
    assert.equal(tpdf.status, 200);
    fs.writeFileSync(path.join(tmp, 'vorlagen.pdf'), tpdf.buf);
    assert.equal((await PDFDocument.load(tpdf.buf)).getPageCount(), 4);
    const bd = await mehmet(`/api/classes/${cls.id}/boards`, { body: { title: 'Iso', template: 'isometrisch' } });
    await mehmet(`/api/boards/${bd.id}/ops`, { body: { ops: [{ id: 'nw:1', page: 1, kind: 'm', data: { nw: 0, tpl: 'cornell', bm: 1 } }], pageCount: 2 } });
    const bl2 = await mehmet(`/api/boards/${bd.id}`);
    assert.equal(bl2.layer.pages[1].tpl, 'cornell');
    assert.equal(bl2.template, 'isometrisch');
    step('Papiervorlagen je Seite (Punktraster, Millimeter, Cornell, isometrisch), Lesezeichen, Export');
    // Eigene Sticker und Abdeckband (auch auf gemeinsamen Seiten)
    assert.equal((await mehmet('/api/stickers', { body: { name: 'leer', data: {} } })).code, 400);
    const stk = await mehmet('/api/stickers', { body: { name: 'Mein Router', data: { strokes: [{ c: '#000', w: 1, pts: [0, 0, 10, 10] }], texts: [{ x: 0, y: 12, s: 9, t: 'R1' }] } } });
    assert.ok(stk.id);
    assert.equal((await mehmet('/api/stickers'))._data.length, 1);
    assert.equal((await olena('/api/stickers'))._data.length, 0, 'Sticker sind privat');
    assert.equal((await olena(`/api/stickers/${stk.id}`, { method: 'DELETE' })).code, 404);
    await mehmet(`/api/boards/${bd.id}/ops`, { body: { ops: [{ id: 'band1', page: 0, kind: 'b', data: { x: 10, y: 10, w: 100, h: 20 } }] } });
    assert.equal((await mehmet(`/api/boards/${bd.id}`)).layer.pages[0].tapes[0].w, 100);
    assert.equal((await mehmet(`/api/boards/${bd.id}/export.pdf`, { raw: true })).status, 200);
    step('Eigene Sticker (privat), Abdeckband auf gemeinsamen Seiten');

    // ---------- Lernkarten ----------
    const kdir = path.join(material, 'TAI11', '09_Lernkarten');
    fs.mkdirSync(kdir, { recursive: true });
    fs.writeFileSync(path.join(kdir, 'Lernkarten Fachbegriffe.csv'), '\uFEFFVorderseite;Rückseite;Hinweis\nDHCP;vergibt IP-Adressen automatisch;Dynamic …\nDNS;"übersetzt Namen; in IP-Adressen"\nARP;findet zur IP die MAC-Adresse\n;ohne Vorderseite\n');
    const ExcelJSk = require('exceljs');
    const kwb = new ExcelJSk.Workbook();
    const kws = kwb.addWorksheet('Karten');
    kws.addRow(['Begriff', 'Erklärung']);
    kws.addRow(['Switch', 'verbindet Geräte im LAN']);
    kws.addRow(['Router', 'verbindet Netze']);
    await kwb.xlsx.writeFile(path.join(kdir, 'Lernkarten Geräte.xlsx'));
    await teacher('/api/sync', { body: {} });
      await kreuze(teacher, cls.id);
    const knb = (await olena(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).filter((i) => i.kind === 'karten');
    assert.deepEqual(knb.map((i) => i.title).sort(), ['Lernkarten Fachbegriffe', 'Lernkarten Geräte']);
    const fk = knb.find((i) => i.title === 'Lernkarten Fachbegriffe');
    const deck = await olena(`/api/karten/s${fk.id}`);
    assert.equal(deck.cards.length, 3, 'Kopfzeile und unvollständige Zeile übersprungen');
    assert.equal(deck.cards[1].b, 'übersetzt Namen; in IP-Adressen', 'Anführungszeichen mit Semikolon');
    assert.equal(deck.cards[0].h, 'Dynamic …');
    assert.equal(deck.stats.due, 3);
    assert.equal((await olena(`/api/karten/s${fk.id}/antwort`, { body: { card: deck.cards[0].id, ok: true } })).box, 1);
    const a2 = await olena(`/api/karten/s${fk.id}/antwort`, { body: { card: deck.cards[1].id, ok: false } });
    assert.equal(a2.stats.due, 2, 'gewusste Karte erst morgen wieder');
    for (let k = 0; k < 3; k++) await olena(`/api/karten/s${fk.id}/antwort`, { body: { card: deck.cards[0].id, ok: true } });
    const mk = await teacher(`/api/classes/${cls.id}/matrix`);
    const kc = mk.cells.find((c) => c.sheetId === fk.id && c.score != null);
    assert.equal(kc.score, 1, 'eine Karte gelernt (Fach 4)');
    assert.equal(kc.maxScore, 3);
    assert.equal(kc.status, 'begonnen');
    assert.equal((await mehmet(`/api/karten/s${fk.id}`)).stats.learned, 0, 'Lernstand je Schüler');
    assert.equal((await olena(`/api/karten/s99999`)).code, 404);
    // eigener Stapel
    const od = await olena('/api/decks', { body: { classId: cls.id, title: 'Meine Begriffe', cards: [{ f: 'MAC', b: 'Hardware-Adresse' }] } });
    await olena(`/api/decks/${od.id}/karte`, { body: { f: 'Hub', b: 'verteilt an alle' } });
    assert.equal((await olena(`/api/decks/${od.id}/karte`, { body: { f: 'nur vorne' } })).code, 400);
    assert.equal((await olena(`/api/karten/${od.key}`)).cards.length, 2);
    assert.equal((await mehmet(`/api/karten/${od.key}`)).code, 404, 'eigene Stapel sind privat');
    assert.equal((await mehmet(`/api/decks/${od.id}`, { method: 'PUT', body: { title: 'x' } })).code, 404);
    await olena(`/api/karten/${od.key}/antwort`, { body: { card: (await olena(`/api/karten/${od.key}`)).cards[0].id, ok: false } });
    const ho2 = await olena('/api/home');
    assert.ok(ho2.heute.some((x) => x.kind === 'karten' && x.key === od.key), 'fällige Karten unter Heute dran');
    const kl = await olena(`/api/karten?classId=${cls.id}`);
    assert.equal(kl.decks.length, 3);
    // nicht im Heft-PDF, nicht in den Excel-Punkten
    const heftK = await PDFDocument.load((await olena(`/api/classes/${cls.id}/heft.pdf`, { raw: true })).buf);
    assert.ok(heftK.getPageCount() > 0);
    await olena(`/api/decks/${od.id}`, { method: 'DELETE' });
    fs.rmSync(kdir, { recursive: true });
    await teacher('/api/sync', { body: {} });
    step('Lernkarten: CSV und Excel aus dem Repo, Karteikasten, Fortschritt in der Statusmatrix, eigene Stapel');

    // ---------- Lernkarten drucken und teilen ----------
    {
      const pdfText = (buf) => {
        try { return require('child_process').execFileSync('pdftotext', ['-', '-'], { input: buf }).toString(); } catch { return null; }
      };
      const sd = await olena('/api/decks', { body: { classId: cls.id, title: 'Netzwerk-Begriffe', cards: [
        { f: 'Gateway', b: 'Übergang in ein anderes Netz', h: 'meist der Router' },
        { f: 'Subnetzmaske', b: 'trennt Netz- und Hostanteil' },
        { f: 'Мережа', b: 'Netzwerk (ukrainisch) – ağ (türkisch)' },
      ] } });
      const art = async (a) => {
        const r = await olena(`/api/karten/${sd.key}/druck.pdf?art=${a}`, { raw: true });
        assert.equal(r.status, 200, a);
        return { doc: await PDFDocument.load(r.buf), buf: r.buf };
      };
      const k1 = await art('karten');
      assert.equal(k1.doc.getPageCount(), 2, 'Vorder- und Rückseiten');
      assert.equal((await art('falten')).doc.getPageCount(), 1);
      const li = await art('liste');
      assert.equal(li.doc.getPageCount(), 1);
      const lt = pdfText(li.buf);
      if (lt != null) {
        assert.ok(lt.includes('Мережа') && lt.includes('ağ'), 'Kyrillisch und Türkisch im PDF');
        assert.ok(lt.includes('Hinweis: meist der Router'));
      }
      const kt = pdfText(k1.buf);
      if (kt != null) assert.ok(kt.includes('Rückseite · 1') && kt.includes('Vorderseite · 3'));
      // Rückseiten gespiegelt: Karte 1 steht auf der Rückseite rechts
      assert.equal((await mehmet(`/api/karten/${sd.key}/druck.pdf`, { raw: true })).status, 404, 'privat: nicht druckbar für andere');
      // teilen
      assert.equal((await olena(`/api/decks/${sd.id}`, { method: 'PUT', body: { shared: true } })).shared, true);
      const mk2 = await mehmet(`/api/karten?classId=${cls.id}`);
      const shared = mk2.decks.find((x) => x.key === sd.key);
      assert.equal(shared.kind, 'shared');
      assert.equal(shared.owner, 'Olena Kovalenko');
      const sdm = await mehmet(`/api/karten/${sd.key}`);
      assert.equal(sdm.editable, false);
      await mehmet(`/api/karten/${sd.key}/antwort`, { body: { card: sdm.cards[0].id, ok: true } });
      assert.equal((await mehmet(`/api/karten/${sd.key}`)).stats.fresh, 2, 'eigener Lernstand im geteilten Stapel');
      assert.equal((await olena(`/api/karten/${sd.key}`)).stats.fresh, 3, 'Lernstand der Besitzerin unberührt');
      assert.equal((await mehmet(`/api/decks/${sd.id}`, { method: 'PUT', body: { title: 'gekapert' } })).code, 404, 'nur die Besitzerin ändert');
      assert.equal((await mehmet(`/api/karten/${sd.key}/druck.pdf?art=liste`, { raw: true })).status, 200, 'geteilte Stapel druckbar');
      const cp = await mehmet(`/api/karten/${sd.key}/kopie`, { body: {} });
      const cpd = await mehmet(`/api/karten/${cp.key}`);
      assert.equal(cpd.editable, true);
      assert.equal(cpd.cards.length, 3);
      assert.equal(cpd.title, 'Netzwerk-Begriffe');
      // Stapel der Lehrkraft lässt sich ebenfalls kopieren; fremde Klasse nicht
      assert.equal((await mehmet(`/api/karten/${sd.key}/kopie`, { body: { classId: 999999 } })).code, 403);
      await olena(`/api/decks/${sd.id}`, { method: 'PUT', body: { shared: false } });
      assert.equal((await mehmet(`/api/karten/${sd.key}`)).code, 404, 'nicht mehr geteilt');
      assert.equal((await mehmet(`/api/karten/${cp.key}`)).cards.length, 3, 'Kopie bleibt');
      await olena(`/api/decks/${sd.id}`, { method: 'DELETE' });
      await mehmet(`/api/decks/${cp.id}`, { method: 'DELETE' });
      step('Lernkarten drucken (Ausschneiden beidseitig, Falten, Liste; Kyrillisch/Türkisch), teilen mit der Klasse, kopieren');

      // ---------- Vokabelbuch ----------
      const v1 = await olena('/api/vokabeln', { body: { classId: cls.id, scope: 'klasse', term: 'DHCP', meaning: 'vergibt IP-Adressen automatisch', en: 'Dynamic Host Configuration Protocol', uk: 'протокол динамічної конфігурації вузла', tr: 'dinamik ana bilgisayar yapılandırma protokolü' } });
      assert.ok(v1.id);
      assert.equal((await olena('/api/vokabeln', { body: { classId: cls.id, scope: 'klasse' } })).code, 400, 'leerer Eintrag');
      const r0 = (await mehmet(`/api/vokabeln/rev?classId=${cls.id}&scope=klasse`)).rev;
      const vm = await mehmet(`/api/vokabeln?classId=${cls.id}&scope=klasse`);
      assert.equal(vm.entries.length, 1, 'gemeinsame Liste für alle');
      assert.equal(vm.entries[0].uk, 'протокол динамічної конфігурації вузла');
      assert.equal((await mehmet(`/api/vokabeln/${v1.id}`, { method: 'PUT', body: { other: 'Port 67/68' } })).ok, true, 'alle dürfen verbessern');
      assert.ok((await olena(`/api/vokabeln/rev?classId=${cls.id}&scope=klasse`)).rev > r0, 'Stand zählt hoch (live)');
      const vo = (await olena(`/api/vokabeln?classId=${cls.id}&scope=klasse`)).entries[0];
      assert.equal(vo.other, 'Port 67/68');
      assert.equal(vo.updatedByName, 'Mehmet Yılmaz');
      assert.equal((await mehmet(`/api/vokabeln/${v1.id}`, { method: 'DELETE' })).code, 403, 'löschen nur wer angelegt hat oder Lehrkraft');
      // Liste einfügen (Tab oder Semikolon)
      const imp = await mehmet('/api/vokabeln', { body: { classId: cls.id, scope: 'klasse', text: 'NAT;Adressumsetzung;Network Address Translation;;adres dönüşümü\nVLAN\tvirtuelles LAN\tvirtual LAN\tвіртуальна локальна мережа\n\n' } });
      assert.equal(imp.ids.length, 2);
      // persönliche Liste ist privat
      await mehmet('/api/vokabeln', { body: { classId: cls.id, scope: 'ich', term: 'ACK', meaning: 'Bestätigung' } });
      assert.equal((await mehmet(`/api/vokabeln?classId=${cls.id}&scope=ich`)).entries.length, 1);
      assert.equal((await olena(`/api/vokabeln?classId=${cls.id}&scope=ich`)).entries.length, 0, 'persönlich = privat');
      const mine = (await mehmet(`/api/vokabeln?classId=${cls.id}&scope=ich`)).entries[0];
      assert.equal((await olena(`/api/vokabeln/${mine.id}`, { method: 'PUT', body: { term: 'x' } })).code, 403);
      assert.equal((await olena(`/api/vokabeln/${mine.id}`, { method: 'DELETE' })).code, 403);
      // in die eigene Liste übernehmen (doppelt wird übersprungen) und zurück in die Klassenliste
      assert.equal((await mehmet('/api/vokabeln/kopie', { body: { ids: [v1.id, ...imp.ids], to: 'ich' } })).copied, 3);
      assert.equal((await mehmet('/api/vokabeln/kopie', { body: { ids: [v1.id], to: 'ich' } })).copied, 0);
      assert.equal((await mehmet(`/api/vokabeln?classId=${cls.id}&scope=ich`)).entries.length, 4);
      assert.equal((await mehmet('/api/vokabeln/kopie', { body: { ids: [mine.id], to: 'klasse' } })).copied, 1);
      assert.equal((await olena('/api/vokabeln/kopie', { body: { ids: [mine.id], to: 'ich' } })).copied, 0, 'fremde persönliche Einträge nicht kopierbar');
      assert.equal((await olena(`/api/vokabeln?classId=${cls.id}&scope=klasse`)).entries.length, 4);
      // fremde Klasse
      assert.equal((await mehmet(`/api/vokabeln?classId=999999&scope=klasse`)).code, 403);
      // Drucken (A4 quer, gewählte Spalten) und Excel
      const vp = await olena(`/api/vokabeln/druck.pdf?classId=${cls.id}&scope=klasse`, { raw: true });
      assert.equal(vp.status, 200);
      fs.writeFileSync(path.join(tmp, 'vokabeln.pdf'), vp.buf);
      const vpd = await PDFDocument.load(vp.buf);
      assert.ok(vpd.getPage(0).getWidth() > vpd.getPage(0).getHeight(), 'quer');
      const vt = pdfText(vp.buf);
      if (vt != null) {
        assert.ok(vt.includes('віртуальна') && vt.includes('dönüşümü') && vt.includes('Ukrainisch'), 'Kyrillisch und Türkisch');
      }
      const vp2 = pdfText((await olena(`/api/vokabeln/druck.pdf?classId=${cls.id}&scope=klasse&spalten=term,meaning`, { raw: true })).buf);
      if (vp2 != null) assert.ok(!vp2.includes('Ukrainisch') && vp2.includes('Bedeutung'), 'nur gewählte Spalten');
      const vx = await olena(`/api/vokabeln/export.xlsx?classId=${cls.id}&scope=klasse`, { raw: true });
      assert.equal(vx.status, 200);
      const vwb = new (require('exceljs').Workbook)();
      await vwb.xlsx.load(vx.buf);
      assert.equal(vwb.worksheets[0].getRow(1).getCell(4).value, 'Ukrainisch');
      assert.equal(vwb.worksheets[0].rowCount, 5);
      // Lernkarten aus Vokabeln
      const vk = await mehmet('/api/vokabeln/lernkarten', { body: { classId: cls.id, scope: 'ich', back: ['meaning', 'uk'], title: 'Meine Vokabeln' } });
      assert.equal(vk.count, 4);
      const vkd = await mehmet(`/api/karten/${vk.key}`);
      assert.ok(vkd.cards.find((c) => c.f === 'VLAN').b.includes('Ukrainisch: віртуальна локальна мережа'));
      await mehmet(`/api/decks/${vk.id}`, { method: 'DELETE' });
      // Lehrkraft darf alles löschen
      assert.equal((await teacher(`/api/vokabeln/${v1.id}`, { method: 'DELETE' })).ok, true);
      assert.equal((await olena(`/api/vokabeln?classId=${cls.id}&scope=klasse`)).entries.length, 3);
      step('Vokabelbuch: gemeinsam (alle bearbeiten, live) und persönlich (privat), Liste einfügen, übernehmen, PDF quer, Excel, Lernkarten');

      // Vokabeln der Lehrkraft aus dem Material (Wortspeicher-Datei im Kapitelordner), Filter nach Lernfeld/Kapitel
      {
        const kap = path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '2.4 Speicher');
        fs.mkdirSync(kap, { recursive: true });
        fs.writeFileSync(path.join(kap, '2.4.4 Vokabeln Arbeitsspeicher.csv'), 'Begriff;Bedeutung;Englisch;Ukrainisch;Türkisch;Sonstiges\nder Arbeitsspeicher;speichert Daten, solange der PC an ist;RAM;оперативна пам’ять;bellek;DDR5\ndie Taktfrequenz;Takte pro Sekunde;clock rate;тактова частота;saat hızı;MHz\n');
        fs.writeFileSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', 'Wortspeicher Dateisysteme.xlsx'), Buffer.alloc(0));
        const syn = await teacher('/api/sync', { body: {} });
      await kreuze(teacher, cls.id);
        assert.ok(syn);
        const lv = await olena(`/api/vokabeln?classId=${cls.id}&scope=lehrkraft`);
        assert.equal(lv.readOnly, true);
        assert.equal(lv.entries.length, 2, 'Wortspeicher eingelesen (leere Excel-Datei übergangen)');
        assert.equal(lv.entries[0].term, 'der Arbeitsspeicher');
        assert.equal(lv.entries[0].folder, '01_LF2 Betriebssysteme/2.4 Speicher/#2.4.4', 'Unterkapitel aus dem Dateinamen');
        assert.ok(lv.folders.some((f) => f.folder === '01_LF2 Betriebssysteme' && f.depth === 0) && lv.folders.some((f) => f.title === '2.4 Speicher' && f.depth === 1), 'Lernfelder und Kapitel zum Filtern');
        assert.ok(lv.folders.some((f) => f.folder === '01_LF2 Betriebssysteme/2.4 Speicher/#2.4.4' && f.title === '2.4.4 Arbeitsspeicher' && f.depth === 2), 'Unterkapitel 2.4.4 zum Filtern');
        assert.ok(!lv.folders.some((f) => f.depth > 2), 'nicht tiefer als drei Ebenen');
        assert.equal(lv.counts.lehrkraft, 2);
        // nicht in der Übersicht des Lernportfolios
        assert.ok(!(await olena(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).some((i) => /Vokabeln|Wortspeicher/.test(i.title)));
        assert.equal((await olena('/api/vokabeln', { body: { classId: cls.id, scope: 'lehrkraft', term: 'x' } })).code, 400, 'Lehrkraft-Liste nur aus dem Material');
        // übernehmen: in meine Liste und in die Klassenliste, mit Lernfeld/Kapitel
        assert.equal((await olena('/api/vokabeln/kopie', { body: { ids: [lv.entries[0].id], to: 'ich' } })).copied, 1);
        const ol = (await olena(`/api/vokabeln?classId=${cls.id}&scope=ich`)).entries;
        assert.equal(ol[0].folder, '01_LF2 Betriebssysteme/2.4 Speicher/#2.4.4', 'Kapitel bleibt erhalten');
        assert.equal((await olena('/api/vokabeln/kopie', { body: { ids: [lv.entries[1].id], to: 'klasse' } })).copied, 1);
        // eigene Einträge einem Kapitel zuordnen
        const ne = await olena('/api/vokabeln', { body: { classId: cls.id, scope: 'ich', term: 'SSD', meaning: 'Flash-Speicher', folder: '01_LF2 Betriebssysteme' } });
        await olena(`/api/vokabeln/${ne.id}`, { method: 'PUT', body: { folder: '01_LF2 Betriebssysteme/2.4 Speicher' } });
        assert.equal((await olena(`/api/vokabeln?classId=${cls.id}&scope=ich`)).entries.find((e) => e.term === 'SSD').folder, '01_LF2 Betriebssysteme/2.4 Speicher');
        // Filter beim Drucken, in Excel und bei Lernkarten (Lernfeld schließt Kapitel ein)
        const ordner = encodeURIComponent('01_LF2 Betriebssysteme');
        const ft = pdfText((await olena(`/api/vokabeln/druck.pdf?classId=${cls.id}&scope=lehrkraft&ordner=${ordner}`, { raw: true })).buf);
        if (ft != null) assert.ok(ft.includes('Taktfrequenz') && ft.includes('Vokabeln der Lehrkraft'));
        const fx = await olena(`/api/vokabeln/export.xlsx?classId=${cls.id}&scope=ich&ordner=${encodeURIComponent('01_LF2 Betriebssysteme/2.4 Speicher')}`, { raw: true });
        const fwb = new (require('exceljs').Workbook)();
        await fwb.xlsx.load(fx.buf);
        assert.equal(fwb.worksheets[0].rowCount, 3, 'nur das Kapitel');
        assert.equal(fwb.worksheets[0].getRow(2).getCell(7).value, 'LF2 Lokale Administration von Betriebssystemen › 2.4 Speicher › 2.4.4 Arbeitsspeicher');
        const fx2 = await olena(`/api/vokabeln/export.xlsx?classId=${cls.id}&scope=ich&ordner=${encodeURIComponent('01_LF2 Betriebssysteme/2.4 Speicher/#2.4.4')}`, { raw: true });
        const fwb2 = new (require('exceljs').Workbook)();
        await fwb2.xlsx.load(fx2.buf);
        assert.equal(fwb2.worksheets[0].rowCount, 2, 'Filter auf das Unterkapitel 2.4.4');
        const lk = await olena('/api/vokabeln/lernkarten', { body: { classId: cls.id, scope: 'lehrkraft', ordner: '01_LF2 Betriebssysteme/2.4 Speicher', back: ['meaning'] } });
        assert.equal(lk.count, 2);
        await olena(`/api/decks/${lk.id}`, { method: 'DELETE' });
        fs.rmSync(kap, { recursive: true });
        fs.rmSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', 'Wortspeicher Dateisysteme.xlsx'));
        await teacher('/api/sync', { body: {} });
        assert.equal((await olena(`/api/vokabeln?classId=${cls.id}&scope=lehrkraft`)).entries.length, 0, 'Datei entfernt → weg');
        assert.equal((await olena(`/api/vokabeln?classId=${cls.id}&scope=ich`)).entries.length, 2, 'übernommene bleiben');
        for (const e of (await olena(`/api/vokabeln?classId=${cls.id}&scope=ich`)).entries) await olena(`/api/vokabeln/${e.id}`, { method: 'DELETE' });
        const kl = (await olena(`/api/vokabeln?classId=${cls.id}&scope=klasse`)).entries.find((e) => e.term === 'die Taktfrequenz');
        await teacher(`/api/vokabeln/${kl.id}`, { method: 'DELETE' });
        step('Vokabeln der Lehrkraft aus dem Material (Wortspeicher), übernehmen mit Kapitel, Filter nach Lernfeld/Kapitel');
      }

      // Lernkarten der Klasse: alle fügen Karten hinzu, je Karte steht, wer sie eingestellt hat
      {
        const cdk = await olena('/api/decks', { body: { classId: cls.id, title: 'Netzwerk gemeinsam', classDeck: true, cards: [{ f: 'Hub', b: 'verteilt an alle' }] } });
        const md = await mehmet(`/api/karten/${cdk.key}`);
        assert.equal(md.kind, 'class');
        assert.equal(md.editable, true);
        assert.equal(md.manage, false);
        assert.equal(md.cards[0].byName, 'Olena Kovalenko');
        // Mehmet fügt eine Karte hinzu und versucht, Olenas Karte zu ändern/zu löschen → bleibt stehen
        await mehmet(`/api/decks/${cdk.id}`, { method: 'PUT', body: { title: 'gekapert', cards: [{ ...md.cards[0], b: 'falsch' }, { id: 'mehmet0001', f: 'Switch', b: 'leitet gezielt weiter' }] } });
        let od = await olena(`/api/karten/${cdk.key}`);
        assert.equal(od.title, 'Netzwerk gemeinsam', 'Titel nur, wer angelegt hat');
        assert.equal(od.cards.length, 2);
        assert.equal(od.cards.find((c) => c.f === 'Hub').b, 'verteilt an alle', 'fremde Karte unverändert');
        assert.equal(od.cards.find((c) => c.f === 'Switch').byName, 'Mehmet Yılmaz');
        await mehmet(`/api/decks/${cdk.id}`, { method: 'PUT', body: { cards: [] } });
        assert.equal((await olena(`/api/karten/${cdk.key}`)).cards.length, 1, 'eigene Karte gelöscht, fremde bleibt');
        // per Lasso (POST karte) geht es auch
        await mehmet(`/api/decks/${cdk.id}/karte`, { body: { f: 'Router', b: 'verbindet Netze' } });
        // Lehrkraft darf alle Karten ändern
        od = await teacher(`/api/karten/${cdk.key}`);
        await teacher(`/api/decks/${cdk.id}`, { method: 'PUT', body: { cards: od.cards.map((c) => (c.f === 'Router' ? { ...c, b: 'verbindet Netzwerke' } : c)) } });
        assert.equal((await mehmet(`/api/karten/${cdk.key}`)).cards.find((c) => c.f === 'Router').b, 'verbindet Netzwerke');
        const ldk = (await mehmet(`/api/karten?classId=${cls.id}`)).decks.find((x) => x.key === cdk.key);
        assert.equal(ldk.kind, 'class');
        assert.equal(ldk.owner, 'Olena Kovalenko');
        assert.equal(ldk.people, 2);
        assert.ok(!(await mehmet(`/api/karten?classId=${cls.id}`)).decks.some((x) => x.key === cdk.key && x.kind === 'own'));
        assert.equal((await mehmet(`/api/decks/${cdk.id}`, { method: 'DELETE' })).code, 403, 'löschen nur, wer angelegt hat, oder Lehrkraft');
        assert.equal((await olena(`/api/decks/${cdk.id}`, { method: 'DELETE' })).ok, true);
        step('Lernkarten der Klasse: alle fügen Karten hinzu, „eingestellt von …“, fremde Karten geschützt, Lehrkraft darf alles');
      }

      // Klassendaten: Ausbildungsberuf fürs Deckblatt
      assert.equal((await olena(`/api/classes/${cls.id}/daten`, { method: 'PUT', body: { beruf: 'x' } })).code, 403);
      const nbb = await teacher(`/api/classes/${cls.id}/notebook`);
      assert.match(nbb.class.berufGuess, /Technische\/r Assistent\/in für Informatik/);
      await teacher(`/api/classes/${cls.id}/daten`, { method: 'PUT', body: { beruf: 'Technische/r Assistent/in für Informatik', schoolYear: nbb.class.schoolYear } });
      assert.equal((await teacher(`/api/classes/${cls.id}/notebook`)).class.beruf, 'Technische/r Assistent/in für Informatik');
      const cov = pdfText((await olena(`/api/classes/${cls.id}/heft.pdf`, { raw: true })).buf);
      if (cov != null) assert.ok(cov.includes('Johann-Bierwirth-Schule') && cov.includes('Technische/r Assistent/in für Informatik') && cov.includes('Klasse TAI11'));
      step('Deckblatt: Schule, Logo, Klasse mit Schuljahr, Ausbildungsberuf (aus den Klassendaten)');
    }

    // ---------- Präsentieren und Folgen ----------
    const dsT = (await teacher(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).find((i) => i.title === 'Dateisysteme');
    assert.equal((await olena('/api/present/start', { body: { classId: cls.id, sheetId: dsT.id } })).code, 403, 'nur Lehrkräfte');
    const pr = await teacher('/api/present/start', { body: { classId: cls.id, sheetId: dsT.id } });
    assert.ok(pr.boardId);
    const plist = await olena('/api/present');
    assert.equal(plist.items[0].boardId, pr.boardId);
    assert.equal(plist.items[0].teacherName, 'Marcus Walinski');
    assert.ok(!plist.items[0].mine);
    assert.equal((await teacher('/api/present')).items.find((p) => p.boardId === pr.boardId).mine, true, 'Lehrkraft sieht die eigene laufende Präsentation');
    const pv = await olena(`/api/boards/${pr.boardId}`);
    assert.equal(pv.can, 'view');
    assert.equal(pv.presenting.boardId, pr.boardId);
    assert.equal((await olena(`/api/boards/${pr.boardId}/ops`, { body: { ops: [{ id: 'x1', page: 0, kind: 's', data: { c: '#000', w: 1, pts: [0, 0, 1, 1] } }] } })).code, 403, 'Schüler schreiben nicht aufs Tafelbild');
    await teacher(`/api/boards/${pr.boardId}/ops`, { body: { ops: [{ id: 't1', page: 0, kind: 's', data: { c: '#d32f2f', w: 1.6, pts: [50, 50, 200, 60] } }] } });
    assert.equal((await teacher(`/api/present/${cls.id}/pos`, { body: { page: 0, frac: 0.4 } })).ok, true);
    assert.equal((await olena(`/api/present/${cls.id}/pos`, { body: { page: 0, frac: 0.4 } })).code, 403);
    assert.equal((await olena(`/api/present/${cls.id}/take`, { body: { boardId: pr.boardId } })).code, 409, 'abgegebenes Blatt bleibt unverändert');
    const oezge = client();
    await oezge('/api/login', { body: { username: st.created[2].username, password: st.created[2].password } });
    const tk = await oezge(`/api/present/${cls.id}/take`, { body: { boardId: pr.boardId } });
    assert.ok(tk.copyId, 'aufs eigene Blatt übernommen: ' + JSON.stringify(tk));
    const tkl = (await oezge(`/api/copies/${tk.copyId}`)).layers.student.data;
    assert.ok(tkl.pages[0].strokes.some((x) => x.c === '#d32f2f' && x.pts[2] === 200));
    // gleiches Blatt noch einmal präsentieren: dasselbe Tafelbild
    assert.equal((await teacher('/api/present/start', { body: { classId: cls.id, sheetId: dsT.id } })).boardId, pr.boardId);
    {
      // Ankreuzfelder „Schüler dürfen: Übernehmen, PDF“
      const R = `/api/sheets/${dsT.id}/praesentieren`;
      const pdf = async (c) => (await c(`/api/boards/${pr.boardId}/export.pdf`, { raw: true })).status;
      const p1 = (await oezge(`/api/boards/${pr.boardId}`));
      assert.ok(p1.mayPdf && p1.presenting.mayTake, 'Normalfall: beides erlaubt');
      assert.equal(await pdf(oezge), 200);
      assert.equal((await oezge(R, { method: 'PUT', body: { mayTake: true } })).code, 403, 'nur Lehrkräfte');
      const r1 = await teacher(R, { method: 'PUT', body: { mayTake: false } });
      assert.ok(r1.mayTake === false && r1.mayPdf === true);
      assert.equal((await oezge(`/api/present/${cls.id}/take`, { body: { boardId: pr.boardId } })).code, 403);
      assert.equal(await pdf(oezge), 200);
      const r2 = await teacher(R, { method: 'PUT', body: { mayPdf: false } });
      assert.ok(r2.mayTake === false && r2.mayPdf === false);
      const p2 = (await oezge(`/api/boards/${pr.boardId}`));
      assert.ok(!p2.mayPdf && !p2.presenting.mayTake);
      assert.equal(await pdf(oezge), 403);
      assert.equal(await pdf(teacher), 200, 'Lehrkraft immer');
      assert.equal((await oezge(`/api/boards/${pr.boardId}/file.pdf`, { raw: true })).status, 200, 'Anzeige geht weiter');
      const nbR = (await teacher(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).find((i) => i.id === dsT.id);
      assert.ok(nbR.noTake && nbR.noPdf, 'gemerkt');
      await teacher(R, { method: 'PUT', body: { mayTake: true, mayPdf: true } });
    }
    await teacher(`/api/present/${cls.id}/stop`, { body: {} });
    assert.equal((await olena('/api/present')).items.length, 0);
    assert.equal((await teacher('/api/present')).items.length, 0);
    assert.equal((await olena(`/api/boards/${pr.boardId}`)).code, 403, 'nach dem Ende nicht mehr sichtbar');
    const tafel = await teacher('/api/present/start', { body: { classId: cls.id } });
    const tk2 = await olena(`/api/present/${cls.id}/take`, { body: { boardId: tafel.boardId } });
    assert.ok(tk2.boardId, 'leere Tafel → eigene Seite');
    assert.equal((await olena(`/api/boards/${tk2.boardId}`)).can, 'edit');
    await teacher(`/api/present/${cls.id}/stop`, { body: {} });
    step('Präsentieren und Folgen: Tafelbild auf dem Blatt, nur ansehen, übernehmen, beenden');
    {
      // Selbstkontrolle präsentieren: Felder für Maschinenschrift, Lösungen einblenden
      const skT = (await teacher(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).find((i) => i.title === 'Selbstkontrolle Dateisysteme');
      const ps = await teacher('/api/present/start', { body: { classId: cls.id, sheetId: skT.id } });
      const bt = await teacher(`/api/boards/${ps.boardId}`);
      assert.equal(bt.fields.length, 9, 'Felder auf dem Tafelbild');
      assert.ok(bt.fields.some((f) => f.solution), 'Lehrkraft sieht die Lösungen');
      const bs = await oezge(`/api/boards/${ps.boardId}`);
      assert.equal(bs.fields.length, 9);
      assert.ok(bs.fields.every((f) => f.solution === undefined), 'Schüler ohne Lösungen');
      assert.equal(bs.presenting.solutions, false);
      const tf = bt.fields.find((f) => f.type === 'text');
      const cf = bt.fields.find((f) => f.type === 'check');
      await teacher(`/api/boards/${ps.boardId}/ops`, { body: { ops: [{ id: `a:${tf.id}`, page: tf.page, kind: 'a', data: { v: 'NTFS' } }, { id: `a:${cf.id}`, page: cf.page, kind: 'a', data: { v: true } }] } });
      assert.equal((await teacher(`/api/boards/${ps.boardId}/ops`, { body: { ops: [{ id: 'kaputt', page: 0, kind: 'a', data: { v: 'x' } }] } })).code, 400);
      const la = (await oezge(`/api/boards/${ps.boardId}`)).layer.answers;
      assert.equal(la[tf.id], 'NTFS', 'Einträge der Lehrkraft sehen alle');
      assert.equal(la[cf.id], true);
      assert.equal((await oezge(`/api/present/${cls.id}/loesung`, { body: { on: true } })).code, 403);
      assert.equal((await teacher(`/api/present/${cls.id}/loesung`, { body: { on: true } })).on, true);
      const bs2 = await oezge(`/api/boards/${ps.boardId}`);
      assert.equal(bs2.presenting.solutions, true);
      assert.ok(bs2.fields.some((f) => f.solution), 'eingeblendet: Schüler sehen die Lösungen');
      // Tafelbild als PDF enthält die Einträge
      assert.equal((await teacher(`/api/boards/${ps.boardId}/export.pdf`, { raw: true })).status, 200);
      // übernehmen: Einträge der Lehrkraft füllen leere Felder im eigenen Blatt
      const tk3 = await oezge(`/api/present/${cls.id}/take`, { body: { boardId: ps.boardId } });
      assert.ok(tk3.copyId);
      assert.equal((await oezge(`/api/copies/${tk3.copyId}`)).layers.student.data.answers[tf.id], 'NTFS');
      await teacher(`/api/present/${cls.id}/loesung`, { body: { on: false } });
      assert.ok((await oezge(`/api/boards/${ps.boardId}`)).fields.every((f) => f.solution === undefined), 'wieder ausgeblendet');
      await teacher(`/api/present/${cls.id}/stop`, { body: {} });

      // Original-PDF zum Herunterladen mit ausfüllbaren Feldern (ohne Lösungen)
      const fpT = await teacher(`/api/sheets/${skT.id}/file.pdf?felder=1`, { raw: true });
      assert.equal(fpT.status, 200);
      const form = (await PDFDocument.load(fpT.buf)).getForm();
      assert.equal(form.getFields().length, 9, 'je Feld ein Formularfeld');
      assert.equal(form.getFields().filter((x) => x.constructor.name === 'PDFCheckBox').length, bt.fields.filter((f) => f.type === 'check').length);
      assert.ok(!fpT.buf.toString('latin1').includes(tf.solution), 'keine Lösungen im ausfüllbaren PDF');
      fs.writeFileSync(path.join(tmp, 'ausfuellbar.pdf'), fpT.buf);
      const fpS = await oezge(`/api/copies/${tk3.copyId}/file.pdf?felder=1`, { raw: true });
      assert.equal(fpS.status, 200);
      assert.equal((await PDFDocument.load(fpS.buf)).getForm().getFields().length, 9);
      assert.equal((await mehmet(`/api/copies/${tk3.copyId}/file.pdf?felder=1`, { raw: true })).status, 404, 'fremde Kopie');
      step('Präsentieren mit Feldern: Lehrkraft tippt ein, alle sehen es, Lösungen einblenden; Original-PDF zum Ausfüllen');
    }

    // ---------- Live-Blick und Frage-Knopf ----------
    const oz = (await oezge(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).find((i) => i.id === dsT.id);
    assert.equal((await oezge(`/api/copies/${oz.copyId}/presence`, { body: { page: 0 } })).ok, true);
    assert.equal((await oezge(`/api/copies/${oz.copyId}/question`, { body: { page: 0, text: 'Aufgabe 3?' } })).ok, true);
    assert.equal((await teacher(`/api/copies/${oz.copyId}/question`, { body: {} })).code, 403, 'nur Schüler fragen');
    const lv = await teacher(`/api/sheets/${dsT.id}/live`);
    const lo = lv.students.find((x) => x.copyId === oz.copyId);
    assert.ok(lo.online && lo.question?.text === 'Aufgabe 3?');
    assert.ok(lv.students.find((x) => x.name === 'Mehmet Yılmaz').online === false);
    assert.equal((await olena(`/api/sheets/${dsT.id}/live`)).code, 403);
    const hq = await teacher('/api/home');
    assert.equal(hq.cockpit.questions[0].name, 'Özge Şahin');
    assert.equal((await teacher('/api/questions'))._data?.items?.length ?? (await teacher('/api/questions')).items.length, 1);
    await teacher(`/api/questions/${lo.question.id}/resolve`, { body: {} });
    assert.equal((await oezge(`/api/copies/${oz.copyId}/presence`, { body: { page: 0 } })).question, null, 'Schüler erfährt: erledigt');
    assert.equal((await teacher(`/api/sheets/${dsT.id}/live`)).students.find((x) => x.copyId === oz.copyId).question, null);
    step('Live-Blick und Frage-Knopf: online, Seite, Frage, erledigt');

    // ---------- Gescannte Seite: Texterkennung und Suche ----------
    const hasTess = (() => { try { require('child_process').execFileSync('tesseract', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
    const scanImg = await oezge('/api/images?ocr=1', { bin: fs.readFileSync(path.join(__dirname, 'scan-test.jpg')), type: 'image/jpeg' });
    assert.ok(scanImg.id);
    const sb = await oezge(`/api/classes/${cls.id}/boards`, { body: { title: 'Scan Hausaufgabe', template: 'blanko' } });
    await oezge(`/api/boards/${sb.id}/ops`, { body: { pageCount: 1, ops: [{ id: 'scan1', page: 0, kind: 'i', data: { src: scanImg.id, x: 0, y: 0, w: 595, h: 842 } }] } });
    if (hasTess) {
      let ot = null;
      for (let k = 0; k < 60; k++) {
        ot = await oezge(`/api/images/${scanImg.id}/text`);
        if (ot.status !== 'wartet') break;
        await new Promise((r) => setTimeout(r, 500));
      }
      assert.equal(ot.status, 'fertig');
      assert.ok(/Partitionierung/.test(ot.text), 'Text erkannt');
      const sr = await oezge('/api/search?q=vorteile gpt');
      assert.ok(sr.results.some((r) => r.type === 'seite' && r.title === 'Scan Hausaufgabe' && r.hits.length), 'gescannte Seite in der Suche');
      assert.ok(!(await olena('/api/search?q=vorteile gpt')).results.some((r) => r.title === 'Scan Hausaufgabe'), 'private Seite nur für Özge');
      step('Gescannte Seite: Text erkannt (Tesseract), in der Suche zu finden');
    } else step('Gescannte Seite: hochgeladen (Tesseract fehlt hier, Texterkennung übersprungen)');

    // ---------- Blitzumfrage, Timer, Gruppen ----------
    assert.equal((await olena(`/api/classes/${cls.id}/poll`, { body: { question: 'x' } })).code, 403);
    assert.equal((await teacher(`/api/classes/${cls.id}/poll`, { body: { kind: 'auswahl', question: 'Welche Maske?', options: ['/24'] } })).code, 400);
    const pl = await teacher(`/api/classes/${cls.id}/poll`, { body: { kind: 'auswahl', question: 'Welche Maske für 50 Hosts?', options: ['/24', '/26', '/27'] } });
    assert.ok(pl.id);
    const ps = (await olena(`/api/classes/${cls.id}/poll`)).poll;
    assert.equal(ps.dabei, false);
    assert.equal(ps.counts, undefined, 'Ergebnis für Schüler erst nach Freigabe');
    await olena(`/api/polls/${pl.id}/vote`, { body: { answer: 1 } });
    await mehmet(`/api/polls/${pl.id}/vote`, { body: { answer: 1 } });
    assert.equal((await oezge(`/api/polls/${pl.id}/vote`, { body: { answer: 7 } })).code, 400);
    await oezge(`/api/polls/${pl.id}/vote`, { body: { answer: 2 } });
    assert.equal((await oezge(`/api/polls/${pl.id}/vote`, { body: { answer: 0 } })).code, 409, 'nur eine Stimme');
    assert.equal((await oezge(`/api/classes/${cls.id}/poll`)).poll.dabei, true);
    assert.equal((await teacher(`/api/polls/${pl.id}/vote`, { body: { answer: 0 } })).code, 403);
    const pt = (await teacher(`/api/classes/${cls.id}/poll`)).poll;
    assert.deepEqual(pt.counts, [0, 2, 1], 'eine Stimme je Schüler');
    assert.equal(pt.voted, 3);
    await teacher(`/api/polls/${pl.id}/show`, { body: {} });
    assert.deepEqual((await olena(`/api/classes/${cls.id}/poll`)).poll.counts, [0, 2, 1]);
    await teacher(`/api/polls/${pl.id}/close`, { body: {} });
    assert.equal((await mehmet(`/api/polls/${pl.id}/vote`, { body: { answer: 0 } })).code, 409);
    const pw = await teacher(`/api/classes/${cls.id}/poll`, { body: { kind: 'wort', question: 'Ein Wort zu DHCP?' } });
    await olena(`/api/polls/${pw.id}/vote`, { body: { answer: 'Automatisch' } });
    await mehmet(`/api/polls/${pw.id}/vote`, { body: { answer: 'automatisch ' } });
    await oezge(`/api/polls/${pw.id}/vote`, { body: { answer: 'Server' } });
    assert.deepEqual((await teacher(`/api/classes/${cls.id}/poll`)).poll.words[0], { w: 'automatisch', n: 2 });
    await teacher(`/api/polls/${pw.id}/close`, { body: { hide: true } });
    // Timer
    assert.equal((await teacher(`/api/classes/${cls.id}/timer`, { body: { seconds: 2 } })).code, 400);
    const tm = await teacher(`/api/classes/${cls.id}/timer`, { body: { seconds: 600, label: 'Einzelarbeit' } });
    assert.equal(tm.timer.total, 600);
    assert.equal((await olena(`/api/classes/${cls.id}/timer`)).timer.label, 'Einzelarbeit');
    assert.equal((await olena(`/api/classes/${cls.id}/timer/stop`, { body: {} })).code, 403);
    const tp = await teacher(`/api/classes/${cls.id}/timer/pause`, { body: {} });
    assert.ok(tp.timer.pausedLeft > 590000);
    assert.ok((await teacher(`/api/classes/${cls.id}/timer/plus`, { body: { seconds: 60 } })).timer.pausedLeft > 650000);
    assert.ok(Math.abs((await teacher(`/api/classes/${cls.id}/timer/minus`, { body: { seconds: 300 } })).timer.pausedLeft - 360000) < 5000, 'Zeit abziehen');
    assert.equal((await teacher(`/api/classes/${cls.id}/timer/minus`, { body: { seconds: 3600 } })).timer.pausedLeft, 60000, 'nie unter eine Minute');
    assert.equal((await teacher(`/api/classes/${cls.id}/timer/minus`, { body: { seconds: 60 } })).code, 409);
    assert.equal((await teacher(`/api/classes/${cls.id}/timer/weiter`, { body: {} })).timer.pausedLeft, null);
    await teacher(`/api/classes/${cls.id}/timer/stop`, { body: {} });
    assert.equal((await olena(`/api/classes/${cls.id}/timer`)).timer, null);
    // Gruppenseiten
    const gr = await teacher(`/api/classes/${cls.id}/gruppen`, { body: { title: 'Subnetting', groups: [{ name: 'Gruppe 1', members: [(await olena('/api/me')).user.id, (await mehmet('/api/me')).user.id] }, { name: 'Gruppe 2', members: [(await oezge('/api/me')).user.id] }] } });
    assert.equal(gr.boards.length, 2);
    assert.equal((await olena(`/api/boards/${gr.boards[0]}`)).can, 'edit');
    assert.equal((await oezge(`/api/boards/${gr.boards[0]}`)).code, 403, 'andere Gruppe nicht');
    assert.ok((await oezge(`/api/classes/${cls.id}/boards`)).boards.some((b) => b.id === gr.boards[1]));
    step('Blitzumfrage (Auswahl, Wortwolke, anonym), Timer (anhalten, verlängern), Gruppenseiten');

    // ---------- Aufträge ----------
    {
      const A = require('../src/auftrag-regeln');
      assert.deepEqual([4, 7, 23, 25].map((n) => A.groupCount(n, 'size', 3)), [2, 3, 8, 9]);
      assert.deepEqual([5, 25].map((n) => A.groupCount(n, 'size', 2)), [2, 12], 'niemand allein');
      const jf = path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '_Auftrag Dateisysteme.txt');
      fs.writeFileSync(jf, 'titel: Dateisysteme\nblatt: 01_Dateisysteme.pdf\ngruppen: 2\n[Ticket A]\nvon: Luigi\nbetreff: USB-Stick\ntext: Hallo!\n  Der Stick geht nicht.\nsoll: Stick geht\nlehrer: GEHEIM-A\n[Ticket B]\nvon: Peach\ntext: Platte voll\n[Planung]\nminuten: 7\nfeld: Ursache | Vielleicht\n[Ausführung]\nlink: Böse | javascript:alert(1)\nlink: App | https://app.example.de/\n');
      await teacher('/api/sync', { body: {} });
      const U = async (c) => (await c('/api/me')).user.id;
      const [o, m, z] = [await U(olena), await U(mehmet), await U(oezge)];
      const L = `/api/classes/${cls.id}`;
      const ls = await teacher(`${L}/auftraege`);
      assert.equal(ls.templates.length, 1);
      assert.equal(ls.templates[0].tickets.length, 2);
      assert.deepEqual(ls.templates[0].folders, [{ key: '01_LF2 Betriebssysteme', title: 'LF2 Lokale Administration von Betriebssystemen' }], 'Ordnerbaum');
      assert.ok(!(await olena(`${L}/notebook`)).sections.some((s) => s.items.some((i) => /Auftrag/.test(i.title))), 'Ticketdatei ist kein Blatt');
      assert.equal((await olena(`${L}/anwesenheit`)).code, 403);
      const an = await teacher(`${L}/anwesenheit`);
      assert.ok(an.students.length >= 3 && an.students.every((s) => s.present) && an.students.find((s) => s.id === o).seen, 'zunächst alle da, heute gesehen');
      await teacher(`${L}/anwesenheit`, { method: 'PUT', body: { students: an.students.map((s) => ({ id: s.id, present: s.id !== z })) } });
      const dr = await teacher(`${L}/gruppen/auslosen`, { body: { mode: 'size', n: 2, tickets: 2 } });
      assert.ok(!dr.groups.some((g) => g.members.some((x) => x.id === z)), 'Abwesende nicht');
      assert.equal(dr.repeats, 1, 'Olena und Mehmet waren schon zusammen');
      const start = { templateId: ls.templates[0].id, groups: [{ ticket: 0, members: [{ id: o, role: 'Technik' }, { id: m, role: 'Protokoll' }] }] };
      assert.equal((await olena(`${L}/auftraege`, { body: start })).code, 403);
      let job = await teacher(`${L}/auftraege`, { body: start });
      assert.equal(job.groups.length, 1);
      assert.equal((await teacher(`${L}/auftraege`, { body: start })).code, 409, 'nur ein Auftrag gleichzeitig');
      const t0 = (await olena(`${L}/timer`)).timer;
      assert.match(t0.label, /Ticket/);
      assert.equal(t0.total, 120);
      const gid = job.groups[0].id, G = `/api/auftrag-gruppen/${gid}`;
      let v = await olena(G);
      assert.equal(v.ticket.text, 'Hallo!\nDer Stick geht nicht.');
      assert.ok(!JSON.stringify(v).includes('GEHEIM') && v.phases[3].links === undefined, 'keine Lösung, spätere Phasen verborgen');
      assert.ok(v.sheet.copyId);
      assert.equal((await oezge(G)).code, 404, 'fremde Gruppe');
      assert.equal((await olena(`${G}/feld`, { method: 'PUT', body: { key: '2.0', value: 'x' } })).code, 400, 'Planung noch gesperrt');
      job = await teacher(`/api/auftraege/${job.id}/phase`, { body: { phase: 2, timer: true } });
      assert.equal((await olena(`${L}/timer`)).timer.total, 420);
      assert.match((await olena(G)).phases[1].aufgaben[0], /^Wartet auf Anweisungen/);
      assert.equal((await olena(`${G}/tippt`, { body: { key: '2.0' } })).ok, true);
      assert.equal((await mehmet(`${G}/feld`, { method: 'PUT', body: { key: '2.0', value: 'M' } })).code, 409, 'Olena schreibt gerade');
      assert.equal((await mehmet(G)).typing['2.0'].id, o);
      assert.equal((await olena(`${G}/feld`, { method: 'PUT', body: { key: '2.0', value: 'Der Stick ist exFAT – Привіт', ende: true } })).ok, true);
      assert.equal((await mehmet(`${G}/feld`, { method: 'PUT', body: { key: '2.0', value: 'Der Stick ist exFAT – Привіт. ' + 'Langer Text. '.repeat(290) } })).ok, true);
      assert.equal((await teacher(`${G}/feld`, { method: 'PUT', body: { key: '2.0', value: 'T' } })).code, 403, 'Lehrkraft liest nur');
      // Nachzüglerin
      job = await teacher(`/api/auftraege/${job.id}/mitglied`, { body: { userId: z, group: 'klein' } });
      assert.equal(job.groups[0].members.length, 3);
      assert.equal(job.groups[0].members.find((x) => x.id === z).role, 'Präsentation');
      assert.equal((await oezge(`/api/boards/${job.groups[0].boardId}`)).can, 'edit');
      job = await teacher(`/api/auftraege/${job.id}/phase`, { body: { phase: 5 } });
      assert.deepEqual((await olena(G)).phases[3].links, [{ name: 'App', url: 'https://app.example.de/' }], 'nur http(s)-Links');
      assert.equal((await olena(`${G}/feld`, { method: 'PUT', body: { key: '4.soll0', value: 'vielleicht' } })).code, 400);
      assert.equal((await olena(`${G}/feld`, { method: 'PUT', body: { key: '4.soll0', value: 'ja' } })).ok, true);
      await teacher(`/api/auftraege/${job.id}/fertig`, { body: { done: true } });
      assert.equal((await olena(`${G}/feld`, { method: 'PUT', body: { key: '4.soll0', value: 'nein' } })).code, 409, 'abgeschlossen');
      assert.equal((await olena(`${L}/timer`)).timer, null);
      // Doku als PDF und im Heft-PDF; Seitenzahl im Inhaltsverzeichnis stimmt
      const doc = await olena(`${G}/doku.pdf`, { raw: true });
      assert.equal(doc.status, 200);
      const { PDFDocument } = require('pdf-lib');
      assert.ok((await PDFDocument.load(doc.buf)).getPageCount() >= 2, 'langer Text läuft auf die nächste Seite');
      fs.writeFileSync(path.join(tmp, 'auftrag-doku.pdf'), doc.buf);
      assert.equal((await olena(`${L}/heft.pdf`, { raw: true })).status, 200);
      // nachholen: allein, auch nach dem Ende
      const solo = await teacher(`/api/auftraege/${job.id}/mitglied`, { body: { userId: z, group: 'neu', ticket: 1 } });
      const sg = solo.groups.find((g) => g.makeup);
      assert.equal((await oezge(`/api/auftrag-gruppen/${sg.id}`)).ticket.von, 'Peach');
      assert.equal((await oezge(`/api/auftrag-gruppen/${sg.id}/feld`, { method: 'PUT', body: { key: '5.0', value: 'ja' } })).ok, true);
      assert.equal((await oezge(G)).code, 404, 'nicht mehr in der alten Gruppe');
      // Datei weg → nicht mehr angeboten, Auftrag bleibt
      fs.unlinkSync(jf);
      await teacher('/api/sync', { body: {} });
      const nach = await teacher(`${L}/auftraege`);
      assert.equal(nach.templates.length, 0);
      assert.equal(nach.old.length, 1);
      assert.equal((await teacher(`/api/auftraege/${job.id}`, { method: 'DELETE' })).ok, true);
      assert.equal((await olena(`/api/boards/${job.groups[0].boardId}`)).code, 404);
      step('Aufträge: Ticketdatei, Anwesenheit, Gruppen ohne Wiederholung, Phasen, gemeinsam schreiben, Nachzügler, Doku-PDF, Rechte');
    }

    // ---------- Lernstand ----------
    const lsT = await teacher(`/api/classes/${cls.id}/lernstand`);
    assert.ok(lsT.lernfelder.includes('LF2 Lokale Administration von Betriebssystemen'));
    const lsO = lsT.students.find((x) => x.name === 'Olena Kovalenko').lf['LF2 Lokale Administration von Betriebssystemen'];
    assert.ok(lsO.total >= 1 && lsO.done >= 1 && 'points' in lsO, JSON.stringify(lsO));
    const lsS = await olena(`/api/classes/${cls.id}/lernstand`);
    assert.equal(lsS.students.length, 1, 'Schüler sieht nur sich');
    assert.ok(lsS.avg['LF2 Lokale Administration von Betriebssystemen']);
    step('Lernstand je Lernfeld (Punkte, Abgaben, Lernkarten; Schüler nur sich und den Durchschnitt)');
  }

  // ---------- Selbstkontrolle ----------
  const nbO = await olena(`/api/classes/${cls.id}/notebook`);
  const skItem = nbO.sections[0].items.find((i) => i.title === 'Selbstkontrolle Dateisysteme');
  const sk = await olena(`/api/copies/${skItem.copyId}`);
  assert.equal(sk.fields.length, 9);
  assert.ok(sk.fields.every((f) => f.solution === undefined && f.alternatives === undefined && f.expected === undefined), 'Lösungen vor Abgabe versteckt');
  const byType = (t) => sk.fields.filter((f) => f.type === t);
  const [f1, f2, f3, f4] = byType('text').concat(byType('zahl')).sort((a, b) => a.y - b.y);
  const checks = byType('check').sort((a, b) => a.y - b.y);
  const answers = {
    [f1.id]: '  ntfs ', // richtig (Groß/klein, Leerzeichen egal)
    [f2.id]: 'HFS+', // falsch
    [f3.id]: '4,0 GiB', // richtig (Zahl mit Einheit)
    [f4.id]: 'exFAT', // richtig
    [checks[0].id]: true, // ext4 richtig
    [checks[1].id]: true, // FAT32 falsch angekreuzt
    [checks[2].id]: true, // NTFS richtig
    // exFAT leer → richtig
    [byType('frei')[0].id]: 'Protokoll vor dem Schreiben',
  };
  {
    // Selbstkorrektur vor der Abgabe: jeder Durchgang wird gespeichert
    const U = `/api/copies/${skItem.copyId}`;
    const put = (an) => olena(`${U}/layer/student`, { method: 'PUT', body: { data: { pages: [{ strokes: [], texts: [] }], answers: an } } });
    const home = async () => (await olena('/api/home')).classes.find((c) => c.id === cls.id).done;
    assert.ok(sk.selfCheck && !sk.mustSubmit && !sk.runs.length, 'Normalfall: Selbstkorrektur an, Abgabepflicht aus');
    assert.equal((await olena(`${U}/loesung`, { body: {} })).code, 409, 'Lösung erst nach einer Kontrolle');
    assert.equal((await teacher(`${U}/kontrolle`, { body: {} })).code, 403);
    const done0 = await home();
    const c1 = await olena(`${U}/kontrolle`, { body: {} });
    assert.ok(c1.fresh && c1.runs.length === 1 && c1.runs[0].filled === 0, 'leerer Durchgang gespeichert');
    assert.equal(await home(), done0, 'leer kontrolliert ist nicht erledigt');
    assert.equal((await olena(`${U}/kontrolle`, { body: {} })).fresh, false, 'ohne Änderung kein neuer Durchgang');
    await put({ [f1.id]: 'NTFS', [f2.id]: 'falsch', [f3.id]: '4' });
    const c2 = await olena(`${U}/kontrolle`, { body: {} });
    assert.equal(c2.runs.length, 2);
    assert.ok(c2.results[f1.id] === true && c2.results[f2.id] === false);
    assert.equal(await home(), done0 + 1, 'kontrolliert = erledigt');
    let v = await olena(U);
    assert.ok(v.status === 'begonnen' && v.score === c2.score && v.fields.every((f) => f.solution === undefined), 'Lösungen bleiben versteckt');
    await put({ [f1.id]: 'NTFS', [f2.id]: 'anders', [f3.id]: '4' });
    v = await olena(U);
    assert.ok(v.results[f1.id] === true && !(f2.id in v.results), 'geändertes Feld ohne Häkchen');
    assert.ok((await olena(`${U}/loesung`, { body: {} })).fields.some((f) => f.solution));
    await put({ ...answers, [checks[1].id]: false });
    const c3 = await olena(`${U}/kontrolle`, { body: {} });
    assert.ok(c3.runs[2].afterSolution && c3.score > c2.score);
    const cell = (await teacher(`/api/classes/${cls.id}/matrix`)).cells.find((c) => c.id === skItem.copyId);
    assert.equal(cell.runs.length, 3);
    const ls = (await teacher(`/api/classes/${cls.id}/lernstand`)).students.find((x) => x.name === 'Olena Kovalenko');
    const lsMax = Object.values(ls.lf).reduce((n, x) => n + x.score, 0);
    assert.ok(lsMax < c3.score + 100 && ls, 'Lernstand rechnet');
    const R = `/api/sheets/${skItem.id}/abgabe`;
    assert.equal((await olena(R, { method: 'PUT', body: { mustSubmit: true } })).code, 403);
    const r1 = await teacher(R, { method: 'PUT', body: { mustSubmit: true } });
    assert.ok(r1.mustSubmit && r1.selfCheck);
    assert.equal(await home(), done0, 'mit Abgabepflicht erst nach der Abgabe erledigt');
    await teacher(R, { method: 'PUT', body: { selfCheck: false, mustSubmit: false } });
    assert.equal((await olena(`${U}/kontrolle`, { body: {} })).code, 403, 'Selbstkorrektur abgeschaltet');
    v = await olena(U);
    assert.ok(!v.selfCheck && v.fields.every((f) => f.solution === undefined));
    await teacher(R, { method: 'PUT', body: { selfCheck: true } });
    step('Selbstkorrektur: Durchgänge mit Punkten, Lösung erst danach und gekennzeichnet, Abgabepflicht');
  }
  await olena(`/api/copies/${skItem.copyId}/layer/student`, { method: 'PUT', body: { data: { pages: [{ strokes: [], texts: [] }], answers } } });
  const sub = await olena(`/api/copies/${skItem.copyId}/submit`, { body: {} });
  assert.equal(sub.maxScore, 8);
  assert.equal(sub.score, 6);
  const skAfter = await olena(`/api/copies/${skItem.copyId}`);
  assert.equal(skAfter.results[f2.id], false);
  assert.equal(skAfter.results[f1.id], true);
  assert.ok(skAfter.fields.every((f) => f.solution !== undefined), 'Lösung nach Abgabe sichtbar');
  const m2 = await teacher(`/api/classes/${cls.id}/matrix`);
  assert.equal(m2.cells.find((c) => c.id === skItem.copyId).score, 6);
  const skPdf = await olena(`/api/copies/${skItem.copyId}/export.pdf`, { raw: true });
  fs.writeFileSync(path.join(tmp, 'selbstkontrolle.pdf'), skPdf.buf);
  step('Selbstkontrolle: Lösungen versteckt, Auswertung 6/8 nach Abgabe');

  // ---------- Webapp ----------
  const heftConnect = require('../integration/heft-connect');
  const apps = await admin('/api/webapps');
  const demo = apps._data.find((a) => a.key === 'demo');
  const waItem = nbO.sections[0].items.find((i) => i.kind === 'webapp');
  const launch = await olena(`/api/copies/${waItem.copyId}/launch`);
  const token = new URL(launch.url, BASE).searchParams.get('heft_token');
  const claims = heftConnect.verifyToken(token, demo.secret);
  assert.equal(claims.name, 'Olena');
  assert.equal(claims.cls, 'TAI11');
  assert.equal(heftConnect.verifyToken(token, 'falsches-secret'), null);
  const badSig = await fetch(BASE + '/api/webapp/result', { method: 'POST', headers: { 'X-Heft-Signature': 'sha256=00' }, body: JSON.stringify({ token, score: 99, done: true }) });
  assert.equal(badSig.status, 401);
  await heftConnect.sendResult(token, { score: 2, maxScore: 4, done: false }, demo.secret);
  await heftConnect.sendResult(token, { score: 4, maxScore: 4, done: true, details: [1, 2] }, demo.secret);
  await heftConnect.sendResult(token, { score: 1, maxScore: 4, done: true }, demo.secret); // schlechter → bleibt 4
  const wa = await olena(`/api/copies/${waItem.copyId}`);
  assert.equal(wa.status, 'abgegeben');
  assert.equal(wa.score, 4);
  const tLaunch = await teacher(`/api/copies/${waItem.copyId}/launch`);
  const tToken = new URL(tLaunch.url, BASE).searchParams.get('heft_token');
  assert.equal(heftConnect.verifyToken(tToken, demo.secret).role, 'teacher');
  assert.deepEqual(await heftConnect.sendResult(tToken, { score: 0, done: true }, demo.secret), { ignored: true });
  assert.equal((await olena(`/api/copies/${waItem.copyId}`)).score, 4);
  // Schüler darf keine Webapps registrieren, Lehrkraft sieht kein Secret
  assert.equal((await olena('/api/webapps', { body: { key: 'x', name: 'x', baseUrl: 'https://x.de/' } })).code, 403);
  assert.ok((await teacher('/api/webapps'))._data.every((a) => a.secret === undefined));
  step('Webapp: Token, signiertes Ergebnis (bestes zählt), Lehrer-Vorschau zählt nicht');

  // Neue Version: Olenas Kopie hat Einträge → Hinweis; Mehmets unberührte Kopie → automatisch neu
  const f = path.join(material, 'TAI11/01_LF2 Betriebssysteme/01_Dateisysteme.pdf');
  const doc = await PDFDocument.load(fs.readFileSync(f));
  doc.addPage([595.28, 841.89]);
  fs.writeFileSync(f, await doc.save());
  const s2 = await teacher('/api/sync', { body: {} });
  assert.equal(s2.aktualisiert, 1);
  const oCopy = await olena(`/api/copies/${copyId}`);
  assert.equal(oCopy.updateAvailable, true);
  assert.equal(oCopy.pages.length, 1);
  const mNb = await mehmet(`/api/classes/${cls.id}/notebook`);
  const mCopy = await mehmet(`/api/copies/${mNb.sections[0].items[0].copyId}`);
  assert.equal(mCopy.pages.length, 2);
  assert.equal(mCopy.updateAvailable, false);
  await olena(`/api/copies/${copyId}/accept-update`, { body: {} });
  assert.equal((await olena(`/api/copies/${copyId}`)).pages.length, 2);
  step('Neue Version: Hinweis bzw. automatische Übernahme');

  // Kollegin hinzufügen
  const anna = client();
  await anna('/api/login', { body: { username: t2.username, password: t2.password } });
  assert.equal((await anna(`/api/classes/${cls.id}/matrix`)).code, 403);
  await teacher(`/api/classes/${cls.id}/lehrkraefte/${t2.id}`, { method: 'PUT', body: { faecher: ['*'] } });
  assert.equal((await anna(`/api/classes/${cls.id}/matrix`)).code, 200);
  step('Gemeinsame Klasse mit Kollegin');

  // ---------- Gemeinsame Seiten ----------
  const ob = await olena(`/api/classes/${cls.id}/boards`, { body: { title: 'Projektplan', template: 'kariert' } });
  assert.ok(ob.id);
  const r1 = await olena(`/api/boards/${ob.id}/ops`, { body: { ops: [{ id: 'a1', page: 0, kind: 's', data: { c: '#000', w: 2, a: 1, pts: [10, 10, 50, 50] } }], pageCount: 1 } });
  assert.equal(r1.rev, 1);
  assert.equal((await mehmet(`/api/boards/${ob.id}`)).code, 403);
  await olena(`/api/boards/${ob.id}/shares`, { method: 'PUT', body: { shareClass: false, userIds: [ (await teacher(`/api/classes/${cls.id}/members`))._data.find((m) => m.username === st.created[1].username).id ] } });
  const mb = await mehmet(`/api/boards/${ob.id}`);
  assert.equal(mb.layer.pages[0].strokes.length, 1);
  assert.equal(mb.role, 'member');
  await mehmet(`/api/boards/${ob.id}/ops`, { body: { ops: [{ id: 'b1', page: 0, kind: 't', data: { x: 20, y: 80, s: 12, c: '#1f5fd1', t: 'Ich mache Teil 2' } }, { id: 'a1', page: 0, kind: 's', deleted: true }] } });
  const ch = await olena(`/api/boards/${ob.id}/changes?since=1`);
  assert.equal(ch.rev, 2);
  assert.deepEqual(ch.items.map((i) => [i.id, i.deleted]).sort(), [['a1', true], ['b1', false]]);
  assert.equal((await mehmet(`/api/boards/${ob.id}/shares`, { method: 'PUT', body: { shareClass: true } })).code, 403);
  const tb = await teacher(`/api/classes/${cls.id}/boards`);
  assert.ok(tb.boards.some((b) => b.id === ob.id && b.shares.length === 1));
  // Sperre
  await teacher(`/api/classes/${cls.id}/sharing`, { method: 'PUT', body: { locked: true } });
  assert.equal((await mehmet(`/api/boards/${ob.id}`)).code, 403);
  assert.equal((await olena(`/api/boards/${ob.id}`)).code, 200);
  await teacher(`/api/classes/${cls.id}/sharing`, { method: 'PUT', body: { locked: false } });
  assert.equal((await mehmet(`/api/boards/${ob.id}`)).code, 200);
  // Zusammenarbeitsbereich mit Arbeitsblatt
  const libItem = nbT.sections.find((x) => x.area === 'bibliothek').items.find((i) => i.kind === 'pdf');
  const ab = await teacher(`/api/classes/${cls.id}/boards`, { body: { inArea: true, sheetId: libItem.id } });
  const ma = await mehmet(`/api/boards/${ab.id}`);
  assert.ok(ma.pdfUrl && ma.inArea);
  await mehmet(`/api/boards/${ab.id}/ops`, { body: { ops: [{ id: 'c1', page: 0, kind: 's', data: { c: '#000', w: 2, a: 1, pts: [100, 100, 200, 120] } }] } });
  const bpdf = await olena(`/api/boards/${ab.id}/export.pdf`, { raw: true });
  assert.equal(bpdf.buf.subarray(0, 4).toString(), '%PDF');
  const heft2 = await PDFDocument.load((await olena(`/api/classes/${cls.id}/heft.pdf`, { raw: true })).buf);
  assert.ok(heft2.getPageCount() >= 9, 'Heft enthält gemeinsame Seiten');
  assert.equal((await mehmet(`/api/boards/${ob.id}`, { method: 'DELETE' })).code, 403);
  step('Gemeinsame Seiten: teilen, gemeinsam schreiben, Sperre, Zusammenarbeitsbereich, Export');

  // Bilder: hochladen, auf Seite legen, im Export
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
  const up = await olena('/api/images', { bin: png, type: 'image/png' });
  assert.match(up.id, /^[a-f0-9]{32}\.png$/);
  assert.equal((await olena('/api/images', { bin: Buffer.from('kein bild hier'), type: 'image/png' })).code, 400);
  assert.equal((await olena(`/api/images/${up.id}`, { raw: true })).status, 200);
  assert.equal((await client()(`/api/images/${up.id}`, { raw: true })).status, 401);
  await mehmet(`/api/boards/${ab.id}/ops`, { body: { ops: [{ id: 'img1', page: 0, kind: 'i', data: { src: up.id, x: 300, y: 400, w: 120, h: 120 } }] } });
  assert.equal((await olena(`/api/boards/${ab.id}`)).layer.pages[0].images.length, 1);
  const bpdf2 = await olena(`/api/boards/${ab.id}/export.pdf`, { raw: true });
  assert.ok(bpdf2.buf.includes(Buffer.from('/Subtype /Image')), 'Bild im PDF');
  step('Bilder: Upload, auf gemeinsamer Seite, im PDF-Export');

  // Lehrerklasse: alle Lehrkräfte automatisch Teilnehmende
  const lk = await admin('/api/classes', { body: { name: 'Lehrer' } });
  const lkList = await teacher('/api/classes');
  const lkEntry = lkList._data.find((c) => c.id === lk.id);
  assert.ok(lkEntry && lkEntry.myRole === 'student', 'Lehrkraft ist Teilnehmende der Lehrerklasse');
  assert.equal((await teacher(`/api/classes/${lk.id}/notebook`)).teacher, false);
  assert.equal((await teacher(`/api/classes/${lk.id}/matrix`)).code, 403);
  assert.ok((await admin(`/api/classes/${lk.id}/members`))._data.some((m) => m.role === 'student'));
  const lkb = await teacher(`/api/classes/${lk.id}/boards`, { body: { inArea: true, title: 'Ideen SchiLF' } });
  assert.ok(lkb.id);
  step('Lehrerklasse: Lehrkräfte automatisch aufgenommen, gemeinsamer Bereich');

  // Parallelklasse: Ordner TAI11 gilt auch für TAI11B
  const clsB = await teacher('/api/classes', { body: { name: 'TAI11B' } });
  await teacher(`/api/classes/${clsB.id}/students`, { body: { names: 'Bohdan Shevchenko' } });
  await teacher('/api/sync', { body: {} });
  const nbB = await teacher(`/api/classes/${clsB.id}/notebook`);
  const libB = nbB.sections.find((s) => s.area === 'bibliothek');
  assert.equal(libB.items.length, 4, serverLog);
  assert.ok(libB.items[0].path.endsWith('→ TAI11B'));
  const nbA = await teacher(`/api/classes/${cls.id}/notebook`);
  assert.equal(nbA.sections.find((s) => s.area === 'bibliothek').items.length, 4);
  const { hideSecrets } = require('../src/sync');
  assert.equal(hideSecrets('https://github_pat_ABC123@github.com/x.git'), 'https://***@github.com/x.git');
  step('Parallelklasse TAI11B bekommt das Material aus TAI11; Token wird nie angezeigt');

  const annaRow = (await admin('/api/teachers'))._data.find((x) => x.username === t2.username);
  const reset = await admin(`/api/users/${annaRow.id}/reset-password`, { body: {} });
  const anna2 = client();
  assert.equal((await anna2('/api/login', { body: { username: t2.username, password: reset.password } })).code, 200);
  assert.equal((await anna2('/api/login', { body: { username: t2.username, password: t2.password } })).code, 401);
  assert.equal((await teacher(`/api/users/${annaRow.id}/reset-password`, { body: {} })).code, 403);
  step('Admin setzt Lehrer-Passwort zurück (Lehrkräfte untereinander nicht)');

  const hook = await fetch(BASE + '/api/webhook', { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=falsch' }, body: '{}' });
  assert.equal(hook.status, 401);
  const crypto = require('crypto');
  const body = '{"ref":"refs/heads/main"}';
  const sig = 'sha256=' + crypto.createHmac('sha256', 'geheim').update(body).digest('hex');
  const hook2 = await fetch(BASE + '/api/webhook', { method: 'POST', headers: { 'x-hub-signature-256': sig, 'content-type': 'application/json' }, body });
  assert.equal(hook2.status, 200);
  step('Webhook prüft die Signatur');

  // Unterordner beliebig tief
  const deep = path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '03 Vertiefung', '01_Extra');
  fs.mkdirSync(deep, { recursive: true });
  fs.copyFileSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '01_Dateisysteme.pdf'), path.join(deep, '05_Mehr Dateisysteme.pdf'));
  await teacher('/api/sync', { body: {} });
      await kreuze(teacher, cls.id);
  const nbDeep = await olena(`/api/classes/${cls.id}/notebook`);
  const secDeep = nbDeep.sections.find((x) => x.title === 'LF2 Lokale Administration von Betriebssystemen › Vertiefung › Extra');
  assert.ok(secDeep && secDeep.items.length === 1, 'Unterordner wird eigener Abschnitt');
  step('Unterordner: eigener Abschnitt „LF2 Lokale Administration von Betriebssystemen › Vertiefung › Extra“');

  // Downloads: unbekannte Dateitypen und alles im Ordner „Downloads“
  const dl = path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '04_Downloads');
  fs.mkdirSync(dl, { recursive: true });
  fs.writeFileSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '06_Übung VLAN.pkt'), Buffer.from('PKT-INHALT'));
  fs.copyFileSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '02_Partitionierung.pdf'), path.join(dl, 'Vorlage.pdf'));
  fs.writeFileSync(path.join(dl, 'README.md'), '# ignoriert');
  await teacher('/api/sync', { body: {} });
      await kreuze(teacher, cls.id);
  const nbDl = await olena(`/api/classes/${cls.id}/notebook`);
  const files = nbDl.sections.flatMap((x) => x.items).filter((i) => i.kind === 'file');
  assert.deepEqual(files.map((f) => f.title).sort(), ['Vorlage', 'Übung VLAN']);
  const pkt = files.find((f) => f.title === 'Übung VLAN');
  const got = await olena(`/api/copies/${pkt.copyId}/download`, { raw: true });
  assert.equal(got.buf.toString(), 'PKT-INHALT');
  assert.equal((await olena(`/api/copies/${pkt.copyId}`)).status, 'begonnen');
  assert.equal((await mehmet(`/api/copies/${pkt.copyId}/download`, { raw: true })).status, 404);
  const tFile = (await teacher(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).find((i) => i.title === 'Übung VLAN');
  assert.equal((await teacher(`/api/sheets/${tFile.id}/download`, { raw: true })).buf.toString(), 'PKT-INHALT');
  const heftDl = await PDFDocument.load((await olena(`/api/classes/${cls.id}/heft.pdf`, { raw: true })).buf);
  assert.ok(heftDl.getPageCount() > 0);
  const again = await teacher('/api/sync', { body: {} });
  assert.equal(again.aktualisiert, 0, 'unveränderte Downloads werden nicht neu eingelesen');
  step('Downloads: .pkt und Ordner „Downloads“, Status beim Herunterladen, nicht im Heft-PDF');

  // „_“ vorne: Datei oder Ordner kommt nicht ins Lernportfolio; war sie schon drin, wird sie ausgeblendet
  {
    const lf2 = path.join(material, 'TAI11', '01_LF2 Betriebssysteme');
    const pdfSrc = path.join(lf2, '02_Partitionierung.pdf');
    fs.copyFileSync(pdfSrc, path.join(lf2, '_Entwurf Speicher.pdf'));
    fs.mkdirSync(path.join(lf2, '_alt'), { recursive: true });
    fs.copyFileSync(pdfSrc, path.join(lf2, '_alt', 'Altes Blatt.pdf'));
    fs.copyFileSync(pdfSrc, path.join(lf2, '07_Bald privat.pdf'));
    fs.writeFileSync(path.join(lf2, '_08_Lernkarten Versteckt.csv'), 'Vorderseite;Rückseite\nRAM;Arbeitsspeicher\nROM;Festwertspeicher\n');
    await teacher('/api/sync', { body: {} });
    // „_Lernkarten …“: Stapel im Reiter Lernkarten, aber nicht in der Übersicht (auch nicht als Download)
    const ldecks = (await olena(`/api/karten?classId=${cls.id}`)).decks;
    const hid = ldecks.find((x) => x.title === 'Lernkarten Versteckt');
    assert.ok(hid, '_Lernkarten-Stapel ist da (Titel ohne _ und ohne Ordnungsnummer)');
    assert.equal(hid.total, 2);
    for (const who of [olena, teacher]) {
      assert.ok(!(await who(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).some((i) => /Versteckt/.test(i.title)), 'nicht in der Übersicht');
    }
    const titles = async () => (await teacher(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).map((i) => i.title);
    let t = await titles();
    assert.ok(!t.some((x) => /Entwurf Speicher|Altes Blatt/.test(x)), '_ vorne wird übergangen');
    assert.ok(t.includes('Bald privat'));
    fs.renameSync(path.join(lf2, '07_Bald privat.pdf'), path.join(lf2, '_07_Bald privat.pdf'));
    await teacher('/api/sync', { body: {} });
    assert.ok(!(await olena(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).some((i) => i.title === 'Bald privat'), 'umbenannt mit _ → bei Schülern weg');
    for (const f of ['_Entwurf Speicher.pdf', '_07_Bald privat.pdf', '_08_Lernkarten Versteckt.csv']) fs.rmSync(path.join(lf2, f));
    fs.rmSync(path.join(lf2, '_alt'), { recursive: true });
    await teacher('/api/sync', { body: {} });
    step('„_“ vor Datei- oder Ordnernamen: nicht ins Lernportfolio; „_Lernkarten …“ nur im Reiter Lernkarten');
  }

  // Reihenfolge alphanumerisch (2.4.3 vor 2.4.10) – im Lernportfolio und bei den Lernkarten, Lernkarten mit Ordnern
  {
    const lf2 = path.join(material, 'TAI11', '01_LF2 Betriebssysteme');
    const sub = path.join(lf2, '2.4 Speicher');
    fs.mkdirSync(sub, { recursive: true });
    const pdfSrc = path.join(lf2, '02_Partitionierung.pdf');
    fs.copyFileSync(pdfSrc, path.join(sub, '2.4.10 AB Zehn.pdf'));
    fs.copyFileSync(pdfSrc, path.join(sub, '2.4.3 AB Drei.pdf'));
    fs.writeFileSync(path.join(sub, '2.4.10 Lernkarten Zehn.csv'), 'Vorderseite;Rückseite\nA;B\n');
    fs.writeFileSync(path.join(sub, '2.4.3 Lernkarten Drei.csv'), 'Vorderseite;Rückseite\nA;B\n');
    await teacher('/api/sync', { body: {} });
    const sec = (await olena(`/api/classes/${cls.id}/notebook`)).sections.find((x) => x.folder === '01_LF2 Betriebssysteme/2.4 Speicher');
    assert.deepEqual(sec.items.filter((i) => i.kind === 'pdf').map((i) => i.title), ['2.4.3 AB Drei', '2.4.10 AB Zehn']);
    const kd = (await olena(`/api/karten?classId=${cls.id}`)).decks.filter((d) => d.kind === 'sheet' && d.folder.endsWith('2.4 Speicher'));
    assert.deepEqual(kd.map((d) => d.title), ['2.4.3 Lernkarten Drei', '2.4.10 Lernkarten Zehn']);
    assert.equal(kd[0].section, 'LF2 Lokale Administration von Betriebssystemen › 2.4 Speicher', 'Ordner für den Baum');
    fs.rmSync(sub, { recursive: true });
    await teacher('/api/sync', { body: {} });
    step('Alphanumerische Reihenfolge (2.4.3 vor 2.4.10), Lernkarten mit Ordnerbaum');
  }

  // HTML-Arbeitsblatt mit versteckten Lösungen (data-k Base64, data-solcb) + Lösungs-PDF für Lehrkräfte
  if (process.env.GOTENBERG_URL || require('child_process').spawnSync(process.env.CHROME_BIN || 'google-chrome', ['--version']).status === 0) {
    const hdir = path.join(material, 'TAI11', '07_LF6 Druck');
    fs.mkdirSync(hdir, { recursive: true });
    const k = (t) => Buffer.from(t, 'utf8').toString('base64');
    const pageCss = '.page{position:relative;width:210mm;height:297mm;padding:15mm;box-sizing:border-box;overflow:hidden}@page{size:A4;margin:0}body{margin:0}input.b{border:0;border-bottom:1px solid #000;width:30mm}textarea.ln{display:block;width:100%;height:24mm;line-height:8mm}';
    fs.writeFileSync(path.join(hdir, '01_Druck Arbeitsblatt.html'), `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${pageCss}</style></head><body>
      <section class="page"><p>Überdruck: <input class="b" data-k="${k('Überdruck (excedens = überschreitend)')}"></p>
      <p>Normal-Luftdruck: <input class="b" data-k="${k('1,013 bar')}"> Unterdruck: <input class="b" data-k="${k('−0,6 bar')}"></p>
      <label><input type="checkbox" data-solcb="1"> fährt aus</label> <label><input type="checkbox" data-solcb="0"> fährt ein</label></section>
      <section class="page"><textarea class="ln" data-k="${k('a) pabs = 3 bar\\nb) weil der Luftdruck sinkt')}"></textarea><p>Pa: <input class="b" data-k="${k('600 000')}"></p></section>
      <script type="application/json" id="inkdata"></script></body></html>`);
    fs.copyFileSync(path.join(tmp, 'blatt.pdf'), path.join(hdir, '01_Druck_Lösung.pdf'));
    await teacher('/api/sync', { body: {} });
      await kreuze(teacher, cls.id);
    const nbH = await olena(`/api/classes/${cls.id}/notebook`);
    const hItem = nbH.sections.flatMap((x) => x.items).find((i) => i.title === 'Druck Arbeitsblatt');
    assert.ok(hItem, 'HTML-Blatt im Heft');
    assert.ok(!nbH.sections.flatMap((x) => x.items).some((i) => /Lösung/.test(i.title)), 'Lösungs-PDF nicht bei Schülern');
    const tSec = (await teacher(`/api/classes/${cls.id}/notebook`)).sections.find((x) => x.items.some((i) => /Lösung/.test(i.title)));
    assert.ok(tSec && /Lehrerbereich/.test(tSec.title), `Lösung im Lehrerbereich (${tSec && tSec.title})`);
    const hc = await olena(`/api/copies/${hItem.copyId}`);
    assert.equal(hc.pages.length, 2);
    assert.equal(hc.fields.length, 7);
    assert.ok(hc.fields.every((f) => f.solution === undefined));
    const ta = hc.fields.find((f) => f.type === 'frei');
    assert.ok(ta.page === 1 && ta.lh > 20 && ta.h > 50, 'Schreibzeilen-Feld auf Seite 2');
    const byY = hc.fields.filter((f) => f.page === 0).sort((a, b) => a.y - b.y || a.x - b.x);
    assert.ok(byY.every((f) => f.x > 30 && f.x < 560 && f.y > 30 && f.y < 300), 'Felder liegen auf der Seite');
    const [hw, hz, hn] = byY.filter((f) => f.type !== 'check');
    const [c1, c2] = byY.filter((f) => f.type === 'check');
    const hAns = { [hw.id]: 'überdruck', [hz.id]: '1,013', [hn.id]: '-0,6 bar', [c1.id]: true, [c2.id]: false, [hc.fields.find((f) => f.type === 'zahl' && f.page === 1).id]: '600000' };
    // Früher als Download eingelesen (alte Version, Schüler hatte schon geladen): Kopie stellt sich selbst um
    {
      const sdb = new (require('better-sqlite3'))(path.join(tmp, 'data', 'heft.sqlite'));
      const vid = sdb.prepare("INSERT INTO versions (sheet_id, hash, git_commit, pdf_file, pages_json, fields_json, meta_json) VALUES (?, 'alt', '', 'alt.html', '[]', '[]', '{}')").run(hItem.id).lastInsertRowid;
      sdb.prepare("UPDATE copies SET version_id = ?, status = 'begonnen' WHERE id = ?").run(vid, hItem.copyId);
      sdb.close();
      assert.equal((await olena(`/api/copies/${hItem.copyId}/file.pdf`, { raw: true })).status, 200, 'PDF nach Umstellung von Download auf Blatt');
    }
    // eigenes Browserfenster: ohne Lösungen, Eingaben landen im Heft
    assert.ok(hItem.html, 'Notizbuch kennt das HTML-Fenster');
    const win = (await olena(`/api/copies/${hItem.copyId}/sheet.html`, { raw: true })).buf.toString();
    assert.ok(!/data-k=|data-solcb=/.test(win), 'keine Lösungen im Schülerfenster');
    assert.ok(win.includes('data-hf="f1"') && win.includes('heftbar'));
    assert.equal((await mehmet(`/api/copies/${hItem.copyId}/sheet.html`, { raw: true })).status, 404);
    const put = await olena(`/api/copies/${hItem.copyId}/html-state`, { method: 'PUT', body: { answers: hAns, extra: { x1: true }, ink: { 3: [[1, 2, 3, 4]] } } });
    assert.equal(put.status, 'begonnen');
    const win2 = (await olena(`/api/copies/${hItem.copyId}/sheet.html`, { raw: true })).buf.toString();
    assert.ok(win2.includes('value="1,013"') && /"3":\[\[1,2,3,4\]\]/.test(win2), 'Eingaben und Stift wiederhergestellt');
    assert.deepEqual((await olena(`/api/copies/${hItem.copyId}`)).layers.student.data.answers, hAns);
    const hSub = await olena(`/api/copies/${hItem.copyId}/submit`, { body: {} });
    assert.equal(hSub.maxScore, 6);
    assert.equal(hSub.score, 6);
    const win3 = (await olena(`/api/copies/${hItem.copyId}/sheet.html`, { raw: true })).buf.toString();
    assert.ok(/data-k=/.test(win3) && win3.includes('"editable":false') && win3.includes('"score":6'), 'nach Abgabe: Lösung und Punkte');
    assert.equal((await olena(`/api/copies/${hItem.copyId}/html-state`, { method: 'PUT', body: { answers: {} } })).code, 409);
    // Lösungsblätter zum Drucken (Lehrkraft)
    const hSheet = await teacher(`/api/sheets/${hItem.id}`);
    assert.ok(hSheet.solutionUrl && hSheet.htmlUrl);
    const solPdf = await teacher(hSheet.solutionUrl, { raw: true });
    assert.equal((await PDFDocument.load(solPdf.buf)).getPageCount(), 2);
    assert.equal((await olena(hSheet.solutionUrl, { raw: true })).status, 403);
    const pptSheet = await teacher(`/api/sheets/${skItem.id}`);
    const pptSol = await teacher(pptSheet.solutionUrl, { raw: true });
    assert.ok(pptSol.buf.slice(0, 4).toString() === '%PDF', 'PowerPoint-Lösungsblatt');
    step('HTML-Arbeitsblatt: eigenes Fenster ohne Lösungen, Speichern ins Heft, Auswertung 6/6, Lösungsblätter, Lösungs-PDF nur im Lehrerbereich');
  } else console.log('– HTML-Arbeitsblatt übersprungen (kein Chrome/Gotenberg)');

  // ---------- Links im PDF bleiben im Export anklickbar ----------
  {
    const ldir = path.join(material, 'TAI11', '08_Links');
    fs.mkdirSync(ldir, { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'links-test.pdf'), path.join(ldir, 'Linkliste.pdf'));
    await teacher('/api/sync', { body: {} });
      await kreuze(teacher, cls.id);
    const it = (await olena(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).find((i) => i.title === 'Linkliste');
    assert.ok(it, 'Linkliste im Heft');
    const ex = await olena(`/api/copies/${it.copyId}/export.pdf`, { raw: true });
    const doc = await PDFDocument.load(ex.buf);
    const { PDFName, PDFDict, PDFArray } = require('pdf-lib');
    const annots = doc.getPage(0).node.Annots();
    assert.ok(annots && annots.size() === 2, 'zwei Links auf Seite 1');
    const acts = annots.asArray().map((r) => doc.context.lookup(r).lookup(PDFName.of('A')));
    const uri = acts.find((a) => String(a.get(PDFName.of('S'))) === '/URI');
    assert.equal(uri.lookup(PDFName.of('URI')).decodeText(), 'https://www.example.org/');
    const go = acts.find((a) => String(a.get(PDFName.of('S'))) === '/GoTo');
    assert.equal(String(go.lookup(PDFName.of('D'), PDFArray).get(0)), String(doc.getPage(1).ref), 'Sprung auf Seite 2 des Exports');
    step('Links im PDF: im Export anklickbar (Internet und Sprung innerhalb des Blatts)');
  }

  // ---------- Offline: Abgleich über Revisionen, Versions-PDF, Vorab-Liste ----------
  {
    const it = (await olena(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).find((i) => i.title === 'Linkliste');
    const c0 = await olena(`/api/copies/${it.copyId}`);
    const rev0 = c0.layers.student.rev;
    const layerA = { pages: [{ strokes: [{ id: 'gA', c: '#000', w: 1, pts: [1, 1, 2, 2] }], texts: [], images: [] }], answers: {} };
    const ok1 = await olena(`/api/copies/${it.copyId}/layer/student`, { method: 'PUT', body: { data: layerA, baseRev: rev0 } });
    assert.equal(ok1.rev, rev0 + 1);
    // zweites Gerät mit altem Stand
    const conflict = await olena(`/api/copies/${it.copyId}/layer/student`, { method: 'PUT', body: { data: { pages: [] }, baseRev: rev0 } });
    assert.equal(conflict.code, 409);
    assert.ok(conflict.conflict && conflict.data.pages[0].strokes[0].id === 'gA' && conflict.rev === rev0 + 1);
    assert.equal((await olena(`/api/copies/${it.copyId}/layer/student`, { method: 'PUT', body: { data: { pages: [{ strokes: [], texts: [], images: [{ id: 'i', src: 'data:image/png;base64,AAAA', x: 0, y: 0, w: 1, h: 1 }] }] }, baseRev: rev0 + 1 } })).code, 400);
    assert.ok(/^\/api\/versions\/\d+\/file\.pdf$/.test(c0.pdfUrl), 'PDF über die Version');
    const vp = await olena(c0.pdfUrl, { raw: true });
    assert.equal(vp.status, 200);
    assert.equal(vp.buf.slice(0, 4).toString(), '%PDF');
    const list = await olena('/api/offline/list');
    assert.ok(list.urls.includes(`/api/copies/${it.copyId}`) && list.urls.includes(c0.pdfUrl) && list.urls.includes('/api/home'));
    const tl = await teacher('/api/offline/list');
    assert.ok(tl.urls.includes(`/api/classes/${cls.id}/notebook`));
    step('Offline-Abgleich: Revisionen mit Konflikt (409 + Serverstand), Versions-PDF, Vorab-Liste');
  }

  // ---------- Startseite: Termine, ToDos, Links, Pinnwand, Abgabetermine, Cockpit ----------
  {
    const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    assert.ok((await teacher('/api/termine', { body: { title: 'Kurzarbeit LF2', date: inDays(3), time: '08:00', classId: cls.id } })).id);
    assert.equal((await olena('/api/termine', { body: { title: 'Böse', date: inDays(3), classId: cls.id } })).code, 403);
    const own = await olena('/api/termine', { body: { title: 'Lernen', date: inDays(1) } });
    assert.equal((await mehmet(`/api/termine/${own.id}`, { method: 'DELETE' })).code, 404);
    assert.equal((await teacher(`/api/sheets/${skItem.id}/due`, { method: 'PUT', body: { date: inDays(2) } })).date, inDays(2));
    assert.equal((await olena(`/api/sheets/${skItem.id}/due`, { method: 'PUT', body: { date: inDays(2) } })).code, 403);
    const td = await olena('/api/todos', { body: { text: 'Aufgabe 12 nachrechnen' } });
    await olena(`/api/todos/${td.id}`, { method: 'PATCH', body: { done: true } });
    assert.equal((await mehmet(`/api/todos/${td.id}`, { method: 'PATCH', body: { done: false } })).code, 404);
    const ln = await teacher('/api/links', { body: { title: 'Live-Lab', url: 'lab.example.de', classId: cls.id } });
    assert.ok(ln.id);
    assert.equal((await teacher('/api/links', { body: { url: 'javascript:alert(1)' } })).code, 400);
    await teacher('/api/pins', { body: { text: 'Morgen Raum U20', classId: cls.id } });
    assert.equal((await olena('/api/pins', { body: { text: 'x', classId: cls.id } })).code, 403);
    const ho = await olena('/api/home');
    assert.ok(ho.termine.some((t) => t.title === 'Kurzarbeit LF2' && !t.canDelete));
    assert.ok(ho.termine.some((t) => t.title === 'Lernen' && t.own && t.canDelete));
    assert.ok(ho.termine.some((t) => t.kind === 'abgabe' && t.title === 'Selbstkontrolle Dateisysteme'), 'Abgabetermin als Termin');
    assert.ok(ho.todos.some((t) => t.done && t.text === 'Aufgabe 12 nachrechnen'));
    assert.ok(ho.links.some((l) => l.url === 'https://lab.example.de/' && !l.canDelete));
    assert.equal(ho.pins[0].text, 'Morgen Raum U20');
    assert.ok(ho.classes.find((c) => c.id === cls.id).total > 0);
    assert.ok(ho.last && ho.last.copyId, 'zuletzt bearbeitet');
    assert.equal(ho.cockpit, null);
    const nbDue = await olena(`/api/classes/${cls.id}/notebook`);
    assert.equal(nbDue.sections.flatMap((x) => x.items).find((i) => i.id === skItem.id).dueDate, inDays(2));
    const ht = await teacher('/api/home');
    assert.ok(ht.cockpit && Array.isArray(ht.cockpit.toCorrect) && ht.cockpit.toCorrectTotal >= 0);
    assert.ok(ht.termine.some((t) => t.kind === 'abgabe' && t.total > 0));
    {
      // neue Arbeitsblätter: Zieldatum = Ende des bayerischen Schuljahres (letzter Freitag bis 31. Juli)
      const now = new Date();
      const lastFri = (y) => { const d = new Date(Date.UTC(y, 6, 31)); while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
      const todayS = now.toISOString().slice(0, 10);
      const end = todayS <= lastFri(now.getFullYear()) ? lastFri(now.getFullYear()) : lastFri(now.getFullYear() + 1);
      const its = (await teacher(`/api/classes/${cls.id}/notebook`)).sections.filter((x) => x.area === 'bibliothek').flatMap((x) => x.items);
      const other = its.filter((i) => ['pdf', 'webapp'].includes(i.kind) && i.id !== skItem.id);
      assert.ok(other.length > 2 && other.every((i) => i.dueDate === end), `Zieldatum ${end} voreingestellt`);
      assert.ok(its.filter((i) => ['file', 'karten'].includes(i.kind)).every((i) => !i.dueDate), 'Downloads und Lernkarten ohne Zieldatum');
      // die vielen Blätter mit Schuljahresende stehen nicht bei den Terminen (erst 3 Wochen vorher)
      const daysLeft = (Date.parse(end) - Date.parse(todayS)) / 864e5;
      if (daysLeft > 21) assert.ok(!(await olena('/api/home')).termine.some((t) => t.kind === 'abgabe' && t.date === end), 'Schuljahresende nicht in den Terminen');
    }
    assert.equal((await mehmet('/api/home')).todos.length, 0);
    step('Startseite: Termine, ToDos, Links, Pinnwand, Abgabetermine, Lehrer-Cockpit, Rechte');

    // Countdown und Heute dran
    assert.equal(ho.countdown?.title, 'Kurzarbeit LF2');
    assert.equal(ho.countdown.days, 3);
    const ex2 = await olena('/api/termine', { body: { title: 'Wiederholung', date: inDays(1), exam: true } });
    assert.equal((await olena('/api/home')).countdown.title, 'Wiederholung', 'markierter Termin zählt als Prüfung');
    await olena(`/api/termine/${ex2.id}`, { method: 'DELETE' });
    await olena('/api/termine', { body: { title: 'Sportfest', date: inDays(0) } });
    assert.ok((await olena('/api/home')).heute.some((x) => x.kind === 'termin' && x.title === 'Sportfest'));
    step('Startseite: Countdown zur nächsten Prüfung, Heute dran');
  }

  // ---------- Benachrichtigungen (Testmodus: werden mitgeschrieben statt verschickt) ----------
  {
    const olenaId = (await olena('/api/me')).user.id;
    const mehmetId = (await mehmet('/api/me')).user.id;
    const sub = (n) => ({ subscription: { endpoint: `https://push.example.org/${n}`, keys: { p256dh: 'BPx', auth: 'au' } } });
    assert.ok((await olena('/api/push')).publicKey.length > 40);
    assert.equal((await olena('/api/push/subscribe', { body: { subscription: { endpoint: 'http://unsicher' } } })).code, 400);
    await olena('/api/push/subscribe', { body: sub('olena') });
    await mehmet('/api/push/subscribe', { body: sub('mehmet') });
    await mehmet('/api/push/prefs', { method: 'PUT', body: { pinnwand: false } });
    await teacher('/api/pins', { body: { text: 'Bitte Laptops laden', classId: cls.id } });
    await new Promise((r) => setTimeout(r, 200));
    let box = await olena('/api/push/_outbox');
    const outbox = () => box._data;
    assert.ok(outbox().some((m) => m.kind === 'pinnwand' && m.body === 'Bitte Laptops laden' && m.userId === olenaId), 'Pinnwand an Olena');
    assert.ok(!outbox().some((m) => m.kind === 'pinnwand' && m.userId === mehmetId), 'Mehmet hat Pinnwand abbestellt');
    await teacher(`/api/copies/${skItem.copyId}/corrected`, { body: {} });
    await new Promise((r) => setTimeout(r, 200));
    box = await olena('/api/push/_outbox');
    assert.ok(outbox().some((m) => m.kind === 'korrektur' && m.url === `/#/blatt/${skItem.copyId}`), 'Korrektur gemeldet');
    // Neues Blatt im Material
    fs.copyFileSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '02_Partitionierung.pdf'), path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '05_Neu im Repo.pdf'));
    await teacher('/api/sync', { body: {} });
    await new Promise((r) => setTimeout(r, 200));
    box = await olena('/api/push/_outbox');
    assert.ok(outbox().some((m) => m.kind === 'blatt' && /Neues Blatt in TAI11/.test(m.title) && m.body === 'Neu im Repo'), 'neues Blatt gemeldet');
    assert.ok((await olena('/api/home')).heute.some((x) => x.kind === 'neu' && x.title === 'Neu im Repo'), 'neues Blatt unter Heute dran');
    fs.rmSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '05_Neu im Repo.pdf'));
    await teacher('/api/sync', { body: {} });
    step('Benachrichtigungen: Abo, Einstellungen, Pinnwand, Korrektur, neues Blatt');

    // ---------- Rückmeldung am Blatt ----------
    assert.equal((await olena(`/api/copies/${skItem.copyId}/feedback`, { body: { kind: 'text', text: 'x' } })).code, 403, 'Schüler schreibt keine Rückmeldung');
    await teacher(`/api/copies/${skItem.copyId}/feedback`, { body: { kind: 'stamp', text: 'Super!' } });
    const fbT = await teacher(`/api/copies/${skItem.copyId}/feedback`, { body: { kind: 'text', text: 'Aufgabe 2: HFS+ gibt es unter Windows nicht.' } });
    assert.equal(fbT.items.length, 2);
    // Sprachnachricht (kurzes Stück WebM)
    const audio = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(400, 7)]);
    const au = await teacher(`/api/copies/${skItem.copyId}/feedback/audio?s=4.2`, { bin: audio, type: 'audio/webm' });
    assert.equal(au.items.length, 3);
    assert.equal((await teacher(`/api/copies/${skItem.copyId}/feedback/audio`, { bin: Buffer.from('kein audio'), type: 'text/plain' })).code, 400);
    const nbFb = await olena(`/api/classes/${cls.id}/notebook`);
    assert.equal(nbFb.sections.flatMap((x) => x.items).find((i) => i.copyId === skItem.copyId).feedbackNew, 3, 'Hinweis im Heft');
    assert.ok((await olena('/api/home')).heute.some((x) => x.kind === 'rueckmeldung' && x.n === 3));
    const fbS = await olena(`/api/copies/${skItem.copyId}/feedback`);
    assert.deepEqual(fbS.items.map((f) => f.kind), ['stamp', 'text', 'audio']);
    assert.equal(fbS.stamps, undefined);
    const aud = await olena(fbS.items[2].audioUrl, { raw: true });
    assert.equal(aud.status, 200);
    assert.ok(aud.buf.equals(audio));
    assert.equal((await mehmet(fbS.items[2].audioUrl, { raw: true })).status, 404, 'fremde Sprachnachricht nicht abrufbar');
    assert.equal((await olena(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items).find((i) => i.copyId === skItem.copyId).feedbackNew, 0, 'als gelesen markiert');
    assert.equal((await olena(`/api/feedback/${fbS.items[0].id}`, { method: 'DELETE' })).code, 403);
    assert.equal((await teacher(`/api/feedback/${fbS.items[0].id}`, { method: 'DELETE' })).items.length, 2);
    box = await olena('/api/push/_outbox');
    assert.ok(outbox().filter((m) => m.title === 'Neue Rückmeldung').length >= 3, 'Rückmeldung gemeldet');
    step('Rückmeldung am Blatt: Stempel, Kommentar, Sprachnachricht, gelesen, Rechte');

    // ---------- Suche ----------
    let found;
    for (let i = 0; i < 50; i++) {
      found = await olena('/api/search?q=primäre partitionen');
      if (found.results.length) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    const part = found.results.find((r) => r.type === 'blatt' && r.title === 'Partitionierung');
    assert.ok(part && /primäre Partitionen/i.test(part.hits[0].snippet) && part.hits[0].page === 0, 'Text im PDF gefunden');
    assert.ok(part.hits[0].url.endsWith('/1'), 'Link springt zur Seite');
    let multi;
    for (let i = 0; i < 50; i++) {
      multi = (await olena('/api/search?q=seite 2')).results.find((r) => r.title === 'Linkliste');
      if (multi) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.deepEqual(multi?.hits.map((x) => x.page), [0, 1], 'alle Fundstellen mit Seitenzahl');
    assert.ok((await teacher('/api/search?q=seite 2')).results.find((r) => r.title === 'Linkliste').hits[1].href.endsWith('file.pdf#page=2'), 'Lehrkraft: Seite im PDF');
    assert.ok((await olena('/api/search?q=aufgabe 12')).results.some((r) => r.type === 'todo'));
    assert.ok((await olena('/api/search?q=raum u20')).results.some((r) => r.type === 'pinnwand'));
    assert.equal((await mehmet('/api/search?q=aufgabe 12')).results.length, 0, 'fremde ToDos nicht');
    assert.ok((await teacher('/api/search?q=dateisysteme')).results.some((r) => r.type === 'blatt' && r.url.startsWith('#/vorschau/')));
    assert.ok(!(await olena('/api/search?q=QQ')).results.some((r) => /QQ/.test(r.snippet || '')), 'keine Feldmarken');
    step('Suche: PDF-Text, ToDos, Pinnwand, nur Eigenes');

    // ---------- Punkte als Excel ----------
    const xl = await teacher(`/api/classes/${cls.id}/punkte.xlsx`, { raw: true });
    assert.equal(xl.status, 200);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xl.buf);
    const names = wb.worksheets.map((w) => w.name);
    assert.equal(names[0], 'Übersicht');
    assert.ok(names.includes('LF2 Lokale Administration von B'), names.join(', '));
    const ws = wb.getWorksheet('LF2 Lokale Administration von B');
    const header = ws.getRow(2).values.slice(2);
    const col = header.indexOf('Selbstkontrolle Dateisysteme') + 2;
    let olenaRow = null;
    ws.eachRow((r, n) => { if (r.getCell(1).value === 'Olena Kovalenko') olenaRow = n; });
    assert.ok(col > 1 && olenaRow, 'Spalte und Zeile');
    assert.equal(ws.getCell(olenaRow, col).value, 2); // es zählt der Durchgang vor der Lösung (nicht die 6 danach)
    fs.writeFileSync(path.join(tmp, 'punkte.xlsx'), xl.buf);
    assert.equal((await olena(`/api/classes/${cls.id}/punkte.xlsx`, { raw: true })).status, 403);
    step('Punkte als Excel: Übersicht und ein Reiter pro Lernfeld');

    // ---------- Sicherung ----------
    assert.equal((await teacher('/api/backup')).code, 403, 'nur Admin');
    const bk = await admin('/api/backup/run', { body: {} });
    assert.ok(bk.ok, bk.error);
    const bdir = path.join(tmp, 'sicherung');
    const gz = fs.readdirSync(path.join(bdir, 'db'));
    assert.equal(gz.length, 1);
    const restored = path.join(tmp, 'restore.sqlite');
    fs.writeFileSync(restored, require('zlib').gunzipSync(fs.readFileSync(path.join(bdir, 'db', gz[0]))));
    const rdb = new (require('better-sqlite3'))(restored, { readonly: true });
    assert.ok(rdb.prepare('SELECT COUNT(*) n FROM copies').get().n > 0, 'Sicherung lesbar');
    rdb.close();
    assert.ok(fs.readdirSync(path.join(bdir, 'dateien', 'pdf')).length > 0, 'PDFs gespiegelt');
    assert.ok(fs.readdirSync(path.join(bdir, 'dateien', 'audio')).length === 1, 'Sprachnachricht gesichert');
    const bk2 = await admin('/api/backup/run', { body: {} });
    assert.equal(bk2.copied, 0, 'beim zweiten Mal nichts Neues');
    assert.match(gz[0], /^heft-\d{4}-\d{2}-\d{2}_\d{6}-von-hand\.sqlite\.gz$/, 'von Hand: eigene Datei neben der Nachtsicherung');
    assert.equal((await admin(`/api/backup/download/${gz[0]}`, { raw: true })).status, 200);
    assert.equal((await admin('/api/backup/download/..%2Fheft.sqlite', { raw: true })).status, 404);
    // Aufbewahrung 7 täglich + 4 wöchentlich + 6 monatlich
    const { keepSet } = require('../src/backup');
    const files = [];
    for (let i = 0; i < 400; i++) {
      const d = new Date(2026, 0, 1);
      d.setDate(d.getDate() + i);
      files.push(`heft-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.sqlite.gz`);
    }
    const keep = keepSet(files);
    assert.ok(keep.size >= 14 && keep.size <= 17, `behält ${keep.size}`);
    assert.ok(keep.has(files[399]) && keep.has(files[393]) && !keep.has(files[300]));
    const eigene = [...Array(8)].flatMap((_, i) => ['von-hand', 'vor-einspielen'].map((a) => `heft-2027-02-0${i + 1}_120000-${a}.sqlite.gz`));
    const k2 = keepSet([...files, ...eigene], new Date(2027, 1, 9));
    assert.equal(k2.size, keep.size + 10, 'je die 5 neuesten zusätzlich, die Nachtsicherungen bleiben');
    assert.ok(k2.has(eigene[15]) && k2.has(eigene[6]) && !k2.has(eigene[5]));
    assert.equal(keepSet([...files, ...eigene], new Date(2027, 3, 1)).size, keep.size, 'nach 30 Tagen weg');
    step('Sicherung: Datenbank und Dateien, nur Neues kopiert, Aufbewahrung 7/4/6');
  }

  // ---------- Prüfungen ----------
  const pdir = path.join(material, 'TAI11', '90_Prüfungen');
  fs.mkdirSync(pdir, { recursive: true });
  fs.copyFileSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '03_Selbstkontrolle Dateisysteme.pptx'), path.join(pdir, '01_Kurzarbeit Dateisysteme.pptx'));
  await teacher('/api/sync', { body: {} });
  assert.ok(!(await olena(`/api/classes/${cls.id}/notebook`)).sections.some((x) => x.area === 'pruefung'), 'Prüfung vor dem Start unsichtbar');
  const exItem = (await teacher(`/api/classes/${cls.id}/notebook`)).sections.find((x) => x.area === 'pruefung').items[0];
  assert.equal(exItem.examState, 'bereit');
  const otherCopy = nbO.sections[0].items[0].copyId;
  await teacher(`/api/exams/${exItem.id}/start`, { body: {} });
  const nbEx = await olena(`/api/classes/${cls.id}/notebook`);
  assert.ok(nbEx.class.examRunning);
  assert.deepEqual(nbEx.sections.map((x) => x.area), ['pruefung'], 'nur die Prüfung sichtbar');
  const exCopy = nbEx.sections[0].items[0];
  assert.equal(exCopy.examState, 'laeuft');
  assert.equal((await olena(`/api/copies/${otherCopy}`)).code, 403, 'anderes Blatt gesperrt');
  assert.equal((await olena(`/api/boards/${ob.id}`)).code, 403, 'eigene Seite gesperrt');
  assert.equal((await olena(`/api/classes/${cls.id}/boards`, { body: { title: 'x' } })).code, 403);
  const exData = await olena(`/api/copies/${exCopy.copyId}`);
  assert.ok(exData.exam && exData.fields.every((f) => f.solution === undefined));
  const ft = exData.fields.find((f) => f.type === 'text');
  await olena(`/api/copies/${exCopy.copyId}/layer/student`, { method: 'PUT', body: { data: { pages: [{ strokes: [], texts: [] }], answers: { [ft.id]: 'NTFS' } } } });
  const exSub = await olena(`/api/copies/${exCopy.copyId}/submit`, { body: {} });
  assert.equal(exSub.score, null, 'keine Punkte für Schüler vor Freigabe');
  assert.equal((await olena(`/api/copies/${exCopy.copyId}`)).results, null);
  const col = await teacher(`/api/exams/${exItem.id}/collect`, { body: {} });
  assert.ok(col.eingesammelt >= 1, 'Rest automatisch abgegeben');
  assert.equal((await olena(`/api/copies/${exCopy.copyId}`)).code, 403, 'nach dem Einsammeln gesperrt');
  assert.equal((await olena(`/api/copies/${otherCopy}`)).code, 200, 'Heft wieder frei');
  const exT = await teacher(`/api/exams/${exItem.id}`);
  assert.equal(exT.state, 'eingesammelt');
  assert.ok(exT.copies.every((c) => c.status === 'abgegeben' && c.maxScore > 0), 'Punktevorschlag für alle');
  const zipRes = await teacher(`/api/exams/${exItem.id}/export.zip`, { raw: true });
  const zipFiles = Object.keys((await require('jszip').loadAsync(zipRes.buf)).files);
  assert.equal(zipFiles.length, exT.copies.length + 2, 'je Schüler eine PDF, eine gesamt, eine Übersicht');
  await teacher(`/api/copies/${exCopy.copyId}/feedback`, { body: { kind: 'stamp', text: 'Sehr gut' } });
  const nbHid = (await mehmet(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items);
  assert.ok(nbHid.every((i) => !i.feedbackNew), 'vor Freigabe kein Hinweis');
  const heftBefore = (await PDFDocument.load((await olena(`/api/classes/${cls.id}/heft.pdf`, { raw: true })).buf)).getPageCount();
  await teacher(`/api/exams/${exItem.id}/release`, { body: {} });
  const rel = await olena(`/api/copies/${exCopy.copyId}`);
  assert.ok(rel.results && rel.maxScore > 0, 'nach Freigabe sichtbar');
  assert.equal((await olena(`/api/copies/${exCopy.copyId}/feedback`)).items[0].text, 'Sehr gut', 'Rückmeldung nach Freigabe sichtbar');
  const heftAfter = (await PDFDocument.load((await olena(`/api/classes/${cls.id}/heft.pdf`, { raw: true })).buf)).getPageCount();
  assert.equal(heftAfter, heftBefore, 'Prüfung nie im Heft-PDF');
  assert.equal((await olena(`/api/copies/${exCopy.copyId}/export.pdf`, { raw: true })).status, 403, 'Schüler kann Prüfung nicht als PDF laden');
  assert.equal((await teacher(`/api/copies/${exCopy.copyId}/export.pdf`, { raw: true })).status, 200, 'Lehrkraft schon');
  await teacher(`/api/exams/${exItem.id}/hide`, { body: { hidden: true } });
  assert.ok(!(await olena(`/api/classes/${cls.id}/notebook`)).sections.some((x) => x.area === 'pruefung'), 'bei Schülern ausgeblendet');
  assert.equal((await olena(`/api/copies/${exCopy.copyId}`)).code, 403);
  assert.ok((await teacher(`/api/classes/${cls.id}/notebook`)).sections.find((x) => x.area === 'pruefung').items[0].examHidden, 'Lehrkraft sieht sie noch');
  assert.equal((await teacher(`/api/exams/${exItem.id}`)).copies.length, exT.copies.length);
  const heftHidden = (await PDFDocument.load((await olena(`/api/classes/${cls.id}/heft.pdf`, { raw: true })).buf)).getPageCount();
  assert.equal(heftHidden, heftBefore);
  await teacher(`/api/exams/${exItem.id}/hide`, { body: { hidden: false } });
  assert.equal((await olena(`/api/copies/${exCopy.copyId}`)).status, 'abgegeben', 'wieder eingeblendet');
  step('Prüfungen: unsichtbar bis Start, Heft gesperrt, einsammeln, ZIP, Freigabe');

  // Aus dem Material entfernt: unbearbeitete Kopien verschwinden, Admin kann endgültig löschen
  fs.rmSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '02_Partitionierung.pdf'));
  await teacher('/api/sync', { body: {} });
  const titlesAfter = (await olena(`/api/classes/${cls.id}/notebook`)).sections.flatMap((x) => x.items.map((i) => i.title));
  assert.ok(!titlesAfter.includes('Partitionierung'), 'unbearbeitetes entferntes Blatt weg');
  const remList = await admin('/api/sync/removed');
  assert.ok(remList.items.some((r) => r.path.endsWith('02_Partitionierung.pdf')));
  const purged = await admin('/api/sync/purge', { body: {} });
  assert.ok(purged.deleted >= 1);
  assert.ok((await admin('/api/sync/removed')).items.every((r) => r.worked > 0), 'nur Blätter mit Schülerarbeit bleiben');
  assert.equal((await teacher('/api/sync/purge', { body: {} })).code, 403, 'nur Admin');
  step('Entfernte Blätter: ausgeblendet, endgültig löschen (Admin)');

  // ---------- Prüfung mit Timer und Zeitzuschlag ----------
  {
    fs.copyFileSync(path.join(material, 'TAI11', '01_LF2 Betriebssysteme', '01_Dateisysteme.pdf'), path.join(pdir, '02_Kurztest Zeit.pdf'));
    await teacher('/api/sync', { body: {} });
    const ex2 = (await teacher(`/api/classes/${cls.id}/notebook`)).sections.find((x) => x.area === 'pruefung').items.find((i) => i.title === 'Kurztest Zeit');
    const mehmetId = (await mehmet('/api/me')).user.id;
    const olenaId = (await olena('/api/me')).user.id;
    assert.equal((await teacher(`/api/classes/${cls.id}/zeitzuschlag`, { method: 'PUT', body: { userId: mehmetId, percent: 100 } })).percent, 100);
    assert.equal((await olena(`/api/classes/${cls.id}/zeitzuschlag`, { method: 'PUT', body: { userId: olenaId, percent: 50 } })).code, 403);
    await teacher(`/api/exams/${ex2.id}/start`, { body: {} });
    // ohne Timer: nur wer keinen Zuschlag hat
    const ozId = st.created[2];
    const c1 = await teacher(`/api/exams/${ex2.id}/collect`, { body: { students: [olenaId] } });
    assert.equal(c1.eingesammelt, 1);
    assert.equal(c1.state, 'laeuft', 'Prüfung läuft für die anderen weiter');
    await teacher(`/api/exams/${ex2.id}/extra`, { body: { studentId: mehmetId, minutes: 5 } });
    let ed = await teacher(`/api/exams/${ex2.id}`);
    assert.deepEqual(ed.copies.find((c) => c.studentId === mehmetId).extra, { percent: 100, minutes: 0, adhoc: 5 });
    await teacher(`/api/exams/${ex2.id}/extra`, { body: { studentId: mehmetId, minutes: -5 } });
    // Timer 5 s, automatisch einsammeln: Özge bei 0, Mehmet (100 %) nach 10 s
    await teacher(`/api/classes/${cls.id}/timer`, { body: { seconds: 5, collect: true } });
    assert.ok((await mehmet(`/api/classes/${cls.id}/timer`)).timer, 'Schüler sieht den Timer');
    await new Promise((r) => setTimeout(r, 7500));
    ed = await teacher(`/api/exams/${ex2.id}`);
    assert.equal(ed.state, 'laeuft');
    assert.equal(ed.copies.find((c) => c.name === 'Özge Şahin').status, 'abgegeben', 'ohne Zuschlag bei 0 eingesammelt');
    assert.notEqual(ed.copies.find((c) => c.studentId === mehmetId).status, 'abgegeben', 'mit Zuschlag schreibt weiter');
    await new Promise((r) => setTimeout(r, 5000));
    ed = await teacher(`/api/exams/${ex2.id}`);
    assert.equal(ed.state, 'eingesammelt', 'nach Ablauf des Zuschlags alles eingesammelt');
    await teacher(`/api/classes/${cls.id}/zeitzuschlag`, { method: 'PUT', body: { userId: mehmetId, percent: 0 } });
    await teacher(`/api/classes/${cls.id}/timer/stop`, { body: {} });
    assert.ok(ozId);
    step('Prüfung mit Timer: einzeln einsammeln, Zeitzuschlag (Nachteilsausgleich), Extra-Minuten, automatisch erst nach Ablauf');
  }

  // ---------- Schuljahreswechsel (zum Schluss, verändert die Klasse) ----------
  {
    const sy = await teacher('/api/schuljahr');
    const t11 = sy.active.find((c) => c.name === 'TAI11');
    assert.equal(t11.suggestName, 'TAI12');
    assert.equal((await olena(`/api/classes/${cls.id}/hochstufen`, { body: { name: 'TAI12' } })).code, 403);
    // Lernstand jetzt mit Punkten (Selbstkontrolle 6/8, Webapp)
    const lsP = (await teacher(`/api/classes/${cls.id}/lernstand`)).students.find((x) => x.name === 'Olena Kovalenko').lf['LF2 Lokale Administration von Betriebssystemen'];
    assert.ok(lsP.points > 0 && lsP.max >= 8, JSON.stringify(lsP));
    const up = await teacher(`/api/classes/${cls.id}/hochstufen`, { body: { name: 'TAI12', schoolYear: '2027/28' } });
    assert.ok(up.newClassId && /^TAI11 \(/.test(up.archivedAs), up.archivedAs);
    const oldNb = await olena(`/api/classes/${cls.id}/notebook`);
    assert.equal(oldNb.class.archived, true);
    const anyCopy = oldNb.sections.flatMap((x) => x.items).find((i) => i.copyId && i.kind === 'pdf');
    assert.equal((await olena(`/api/copies/${anyCopy.copyId}`)).archived, true);
    assert.equal((await olena(`/api/copies/${anyCopy.copyId}/layer/student`, { method: 'PUT', body: { data: { pages: [] } } })).code, 409, 'Archiv: nur lesen');
    assert.equal((await olena(`/api/classes/${cls.id}/boards`, { body: { title: 'x' } })).code, 409);
    const nh = await olena('/api/home');
    assert.ok(nh.classes.some((c) => c.name === 'TAI12') && !nh.classes.some((c) => c.id === cls.id));
    assert.ok(nh.archived.some((c) => c.id === cls.id));
    assert.ok((await teacher(`/api/classes/${up.newClassId}/members`))._data.some((m) => m.username === st.created[0].username));
    assert.equal((await olena(`/api/vokabeln?classId=${up.newClassId}&scope=klasse`)).entries.length, 3, "Vokabelbuch zieht mit um");
    assert.equal((await mehmet(`/api/vokabeln?classId=${up.newClassId}&scope=ich`)).entries.length, 4, "persönliche Vokabeln auch");
    assert.equal((await olena(`/api/vokabeln/${(await olena(`/api/vokabeln?classId=${cls.id}&scope=klasse`)).entries[0].id}`, { method: "PUT", body: { term: "x" } })).code, 403, "Archiv: nur lesen");
    // der Name TAI11 ist wieder frei (nächster Jahrgang)
    assert.ok((await teacher('/api/classes', { body: { name: 'TAI11' } })).id);
    const zip = await teacher(`/api/classes/${cls.id}/hefte.zip`, { raw: true });
    assert.equal(zip.status, 200);
    assert.equal(Object.keys((await require('jszip').loadAsync(zip.buf)).files).length, 3, 'je Schüler ein Heft');
    step('Schuljahreswechsel: TAI11 → TAI12, alte Klasse im Archiv (nur lesen), Name frei, alle Hefte als ZIP');
  }

  // ---------- Sicherung herunterladen und einspielen (Admin, wie bei Mainboard 3D) ----------
  {
    assert.equal((await teacher('/api/backup/komplett.tar.gz', { raw: true })).status, 403, 'nur Admin');
    // Nachtsicherung von heute: darf weder durch „Jetzt sichern“ noch durch das Einspielen überschrieben werden
    const heute = new Date();
    const nacht = path.join(tmp, 'sicherung', 'db', `heft-${heute.getFullYear()}-${String(heute.getMonth() + 1).padStart(2, '0')}-${String(heute.getDate()).padStart(2, '0')}.sqlite.gz`);
    fs.writeFileSync(nacht, 'Stand der Nacht');
    assert.ok((await admin('/api/backup/run', { body: {} })).ok);
    const full = await admin('/api/backup/komplett.tar.gz', { raw: true });
    assert.equal(full.status, 200);
    const tarFile = path.join(tmp, 'komplett.tar.gz');
    fs.writeFileSync(tarFile, full.buf);
    const listing = require('child_process').execFileSync('tar', ['-tzf', tarFile]).toString().split('\n');
    assert.ok(listing.includes('heft.sqlite') && listing.some((l) => l.startsWith('pdf/')) && listing.some((l) => l.startsWith('audio/')), 'Datenbank und Dateien in einer Datei');
    assert.ok(!listing.some((l) => /^(backup|material|tmp)\//.test(l)), 'ohne Sicherungs- und Materialordner');
    // nach dem Herunterladen etwas ändern – das Einspielen holt den alten Stand zurück
    const marker = await teacher('/api/classes', { body: { name: 'NACH-DER-SICHERUNG' } });
    assert.ok(marker.id);
    // ungültige Datei: abgelehnt, kein Neustart
    const junk = await admin('/api/backup/einspielen', { bin: Buffer.from('kein backup'), type: 'application/octet-stream' });
    assert.equal(junk.code, 400);
    assert.match(junk.error, /keine Sicherung/);
    assert.equal((await admin('/api/backup/einspielen/..%2Fheft.sqlite', { method: 'POST' })).code, 404);
    assert.equal((await teacher('/api/backup/einspielen', { bin: full.buf, type: 'application/octet-stream' })).code, 403);
    // einspielen → Server beendet sich (Docker startet ihn neu); hier starten wir ihn selbst wieder
    const exited = new Promise((r) => server.once('exit', r));
    const rs = await admin('/api/backup/einspielen', { bin: full.buf, type: 'application/octet-stream' });
    assert.equal(rs.ok, true, rs.error);
    assert.ok(rs.users >= 5 && rs.files > 0);
    await exited;
    startServer();
    await waitForServer();
    const classes = await teacher('/api/classes');
    assert.ok(Array.isArray(classes._data) && !classes._data.some((c) => c.name === 'NACH-DER-SICHERUNG'), 'alter Stand zurück, Anmeldung gilt weiter');
    const st2 = await admin('/api/backup');
    assert.ok(st2.list.length >= 1 && st2.last.reason === 'vor dem Einspielen', 'vorher automatisch gesichert');
    assert.equal(fs.readFileSync(nacht, 'utf8'), 'Stand der Nacht', 'Nachtsicherung unverändert');
    assert.equal(st2.list[0].art, 'vor-einspielen');
    // automatische Sicherung aus der Liste zurückholen (enthält die Marker-Klasse)
    const exited2 = new Promise((r) => server.once('exit', r));
    const rs2 = await admin(`/api/backup/einspielen/${st2.list[0].file}`, { method: 'POST' });
    assert.equal(rs2.ok, true, rs2.error);
    await exited2;
    startServer();
    await waitForServer();
    assert.ok((await teacher('/api/classes'))._data.some((c) => c.name === 'NACH-DER-SICHERUNG'), 'Stand aus der Liste eingespielt');
    step('Sicherung herunterladen (Datenbank + Dateien) und einspielen – hochgeladen oder aus der Liste, vorher Sicherheitskopie');
  }

  console.log(`\nAlle Tests bestanden. Export-Dateien: ${tmp}`);
  server.kill();
  if (gotenberg) gotenberg.close();
  process.exit(0);
})().catch((e) => {
  console.error('✗', e);
  console.error(serverLog.split('\n').slice(-20).join('\n'));
  if (server) server.kill();
  if (gotenberg) gotenberg.close();
  process.exit(1);
});
