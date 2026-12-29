// Fehlerübersicht: Welche Aufgaben eines Blatts sind oft falsch? Aus den Durchgängen der Selbstkontrolle und den Abgaben.
// Ohne Namen, damit die Lehrkraft sie auch am Beamer zeigen kann. Es wird nichts zusätzlich gespeichert.
//   erst  = erster Durchgang, in dem das Feld ausgefüllt war (so gut saß es vor der Selbstkontrolle)
//   letzt = letzter Durchgang, bevor die Lösung angesehen wurde (zählt auch bei den Punkten)
const db = require('./db');
const auth = require('./auth');
const exams = require('./exams');
const { evaluate, checkGroups } = require('./pptx');

const leer = (v) => v == null || v === false || String(v).trim() === '';
const wort = (v) => String(v).trim().replace(/\s+/g, ' ').slice(0, 60);

// Was zusammen eine Antwort ist: ein Eingabefeld oder alle Kästchen einer Ankreuzfrage. Freitext wird nicht geprüft.
function einheiten(fields) {
  const groups = checkGroups(fields);
  const inGroup = new Set(groups.flat().map((f) => f.id));
  const box = (list) => {
    const x = Math.min(...list.map((f) => f.x)), y = Math.min(...list.map((f) => f.y));
    return { x, y, w: Math.max(...list.map((f) => f.x + f.w)) - x, h: Math.max(...list.map((f) => f.y + f.h)) - y };
  };
  return [
    ...fields.filter((f) => f.type !== 'frei' && !inGroup.has(f.id)).map((f) => ({ page: f.page, art: f.type, ids: [f.id], loesung: f.type === 'check' ? '' : f.solution, ...box([f]) })),
    ...groups.map((g) => ({ page: g[0].page, art: 'check', ids: g.map((f) => f.id), loesung: '', ...box(g) })),
  ].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
}

// r = richtig, f = falsch, '' = nicht ausgefüllt
function stand(units, fields, answers) {
  const { results } = evaluate(fields, answers);
  return units.map((u) => (u.ids.every((id) => leer(answers[id])) ? '' : u.ids.every((id) => results[id]) ? 'r' : 'f'));
}

function auswerten(sheet) {
  const version = db.prepare('SELECT id, fields_json FROM versions WHERE id = ?').get(sheet.current_version_id);
  const fields = JSON.parse(version?.fields_json || '[]');
  const units = einheiten(fields);
  const max = evaluate(fields, {}).max;
  const out = { units, erst: [], letzt: [], andere: 0, schueler: 0 };
  const falsch = { erst: units.map(() => new Map()), letzt: units.map(() => new Map()) };
  const zaehlen = (art, st, answersOf) => {
    out[art].push(st);
    st.forEach((s, i) => {
      if (s !== 'f' || units[i].art === 'check') return;
      const w = wort(answersOf(i)[units[i].ids[0]]);
      const k = w.toLowerCase();
      const m = falsch[art][i];
      m.set(k, { text: m.get(k)?.text || w, n: (m.get(k)?.n || 0) + 1 });
    });
  };
  for (const c of db.prepare('SELECT * FROM copies WHERE sheet_id = ?').all(sheet.id)) {
    out.schueler++;
    // Nur Durchgänge zur heutigen Fassung: In einer älteren können dieselben Feldnummern andere Aufgaben sein
    const all = db.prepare('SELECT answers, max, after_solution FROM checks WHERE copy_id = ? ORDER BY id').all(c.id);
    let runs = all.filter((r) => !r.after_solution && r.max === max).map((r) => JSON.parse(r.answers));
    // Prüfungen haben keine Durchgänge: die abgegebenen Antworten
    if (!all.length && ['abgegeben', 'korrigiert'].includes(c.status)) {
      runs = [JSON.parse(db.prepare("SELECT data FROM layers WHERE copy_id = ? AND kind = 'student'").pluck().get(c.id) || '{}').answers || {}];
    }
    if (c.version_id !== version?.id) {
      if (all.length || runs.length) out.andere++;
      continue;
    }
    if (!runs.length) continue;
    const st = runs.map((a) => stand(units, fields, a));
    const first = units.map((_, i) => st.findIndex((s) => s[i]));
    zaehlen('erst', first.map((k, i) => (k < 0 ? '' : st[k][i])), (i) => runs[first[i]]);
    zaehlen('letzt', st.at(-1), () => runs.at(-1));
  }
  // Reihenfolge verrät sonst, wer es war
  for (const k of ['erst', 'letzt']) out[k].sort((a, b) => a.join().localeCompare(b.join()));
  const top = (m) => [...m.values()].sort((a, b) => b.n - a.n || a.text.localeCompare(b.text, 'de')).slice(0, 3);
  out.falsch = { erst: falsch.erst.map(top), letzt: falsch.letzt.map(top) };
  return out;
}

function register(api) {
  api.get('/sheets/:id/fehler', auth.requireTeacher, (req, res) => {
    const s = db.prepare('SELECT s.*, v.pages_json, c.name AS className FROM sheets s LEFT JOIN versions v ON v.id = s.current_version_id JOIN classes c ON c.id = s.class_id WHERE s.id = ?').get(Number(req.params.id));
    if (!s || s.kind !== 'pdf' || !auth.teachesSheet(req.user, s.id)) return res.status(404).json({ error: 'Blatt nicht gefunden.' });
    res.json({
      sheet: { id: s.id, title: s.title, classId: s.class_id, className: s.className, versionId: s.current_version_id, pages: JSON.parse(s.pages_json || '[]'), exam: exams.isExamSheet(s.id) },
      ...auswerten(s),
    });
  });
}

module.exports = { register, auswerten, einheiten };
