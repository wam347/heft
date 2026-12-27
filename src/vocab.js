// Vokabelbuch je Klasse: Abkürzung/Begriff, Bedeutung, Englisch, Ukrainisch, Türkisch, Sonstiges.
// Zwei Listen: die persönliche (nur für mich) und die gemeinsame der Klasse (alle bearbeiten, live per Abfrage).
const db = require('./db');
const auth = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS vocab (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,   -- NULL = gemeinsame Liste der Klasse
  term TEXT NOT NULL DEFAULT '',
  meaning TEXT NOT NULL DEFAULT '',
  en TEXT NOT NULL DEFAULT '',
  uk TEXT NOT NULL DEFAULT '',
  tr TEXT NOT NULL DEFAULT '',
  other TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS vocab_list ON vocab (class_id, owner_id);
CREATE TABLE IF NOT EXISTS vocab_rev (
  class_id INTEGER NOT NULL,
  owner_id INTEGER NOT NULL,      -- 0 = gemeinsame Liste
  rev INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (class_id, owner_id)
);
`);

const FIELDS = ['term', 'meaning', 'en', 'uk', 'tr', 'other'];
const LABELS = { term: 'Abkürzung / Begriff', meaning: 'Bedeutung', en: 'Englisch', uk: 'Ukrainisch', tr: 'Türkisch', other: 'Sonstiges' };
const MAX = 3000; // Einträge je Liste
const bad = (res, code, msg) => res.status(code).json({ error: msg });
const clean = (s) => String(s ?? '').replace(/\r/g, '').replace(/\s+$/g, '').slice(0, 600);

function access(user, classId) {
  const cls = db.prepare('SELECT id, name, archived FROM classes WHERE id = ?').get(classId);
  if (!cls) return null;
  const teacher = auth.teachesClass(user, classId);
  if (!teacher && !db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ?').get(user.id, classId)) return null;
  return { cls, teacher, readOnly: !!cls.archived };
}

const ownerOf = (scope, user) => (scope === 'ich' ? user.id : null);
const revKey = (owner) => owner || 0;
function bump(classId, owner) {
  db.prepare('INSERT INTO vocab_rev (class_id, owner_id, rev) VALUES (?, ?, 1) ON CONFLICT (class_id, owner_id) DO UPDATE SET rev = rev + 1').run(classId, revKey(owner));
}
const revOf = (classId, owner) => db.prepare('SELECT rev FROM vocab_rev WHERE class_id = ? AND owner_id = ?').get(classId, revKey(owner))?.rev || 0;

function list(classId, owner) {
  return db
    .prepare(
      `SELECT v.id, v.term, v.meaning, v.en, v.uk, v.tr, v.other, v.created_by createdBy, v.updated_at updatedAt,
              cu.display_name createdByName, uu.display_name updatedByName
       FROM vocab v LEFT JOIN users cu ON cu.id = v.created_by LEFT JOIN users uu ON uu.id = v.updated_by
       WHERE v.class_id = ? AND ${owner ? 'v.owner_id = ?' : 'v.owner_id IS NULL'}
       ORDER BY v.term COLLATE NOCASE, v.id`
    )
    .all(...(owner ? [classId, owner] : [classId]));
}

function insert(classId, owner, userId, row) {
  const v = Object.fromEntries(FIELDS.map((f) => [f, clean(row?.[f])]));
  if (!FIELDS.some((f) => v[f].trim())) return null;
  return db
    .prepare('INSERT INTO vocab (class_id, owner_id, term, meaning, en, uk, tr, other, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(classId, owner, v.term, v.meaning, v.en, v.uk, v.tr, v.other, userId, userId).lastInsertRowid;
}

// Eintrag laden und prüfen, ob der Benutzer ihn bearbeiten darf
function entryFor(user, id, { remove = false } = {}) {
  const e = db.prepare('SELECT * FROM vocab WHERE id = ?').get(id);
  if (!e) return { err: [404, 'Eintrag nicht gefunden.'] };
  const a = access(user, e.class_id);
  if (!a) return { err: [403, 'Kein Zugriff.'] };
  if (a.readOnly) return { err: [403, 'Archivierte Klasse – nur lesen.'] };
  if (e.owner_id && e.owner_id !== user.id) return { err: [403, 'Das ist nicht deine Liste.'] };
  // gemeinsame Liste: alle dürfen ändern, löschen nur wer den Eintrag angelegt hat oder die Lehrkraft
  if (!e.owner_id && remove && e.created_by !== user.id && !a.teacher) return { err: [403, 'Löschen kann nur, wer den Eintrag angelegt hat, oder die Lehrkraft.'] };
  return { e, a };
}

function parseRows(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split(line.includes('\t') ? '\t' : ';');
    rows.push(Object.fromEntries(FIELDS.map((f, i) => [f, (parts[i] || '').trim()])));
  }
  return rows;
}

async function printList(title, sub, rows, cols) {
  const P = require('./printpdf');
  const { C } = P;
  const ctx = await P.newDoc(title);
  const { doc, fonts } = ctx;
  const W = 841.89, H = 595.28; // A4 quer
  const x0 = 30, total = W - 60;
  const weights = { term: 1.1, meaning: 3, en: 1.2, uk: 1.3, tr: 1.2, other: 1.1 }; // Bedeutung = zentrale Erklärung
  const sum = cols.reduce((a, f) => a + weights[f], 0);
  const widths = cols.map((f) => (weights[f] / sum) * total);
  const size = 9, lh = 11.5;
  let page, y;
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = P.header(page, ctx, title, sub, W);
    page.drawRectangle({ x: x0, y: y - 16, width: total, height: 18, color: C.light });
    let x = x0;
    cols.forEach((f, i) => {
      page.drawText(LABELS[f], { x: x + 4, y: y - 11, size: 8.5, font: fonts.bold, color: C.blue });
      x += widths[i];
    });
    y -= 20;
  };
  newPage();
  for (const r of rows) {
    const cells = cols.map((f, i) => P.wrap(r[f] || '', f === 'term' ? fonts.bold : fonts.regular, size, widths[i] - 8));
    const rh = Math.max(...cells.map((c) => c.length)) * lh + 6;
    if (y - rh < 36) newPage();
    let x = x0;
    cells.forEach((lines, i) => {
      lines.forEach((l, k) => page.drawText(l, { x: x + 4, y: y - 10 - k * lh, size, font: cols[i] === 'term' ? fonts.bold : fonts.regular, color: C.ink }));
      x += widths[i];
    });
    y -= rh;
    page.drawLine({ start: { x: x0, y: y + 2 }, end: { x: x0 + total, y: y + 2 }, thickness: 0.4, color: C.line });
  }
  if (!rows.length) page.drawText('Noch keine Einträge.', { x: x0, y: y - 14, size: 10, font: fonts.regular, color: C.quiet });
  P.footer(doc, fonts, `JBS Memmingen · ${title}`);
  return doc.save();
}

function register(api) {
  api.get('/vokabeln', auth.requireUser, (req, res) => {
    const classId = Number(req.query.classId);
    const a = access(req.user, classId);
    if (!a) return bad(res, 403, 'Kein Zugriff.');
    const owner = ownerOf(req.query.scope, req.user);
    const rev = revOf(classId, owner);
    res.json({ rev, entries: list(classId, owner), readOnly: a.readOnly, teacher: a.teacher, me: req.user.id, fields: FIELDS, labels: LABELS });
  });

  // kleiner Stand-Zähler zum Abfragen, ob sich die Liste geändert hat (live, ohne die ganze Liste zu laden)
  api.get('/vokabeln/rev', auth.requireUser, (req, res) => {
    const classId = Number(req.query.classId);
    if (!access(req.user, classId)) return bad(res, 403, 'Kein Zugriff.');
    res.json({ rev: revOf(classId, ownerOf(req.query.scope, req.user)) });
  });

  api.post('/vokabeln', auth.requireUser, (req, res) => {
    const classId = Number(req.body?.classId);
    const a = access(req.user, classId);
    if (!a) return bad(res, 403, 'Kein Zugriff.');
    if (a.readOnly) return bad(res, 403, 'Archivierte Klasse – nur lesen.');
    const owner = ownerOf(req.body?.scope, req.user);
    const count = db.prepare(`SELECT COUNT(*) n FROM vocab WHERE class_id = ? AND ${owner ? 'owner_id = ?' : 'owner_id IS NULL'}`).get(...(owner ? [classId, owner] : [classId])).n;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : req.body?.text ? parseRows(req.body.text) : [req.body];
    if (count + rows.length > MAX) return bad(res, 400, `Höchstens ${MAX} Einträge je Liste.`);
    const ids = db.transaction(() => rows.slice(0, MAX).map((r) => insert(classId, owner, req.user.id, r)).filter(Boolean))();
    if (!ids.length) return bad(res, 400, 'Mindestens ein Feld ausfüllen.');
    bump(classId, owner);
    res.json({ ids, id: ids[0], rev: revOf(classId, owner) });
  });

  api.put('/vokabeln/:id', auth.requireUser, (req, res) => {
    const { e, err } = entryFor(req.user, Number(req.params.id));
    if (err) return bad(res, ...err);
    const v = {};
    for (const f of FIELDS) v[f] = req.body?.[f] !== undefined ? clean(req.body[f]) : e[f];
    db.prepare("UPDATE vocab SET term = ?, meaning = ?, en = ?, uk = ?, tr = ?, other = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?")
      .run(v.term, v.meaning, v.en, v.uk, v.tr, v.other, req.user.id, e.id);
    bump(e.class_id, e.owner_id);
    res.json({ ok: true, rev: revOf(e.class_id, e.owner_id) });
  });

  api.delete('/vokabeln/:id', auth.requireUser, (req, res) => {
    const { e, err } = entryFor(req.user, Number(req.params.id), { remove: true });
    if (err) return bad(res, ...err);
    db.prepare('DELETE FROM vocab WHERE id = ?').run(e.id);
    bump(e.class_id, e.owner_id);
    res.json({ ok: true, rev: revOf(e.class_id, e.owner_id) });
  });

  // Einträge in die andere Liste übernehmen (gemeinsam → persönlich oder persönlich → gemeinsam)
  api.post('/vokabeln/kopie', auth.requireUser, (req, res) => {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).slice(0, MAX);
    const to = req.body?.to === 'klasse' ? 'klasse' : 'ich';
    let classId = null, n = 0;
    db.transaction(() => {
      for (const id of ids) {
        const e = db.prepare('SELECT * FROM vocab WHERE id = ?').get(id);
        if (!e || (e.owner_id && e.owner_id !== req.user.id)) continue;
        const a = access(req.user, e.class_id);
        if (!a || a.readOnly) continue;
        const owner = ownerOf(to, req.user);
        // schon vorhanden (gleicher Begriff und gleiche Bedeutung)? dann nicht doppelt
        const dupe = db.prepare(`SELECT 1 FROM vocab WHERE class_id = ? AND ${owner ? 'owner_id = ?' : 'owner_id IS NULL'} AND term = ? AND meaning = ?`)
          .get(...(owner ? [e.class_id, owner] : [e.class_id]), e.term, e.meaning);
        if (dupe) continue;
        insert(e.class_id, owner, req.user.id, e);
        classId = e.class_id;
        n++;
      }
    })();
    if (classId) bump(classId, ownerOf(to, req.user));
    res.json({ ok: true, copied: n });
  });

  // Aus Vokabeln Lernkarten machen (eigener Stapel)
  api.post('/vokabeln/lernkarten', auth.requireUser, (req, res) => {
    const classId = Number(req.body?.classId);
    const a = access(req.user, classId);
    if (!a) return bad(res, 403, 'Kein Zugriff.');
    const owner = ownerOf(req.body?.scope, req.user);
    const back = (Array.isArray(req.body?.back) ? req.body.back : ['meaning']).filter((f) => FIELDS.includes(f) && f !== 'term');
    if (!back.length) back.push('meaning');
    let rows = list(classId, owner);
    if (Array.isArray(req.body?.ids) && req.body.ids.length) {
      const want = new Set(req.body.ids.map(Number));
      rows = rows.filter((r) => want.has(r.id));
    }
    const cards = rows
      .filter((r) => r.term.trim())
      .map((r) => ({ f: r.term, b: back.map((f) => (r[f] ? (back.length > 1 ? `${LABELS[f]}: ${r[f]}` : r[f]) : '')).filter(Boolean).join('\n') }))
      .filter((c) => c.b);
    if (!cards.length) return bad(res, 400, 'Keine Einträge mit Begriff und gewählter Rückseite.');
    const title = String(req.body?.title || '').trim().slice(0, 80) || `Vokabeln ${owner ? '(meine)' : '(Klasse)'}`;
    const r = require('./cards');
    const id = r.createDeck(req.user.id, classId, title, cards);
    res.json({ id, key: `d${id}`, count: cards.length });
  });

  api.get('/vokabeln/druck.pdf', auth.requireUser, async (req, res, next) => {
    try {
      const classId = Number(req.query.classId);
      const a = access(req.user, classId);
      if (!a) return bad(res, 403, 'Kein Zugriff.');
      const owner = ownerOf(req.query.scope, req.user);
      let cols = String(req.query.spalten || '').split(',').filter((f) => FIELDS.includes(f));
      if (!cols.includes('term')) cols.unshift('term');
      if (cols.length < 2) cols = FIELDS.slice();
      const rows = list(classId, owner);
      const title = owner ? `Mein Vokabelbuch – ${a.cls.name}` : `Vokabelbuch der Klasse ${a.cls.name}`;
      const sub = [owner ? req.user.display_name : 'gemeinsame Liste', `${rows.length} Einträge`, `Stand ${new Date().toLocaleDateString('de-DE')}`].join(' · ');
      const buf = await printList(title, sub, rows, cols);
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(`Vokabelbuch ${a.cls.name}.pdf`)}`);
      res.send(Buffer.from(buf));
    } catch (e) { next(e); }
  });

  api.get('/vokabeln/export.xlsx', auth.requireUser, async (req, res, next) => {
    try {
      const classId = Number(req.query.classId);
      const a = access(req.user, classId);
      if (!a) return bad(res, 403, 'Kein Zugriff.');
      const owner = ownerOf(req.query.scope, req.user);
      const ExcelJS = require('exceljs');
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Vokabeln');
      ws.columns = FIELDS.map((f) => ({ header: LABELS[f], key: f, width: f === 'meaning' ? 60 : 22 }));
      ws.getRow(1).font = { bold: true, name: 'Calibri', color: { argb: 'FFFFFFFF' } };
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF004494' } };
      for (const r of list(classId, owner)) ws.addRow(r);
      ws.eachRow((row) => { row.alignment = { vertical: 'top', wrapText: true }; });
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      ws.autoFilter = { from: 'A1', to: 'F1' };
      res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`Vokabelbuch ${a.cls.name}.xlsx`)}`);
      res.send(Buffer.from(await wb.xlsx.writeBuffer()));
    } catch (e) { next(e); }
  });
}

module.exports = { register, parseRows, FIELDS, LABELS };
