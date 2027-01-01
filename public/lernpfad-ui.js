// „Mein Lernportfolio“ als Liste, Pfad oder Karte. Alle drei zeigen dieselben Blätter; die Liste baut app.js.
// Die Lernenden wählen selbst, gemerkt wird es je Klasse auf dem Gerät. Lehrkräfte sehen immer zuerst die Liste.
import { foldable, underSubjects } from './folds.js';

const ANSICHTEN = [['liste', '☰ Liste'], ['pfad', '🧭 Pfad'], ['karte', '🗺 Karte']];
const ZEICHEN = { webapp: '🎮 ', karten: '🃏 ', file: '⤓ ' };

// liste: fertiger Ordnerbaum. Gibt Umschalter und Platz für Pfad und Karte zurück.
export function ansichten(nb, liste, { h, api, toast, me }) {
  const cls = nb.class;
  const KEY = `heft-ansicht:${me.id}:${cls.id}`;
  const merken = (v) => { if (!nb.teacher) try { localStorage.setItem(KEY, v); } catch {} };
  let gemerkt = null;
  if (!nb.teacher) try { gemerkt = localStorage.getItem(KEY); } catch {}
  const platz = h('div', { class: 'tree lpfad', hidden: true });
  const knoepfe = ANSICHTEN.map(([k, t]) => h('button', { 'data-ansicht': k, 'aria-pressed': 'false', onclick: () => { merken(k); zeige(k); } }, t));
  const leiste = h('div', { class: 'lansicht', role: 'group', 'aria-label': 'Ansicht' }, knoepfe);
  let felder = null; // Lernfelder mit Themen und Stationen
  let gut = 70;

  async function zeige(art, thema) {
    if (art !== 'liste' && !felder) {
      try {
        const r = await api(`/classes/${cls.id}/lernpfad`);
        gut = r.gut;
        felder = ordnen(nb, r);
      } catch (x) { toast(x.message, true); art = 'liste'; }
    }
    for (const b of knoepfe) b.setAttribute('aria-pressed', String(b.dataset.ansicht === art));
    liste.hidden = art !== 'liste';
    platz.hidden = art === 'liste';
    if (art === 'liste') return platz.replaceChildren();
    platz.replaceChildren(...underSubjects(h, cls, felder, (f) => [f.title, f.key], (f) => lernfeld(f, art, thema)));
    if (thema) platz.querySelector('[data-hier]')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  const href = (it) => nb.teacher ? (it.kind === 'karten' ? `#/karten/s${it.id}` : `#/vorschau/${it.id}`)
    : it.kind === 'karten' ? `#/karten/s${it.id}` : it.kind === 'file' ? `/api/copies/${it.copyId}/download` : it.html ? `/api/copies/${it.copyId}/sheet.html` : `#/blatt/${it.copyId}`;
  const link = (it, klasse, ...inhalt) => h('a', { class: klasse, href: href(it), target: !nb.teacher && it.html ? '_blank' : null }, ...inhalt);
  const blatt = (it) => {
    const p = prozent(it);
    const fertig = !nb.teacher && it.kind !== 'karten' && it.done;
    return link(it, `lblatt${fertig ? (p != null && p < gut ? ' nochmal' : ' fertig') : ''}`, fertig ? '✓ ' : '', ZEICHEN[it.kind] || '', it.title, p != null ? ` · ${p} %` : '');
  };
  const zahl = (x) => nb.teacher ? `${x.von} ${x.von === 1 ? 'Station' : 'Stationen'}` : x.von ? `${x.a} von ${x.von}` : '';
  const balken = (x) => nb.teacher || !x.von ? null : h('span', { class: 'kompbar' }, h('i', { style: `width:${(x.a / x.von) * 100}%` }));
  const weiter = (x) => x.weiter ? h('p', { class: 'lweiter' }, 'Hier weiter: ', link(x.weiter, 'btn primary', x.weiter.title)) : null;

  function station(s, i, t) {
    const hier = !nb.teacher && t.hier === s;
    const info = nb.teacher || s.stand === 'erreicht' ? null : s.nurLehrkraft || s.urteil === -1 ? 'Das bestätigt die Lehrkraft' : s.stand === 'unterwegs' ? `${s.geschafft} von ${s.noetig} nötigen Blättern mit mindestens ${gut} %` : null;
    return h('li', { class: `lstation ${s.stand || ''}${hier ? ' hier' : ''}` },
      h('span', { class: 'lpunkt', role: 'img', 'aria-label': s.stand === 'erreicht' ? 'geschafft' : `Station ${i + 1}` }, s.stand === 'erreicht' ? '✓' : String(i + 1)),
      h('div', { class: 'ltext' }, h('b', {}, s.text), info ? h('div', { class: 'muted small' }, info) : null, h('div', { class: 'lblaetter' }, s.items.map(blatt))));
  }
  const ordner = (x, tiefe, key, ...inhalt) => foldable(h('details', { class: `folder depth-${tiefe}` },
    h('summary', {}, h('span', { class: 'ftitle' }, x.title), balken(x), h('span', { class: 'finfo' }, zahl(x))), ...inhalt), `heft-pfad:${cls.id}:${key}`);

  function thema(t, offen) {
    const d = ordner(t, 1, t.key,
      t.stationen.length ? h('ol', { class: 'lstationen' }, t.stationen.map((s, i) => station(s, i, t))) : null,
      t.rest.length ? h('div', { class: 'lrest' }, t.stationen.length ? h('div', { class: 'muted small' }, 'Dazu in diesem Thema') : null, h('div', { class: 'lblaetter' }, t.rest.map(blatt))) : null);
    if (offen) { d.open = true; d.setAttribute('data-hier', ''); }
    return d;
  }
  function lernfeld(f, art, ziel) {
    const drin = ziel && f.themen.some((t) => t.key === ziel);
    const d = ordner(f, 0, f.key, weiter(f), art === 'karte' ? karte(f) : f.themen.map((t) => thema(t, t.key === ziel)));
    if (drin) d.open = true;
    return d;
  }
  // Karte: Themen in Schlangenlinie. Wie viele nebeneinander passen, hängt von der Breite ab.
  function karte(f) {
    const box = h('div', { class: 'lkarte' });
    const knoten = f.themen.map((t) => {
      const voll = t.von && t.a === t.von;
      const hier = !nb.teacher && f.hier === t;
      return h('button', { class: `lknoten${!nb.teacher && voll ? ' voll' : ''}${hier ? ' hier' : ''}`, onclick: () => { merken('pfad'); zeige('pfad', t.key); } },
        h('span', { class: 'lkreis', style: nb.teacher ? null : `--anteil:${t.von ? (t.a / t.von) * 100 : 0}%` }, h('span', {}, nb.teacher ? String(t.von) : voll ? '✓' : t.von ? `${t.a}/${t.von}` : '–')),
        h('span', { class: 'lname' }, t.title, hier ? h('small', {}, 'Hier weiter') : null));
    });
    box.append(...knoten);
    let zuletzt = 0;
    new ResizeObserver(() => {
      const n = Math.min(4, Math.max(2, Math.floor(box.clientWidth / 190)));
      if (!box.clientWidth || n === zuletzt) return;
      zuletzt = n;
      box.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
      knoten.forEach((k, i) => {
        const zeile = Math.floor(i / n), rechts = zeile % 2 === 0, platzNr = i % n;
        k.style.gridRow = zeile + 1;
        k.style.gridColumn = rechts ? platzNr + 1 : n - platzNr;
        k.dataset.zu = i === knoten.length - 1 ? '' : platzNr === n - 1 ? 'unten' : rechts ? 'rechts' : 'links';
      });
    }).observe(box);
    return box;
  }

  for (const b of knoepfe) b.setAttribute('aria-pressed', String(b.dataset.ansicht === 'liste'));
  if (gemerkt === 'pfad' || gemerkt === 'karte') zeige(gemerkt);
  return [leiste, platz];
}

const prozent = (it) => (it.kind !== 'karten' && it.maxScore && it.score != null && (it.kind === 'webapp' || it.runs || ['abgegeben', 'korrigiert'].includes(it.status)) ? Math.min(100, Math.round((it.score / it.maxScore) * 100)) : null);

// Blätter der Liste auf Lernfeld › Thema › Station verteilen. Was zu keiner Station gehört, bleibt als „Dazu in diesem Thema“ sichtbar.
function ordnen(nb, { stationen, gut }) {
  const zu = new Map(stationen.flatMap((s) => s.blaetter.map((id) => [id, s])));
  const felder = new Map();
  for (const sec of nb.sections) {
    if (sec.area !== 'bibliothek' || !sec.folder) continue;
    const teile = sec.folder.split('/');
    const titel = sec.title.split(' › ');
    if (!felder.has(teile[0])) felder.set(teile[0], { key: teile[0], title: titel[0], themen: new Map() });
    const f = felder.get(teile[0]);
    const key = teile.slice(0, 2).join('/');
    if (!f.themen.has(key)) f.themen.set(key, { key, title: titel[1] || titel[0], map: new Map(), rest: [] });
    const t = f.themen.get(key);
    for (const it of sec.items) {
      const s = zu.get(it.id);
      if (!s) { t.rest.push(it); continue; }
      if (!t.map.has(s)) t.map.set(s, { ...s, items: [] });
      t.map.get(s).items.push(it);
    }
  }
  const arbeit = (it) => it.kind === 'pdf' || it.kind === 'webapp';
  return [...felder.values()].map((f) => {
    const themen = [...f.themen.values()].map(({ map, ...t }) => {
      // Eine Station, von der hier nur die Lernkarten liegen, ist keine
      const alle = [...map.values()];
      const st = alle.filter((s) => s.items.some(arbeit));
      const rest = [...t.rest, ...alle.filter((s) => !st.includes(s)).flatMap((s) => s.items)];
      // Nächster Schritt: erst Unbearbeitetes, dann Blätter unter der Grenze
      let hier = null, weiter = null;
      if (!nb.teacher) for (const s of st) {
        if (s.stand === 'erreicht') continue;
        const blaetter = s.items.filter(arbeit);
        weiter = blaetter.find((it) => !it.done) || blaetter.find((it) => prozent(it) != null && prozent(it) < gut) || null;
        if (weiter) { hier = s; break; }
      }
      return { ...t, rest, stationen: st, a: st.filter((s) => s.stand === 'erreicht').length, von: st.length, hier, weiter };
    });
    const hier = themen.find((t) => t.weiter) || null;
    return { key: f.key, title: f.title, themen, a: themen.reduce((n, t) => n + t.a, 0), von: themen.reduce((n, t) => n + t.von, 0), hier, weiter: hier?.weiter || null };
  });
}
