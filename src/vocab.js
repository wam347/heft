// Vokabelbuch je Klasse: Abkürzung/Begriff, Bedeutung, Englisch, Ukrainisch, Türkisch, Sonstiges.
// Zwei Listen: die persönliche (nur für mich) und die gemeinsame der Klasse (alle bearbeiten, live per Abfrage).
const db = require('./db');
const auth = require('./auth');
const rollen = require('./rollen');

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

db.addColumn('vocab', 'folder', "TEXT NOT NULL DEFAULT ''"); // Lernfeld/Kapitel (Ordner im Material), '' = ohne

// Drei Listen je Klasse: „lehrkraft“ (aus dem Material-Repo, Datei mit „Vokabeln“/„Wortspeicher“ im Namen, nur lesen),
// „klasse“ (gemeinsam, alle bearbeiten) und „ich“ (persönlich)
const FIELDS = ['term', 'meaning', 'en', 'uk', 'tr', 'other'];
const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const natural = (a, b) => collator.compare(String(a ?? ''), String(b ?? ''));
const isVocabFile = (name) => /(vokabel|wortspeicher|glossar)/i.test(name) && !/lernkarten/i.test(name) && /\.(csv|txt|xlsx)$/i.test(name);

// Datei aus dem Material einlesen: Spalten Begriff; Bedeutung; Englisch; Ukrainisch; Türkisch; Sonstiges
async function readVocabFile(buf, ext) {
  const { parseCsv, parseXlsx } = require('./cards');
  let rows = (ext === '.xlsx' ? await parseXlsx(buf) : parseCsv(buf.toString('utf8'))).filter((r) => r.some((c) => String(c).trim()));
  if (rows.length && /^(abk|begriff|term|wort|fachbegriff|deutsch)/i.test(String(rows[0][0]).trim())) rows = rows.slice(1);
  return rows.slice(0, MAX).map((r) => Object.fromEntries(FIELDS.map((f, i) => [f, clean(r[i]).trim()]))).filter((e) => e.term || e.meaning);
}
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
const SCOPES = ['lehrkraft', 'klasse', 'ich'];
const scopeOf = (s) => (SCOPES.includes(s) ? s : 'klasse');

// Vokabeln der Lehrkraft: aus allen Vokabel-Dateien der Klasse, sortiert nach Ordner und Dateiname
function teacherList(classId, user) {
  const teacher = auth.teachesClass(user, classId);
  const rows = db
    .prepare(
      `SELECT s.id, s.title, s.path, s.sort, sec.folder, sec.sort AS secSort, sec.title AS section, sec.area, v.meta_json
       FROM sheets s JOIN sections sec ON sec.id = s.section_id JOIN versions v ON v.id = s.current_version_id
       WHERE s.class_id = ? AND s.kind = 'vokabeln' AND s.removed = 0 AND ${teacher ? rollen.sichtSql(user) : "sec.area = 'bibliothek'"}`
    )
    .all(classId)
    .sort((a, b) => natural(a.secSort, b.secSort) || natural(a.sort.replace(/^_+/, ''), b.sort.replace(/^_+/, '')));
  const out = [];
  for (const r of rows) {
    const list = JSON.parse(r.meta_json || '{}').entries || [];
    const folder = subChapter(r.folder, r.path);
    list.forEach((e, i) => out.push({ id: `s${r.id}-${i}`, ...Object.fromEntries(FIELDS.map((f) => [f, e[f] || ''])), folder, source: r.title }));
  }
  return out;
}
const teacherRev = (classId) =>
  db.prepare("SELECT group_concat(current_version_id || ':' || removed) r FROM sheets WHERE class_id = ? AND kind = 'vokabeln'").get(classId)?.r || '';

// Lernfelder/Kapitel der Klasse zum Filtern: Ordner aus dem Material (LF › 3.4) und darunter die Unterkapitel aus den
// Dateinamen (3.4.1 …) – drei Ebenen reichen. Ein Unterkapitel heißt intern „<Ordner>/#3.4.1“, immer mit der Nummer aus
// dem Dateinamen: So behalten Einträge ihr Kapitel, wenn die Klasse eine eigene Nummer bekommt.
const MAX_DEPTH = 2;
const CHAPTER = /^(\d+\.\d+\.\d+)(?:\s+(.*))?$/;
function fileChapter(sheetPath) {
  const file = String(sheetPath || '').replace(/ → [^/]+$/, '').split('/').pop().replace(/\.[^.]+$/, '');
  return CHAPTER.exec(require('./sync').displayTitle(file).trim())?.[1] || null;
}
function subChapter(folder, sheetPath) {
  const no = fileChapter(sheetPath);
  if (!no || !folder || folder.split('/').length > MAX_DEPTH) return folder || '';
  return `${folder}/#${no}`;
}
function foldersOf(classId) {
  const map = new Map();
  const secs = db.prepare("SELECT id, folder, title, sort FROM sections WHERE class_id = ? AND area = 'bibliothek'").all(classId);
  for (const sec of secs) {
    if (!sec.folder) continue;
    const parts = sec.folder.split('/');
    const titles = sec.title.split(' › ');
    const sorts = String(sec.sort || sec.folder).split('/');
    parts.slice(0, MAX_DEPTH + 1).forEach((_, k) => {
      const f = parts.slice(0, k + 1).join('/');
      if (!map.has(f)) map.set(f, { folder: f, title: titles[k] || parts[k], depth: k, sort: sorts.slice(0, k + 1).join('/') });
    });
    if (parts.length > MAX_DEPTH) continue;
    // Unterkapitel aus den Titeln der Blätter und Dateien im Ordner; Name = Nummer + erstes Arbeitsblatt
    const sheets = db.prepare("SELECT title, path, kind FROM sheets WHERE section_id = ? AND removed = 0 ORDER BY CASE kind WHEN 'pdf' THEN 0 ELSE 1 END, sort").all(sec.id);
    for (const sh of sheets) {
      const no = fileChapter(sh.path);
      if (!no) continue;
      const m = /^(\d+(?:\.\d+)+[a-z]?)(?:\s+(.*))?$/.exec(String(sh.title).trim()) || [null, no, sh.title];
      const f = `${sec.folder}/#${no}`;
      if (map.has(f)) continue;
      const name = String(m[2] || '').replace(/^(AB|Arbeitsblatt|Info|Infoblatt|Vokabeln|Wortspeicher|Glossar|Lernkarten)\b\s*/i, '').trim();
      map.set(f, { folder: f, title: name ? `${m[1]} ${name}` : m[1], depth: parts.length, sort: `${sorts.join('/')}/${m[1]}` });
    }
  }
  // Ebene für Ebene vergleichen, damit ein Kapitel direkt über seinen Unterkapiteln steht
  const cmp = (a, b) => {
    const [x, y] = [a.sort.split('/'), b.sort.split('/')];
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (natural(x[i], y[i])) return natural(x[i], y[i]);
    return x.length - y.length;
  };
  return [...map.values()].sort(cmp).map(({ sort, ...f }) => f);
}
const NONE = '#ohne'; // Einträge ohne Kapitel
const inFolder = (entry, folder) => (folder === NONE ? !entry.folder : false) || !folder || entry.folder === folder || String(entry.folder || '').startsWith(`${folder}/`);

function entriesFor(user, a, classId, scope, folder) {
  const list = scope === 'lehrkraft' ? teacherList(classId, user) : listOf(classId, ownerOf(scope, user));
  return folder ? list.filter((e) => inFolder(e, folder)) : list;
}
const cleanFolder = (f) => String(f ?? '').slice(0, 300);
const revKey = (owner) => owner || 0;
function bump(classId, owner) {
  db.prepare('INSERT INTO vocab_rev (class_id, owner_id, rev) VALUES (?, ?, 1) ON CONFLICT (class_id, owner_id) DO UPDATE SET rev = rev + 1').run(classId, revKey(owner));
}
const revOf = (classId, owner) => db.prepare('SELECT rev FROM vocab_rev WHERE class_id = ? AND owner_id = ?').get(classId, revKey(owner))?.rev || 0;

function listOf(classId, owner) {
  return db
    .prepare(
      `SELECT v.id, v.term, v.meaning, v.en, v.uk, v.tr, v.other, v.folder, v.created_by createdBy, v.updated_at updatedAt,
              cu.display_name createdByName, uu.display_name updatedByName
       FROM vocab v LEFT JOIN users cu ON cu.id = v.created_by LEFT JOIN users uu ON uu.id = v.updated_by
       WHERE v.class_id = ? AND ${owner ? 'v.owner_id = ?' : 'v.owner_id IS NULL'}
       ORDER BY v.term COLLATE NOCASE, v.id`
    )
    .all(...(owner ? [classId, owner] : [classId]))
    .sort((a, b) => natural(a.term, b.term) || a.id - b.id);
}

function insert(classId, owner, userId, row, folder) {
  const v = Object.fromEntries(FIELDS.map((f) => [f, clean(row?.[f])]));
  if (!FIELDS.some((f) => v[f].trim())) return null;
  return db
    .prepare('INSERT INTO vocab (class_id, owner_id, term, meaning, en, uk, tr, other, folder, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(classId, owner, v.term, v.meaning, v.en, v.uk, v.tr, v.other, cleanFolder(folder ?? row?.folder), userId, userId).lastInsertRowid;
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
  const ctx = (req, res, src) => {
    const classId = Number(src.classId);
    const a = access(req.user, classId);
    if (!a) { bad(res, 403, 'Kein Zugriff.'); return null; }
    return { classId, a, scope: scopeOf(src.scope), folder: cleanFolder(src.ordner || '') };
  };
  const scopeName = { lehrkraft: 'Vokabeln der Lehrkraft', klasse: 'gemeinsame Liste der Klasse', ich: 'meine Liste' };

  api.get('/vokabeln', auth.requireUser, (req, res) => {
    const c = ctx(req, res, req.query);
    if (!c) return;
    const { classId, a, scope } = c;
    const rev = scope === 'lehrkraft' ? teacherRev(classId) : revOf(classId, ownerOf(scope, req.user));
    res.json({
      rev, scope, entries: entriesFor(req.user, a, classId, scope, ''),
      readOnly: a.readOnly || scope === 'lehrkraft', archived: a.readOnly, teacher: a.teacher, me: req.user.id,
      fields: FIELDS, labels: LABELS, folders: foldersOf(classId),
      counts: { lehrkraft: teacherList(classId, req.user).length },
    });
  });

  // kleiner Stand-Zähler zum Abfragen, ob sich die Liste geändert hat (live, ohne die ganze Liste zu laden)
  api.get('/vokabeln/rev', auth.requireUser, (req, res) => {
    const c = ctx(req, res, req.query);
    if (!c) return;
    res.json({ rev: c.scope === 'lehrkraft' ? teacherRev(c.classId) : revOf(c.classId, ownerOf(c.scope, req.user)) });
  });

  api.post('/vokabeln', auth.requireUser, (req, res) => {
    const c = ctx(req, res, req.body || {});
    if (!c) return;
    const { classId, a, scope } = c;
    if (a.readOnly) return bad(res, 403, 'Archivierte Klasse – nur lesen.');
    if (scope === 'lehrkraft') return bad(res, 400, 'Vokabeln der Lehrkraft kommen aus dem Material-Repo (Datei mit „Vokabeln“ im Namen).');
    const owner = ownerOf(scope, req.user);
    const count = db.prepare(`SELECT COUNT(*) n FROM vocab WHERE class_id = ? AND ${owner ? 'owner_id = ?' : 'owner_id IS NULL'}`).get(...(owner ? [classId, owner] : [classId])).n;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : req.body?.text ? parseRows(req.body.text) : [req.body];
    if (count + rows.length > MAX) return bad(res, 400, `Höchstens ${MAX} Einträge je Liste.`);
    const folder = req.body?.folder;
    const ids = db.transaction(() => rows.slice(0, MAX).map((r) => insert(classId, owner, req.user.id, r, folder)).filter(Boolean))();
    if (!ids.length) return bad(res, 400, 'Mindestens ein Feld ausfüllen.');
    bump(classId, owner);
    res.json({ ids, id: ids[0], rev: revOf(classId, owner) });
  });

  api.put('/vokabeln/:id', auth.requireUser, (req, res) => {
    const { e, err } = entryFor(req.user, Number(req.params.id));
    if (err) return bad(res, ...err);
    const v = {};
    for (const f of FIELDS) v[f] = req.body?.[f] !== undefined ? clean(req.body[f]) : e[f];
    const folder = req.body?.folder !== undefined ? cleanFolder(req.body.folder) : e.folder;
    db.prepare("UPDATE vocab SET term = ?, meaning = ?, en = ?, uk = ?, tr = ?, other = ?, folder = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?")
      .run(v.term, v.meaning, v.en, v.uk, v.tr, v.other, folder, req.user.id, e.id);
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

  // Einträge übernehmen: Lehrkraft → meine Liste oder Klasse, Klasse ↔ meine Liste (Lernfeld/Kapitel bleibt erhalten)
  api.post('/vokabeln/kopie', auth.requireUser, (req, res) => {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).slice(0, MAX);
    const to = req.body?.to === 'klasse' ? 'klasse' : 'ich';
    const touched = new Set();
    let n = 0;
    const sheetCache = new Map();
    const resolve = (id) => {
      const m = /^s(\d+)-(\d+)$/.exec(String(id));
      if (m) {
        const sid = Number(m[1]);
        if (!sheetCache.has(sid)) {
          const s = db.prepare("SELECT s.class_id, s.title, s.path, sec.folder, sec.area, v.meta_json FROM sheets s JOIN sections sec ON sec.id = s.section_id JOIN versions v ON v.id = s.current_version_id WHERE s.id = ? AND s.kind = 'vokabeln' AND s.removed = 0").get(sid);
          sheetCache.set(sid, s || null);
        }
        const s = sheetCache.get(sid);
        const e = s && (JSON.parse(s.meta_json || '{}').entries || [])[Number(m[2])];
        return e ? { ...e, sheetId: sid, class_id: s.class_id, folder: subChapter(s.folder, s.path), area: s.area, owner_id: null, fromTeacher: true } : null;
      }
      return db.prepare('SELECT * FROM vocab WHERE id = ?').get(Number(id));
    };
    db.transaction(() => {
      for (const id of ids) {
        const e = resolve(id);
        if (!e || (e.owner_id && e.owner_id !== req.user.id)) continue;
        const a = access(req.user, e.class_id);
        if (!a || a.readOnly || (e.fromTeacher && (a.teacher ? !auth.teachesSheet(req.user, e.sheetId) : e.area !== 'bibliothek'))) continue;
        const owner = ownerOf(to, req.user);
        // schon vorhanden (gleicher Begriff und gleiche Bedeutung)? dann nicht doppelt
        const dupe = db.prepare(`SELECT 1 FROM vocab WHERE class_id = ? AND ${owner ? 'owner_id = ?' : 'owner_id IS NULL'} AND term = ? AND meaning = ?`)
          .get(...(owner ? [e.class_id, owner] : [e.class_id]), e.term || '', e.meaning || '');
        if (dupe) continue;
        insert(e.class_id, owner, req.user.id, e, e.folder || '');
        touched.add(e.class_id);
        n++;
      }
    })();
    for (const cid of touched) bump(cid, ownerOf(to, req.user));
    res.json({ ok: true, copied: n });
  });

  // Aus Vokabeln Lernkarten machen (eigener Stapel)
  api.post('/vokabeln/lernkarten', auth.requireUser, (req, res) => {
    const c = ctx(req, res, req.body || {});
    if (!c) return;
    const back = (Array.isArray(req.body?.back) ? req.body.back : ['meaning']).filter((f) => FIELDS.includes(f) && f !== 'term');
    if (!back.length) back.push('meaning');
    let rows = entriesFor(req.user, c.a, c.classId, c.scope, c.folder);
    if (Array.isArray(req.body?.ids) && req.body.ids.length) {
      const want = new Set(req.body.ids.map(String));
      rows = rows.filter((r) => want.has(String(r.id)));
    }
    const cards = rows
      .filter((r) => r.term.trim())
      .map((r) => ({ f: r.term, b: back.map((f) => (r[f] ? (back.length > 1 ? `${LABELS[f]}: ${r[f]}` : r[f]) : '')).filter(Boolean).join('\n') }))
      .filter((x) => x.b);
    if (!cards.length) return bad(res, 400, 'Keine Einträge mit Begriff und gewählter Rückseite.');
    const title = String(req.body?.title || '').trim().slice(0, 80) || `Vokabeln (${scopeName[c.scope]})`;
    const id = require('./cards').createDeck(req.user.id, c.classId, title, cards);
    res.json({ id, key: `d${id}`, count: cards.length });
  });

  const folderTitle = (classId, teacher, folder) => {
    if (!folder) return '';
    const f = foldersOf(classId).find((x) => x.folder === folder);
    return f ? foldersOf(classId).filter((x) => folder === x.folder || folder.startsWith(`${x.folder}/`)).map((x) => x.title).join(' › ') : folder;
  };

  api.get('/vokabeln/druck.pdf', auth.requireUser, async (req, res, next) => {
    try {
      const c = ctx(req, res, req.query);
      if (!c) return;
      let cols = String(req.query.spalten || '').split(',').filter((f) => FIELDS.includes(f));
      if (!cols.includes('term')) cols.unshift('term');
      if (cols.length < 2) cols = FIELDS.slice();
      const rows = entriesFor(req.user, c.a, c.classId, c.scope, c.folder);
      const title = c.scope === 'ich' ? `Mein Vokabelbuch – ${c.a.cls.name}` : c.scope === 'lehrkraft' ? `Vokabeln der Lehrkraft – ${c.a.cls.name}` : `Vokabelbuch der Klasse ${c.a.cls.name}`;
      const ft = folderTitle(c.classId, c.a.teacher, c.folder);
      const sub = [c.scope === 'ich' ? req.user.display_name : scopeName[c.scope], ft, `${rows.length} Einträge`, `Stand ${new Date().toLocaleDateString('de-DE')}`].filter(Boolean).join(' · ');
      const buf = await printList(title, sub, rows, cols);
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(`Vokabelbuch ${c.a.cls.name}.pdf`)}`);
      res.send(Buffer.from(buf));
    } catch (e) { next(e); }
  });

  api.get('/vokabeln/export.xlsx', auth.requireUser, async (req, res, next) => {
    try {
      const c = ctx(req, res, req.query);
      if (!c) return;
      const ExcelJS = require('exceljs');
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Vokabeln');
      ws.columns = [...FIELDS.map((f) => ({ header: LABELS[f], key: f, width: f === 'meaning' ? 60 : 22 })), { header: 'Lernfeld / Kapitel', key: 'kap', width: 30 }];
      ws.getRow(1).font = { bold: true, name: 'Calibri', color: { argb: 'FFFFFFFF' } };
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF004494' } };
      const titles = new Map(foldersOf(c.classId).map((f) => [f.folder, f.title]));
      for (const r of entriesFor(req.user, c.a, c.classId, c.scope, c.folder)) {
        const kap = r.folder ? r.folder.split('/').map((_, k, arr) => titles.get(arr.slice(0, k + 1).join('/')) || arr[k]).join(' › ') : '';
        ws.addRow({ ...r, kap });
      }
      ws.eachRow((row) => { row.alignment = { vertical: 'top', wrapText: true }; });
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      ws.autoFilter = { from: 'A1', to: 'G1' };
      res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`Vokabelbuch ${c.a.cls.name}.xlsx`)}`);
      res.send(Buffer.from(await wb.xlsx.writeBuffer()));
    } catch (e) { next(e); }
  });
}

// Fürs Live-Quiz: Vokabeln der Lehrkraft und der Klasse, je Kapitel eine Gruppe
function quizGroups(user, classId) {
  const folders = foldersOf(classId);
  const title = new Map(folders.map((f) => [f.folder, f.title]));
  const groups = new Map();
  for (const e of [...teacherList(classId, user), ...listOf(classId, null)]) {
    const f = e.folder || '';
    if (!groups.has(f)) groups.set(f, []);
    groups.get(f).push(e);
  }
  const order = new Map(folders.map((f, i) => [f.folder, i]));
  const up = (f) => f.split('/').slice(0, -1).map((_, k, a) => title.get(a.slice(0, k + 1).join('/')) || a[k]).join(' › ');
  return [...groups].sort(([a], [b]) => (order.get(a) ?? 1e6) - (order.get(b) ?? 1e6)).map(([folder, entries]) => ({ folder, title: title.get(folder) || (folder ? folder.split('/').pop() : 'Vokabeln ohne Kapitel'), section: up(folder), entries }));
}

module.exports = { register, quizGroups, foldersOf, parseRows, readVocabFile, isVocabFile, FIELDS, LABELS };
