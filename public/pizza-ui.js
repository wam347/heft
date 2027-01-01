// Klassen-Pizza: kleine Kachel und große Ansicht mit Speisekarte (auch für den Beamer). Die Zahlen, die Pizzen
// und ihre Beläge kommen aus src/pizza.js, hier steht zu jedem Belag das Bild.
// Verschieben: pizzaKachel(h, daten) gibt ein fertiges Element zurück. In app.js steht der Aufruf je einmal im
// Kopf der Startseite (Schüler) und auf der Klassenseite (Lehrkraft).
const NS = 'http://www.w3.org/2000/svg';

function punkte(anzahl, off, ringe) {
  return Array.from({ length: anzahl }, (_, i) => {
    const r = ringe[i % ringe.length];
    const t = ((i * 360) / anzahl + off) * (Math.PI / 180);
    return `translate(${(150 + r * Math.cos(t)).toFixed(1)} ${(135 + r * Math.sin(t)).toFixed(1)}) rotate(${i * 47 + off})`;
  });
}
const legen = (orte, form) => orte.map((t) => `<g transform="${t}">${form}</g>`).join('');
const sosse = (farbe) => `<circle cx="150" cy="135" r="104" fill="${farbe}"/>`;
const BILDER = {
  'Tomatensoße': sosse('#c8371f'),
  'Sahnesoße': sosse('#f7ecd2'),
  'Grillsoße': sosse('#7a3416'),
  'Käse': '<circle cx="150" cy="135" r="97" fill="#f6cf62"/>' + legen(punkte(9, 12, [30, 62, 82]), '<ellipse rx="14" ry="9" fill="#fbe08f"/>'),
  'Tomaten': legen(punkte(8, 10, [74, 38]), '<circle r="15" fill="#d8402c"/><circle r="11.5" fill="#ee7a5f"/><path d="M0-9v18M-8-4.5l16 9M-8 4.5l16-9" stroke="#d8402c" stroke-width="2.5"/>'),
  'Salami': legen(punkte(8, 0, [72, 40]), '<circle r="15" fill="#b3261e"/><circle cx="-5" cy="-4" r="2.5" fill="#d9675c"/><circle cx="5" cy="3" r="2.5" fill="#d9675c"/>'),
  'Schinken': legen(punkte(9, 20, [78, 48, 20]), '<path d="M-13-8q7-5 14-2t12-1q3 9-1 17-8 4-14 1t-11 1q-4-8 0-16z" fill="#f2a0a0" stroke="#d97b7f" stroke-width="2"/>'),
  'Hähnchen': legen(punkte(9, 14, [76, 44, 16]), '<path d="M-14 2q2-11 14-10t13 8q-3 9-14 8t-13-6z" fill="#e8c088" stroke="#b9813f" stroke-width="2"/><path d="M-6-4l4 8M2-5l4 8" stroke="#b9813f" stroke-width="2"/>'),
  'Thunfisch': legen(punkte(13, 9, [80, 50, 22]), '<path d="M-11-3l8-5 10 2 5 6-7 6-11 1-6-4z" fill="#c99a86" stroke="#a37260" stroke-width="1.5"/><path d="M-5-2l10 3" stroke="#a37260" stroke-width="1.5"/>'),
  'Garnelen': legen(punkte(6, 35, [76, 42]), '<path d="M11-7a13 13 0 1 0 1 15" fill="none" stroke="#f08a66" stroke-width="8" stroke-linecap="round"/><path d="M-4-12l2 7M-13-2l7 1M-9 9l4-5" stroke="#fbd0bd" stroke-width="2"/>'),
  'Muscheln': legen(punkte(5, 5, [84, 56]), '<path d="M0 11Q-17 4-12-8 0-17 12-8 17 4 0 11z" fill="#3b3a55"/><path d="M0 7Q-10 2-8-5 0-11 8-5 10 2 0 7z" fill="#f0a65a"/>'),
  'Tintenfisch': legen(punkte(7, 15, [60, 84, 24]), '<circle r="10" fill="none" stroke="#fff3e6" stroke-width="6"/><circle r="13" fill="none" stroke="#dcb9a4" stroke-width="1.2"/>'),
  'Pilze': legen(punkte(6, 25, [80, 14, 58]), '<path d="M-11 0a11 9 0 0 1 22 0h-7v9h-8v-9z" fill="#e9dcc6" stroke="#8a6f4d" stroke-width="1.5"/>'),
  'Ananas': legen(punkte(9, 40, [62, 86, 32]), '<path d="M-11 7L-6-8H6L11 7Q0 12-11 7z" fill="#ffe14a" stroke="#d9a400" stroke-width="2"/><path d="M-3-4l-2 9M4-4l1 9" stroke="#d9a400" stroke-width="1.5"/>'),
  'Spinat': legen(punkte(11, 6, [78, 46, 18]), '<path d="M-15 1Q-5-14 15-2 5 13-15 1z" fill="#2c7a3f"/><path d="M-12 1Q0-3 11-1" fill="none" stroke="#7cb884" stroke-width="1.5"/>'),
  'Zucchini': legen(punkte(8, 30, [72, 40]), '<circle r="13" fill="#3f8a3b"/><circle r="10.5" fill="#dbe8a4"/><circle cx="-3" cy="-3" r="1.5" fill="#a9bd68"/><circle cx="4" r="1.5" fill="#a9bd68"/><circle cx="-1" cy="4" r="1.5" fill="#a9bd68"/>'),
  'Gorgonzola': legen(punkte(8, 33, [70, 36]), '<path d="M-11-6l12-5 10 7-3 11-14 3-7-7z" fill="#f3f0dc" stroke="#cfc9a5" stroke-width="1.5"/><circle cx="-3" cy="-2" r="2.3" fill="#5d83a6"/><circle cx="4" cy="2" r="1.9" fill="#5d83a6"/>'),
  'Feta': legen(punkte(10, 3, [58, 86, 26]), '<rect x="-7" y="-7" width="14" height="14" rx="2" fill="#fffdf6" stroke="#d3cdb9" stroke-width="1.5"/>'),
  'Parmesan': legen(punkte(13, 50, [80, 48, 20]), '<path d="M-12 2Q0-8 12-1 0-2-12 2z" fill="#dd9f2e" stroke="#b97f1c"/>'),
  'Paprika': legen(punkte(8, 48, [84, 52]), '<path d="M-10 4q10-14 20 0" fill="none" stroke="#3f9142" stroke-width="5" stroke-linecap="round"/>'),
  'Zwiebeln': legen(punkte(8, 60, [66, 88, 28]), '<path d="M-12 5a12 12 0 0 1 24 0M-7 5a7 7 0 0 1 14 0" fill="none" stroke="#9a3f86" stroke-width="2.6" stroke-linecap="round"/>'),
  'Peperoni': legen(punkte(7, 28, [54, 84]), '<path d="M-14-3Q0-9 14 5-2 7-14-3z" fill="#e2231a"/><path d="M-14-3l-5-3" stroke="#3f9142" stroke-width="3.5" stroke-linecap="round"/>'),
  'Oliven': legen(punkte(9, 8, [56, 88, 22]), '<circle r="6.5" fill="#2f2b3a"/><circle r="2.5" fill="#f6cf62"/>'),
  'Mais': legen(punkte(16, 17, [34, 68, 90, 50]), '<circle r="3.6" fill="#ffe100" stroke="#c79a00"/>'),
  'Knoblauch': legen(punkte(8, 22, [44, 72]), '<path d="M-6 4Q-7-6 2-7 8-2 4 5-1 8-6 4z" fill="#fff6dc" stroke="#c9ab6c" stroke-width="1.5"/>'),
  'Zitrone': legen(punkte(4, 80, [66]), '<path d="M-15-4a15 15 0 0 0 30 0z" fill="#f7d21e"/><path d="M-11-3a11 11 0 0 0 22 0z" fill="#fff3a0"/><path d="M0-3v10M0-3l-7 7M0-3l7 7" stroke="#f7d21e" stroke-width="1.5"/>'),
  'Basilikum': legen(punkte(5, 65, [46, 70]), '<path d="M0-14q12 13 0 28q-12-15 0-28z" fill="#1f7a3a"/><path d="M0-10v20" stroke="#8fd19e" stroke-width="1.5"/>'),
  'Petersilie': legen(punkte(13, 31, [88, 30, 60]), '<g fill="#2f8f3e"><circle cx="-3.5" r="3.4"/><circle cx="3.5" r="3.4"/><circle cy="-4" r="3.4"/></g>'),
  'Oregano': legen(punkte(26, 11, [24, 52, 74, 90]), '<path d="M-4 0L4-1.5" stroke="#3c6b2c" stroke-width="2.6" stroke-linecap="round"/>'),
};
function bild(belaege) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '26 11 248 248');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<circle cx="150" cy="135" r="122" fill="#d99a4e"/><circle cx="150" cy="135" r="110" fill="#f0cf97"/>' + belaege.map((b) => BILDER[b] || '').join('');
  return svg;
}
const lage = (p) => {
  const belegt = Math.floor(p.blaetter / p.jeBelag);
  return { belegt, rest: p.blaetter % p.jeBelag, noch: p.jeBelag - (p.blaetter % p.jeBelag), naechster: p.belaege[belegt] };
};
const blaetter = (n) => (n === 1 ? '1 Blatt' : `${n} Blätter`);
const aufDerKarte = (p) => p.karte.filter((z) => z.mal).length;
const kartenText = (p) => `Speisekarte: ${aufDerKarte(p)} von ${p.karte.length} Pizzen`;
const balken = (h, p) => h('div', { class: 'pizza-bar' }, h('i', { style: `width:${(lage(p).rest / p.jeBelag) * 100}%` }));

// Die Pizza, an der die Klasse gerade arbeitet
function imOfen(h, p) {
  const l = lage(p);
  return h('div', { class: 'pizza-gross' },
    bild(p.belaege.slice(0, l.belegt)),
    h('div', { class: 'pizza-text' },
      h('h2', {}, `Im Ofen: Pizza ${p.name}`),
      h('p', { class: 'pizza-noch' }, `Noch ${blaetter(l.noch)} bis zum Belag ${l.naechster}`),
      balken(h, p),
      h('p', {}, `${p.blaetter} von ${p.ganz} Blättern gemeinsam geschafft`),
      h('ul', { class: 'pizza-liste' }, p.belaege.map((b, i) => h('li', { class: i < l.belegt ? 'da' : '' }, i < l.belegt ? '✓ ' : '', b)))));
}
// Eine andere Pizza von der Speisekarte: fertig oder noch nicht gebacken
function vonDerKarte(h, p, i) {
  const z = p.karte[i];
  return h('div', { class: 'pizza-gross' + (z.mal ? '' : ' zu') },
    bild(z.mal ? z.belaege : []),
    h('div', { class: 'pizza-text' },
      h('h2', {}, `Pizza ${z.name}`),
      h('p', { class: 'pizza-noch' }, z.mal ? (z.mal > 1 ? `✓ Schon ${z.mal} Mal fertig gebacken` : '✓ Fertig gebacken') : 'Noch nicht gebacken'),
      h('p', {}, `${z.belaege.length * p.jeBelag} Blätter für ${z.belaege.length} Beläge`),
      h('ul', { class: 'pizza-liste' }, z.belaege.map((b) => h('li', { class: z.mal ? 'da' : '' }, z.mal ? '✓ ' : '', b)))));
}
// Alle Pizzen klein nebeneinander. Mit "waehlen" sind es Knöpfe, sonst nur Bilder.
function speisekarte(h, p, waehlen, gewaehlt) {
  return h('div', { class: 'pizza-karte' }, p.karte.map((z, i) => {
    const jetzt = i === p.nr;
    const text = z.mal ? (z.mal > 1 ? `${z.mal} × fertig` : 'fertig') : jetzt ? 'im Ofen' : 'kommt noch';
    const inhalt = [bild(z.mal ? z.belaege : jetzt ? z.belaege.slice(0, lage(p).belegt) : []), h('b', {}, z.name), h('small', {}, text)];
    const klasse = (z.mal ? 'da' : jetzt ? 'jetzt' : 'zu') + (i === gewaehlt ? ' an' : '');
    return waehlen ? h('button', { type: 'button', class: klasse, 'aria-pressed': String(i === gewaehlt), onclick: () => waehlen(i) }, inhalt) : h('span', { class: klasse }, inhalt);
  }));
}

function oeffnen(h, p, extra) {
  const zu = () => { box.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => e.key === 'Escape' && zu();
  const box = h('div', { class: 'modal-back', onclick: (e) => e.target === box && zu() });
  const links = h('div', { class: 'pizza-links', 'aria-live': 'polite' });
  const rechts = h('div', { class: 'pizza-rechts' });
  const zeigen = (i, fokus) => {
    links.replaceChildren(i === p.nr ? imOfen(h, p) : vonDerKarte(h, p, i));
    rechts.replaceChildren(h('h3', {}, kartenText(p)), speisekarte(h, p, (n) => zeigen(n, true), i));
    if (!fokus) return;
    rechts.querySelectorAll('.pizza-karte button')[i].focus({ preventScroll: true });
    links.scrollIntoView({ block: 'nearest' });
  };
  zeigen(p.nr);
  const beamer = () => h('div', { class: 'pizza-beamer' }, imOfen(h, p), h('h3', {}, kartenText(p)), speisekarte(h, p));
  box.append(h('div', { class: 'modal pizza-modal', role: 'dialog', 'aria-label': 'Klassen-Pizza und Speisekarte' },
    h('p', { class: 'pizza-titel' }, `Klassen-Pizza ${p.className}`),
    h('div', { class: 'pizza-zwei' }, links, rechts),
    h('p', { class: 'muted small' }, 'Es zählt jedes erledigte Blatt der ganzen Klasse, Prüfungen nicht. Mit Punkten und Noten hat die Pizza nichts zu tun.'),
    h('div', { class: 'row' }, extra?.beamer ? h('button', { onclick: () => { zu(); extra.beamer(h, beamer); } }, '🖥 Beamer') : null, h('button', { class: 'primary', onclick: zu }, 'Schließen'))));
  document.addEventListener('keydown', esc);
  document.body.append(box);
  box.querySelector('button.primary').focus({ preventScroll: true });
}

// extra.beamer: Funktion aus classroom-ui.js, nur für Lehrkräfte
// Ist die Kachel breit genug, zeigt sie rechts die ganze Speisekarte in klein (style.css, @container).
export function pizzaKachel(h, p, extra) {
  const l = lage(p);
  return h('button', { class: 'pizza-kachel', type: 'button', title: 'Klassen-Pizza und Speisekarte ansehen', onclick: () => oeffnen(h, p, extra) },
    h('span', { class: 'pizza-innen' },
      bild(p.belaege.slice(0, l.belegt)),
      h('span', { class: 'pizza-info' },
        h('b', {}, extra?.mitName ? `Klassen-Pizza ${p.className}` : 'Klassen-Pizza'),
        h('span', {}, `${p.name}: noch ${blaetter(l.noch)} bis ${l.naechster}`),
        balken(h, p),
        h('span', {}, kartenText(p))),
      h('span', { class: 'pizza-streifen', 'aria-hidden': 'true' }, speisekarte(h, p))));
}
