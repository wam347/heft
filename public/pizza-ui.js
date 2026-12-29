// Klassen-Pizza: kleine Kachel und große Ansicht (auch für den Beamer). Die Zahlen kommen aus src/pizza.js.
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
// Reihenfolge wie BELAEGE in src/pizza.js
const SCHICHTEN = [
  '<circle cx="150" cy="135" r="104" fill="#c8371f"/>',
  '<circle cx="150" cy="135" r="97" fill="#f6cf62"/>' + legen(punkte(9, 12, [30, 62, 82]), '<ellipse rx="14" ry="9" fill="#fbe08f"/>'),
  legen(punkte(8, 0, [72, 40]), '<circle r="15" fill="#b3261e"/><circle cx="-5" cy="-4" r="2.5" fill="#d9675c"/><circle cx="5" cy="3" r="2.5" fill="#d9675c"/>'),
  legen(punkte(6, 25, [80, 14, 58]), '<path d="M-11 0a11 9 0 0 1 22 0h-7v9h-8v-9z" fill="#e9dcc6" stroke="#8a6f4d" stroke-width="1.5"/>'),
  legen(punkte(8, 48, [84, 52]), '<path d="M-10 4q10-14 20 0" fill="none" stroke="#3f9142" stroke-width="5" stroke-linecap="round"/>'),
  legen(punkte(9, 8, [56, 88, 22]), '<circle r="6.5" fill="#2f2b3a"/><circle r="2.5" fill="#f6cf62"/>'),
  legen(punkte(16, 17, [34, 68, 90, 50]), '<circle r="3.6" fill="#ffe100" stroke="#c79a00"/>'),
  legen(punkte(5, 65, [46, 70]), '<path d="M0-14q12 13 0 28q-12-15 0-28z" fill="#1f7a3a"/><path d="M0-10v20" stroke="#8fd19e" stroke-width="1.5"/>'),
];
function bild(belegt) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '26 11 248 248');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<circle cx="150" cy="135" r="122" fill="#d99a4e"/><circle cx="150" cy="135" r="110" fill="#f0cf97"/>' + SCHICHTEN.slice(0, belegt).join('');
  return svg;
}
const lage = (p) => {
  const belegt = Math.floor(p.blaetter / p.jeBelag);
  return { belegt, rest: p.blaetter % p.jeBelag, noch: p.jeBelag - (p.blaetter % p.jeBelag), naechster: p.belaege[belegt] };
};
const blaetter = (n) => (n === 1 ? '1 Blatt' : `${n} Blätter`);
const regal = (n) => (n > 5 ? `🍕 × ${n}` : '🍕'.repeat(n));

function gross(h, p) {
  const l = lage(p);
  return h('div', { class: 'pizza-gross' },
    bild(l.belegt),
    h('div', { class: 'pizza-text' },
      h('h2', {}, `Unsere Klassen-Pizza · ${p.className}`),
      h('p', { class: 'pizza-noch' }, `Noch ${blaetter(l.noch)} bis zum Belag ${l.naechster}`),
      h('div', { class: 'pizza-bar' }, h('i', { style: `width:${(l.rest / p.jeBelag) * 100}%` })),
      h('p', {}, `${p.blaetter} von ${p.ganz} Blättern gemeinsam geschafft`),
      h('ul', { class: 'pizza-liste' }, p.belaege.map((b, i) => h('li', { class: i < l.belegt ? 'da' : '' }, i < l.belegt ? '✓ ' : '', b))),
      h('p', { class: 'pizza-regal' }, 'Regal der Klasse: ', p.fertig ? `${regal(p.fertig)} ${p.fertig === 1 ? '1 fertige Pizza' : `${p.fertig} fertige Pizzen`}` : 'noch leer')));
}

function oeffnen(h, p, extra) {
  const zu = () => { box.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => e.key === 'Escape' && zu();
  const box = h('div', { class: 'modal-back', onclick: (e) => e.target === box && zu() });
  box.append(h('div', { class: 'modal pizza-modal', role: 'dialog', 'aria-label': 'Klassen-Pizza' },
    gross(h, p),
    h('p', { class: 'muted small' }, 'Es zählt jedes erledigte Blatt der ganzen Klasse, Prüfungen nicht. Mit Punkten und Noten hat die Pizza nichts zu tun.'),
    h('div', { class: 'row' }, extra?.beamer ? h('button', { onclick: () => { zu(); extra.beamer(h, () => gross(h, p)); } }, '🖥 Beamer') : null, h('button', { class: 'primary', onclick: zu }, 'Schließen'))));
  document.addEventListener('keydown', esc);
  document.body.append(box);
  box.querySelector('button.primary').focus();
}

// extra.beamer: Funktion aus classroom-ui.js, nur für Lehrkräfte
export function pizzaKachel(h, p, extra) {
  const l = lage(p);
  return h('button', { class: 'pizza-kachel', type: 'button', title: 'Klassen-Pizza groß ansehen', onclick: () => oeffnen(h, p, extra) },
    bild(l.belegt),
    h('span', {},
      h('b', {}, extra?.mitName ? `Klassen-Pizza ${p.className}` : 'Klassen-Pizza'),
      h('span', {}, `noch ${blaetter(l.noch)} bis ${l.naechster}`),
      p.fertig ? h('span', {}, `${regal(p.fertig)} im Regal`) : null));
}
