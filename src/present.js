// Präsentieren und Folgen: Die Lehrkraft zeigt eine Seite (Tafelbild auf einem Arbeitsblatt oder leere Tafel),
// die Schüler der Klasse folgen live: gleiche Stelle, Laserpointer, Einträge der Lehrkraft.
// Zustand nur im Speicher (nach einem Neustart ist keine Präsentation aktiv).
const db = require('./db');
const auth = require('./auth');

const states = new Map(); // classId -> { classId, boardId, teacherId, teacherName, title, page, frac, laser }
const listListeners = new Set(); // { res, userId, classes: Set }
const followers = new Map(); // classId -> Set(res)

const bad = (res, code, msg) => res.status(code).json({ error: msg });
const classesOf = (userId) => new Set(db.prepare('SELECT class_id FROM memberships WHERE user_id = ?').all(userId).map((r) => r.class_id));

// Rechte der Schüler an einer Seite – eingestellt am Blatt, auf dem sie liegt (leere Tafeln: alles erlaubt)
function rightsOf(board) {
  const s = board?.version_id && db.prepare('SELECT s.no_take, s.no_pdf FROM versions v JOIN sheets s ON s.id = v.sheet_id WHERE v.id = ?').get(board.version_id);
  return { mayTake: !s?.no_take, mayPdf: !s?.no_pdf };
}

function publicState(st) {
  if (!st) return null;
  const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(st.classId);
  return { classId: st.classId, className: cls?.name, boardId: st.boardId, title: st.title, teacherName: st.teacherName, teacherId: st.teacherId, page: st.page, frac: st.frac, solutions: !!st.solutions, ...rightsOf(db.prepare('SELECT version_id FROM boards WHERE id = ?').get(st.boardId)) };
}
function listFor(userId, classes) {
  return [...states.values()].filter((s) => classes.has(s.classId) || s.teacherId === userId).map((s) => ({ ...publicState(s), mine: s.teacherId === userId }));
}
function sendList() {
  for (const l of listListeners) {
    try {
      l.res.write(`data: ${JSON.stringify({ type: 'list', items: listFor(l.userId, l.classes) })}\n\n`);
    } catch {}
  }
}
function toFollowers(classId, msg) {
  const set = followers.get(classId);
  if (!set) return;
  const data = `data: ${JSON.stringify(msg)}\n\n`;
  for (const res of set) {
    try {
      res.write(data);
    } catch {}
  }
}

// Wird die Seite gerade präsentiert? (Schüler dürfen sie dann ansehen)
const presentingBoard = (classId) => states.get(classId)?.boardId || null;
const stateFor = (classId) => publicState(states.get(classId));

function sse(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {}
  }, 25000);
  return () => clearInterval(ping);
}

function register(api) {
  // Laufende Präsentationen in meinen Klassen
  api.get('/present', auth.requireUser, (req, res) => res.json({ items: listFor(req.user.id, classesOf(req.user.id)) }));

  api.get('/present/events', auth.requireUser, (req, res) => {
    const stop = sse(res);
    const l = { res, userId: req.user.id, classes: classesOf(req.user.id) };
    listListeners.add(l);
    res.write(`data: ${JSON.stringify({ type: 'list', items: listFor(l.userId, l.classes) })}\n\n`);
    req.on('close', () => {
      stop();
      listListeners.delete(l);
    });
  });

  // Starten: aus einem Arbeitsblatt (Tafelbild darauf), einer vorhandenen Seite oder als leere Tafel
  api.post('/present/start', auth.requireUser, (req, res) => {
    let classId = Number(req.body?.classId) || null;
    let boardId = Number(req.body?.boardId) || null;
    let title;
    if (boardId) {
      const b = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId);
      if (!b) return bad(res, 404, 'Seite nicht gefunden.');
      classId = b.class_id;
      title = b.title;
    }
    if (!classId || !auth.teachesClass(req.user, classId)) return bad(res, 403, 'Nur Lehrkräfte der Klasse.');
    if (boardId && !require('./boards').access(req.user, boardId).can) return bad(res, 403, 'Kein Zugriff auf diese Seite.');
    if (!boardId) {
      const sheetId = Number(req.body?.sheetId) || null;
      if (sheetId) {
        const s = db.prepare("SELECT * FROM sheets WHERE id = ? AND class_id = ? AND kind = 'pdf'").get(sheetId, classId);
        if (!s || !s.current_version_id || !auth.teachesSheet(req.user, s.id)) return bad(res, 404, 'Blatt nicht gefunden.');
        title = `Tafelbild: ${s.title}`;
        // vorhandenes Tafelbild zu diesem Blatt weiterverwenden
        const old = db.prepare('SELECT id FROM boards WHERE owner_id = ? AND class_id = ? AND version_id = ? AND title = ? AND in_area = 0').get(req.user.id, classId, s.current_version_id, title);
        boardId = old?.id || db.prepare('INSERT INTO boards (class_id, owner_id, title, template, version_id, in_area) VALUES (?, ?, ?, ?, ?, 0)').run(classId, req.user.id, title, 'blanko', s.current_version_id).lastInsertRowid;
      } else {
        title = `Tafel vom ${new Date().toLocaleDateString('de-DE')}`;
        const tpl = ['kariert', 'liniert', 'blanko', 'punktiert'].includes(req.body?.template) ? req.body.template : 'kariert';
        boardId = db.prepare('INSERT INTO boards (class_id, owner_id, title, template, in_area) VALUES (?, ?, ?, ?, 0)').run(classId, req.user.id, title, tpl).lastInsertRowid;
      }
    }
    const prev = states.get(classId);
    states.set(classId, { classId, boardId, teacherId: req.user.id, teacherName: req.user.display_name, title, page: 0, frac: 0, laser: null, solutions: false });
    if (prev && prev.boardId !== boardId) toFollowers(classId, { type: 'end', next: boardId });
    sendList();
    res.json({ boardId, classId });
  });

  // Ankreuzfelder neben „Präsentieren“: gilt für dieses Blatt, bis es wieder geändert wird – auch in einer laufenden Präsentation
  api.put('/sheets/:id/praesentieren', auth.requireTeacher, (req, res) => {
    const s = db.prepare('SELECT * FROM sheets WHERE id = ?').get(Number(req.params.id));
    if (!s || !auth.teachesSheet(req.user, s.id)) return bad(res, 404, 'Blatt nicht gefunden.');
    const { mayTake = !s.no_take, mayPdf = !s.no_pdf } = req.body || {};
    db.prepare('UPDATE sheets SET no_take = ?, no_pdf = ? WHERE id = ?').run(mayTake ? 0 : 1, mayPdf ? 0 : 1, s.id);
    const st = states.get(s.class_id);
    if (st && db.prepare('SELECT 1 FROM boards b JOIN versions v ON v.id = b.version_id WHERE b.id = ? AND v.sheet_id = ?').get(st.boardId, s.id)) {
      toFollowers(s.class_id, { type: 'rights', mayTake: !!mayTake, mayPdf: !!mayPdf });
    }
    res.json({ mayTake: !!mayTake, mayPdf: !!mayPdf });
  });

  const presenter = (req, res) => {
    const st = states.get(Number(req.params.classId));
    if (!st) {
      bad(res, 404, 'Keine Präsentation.');
      return null;
    }
    if (st.teacherId !== req.user.id && !auth.leadsClass(req.user, st.classId)) {
      bad(res, 403, 'Nur die präsentierende Lehrkraft.');
      return null;
    }
    return st;
  };

  api.post('/present/:classId/pos', auth.requireUser, (req, res) => {
    const st = presenter(req, res);
    if (!st) return;
    st.page = Math.max(0, Math.min(199, Number(req.body?.page) || 0));
    st.frac = Math.max(0, Math.min(1, Number(req.body?.frac) || 0));
    toFollowers(st.classId, { type: 'pos', page: st.page, frac: st.frac });
    res.json({ ok: true });
  });

  api.post('/present/:classId/laser', auth.requireUser, (req, res) => {
    const st = presenter(req, res);
    if (!st) return;
    const b = req.body || {};
    st.laser = b.off ? null : { page: Number(b.page) || 0, x: Number(b.x) || 0, y: Number(b.y) || 0 };
    toFollowers(st.classId, { type: 'laser', ...(st.laser || { off: true }) });
    res.json({ ok: true });
  });

  // Lösungen einblenden: alle, die folgen, sehen die Lösungen in den Feldern (Lösungsfarbe)
  api.post('/present/:classId/loesung', auth.requireUser, (req, res) => {
    const st = presenter(req, res);
    if (!st) return;
    st.solutions = !!req.body?.on;
    const b = db.prepare('SELECT version_id FROM boards WHERE id = ?').get(st.boardId);
    const fields = st.solutions && b?.version_id ? JSON.parse(db.prepare('SELECT fields_json FROM versions WHERE id = ?').get(b.version_id)?.fields_json || '[]') : null;
    toFollowers(st.classId, { type: 'solutions', on: st.solutions, fields });
    res.json({ ok: true, on: st.solutions });
  });

  api.post('/present/:classId/stop', auth.requireUser, (req, res) => {
    const st = presenter(req, res);
    if (!st) return;
    states.delete(st.classId);
    toFollowers(st.classId, { type: 'end' });
    sendList();
    res.json({ ok: true });
  });

  // Folgen: Position und Laserpointer live
  api.get('/present/:classId/events', auth.requireUser, (req, res) => {
    const classId = Number(req.params.classId);
    if (!auth.memberOfClass(req.user, classId)) return bad(res, 403, 'Kein Zugriff.');
    const stop = sse(res);
    if (!followers.has(classId)) followers.set(classId, new Set());
    followers.get(classId).add(res);
    const st = states.get(classId);
    res.write(`data: ${JSON.stringify(st ? { type: 'pos', page: st.page, frac: st.frac, boardId: st.boardId } : { type: 'end' })}\n\n`);
    if (st?.laser) res.write(`data: ${JSON.stringify({ type: 'laser', ...st.laser })}\n\n`);
    req.on('close', () => {
      stop();
      followers.get(classId)?.delete(res);
    });
  });

  // Tafelbild ins eigene Heft übernehmen: auf das eigene Blatt (bei Arbeitsblättern) oder als eigene Seite
  api.post('/present/:classId/take', auth.requireUser, (req, res) => {
    const classId = Number(req.params.classId);
    const st = states.get(classId);
    const boardId = Number(req.body?.boardId) || st?.boardId;
    if (!boardId || st?.boardId !== boardId) return bad(res, 404, 'Diese Seite wird nicht mehr präsentiert.');
    if (!auth.memberOfClass(req.user, classId)) return bad(res, 403, 'Kein Zugriff.');
    const boards = require('./boards');
    const b = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId);
    if (!rightsOf(b).mayTake) return bad(res, 403, 'Die Lehrkraft hat das Übernehmen für diese Präsentation nicht erlaubt.');
    const layer = boards.layerOf(b);
    const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const fresh = (o) => ({ ...o, id: rid() });
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    if (b.version_id) {
      const sheetId = db.prepare('SELECT sheet_id FROM versions WHERE id = ?').get(b.version_id)?.sheet_id;
      const copy = sheetId && db.prepare('SELECT * FROM copies WHERE sheet_id = ? AND student_id = ?').get(sheetId, req.user.id);
      if (copy) {
        if (['abgegeben', 'korrigiert'].includes(copy.status)) return bad(res, 409, 'Dein Blatt ist abgegeben – übernehmen geht nicht mehr.');
        const row = db.prepare("SELECT data, rev FROM layers WHERE copy_id = ? AND kind = 'student'").get(copy.id);
        const data = row ? JSON.parse(row.data) : { pages: [] };
        data.pages = data.pages || [];
        layer.pages.forEach((p, i) => {
          const dp = (data.pages[i] = data.pages[i] || { strokes: [], texts: [], images: [], nw: 0 });
          for (const k of ['strokes', 'texts', 'images']) dp[k] = [...(dp[k] || []), ...(p[k] || []).map(fresh)];
          dp.nw = Math.max(dp.nw || 0, p.nw || 0);
        });
        // Einträge der Lehrkraft in den Feldern übernehmen – eigene Antworten bleiben stehen
        data.answers = data.answers && typeof data.answers === 'object' ? data.answers : {};
        for (const [fid, v] of Object.entries(layer.answers || {})) {
          const mine = data.answers[fid];
          if (mine === undefined || mine === '' || mine === false) data.answers[fid] = v;
        }
        db.prepare(
          `INSERT INTO layers (copy_id, kind, data, updated_at, updated_by, rev) VALUES (?, 'student', ?, ?, ?, 1)
           ON CONFLICT (copy_id, kind) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by, rev = layers.rev + 1`
        ).run(copy.id, JSON.stringify(data), now, req.user.id);
        if (copy.status === 'offen') db.prepare("UPDATE copies SET status = 'begonnen', started_at = ? WHERE id = ?").run(now, copy.id);
        return res.json({ ok: true, copyId: copy.id });
      }
    }
    // als eigene Seite
    const nb = db
      .prepare('INSERT INTO boards (class_id, owner_id, title, template, version_id, in_area, page_count) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(classId, req.user.id, b.title, b.template, b.version_id, b.page_count).lastInsertRowid;
    const ins = db.prepare('INSERT INTO board_items (board_id, id, page, kind, data, deleted, rev, author_id) VALUES (?, ?, ?, ?, ?, 0, 1, ?)');
    db.transaction(() => {
      for (const it of db.prepare('SELECT * FROM board_items WHERE board_id = ? AND deleted = 0').all(boardId)) {
        ins.run(nb, it.kind === 'm' || it.kind === 'a' ? it.id : rid(), it.page, it.kind, it.data, req.user.id);
      }
      db.prepare('UPDATE boards SET rev = 1 WHERE id = ?').run(nb);
    })();
    res.json({ ok: true, boardId: nb });
  });
}

module.exports = { register, presentingBoard, stateFor, rightsOf };
