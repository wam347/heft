// Freitexte durchsehen: Antwort neben Musterlösung, dazu (wenn eingeschaltet) ein Vorschlag der KI. Die Lehrkraft entscheidet.
export const URTEIL = { r: ['✓', 'richtig'], t: ['≈', 'teilweise'], f: ['✗', 'falsch'] };

export async function freitexte({ h, api, toast, copyId, name, onChange }) {
  let d = await api(`/copies/${copyId}/ki`);
  let timer = null;
  const body = h('div', { class: 'ki-list' });
  const kopf = h('div', { class: 'ki-kopf' });
  const close = () => { clearTimeout(timer); document.removeEventListener('keydown', esc); box.remove(); };
  const esc = (e) => e.key === 'Escape' && close();
  const box = h('div', { class: 'modal-back', onclick: (e) => e.target === box && close() });
  box.append(h('div', { class: 'modal ki', role: 'dialog', 'aria-label': 'Freitexte' },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center' },
      h('h2', { style: 'margin:0' }, `Freitexte – ${name}`), h('button', { onclick: close, 'aria-label': 'Schließen' }, '✕')),
    kopf, body));
  document.addEventListener('keydown', esc);

  async function start() {
    try { d = await api(`/copies/${copyId}/ki`, { body: {} }); draw(); warten(); } catch (e) { toast(e.message, true); }
  }
  function warten() {
    clearTimeout(timer);
    if (!d.laeuft) return;
    timer = setTimeout(async () => {
      if (!box.isConnected) return;
      try { d = await api(`/copies/${copyId}/ki`); } catch {}
      draw();
      warten();
    }, 1500);
  }
  async function setzen(f, u) {
    try {
      const r = await api(`/copies/${copyId}/ki/${f.id}`, { method: 'PUT', body: { urteil: f.urteil === u ? null : u } });
      f.urteil = f.urteil === u ? null : u;
      onChange(r.urteile);
      draw();
    } catch (e) { toast(e.message, true); }
  }
  function draw() {
    const offen = d.felder.filter((f) => f.antwort && !f.vorschlag).length;
    kopf.replaceChildren(...[
      d.an ? h('div', { class: 'row' },
        d.laeuft ? h('span', {}, `🤖 KI liest … ${d.laeuft.fertig} von ${d.laeuft.gesamt}`)
          : offen ? h('button', { class: 'primary', onclick: start }, `🤖 KI-Vorschlag holen (${offen})`) : null) : null,
      d.fehler ? h('p', { class: 'error' }, d.fehler) : null,
      h('p', { class: 'muted small' }, d.an
        ? 'Der Vorschlag kommt von einer KI und kann falsch sein. Es zählt nur, was du antippst. Die Lernenden sehen dein Urteil, sobald das Blatt korrigiert ist, aber nie den KI-Hinweis.'
        : 'Die Lernenden sehen dein Urteil, sobald das Blatt korrigiert ist.'),
    ].filter(Boolean));
    body.replaceChildren(...d.felder.map((f) => h('section', { class: 'ki-item' },
      h('div', { class: 'muted small' }, `Seite ${f.seite}${f.stelle ? ` · ${f.stelle}` : ''}`),
      h('div', { class: 'ki-antwort' }, f.antwort || h('span', { class: 'muted' }, 'Nichts eingetippt')),
      h('div', { class: 'small ki-loesung' }, h('b', {}, 'Musterlösung: '), f.loesung),
      f.vorschlag ? h('div', { class: 'small ki-hinweis' }, `🤖 ${f.vorschlag === 's' ? '' : `Vorschlag: ${URTEIL[f.vorschlag][1]}. `}${f.hinweis}`) : null,
      h('div', { class: 'row' }, Object.entries(URTEIL).map(([k, [z, t]]) => h('button', {
        class: `ki-btn ${k}${f.urteil === k ? ' on' : ''}${!f.urteil && f.vorschlag === k ? ' vor' : ''}`, 'aria-pressed': f.urteil === k ? 'true' : 'false', onclick: () => setzen(f, k),
      }, `${z} ${t}`))))));
  }
  draw();
  warten();
  document.body.append(box);
}
