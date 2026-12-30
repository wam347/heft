// Prüfungen: liegen im Material-Repo in einem Ordner „Prüfungen“, Schüler sehen sie erst nach dem Start.
// Ablauf: bereit → läuft (Lehrkraft startet) → eingesammelt (Lehrkraft sammelt ein) → freigegeben (Schüler sehen Korrektur).
// Während eine Prüfung läuft, sind für die Schüler der Klasse alle anderen Blätter, Seiten und das Teilen gesperrt.
const db = require('./db');
const auth = require('./auth');
const protokoll = require('./protokoll');

db.exec(`
CREATE TABLE IF NOT EXISTS exams (
  sheet_id INTEGER PRIMARY KEY REFERENCES sheets(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'bereit',          -- bereit | laeuft | eingesammelt | freigegeben
  started_at TEXT, started_by INTEGER,
  collected_at TEXT, released_at TEXT
);
`);
try {
  db.exec('ALTER TABLE classes ADD COLUMN exam_sheet_id INTEGER');
} catch {
  /* gibt es schon */
}
try {
  // bei Schülern ausgeblendet (Lehrkraft behält alles)
  db.exec('ALTER TABLE exams ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
} catch {
  /* gibt es schon */
}

// Als PDF gesichert und danach gelöscht: Fingerabdruck des zuletzt heruntergeladenen Stands
db.addColumn('exams', 'gesichert_stand', 'TEXT');
db.addColumn('exams', 'geloescht_am', 'TEXT');

// Art des Leistungsnachweises: von der Lehrkraft gewählt, sonst aus dem Dateinamen („Schulaufgabe Linux praktisch“ → Schulaufgabe)
db.addColumn('sheets', 'art', 'TEXT');
const ARTEN = ['Schulaufgabe', 'Kurzarbeit', 'Stegreifaufgabe', 'Mündliche Note', 'Praktische Note'];
const ART_IM_NAMEN = [/schulaufgabe/i, /kurzarbeit/i, /stegreif/i, /m(ü|ue)ndlich/i, /praktisch/i];
const artAusName = (name) => ARTEN[ART_IM_NAMEN.findIndex((re) => re.test(String(name).normalize('NFC')))] || '';

// Angaben für den Reiter „Prüfungen“. faecher: rollen.faecherMitLernfeldern, folder: Ordner des Abschnitts
function angaben(sheetId, fach, faecher, folder) {
  const s = db.prepare('SELECT title, art, fach, lernfeld FROM sheets WHERE id = ?').get(sheetId);
  const felder = faecher.find((f) => f.fach === fach)?.lernfelder || [];
  // Gewähltes Lernfeld gilt, solange es zum Fach gehört, sonst das, in dem die Prüfung im Lernportfolio liegt
  const lernfeld = [s.lernfeld, folder.split('/')[0]].find((x) => x && felder.some((l) => l.folder === x)) || '';
  return { art: s.art || artAusName(s.title), lernfeld, fachVonHand: !!s.fach };
}

function standVon(sheetId) {
  const h = require('crypto').createHash('sha256');
  for (const q of [
    'SELECT id, status, score, max_score, version_id, results_json, corrected_at FROM copies WHERE sheet_id = ? ORDER BY id',
    'SELECT copy_id, kind, rev, updated_at, data FROM layers WHERE copy_id IN (SELECT id FROM copies WHERE sheet_id = ?) ORDER BY copy_id, kind',
    'SELECT id, kind, text, audio_file FROM feedback WHERE copy_id IN (SELECT id FROM copies WHERE sheet_id = ?) ORDER BY id',
  ]) for (const r of db.prepare(q).iterate(sheetId)) h.update(JSON.stringify(r));
  return h.digest('hex');
}
const deletedAt = (sheetId) => db.prepare('SELECT geloescht_am FROM exams WHERE sheet_id = ?').get(sheetId)?.geloescht_am || null;

// Zeitzuschlag (Nachteilsausgleich) je Schüler und Klasse, dazu Extra-Minuten für eine einzelne Prüfung
db.exec(`
CREATE TABLE IF NOT EXISTS time_extra (
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  percent INTEGER NOT NULL DEFAULT 0,
  minutes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (class_id, user_id)
);
CREATE TABLE IF NOT EXISTS exam_extra (
  sheet_id INTEGER NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  minutes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sheet_id, user_id)
);
`);
function extraOf(classId, sheetId, userId) {
  const t = db.prepare('SELECT percent, minutes FROM time_extra WHERE class_id = ? AND user_id = ?').get(classId, userId) || { percent: 0, minutes: 0 };
  const a = sheetId ? db.prepare('SELECT minutes FROM exam_extra WHERE sheet_id = ? AND user_id = ?').get(sheetId, userId)?.minutes || 0 : 0;
  return { percent: t.percent, minutes: t.minutes, adhoc: a };
}
// Zusätzliche Zeit in ms bei einer Bearbeitungszeit von totalSec
const extraMs = (e, totalSec) => Math.round(totalSec * 1000 * (e.percent / 100)) + (e.minutes + e.adhoc) * 60000;
const hasExtra = (e) => e.percent > 0 || e.minutes > 0 || e.adhoc > 0;

const isHidden = (sheetId) => !!db.prepare('SELECT hidden FROM exams WHERE sheet_id = ?').get(sheetId)?.hidden;

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function isExamFolder(folder) {
  return folder.split('/').some((p) => /^(\d+[\s._-]*)?(prüfung|pruefung|prüfungen|pruefungen|klausur|klausuren|leistungsnachweis|leistungsnachweise)$/i.test(p.normalize('NFC').trim()));
}

function examState(sheetId) {
  return db.prepare('SELECT state FROM exams WHERE sheet_id = ?').get(sheetId)?.state || 'bereit';
}

// Läuft in der Klasse gerade eine Prüfung? → sheet_id oder null
function runningExam(classId) {
  return db.prepare('SELECT exam_sheet_id FROM classes WHERE id = ?').get(classId)?.exam_sheet_id || null;
}

function isExamSheet(sheetId) {
  return !!db.prepare("SELECT 1 FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.id = ? AND sec.area = 'pruefung'").get(sheetId);
}

// Darf der Schüler diese Kopie gerade öffnen? → null oder Fehlermeldung
function studentBlock(copy) {
  const running = runningExam(copy.class_id);
  if (running && !db.prepare('SELECT 1 FROM fruehere_klassen WHERE user_id = ? AND class_id = ?').get(copy.student_id, copy.class_id) && running !== copy.sheet_id) return 'Während der Prüfung ist das übrige Lernportfolio gesperrt.';
  if (isExamSheet(copy.sheet_id)) {
    if (isHidden(copy.sheet_id)) return 'Diese Prüfung ist nicht mehr im Lernportfolio.';
    const st = examState(copy.sheet_id);
    if (st === 'eingesammelt') return 'Die Prüfung ist eingesammelt und wird korrigiert.';
    if (st === 'bereit') return 'Die Prüfung hat noch nicht begonnen.';
  }
  return null;
}

// Ergebnis der Selbstkontrolle für Schüler nur, wenn freigegeben
function hideResults(copy) {
  return isExamSheet(copy.sheet_id) && examState(copy.sheet_id) !== 'freigegeben';
}

let collect = () => 0;
// Laufende Prüfung einer Klasse einsammeln (z. B. wenn der Timer abläuft).
// opts.ohneZuschlag: nur wer keinen Zeitzuschlag hat; opts.students: nur diese Schüler
function collectRunning(classId, userId, opts = {}) {
  const id = runningExam(classId);
  if (!id || examState(id) !== 'laeuft') return 0;
  return collect(db.prepare('SELECT * FROM sheets WHERE id = ?').get(id), userId, opts);
}

function register(api, { evaluate, readLayer, setStatus, distributeSheet, exportCopy, exportExamOverview }) {
  const teacherOf = (req, res) => {
    const sheet = db
      .prepare("SELECT s.*, sec.area FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.id = ?")
      .get(Number(req.params.id));
    if (!sheet || sheet.area !== 'pruefung' || !auth.teachesSheet(req.user, sheet.id)) {
      res.status(404).json({ error: 'Prüfung nicht gefunden.' });
      return null;
    }
    return sheet;
  };

  // Art und Lernfeld: wer die Prüfung in seinem Fach hat. Zur Wahl stehen nur die Lernfelder dieses Fachs.
  api.put('/exams/:id/angaben', auth.requireTeacher, (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    const { art, lernfeld } = req.body || {};
    const rollen = require('./rollen');
    if (db.prepare('SELECT archived FROM classes WHERE id = ?').pluck().get(sheet.class_id)) return res.status(409).json({ error: 'Die Klasse ist im Archiv – nur lesen.' });
    if (art !== undefined && !ARTEN.includes(art)) return res.status(400).json({ error: 'Diese Art gibt es nicht.' });
    if (lernfeld !== undefined) {
      const fach = db.prepare(`SELECT ${rollen.fachSql('s')} FROM sheets s WHERE s.id = ?`).pluck().get(sheet.id);
      const felder = rollen.faecherMitLernfeldern(sheet.class_id).find((f) => f.fach === fach)?.lernfelder || [];
      if (!felder.some((l) => l.folder === lernfeld)) return res.status(400).json({ error: 'Dieses Lernfeld gehört nicht zum Fach der Prüfung.' });
      db.prepare('UPDATE sheets SET lernfeld = ? WHERE id = ?').run(lernfeld, sheet.id);
    }
    if (art !== undefined) db.prepare('UPDATE sheets SET art = ? WHERE id = ?').run(art, sheet.id);
    res.json({ ok: true });
  });

  const ensureRow = (sheetId) => db.prepare('INSERT OR IGNORE INTO exams (sheet_id) VALUES (?)').run(sheetId);

  api.get('/exams/:id', auth.requireTeacher, (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    const e = db.prepare('SELECT * FROM exams WHERE sheet_id = ?').get(sheet.id) || { state: 'bereit' };
    const copies = db
      .prepare(
        `SELECT c.id, c.student_id AS studentId, c.status, c.score, c.max_score AS maxScore, c.submitted_at AS submittedAt, u.display_name AS name,
                (SELECT updated_at FROM layers l WHERE l.copy_id = c.id AND l.kind = 'student') AS lastEdit
         FROM copies c JOIN users u ON u.id = c.student_id WHERE c.sheet_id = ? ORDER BY u.display_name`
      )
      .all(sheet.id);
    res.json({
      id: sheet.id,
      title: sheet.title,
      classId: sheet.class_id,
      state: e.state,
      hidden: !!e.hidden,
      startedAt: e.started_at,
      collectedAt: e.collected_at,
      releasedAt: e.released_at,
      otherRunning: (runningExam(sheet.class_id) && runningExam(sheet.class_id) !== sheet.id) || false,
      timer: require('./classroom').timerFor(sheet.class_id),
      copies: copies.map((c) => ({ ...c, extra: extraOf(sheet.class_id, sheet.id, c.studentId) })),
    });
  });

  api.post('/exams/:id/start', auth.requireTeacher, (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    if (sheet.kind !== 'pdf') return res.status(400).json({ error: 'Nur Arbeitsblätter (PDF/PowerPoint/Word) können Prüfung sein.' });
    const running = runningExam(sheet.class_id);
    if (running && running !== sheet.id) return res.status(409).json({ error: 'In dieser Klasse läuft schon eine andere Prüfung.' });
    ensureRow(sheet.id);
    const st = examState(sheet.id);
    if (st !== 'bereit' && st !== 'laeuft') return res.status(409).json({ error: 'Die Prüfung wurde schon eingesammelt.' });
    db.prepare("UPDATE exams SET state = 'laeuft', started_at = COALESCE(started_at, ?), started_by = ? WHERE sheet_id = ?").run(now(), req.user.id, sheet.id);
    db.prepare('UPDATE classes SET exam_sheet_id = ? WHERE id = ?').run(sheet.id, sheet.class_id);
    require('./quiz').beenden(sheet.class_id);
    require('./methoden').beenden(sheet.class_id);
    const n = distributeSheet(sheet.id);
    res.json({ ok: true, state: 'laeuft', verteilt: n });
  });

  // Alle noch offenen Kopien abgeben (mit Punktevorschlag), Sperre aufheben
  api.post('/exams/:id/collect', auth.requireTeacher, (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    if (examState(sheet.id) !== 'laeuft') return res.status(409).json({ error: 'Die Prüfung läuft nicht.' });
    const students = Array.isArray(req.body?.students) ? req.body.students.map(Number) : null;
    const n = collect(sheet, req.user.id, { students, ohneZuschlag: !!req.body?.ohneZuschlag });
    res.json({ ok: true, state: examState(sheet.id), eingesammelt: n });
  });

  // Zeitzuschlag (Nachteilsausgleich) je Schüler: Prozent der Bearbeitungszeit und/oder feste Minuten
  api.get('/classes/:id/zeitzuschlag', auth.requireTeacher, (req, res) => {
    const classId = Number(req.params.id);
    // Sehen dürfen ihn alle Lehrkräfte der Klasse, ändern nur die Leitungen
    if (!auth.teachesClass(req.user, classId)) return res.status(403).json({ error: 'Nur Lehrkräfte der Klasse.' });
    res.json(db.prepare('SELECT user_id AS userId, percent, minutes FROM time_extra WHERE class_id = ?').all(classId));
  });
  api.put('/classes/:id/zeitzuschlag', auth.requireTeacher, (req, res) => {
    const classId = Number(req.params.id);
    if (!auth.leadsClass(req.user, classId)) return res.status(403).json({ error: 'Den Zeitzuschlag legt die Klassenleitung fest.' });
    const uid = Number(req.body?.userId);
    if (!db.prepare("SELECT 1 FROM memberships WHERE class_id = ? AND user_id = ? AND role = 'student'").get(classId, uid)) return res.status(404).json({ error: 'Schüler nicht gefunden.' });
    const percent = Math.max(0, Math.min(200, Math.round(Number(req.body?.percent) || 0)));
    const minutes = Math.max(0, Math.min(240, Math.round(Number(req.body?.minutes) || 0)));
    if (!percent && !minutes) db.prepare('DELETE FROM time_extra WHERE class_id = ? AND user_id = ?').run(classId, uid);
    else db.prepare('INSERT INTO time_extra (class_id, user_id, percent, minutes) VALUES (?, ?, ?, ?) ON CONFLICT (class_id, user_id) DO UPDATE SET percent = excluded.percent, minutes = excluded.minutes').run(classId, uid, percent, minutes);
    require('./classroom').changed(classId);
    res.json({ ok: true, percent, minutes });
  });

  // Extra-Minuten für einzelne Schüler in dieser Prüfung (z. B. wer später kam)
  api.post('/exams/:id/extra', auth.requireTeacher, (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    const uid = Number(req.body?.studentId);
    const add = Math.round(Number(req.body?.minutes) || 0);
    if (!uid || !add || Math.abs(add) > 240) return res.status(400).json({ error: 'Minuten angeben.' });
    db.prepare('INSERT INTO exam_extra (sheet_id, user_id, minutes) VALUES (?, ?, ?) ON CONFLICT (sheet_id, user_id) DO UPDATE SET minutes = MAX(0, exam_extra.minutes + ?)').run(sheet.id, uid, Math.max(0, add), add);
    require('./classroom').changed(sheet.class_id);
    res.json({ ok: true, extra: extraOf(sheet.class_id, sheet.id, uid) });
  });

  // auch für den Unterrichts-Timer (läuft ab → einsammeln)
  collect = (sheet, userId, opts = {}) => {
    let n = 0;
    let copies = db.prepare("SELECT * FROM copies WHERE sheet_id = ? AND status IN ('offen', 'begonnen')").all(sheet.id);
    if (opts.students) copies = copies.filter((c) => opts.students.includes(c.student_id));
    if (opts.ohneZuschlag) copies = copies.filter((c) => !hasExtra(extraOf(sheet.class_id, sheet.id, c.student_id)));
    for (const c of copies) {
      const v = db.prepare('SELECT fields_json FROM versions WHERE id = ?').get(c.version_id);
      const fields = JSON.parse(v?.fields_json || '[]');
      if (fields.length) {
        const r = evaluate(fields, readLayer(c.id, 'student').data.answers || {});
        db.prepare('UPDATE copies SET score = ?, max_score = ?, results_json = ?, result_at = ? WHERE id = ?').run(r.score, r.max, JSON.stringify(r.results), now(), c.id);
      }
      setStatus(c.id, c.status, 'abgegeben', userId);
      n++;
    }
    // Erst wenn alle abgegeben haben, ist die Prüfung eingesammelt (vorher laufen Zeitzuschläge weiter)
    const open = db.prepare("SELECT COUNT(*) n FROM copies WHERE sheet_id = ? AND status IN ('offen', 'begonnen')").get(sheet.id).n;
    if (!open) {
      db.prepare("UPDATE exams SET state = 'eingesammelt', collected_at = ? WHERE sheet_id = ?").run(now(), sheet.id);
      db.prepare('UPDATE classes SET exam_sheet_id = NULL WHERE id = ? AND exam_sheet_id = ?').run(sheet.class_id, sheet.id);
    }
    require('./classroom').changed(sheet.class_id);
    return n;
  };

  api.post('/exams/:id/release', auth.requireTeacher, (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    const st = examState(sheet.id);
    if (st === 'bereit' || st === 'laeuft') return res.status(409).json({ error: 'Erst einsammeln, dann freigeben.' });
    const back = req.body?.back === true;
    db.prepare('UPDATE exams SET state = ?, released_at = ? WHERE sheet_id = ?').run(back ? 'eingesammelt' : 'freigegeben', back ? null : now(), sheet.id);
    if (!back) {
      const push = require('./push');
      for (const c of db.prepare("SELECT * FROM copies WHERE sheet_id = ? AND status IN ('abgegeben','korrigiert')").all(sheet.id)) push.corrected(c);
    }
    res.json({ ok: true, state: back ? 'eingesammelt' : 'freigegeben' });
  });

  // Bei den Schülern aus dem Heft nehmen bzw. wieder hineinlegen; Kopien und Korrektur bleiben erhalten
  api.post('/exams/:id/hide', auth.requireTeacher, (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    const st = examState(sheet.id);
    if (st === 'bereit' || st === 'laeuft') return res.status(409).json({ error: 'Erst einsammeln.' });
    const hidden = req.body?.hidden !== false;
    db.prepare('UPDATE exams SET hidden = ? WHERE sheet_id = ?').run(hidden ? 1 : 0, sheet.id);
    res.json({ ok: true, hidden });
  });

  // Alle Prüfungen: ZIP mit einer PDF je Schüler und einer Gesamt-PDF
  api.get('/exams/:id/export.zip', auth.requireTeacher, async (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    const JSZip = require('jszip');
    const { PDFDocument } = require('pdf-lib');
    const fs = require('fs');
    const path = require('path');
    const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(sheet.class_id);
    const stand = standVon(sheet.id);
    const copies = db
      .prepare('SELECT c.id, u.username, u.display_name AS name FROM copies c JOIN users u ON u.id = c.student_id WHERE c.sheet_id = ? ORDER BY u.display_name')
      .all(sheet.id);
    const safe = (s) => String(s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    const zip = new JSZip();
    const all = await PDFDocument.create();
    const namen = copies.map((c) => safe(c.name).toLowerCase());
    for (const c of copies) {
      const buf = await exportCopy(c.id);
      // Gleicher Name zweimal: Benutzername dazu, sonst überschreibt eine Datei die andere
      const wer = namen.filter((n) => n === safe(c.name).toLowerCase()).length > 1 ? `${safe(c.name)} (${safe(c.username)})` : safe(c.name);
      zip.file(`${wer} - ${safe(sheet.title)}.pdf`, buf);
      // Sprachnachrichten passen in kein PDF
      db.prepare("SELECT audio_file FROM feedback WHERE copy_id = ? AND kind = 'audio' AND audio_file IS NOT NULL ORDER BY id").pluck().all(c.id).forEach((f, i) => {
        zip.file(`${wer} - Sprachnachricht ${i + 1}${path.extname(f)}`, fs.readFileSync(path.join(require('./config').AUDIO_DIR, f)));
      });
      const doc = await PDFDocument.load(buf);
      for (const p of await all.copyPages(doc, doc.getPageIndices())) all.addPage(p);
    }
    if (copies.length) {
      zip.file(`_Alle - ${safe(sheet.title)}.pdf`, Buffer.from(await all.save()));
      zip.file(`_Ergebnisse - ${safe(sheet.title)}.pdf`, await exportExamOverview(sheet.id));
    }
    const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const name = `${safe(cls?.name || '')} ${safe(sheet.title)}.zip`.trim();
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', `attachment; filename="${name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.set('X-Heft-Stand', stand);
    res.set('Cache-Control', 'private, no-store');
    // Erst wenn alles übertragen ist, gilt dieser Stand als gesichert
    res.on('finish', () => db.prepare('UPDATE exams SET gesichert_stand = ? WHERE sheet_id = ?').run(stand, sheet.id));
    res.send(out);
  });

  // Alle Abgaben löschen, nachdem genau dieser Stand als PDF heruntergeladen ist
  api.post('/exams/:id/loeschen', auth.requireTeacher, (req, res) => {
    const sheet = teacherOf(req, res);
    if (!sheet) return;
    const st = examState(sheet.id);
    if (st !== 'eingesammelt' && st !== 'freigegeben') return res.status(409).json({ error: 'Erst einsammeln.' });
    if (req.body?.gesichert !== true) return res.status(400).json({ error: 'Bitte bestätigen, dass die PDFs gesichert sind.' });
    const stand = db.prepare('SELECT gesichert_stand FROM exams WHERE sheet_id = ?').pluck().get(sheet.id);
    if (!stand || stand !== req.body?.stand) return res.status(409).json({ error: 'Die PDFs sind noch nicht heruntergeladen. Es wurde nichts gelöscht.' });
    if (stand !== standVon(sheet.id)) return res.status(409).json({ error: 'Seit dem Herunterladen hat sich etwas geändert. Bitte noch einmal herunterladen. Es wurde nichts gelöscht.' });
    const kopien = db.prepare('SELECT id FROM copies WHERE sheet_id = ?').pluck().all(sheet.id);
    const r = require('./loeschen').loeschen({ kopien });
    protokoll.merken(req.user, 'loeschen', `Prüfung gelöscht: ${sheet.title}, ${db.prepare('SELECT name FROM classes WHERE id = ?').pluck().get(sheet.class_id)} (${kopien.length} Abgaben)`);
    require('./classroom').changed(sheet.class_id);
    res.json({ ok: true, abgaben: kopien.length, dateien: r.dateien });
  });
}

module.exports = { register, ARTEN, angaben, deletedAt, collectRunning, extraOf, extraMs, hasExtra, isExamFolder, isHidden, examState, runningExam, isExamSheet, studentBlock, hideResults };
