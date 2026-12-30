// Kompetenzen im Reiter „Lernstand“: Schüler sehen ihre eigenen, Lehrkräfte die der Klasse. Dazu das Zertifikat zum Drucken.
const ZEICHEN = { erreicht: ['✓', 'erreicht'], unterwegs: ['↗', 'auf dem Weg'], offen: ['○', 'noch offen'] };
const ART = { blatt: '📄', app: '🎮', auftrag: '👥' };

export async function kompetenzCard(cls, ctx) {
  const { h, api, toast } = ctx;
  const box = h('div', { class: 'card kompetenzen' });
  const pdf = (id) => `/api/classes/${cls.id}/zertifikat.pdf${id ? `?schueler=${id}` : ''}`;
  const druck = (href, text) => h('a', { class: 'btn primary', href, target: '_blank', rel: 'noopener' }, text);
  const balken = (a, b) => h('div', { class: 'kompbar', title: `${a} von ${b} erreicht` }, h('i', { style: `width:${b ? (a / b) * 100 : 0}%` }));

  // Eine Kompetenz: Stand, Satz, Nachweise; für Lehrkräfte die Knöpfe
  const zeile = (k, r, neu) => {
    const [z, wort] = ZEICHEN[k.stand];
    const info = k.urteil === 1 ? 'Von der Lehrkraft bestätigt'
      : k.urteil === -1 ? 'Von der Lehrkraft zurückgestellt'
        : k.nurLehrkraft ? 'Das bestätigt die Lehrkraft'
          : k.stand === 'erreicht' ? null : k.stand === 'offen' ? 'Noch nicht begonnen' : `${k.geschafft} von ${k.noetig} nötigen Blättern mit mindestens ${r.regel.gut} %`;
    const setze = (urteil, text) => h('button', { onclick: async (e) => {
      e.target.disabled = true;
      try { await api(`/classes/${cls.id}/kompetenzen/${r.schueler.id}`, { method: 'PUT', body: { key: k.key, urteil } }); await neu(); } catch (x) { toast(x.message, true); e.target.disabled = false; }
    } }, text);
    return h('div', { class: `komp ${k.stand}` },
      h('span', { class: 'kompz', title: wort, role: 'img', 'aria-label': wort }, z),
      h('div', { class: 'kompt' }, k.text,
        h('div', { class: 'muted small' }, [info, ...k.nachweise.map((n) => `${ART[n.art]} ${n.titel}${n.prozent != null ? ` ${n.prozent} %` : ''}`)].filter(Boolean).join(' · '))),
      r.lehrkraft && k.hier && !cls.archived ? h('div', { class: 'kompk' }, k.urteil ? setze(0, 'Zurücksetzen') : k.stand === 'erreicht' ? setze(-1, 'Zurückstellen') : setze(1, 'Bestätigen')) : null);
  };
  const baum = (r, offen, neu) => r.faecher.map((f) => h('details', { class: 'folder depth-0', open: offen.has(f.fach), ontoggle: (e) => (e.target.open ? offen.add(f.fach) : offen.delete(f.fach)) },
    h('summary', {}, f.fach, h('span', { class: 'muted small' }, `${f.erreicht} von ${f.liste.length}`), balken(f.erreicht, f.liste.length)),
    h('div', { class: 'komplist' }, f.liste.map((k) => zeile(k, r, neu)))));

  async function einer(id, offen = new Set()) {
    const r = await api(`/classes/${cls.id}/kompetenzen${id ? `?schueler=${id}` : ''}`);
    if (!r.gesamt && !id) return box.replaceChildren(h('h2', {}, 'Meine Kompetenzen'), h('p', { class: 'muted' }, 'Hier steht bald, was du schon kannst. Bearbeite dafür dein erstes Blatt.'));
    box.replaceChildren(
      h('div', { class: 'row' }, h('h2', {}, id ? r.schueler.name : 'Meine Kompetenzen'), h('b', {}, `${r.erreicht} von ${r.gesamt} erreicht`), h('span', { class: 'spacer' }),
        id ? h('button', { onclick: () => alle() }, '← Klasse') : null,
        r.erreicht ? druck(pdf(id), '🖨 Zertifikat drucken') : null),
      h('p', { class: 'muted small' }, id ? 'Bestätigen und Zurückstellen gehen vor der Regel. Auch Freitext und praktische Arbeit kannst du so anerkennen.'
        : `Eine Kompetenz ist erreicht, wenn du bei zwei Dritteln der Blätter mindestens ${r.regel.gut} % hast. Es zählt dein bestes Ergebnis aus Blatt, passender Lern-App und Auftrag.`),
      ...baum(r, offen, () => einer(id, offen)));
  }
  async function alle() {
    const r = await api(`/classes/${cls.id}/kompetenzen`);
    if (!r.lehrkraft) return einer(null);
    box.replaceChildren(
      h('div', { class: 'row' }, h('h2', {}, 'Kompetenzen'), h('span', { class: 'spacer' }), r.liste.some((s) => s.erreicht) ? druck(pdf(), '🖨 Zertifikate der Klasse') : null),
      h('p', { class: 'muted small' }, `Erreicht heißt: bei zwei Dritteln der Blätter mindestens ${r.regel.gut} % im Blatt, in der passenden Lern-App oder im Auftrag. Namen antippen: einzelne Kompetenzen ansehen, bestätigen und das Zertifikat drucken.`),
      h('details', { class: 'folder depth-0' }, h('summary', {}, 'Schülerinnen und Schüler', h('span', { class: 'muted small' }, String(r.liste.length))),
        h('div', { class: 'komplist' }, r.liste.map((s) => h('button', { class: 'kompname', onclick: () => einer(s.id).catch((x) => toast(x.message, true)) }, h('span', {}, s.name), balken(s.erreicht, s.gesamt), h('b', {}, `${s.erreicht} von ${s.gesamt}`))))));
  }
  try { await alle(); } catch (x) { box.replaceChildren(h('h2', {}, 'Kompetenzen'), h('p', { class: 'muted' }, x.message)); }
  return box;
}
