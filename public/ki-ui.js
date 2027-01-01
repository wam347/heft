// Freitexte durchsehen. Lernende: Wie gut passt meine Antwort zur Lösung (Vergleich der KI)? Lehrkraft: Antwort neben
// Musterlösung mit dem Ergebnis der KI, ihr eigenes Urteil geht vor.
export const URTEIL = { r: ['✓', 'richtig'], t: ['≈', 'teilweise'], f: ['✗', 'falsch'] };

const PASST = { r: 'Passt gut zur Lösung', t: 'Passt teilweise', f: 'Passt noch nicht' };

export async function freitexte({ h, api, toast, copyId, role, name, onChange }) {
  const lehrkraft = role === 'teacher';
  let d = await api(`/copies/${copyId}/ki`);
  let timer = null;
  const body = h('div', { class: 'ki-list' });
  const kopf = h('div', { class: 'ki-kopf' });
  const close = () => { clearTimeout(timer); document.removeEventListener('keydown', esc); box.remove(); };
  const esc = (e) => e.key === 'Escape' && close();
  const box = h('div', { class: 'modal-back', onclick: (e) => e.target === box && close() });
  box.append(h('div', { class: 'modal ki', role: 'dialog', 'aria-label': 'Freitexte' },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center' },
      h('h2', { style: 'margin:0' }, lehrkraft ? `Freitexte – ${name}` : 'Deine Freitexte'), h('button', { onclick: close, 'aria-label': 'Schließen' }, '✕')),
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
          : offen && lehrkraft ? h('button', { class: 'primary', onclick: start }, `🤖 Mit KI vergleichen (${offen})`) : null) : null,
      d.fehler ? h('p', { class: 'error' }, d.fehler) : null,
      h('p', { class: 'muted small' }, !lehrkraft
        ? 'Eine KI vergleicht deine Antworten mit der Lösung. Sie kann sich irren. Es gibt dafür keine Punkte. Frag deine Lehrkraft, wenn du unsicher bist.'
        : d.an
        ? 'Die Lernenden sehen den Vergleich der KI sofort. Er kann falsch sein. Tippst du etwas anderes an, gilt dein Urteil, sobald das Blatt korrigiert ist.'
        : 'Die Lernenden sehen dein Urteil, sobald das Blatt korrigiert ist.'),
    ].filter(Boolean));
    body.replaceChildren(...d.felder.map((f) => h('section', { class: 'ki-item' },
      h('div', { class: 'muted small' }, `Seite ${f.seite}${f.stelle ? ` · ${f.stelle}` : ''}`),
      h('div', { class: 'ki-antwort' }, f.antwort || h('span', { class: 'muted' }, 'Nichts eingetippt')),
      f.loesung ? h('div', { class: 'small ki-loesung' }, h('b', {}, 'Musterlösung: '), f.loesung) : null,
      f.vorschlag ? h('div', { class: `ki-hinweis ${f.vorschlag}` }, '🤖 ', f.vorschlag === 's' ? null : h('b', {}, `${URTEIL[f.vorschlag][0]} ${PASST[f.vorschlag]}. `), f.hinweis) : null,
      !lehrkraft && f.urteil ? h('div', {}, h('b', {}, `Deine Lehrkraft sagt: ${URTEIL[f.urteil][1]}`)) : null,
      !lehrkraft ? null : h('div', { class: 'row' }, Object.entries(URTEIL).map(([k, [z, t]]) => h('button', {
        class: `ki-btn ${k}${f.urteil === k ? ' on' : ''}${!f.urteil && f.vorschlag === k ? ' vor' : ''}`, 'aria-pressed': f.urteil === k ? 'true' : 'false', onclick: () => setzen(f, k),
      }, `${z} ${t}`))))));
  }
  draw();
  warten();
  document.body.append(box);
}
