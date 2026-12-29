// Karte „Protokoll“ (nur Admin): wer gelöscht, heruntergeladen, Sicherungen benutzt oder Rechte geändert hat.
const ART = { loeschen: '🗑 Gelöscht', download: '⤓ Heruntergeladen', sicherung: '💾 Sicherung', konto: '🔑 Konto', rechte: '👥 Rechte' };

export function protocolCard({ h, api, fmt }) {
  const list = h('ul', { class: 'rows' });
  const note = h('p', { class: 'muted small' });
  const more = h('button', { hidden: true, onclick: () => load(last) }, 'Ältere zeigen');
  const pick = h('select', { 'aria-label': 'Art der Einträge', onchange: () => load() }, h('option', { value: '' }, 'Alle Einträge'), Object.entries(ART).map(([k, v]) => h('option', { value: k }, v)));
  let last = 0;
  async function load(vor = 0) {
    let d;
    try { d = await api(`/protokoll?art=${pick.value}&vor=${vor || ''}`); } catch (x) { note.textContent = x.offline ? 'Nur mit Verbindung.' : x.message; return; }
    if (!vor) list.replaceChildren();
    list.append(...d.items.map((e) => h('li', {}, h('div', { class: 'main' }, e.text,
      h('div', { class: 'meta' }, `${fmt(e.at)} · ${ART[e.art]} · ${e.wer || 'gelöschtes Konto'}${e.betrifft ? ` · betrifft ${e.betrifft}` : ''}`)))));
    last = d.items.at(-1)?.id || last;
    more.hidden = !d.mehr;
    note.textContent = `${list.children.length ? '' : 'Noch keine Einträge. '}Einträge werden nach ${d.tage} Tagen gelöscht.`;
  }
  const box = h('details', { ontoggle: () => { if (box.open) load(); } }, h('summary', {}, 'Einträge zeigen'), pick, list, more, note);
  return h('section', { class: 'card' }, h('h2', { style: 'margin-top:0;font-size:1.1rem' }, '📋 Protokoll ', h('span', { class: 'muted small' }, '– nur für Administratoren')),
    h('p', { class: 'small' }, 'Wer hat Daten gelöscht oder heruntergeladen, Sicherungen benutzt, Passwörter zurückgesetzt oder Rechte geändert?'), box);
}
