// Reiter „Mitglieder“: Klassenleitung und Fächer der Lehrkräfte je Klasse; in der Lehrerklasse Fachbereiche und Übersicht (Admin).
const ALLE = '*';

// ---------- Lehrkräfte einer Klasse ----------
export async function teachersCard(cls, { h, api, toast, me }) {
  let data = await api(`/classes/${cls.id}/lehrkraefte`);
  const card = h('section', { class: 'card roles' });
  const run = async (fn, msg) => {
    try {
      const r = await fn();
      if (r?.lehrkraefte) data = r;
      if (msg) toast(msg);
    } catch (x) { toast(x.message, true); }
    render();
  };
  const save = (t, body, msg) => run(() => api(`/classes/${cls.id}/lehrkraefte/${t.id}`, { method: 'PUT', body }), msg);

  function subjects(t) {
    if (!data.darf.lehrkraefte) return t.faecher.length ? (t.faecher.includes(ALLE) ? 'alle Fächer' : t.faecher.join(', ')) : h('span', { class: 'muted' }, t.leader ? 'unterrichtet hier nicht' : 'noch kein Fach');
    const all = t.faecher.includes(ALLE);
    const box = (label, on, value, disabled) => h('label', { class: 'pick' + (on ? ' on' : '') },
      h('input', { type: 'checkbox', checked: on, disabled, 'aria-label': `${t.name}: ${label}`, onchange: () => save(t, { faecher: value }, `Gespeichert: ${t.name}`) }), label);
    // auch Fächer zeigen, die es als Spalte nicht mehr gibt, damit man sie abwählen kann
    const list = [...new Set([...data.faecher, ...t.faecher.filter((f) => f !== ALLE)])];
    return h('div', { class: 'picks' }, box('alle Fächer', all, all ? [] : [ALLE]),
      all ? null : list.map((f) => box(f, t.faecher.includes(f), t.faecher.includes(f) ? t.faecher.filter((x) => x !== f) : [...t.faecher, f])));
  }

  function render() {
    const free = data.auswahl.filter((u) => !data.lehrkraefte.some((t) => t.id === u.id));
    const pick = h('select', { 'aria-label': 'Lehrkraft auswählen', required: true }, h('option', { value: '' }, 'Lehrkraft auswählen …'), free.map((u) => h('option', { value: u.id }, u.name)));
    const heads = data.fachbereichsleitung.map((u) => u.name).join(', ');
    card.replaceChildren(...[
      h('h2', { style: 'margin-top:0' }, 'Lehrkräfte'),
      data.fachbereich ? h('p', { class: 'muted small' }, `Fachbereich ${data.fachbereich.name}${heads ? ` · Leitung: ${heads}` : ''}`) : null,
      data.darf.lehrkraefte ? h('p', { class: 'muted small' }, 'Die Klassenleitung sieht alle Fächer. Lehrkräfte sehen nur die angekreuzten Fächer. Korrigieren muss, wer für das Fach angekreuzt ist.') : null,
      data.lehrkraefte.length ? h('div', { class: 'matrix-wrap' }, h('table', { class: 'list' },
        h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Klassenleitung'), h('th', {}, 'Fächer'), data.darf.lehrkraefte ? h('th', {}, '') : null),
        data.lehrkraefte.map((t) => h('tr', {},
          h('td', {}, t.name),
          h('td', {}, data.darf.klassenleitung
            ? h('input', { type: 'checkbox', checked: t.leader, 'aria-label': `${t.name} leitet die Klasse`, onchange: (e) => {
              const on = e.target.checked;
              if (!on && t.id === me.id && !confirm('Willst du deine eigene Klassenleitung abgeben?')) { render(); return; }
              save(t, { leader: on }, on ? `${t.name} leitet jetzt die Klasse.` : `${t.name} leitet die Klasse nicht mehr.`);
            } })
            : t.leader ? '✓' : ''),
          h('td', {}, subjects(t)),
          data.darf.lehrkraefte ? h('td', { style: 'text-align:right' }, t.leader && !data.darf.klassenleitung ? null : h('button', { class: 'danger', onclick: () => {
            if (!confirm(`${t.name} aus der Klasse entfernen? Korrekturen bleiben gespeichert.`)) return;
            run(async () => { await api(`/classes/${cls.id}/members/${t.id}`, { method: 'DELETE' }); return api(`/classes/${cls.id}/lehrkraefte`); }, `${t.name} ist nicht mehr in der Klasse.`);
          } }, 'Entfernen')) : null)))) : h('p', { class: 'muted' }, 'Noch keine Lehrkräfte eingetragen.'),
      data.ohneLehrkraft.length && data.darf.lehrkraefte ? h('p', { class: 'small roles-open' }, h('b', {}, 'Noch ohne Lehrkraft: '), data.ohneLehrkraft.join(', ')) : null,
      data.darf.lehrkraefte ? h('form', { class: 'row', style: 'margin-top:.8rem', onsubmit: (e) => {
        e.preventDefault();
        const u = free.find((x) => String(x.id) === pick.value);
        if (u) save(u, { faecher: [] }, `${u.name} ist in der Klasse. Bitte die Fächer ankreuzen.`);
      } }, pick, h('button', { class: 'primary' }, 'Lehrkraft hinzufügen')) : null,
    ].filter(Boolean));
  }
  render();
  return card;
}

// ---------- Lehrerklasse: Fachbereiche und Übersicht (Admin) ----------
export async function staffRoles({ h, api, toast }) {
  let data = await api('/fachbereiche');
  const wrap = h('div', { class: 'roles' });
  const run = async (fn, msg) => {
    try { data = await fn(); if (msg) toast(msg); } catch (x) { toast(x.message, true); }
    render();
  };
  const link = (c, label) => h('a', { href: `#/klasse/${c.id}/mitglieder` }, label || c.name);

  function department(d) {
    const ids = d.leitung.map((u) => u.id);
    const classes = data.klassen.filter((c) => c.fachbereich === d.id);
    const set = (leitung, msg) => run(() => api(`/fachbereiche/${d.id}`, { method: 'PUT', body: { leitung } }), msg);
    const add = h('select', { 'aria-label': `Leitung für ${d.name} hinzufügen`, onchange: () => {
      const u = data.lehrkraefte.find((x) => String(x.id) === add.value);
      if (u) set([...ids, u.id], `${u.name} leitet jetzt den Fachbereich ${d.name}.`);
    } }, h('option', { value: '' }, '+ Leitung hinzufügen …'), data.lehrkraefte.filter((u) => !ids.includes(u.id)).map((u) => h('option', { value: u.id }, u.name)));
    return h('div', { class: 'dep' },
      h('div', { class: 'row' }, h('h3', { style: 'margin:0;flex:1' }, d.name),
        d.fest ? null : h('button', { onclick: () => {
          const name = prompt('Neuer Name des Fachbereichs:', d.name);
          if (name && name.trim() !== d.name) run(() => api(`/fachbereiche/${d.id}`, { method: 'PUT', body: { name } }), 'Gespeichert.');
        } }, 'Umbenennen'),
        classes.length || d.fest ? null : h('button', { class: 'danger', onclick: () => { if (confirm(`Fachbereich ${d.name} löschen?`)) run(() => api(`/fachbereiche/${d.id}`, { method: 'DELETE' }), 'Gelöscht.'); } }, 'Löschen')),
      h('div', { class: 'picks' }, h('b', {}, 'Leitung:'), d.leitung.map((u) => h('span', { class: 'pick on' }, u.name,
        h('button', { class: 'x-mini', 'aria-label': `${u.name} ist nicht mehr Leitung von ${d.name}`, title: 'Nicht mehr Leitung', onclick: () => set(ids.filter((i) => i !== u.id), `${u.name} leitet den Fachbereich nicht mehr.`) }, '×'))), add),
      h('p', { class: 'small', style: 'margin:.5rem 0 0' }, h('b', {}, 'Klassen: '), classes.length ? classes.flatMap((c, i) => [i ? ', ' : '', link(c)]) : h('span', { class: 'muted' }, 'noch keine')));
  }

  function render() {
    const open = data.klassen.filter((c) => !c.fachbereich);
    const name = h('input', { placeholder: 'Weiterer Fachbereich', maxlength: 60, required: true, 'aria-label': 'Name des neuen Fachbereichs' });
    const select = (c) => {
      const s = h('select', { 'aria-label': `Fachbereich von ${c.name}`, onchange: () => run(() => api(`/classes/${c.id}/fachbereich`, { method: 'PUT', body: { fachbereich: Number(s.value) || null } }), 'Gespeichert.') },
        h('option', { value: '' }, 'kein Fachbereich'), data.fachbereiche.map((d) => h('option', { value: d.id, selected: d.id === c.fachbereich }, d.name)));
      return s;
    };
    wrap.replaceChildren(
      h('section', { class: 'card' },
        h('h2', { style: 'margin-top:0' }, 'Fachbereiche'),
        h('p', { class: 'muted small' }, 'Die Leitung sieht alle Klassen ihres Fachbereichs mit allen Fächern. Sie legt Klassenleitungen und Lehrkräfte fest und kann Klassen anlegen. Ein weiterer Fachbereich muss genauso heißen wie sein Ordner im Material.'),
        data.fachbereiche.map(department),
        open.length ? h('p', { class: 'small roles-open' }, h('b', {}, 'Klassen ohne Fachbereich: '), open.map((c) => c.name).join(', ')) : null,
        h('form', { class: 'row', style: 'margin-top:.8rem', onsubmit: (e) => { e.preventDefault(); run(() => api('/fachbereiche', { body: { name: name.value } }), 'Fachbereich angelegt.'); } }, name, h('button', {}, 'Anlegen')),
        data.klassen.length ? h('details', { style: 'margin-top:.8rem' }, h('summary', {}, 'Klassen den Fachbereichen zuordnen'),
          h('table', { class: 'list' }, data.klassen.map((c) => h('tr', {}, h('td', {}, link(c)), h('td', {}, select(c)))))) : null),
      h('section', { class: 'card' },
        h('h2', { style: 'margin-top:0' }, 'Rollen im Überblick'),
        h('p', { class: 'muted small' }, 'Klassenleitung und Fächer änderst du in der Klasse. Ein Klick auf den Klassennamen führt dorthin.'),
        h('div', { class: 'matrix-wrap' }, h('table', { class: 'list' },
          h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Fachbereichsleitung'), h('th', {}, 'Klassenleitung'), h('th', {}, 'Lehrkraft für')),
          data.lehrkraefte.map((u) => {
            const deps = data.fachbereiche.filter((d) => d.leitung.some((x) => x.id === u.id)).map((d) => d.name);
            const teach = u.klassen.filter((k) => k.faecher.length || !k.leader);
            return h('tr', {},
              h('td', {}, u.name, u.admin ? h('span', { class: 'badge due', style: 'margin-left:.4rem' }, 'Admin') : null),
              h('td', {}, deps.join(', ') || h('span', { class: 'muted' }, '–')),
              h('td', {}, u.klassen.some((k) => k.leader) ? u.klassen.filter((k) => k.leader).flatMap((k, i) => [i ? ', ' : '', link(k)]) : h('span', { class: 'muted' }, '–')),
              h('td', {}, teach.length ? teach.map((k) => h('div', {}, link(k), ': ', k.faecher.includes(ALLE) ? 'alle Fächer' : k.faecher.join(', ') || h('span', { class: 'muted' }, 'noch kein Fach'))) : h('span', { class: 'muted' }, '–')));
          })))));
  }
  render();
  return wrap;
}
