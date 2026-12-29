// Unterrichtsmethoden: Kartenabfrage, Zielscheibe, Lerntempoduett, Helfersystem.
// Schüler: Leiste unten und Fenster zum Mitmachen. Lehrkraft: Karten im Reiter „Unterricht“ und Beamer-Ansicht.
// Der Stand kommt über die Live-Verbindung (classroom-ui.js), jeder bekommt nur, was er sehen darf (src/methoden.js).
const klassen = new Map(); // Klasse → letzte Meldung
const gesehen = new Set(); // Läufe, die auf diesem Gerät schon von selbst aufgegangen sind
const entwurf = new Map(); // Lauf → noch nicht gesendete Eingaben
let offen = null; // { classId, art } gerade geöffnetes Fenster
let ctx = null;
const NAME = { karten: '🗂 Kartenabfrage', ziel: '🎯 Zielscheibe', tempo: '⏩ Lerntempoduett', helfer: '🤝 Helfersystem' };
const ARTEN = Object.keys(NAME);
const nummern = (n) => Array.from({ length: n }, (_, i) => i + 1);
const liste = (namen) => (namen.length < 2 ? namen.join('') : `${namen.slice(0, -1).join(', ')} und ${namen.at(-1)}`);
const lauf = (classId, art) => klassen.get(classId)?.methoden[art];

export function methodenMessage(c, msg) {
  ctx = c;
  const alt = klassen.get(msg.classId);
  if (alt && alt.start === msg.start && msg.stand < alt.stand) return; // überholte Meldung
  klassen.set(msg.classId, msg);
  window.dispatchEvent(new CustomEvent('heft-methoden', { detail: msg.classId }));
  zeichnen();
}
export function stopMethoden() {
  klassen.clear();
  entwurf.clear();
  offen = null;
  document.getElementById('meth-overlay')?.remove();
  document.getElementById('meth-pills')?.remove();
}
async function senden(classId, art, schritt, body = {}) {
  try {
    methodenMessage(ctx, await ctx.api(`/classes/${classId}/methoden/${art}/${schritt}`, { body: { lauf: lauf(classId, art)?.id, ...body } }));
    return true;
  } catch (x) {
    ctx.toast(x.message, true);
    return false;
  }
}

// ---------- Schülergerät ----------
function hinweis(art, m) {
  if (art === 'karten') return m.offen ? '🗂 Karten schreiben' : null;
  if (art === 'ziel') return m.offen && !m.dabei ? '🎯 Rückmeldung geben' : m.zeigen ? '🎯 Ergebnis ansehen' : null;
  if (art === 'tempo') {
    if (!m.ich) return '⏩ Lerntempoduett: mitmachen';
    if (m.ich.was === 'vergleicht') return `⏩ Vergleiche mit ${liste(m.ich.partner)}`;
    return m.ich.was === 'wartet' ? '⏩ Du wartest auf einen Partner' : m.ich.was === 'fertig' ? null : `⏩ Aufgabe ${m.ich.aufgabe} fertig?`;
  }
  const i = m.ich;
  if (i.einsatz) return `🤝 Du hilfst ${i.einsatz.name}`;
  if (i.ruf?.helfer) return `🤝 ${i.ruf.helfer} hilft dir`;
  if (i.gesucht.length) return `🤝 ${i.gesucht[0].name} braucht Hilfe`;
  return i.ruf ? '🤝 Du wartest auf Hilfe' : '🤝 Helfersystem';
}
// Neu gestartet: einmal von selbst öffnen, danach nur noch über die Leiste
const vonSelbst = (art, m) => (art === 'ziel' ? m.offen && !m.dabei : art === 'karten' ? m.offen : art === 'tempo' ? !m.ich : !m.ich.fertig.length && !m.ich.ruf);

function zeichnen() {
  const { h } = ctx;
  const da = [...klassen.values()].filter((k) => !k.teacher).flatMap((k) => ARTEN.filter((a) => k.methoden[a]).map((art) => ({ classId: k.classId, art, m: k.methoden[art] })));
  if (offen && !da.some((x) => x.classId === offen.classId && x.art === offen.art)) offen = null;
  for (const x of da) {
    if (gesehen.has(x.m.id)) continue;
    if (offen) break; // eins nach dem anderen
    gesehen.add(x.m.id);
    if (vonSelbst(x.art, x.m)) offen = { classId: x.classId, art: x.art };
  }
  const zeigen = da.map((x) => ({ ...x, text: hinweis(x.art, x.m) })).filter((x) => x.text);
  let pills = document.getElementById('meth-pills');
  if (!zeigen.length) pills?.remove();
  else {
    if (!pills) {
      pills = h('div', { id: 'meth-pills', role: 'status' });
      document.body.append(pills);
    }
    const key = JSON.stringify(zeigen.map((x) => [x.m.id, x.text]));
    if (pills.dataset.key !== key) {
      pills.dataset.key = key;
      pills.replaceChildren(...zeigen.map((x) => h('button', { onclick: () => { offen = { classId: x.classId, art: x.art }; zeichnen(); } }, x.text)));
    }
  }
  fenster();
}

function fenster() {
  const { h } = ctx;
  let ov = document.getElementById('meth-overlay');
  const m = offen && lauf(offen.classId, offen.art);
  if (!m) return ov?.remove();
  const { classId, art } = offen;
  const key = JSON.stringify(m);
  if (ov?.dataset.key === key) return;
  const zu = () => { offen = null; zeichnen(); };
  if (!ov) {
    ov = h('div', { id: 'meth-overlay', role: 'dialog', 'aria-label': NAME[art].slice(3), onclick: (e) => e.target === ov && zu(), onkeydown: (e) => e.key === 'Escape' && zu() });
    document.body.append(ov);
  }
  ov.dataset.key = key;
  const imText = document.activeElement?.closest?.('#meth-overlay textarea');
  if (!entwurf.has(m.id)) entwurf.set(m.id, {});
  ov.replaceChildren(h('div', { class: 'pollcard meth' },
    h('div', { class: 'muted small' }, NAME[art]), h('div', { class: 'pq' }, h('b', {}, m.titel)),
    SCHUELER[art](m, (schritt, body) => senden(classId, art, schritt, body), entwurf.get(m.id)),
    h('button', { class: 'x', onclick: zu }, 'Schließen')));
  if (imText) {
    const t = ov.querySelector('textarea');
    t?.focus();
    t?.setSelectionRange(t.value.length, t.value.length);
  }
}

const SCHUELER = {
  karten(m, tun, e) {
    const { h } = ctx;
    const feld = h('textarea', { rows: 2, maxlength: 120, placeholder: 'Ein Gedanke je Karte, kurz', 'aria-label': 'Neue Karte', oninput: () => (e.text = feld.value) });
    feld.value = e.text || '';
    const ab = async () => {
      if (!feld.value.trim()) return;
      const text = feld.value;
      e.text = '';
      if (!(await tun('karte', { text }))) e.text = text;
    };
    feld.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); ab(); } });
    return [
      m.offen && m.meine.length < m.max ? [feld, h('button', { class: 'primary', onclick: ab }, 'Karte abschicken')] : h('p', { class: 'muted' }, m.offen ? 'Mehr Karten gehen nicht.' : 'Es werden keine Karten mehr angenommen.'),
      m.meine.length ? h('div', { class: 'mkarten' }, m.meine.map((k) => h('div', { class: 'mkarte' }, h('span', {}, k.text), h('button', { title: 'Karte zurücknehmen', 'aria-label': `Karte zurücknehmen: ${k.text}`, onclick: () => tun('zurueck', { id: k.id }) }, '×')))) : null,
      h('p', { class: 'muted small' }, m.namen ? 'Dein Name steht auf der Karte.' : 'Ohne Namen: Auch die Lehrkraft sieht nicht, von wem eine Karte ist.', ' Nach dem Unterricht werden die Karten gelöscht.'),
    ];
  },
  ziel(m, tun, e) {
    const { h } = ctx;
    if (m.offen && !m.dabei) {
      const werte = (e.werte ||= m.aussagen.map(() => 0));
      const ab = h('button', { class: 'primary', disabled: werte.some((w) => !w), onclick: () => tun('stimme', { werte }) }, 'Abschicken');
      return [
        h('div', { class: 'mskala muted small' }, h('span', {}, '1 = stimmt gar nicht'), h('span', {}, `${m.stufen} = stimmt genau`)),
        m.aussagen.map((a, i) => h('div', { class: 'maussage', role: 'group', 'aria-label': a }, h('div', {}, a), h('div', { class: 'mstufen' }, nummern(m.stufen).map((n) => h('button', {
          class: werte[i] === n ? 'an' : '', 'aria-pressed': String(werte[i] === n), onclick: (ev) => {
            werte[i] = n;
            for (const b of ev.currentTarget.parentElement.children) { b.classList.toggle('an', b === ev.currentTarget); b.setAttribute('aria-pressed', String(b === ev.currentTarget)); }
            ab.disabled = werte.some((w) => !w);
          },
        }, String(n)))))),
        ab, h('p', { class: 'muted small' }, 'Anonym: Niemand sieht, was du gewählt hast. Du kannst es danach nicht mehr ändern.'),
      ];
    }
    return m.zeigen ? scheibeMitLegende(m) : h('p', {}, m.dabei ? 'Danke für deine Rückmeldung!' : 'Die Zielscheibe ist geschlossen.');
  },
  tempo(m, tun) {
    const { h } = ctx;
    const i = m.ich;
    const ort = m.ort ? h('p', {}, '📍 Treffpunkt: ', h('b', {}, m.ort)) : null;
    if (!i) return [h('p', {}, `Es gibt ${m.anzahl} ${m.anzahl === 1 ? 'Aufgabe' : 'Aufgaben'}. Du arbeitest allein und in deinem Tempo. Bist du fertig, vergleichst du mit jemandem, der auch gerade fertig ist.`), ort,
      h('button', { class: 'primary', onclick: () => tun('dabei') }, 'Mitmachen')];
    const kopf = h('div', { class: 'mschritte' }, nummern(m.anzahl).map((n) => h('span', { class: n < i.aufgabe || i.was === 'fertig' ? 'da' : n === i.aufgabe ? 'jetzt' : '' }, String(n))));
    if (i.was === 'fertig') return [kopf, h('p', {}, h('b', {}, 'Du bist mit allem fertig. Super!'))];
    if (i.was === 'arbeitet') return [kopf, h('p', {}, `Bearbeite Aufgabe ${i.aufgabe} allein. Tippe erst danach auf den Knopf.`), h('button', { class: 'primary', onclick: () => tun('fertig', { nr: i.aufgabe }) }, `✓ Aufgabe ${i.aufgabe} ist fertig`)];
    if (i.was === 'vergleicht') return [kopf, h('p', { class: 'mgross' }, 'Vergleiche mit ', h('b', {}, liste(i.partner))), ort, h('p', {}, `Erklärt euch eure Lösung zu Aufgabe ${i.aufgabe}. Verbessert, was falsch ist.`),
      h('button', { class: 'primary', onclick: () => tun('verglichen', { nr: i.aufgabe }) }, i.aufgabe < m.anzahl ? '✓ Verglichen, weiter zur nächsten Aufgabe' : '✓ Verglichen')];
    return [kopf, i.allein
      ? [h('p', {}, 'Es kommt niemand mehr nach.'), (i.offenePaare || []).map((p) => h('button', { onclick: () => tun('dazu', { paar: p.id }) }, `Zu ${liste(p.namen)} dazusetzen`)), h('button', { class: 'primary', onclick: () => tun('verglichen', { nr: i.aufgabe }) }, 'Ohne Partner weiter')]
      : [h('p', { class: 'mgross' }, 'Warte kurz auf einen Partner.'), ort, h('p', { class: 'muted' }, 'Sobald jemand mit derselben Aufgabe fertig ist, siehst du hier den Namen.')]];
  },
  helfer(m, tun) {
    const { h } = ctx;
    const i = m.ich;
    const hat = new Set(i.fertig);
    return [
      i.einsatz ? h('div', { class: 'mruf' }, h('p', {}, 'Du hilfst ', h('b', {}, i.einsatz.name), ` bei Aufgabe ${i.einsatz.aufgabe}. Erkläre den Weg, verrate nicht gleich die Lösung.`), h('button', { class: 'primary', onclick: () => tun('ende', { id: i.einsatz.id }) }, '✓ Fertig geholfen')) : null,
      i.gesucht.map((r) => h('div', { class: 'mruf' }, h('p', {}, h('b', {}, r.name), ` braucht Hilfe bei Aufgabe ${r.aufgabe}.`), h('button', { class: 'primary', onclick: () => tun('uebernehmen', { id: r.id }) }, 'Ich helfe'))),
      i.ruf ? h('div', { class: 'mruf' }, h('p', {}, i.ruf.helfer ? [h('b', {}, i.ruf.helfer), ` hilft dir bei Aufgabe ${i.ruf.aufgabe}.`] : `Du wartest auf Hilfe bei Aufgabe ${i.ruf.aufgabe}.`), h('button', { onclick: () => tun('ende', { id: i.ruf.id }) }, 'Hat sich erledigt')) : null,
      nummern(m.anzahl).map((n) => h('div', { class: 'maufgabe' + (hat.has(n) ? ' da' : '') }, h('b', {}, `Aufgabe ${n}`),
        hat.has(n) ? h('button', { title: 'Doch noch nicht fertig', onclick: () => tun('fertig', { aufgabe: n, fertig: false }) }, '✓ fertig') : [h('button', { onclick: () => tun('fertig', { aufgabe: n }) }, 'Ich bin fertig'), i.ruf ? null : h('button', { onclick: () => tun('rufen', { aufgabe: n }) }, '🙋 Hilfe')])),
      hat.size ? h('label', { class: 'chk wrap' }, h('input', { type: 'checkbox', checked: i.hilft, onchange: (ev) => tun('bereit', { hilft: ev.target.checked }) }), 'Ich kann anderen helfen') : null,
      h('p', { class: 'muted small' }, 'Wer fertig ist und helfen kann, steht am Beamer. Wer Hilfe braucht, steht dort nicht.'),
    ];
  },
};

// ---------- Zielscheibe zeichnen ----------
const FARBE = ['#004494', '#b80016', '#1b6e38', '#8a4b00', '#5b2a86', '#00697a', '#a3126e', '#444444'];
const NS = 'http://www.w3.org/2000/svg';
function scheibe(m) {
  const n = m.aussagen.length, R = 100;
  const ort = (r, w) => [(R * 0 + r * Math.sin(w)).toFixed(1), (-r * Math.cos(w)).toFixed(1)];
  let s = '';
  // Ringe: innen „stimmt genau“
  nummern(m.stufen).forEach((k) => { s += `<circle r="${(R * (m.stufen - k + 1)) / m.stufen}" fill="${k % 2 ? '#e6edf7' : '#fff'}" stroke="#9fb3d1" stroke-width=".5"/>`; });
  for (let i = 0; i < n; i++) {
    const von = (i / n) * 2 * Math.PI, breite = (2 * Math.PI) / n;
    const [x, y] = ort(R, von);
    s += `<line x2="${x}" y2="${y}" stroke="#5b6b85" stroke-width=".7"/>`;
    const [tx, ty] = ort(R + 9, von + breite / 2);
    s += `<text x="${tx}" y="${ty}" font-size="11" font-weight="700" fill="${FARBE[i]}" text-anchor="middle" dominant-baseline="central">${i + 1}</text>`;
    m.punkte[i].forEach((anzahl, stufe) => {
      for (let k = 0; k < anzahl; k++) {
        const t = ((k + 1) * 0.618034) % 1, q = ((k * 0.37) % 1) - 0.5; // gleichmäßig verteilt, bleibt beim Nachrücken stehen
        const [px, py] = ort((R * (m.stufen - 1 - stufe + 0.5 + q * 0.5)) / m.stufen, von + breite * (0.1 + 0.8 * t));
        s += `<circle cx="${px}" cy="${py}" r="2.7" fill="${FARBE[i]}" stroke="#fff" stroke-width=".6"/>`;
      }
    });
  }
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-116 -116 232 232');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Zielscheibe mit allen Rückmeldungen');
  svg.innerHTML = s;
  return svg;
}
const mittel = (zahlen) => {
  const n = zahlen.reduce((a, b) => a + b, 0);
  return n ? zahlen.reduce((a, z, i) => a + z * (i + 1), 0) / n : null;
};
const komma = (x) => x.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
function scheibeMitLegende(m) {
  const { h } = ctx;
  return h('div', { class: 'mziel' }, scheibe(m), h('div', { class: 'mlegende' },
    m.aussagen.map((a, i) => {
      const w = mittel(m.punkte[i]);
      return h('div', {}, h('b', { style: `background:${FARBE[i]}` }, String(i + 1)), h('span', {}, a), h('em', {}, w == null ? '–' : `Ø ${komma(w)}`));
    }),
    h('p', {}, `Mitte = stimmt genau (${m.stufen}). ${m.stimmen} ${m.stimmen === 1 ? 'Rückmeldung' : 'Rückmeldungen'}.`)));
}

// ---------- Lehrkraft: Beamer ----------
let gewaehlt = null; // Karte, die gerade verschoben wird (antippen, dann Überschrift antippen; oder ziehen)
const BUEHNE = {
  karten(m, tun, ordnen, neu) {
    const { h } = ctx;
    const legen = (spalte) => { const id = gewaehlt; gewaehlt = null; if (id != null) tun('ordnen', { id, spalte }); };
    const spalte = (id, name, list, zu) => h('section', {
      class: 'bspalte', ondragover: (e) => e.preventDefault(), ondrop: (e) => { e.preventDefault(); legen(id); },
    }, h('header', { role: 'button', tabindex: '0', onclick: () => legen(id), onkeydown: (e) => e.key === 'Enter' && legen(id) }, name, h('small', {}, ` ${list.length}`)),
    zu ? h('p', {}, list.length ? 'Neue Karten sind noch verdeckt.' : 'Noch keine neuen Karten.') : list.map((k) => h('div', {
      class: 'bkarte' + (gewaehlt === k.id ? ' an' : ''), draggable: 'true', tabindex: '0', role: 'button', 'aria-pressed': String(gewaehlt === k.id),
      ondragstart: () => (gewaehlt = k.id), onclick: () => { gewaehlt = gewaehlt === k.id ? null : k.id; neu(); }, onkeydown: (e) => { if (e.key === 'Enter') { gewaehlt = gewaehlt === k.id ? null : k.id; neu(); } },
    }, h('span', {}, k.text), k.name ? h('small', {}, k.name) : null,
    gewaehlt === k.id ? h('button', { onclick: (e) => { e.stopPropagation(); gewaehlt = null; tun('loeschen', { id: k.id }); } }, 'Karte löschen') : null)));
    return h('div', { class: 'bkarten' },
      spalte(0, m.spalten.length ? 'Neu' : 'Karten', m.karten.filter((k) => !k.spalte), m.verdeckt && !ordnen),
      m.spalten.map((s) => spalte(s.id, s.name, m.karten.filter((k) => k.spalte === s.id))));
  },
  ziel: (m) => scheibeMitLegende(m),
  tempo(m) {
    const { h } = ctx;
    return h('div', { class: 'bmeth' }, m.ort ? h('p', {}, '📍 Treffpunkt: ', h('b', {}, m.ort)) : null, h('div', { class: 'bspalten' },
      nummern(m.anzahl).map((n) => {
        const hier = m.leute.filter((s) => s.aufgabe === n);
        const arbeitet = hier.filter((s) => s.was === 'arbeitet').length;
        return h('section', { class: 'bspalte' }, h('header', {}, `Aufgabe ${n}`),
          h('p', {}, arbeitet ? `${arbeitet} ${arbeitet === 1 ? 'arbeitet' : 'arbeiten'} allein` : ' '),
          m.paare.filter((p) => p.aufgabe === n).map((p) => h('div', { class: 'bkarte paar' }, h('span', {}, liste(p.namen)), h('small', {}, 'vergleichen'))),
          hier.filter((s) => s.was === 'wartet').map((s) => h('div', { class: 'bkarte wartet' }, h('span', {}, s.name), h('small', {}, 'sucht einen Partner'))));
      }),
      h('section', { class: 'bspalte' }, h('header', {}, '✓ Fertig'), m.leute.filter((s) => s.was === 'fertig').map((s) => h('div', { class: 'bkarte' }, h('span', {}, s.name))))));
  },
  helfer(m) {
    const { h } = ctx;
    return h('div', { class: 'bmeth' }, h('p', {}, m.offen ? `${m.offen} ${m.offen === 1 ? 'wartet' : 'warten'} auf Hilfe. Helfer, schaut auf euer Gerät!` : 'Gerade braucht niemand Hilfe.'), h('div', { class: 'bspalten' },
      m.helfer.map((namen, i) => h('section', { class: 'bspalte' }, h('header', {}, `Aufgabe ${i + 1}`), namen.length ? namen.map((n) => h('div', { class: 'bkarte paar' }, h('span', {}, n))) : h('p', {}, 'Noch keine Helfer')))));
  },
};
function buehne(classId, art, ordnen = false) {
  const { h } = ctx;
  if (document.querySelector('.beamer.meth')) return;
  const el = h('div', { class: `beamer meth ${art}`, role: 'dialog', 'aria-label': `${NAME[art].slice(3)} am Beamer`, tabindex: '-1' });
  let key = '';
  const close = () => {
    window.removeEventListener('heft-methoden', upd);
    document.removeEventListener('fullscreenchange', fs);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    gewaehlt = null;
    el.remove();
  };
  const fs = () => { if (!document.fullscreenElement) close(); };
  const upd = () => {
    const m = lauf(classId, art);
    if (!m) return close();
    const k = JSON.stringify([m, gewaehlt]);
    if (k === key) return;
    key = k;
    const rollen = [...el.querySelectorAll('.bspalte')].map((x) => x.scrollTop);
    el.replaceChildren(...[h('button', { class: 'bclose', title: 'Schließen (Esc)', onclick: close }, '×'), h('h1', {}, m.titel),
      art === 'karten' && m.spalten.length ? h('p', { class: 'btipp' }, gewaehlt != null ? 'Jetzt die Überschrift antippen.' : 'Karte antippen, dann die Überschrift. Oder ziehen.') : null,
      BUEHNE[art](m, (schritt, body) => senden(classId, art, schritt, body), ordnen, upd)].filter(Boolean));
    el.querySelectorAll('.bspalte').forEach((x, i) => (x.scrollTop = rollen[i] || 0));
  };
  el.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  window.addEventListener('heft-methoden', upd);
  document.body.append(el);
  upd();
  el.focus();
  if (!ordnen) {
    el.requestFullscreen?.().catch(() => {});
    document.addEventListener('fullscreenchange', fs);
  }
}

// ---------- Lehrkraft: Karten im Reiter „Unterricht“ ----------
async function kopieren(text) {
  try {
    await navigator.clipboard.writeText(text);
    ctx.toast('Kopiert.');
  } catch { ctx.toast('Kopieren geht in diesem Browser nicht.', true); }
}
const kartenText = (m) => [m.titel, ...[...m.spalten, { id: 0, name: m.spalten.length ? 'Noch nicht einsortiert' : 'Karten' }].flatMap((s) => {
  const k = m.karten.filter((x) => x.spalte === s.id);
  return k.length ? ['', `${s.name}:`, ...k.map((x) => `- ${x.text}${x.name ? ` (${x.name})` : ''}`)] : [];
})].join('\n');
const zielText = (m) => [m.titel, `${m.stimmen} Rückmeldungen, ${m.stufen} = stimmt genau`, ...m.aussagen.map((a, i) => { const w = mittel(m.punkte[i]); return `- ${a}: ${w == null ? 'keine' : `Durchschnitt ${komma(w)}`}`; })].join('\n');
// Vorgabe wie bei Oncoo (Wunsch von Marcus). Gemerkt wird auf dem Gerät nur, was davon abweicht.
const AUSSAGEN = ['Ich erkenne den Vorteil des heute erarbeiteten Vorgehens.', 'Ich kann das Gelernte sicher anwenden.', 'Ich habe heute gut mitgemacht.', 'Ich erkenne die berufliche Bedeutung der Inhalte.'];
const MERK = 'heft-zielscheibe-eigene';

const LEHRKRAFT = {
  karten: {
    info: 'Alle schreiben Ideen auf Karten. Du ordnest sie am Beamer unter Überschriften.',
    form(h) {
      const titel = h('input', { placeholder: 'Frage, z. B. „Was gehört zu einem Netzwerk?“', maxlength: 200, 'aria-label': 'Frage' });
      const spalten = h('textarea', { rows: 2, placeholder: 'Überschriften, eine je Zeile (geht auch später)', 'aria-label': 'Überschriften' });
      const namen = h('input', { type: 'checkbox' }), verdeckt = h('input', { type: 'checkbox' });
      return { felder: [titel, spalten, h('label', { class: 'chk wrap' }, namen, 'Namen auf die Karten schreiben'), h('label', { class: 'chk wrap' }, verdeckt, 'Neue Karten am Beamer verdecken, bis ich sie einsortiert habe')],
        werte: () => ({ titel: titel.value, spalten: spalten.value.split('\n'), namen: namen.checked, verdeckt: verdeckt.checked }) };
    },
    lauf(m, tun, h, classId) {
      const neu = h('input', { placeholder: 'Neue Überschrift', maxlength: 60, 'aria-label': 'Neue Überschrift' });
      return [h('p', {}, `${m.anzahl} ${m.anzahl === 1 ? 'Karte' : 'Karten'}, ${m.karten.filter((k) => !k.spalte).length} noch nicht einsortiert.`),
        m.spalten.length ? h('div', { class: 'mspalten' }, m.spalten.map((s) => h('span', {}, s.name, h('button', { title: 'Überschrift löschen, die Karten bleiben', 'aria-label': `Überschrift löschen: ${s.name}`, onclick: () => tun('spalteWeg', { id: s.id }) }, '×')))) : null,
        m.spalten.length < 6 ? h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); if (neu.value.trim()) tun('spalte', { name: neu.value }); } }, neu, h('button', {}, '+')) : null,
        h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => buehne(classId, 'karten', true) }, '🗂 Karten ordnen'), h('button', { onclick: () => tun('annahme', { offen: !m.offen }) }, m.offen ? 'Keine Karten mehr annehmen' : 'Wieder Karten annehmen'),
          h('button', { disabled: !m.anzahl, onclick: () => kopieren(kartenText(m)) }, '📋 Als Text kopieren'))];
    },
  },
  ziel: {
    info: 'Anonyme Rückmeldung zu mehreren Aussagen, als Punkte auf einer Zielscheibe.',
    form(h) {
      let vor = AUSSAGEN;
      try { vor = JSON.parse(localStorage.getItem(MERK)) || AUSSAGEN; } catch {}
      const titel = h('input', { value: 'Wie war es heute?', maxlength: 120, 'aria-label': 'Titel' });
      const aussagen = h('textarea', { rows: 7, 'aria-label': 'Aussagen, eine je Zeile' });
      aussagen.value = vor.join('\n');
      const zurueck = h('button', { type: 'button', onclick: () => { aussagen.value = AUSSAGEN.join('\n'); } }, '↺ Standardfragen');
      const stufen = h('select', { 'aria-label': 'Stufen' }, [3, 4, 5, 6, 10].map((n) => h('option', { value: n, selected: n === 5 }, `${n} Stufen`)));
      return { felder: [titel, aussagen, h('div', { class: 'muted small' }, 'Zwei bis acht Aussagen, eine je Zeile.'), h('div', { class: 'row' }, stufen, zurueck)],
        werte: () => {
          const list = aussagen.value.split('\n').map((x) => x.trim()).filter(Boolean);
          try {
            if (!list.length || list.join('\n') === AUSSAGEN.join('\n')) localStorage.removeItem(MERK);
            else localStorage.setItem(MERK, JSON.stringify(list));
          } catch {}
          return { titel: titel.value, aussagen: list, stufen: Number(stufen.value) };
        } };
    },
    lauf: (m, tun, h) => [scheibeMitLegende(m), h('div', { class: 'row' },
      h('button', { onclick: () => tun('zeigen', { zeigen: !m.zeigen }) }, m.zeigen ? 'Bei den Schülern ausblenden' : 'Ergebnis den Schülern zeigen'),
      h('button', { onclick: () => tun('annahme', { offen: !m.offen }) }, m.offen ? 'Abstimmung schließen' : 'Wieder öffnen'),
      h('button', { disabled: !m.stimmen, onclick: () => kopieren(zielText(m)) }, '📋 Als Text kopieren'))],
  },
  tempo: {
    info: 'Alle arbeiten im eigenen Tempo. Wer fertig ist, vergleicht mit jemandem, der auch gerade fertig ist.',
    form(h) {
      const titel = h('input', { placeholder: 'Woran arbeitet ihr? z. B. 3.5.1 Anforderungen', maxlength: 200, 'aria-label': 'Woran arbeitet ihr?' });
      const anzahl = h('input', { type: 'number', min: 1, max: 8, value: 3, 'aria-label': 'Anzahl der Aufgaben' });
      const ort = h('input', { placeholder: 'Treffpunkt (wenn du möchtest), z. B. Fenster', maxlength: 60, 'aria-label': 'Treffpunkt' });
      return { felder: [titel, h('label', { class: 'chk' }, anzahl, 'Aufgaben'), ort], werte: () => ({ titel: titel.value, anzahl: Number(anzahl.value), ort: ort.value }) };
    },
    lauf(m, tun, h) {
      const wartet = m.leute.filter((s) => s.was === 'wartet');
      const stand = nummern(m.anzahl).map((n) => [n, m.leute.filter((s) => s.aufgabe === n && s.was !== 'fertig').map((s) => s.name)]);
      const fertig = m.leute.filter((s) => s.was === 'fertig').length;
      return [h('p', {}, `${m.dabei} machen mit, ${m.paare.length} ${m.paare.length === 1 ? 'Paar vergleicht' : 'Paare vergleichen'}, ${fertig} ${fertig === 1 ? 'ist' : 'sind'} ganz fertig.`),
        stand.map(([n, namen]) => (namen.length ? h('div', { class: 'small' }, h('b', {}, `Aufgabe ${n}: `), namen.join(', ')) : null)),
        wartet.map((s) => h('div', { class: 'row mwartet' }, h('span', {}, `${s.name} wartet (Aufgabe ${s.aufgabe})`), h('button', { onclick: () => tun('weiter', { id: s.id }) }, 'Ohne Partner weiter')))];
    },
  },
  helfer: {
    info: 'Wer eine Aufgabe fertig hat, hilft anderen. Für Fragen an dich bleibt „✋ Frage“ im Blatt.',
    form(h) {
      const titel = h('input', { placeholder: 'Woran arbeitet ihr? z. B. 3.5.1 Anforderungen', maxlength: 200, 'aria-label': 'Woran arbeitet ihr?' });
      const anzahl = h('input', { type: 'number', min: 1, max: 10, value: 3, 'aria-label': 'Anzahl der Aufgaben' });
      return { felder: [titel, h('label', { class: 'chk' }, anzahl, 'Aufgaben')], werte: () => ({ titel: titel.value, anzahl: Number(anzahl.value) }) };
    },
    lauf: (m, tun, h) => [
      m.helfer.map((namen, i) => h('div', { class: 'small' }, h('b', {}, `Aufgabe ${i + 1}: `), `${m.fertig[i]} fertig`, namen.length ? `, helfen können ${liste(namen)}` : '')),
      m.rufe.length ? m.rufe.map((r) => h('div', { class: 'row mwartet' }, h('span', {}, `${r.name}, Aufgabe ${r.aufgabe}: `, r.helfer ? `${r.helfer} hilft` : 'wartet auf Hilfe'), h('button', { onclick: () => tun('ende', { id: r.id }) }, 'Erledigt'))) : h('p', { class: 'muted' }, 'Gerade braucht niemand Hilfe.')],
  },
};

export async function methodenCards(cls, c) {
  ctx = c;
  const { h, api, toast } = c;
  try { methodenMessage(c, await api(`/classes/${cls.id}/methoden`)); } catch {}
  const cards = ARTEN.map((art) => {
    const card = h('section', { class: `box mbox ${art}` });
    const [ico, ...name] = NAME[art].split(' ');
    const kopf = (...x) => h('header', {}, h('h2', {}, h('span', { class: 'ico' }, ico), name.join(' ')), h('span', { class: 'spacer' }), ...x);
    let key = null;
    const render = () => {
      const m = lauf(cls.id, art);
      const k = JSON.stringify(m || null);
      if (k === key) return; // sonst gehen halb ausgefüllte Felder verloren
      key = k;
      if (m) {
        card.replaceChildren(kopf(h('button', { onclick: () => buehne(cls.id, art) }, '🖥 Beamer')), h('div', { class: 'pq' }, m.titel),
          h('div', { class: 'mlauf' }, LEHRKRAFT[art].lauf(m, (s, b) => senden(cls.id, art, s, b), h, cls.id)),
          h('button', { class: 'danger', onclick: async () => {
            if (!confirm(`${name.join(' ')} beenden? Alles daraus wird dann gelöscht.`)) return;
            try { methodenMessage(ctx, await api(`/classes/${cls.id}/methoden/${art}`, { method: 'DELETE' })); } catch (x) { toast(x.message, true); }
          } }, '■ Beenden'));
        return;
      }
      const f = LEHRKRAFT[art].form(h);
      card.replaceChildren(kopf(), h('p', { class: 'muted small' }, LEHRKRAFT[art].info), h('div', { class: 'mform' }, f.felder),
        h('button', { class: 'primary', onclick: async (e) => {
          const b = e.currentTarget;
          b.disabled = true;
          try { methodenMessage(ctx, await api(`/classes/${cls.id}/methoden/${art}`, { body: f.werte() })); } catch (x) { toast(x.message, true); }
          b.disabled = false;
        } }, 'Starten'));
    };
    render();
    return { card, render };
  });
  const upd = (e) => {
    if (cards[0]._da && !cards[0].card.isConnected) return window.removeEventListener('heft-methoden', upd);
    cards[0]._da ||= cards[0].card.isConnected;
    if (e.detail === cls.id) cards.forEach((x) => x.render());
  };
  window.addEventListener('heft-methoden', upd);
  return cards.map((x) => x.card);
}
