// Selbstkorrektur: Schüler kontrollieren ihr Blatt selbst, so oft sie wollen. Jeder Durchgang wird mit Punkten gespeichert.
// Je Blatt einstellbar: Selbstkorrektur (normal an) und Abgabepflicht (normal aus). Prüfungen sind ausgenommen.
const db = require('./db');
const auth = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS checks (
  id INTEGER PRIMARY KEY,
  copy_id INTEGER NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'kontrolle', -- 'kontrolle' | 'abgabe'
  at TEXT NOT NULL,
  score REAL NOT NULL,
  max REAL NOT NULL,
  filled INTEGER NOT NULL,        -- ausgefüllte Felder (ohne Freitext und Ankreuzfelder)
  total INTEGER NOT NULL,
  after_solution INTEGER NOT NULL DEFAULT 0, -- 1 = Lösung war vorher schon angesehen
  answers TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS checks_copy ON checks(copy_id);
`);

const bad = (res, code, msg) => res.status(code).json({ error: msg });
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const DONE = ['abgegeben', 'korrigiert'];
const val = (v) => (v == null || v === false ? '' : typeof v === 'string' ? v.trim() : v);
const same = (a, b) => val(a) === val(b);

// SQL (Aliase: c = copies, s = sheets). Erledigt = abgegeben – oder, ohne Abgabepflicht, selbst kontrolliert und dabei
// mindestens zur Hälfte ausgefüllt. Blätter ohne Kontrollmöglichkeit und ohne Abgabepflicht: sobald angefangen.
const doneSql = `(c.status IN ('abgegeben','korrigiert') OR (s.must_submit = 0 AND s.kind = 'pdf'
  AND (SELECT sx.area FROM sections sx WHERE sx.id = s.section_id) != 'pruefung'
  AND (EXISTS (SELECT 1 FROM checks kx WHERE kx.copy_id = c.id AND kx.filled * 2 >= kx.total)
    OR (c.status = 'begonnen' AND (s.no_selfcheck = 1 OR NOT EXISTS (SELECT 1 FROM versions vx WHERE vx.id = s.current_version_id AND vx.fields_json != '[]'))))))`;
// Es zählt der letzte Durchgang, bevor die Lösung angesehen wurde (ohne Durchgänge: die Punkte der Abgabe)
const counted = (col, fallback) => `COALESCE((SELECT kx.${col} FROM checks kx WHERE kx.copy_id = c.id AND kx.after_solution = 0 ORDER BY kx.id DESC LIMIT 1), c.${fallback})`;
const scoreSql = counted('score', 'score');
const maxSql = counted('max', 'max_score');
const runsSql = '(SELECT COUNT(*) FROM checks kx WHERE kx.copy_id = c.id)';

const publicRun = (r) => ({ id: r.id, kind: r.kind, at: r.at, score: r.score, max: r.max, filled: r.filled, total: r.total, afterSolution: !!r.after_solution });
const lastRun = (copyId) => db.prepare('SELECT * FROM checks WHERE copy_id = ? ORDER BY id DESC LIMIT 1').get(copyId);
const runsOf = (copyId) => db.prepare('SELECT * FROM checks WHERE copy_id = ? ORDER BY id').all(copyId).map(publicRun);

function record(copy, fields, answers, result, kind) {
  const last = lastRun(copy.id);
  // Nichts geändert: kein neuer Durchgang
  if (last && last.max === result.max && last.score === result.score && fields.every((f) => same(JSON.parse(last.answers)[f.id], answers[f.id]))) return false;
  const typed = fields.filter((f) => !['check', 'frei'].includes(f.type));
  const boxes = fields.filter((f) => f.type === 'check');
  let filled = typed.filter((f) => val(answers[f.id]) !== '').length;
  let total = typed.length;
  if (!total && boxes.length) {
    total = 1;
    filled = boxes.some((f) => answers[f.id]) ? 1 : 0;
  }
  const keep = Object.fromEntries(fields.filter((f) => answers[f.id] !== undefined).map((f) => [f.id, answers[f.id]]));
  db.prepare('INSERT INTO checks (copy_id, kind, at, score, max, filled, total, after_solution, answers) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    copy.id, kind, now(), result.score, result.max, filled, total, copy.solution_at ? 1 : 0, JSON.stringify(keep));
  return true;
}

// Stand für ein noch nicht abgegebenes Blatt: Häkchen nur an Feldern, die seit der Kontrolle unverändert sind
function liveState(copy, answers) {
  if (DONE.includes(copy.status)) return null;
  const last = lastRun(copy.id);
  if (!last || !copy.results_json) return null;
  const old = JSON.parse(last.answers);
  const results = Object.fromEntries(Object.entries(JSON.parse(copy.results_json)).filter(([id]) => same(old[id], answers?.[id])));
  return { results, score: last.score, max: last.max, solution: !!copy.solution_at };
}

const settings = (sheet) => ({ selfCheck: !sheet.no_selfcheck, mustSubmit: !!sheet.must_submit });

function register(api, { evaluate, readLayer, setStatus }) {
  const isExam = (id) => require('./exams').isExamSheet(id);

  // Ankreuzfelder der Lehrkraft
  api.put('/sheets/:id/abgabe', auth.requireTeacher, (req, res) => {
    const s = db.prepare('SELECT * FROM sheets WHERE id = ?').get(Number(req.params.id));
    if (!s || !auth.teachesSheet(req.user, s.id)) return bad(res, 404, 'Blatt nicht gefunden.');
    if (isExam(s.id)) return bad(res, 400, 'Prüfungen werden immer abgegeben.');
    const { selfCheck = !s.no_selfcheck, mustSubmit = !!s.must_submit } = req.body || {};
    db.prepare('UPDATE sheets SET no_selfcheck = ?, must_submit = ? WHERE id = ?').run(selfCheck ? 0 : 1, mustSubmit ? 1 : 0, s.id);
    res.json({ selfCheck: !!selfCheck, mustSubmit: !!mustSubmit });
  });

  // Gemeinsame Prüfung: eigenes, offenes Blatt mit Lösungsfeldern und erlaubter Selbstkorrektur
  const open = (req, res) => {
    const { copy, role, blocked } = auth.copyAccess(req.user, Number(req.params.id));
    if (!copy) return void bad(res, blocked ? 403 : 404, blocked || 'Blatt nicht gefunden.');
    if (role !== 'student') return void bad(res, 403, 'Nur der Schüler kontrolliert sein Blatt.');
    if (copy.archived) return void bad(res, 409, 'Das Lernportfolio ist im Archiv – nur lesen.');
    if (DONE.includes(copy.status)) return void bad(res, 409, 'Das Blatt ist schon abgegeben.');
    const sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(copy.sheet_id);
    if (sheet.kind !== 'pdf' || isExam(sheet.id) || sheet.no_selfcheck) return void bad(res, 403, 'Für dieses Blatt ist keine Selbstkorrektur vorgesehen.');
    const fields = JSON.parse(db.prepare('SELECT fields_json FROM versions WHERE id = ?').get(copy.version_id)?.fields_json || '[]');
    if (!fields.length) return void bad(res, 400, 'Dieses Blatt hat keine Lösungsfelder.');
    return { copy, fields };
  };

  api.post('/copies/:id/kontrolle', auth.requireUser, (req, res) => {
    const x = open(req, res);
    if (!x) return;
    const answers = readLayer(x.copy.id, 'student').data.answers || {};
    const r = evaluate(x.fields, answers);
    const fresh = record(x.copy, x.fields, answers, r, 'kontrolle');
    db.prepare('UPDATE copies SET score = ?, max_score = ?, results_json = ?, result_at = ? WHERE id = ?').run(r.score, r.max, JSON.stringify(r.results), now(), x.copy.id);
    if (x.copy.status === 'offen') setStatus(x.copy.id, 'offen', 'begonnen', req.user.id);
    res.json({ ok: true, score: r.score, maxScore: r.max, results: r.results, fresh, runs: runsOf(x.copy.id), ki: require('./ki').automatisch(x.copy) });
  });

  // Lösung ansehen: erst nach einer Kontrolle; spätere Durchgänge sind als „nach Lösung“ gekennzeichnet
  api.post('/copies/:id/loesung', auth.requireUser, (req, res) => {
    const x = open(req, res);
    if (!x) return;
    if (!lastRun(x.copy.id)) return bad(res, 409, 'Erst kontrollieren, dann die Lösung ansehen.');
    if (!x.copy.solution_at) db.prepare('UPDATE copies SET solution_at = ? WHERE id = ?').run(now(), x.copy.id);
    res.json({ ok: true, fields: x.fields });
  });
}

module.exports = { register, record, runsOf, liveState, settings, doneSql, scoreSql, maxSql, runsSql, publicRun };
