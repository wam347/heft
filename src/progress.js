// Lernstand je Lernfeld: Punkte (Selbstkontrolle, Webapps, Prüfungen), Abgaben und Lernkarten je Schüler.
const db = require('./db');
const auth = require('./auth');
const { doneSql, scoreSql, maxSql, runsSql } = require('./selfcheck');
const { countsSql } = require('./themen');
const rollen = require('./rollen');

// user: Lehrkraft, die nur ihre Fächer sieht (ohne Angabe: alles)
function compute(classId, user = null) {
  const students = db
    .prepare("SELECT u.id, u.display_name name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'student' ORDER BY u.display_name COLLATE NOCASE")
    .all(classId);
  const rows = db
    .prepare(
      `SELECT c.student_id sid, c.status, ${scoreSql} score, ${maxSql} max, ${doneSql} finished, ${runsSql} runs, s.kind, sec.title secTitle, sec.area, sec.sort
       FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id
       WHERE s.class_id = ? AND ${countsSql('s', 'c')} AND s.kind IN ('pdf', 'webapp', 'karten') AND sec.area IN ('bibliothek', 'pruefung')
         AND ${user ? rollen.sichtSql(user) : '1'}`
    )
    .all(classId);
  const order = new Map();
  const lfOf = (r) => (r.area === 'pruefung' ? 'Prüfungen' : (r.secTitle || 'Allgemein').split(' › ')[0].trim() || 'Allgemein');
  const data = new Map(students.map((s) => [s.id, {}]));
  for (const r of rows) {
    const lf = lfOf(r);
    if (!order.has(lf)) order.set(lf, (r.area === 'pruefung' ? 'zz' : '') + (r.sort || lf));
    const st = data.get(r.sid);
    if (!st) continue;
    const x = (st[lf] ||= { done: 0, total: 0, score: 0, max: 0, kl: 0, kt: 0 });
    const submitted = ['abgegeben', 'korrigiert'].includes(r.status);
    if (r.kind === 'karten') {
      x.kl += r.score || 0;
      x.kt += r.max || 0;
      continue;
    }
    if (r.area === 'pruefung' && r.status === 'offen') continue; // noch nicht geschrieben
    x.total++;
    if (r.finished) x.done++;
    if (r.score != null && r.max && (submitted || r.runs || r.kind === 'webapp')) {
      x.score += r.score;
      x.max += r.max;
    }
  }
  const lfs = [...order.entries()].sort((a, b) => a[1].localeCompare(b[1], 'de', { numeric: true })).map(([k]) => k);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
  const out = students.map((s) => {
    const lf = {};
    for (const k of lfs) {
      const x = data.get(s.id)[k] || { done: 0, total: 0, score: 0, max: 0, kl: 0, kt: 0 };
      lf[k] = { done: x.done, total: x.total, points: pct(x.score, x.max), score: Math.round(x.score * 10) / 10, max: x.max, karten: pct(x.kl, x.kt), kl: x.kl, kt: x.kt };
    }
    return { id: s.id, name: s.name, lf };
  });
  const avg = {};
  for (const k of lfs) {
    const vals = (f) => out.map((s) => s.lf[k][f]).filter((v) => v != null);
    const mean = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
    avg[k] = {
      points: mean(vals('points')),
      karten: mean(vals('karten')),
      done: mean(out.filter((s) => s.lf[k].total).map((s) => Math.round((s.lf[k].done / s.lf[k].total) * 100))),
    };
  }
  return { lernfelder: lfs, students: out, avg };
}

function register(api) {
  api.get('/classes/:id/lernstand', auth.requireUser, (req, res) => {
    const id = Number(req.params.id);
    const cls = db.prepare('SELECT id, name FROM classes WHERE id = ?').get(id);
    if (!cls || !auth.memberOfClass(req.user, id)) return res.status(403).json({ error: 'Kein Zugriff.' });
    const teacher = auth.teachesClass(req.user, id);
    const r = compute(id, teacher ? req.user : null);
    // Schüler sehen nur sich selbst und den Klassendurchschnitt
    if (!teacher) r.students = r.students.filter((s) => s.id === req.user.id);
    res.json({ class: cls, teacher, ...r });
  });
}

module.exports = { register, compute };
