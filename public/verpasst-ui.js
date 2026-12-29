// „Das habe ich verpasst“ (Schüler): Tage wählen, sehen was dran war und was davon noch offen ist.
import { foldable, underSubjects } from './folds.js';

const WT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const datum = (s) => { const [y, m, d] = s.split('-').map(Number); return `${WT[new Date(y, m - 1, d).getDay()]} ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.`; };

export async function missedView(classId, von, bis, { api, h, crumbs, $app }) {
  const [d, nb] = await Promise.all([api(`/classes/${classId}/verpasst${von ? `?von=${encodeURIComponent(von)}&bis=${encodeURIComponent(bis || von)}` : ''}`), api(`/classes/${classId}/notebook`)]);
  const cls = nb.class;
  crumbs({ label: cls.name, href: `#/klasse/${cls.id}` }, { label: 'Das habe ich verpasst' });
  const a = h('input', { type: 'date', value: d.von || d.gefehlt.at(-1) || d.heute, max: d.heute, 'aria-label': 'Erster Tag' });
  const b = h('input', { type: 'date', value: d.bis || d.gefehlt.at(-1) || d.heute, max: d.heute, 'aria-label': 'Letzter Tag' });
  a.addEventListener('change', () => { if (a.value > b.value) b.value = a.value; });
  const zeigen = (x, y) => { location.hash = `#/verpasst/${cls.id}/${x}/${y}`; };

  const zeile = (s) => h('li', {}, h('div', { class: 'title' }, h('a', { href: `#/blatt/${s.copyId}` }, s.titel), h('div', { class: 'muted small' }, `dran am ${s.tage.map(datum).join(', ')}${s.termin ? ` · Abgabe bis ${datum(s.termin)}` : ''}`)),
    h('span', { class: `badge ${s.stand === 'erledigt' ? 'kontrolliert' : s.stand}` }, s.stand));
  const teile = [];
  if (d.von) {
    // Baum wie im Lernportfolio, am Anfang geschlossen; am Ordner steht, wie viel noch offen ist
    const baum = { children: new Map(), items: [] };
    for (const s of d.blaetter) {
      const namen = (s.ordner || '').split(' › ');
      let node = baum;
      (s.pfad ? s.pfad.split('/') : []).forEach((p, k, alle) => {
        if (!node.children.has(p)) node.children.set(p, { title: namen[k] || p, key: alle.slice(0, k + 1).join('/'), children: new Map(), items: [] });
        node = node.children.get(p);
      });
      node.items.push(s);
    }
    const ordner = (node, tiefe) => {
      const alle = [];
      const sammeln = (n) => { alle.push(...n.items); n.children.forEach(sammeln); };
      sammeln(node);
      const rest = alle.filter((s) => s.stand !== 'erledigt').length;
      return foldable(h('details', { class: `folder depth-${Math.min(tiefe, 3)}` },
        h('summary', {}, h('span', { class: 'ftitle' }, node.title), h('span', { class: `finfo${rest ? ' todo' : ''}` }, rest ? `${rest} nachholen` : '✓ alles erledigt')),
        node.items.length ? h('ul', { class: 'sheet-list' }, node.items.map(zeile)) : null, [...node.children.values()].map((c) => ordner(c, tiefe + 1))), `verpasst:${cls.id}:${d.von}:${d.bis}:${node.key}`);
    };
    const rest = d.blaetter.filter((s) => s.stand !== 'erledigt').length;
    const leer = !d.blaetter.length && !d.auftraege.length && !d.pruefungen.length && !d.nachrichten.length;
    teile.push(h('h2', {}, d.von === d.bis ? datum(d.von) : `${datum(d.von)} bis ${datum(d.bis)}`));
    if (leer) teile.push(h('p', {}, 'In dieser Zeit ist in JBS nichts zu finden. Frag deine Lehrkraft oder Mitschüler, was dran war.'));
    if (d.blaetter.length) teile.push(h('p', {}, rest ? `${rest} von ${d.blaetter.length} ${d.blaetter.length === 1 ? 'Blatt' : 'Blättern'} musst du noch nachholen.` : 'Du hast schon alle Blätter erledigt. Super!'),
      h('div', { class: 'tree' }, underSubjects(h, cls, [...baum.children.values()], (n) => [n.title, n.key], (n) => ordner(n, 0)), baum.items.length ? h('ul', { class: 'sheet-list' }, baum.items.map(zeile)) : null));
    if (d.auftraege.length) teile.push(h('h3', {}, 'Aufträge in Gruppen'), h('ul', { class: 'sheet-list' }, d.auftraege.map((j) => h('li', {}, h('div', { class: 'title' }, j.titel, h('div', { class: 'muted small' }, datum(j.tag))),
      h('span', { class: 'muted small' }, j.mit ? 'Du bist in einer Gruppe.' : 'Du warst in keiner Gruppe. Frag deine Lehrkraft.')))));
    if (d.pruefungen.length) teile.push(h('h3', {}, 'Leistungsnachweise'), h('p', {}, `Es wurde etwas geschrieben: ${d.pruefungen.map(datum).join(', ')} Sprich mit deiner Lehrkraft über den Nachtermin.`));
    if (d.nachrichten.length) teile.push(h('h3', {}, 'Nachrichten von der Pinnwand'), h('ul', { class: 'mpins' }, d.nachrichten.map((n) => h('li', {}, h('span', { class: 'muted small' }, datum(n.tag)), ' ', n.text))));
  }
  $app.replaceChildren(h('div', { class: 'card verpasst' },
    h('h1', { style: 'margin-top:0' }, '🤒 Das habe ich verpasst'),
    h('p', {}, 'Wähle die Tage, an denen du gefehlt hast.'),
    h('div', { class: 'row' }, h('label', {}, 'von ', a), h('label', {}, 'bis ', b), h('button', { class: 'primary', onclick: () => a.value && b.value && zeigen(a.value, b.value) }, 'Anzeigen')),
    d.gefehlt.length ? h('div', { class: 'row', style: 'margin-top:.6rem' }, h('span', { class: 'muted small' }, 'Als abwesend eingetragen:'), d.gefehlt.map((t) => h('button', { onclick: () => zeigen(t, t) }, datum(t)))) : null,
    teile,
    h('p', { class: 'muted small' }, 'JBS zeigt Blätter, an denen an diesen Tagen mehrere aus deiner Klasse gearbeitet haben. Was ihr ohne JBS gemacht habt, steht hier nicht.')));
}
