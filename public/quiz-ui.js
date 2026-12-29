// Live-Quiz: Mitspielen auf dem Schülergerät, Beamer-Ansicht und Karte im Reiter „Unterricht“ für die Lehrkraft.
// Der Stand kommt über die Live-Verbindung (classroom-ui.js), jeder bekommt nur seinen eigenen.
import { foldable, underSubjects } from './folds.js';

const quizze = new Map(); // Klasse → letzter Stand
const versteckt = new Set(); // „Nicht jetzt“: nur noch die kleine Leiste
let ctx = null;
let uhr = null;
const BUCHSTABE = ['A', 'B', 'C', 'D'];
const zahl = (n) => Number(n).toLocaleString('de-DE');
const rest = (q) => Math.max(0, q.endsAt - (Date.now() + q.offset));

export function quizMessage(c, classId, quiz) {
  ctx = c;
  const alt = quizze.get(classId);
  if (quiz && alt?.id === quiz.id && quiz.now < alt.now) return; // überholte Meldung
  if (quiz) quizze.set(classId, { ...quiz, offset: quiz.now - Date.now() });
  else quizze.delete(classId);
  window.dispatchEvent(new CustomEvent('heft-quiz', { detail: classId }));
  spielen();
}
export function stopQuiz() {
  quizze.clear();
  clearInterval(uhr);
  uhr = null;
  document.getElementById('quiz-overlay')?.remove();
  document.getElementById('quiz-pill')?.remove();
}

// Zeitbalken unter `el` nachstellen, ohne neu zu zeichnen (sonst gehen Klicks verloren)
function takt(el, q) {
  const ms = rest(q);
  const bar = el.querySelector('.qtime i');
  if (bar) bar.style.width = `${Math.min(100, (ms / (q.sekunden * 1000)) * 100)}%`;
  const sec = el.querySelector('.qsec');
  if (sec) sec.textContent = String(Math.ceil(ms / 1000));
  el.classList.toggle('knapp', ms <= 5000);
}

// ---------- Schülergerät ----------
function spielen() {
  const { h, api, toast } = ctx;
  const q = [...quizze.values()].find((x) => !x.teacher && (x.ich || x.phase !== 'ende'));
  let ov = document.getElementById('quiz-overlay');
  let pill = document.getElementById('quiz-pill');
  const zu = q && versteckt.has(q.id);
  if (!zu) { pill?.remove(); pill = null; }
  if (!q || zu) {
    ov?.remove();
    clearInterval(uhr);
    uhr = null;
    if (zu && !pill) document.body.append(h('button', { id: 'quiz-pill', onclick: () => { versteckt.delete(q.id); spielen(); } }, '🏆 Live-Quiz läuft: mitspielen'));
    return;
  }
  const key = JSON.stringify([q.id, q.phase, q.nr, q.ich?.antwort, !!q.ich, q.ich?.platz]);
  if (ov?.dataset.key === key) return;
  if (!ov) {
    ov = h('div', { id: 'quiz-overlay', role: 'dialog', 'aria-label': 'Live-Quiz' });
    document.body.append(ov);
  }
  ov.dataset.key = key;
  ov.classList.remove('knapp');
  const senden = async (weg, body) => {
    ov.querySelectorAll('button').forEach((b) => (b.disabled = true));
    try {
      quizMessage(ctx, q.classId, (await api(`/classes/${q.classId}/quiz/${weg}`, { body: { quiz: q.id, ...body } })).quiz);
    } catch (x) {
      toast(x.message, true);
      ov.querySelectorAll('button').forEach((b) => (b.disabled = false));
    }
  };
  const weg = (text) => h('button', { class: 'x', onclick: () => { versteckt.add(q.id); spielen(); } }, text);
  const punkte = () => h('div', { class: 'qpts' }, `${zahl(q.ich.punkte)} Punkte`);
  let inhalt;
  if (!q.ich) {
    inhalt = [h('h2', {}, '🏆 Live-Quiz'),
      h('p', {}, `${q.anzahl} Fragen. Die Antworten tippst du hier an.`),
      h('p', { class: 'muted small' }, 'Dein Name steht am Beamer, wenn du mitspielst. Dort siehst du auch die Punkte der ersten fünf. Nichts wird gespeichert, es zählt nicht für die Note.'),
      h('button', { class: 'primary big', onclick: () => senden('dabei', {}) }, 'Mitspielen'), weg('Nicht jetzt')];
  } else if (q.phase === 'lobby') {
    inhalt = [h('h2', {}, 'Du bist dabei!'), h('p', {}, 'Gleich kommt die erste Frage.'), weg('Aussteigen')];
  } else if (q.phase === 'ende') {
    inhalt = [h('h2', {}, q.ich.platz <= 3 && q.ich.punkte ? `${['🥇', '🥈', '🥉'][q.ich.platz - 1]} Platz ${q.ich.platz}!` : 'Geschafft!'),
      h('p', {}, `Du hast ${q.ich.richtige} von ${q.anzahl} Fragen richtig.`), punkte(),
      q.ich.platz > 3 ? h('p', { class: 'muted' }, `Das ist Platz ${q.ich.platz} von ${q.dabei}. Das siehst nur du.`) : null,
      h('button', { class: 'primary big', onclick: () => { versteckt.add(q.id); ov.remove(); } }, 'Schließen')];
  } else {
    const gewaehlt = q.ich.antwort;
    const loesung = q.phase === 'loesung';
    inhalt = [h('div', { class: 'qhead' }, h('span', {}, `Frage ${q.nr} von ${q.anzahl}`), loesung ? punkte() : h('span', { class: 'qsec', 'aria-hidden': 'true' })),
      loesung ? null : h('div', { class: 'qtime' }, h('i')),
      h('div', { class: 'qfrage' }, q.frage),
      loesung ? h('div', { class: 'qerg ' + (gewaehlt === q.richtig ? 'ok' : 'nein'), role: 'status' }, gewaehlt === q.richtig ? `✓ Richtig! +${zahl(q.ich.plus)}` : gewaehlt == null ? 'Keine Antwort' : '✗ Leider falsch') : null,
      h('div', { class: 'qopts' }, q.antworten.map((a, i) => h('button', {
        class: `qopt q${i}` + (gewaehlt === i ? ' mein' : '') + (loesung ? (i === q.richtig ? ' richtig' : ' blass') : gewaehlt != null && gewaehlt !== i ? ' blass' : ''),
        disabled: loesung || gewaehlt != null, onclick: () => senden('antwort', { nr: q.nr, antwort: i }),
      }, h('b', {}, BUCHSTABE[i]), h('span', {}, a), loesung && i === q.richtig ? h('em', {}, '✓') : null))),
      !loesung && gewaehlt != null ? h('p', { class: 'muted', role: 'status' }, 'Antwort ist da. Warte auf die anderen.') : null,
      loesung && q.nr < q.anzahl ? h('p', { class: 'muted' }, 'Gleich geht es weiter.') : null,
      weg('Aussteigen')];
  }
  ov.replaceChildren(h('div', { class: 'qcard' }, inhalt));
  clearInterval(uhr);
  uhr = null;
  if (q.phase === 'frage' && q.ich) {
    takt(ov, q);
    uhr = setInterval(() => takt(ov, q), 200);
  }
}

// ---------- Lehrkraft ----------
async function steuern(classId, was) {
  const { api, toast } = ctx;
  const q = quizze.get(classId);
  if (!q) return;
  try {
    if (was === 'ende') {
      await api(`/classes/${classId}/quiz`, { method: 'DELETE' });
      quizMessage(ctx, classId, null);
    } else quizMessage(ctx, classId, (await api(`/classes/${classId}/quiz/weiter`, { body: { von: `${q.phase}:${q.nr}` } })).quiz);
  } catch (x) { toast(x.message, true); }
}
const weiterText = (q) => (q.phase === 'lobby' ? '▶ Erste Frage' : q.phase === 'frage' ? 'Auflösen' : q.nr < q.anzahl ? '▶ Nächste Frage' : '🏆 Ergebnis zeigen');

function quizBeamer(classId) {
  const { h } = ctx;
  if (document.querySelector('.beamer.quiz')) return;
  const el = h('div', { class: 'beamer quiz', role: 'dialog', 'aria-label': 'Live-Quiz am Beamer', tabindex: '-1' });
  let iv = null, key = '';
  const close = () => {
    clearInterval(iv);
    window.removeEventListener('heft-quiz', upd);
    document.removeEventListener('fullscreenchange', fs);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    el.remove();
  };
  const fs = () => { if (!document.fullscreenElement) close(); };
  const upd = () => {
    const q = quizze.get(classId);
    if (!q) return close();
    const zaehler = el.querySelector('.qda');
    if (zaehler) zaehler.textContent = `${q.geantwortet} von ${q.dabei} haben geantwortet`;
    const k = JSON.stringify([q.phase, q.nr, q.namen]);
    if (k === key) return;
    key = k;
    clearInterval(iv);
    el.classList.remove('knapp');
    const knopf = q.phase === 'ende'
      ? h('button', { class: 'qnext', onclick: () => steuern(classId, 'ende') }, 'Quiz beenden')
      : h('button', { class: 'qnext', disabled: q.phase === 'lobby' && !q.dabei, onclick: () => steuern(classId) }, weiterText(q));
    const top = q.top?.length ? h('ol', { class: 'qtop' }, q.top.map((s) => h('li', {}, h('b', {}, `${s.platz}.`), h('span', {}, s.name), h('em', {}, zahl(s.punkte))))) : null;
    let inhalt;
    if (q.phase === 'lobby') {
      inhalt = [h('h1', {}, '🏆 Live-Quiz'), h('p', { class: 'qinfo' }, 'Öffnet JBS und tippt auf „Mitspielen“.'),
        h('div', { class: 'qnamen' }, (q.namen || []).map((n) => h('span', {}, n))), h('p', { class: 'qinfo', role: 'status' }, q.dabei ? `${q.dabei} ${q.dabei === 1 ? 'spielt' : 'spielen'} mit` : 'Noch niemand dabei')];
    } else if (q.phase === 'ende') {
      const p = (i) => (q.top?.[i] ? h('div', { class: `podest p${i}` }, h('span', {}, q.top[i].name), h('i', {}, ['🥇', '🥈', '🥉'][q.top[i].platz - 1] || `${q.top[i].platz}.`, h('small', {}, zahl(q.top[i].punkte)))) : h('div'));
      inhalt = [h('h1', {}, 'Ergebnis'), q.top?.length ? h('div', { class: 'qpodest' }, p(1), p(0), p(2)) : h('p', { class: 'qinfo' }, 'Diesmal hat niemand gepunktet.'),
        q.top?.length > 3 ? h('p', { class: 'qinfo' }, q.top.slice(3).map((s) => `${s.platz}. ${s.name}`).join('   ·   ')) : null];
    } else {
      const loesung = q.phase === 'loesung';
      inhalt = [h('div', { class: 'qhead' }, h('span', {}, `Frage ${q.nr} von ${q.anzahl}`), loesung ? null : h('span', { class: 'qsec' })),
        h('div', { class: 'qtime' }, loesung ? null : h('i')),
        h('div', { class: 'qmitte' }, h('div', { class: 'qlinks' },
          h('div', { class: 'qfrage' + (q.frage.length > 110 ? ' lang' : '') }, q.frage),
          h('div', { class: 'qopts' }, q.antworten.map((a, i) => h('div', { class: `qopt q${i}` + (loesung ? (i === q.richtig ? ' richtig' : ' blass') : '') }, h('b', {}, BUCHSTABE[i]), h('span', {}, a), loesung ? h('em', {}, `${i === q.richtig ? '✓ ' : ''}${q.verteilung[i]}`) : null)))),
        loesung && top ? h('div', { class: 'qrechts' }, h('h2', {}, 'Die ersten fünf'), top) : null),
        loesung ? null : h('p', { class: 'qinfo qda', role: 'status' }, `${q.geantwortet} von ${q.dabei} haben geantwortet`)];
    }
    el.replaceChildren(h('button', { class: 'bclose', title: 'Beamer schließen, das Quiz läuft weiter (Esc)', 'aria-label': 'Beamer schließen', onclick: close }, '×'), h('div', { class: 'qbuehne' }, inhalt), knopf);
    if (q.phase === 'frage') {
      takt(el, q);
      iv = setInterval(() => takt(el, q), 200);
    }
  };
  // Leertaste, Pfeil und Presenter schalten weiter
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return close();
    if (![' ', 'Enter', 'ArrowRight', 'PageDown'].includes(e.key) || e.target.closest('.bclose')) return;
    e.preventDefault();
    const b = el.querySelector('.qnext');
    if (!e.repeat && !b.disabled && quizze.get(classId)?.phase !== 'ende') steuern(classId);
  });
  document.body.append(el);
  window.addEventListener('heft-quiz', upd);
  upd();
  el.focus();
  el.requestFullscreen?.().then(() => document.addEventListener('fullscreenchange', fs)).catch(() => {});
}

export async function quizCard(cls, c) {
  ctx = c;
  const { h, api, toast } = c;
  const card = h('section', { class: 'box quizbox' });
  const kopf = (...x) => h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '🏆'), 'Live-Quiz'), h('span', { class: 'spacer' }), ...x);
  let wahl = null; // { quellen, anzahl, sekunden } sobald vorbereitet wird
  const an = new Set();
  try {
    const r = (await api(`/classes/${cls.id}/quiz`)).quiz;
    if (r) quizMessage(c, cls.id, r);
  } catch {}

  function render() {
    const q = quizze.get(cls.id);
    if (q) {
      card.replaceChildren(kopf(h('button', { onclick: () => quizBeamer(cls.id) }, '🖥 Beamer')),
        h('p', { style: 'margin:.2rem 0 .6rem' }, q.phase === 'lobby' ? `${q.dabei} ${q.dabei === 1 ? 'spielt' : 'spielen'} mit.` : q.phase === 'ende' ? 'Das Quiz ist fertig.' : `Frage ${q.nr} von ${q.anzahl}${q.phase === 'frage' ? `: ${q.geantwortet} von ${q.dabei} haben geantwortet` : ' ist aufgelöst'}.`),
        h('div', { class: 'row' }, q.phase === 'ende' ? null : h('button', { class: 'primary', disabled: q.phase === 'lobby' && !q.dabei, onclick: () => steuern(cls.id) }, weiterText(q)),
          h('button', { class: 'danger', onclick: () => { if (q.phase === 'ende' || confirm('Das Quiz jetzt beenden? Alle Punkte sind dann weg.')) steuern(cls.id, 'ende'); } }, '■ Beenden')));
      return;
    }
    if (!wahl) {
      card.replaceChildren(kopf(),
        h('p', { class: 'muted small' }, 'Fragen aus deinen Lernkarten und Wortspeichern am Beamer. Die Schüler antworten auf ihrem Gerät, die ersten fünf stehen mit Namen am Beamer.'),
        h('button', { class: 'primary', onclick: async (e) => {
          e.target.disabled = true;
          try { wahl = await api(`/classes/${cls.id}/quiz/quellen`); } catch (x) { toast(x.message, true); }
          render();
        } }, 'Quiz vorbereiten …'),
        h('p', { class: 'muted small' }, 'Punkte und Antworten werden nicht gespeichert.'));
      return;
    }
    if (!wahl.quellen.length) return card.replaceChildren(kopf(), h('p', { class: 'empty' }, 'Diese Klasse hat noch keine Lernkarten oder Vokabeln.'));
    const suche = h('input', { type: 'search', placeholder: 'Thema oder Nummer suchen, z. B. 3.4', 'aria-label': 'Stapel suchen' });
    const liste = h('div', { class: 'qquellen tree' });
    const start = h('button', { class: 'primary' });
    const select = (werte, vor, label, text) => h('select', { 'aria-label': label }, werte.map((w) => h('option', { value: w, selected: w === vor }, text(w))));
    const anzahl = select(wahl.anzahl, 10, 'Anzahl der Fragen', (w) => `${w} Fragen`);
    const sekunden = select(wahl.sekunden, 30, 'Zeit je Frage', (w) => `${w} Sekunden je Frage`);
    const art = h('select', { 'aria-label': 'Frage bei Vokabeln' }, h('option', { value: 'begriff' }, 'Vokabeln: Bedeutung zeigen, Begriff raten'), h('option', { value: 'englisch' }, 'Vokabeln: Begriff zeigen, Englisch raten'));
    let zaehler = []; // je Ordner: wie viele Stapel gewählt sind
    const stand = () => {
      zaehler.forEach((f) => f());
      start.disabled = !an.size;
      start.textContent = an.size ? `Quiz starten (${an.size} Stapel)` : 'Erst Stapel auswählen';
      art.hidden = ![...an].some((k) => k.startsWith('v:'));
    };
    const zeile = (s) => h('label', { class: 'chk' },
      h('input', { type: 'checkbox', checked: an.has(s.key), onchange: (e) => { if (e.target.checked) an.add(s.key); else an.delete(s.key); stand(); } }),
      h('span', {}, s.art === 'karten' ? '🃏 ' : '📚 ', s.titel), h('span', { class: 'muted small' }, ` ${s.n}`));
    // Baum wie im Lernportfolio: Fach › Lernfeld › Thema, am Anfang geschlossen. Beim Suchen sind die Treffer offen.
    const zeigen = () => {
      const w = suche.value.trim().toLowerCase();
      const baum = { children: new Map(), stapel: [] };
      for (const s of wahl.quellen) {
        if (w && !`${s.ordner} ${s.titel}`.toLowerCase().includes(w)) continue;
        const namen = s.ordner.split(' › ');
        let node = baum;
        (s.pfad ? s.pfad.split('/') : []).forEach((p, k, alle) => {
          if (!node.children.has(p)) node.children.set(p, { title: namen[k] || p, key: alle.slice(0, k + 1).join('/'), children: new Map(), stapel: [] });
          node = node.children.get(p);
        });
        node.stapel.push(s);
      }
      zaehler = [];
      const ordner = (node, tiefe) => {
        const alle = [];
        const sammeln = (n) => { alle.push(...n.stapel); n.children.forEach(sammeln); };
        sammeln(node);
        const info = h('span', { class: 'finfo' });
        zaehler.push(() => {
          const n = alle.filter((s) => an.has(s.key)).length;
          info.textContent = n ? `${n} gewählt` : `${alle.length} Stapel`;
          info.classList.toggle('todo', !!n);
        });
        const el = h('details', { class: `folder depth-${Math.min(tiefe, 3)}` },
          h('summary', {}, h('span', { class: 'ftitle' }, node.title), info),
          node.stapel.map(zeile), [...node.children.values()].map((c) => ordner(c, tiefe + 1)));
        if (!w) return foldable(el, `quiz-ordner:${cls.id}:${node.key}`);
        el.open = true;
        return el;
      };
      const teile = [...underSubjects(h, cls, [...baum.children.values()], (n) => [n.title, n.key], (n) => ordner(n, 0)), ...baum.stapel.map(zeile)];
      liste.replaceChildren(...(teile.length ? teile : [h('p', { class: 'empty' }, 'Nichts gefunden.')]));
      stand();
    };
    suche.addEventListener('input', zeigen);
    start.addEventListener('click', async () => {
      start.disabled = true;
      try {
        const r = await api(`/classes/${cls.id}/quiz`, { body: { quellen: [...an], anzahl: Number(anzahl.value), sekunden: Number(sekunden.value), vokabeln: art.value } });
        if (r.quiz.anzahl < Number(anzahl.value)) toast(`Die Auswahl reicht für ${r.quiz.anzahl} ${r.quiz.anzahl === 1 ? 'Frage' : 'Fragen'}.`);
        quizMessage(c, cls.id, r.quiz);
        quizBeamer(cls.id);
      } catch (x) {
        toast(x.message, true);
        stand();
      }
    });
    zeigen();
    stand();
    card.replaceChildren(kopf(), suche, liste, h('div', { class: 'row', style: 'margin:.6rem 0' }, anzahl, sekunden, art), start);
  }
  render();
  let vorher = !!quizze.get(cls.id);
  const upd = (e) => {
    if (!card.isConnected) return window.removeEventListener('heft-quiz', upd);
    if (e.detail !== cls.id) return;
    const da = !!quizze.get(cls.id);
    if (da || vorher) render(); // sonst ginge eine angefangene Auswahl verloren
    vorher = da;
  };
  window.addEventListener('heft-quiz', upd);
  return card;
}
