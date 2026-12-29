// Gemeinsame Seiten: eigene Seiten der Schüler (teilbar) und der Zusammenarbeitsbereich jeder Klasse.
//
// Jede Seite hat genau eine Schreibebene. Sie besteht aus einzelnen Elementen (Strich, Textfeld) mit
// eigener Kennung. Clients schicken nur Änderungen (neu/geändert/gelöscht); jede Änderung erhöht die
// Revision der Seite. Andere Clients erfahren per Server-Sent Events davon und holen die Änderungen ab.
const db = require('./db');
const auth = require('./auth');

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const A4 = { w: 595.28, h: 841.89 };

// ---------- Live-Benachrichtigung ----------
const listeners = new Map(); // boardId -> Set(res)

function notify(boardId, rev, by) {
  const set = listeners.get(boardId);
  if (!set) return;
  for (const res of set) res.write(`data: ${JSON.stringify({ rev, by })}\n\n`);
}

// ---------- Rechte ----------
function classLocked(classId) {
  const c = db.prepare('SELECT sharing_locked, exam_sheet_id FROM classes WHERE id = ?').get(classId);
  return !!(c?.sharing_locked || c?.exam_sheet_id);
}

const examRunning = (classId) => !!db.prepare('SELECT exam_sheet_id FROM classes WHERE id = ?').get(classId)?.exam_sheet_id;

/**
 * Was darf der Benutzer mit der Seite?
 * @returns {{board, can: 'edit'|null, role: 'owner'|'member'|'teacher'|null}}
 */
// Archivierte Klassen: Schüler sehen ihre Seiten noch, ändern sie aber nicht mehr
function access(user, boardId) {
  const r = accessInner(user, boardId);
  if (r.board && r.can === 'edit' && r.role !== 'teacher' && require('./schoolyear').isArchived(r.board.class_id)) return { ...r, can: 'view' };
  return r;
}

function accessInner(user, boardId) {
  const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId);
  if (!board) return { board: null, can: null };
  if (auth.teachesClass(user, board.class_id)) {
    // Fremde Seiten, die mit niemandem geteilt sind, sehen nur die Leitungen (und wer einer Präsentation folgt)
    const open = board.owner_id === user.id || board.in_area || board.share_class || auth.leadsClass(user, board.class_id)
      || db.prepare('SELECT 1 FROM board_shares WHERE board_id = ?').get(board.id) || require('./present').presentingBoard(board.class_id) === board.id;
    return open ? { board, can: 'edit', role: 'teacher' } : { board, can: null };
  }
  const member = db.prepare("SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ? AND role = 'student'").get(user.id, board.class_id);
  // Nach einem Klassenwechsel: eigene und mit ihm geteilte Seiten und solche, an denen er mitgearbeitet hat, nur lesen
  if (!member && auth.warInKlasse(user, board.class_id)) {
    const seins = board.owner_id === user.id || db.prepare('SELECT 1 FROM board_shares WHERE board_id = ? AND user_id = ?').get(board.id, user.id)
      || db.prepare('SELECT 1 FROM board_items WHERE board_id = ? AND author_id = ? AND deleted = 0').get(board.id, user.id);
    return { board, can: seins ? 'view' : null, role: 'viewer' };
  }
  if (!member) return { board, can: null };
  if (examRunning(board.class_id)) return { board, can: null, locked: true };
  // Die Lehrkraft präsentiert diese Seite: alle aus der Klasse dürfen zusehen
  if (board.owner_id !== user.id && require('./present').presentingBoard(board.class_id) === board.id) return { board, can: 'view', role: 'viewer' };
  if (board.owner_id === user.id && !board.in_area) return { board, can: 'edit', role: 'owner' };
  // Alles Gemeinsame ist gesperrt, solange die Lehrkraft das Teilen sperrt
  if (classLocked(board.class_id)) return { board, can: null, locked: true };
  if (board.in_area) return { board, can: 'edit', role: 'member' };
  if (board.share_class) return { board, can: 'edit', role: 'member' };
  if (db.prepare('SELECT 1 FROM board_shares WHERE board_id = ? AND user_id = ?').get(boardId, user.id)) {
    return { board, can: 'edit', role: 'member' };
  }
  return { board, can: null };
}

function boardOr403(req, res) {
  const r = access(req.user, Number(req.params.id));
  if (!r.board) {
    res.status(404).json({ error: 'Seite nicht gefunden.' });
    return null;
  }
  if (!r.can) {
    res.status(403).json({ error: r.locked ? 'Die Lehrkraft hat das Teilen gerade gesperrt.' : 'Kein Zugriff auf diese Seite.' });
    return null;
  }
  return r;
}

// ---------- Inhalt ----------
function pagesOf(board) {
  if (board.version_id) {
    const v = db.prepare('SELECT pages_json FROM versions WHERE id = ?').get(board.version_id);
    if (v) return JSON.parse(v.pages_json);
  }
  return Array.from({ length: Math.max(1, board.page_count) }, () => A4);
}

// Elemente → Ebene im Format des Viewers ({pages:[{strokes,texts,nw}]})
function layerOf(board) {
  const pages = pagesOf(board).map(() => ({ strokes: [], texts: [], images: [], tapes: [], nw: 0 }));
  const answers = {}; // Einträge in den Feldern (Maschinenschrift, Ankreuzfelder) des Arbeitsblatts
  const items = db.prepare('SELECT * FROM board_items WHERE board_id = ? AND deleted = 0 ORDER BY rev').all(board.id);
  for (const it of items) {
    if (it.kind === 'a') {
      const v = JSON.parse(it.data).v;
      if (typeof v === 'string' || typeof v === 'boolean') answers[it.id.slice(2)] = v;
      continue;
    }
    const p = pages[it.page];
    if (!p) continue;
    const data = JSON.parse(it.data);
    if (it.kind === 's') p.strokes.push({ ...data, id: it.id });
    else if (it.kind === 't') p.texts.push({ ...data, id: it.id });
    else if (it.kind === 'i') p.images.push({ ...data, id: it.id });
    else if (it.kind === 'b') p.tapes.push({ ...data, id: it.id });
    else if (it.kind === 'm') {
      p.nw = Number(data.nw) || 0;
      if (data.tpl) p.tpl = data.tpl;
      if (data.bm) p.bm = 1;
    }
  }
  return { pages, answers };
}

// Felder des Arbeitsblatts auf der Seite: Lehrkräfte mit Lösungen; Schüler ohne – außer die Lehrkraft blendet sie
// beim Präsentieren gerade ein
function fieldsFor(board, role) {
  if (!board.version_id) return [];
  const fields = JSON.parse(db.prepare('SELECT fields_json FROM versions WHERE id = ?').get(board.version_id)?.fields_json || '[]');
  if (role === 'teacher') return fields;
  const st = require('./present').stateFor(board.class_id);
  if (st && st.boardId === board.id && st.solutions) return fields;
  return require('./pptx').publicFields(fields);
}

function describe(board, user, role) {
  const owner = board.owner_id ? db.prepare('SELECT display_name FROM users WHERE id = ?').get(board.owner_id) : null;
  const shares = db
    .prepare('SELECT u.id, u.display_name AS name FROM board_shares s JOIN users u ON u.id = s.user_id WHERE s.board_id = ? ORDER BY u.display_name')
    .all(board.id);
  return {
    id: board.id,
    classId: board.class_id,
    title: board.title,
    template: board.template,
    inArea: !!board.in_area,
    shareClass: !!board.share_class,
    shares,
    ownerId: board.owner_id,
    ownerName: owner?.display_name || null,
    mine: board.owner_id === user.id,
    role,
    rev: board.rev,
    updatedAt: board.updated_at,
  };
}

const MAX_ITEMS = 20000;

function validItem(it) {
  return (
    it &&
    typeof it.id === 'string' &&
    it.id.length <= 64 &&
    Number.isInteger(it.page) &&
    it.page >= 0 &&
    it.page < 200 &&
    ['s', 't', 'm', 'i', 'b', 'a'].includes(it.kind) &&
    (it.kind !== 'a' || /^a:[\w-]{1,40}$/.test(it.id)) &&
    (it.deleted || (it.data && typeof it.data === 'object'))
  );
}

function register(api) {
  // Seiten einer Klasse, die der Benutzer sehen darf
  api.get('/classes/:id/boards', auth.requireUser, (req, res) => {
    const classId = Number(req.params.id);
    if (!auth.memberOfClass(req.user, classId) && !auth.warInKlasse(req.user, classId)) return res.status(403).json({ error: 'Kein Zugriff.' });
    const teacher = auth.teachesClass(req.user, classId);
    const locked = classLocked(classId);
    const rows = db.prepare('SELECT * FROM boards WHERE class_id = ? ORDER BY in_area DESC, title COLLATE NOCASE, id').all(classId);
    const visible = rows
      .map((b) => ({ b, a: access(req.user, b.id) }))
      .filter(({ a }) => a.can)
      // Lehrkräfte sehen private Seiten der Schüler nicht, nur geteilte
      .filter(({ b }) => !teacher || b.in_area || b.share_class || db.prepare('SELECT 1 FROM board_shares WHERE board_id = ?').get(b.id) || b.owner_id === req.user.id);
    res.json({
      locked,
      teacher,
      boards: visible.map(({ b, a }) => describe(b, req.user, a.role)),
    });
  });

  // Neue Seite: eigene (privat) oder im Zusammenarbeitsbereich
  api.post('/classes/:id/boards', auth.requireUser, (req, res) => {
    const classId = Number(req.params.id);
    if (!auth.memberOfClass(req.user, classId)) return res.status(403).json({ error: 'Kein Zugriff.' });
    const teacher = auth.teachesClass(req.user, classId);
    const inArea = !!req.body?.inArea;
    if (!teacher && examRunning(classId)) return res.status(403).json({ error: 'Während der Prüfung ist das übrige Lernportfolio gesperrt.' });
    if (require('./schoolyear').isArchived(classId)) return res.status(409).json({ error: 'Die Klasse ist im Archiv – nur lesen.' });
    if (inArea && !teacher && classLocked(classId)) return res.status(403).json({ error: 'Die Lehrkraft hat den Zusammenarbeitsbereich gerade gesperrt.' });
    if (!inArea && teacher) return res.status(400).json({ error: 'Lehrkräfte legen Seiten im Zusammenarbeitsbereich an.' });
    const template = ['kariert', 'liniert', 'blanko', 'punktiert', 'millimeter', 'cornell', 'isometrisch'].includes(req.body?.template) ? req.body.template : 'kariert';
    let versionId = null;
    let title = String(req.body?.title || '').trim().slice(0, 80);
    // Arbeitsblatt aus der Bibliothek als Gruppenarbeitsseite (nur Lehrkräfte)
    if (req.body?.sheetId) {
      if (!teacher) return res.status(403).json({ error: 'Nur Lehrkräfte.' });
      const sheet = db.prepare('SELECT * FROM sheets WHERE id = ? AND class_id = ?').get(Number(req.body.sheetId), classId);
      if (!sheet || !sheet.current_version_id || !auth.teachesSheet(req.user, sheet.id)) return res.status(404).json({ error: 'Blatt nicht gefunden.' });
      versionId = sheet.current_version_id;
      if (!title) title = `${sheet.title} (Gruppenarbeit)`;
    }
    if (!title) title = `Seite vom ${new Date().toLocaleDateString('de-DE')}`;
    const id = db
      .prepare('INSERT INTO boards (class_id, owner_id, title, template, version_id, in_area) VALUES (?, ?, ?, ?, ?, ?)')
      .run(classId, req.user.id, title, template, versionId, inArea ? 1 : 0).lastInsertRowid;
    res.json({ id });
  });

  api.get('/boards/:id', auth.requireUser, (req, res) => {
    const r = boardOr403(req, res);
    if (!r) return;
    const b = r.board;
    const members = db
      .prepare(
        `SELECT u.id, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.class_id = ? AND m.role = 'student' AND u.id != ? ORDER BY u.display_name`
      )
      .all(b.class_id, b.owner_id || 0);
    res.json({
      ...describe(b, req.user, r.role),
      can: r.can,
      mayPdf: r.role === 'teacher' || require('./present').rightsOf(b).mayPdf,
      presenting: (() => {
        const st = require('./present').stateFor(b.class_id);
        return st && st.boardId === b.id ? st : null;
      })(),
      pages: pagesOf(b),
      pdfUrl: b.version_id ? `/api/boards/${b.id}/file.pdf` : null,
      layer: layerOf(b),
      fields: fieldsFor(b, r.role),
      classmates: r.role === 'owner' || r.role === 'teacher' ? members : [],
      locked: classLocked(b.class_id),
    });
  });

  api.get('/boards/:id/file.pdf', auth.requireUser, (req, res) => {
    const r = boardOr403(req, res);
    if (!r) return;
    const v = db.prepare('SELECT pdf_file FROM versions WHERE id = ?').get(r.board.version_id);
    if (!v) return res.status(404).json({ error: 'Kein PDF.' });
    // PDF nicht erlaubt: nur noch für die Anzeige im Heft, nicht als eigene Browserseite
    if (r.role !== 'teacher' && !require('./present').rightsOf(r.board).mayPdf) {
      if (!['empty', undefined].includes(req.get('Sec-Fetch-Dest'))) return res.status(403).json({ error: 'Die Lehrkraft hat das PDF nicht freigegeben.' });
      res.set('Cache-Control', 'no-store');
    }
    res.sendFile(require('path').join(require('./config').PDF_DIR, v.pdf_file));
  });

  // Änderungen seit einer Revision
  api.get('/boards/:id/changes', auth.requireUser, (req, res) => {
    const r = boardOr403(req, res);
    if (!r) return;
    const since = Number(req.query.since || 0);
    const items = db
      .prepare('SELECT id, page, kind, data, deleted, rev FROM board_items WHERE board_id = ? AND rev > ? ORDER BY rev')
      .all(r.board.id, since)
      .map((it) => ({ ...it, data: JSON.parse(it.data), deleted: !!it.deleted }));
    res.json({ rev: r.board.rev, pageCount: r.board.page_count, items });
  });

  // Änderungen schicken: [{id, page, kind, data} | {id, page, kind, deleted:true}]
  api.post('/boards/:id/ops', auth.requireUser, (req, res) => {
    const r = boardOr403(req, res);
    if (!r) return;
    if (r.can !== 'edit') return res.status(403).json({ error: 'Diese Seite kannst du nur ansehen.' });
    const ops = Array.isArray(req.body?.ops) ? req.body.ops : [];
    if (!ops.every(validItem)) return res.status(400).json({ error: 'Ungültige Änderung.' });
    const count = db.prepare('SELECT COUNT(*) n FROM board_items WHERE board_id = ?').get(r.board.id).n;
    if (count + ops.length > MAX_ITEMS) return res.status(413).json({ error: 'Die Seite ist voll.' });
    const pageCount = Number.isInteger(req.body?.pageCount) ? Math.min(50, Math.max(1, req.body.pageCount)) : null;
    let rev = r.board.rev;
    db.transaction(() => {
      rev = db.prepare('UPDATE boards SET rev = rev + 1, updated_at = ? WHERE id = ? RETURNING rev').get(now(), r.board.id).rev;
      if (pageCount && !r.board.version_id && pageCount !== r.board.page_count) {
        db.prepare('UPDATE boards SET page_count = ? WHERE id = ?').run(pageCount, r.board.id);
      }
      const up = db.prepare(
        `INSERT INTO board_items (board_id, id, page, kind, data, deleted, rev, author_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (board_id, id) DO UPDATE SET page = excluded.page, kind = excluded.kind, data = excluded.data,
           deleted = excluded.deleted, rev = excluded.rev, author_id = excluded.author_id`
      );
      for (const op of ops) {
        const data = op.deleted ? '{}' : JSON.stringify({ ...op.data, id: undefined });
        if (data.length > 200000) throw new Error('Element zu groß');
        up.run(r.board.id, op.id, op.page, op.kind, data, op.deleted ? 1 : 0, rev, req.user.id);
      }
    })();
    notify(r.board.id, rev, req.user.id);
    res.json({ rev });
  });

  // Live: Server-Sent Events
  api.get('/boards/:id/events', auth.requireUser, (req, res) => {
    const r = boardOr403(req, res);
    if (!r) return;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`data: ${JSON.stringify({ rev: r.board.rev })}\n\n`);
    const id = r.board.id;
    if (!listeners.has(id)) listeners.set(id, new Set());
    listeners.get(id).add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      listeners.get(id)?.delete(res);
    });
  });

  // Teilen (Besitzer oder Lehrkraft): {shareClass: bool, userIds: [..]}
  api.put('/boards/:id/shares', auth.requireUser, (req, res) => {
    const r = boardOr403(req, res);
    if (!r) return;
    if (r.role !== 'owner' && r.role !== 'teacher') return res.status(403).json({ error: 'Nur wer die Seite angelegt hat, kann sie teilen.' });
    if (r.board.in_area) return res.status(400).json({ error: 'Seiten im Zusammenarbeitsbereich sind schon für alle.' });
    if (r.role === 'owner' && classLocked(r.board.class_id)) return res.status(403).json({ error: 'Die Lehrkraft hat das Teilen gerade gesperrt.' });
    const ids = (Array.isArray(req.body?.userIds) ? req.body.userIds : []).map(Number).filter(Boolean);
    const valid = db
      .prepare("SELECT user_id FROM memberships WHERE class_id = ? AND role = 'student'")
      .all(r.board.class_id)
      .map((m) => m.user_id);
    db.transaction(() => {
      db.prepare('UPDATE boards SET share_class = ? WHERE id = ?').run(req.body?.shareClass ? 1 : 0, r.board.id);
      db.prepare('DELETE FROM board_shares WHERE board_id = ?').run(r.board.id);
      for (const uid of ids) if (valid.includes(uid) && uid !== r.board.owner_id) db.prepare('INSERT OR IGNORE INTO board_shares (board_id, user_id) VALUES (?, ?)').run(r.board.id, uid);
    })();
    res.json({ ok: true });
  });

  api.put('/boards/:id/title', auth.requireUser, (req, res) => {
    const r = boardOr403(req, res);
    if (!r) return;
    if (r.role === 'member' && !r.board.in_area) return res.status(403).json({ error: 'Nur wer die Seite angelegt hat.' });
    const title = String(req.body?.title || '').trim().slice(0, 80);
    if (!title) return res.status(400).json({ error: 'Titel fehlt.' });
    db.prepare('UPDATE boards SET title = ? WHERE id = ?').run(title, r.board.id);
    res.json({ ok: true });
  });

  api.delete('/boards/:id', auth.requireUser, (req, res) => {
    const r = boardOr403(req, res);
    if (!r) return;
    const own = r.board.owner_id === req.user.id;
    if (!own && r.role !== 'teacher') return res.status(403).json({ error: 'Löschen dürfen nur, wer die Seite angelegt hat, und Lehrkräfte.' });
    db.prepare('DELETE FROM boards WHERE id = ?').run(r.board.id);
    res.json({ ok: true });
  });

  // Teilen und Zusammenarbeitsbereich für eine Klasse sperren (z. B. Prüfung)
  api.put('/classes/:id/sharing', auth.requireTeacher, (req, res) => {
    const classId = Number(req.params.id);
    if (!auth.teachesClass(req.user, classId)) return res.status(403).json({ error: 'Kein Zugriff.' });
    db.prepare('UPDATE classes SET sharing_locked = ? WHERE id = ?').run(req.body?.locked ? 1 : 0, classId);
    // offene Seiten benachrichtigen, damit sie neu laden und die Sperre bemerken
    for (const b of db.prepare('SELECT id, rev FROM boards WHERE class_id = ?').all(classId)) notify(b.id, b.rev, 0);
    res.json({ locked: !!req.body?.locked });
  });
}

module.exports = { register, notify, access, layerOf, pagesOf };
