// Karte „Konten und Klassen löschen“ (nur Admin): fällige Konten nach der Löschfrist, einzelne Konten, Klassen und Archive.
export function deleteCard({ h, api, toast }) {
  const card = h('section', { class: 'card' }, h('h2', { style: 'margin-top:0;font-size:1.1rem' }, '🗑 Konten und Klassen löschen ', h('span', { class: 'muted small' }, '– nur für Administratoren')));
  const body = h('div', {}, h('p', { class: 'muted small' }, '…'));
  card.append(body);
  const day = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('.') : '');
  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
  const done = (r) => toast(`Gelöscht: ${[r.konten ? many(r.konten, 'Konto', 'Konten') : '', r.klassen ? many(r.klassen, 'Klasse', 'Klassen') : '', r.dateien ? many(r.dateien, 'Datei', 'Dateien') : ''].filter(Boolean).join(', ')}.`);
  const run = async (path, b) => {
    try {
      done(await api(path, { body: b }));
      load();
    } catch (x) { toast(x.message, true); }
  };
  const meta = (u) => `${u.username}${u.klassen ? ` · ${u.klassen}` : ''}${u.verlassen ? ` · verlassen am ${day(u.verlassen)}` : ''}${u.pruefungen ? ` · ${many(u.pruefungen, 'Prüfung', 'Prüfungen')} noch im Lernportfolio` : ''}`;
  const warnung = (n) => (n ? `\n\nAchtung: Darin ${n === 1 ? 'ist noch 1 Prüfung' : `sind noch ${n} Prüfungen`}. Bitte zuerst als PDF sichern (Reiter „Prüfungen“).` : '');
  const FINAL = 'Das lässt sich nicht rückgängig machen.';
  const single = (u) => {
    const t = prompt(`„${u.name}“ jetzt löschen, mit allen Blättern, Punkten, Bildern und Rückmeldungen?\n${FINAL}${warnung(u.pruefungen)}${u.ldap ? '\n\nDas Schulkonto in LLDAP gibt es noch. Bitte dort auch löschen, sonst entsteht das Konto bei der nächsten Anmeldung neu.' : ''}\n\nZur Bestätigung den Benutzernamen eintippen: ${u.username}`);
    if (t !== null) run(`/loeschen/konto/${u.id}`, { bestaetigung: t });
  };

  async function load() {
    let d;
    try { d = await api('/loeschen'); } catch (x) { body.replaceChildren(h('p', { class: x.offline ? 'muted small' : 'error' }, x.offline ? 'Nur mit Verbindung.' : x.message)); return; }

    // Fällige Konten
    const boxes = d.faellig.map((u) => ({ u, el: h('input', { type: 'checkbox', checked: true, onchange: () => count() }) }));
    const go = h('button', { class: 'danger', onclick: () => {
      const ids = boxes.filter((b) => b.el.checked).map((b) => b.u.id);
      const pruef = boxes.filter((b) => b.el.checked).reduce((n, b) => n + b.u.pruefungen, 0);
      if (confirm(`${many(ids.length, 'Konto', 'Konten')} endgültig löschen, mit allen Blättern, Punkten, Bildern und Rückmeldungen?\n${FINAL}${warnung(pruef)}`)) run('/loeschen/faellig', { ids, mitPruefungen: pruef > 0 });
    } });
    const count = () => {
      const n = boxes.filter((b) => b.el.checked).length;
      go.textContent = `${many(n, 'Konto', 'Konten')} löschen …`;
      go.disabled = !n;
    };
    count();

    // Klassen und Archive
    const pick = h('select', { 'aria-label': 'Klasse oder Archiv auswählen', onchange: () => show() }, h('option', { value: '' }, 'Klasse oder Archiv auswählen …'),
      d.klassen.map((c) => h('option', { value: c.id }, `${c.archived ? '📦 ' : ''}${c.name} (${c.schueler} Schüler)`)));
    const also = h('input', { type: 'checkbox' });
    const info = h('div', {});
    const show = () => {
      const c = d.klassen.find((x) => String(x.id) === pick.value);
      also.checked = false;
      info.replaceChildren(...(c?.behalten ? [h('p', { class: 'small' }, `${c.name} lässt sich nicht löschen: Darin liegen Arbeiten von ${many(c.behalten, 'Schüler', 'Schülern')}, die auch in einer anderen Klasse sind. Sie behalten alles aus früheren Klassen. Löschen geht erst, wenn ihre Konten gelöscht sind.`)] : c ? [
        h('p', { class: 'small' }, `Alle Blätter, Punkte und Seiten in ${c.name} werden gelöscht. Vorher bei Bedarf alle Lernportfolios als ZIP sichern.`),
        c.pruefungen ? h('p', { class: 'error small' }, `Darin ${c.pruefungen === 1 ? 'ist noch 1 Prüfungsabgabe' : `sind noch ${c.pruefungen} Prüfungsabgaben`}. Sie stehen nicht in dieser ZIP. Bitte im Reiter „Prüfungen“ sichern.`) : '',
        c.nurHier ? h('label', { class: 'chk' }, also, ` auch die ${many(c.nurHier, 'Konto', 'Konten')} löschen, die in keiner anderen Klasse sind`) : '',
        h('div', { class: 'row', style: 'gap:.4rem' },
          h('a', { class: 'btn', href: `/api/classes/${c.id}/hefte.zip` }, '⤓ Lernportfolios als ZIP'),
          h('button', { class: 'danger', onclick: () => {
            const t = prompt(`${c.name} endgültig löschen${also.checked ? `, dazu ${many(c.nurHier, 'Konto', 'Konten')}` : ''}?\n${FINAL}\n\nZur Bestätigung den Namen eintippen: ${c.name}`);
            if (t !== null) run(`/loeschen/klasse/${c.id}`, { bestaetigung: t, konten: also.checked });
          } }, `${c.name} löschen …`)),
      ] : []));
    };

    // Einzelnes Konto suchen
    const hits = h('ul', { class: 'rows' });
    let timer;
    const find = h('input', { type: 'search', placeholder: 'Name oder Benutzername', 'aria-label': 'Konto suchen', oninput: () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = find.value;
        const r = await api(`/loeschen/suche?q=${encodeURIComponent(q)}`).catch(() => ({ items: [] }));
        if (q !== find.value) return;
        hits.replaceChildren(...r.items.map((u) => h('li', {}, h('div', { class: 'main' }, `${u.name}${u.role === 'student' ? '' : ' (Lehrkraft)'}`, h('div', { class: 'meta' }, meta(u))), h('button', { onclick: () => single(u) }, 'Löschen …'))));
      }, 250);
    } });

    const L = d.lldap;
    const h3 = (t) => h('h3', { style: 'margin:1.1rem 0 .3rem;font-size:1rem' }, t);
    body.replaceChildren(
      h('p', { class: 'small' }, `Löschfrist: ${many(d.tage, 'Tag', 'Tage')} nach dem Verlassen der Schule. Nichts wird von selbst gelöscht, du bestätigst es hier. Wer in den Sommermonaten in keiner Klasse ist, wird frühestens am 30. September fällig, damit niemand zwischen zwei Schuljahren gelöscht wird.`),
      h3(`Frist abgelaufen (${d.faellig.length})`),
      ...(d.faellig.length ? [
        h('ul', { class: 'rows' }, boxes.map(({ u, el }) => h('li', {}, h('label', { class: 'chk main' }, el, h('div', {}, u.name, h('div', { class: 'meta' }, meta(u))))))),
        go,
      ] : [h('p', { class: 'muted small' }, 'Kein Konto ist fällig.')]),
      d.spaeter.length ? h('details', {}, h('summary', {}, `Schule verlassen, Frist läuft noch (${d.spaeter.length})`),
        h('ul', { class: 'rows' }, d.spaeter.map((u) => h('li', {}, h('div', { class: 'main' }, u.name, h('div', { class: 'meta' }, `${meta(u)} · löschen ab ${day(u.faelligAm)}`)))))) : '',
      h3('Klasse oder Archiv löschen'), pick, info,
      h3('Einzelnes Konto löschen'), find, hits,
      h('p', { class: 'muted small' }, 'In älteren Datenbank-Sicherungen bleiben gelöschte Einträge noch rund sechs Monate, bis diese Sicherungen wegfallen.'),
      L.an ? h('p', { class: L.eingerichtet && !L.fehler ? 'muted small' : 'error small' }, !L.eingerichtet
        ? 'In LLDAP gelöschte Konten werden noch nicht sofort abgemeldet: LLDAP_CHECK_USER fehlt (siehe README, Anmeldung über LLDAP).'
        : L.fehler ? `Abgleich mit LLDAP: ${L.fehler}` : 'Abgleich mit LLDAP läuft: gelöschte Schulkonten werden innerhalb einer Minute abgemeldet.') : '');
  }
  load();
  return card;
}
