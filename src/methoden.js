// Unterrichtsmethoden im Reiter „Unterricht“: Kartenabfrage, Zielscheibe, Lerntempoduett und Helfersystem.
// Alles steht nur im Arbeitsspeicher und ist nach dem Beenden, nach zwölf Stunden Ruhe oder einem Neustart weg.
// Nichts davon kommt in Datenbank, Sicherung, Lernstand oder Protokoll. Je Klasse läuft jede Methode höchstens einmal.
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');

const RUHE_MS = 12 * 3600e3;
const ARTEN = ['karten', 'ziel', 'tempo', 'helfer'];
const KARTEN_JE = 10; // je Schüler
const laufend = new Map(); // Klasse → { karten?, ziel?, tempo?, helfer? }
const bad = (res, code, msg) => res.status(code).json({ error: msg });
const text = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const zahl = (v, von, bis, sonst) => (Number.isInteger(Number(v)) && Number(v) >= von && Number(v) <= bis ? Number(v) : sonst);
const pruefung = (classId) => !!require('./exams').runningExam(classId);
class Fehler extends Error {}
const nein = (msg) => { throw new Fehler(msg); };

// ---------- Kartenabfrage: Karten schreiben, die Lehrkraft ordnet sie unter Überschriften ----------
// Ohne Namen erfährt auch die Lehrkraft nicht, von wem eine Karte ist. Der Server merkt es sich bis zum Ende,
// damit jeder seine eigenen Karten zurücknehmen kann.
const karten = {
  start: (b) => ({
    titel: text(b.titel, 200) || nein('Bitte eine Frage eingeben.'), namen: !!b.namen, verdeckt: !!b.verdeckt, offen: true,
    spalten: (Array.isArray(b.spalten) ? b.spalten : []).map((s) => text(s, 60)).filter(Boolean).slice(0, 6).map((name, i) => ({ id: i + 1, name })),
    karten: [], nr: 0,
  }),
  view(m, user, teacher) {
    const von = (k) => ({ id: k.id, text: k.text, spalte: k.spalte, ...(m.namen ? { name: k.name } : {}) });
    return {
      namen: m.namen, offen: m.offen, spalten: m.spalten, max: KARTEN_JE, anzahl: m.karten.length,
      ...(teacher ? { verdeckt: m.verdeckt, karten: m.karten.map(von) } : { meine: m.karten.filter((k) => k.userId === user.id).map((k) => ({ id: k.id, text: k.text })) }),
    };
  },
  schueler: {
    karte(m, user, b) {
      if (!m.offen) nein('Es werden keine Karten mehr angenommen.');
      const t = text(b.text, 120) || nein('Bitte etwas auf die Karte schreiben.');
      if (m.karten.filter((k) => k.userId === user.id).length >= KARTEN_JE) nein(`Mehr als ${KARTEN_JE} Karten gehen nicht.`);
      m.karten.push({ id: ++m.nr, text: t, userId: user.id, name: user.display_name, spalte: 0 });
    },
    zurueck(m, user, b) {
      const i = m.karten.findIndex((k) => k.id === Number(b.id) && k.userId === user.id);
      if (i < 0) nein('Diese Karte gibt es nicht mehr.');
      m.karten.splice(i, 1);
    },
  },
  lehrkraft: {
    ordnen(m, user, b) {
      const k = m.karten.find((x) => x.id === Number(b.id)) || nein('Diese Karte gibt es nicht mehr.');
      const spalte = Number(b.spalte) || 0;
      if (spalte && !m.spalten.some((s) => s.id === spalte)) nein('Diese Überschrift gibt es nicht mehr.');
      k.spalte = spalte;
    },
    loeschen(m, user, b) { m.karten = m.karten.filter((k) => k.id !== Number(b.id)); },
    spalte(m, user, b) {
      const name = text(b.name, 60) || nein('Bitte eine Überschrift eingeben.');
      const s = m.spalten.find((x) => x.id === Number(b.id));
      if (s) s.name = name;
      else if (m.spalten.length >= 6) nein('Mehr als sechs Überschriften gehen nicht.');
      else m.spalten.push({ id: Math.max(0, ...m.spalten.map((x) => x.id)) + 1, name });
    },
    // Karten einer gelöschten Überschrift liegen wieder bei den neuen
    spalteWeg(m, user, b) {
      m.spalten = m.spalten.filter((s) => s.id !== Number(b.id));
      for (const k of m.karten) if (k.spalte === Number(b.id)) k.spalte = 0;
    },
    annahme(m, user, b) { m.offen = !!b.offen; },
  },
};

// ---------- Zielscheibe: anonyme Rückmeldung zu mehreren Aussagen, Punkte auf einer Scheibe ----------
// Gemerkt wird je Aussage nur, wie oft eine Stufe gewählt wurde, und wer schon dran war. Beides hängt nicht zusammen.
const ziel = {
  start(b) {
    const aussagen = (Array.isArray(b.aussagen) ? b.aussagen : []).map((s) => text(s, 80)).filter(Boolean).slice(0, 8);
    if (aussagen.length < 2) nein('Bitte mindestens zwei Aussagen eingeben, eine je Zeile.');
    const stufen = zahl(b.stufen, 3, 10, 5);
    return { titel: text(b.titel, 120) || 'Wie war es heute?', aussagen, stufen, offen: true, zeigen: false, punkte: aussagen.map(() => Array(stufen).fill(0)), waren: new Set() };
  },
  view: (m, user, teacher) => ({
    aussagen: m.aussagen, stufen: m.stufen, offen: m.offen, zeigen: m.zeigen, stimmen: m.waren.size, dabei: m.waren.has(user.id),
    ...(teacher || m.zeigen ? { punkte: m.punkte } : {}),
  }),
  schueler: {
    stimme(m, user, b) {
      if (!m.offen) nein('Die Zielscheibe ist schon geschlossen.');
      if (m.waren.has(user.id)) nein('Du hast schon abgestimmt.');
      const w = Array.isArray(b.werte) ? b.werte : [];
      if (w.length !== m.aussagen.length || w.some((x) => !Number.isInteger(x) || x < 1 || x > m.stufen)) nein('Bitte zu jeder Aussage etwas wählen.');
      w.forEach((x, i) => m.punkte[i][x - 1]++);
      m.waren.add(user.id);
    },
  },
  lehrkraft: {
    zeigen(m, user, b) { m.zeigen = !!b.zeigen; },
    annahme(m, user, b) { m.offen = !!b.offen; },
  },
};

// ---------- Lerntempoduett: Wer eine Aufgabe fertig hat, vergleicht mit jemandem im selben Tempo ----------
// was: 'arbeitet' → 'wartet' → 'vergleicht' → nächste Aufgabe → … → 'fertig'
const paarVon = (m, s) => m.paare.find((p) => p.wer.includes(s.id));
const tempo = {
  start: (b) => ({ titel: text(b.titel, 200) || 'Lerntempoduett', anzahl: zahl(b.anzahl, 1, 8, 3), ort: text(b.ort, 60), leute: new Map(), paare: [] }),
  // Kommt noch jemand, der bei dieser Aufgabe Partner sein könnte?
  allein: (m, s) => ![...m.leute.values()].some((x) => x !== s && (x.aufgabe < s.aufgabe || (x.aufgabe === s.aufgabe && ['arbeitet', 'wartet'].includes(x.was)))),
  weiter(m, s) {
    if (s.aufgabe >= m.anzahl) s.was = 'fertig';
    else Object.assign(s, { aufgabe: s.aufgabe + 1, was: 'arbeitet' });
  },
  view(m, user, teacher) {
    const name = (id) => m.leute.get(id)?.name;
    const out = { anzahl: m.anzahl, ort: m.ort, dabei: m.leute.size };
    const s = m.leute.get(user.id);
    if (s) {
      const p = paarVon(m, s);
      out.ich = { aufgabe: s.aufgabe, was: s.was, partner: p ? p.wer.filter((x) => x !== s.id).map(name) : [], allein: s.was === 'wartet' && tempo.allein(m, s) };
      // Paare, zu denen man als Dritter dazukommen kann
      if (out.ich.allein) out.ich.offenePaare = m.paare.filter((x) => x.aufgabe === s.aufgabe && x.wer.length === 2).map((x) => ({ id: x.id, namen: x.wer.map(name) }));
    }
    if (teacher) {
      out.leute = [...m.leute.values()].map((x) => ({ id: x.id, name: x.name, aufgabe: x.aufgabe, was: x.was }));
      out.paare = m.paare.map((p) => ({ aufgabe: p.aufgabe, namen: p.wer.map(name) }));
    }
    return out;
  },
  schueler: {
    dabei(m, user) { if (!m.leute.has(user.id)) m.leute.set(user.id, { id: user.id, name: user.display_name, aufgabe: 1, was: 'arbeitet' }); },
    // „nr“ ist die Aufgabe, die auf dem Gerät steht: Ein Doppelklick überspringt so nichts
    fertig(m, user, b) {
      const s = m.leute.get(user.id) || nein('Bitte zuerst mitmachen.');
      if (s.was !== 'arbeitet' || s.aufgabe !== Number(b.nr)) return;
      const partner = [...m.leute.values()].find((x) => x !== s && x.was === 'wartet' && x.aufgabe === s.aufgabe);
      if (!partner) return void (s.was = 'wartet');
      s.was = partner.was = 'vergleicht';
      m.paare.push({ id: ++m.nr, aufgabe: s.aufgabe, wer: [partner.id, s.id] });
    },
    dazu(m, user, b) {
      const s = m.leute.get(user.id);
      const p = m.paare.find((x) => x.id === Number(b.paar));
      if (!s || s.was !== 'wartet' || !p || p.aufgabe !== s.aufgabe || p.wer.length > 2) nein('Das Paar ist schon weiter.');
      p.wer.push(s.id);
      s.was = 'vergleicht';
    },
    // Einer tippt, das ganze Paar geht weiter. Ohne Partner nur, wenn niemand mehr nachkommt.
    verglichen(m, user, b) {
      const s = m.leute.get(user.id) || nein('Bitte zuerst mitmachen.');
      if (s.aufgabe !== Number(b.nr)) return;
      const p = paarVon(m, s);
      if (p) {
        m.paare = m.paare.filter((x) => x !== p);
        for (const id of p.wer) tempo.weiter(m, m.leute.get(id));
      } else if (s.was === 'wartet' && tempo.allein(m, s)) tempo.weiter(m, s);
    },
  },
  lehrkraft: {
    // Wartet jemand zu lange: ohne Vergleich zur nächsten Aufgabe
    weiter(m, user, b) {
      const s = m.leute.get(Number(b.id));
      if (s?.was === 'wartet') tempo.weiter(m, s);
    },
  },
};

// ---------- Helfersystem: Wer eine Aufgabe fertig hat, hilft anderen ----------
// Wer Hilfe braucht, steht nur bei den möglichen Helfern und der Lehrkraft, nicht am Beamer.
const helfer = {
  start: (b) => ({ titel: text(b.titel, 200) || 'Wir helfen uns', anzahl: zahl(b.anzahl, 1, 10, 3), leute: new Map(), rufe: [] }),
  person(m, user) {
    if (!m.leute.has(user.id)) m.leute.set(user.id, { id: user.id, name: user.display_name, fertig: new Set(), hilft: true });
    return m.leute.get(user.id);
  },
  kann: (s, ruf) => s.hilft && s.fertig.has(ruf.aufgabe) && ruf.von !== s.id,
  view(m, user, teacher) {
    const name = (id) => m.leute.get(id)?.name;
    const s = m.leute.get(user.id);
    const frei = (x) => x.hilft && !m.rufe.some((r) => r.helfer === x.id);
    const out = {
      anzahl: m.anzahl, offen: m.rufe.filter((r) => !r.helfer).length,
      // je Aufgabe: wer gerade helfen kann
      helfer: Array.from({ length: m.anzahl }, (_, i) => [...m.leute.values()].filter((x) => x.fertig.has(i + 1) && frei(x)).map((x) => x.name)),
    };
    if (teacher) {
      out.rufe = m.rufe.map((r) => ({ id: r.id, name: name(r.von), aufgabe: r.aufgabe, helfer: name(r.helfer) || null }));
      out.fertig = Array.from({ length: m.anzahl }, (_, i) => [...m.leute.values()].filter((x) => x.fertig.has(i + 1)).length);
    } else {
      const mein = m.rufe.find((r) => r.von === user.id);
      const einsatz = m.rufe.find((r) => r.helfer === user.id);
      out.ich = {
        fertig: s ? [...s.fertig] : [], hilft: s ? s.hilft : true,
        ruf: mein ? { id: mein.id, aufgabe: mein.aufgabe, helfer: name(mein.helfer) || null } : null,
        einsatz: einsatz ? { id: einsatz.id, aufgabe: einsatz.aufgabe, name: name(einsatz.von) } : null,
        gesucht: s && !einsatz ? m.rufe.filter((r) => !r.helfer && helfer.kann(s, r)).map((r) => ({ id: r.id, aufgabe: r.aufgabe, name: name(r.von) })) : [],
      };
    }
    return out;
  },
  schueler: {
    fertig(m, user, b) {
      const nr = zahl(b.aufgabe, 1, m.anzahl, 0) || nein('Diese Aufgabe gibt es nicht.');
      const s = helfer.person(m, user);
      if (b.fertig === false) s.fertig.delete(nr);
      else {
        s.fertig.add(nr);
        m.rufe = m.rufe.filter((r) => !(r.von === s.id && r.aufgabe === nr)); // selbst geschafft: kein Ruf mehr
      }
    },
    bereit(m, user, b) { helfer.person(m, user).hilft = !!b.hilft; },
    rufen(m, user, b) {
      const nr = zahl(b.aufgabe, 1, m.anzahl, 0) || nein('Diese Aufgabe gibt es nicht.');
      helfer.person(m, user);
      if (m.rufe.some((r) => r.von === user.id)) nein('Du hast schon um Hilfe gebeten.');
      m.rufe.push({ id: ++m.nr, von: user.id, aufgabe: nr, helfer: null });
    },
    uebernehmen(m, user, b) {
      const s = m.leute.get(user.id);
      const r = m.rufe.find((x) => x.id === Number(b.id));
      if (!s || !r || r.helfer || !helfer.kann(s, r)) nein('Da hilft schon jemand.');
      if (m.rufe.some((x) => x.helfer === user.id)) nein('Du hilfst gerade schon jemandem.');
      r.helfer = user.id;
    },
    // Fertig geholfen oder Hilfe nicht mehr nötig
    ende(m, user, b) { m.rufe = m.rufe.filter((r) => !(r.id === Number(b.id) && [r.von, r.helfer].includes(user.id))); },
  },
  lehrkraft: {
    // Die Lehrkraft hat selbst geholfen
    ende(m, user, b) { m.rufe = m.rufe.filter((r) => r.id !== Number(b.id)); },
  },
};

const METHODEN = { karten, ziel, tempo, helfer };

// ---------- Ablauf ----------
function view(classId, user) {
  const alle = laufend.get(classId);
  if (!alle || pruefung(classId) || !auth.memberOfClass(user, classId)) return {};
  const teacher = auth.teachesClass(user, classId);
  const out = {};
  for (const art of ARTEN) if (alle[art]) out[art] = { id: alle[art].id, titel: alle[art].titel, ...METHODEN[art].view(alle[art], user, teacher) };
  return out;
}
let stand = 0; // aufsteigend: überholte Meldungen erkennt das Gerät daran
const meldung = (classId, user) => ({ type: 'methoden', classId, stand, start: START, teacher: auth.teachesClass(user, classId), methoden: view(classId, user) });
const START = Date.now(); // nach einem Neustart zählt „stand“ wieder von vorn
const melden = (classId) => {
  stand++;
  require('./classroom').each(classId, (user) => meldung(classId, user));
};
function ruhe(classId, m) {
  clearTimeout(m.ruhe);
  m.ruhe = setTimeout(() => beenden(classId, m.art), RUHE_MS);
  m.ruhe.unref?.();
}
function beenden(classId, art = null) {
  const alle = laufend.get(classId);
  if (!alle) return;
  for (const a of art ? [art] : ARTEN) {
    clearTimeout(alle[a]?.ruhe);
    delete alle[a];
  }
  if (!Object.keys(alle).length) laufend.delete(classId);
  melden(classId);
}

function register(api) {
  const P = '/classes/:id/methoden';
  const klasse = (req, res, teacher) => {
    const id = Number(req.params.id);
    if (teacher ? !auth.teachesClass(req.user, id) : !auth.memberOfClass(req.user, id)) return void bad(res, 403, teacher ? 'Nur Lehrkräfte der Klasse.' : 'Kein Zugriff.');
    if (req.params.art && !ARTEN.includes(req.params.art)) return void bad(res, 404, 'Nicht gefunden.');
    return id;
  };
  const tun = (res, f) => {
    try { f(); return true; } catch (e) {
      if (!(e instanceof Fehler)) throw e;
      bad(res, 409, e.message);
      return false;
    }
  };

  api.get(P, auth.requireUser, (req, res) => {
    const id = klasse(req, res);
    if (id) res.json(meldung(id, req.user));
  });
  api.post(`${P}/:art`, auth.requireUser, (req, res) => {
    const id = klasse(req, res, true);
    if (!id) return;
    const { art } = req.params;
    if (db.prepare('SELECT archived FROM classes WHERE id = ?').get(id)?.archived) return bad(res, 409, 'Die Klasse ist im Archiv.');
    if (pruefung(id)) return bad(res, 409, 'Gerade läuft eine Prüfung.');
    if (laufend.get(id)?.[art]) return bad(res, 409, 'Das läuft in dieser Klasse schon.');
    tun(res, () => {
      const m = { nr: 0, ...METHODEN[art].start(req.body || {}), id: crypto.randomUUID(), art };
      if (!laufend.has(id)) laufend.set(id, {});
      laufend.get(id)[art] = m;
      ruhe(id, m);
      melden(id);
      res.json(meldung(id, req.user));
    });
  });
  api.delete(`${P}/:art`, auth.requireUser, (req, res) => {
    const id = klasse(req, res, true);
    if (!id) return;
    beenden(id, req.params.art);
    res.json(meldung(id, req.user));
  });
  // Eingaben: Schüler und Lehrkräfte haben je eigene Schritte
  api.post(`${P}/:art/:schritt`, auth.requireUser, (req, res) => {
    const id = klasse(req, res);
    if (!id) return;
    const m = laufend.get(id)?.[req.params.art];
    if (!m || pruefung(id) || m.id !== req.body?.lauf) return bad(res, 409, 'Das ist schon beendet.');
    const schritte = METHODEN[req.params.art][auth.teachesClass(req.user, id) ? 'lehrkraft' : 'schueler'];
    if (!Object.hasOwn(schritte, req.params.schritt)) return bad(res, 403, 'Das geht hier nicht.');
    if (!tun(res, () => schritte[req.params.schritt](m, req.user, req.body))) return;
    ruhe(id, m);
    melden(id);
    res.json(meldung(id, req.user));
  });
}

module.exports = { register, meldung, beenden };
