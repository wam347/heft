// Live-Quiz am Beamer: Fragen aus Lernkarten und Wortspeicher, alle antworten auf dem eigenen Gerät.
// Alles steht nur im Arbeitsspeicher: Namen, Antworten und Punkte sind weg, sobald das Quiz beendet ist, der Server
// neu startet oder zwei Stunden nichts passiert. Nichts davon kommt in Datenbank, Sicherung, Lernstand oder Protokoll.
// Am Beamer stehen nur die ersten fünf. Den eigenen Platz sieht jeder nur auf seinem Gerät.
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');

const ANTWORTEN = 4;
const RUHE_MS = 2 * 3600e3;
const TOP = 5;
const ANZAHL = [5, 10, 15, 20];
const SEKUNDEN = [15, 20, 30, 45, 60];
const quizze = new Map(); // Klasse → laufendes Quiz
const bad = (res, code, msg) => res.status(code).json({ error: msg });
const norm = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
const mischen = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const k = crypto.randomInt(i + 1);
    [a[i], a[k]] = [a[k], a[i]];
  }
  return a;
};
const pruefung = (classId) => !!require('./exams').runningExam(classId);

// ---------- Fragen ----------
// Karten mit Bild oder sehr langer Antwort passen nicht auf vier Knöpfe
const brauchbar = (p) => p.f && p.a && p.f.length <= 220 && p.a.length <= 110 && norm(p.f) !== norm(p.a);
const ausKarten = (cards) => cards.filter((c) => !c.fi && !c.bi).map((c) => ({ f: c.f, a: c.b })).filter(brauchbar);
const ausVokabeln = (list, art) => list.map((v) => (art === 'englisch' ? { f: `Wie heißt das auf Englisch: ${v.term}?`, a: v.en, ok: v.term && v.en } : { f: v.meaning, a: v.term, ok: v.term && v.meaning })).filter((p) => p.ok).filter(brauchbar);

// Drei falsche Antworten aus demselben Stapel, möglichst ähnlich lang, damit die richtige nicht auffällt
function falsche(p, pool) {
  const auch = new Set(pool.filter((x) => norm(x.f) === norm(p.f)).map((x) => norm(x.a))); // andere richtige Antworten auf dieselbe Frage
  auch.add(norm(p.a));
  const da = new Set(auch);
  const andere = [];
  for (const x of mischen(pool)) {
    if (da.has(norm(x.a))) continue;
    da.add(norm(x.a));
    andere.push(x);
  }
  const fern = (x) => (x.stapel === p.stapel ? 0 : 1000) + Math.abs(x.a.length - p.a.length);
  return mischen(andere.sort((a, b) => fern(a) - fern(b)).slice(0, 6)).slice(0, ANTWORTEN - 1).map((x) => x.a);
}
function fragenBauen(stapel, anzahl) {
  const pool = stapel.flatMap((s, i) => s.map((p) => ({ ...p, stapel: i })));
  const gesehen = new Set();
  const out = [];
  for (const p of mischen(pool)) {
    if (gesehen.has(norm(p.f))) continue;
    gesehen.add(norm(p.f));
    const f = falsche(p, pool);
    if (f.length < ANTWORTEN - 1) continue;
    const antworten = mischen([p.a, ...f]);
    out.push({ frage: p.f, antworten, richtig: antworten.indexOf(p.a) });
    if (out.length >= anzahl) break;
  }
  return out;
}

function quellen(user, classId) {
  const cards = require('./cards');
  const vocab = require('./vocab');
  const out = [];
  for (const d of cards.decksFor(user, classId)) {
    const n = ausKarten(cards.loadDeck(user, d.key)?.cards || []).length;
    if (n) out.push({ key: d.key, art: 'karten', titel: d.title, pfad: d.kind === 'sheet' ? d.folder : 'eigene', ordner: d.kind === 'sheet' ? d.section : 'Eigene und geteilte Stapel', n });
  }
  for (const g of vocab.quizGroups(user, classId)) {
    const n = ausVokabeln(g.entries, 'begriff').length;
    // Unterkapitel („…/#3.5.1“) ist im Baum kein eigener Ordner: Der Wortspeicher liegt neben den Lernkarten
    const unter = g.folder.includes('/#');
    if (n) out.push({ key: `v:${g.folder}`, art: 'vokabeln', titel: g.title, pfad: unter ? g.folder.slice(0, g.folder.indexOf('/#')) : g.folder, ordner: unter || !g.folder ? g.section : [g.section, g.title].filter(Boolean).join(' › '), n, englisch: ausVokabeln(g.entries, 'englisch').length });
  }
  // Ordner in der Reihenfolge des Lernportfolios, Eigenes am Ende
  const order = new Map(vocab.foldersOf(classId).map((f, i) => [f.folder, i]));
  const rang = (q) => order.get(q.pfad) ?? (q.pfad && q.pfad !== 'eigene' ? 1e6 : 1e7);
  return out.sort((a, b) => rang(a) - rang(b));
}
function stapelLesen(user, classId, keys, vokabelArt) {
  const groups = keys.some((k) => k.startsWith('v:')) ? require('./vocab').quizGroups(user, classId) : [];
  const erlaubt = new Set(require('./cards').decksFor(user, classId).map((d) => d.key));
  return keys.map((k) => {
    if (k.startsWith('v:')) return ausVokabeln(groups.find((g) => g.folder === k.slice(2))?.entries || [], vokabelArt);
    return erlaubt.has(k) ? ausKarten(require('./cards').loadDeck(user, k)?.cards || []) : [];
  }).filter((s) => s.length);
}

// ---------- Ablauf ----------
const rangliste = (q) => [...q.spieler.values()].sort((a, b) => b.punkte - a.punkte || a.name.localeCompare(b.name, 'de'));
const platz = (q, s) => 1 + [...q.spieler.values()].filter((x) => x.punkte > s.punkte).length;

function view(classId, user) {
  const q = quizze.get(classId);
  if (!q || pruefung(classId) || !auth.memberOfClass(user, classId)) return null; // auch nicht nach einem Klassenwechsel
  const teacher = auth.teachesClass(user, classId);
  const f = q.fragen[q.nr];
  const offen = q.phase === 'frage';
  const out = { id: q.id, classId, phase: q.phase, nr: q.nr + 1, anzahl: q.fragen.length, dabei: q.spieler.size, teacher, now: Date.now() };
  if (offen || q.phase === 'loesung') {
    Object.assign(out, { frage: f.frage, antworten: f.antworten, endsAt: q.endsAt, sekunden: q.sekunden, geantwortet: q.antworten.size });
    if (!offen) {
      out.richtig = f.richtig;
      out.verteilung = f.antworten.map((_, i) => [...q.antworten.values()].filter((a) => a.i === i).length);
    }
  }
  if (q.phase === 'loesung' || q.phase === 'ende') out.top = rangliste(q).filter((s) => s.punkte > 0).slice(0, TOP).map((s) => ({ name: s.name, punkte: s.punkte, platz: platz(q, s) }));
  if (teacher && q.phase === 'lobby') out.namen = [...q.spieler.values()].map((s) => s.name);
  const ich = q.spieler.get(user.id);
  if (ich) {
    const a = q.antworten.get(user.id);
    out.ich = { punkte: ich.punkte, richtige: ich.richtige, antwort: a ? a.i : null };
    if (q.phase === 'loesung') out.ich.plus = a?.plus || 0;
    if (q.phase === 'loesung' || q.phase === 'ende') out.ich.platz = platz(q, ich);
  }
  return out;
}
const melden = (classId) => require('./classroom').each(classId, (user) => ({ type: 'quiz', classId, quiz: view(classId, user) }));

function ruhe(q) {
  clearTimeout(q.ruhe);
  q.ruhe = setTimeout(() => beenden(q.classId), RUHE_MS);
  q.ruhe.unref?.();
}
function beenden(classId) {
  const q = quizze.get(classId);
  if (!q) return;
  clearTimeout(q.uhr);
  clearTimeout(q.ruhe);
  quizze.delete(classId);
  melden(classId);
}
function frageStarten(q) {
  q.nr++;
  q.phase = 'frage';
  q.antworten = new Map();
  q.startAt = Date.now();
  q.endsAt = q.startAt + q.sekunden * 1000;
  clearTimeout(q.uhr);
  const nr = q.nr;
  q.uhr = setTimeout(() => {
    if (quizze.get(q.classId) === q && q.phase === 'frage' && q.nr === nr) aufloesen(q);
  }, q.sekunden * 1000 + 400); // kleine Reserve für langsames WLAN
  q.uhr.unref?.();
}
function aufloesen(q) {
  clearTimeout(q.uhr);
  const { richtig } = q.fragen[q.nr];
  for (const [id, a] of q.antworten) {
    const s = q.spieler.get(id);
    if (!s || a.i !== richtig) continue;
    // Richtig zählt am meisten, Tempo nur ein wenig: Wer länger liest, soll nicht chancenlos sein
    a.plus = 700 + Math.round(300 * a.rest);
    s.punkte += a.plus;
    s.richtige++;
  }
  q.phase = 'loesung';
  melden(q.classId);
}

function register(api) {
  const klasse = (req, res, teacher) => {
    const id = Number(req.params.id);
    if (teacher ? !auth.teachesClass(req.user, id) : !auth.memberOfClass(req.user, id)) return void bad(res, 403, teacher ? 'Nur Lehrkräfte der Klasse.' : 'Kein Zugriff.');
    return id;
  };

  api.get('/classes/:id/quiz', auth.requireUser, (req, res) => {
    const id = klasse(req, res);
    if (id) res.json({ quiz: view(id, req.user) });
  });
  api.get('/classes/:id/quiz/quellen', auth.requireUser, (req, res) => {
    const id = klasse(req, res, true);
    if (id) res.json({ quellen: quellen(req.user, id), anzahl: ANZAHL, sekunden: SEKUNDEN });
  });

  api.post('/classes/:id/quiz', auth.requireUser, (req, res) => {
    const id = klasse(req, res, true);
    if (!id) return;
    if (db.prepare('SELECT archived FROM classes WHERE id = ?').get(id)?.archived) return bad(res, 409, 'Die Klasse ist im Archiv.');
    if (pruefung(id)) return bad(res, 409, 'Gerade läuft eine Prüfung.');
    if (quizze.has(id)) return bad(res, 409, 'In dieser Klasse läuft schon ein Quiz.');
    const keys = [...new Set((Array.isArray(req.body?.quellen) ? req.body.quellen : []).map(String))].slice(0, 100);
    if (!keys.length) return bad(res, 400, 'Bitte mindestens einen Stapel auswählen.');
    const anzahl = ANZAHL.includes(Number(req.body?.anzahl)) ? Number(req.body.anzahl) : 10;
    const sekunden = SEKUNDEN.includes(Number(req.body?.sekunden)) ? Number(req.body.sekunden) : 30;
    const fragen = fragenBauen(stapelLesen(req.user, id, keys, req.body?.vokabeln === 'englisch' ? 'englisch' : 'begriff'), anzahl);
    if (!fragen.length) return bad(res, 400, 'Für ein Quiz braucht es mindestens vier Karten mit verschiedenen Antworten. Bitte noch einen Stapel dazunehmen.');
    const q = { id: crypto.randomUUID(), classId: id, phase: 'lobby', nr: -1, fragen, sekunden, spieler: new Map(), antworten: new Map() };
    quizze.set(id, q);
    ruhe(q);
    melden(id);
    res.json({ quiz: view(id, req.user) });
  });

  // Nächster Schritt. „von“ ist der Stand, den die Lehrkraft gerade sieht: Ein Doppelklick überspringt so keine Frage.
  api.post('/classes/:id/quiz/weiter', auth.requireUser, (req, res) => {
    const id = klasse(req, res, true);
    if (!id) return;
    const q = quizze.get(id);
    if (!q) return bad(res, 404, 'Es läuft kein Quiz.');
    if (pruefung(id)) return bad(res, 409, 'Gerade läuft eine Prüfung.');
    if (req.body?.von === `${q.phase}:${q.nr + 1}`) {
      ruhe(q);
      if (q.phase === 'frage') aufloesen(q);
      else if (q.phase !== 'ende') {
        if (q.nr + 1 < q.fragen.length) frageStarten(q);
        else q.phase = 'ende';
        melden(id);
      }
    }
    res.json({ quiz: view(id, req.user) });
  });
  api.delete('/classes/:id/quiz', auth.requireUser, (req, res) => {
    const id = klasse(req, res, true);
    if (!id) return;
    beenden(id);
    res.json({ ok: true });
  });

  const mitspielen = (req, res) => {
    const id = klasse(req, res);
    if (!id) return;
    if (auth.teachesClass(req.user, id)) return void bad(res, 403, 'Lehrkräfte spielen nicht mit.');
    const q = quizze.get(id);
    if (pruefung(id) || !q || q.id !== req.body?.quiz) return void bad(res, 409, 'Das Quiz ist schon vorbei.');
    return q;
  };
  api.post('/classes/:id/quiz/dabei', auth.requireUser, (req, res) => {
    const q = mitspielen(req, res);
    if (!q) return;
    if (q.phase === 'ende') return bad(res, 409, 'Das Quiz ist schon vorbei.');
    if (!q.spieler.has(req.user.id)) {
      q.spieler.set(req.user.id, { name: req.user.display_name, punkte: 0, richtige: 0 });
      melden(q.classId);
    }
    res.json({ quiz: view(q.classId, req.user) });
  });
  api.post('/classes/:id/quiz/antwort', auth.requireUser, (req, res) => {
    const q = mitspielen(req, res);
    if (!q) return;
    if (!q.spieler.has(req.user.id)) return bad(res, 409, 'Bitte zuerst auf „Mitspielen“ tippen.');
    if (q.phase !== 'frage' || Number(req.body?.nr) !== q.nr + 1) return bad(res, 409, 'Die Zeit ist um.');
    const i = req.body?.antwort;
    if (!Number.isInteger(i) || i < 0 || i >= q.fragen[q.nr].antworten.length) return bad(res, 400, 'Ungültige Antwort.');
    if (q.antworten.has(req.user.id)) return bad(res, 409, 'Du hast schon geantwortet.');
    q.antworten.set(req.user.id, { i, rest: Math.max(0, Math.min(1, (q.endsAt - Date.now()) / (q.sekunden * 1000))) });
    ruhe(q);
    if (q.antworten.size >= q.spieler.size) aufloesen(q); // alle haben geantwortet
    else melden(q.classId);
    res.json({ quiz: view(q.classId, req.user) });
  });
}

module.exports = { register, view, fragenBauen, beenden };
