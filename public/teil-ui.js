// Ein Konto oder eine Klasse einzeln aus einer geöffneten Sicherung zurückholen (Karte „Datensicherung“, nur Admin).
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const REGEL = 'Was in der Sicherung bearbeitet ist, ersetzt den heutigen Stand. Was dort leer war oder erst später dazukam, bleibt. Alle anderen behalten ihren Stand. Der jetzige Stand wird vorher gesichert.';

export function teilPanel({ h, api, toast, sicherung, onDone, onClose }) {
  let d = sicherung;
  let laeuft = false;
  const box = h('section', { class: 'teilpanel' });
  const holen = async (art, x, konten) => {
    if (laeuft) return;
    const was = art === 'konto' ? `das Konto „${x.name}“` : `die Klasse „${x.name}“`;
    const lldap = art === 'konto' && x.stand === 'weg' ? '\n\nBei einem Schulkonto muss es das Konto auch in LLDAP wieder geben, sonst klappt die Anmeldung nicht.' : '';
    if (!confirm(`Nur ${was} aus „${d.name}“ zurückholen?\n\n${REGEL}${lldap}`)) return;
    laeuft = true;
    const info = h('div', { class: 'banner info' }, `Hole ${was} zurück …`);
    box.prepend(info);
    try {
      const r = await api('/backup/teil', { body: { token: d.token, art, id: x.id, konten } });
      d = { ...d, ...r.inhalt };
      show();
      const teile = [r.klassen ? many(r.klassen, 'Klasse', 'Klassen') : '', r.konten ? many(r.konten, 'Konto', 'Konten') : '', r.blaetter ? many(r.blaetter, 'Blatt', 'Blätter') : '', r.seiten ? many(r.seiten, 'Seite', 'Seiten') : '', r.dateien ? many(r.dateien, 'Datei', 'Dateien') : ''].filter(Boolean);
      const hinweise = [
        r.ohneBlatt ? `${many(r.ohneBlatt, 'bearbeitetes Blatt', 'bearbeitete Blätter')} nicht zurückgeholt, weil es die Klasse oder das Blatt heute nicht mehr gibt. Hole dafür zuerst die Klasse zurück.` : '',
        r.fehlen ? `${many(r.fehlen, 'Bild oder Sprachnachricht fehlt', 'Bilder oder Sprachnachrichten fehlen')}. Sie sind nur in einer heruntergeladenen Sicherung des gesamten Lernportfolios.` : '',
      ].filter(Boolean);
      box.prepend(h('div', { class: 'banner info' }, teile.length ? `„${x.name}“ zurückgeholt: ${teile.join(', ')}.` : `„${x.name}“: Der Stand war schon gleich, es gab nichts zu ändern.`, ...hinweise.map((t) => h('div', {}, t))));
      onDone();
    } catch (e) {
      info.remove();
      toast(e.message, true);
    } finally { laeuft = false; }
  };
  const weg = (x) => (x.stand === 'weg' ? ' · heute nicht mehr vorhanden' : '');

  function show() {
    const also = h('input', { type: 'checkbox' });
    const wahl = h('div', {});
    const pick = h('select', { 'aria-label': 'Klasse aus der Sicherung', onchange: () => {
      const c = d.klassen.find((x) => String(x.id) === pick.value);
      also.checked = false;
      wahl.replaceChildren(...(c ? [
        c.kontenWeg ? h('label', { class: 'chk wrap' }, also, ` auch gelöschte Konten dieser Klasse zurückholen (${c.kontenWeg})`) : '',
        h('div', { class: 'row', style: 'margin-top:.4rem' }, h('button', { class: 'primary', onclick: () => holen('klasse', c, also.checked) }, `${c.name} zurückholen …`)),
      ] : []));
    } }, h('option', { value: '' }, 'Klasse auswählen …'), d.klassen.map((c) => h('option', { value: c.id }, `${c.archived ? '📦 ' : ''}${c.name} (${c.schueler} Schüler)${weg(c)}`)));

    const hits = h('ul', { class: 'rows' });
    const find = h('input', { type: 'search', placeholder: 'Name oder Benutzername', 'aria-label': 'Konto in der Sicherung suchen', oninput: () => {
      const q = find.value.trim().toLowerCase();
      const l = q.length < 2 ? [] : d.konten.filter((u) => `${u.name} ${u.username}`.toLowerCase().includes(q)).slice(0, 30);
      hits.replaceChildren(...l.map((u) => h('li', {},
        h('div', { class: 'main' }, `${u.name}${u.lehrkraft ? ' (Lehrkraft)' : ''}`, h('div', { class: 'meta' }, `${u.username}${u.klassen ? ` · ${u.klassen}` : ''} · ${many(u.blaetter, 'bearbeitetes Blatt', 'bearbeitete Blätter')}${weg(u)}`)),
        h('button', { onclick: () => holen('konto', u) }, 'Zurückholen …'))));
    } });
    const h4 = (t) => h('h4', { style: 'margin:.8rem 0 .3rem' }, t);
    box.replaceChildren(
      h('div', { class: 'row', style: 'justify-content:space-between' }, h('strong', {}, `Einzeln zurückholen aus „${d.name}“`), h('button', { onclick: () => { api('/backup/auswahl', { method: 'DELETE' }).catch(() => {}); onClose(); } }, 'Schließen')),
      h('p', { class: 'muted small' }, REGEL),
      h4('Eine Klasse'), pick, wahl,
      h4('Ein Konto'), find, hits,
      d.mitDateien ? '' : h('p', { class: 'muted small' }, 'Diese Datei enthält nur die Datenbank. Bilder und Sprachnachrichten kommen nur zurück, wenn sie noch auf dem Server liegen.'));
  }
  show();
  return box;
}
