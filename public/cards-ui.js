// Lernkarten: Übersicht je Klasse, Lernen (Karteikasten), eigene Stapel bearbeiten
const img = (h, id) => h('img', { src: `/api/images/${id}`, alt: '', loading: 'lazy' });
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const BOX_LABEL = ['neu', 'Fach 1', 'Fach 2', 'Fach 3', 'Fach 4', 'Fach 5'];

// Drucken: drei Arten zur Auswahl
function printMenu(h, key) {
  const link = (art, label, hint) => h('a', { href: `/api/karten/${key}/druck.pdf?art=${art}`, target: '_blank', title: hint }, label);
  return h('details', { class: 'printmenu' }, h('summary', { class: 'btn', title: 'Lernkarten drucken' }, '🖨 Drucken'),
    h('div', { class: 'menu' },
      link('karten', '✂ Karten zum Ausschneiden', 'beidseitig drucken (an der langen Kante wenden): Vorderseite und Rückseite liegen genau aufeinander'),
      link('falten', '📄 Karten zum Falten', 'einseitig drucken: links Vorderseite, rechts Rückseite – in der Mitte falten'),
      link('liste', '☰ Als Liste', 'alle Karten als Tabelle zum Lernen auf Papier')));
}

// Stapel in die eigenen Stapel kopieren (Lehrkraft: auch in eine andere Klasse und gleich für diese freigeben)
async function copyDialog(d, { api, h, toast }) {
  let classes = [];
  try { classes = await api('/classes'); } catch {}
  if (!Array.isArray(classes)) classes = [];
  classes = classes.filter((c) => !c.archived);
  const dlg = h('dialog', { class: 'vdlg' });
  const sel = h('select', {}, classes.map((c) => h('option', { value: c.id, ...(c.id === d.classId ? { selected: '' } : {}) }, c.name)));
  const title = h('input', { value: d.kind === 'own' ? `${d.title} (Kopie)` : d.title, maxlength: 80 });
  const teacherAny = classes.some((c) => c.myRole === 'teacher');
  const share = h('input', { type: 'checkbox' });
  dlg.append(
    h('h3', {}, '📋 Stapel kopieren'),
    h('p', { class: 'muted small' }, `${d.cards.length} Karten. Die Kopie gehört dir und lässt sich bearbeiten.`),
    h('label', {}, 'Name', title),
    classes.length > 1 ? h('label', {}, 'In Klasse', sel) : null,
    teacherAny ? h('label', { class: 'chk' }, share, ' gleich mit der Klasse teilen (nur als Lehrkraft der Zielklasse)') : null,
    h('div', { class: 'row', style: 'margin-top:1rem;justify-content:flex-end' },
      h('button', { onclick: () => dlg.close() }, 'Abbrechen'),
      h('button', { class: 'primary', onclick: async () => {
        try {
          const r = await api(`/karten/${d.key}/kopie`, { body: { classId: Number(sel.value) || d.classId, title: title.value, share: share.checked } });
          dlg.close();
          toast('Kopie angelegt.');
          location.hash = `#/karten/${r.key}/bearbeiten`;
        } catch (x) { toast(x.message, true); }
      } }, 'Kopieren')));
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

function boxBar(h, st) {
  return h('div', { class: 'boxbar', title: BOX_LABEL.map((l, i) => `${l}: ${st.boxes[i]}`).join(' · ') },
    st.boxes.map((n, i) => (n ? h('i', { class: `b${i}`, style: `flex:${n}` }) : null)));
}

// ---------- Übersicht im Klassen-Tab ----------
export async function decksView(cls, { api, h, toast }) {
  const r = await api(`/karten?classId=${cls.id}`);
  const wrap = h('div', { class: 'decks' });
  const teacherDecks = r.decks.filter((d) => d.kind === 'sheet');
  const own = r.decks.filter((d) => d.kind === 'own');
  const others = r.decks.filter((d) => d.kind === 'shared' || d.kind === 'class');
  const who = (d) => {
    if (d.kind === 'class') return ` · angelegt von ${d.mine ? 'dir' : d.owner}${d.people > 1 ? ` · ${d.people} haben Karten eingestellt` : ''}`;
    if (d.kind === 'shared') return ` · geteilt von ${d.owner}`;
    return '';
  };
  const row = (d) => h('li', {},
    h('div', { class: 'title' }, h('a', { href: `#/karten/${d.key}` }, d.kind === 'class' ? '👥 ' : '🃏 ', d.title),
      d.kind === 'own' && d.shared ? h('span', { class: 'badge points', style: 'margin-left:.4rem', title: 'Alle in der Klasse können diesen Stapel lernen' }, '👥 geteilt') : null,
      d.kind === 'class' ? h('span', { class: 'badge points', style: 'margin-left:.4rem', title: 'Alle in der Klasse können Karten hinzufügen' }, 'gemeinsam') : null,
      h('div', { class: 'muted small' }, `${d.total} Karten · ${d.learned} gelernt${d.due ? ` · ${d.due} fällig` : ''}${who(d)}`)),
    boxBar(h, d),
    h('a', { class: 'btn primary', href: `#/karten/${d.key}` }, d.due ? `Lernen (${d.due})` : 'Üben'),
    printMenu(h, d.key),
    d.kind === 'own' || d.kind === 'class' ? h('a', { class: 'btn', href: `#/karten/${d.key}/bearbeiten`, title: d.kind === 'class' ? 'Karten ansehen und eigene hinzufügen' : 'Karten bearbeiten' }, '✎') : null);
  const newDeck = (classDeck) => async () => {
    const title = prompt(classDeck ? 'Name des Stapels der Klasse (alle können Karten hinzufügen):' : 'Name des Stapels:', 'Fachbegriffe');
    if (!title) return;
    try {
      const d = await api('/decks', { body: { classId: cls.id, title, classDeck } });
      location.hash = `#/karten/${d.key}/bearbeiten`;
    } catch (x) { toast(x.message, true); }
  };
  // Stapel aus dem Material als aufklappbarer Ordnerbaum wie im Lernportfolio (LF › Kapitel › …)
  const tree = { children: new Map(), decks: [] };
  for (const d of teacherDecks) {
    const parts = d.folder ? d.folder.split('/') : [];
    const titles = (d.section || '').split(' › ');
    let node = tree;
    parts.forEach((p, k) => {
      if (!node.children.has(p)) node.children.set(p, { title: titles[k] || p, key: parts.slice(0, k + 1).join('/'), children: new Map(), decks: [] });
      node = node.children.get(p);
    });
    node.decks.push(d);
  }
  const folder = (node, depth) => {
    const all = [];
    const collect = (n) => { all.push(...n.decks); n.children.forEach(collect); };
    collect(node);
    const due = all.reduce((a, d) => a + (d.due || 0), 0);
    const key = `karten-ordner:${cls.id}:${node.key}`;
    let open = depth === 0;
    try { const v = localStorage.getItem(key); if (v !== null) open = v === '1'; } catch {}
    const el = h('details', { class: `folder depth-${Math.min(depth, 3)}` },
      h('summary', {}, h('span', { class: 'ftitle' }, node.title),
        h('span', { class: `finfo${due ? ' todo' : ''}` }, due ? `${due} fällig` : `${all.length} Stapel`)),
      node.decks.length ? h('ul', { class: 'sheet-list' }, node.decks.map(row)) : null,
      ...[...node.children.values()].map((c) => folder(c, depth + 1)));
    el.open = open;
    el.addEventListener('toggle', () => { try { localStorage.setItem(key, el.open ? '1' : '0'); } catch {} });
    return el;
  };
  const teacherTree = teacherDecks.length
    ? h('div', { class: 'tree' },
      tree.decks.length ? h('ul', { class: 'sheet-list' }, tree.decks.map(row)) : null,
      ...[...tree.children.values()].map((n) => folder(n, 0)))
    : h('p', { class: 'muted small' }, 'Noch keine. Lehrkräfte legen sie als Datei mit „Lernkarten“ im Namen ins Material-Repo (CSV oder Excel: Vorderseite; Rückseite; Hinweis).');
  wrap.append(
    h('h2', {}, 'Lernkarten der Lehrkraft'),
    teacherTree,
    h('h2', {}, 'Lernkarten der Klasse'),
    others.length ? h('ul', { class: 'sheet-list' }, others.map(row)) : h('p', { class: 'muted small' }, 'Gemeinsame Stapel: alle aus der Klasse fügen Karten hinzu, bei jeder Karte steht, wer sie eingestellt hat. Auch eigene Stapel, die jemand teilt, erscheinen hier.'),
    cls.archived ? '' : h('button', { onclick: newDeck(true) }, '+ Stapel der Klasse'),
    h('h2', {}, 'Meine Lernkarten'),
    own.length ? h('ul', { class: 'sheet-list' }, own.map(row)) : h('p', { class: 'muted small' }, 'Lege einen eigenen Stapel an – oder markiere im Lernportfolio etwas mit dem Lasso und wähle „🃏 Lernkarte“.'),
    h('button', { class: 'primary', onclick: newDeck(false) }, '+ Neuer Stapel'));
  return wrap;
}

// ---------- Lernen ----------
export async function viewCards(key, { api, h, toast, crumbs, $app }) {
  let d = await api(`/karten/${key}`);
  crumbs({ label: d.className || 'Klasse', href: `#/klasse/${d.classId}/karten` }, { label: d.title });
  const byId = new Map(d.cards.map((c) => [c.id, c]));
  const isDue = (c) => {
    const p = d.progress[c.id];
    return !p || !p.due || p.due <= d.today;
  };
  let queue = shuffle(d.cards.filter(isDue).map((c) => c.id));
  let practice = false;
  let done = 0, right = 0;
  const stage = h('div', { class: 'cardstage' });
  const head = h('div', { class: 'cardhead' });
  const speak = (text) => {
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'de-DE';
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch {}
  };
  const renderHead = () => head.replaceChildren(
    h('h1', {}, '🃏 ', d.title),
    h('div', { class: 'muted small' }, `${d.stats.total} Karten · ${d.stats.learned} gelernt · noch ${queue.length} in dieser Runde`),
    boxBar(h, d.stats),
    h('div', { class: 'row', style: 'margin-top:.4rem' },
      d.editable ? h('a', { class: 'btn', href: `#/karten/${key}/bearbeiten` }, '✎ Karten bearbeiten') : null,
      printMenu(h, key),
      h('button', { title: 'Diesen Stapel in deine eigenen Stapel kopieren', onclick: () => copyDialog(d, { api, h, toast }) }, '📋 Kopieren'),
      d.kind === 'shared' && d.owner ? h('span', { class: 'muted small' }, `geteilt von ${d.owner}`) : null,
      d.kind === 'class' ? h('span', { class: 'muted small' }, `Stapel der Klasse · angelegt von ${d.owner}`) : null,
      h('button', { title: 'Lernstand dieses Stapels löschen und von vorne beginnen', onclick: async () => {
        if (!confirm('Lernstand zurücksetzen? Alle Karten sind dann wieder neu.')) return;
        await api(`/karten/${key}/zuruecksetzen`, { body: {} });
        viewCards(key, { api, h, toast, crumbs, $app });
      } }, '↺ Von vorne')));
  const side = (c, which) => {
    const t = which === 'f' ? c.f : c.b;
    const im = which === 'f' ? c.fi : c.bi;
    return h('div', { class: 'face ' + which },
      h('span', { class: 'lbl' }, which === 'f' ? 'Vorderseite' : 'Rückseite'),
      im ? img(h, im) : null,
      t ? h('div', { class: 'txt' }, t) : null,
      t ? h('button', { class: 'say', title: 'Vorlesen', onclick: (e) => { e.stopPropagation(); speak(t); } }, '🔊') : null,
      which === 'f' && c.h ? h('details', { class: 'hint', onclick: (e) => e.stopPropagation() }, h('summary', {}, 'Hinweis'), c.h) : null,
      which === 'b' && c.byName ? h('span', { class: 'by muted small' }, `eingestellt von ${c.byName}`) : null);
  };
  function next() {
    renderHead();
    if (!queue.length) {
      const anyLeft = d.cards.some(isDue);
      stage.replaceChildren(h('div', { class: 'carddone' },
        h('div', { style: 'font-size:3rem' }, '🎉'),
        h('h2', {}, done ? `Geschafft! ${right} von ${done} gewusst.` : 'Für heute ist nichts fällig.'),
        h('p', { class: 'muted' }, anyLeft ? 'Nicht gewusste Karten kommen gleich noch einmal.' : 'Die nächsten Karten sind an einem der nächsten Tage dran.'),
        h('div', { class: 'row', style: 'justify-content:center' },
          anyLeft ? h('button', { class: 'primary', onclick: () => { queue = shuffle(d.cards.filter(isDue).map((c) => c.id)); next(); } }, 'Weiter lernen') : null,
          h('button', { onclick: () => { practice = true; queue = shuffle(d.cards.map((c) => c.id)); next(); } }, 'Alle Karten üben'),
          h('a', { class: 'btn', href: `#/klasse/${d.classId}/karten` }, 'Zur Übersicht'))));
      return;
    }
    const c = byId.get(queue[0]);
    const card = h('div', { class: 'flashcard', tabindex: 0, role: 'button', 'aria-label': 'Karte umdrehen' },
      h('div', { class: 'inner' }, side(c, 'f'), side(c, 'b')));
    const answer = async (ok) => {
      queue.shift();
      done++;
      if (ok) right++;
      else if (!practice) queue.splice(Math.min(queue.length, 3), 0, c.id); // gleich noch einmal
      try {
        const r = await api(`/karten/${key}/antwort`, { body: { card: c.id, ok } });
        d.progress[c.id] = { ...(d.progress[c.id] || {}), box: r.box, due: r.due };
        d.stats = r.stats;
      } catch (x) {
        toast(x.offline ? 'Ohne Verbindung wird der Lernstand nicht gespeichert.' : x.message, true);
      }
      next();
    };
    const btns = h('div', { class: 'cardbtns', hidden: true },
      h('button', { class: 'no', onclick: () => answer(false) }, '✗ Nicht gewusst'),
      h('button', { class: 'yes', onclick: () => answer(true) }, '✓ Gewusst'));
    const flip = () => {
      card.classList.toggle('flipped');
      btns.hidden = false;
    };
    card.addEventListener('click', flip);
    card.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); }
      if (!btns.hidden && (e.key === '1' || e.key === 'ArrowLeft')) answer(false);
      if (!btns.hidden && (e.key === '2' || e.key === 'ArrowRight')) answer(true);
    });
    const p = d.progress[c.id];
    stage.replaceChildren(
      h('div', { class: 'muted small', style: 'text-align:center' }, p ? BOX_LABEL[p.box] : 'neue Karte', ' · antippen zum Umdrehen'),
      card, btns);
    card.focus({ preventScroll: true });
  }
  $app.replaceChildren(h('div', { class: 'cardview' }, head, stage));
  next();
}

// ---------- Eigenen Stapel bearbeiten ----------
const newId = () => Math.random().toString(16).slice(2, 12).padEnd(10, '0');

export async function editDeck(key, { api, h, toast, crumbs, $app }) {
  const d = await api(`/karten/${key}`);
  if (!d.editable) {
    location.hash = `#/karten/${key}`;
    return;
  }
  const id = key.slice(1);
  const isClass = d.kind === 'class';
  // Stapel der Klasse: eigene Karten (als Lehrkraft alle) ändern, fremde nur lesen; Titel und Löschen nur, wer ihn angelegt hat
  const mine = (c) => !isClass || !c.by || c.by === d.me || d.teacher;
  crumbs({ label: d.className || 'Klasse', href: `#/klasse/${d.classId}/karten` }, { label: d.title, href: `#/karten/${key}` }, { label: 'Bearbeiten' });
  let cards = d.cards.map((c) => ({ ...c }));
  const title = h('input', { value: d.title, maxlength: 80, style: 'font-size:1.2rem;font-weight:600;width:100%', ...(isClass && !d.manage ? { readonly: '' } : {}) });
  const list = h('div', { class: 'cardedit' });
  const state = h('span', { class: 'muted small' });
  let timer = null;
  const save = async () => {
    clearTimeout(timer);
    state.textContent = 'Speichert …';
    try {
      const r = await api(`/decks/${id}`, { method: 'PUT', body: { title: title.value, cards: cards.filter((c) => (c.f || c.fi) && (c.b || c.bi)) } });
      state.textContent = `Gespeichert · ${r.cards.length} Karten`;
      if (isClass) {
        // Karten der anderen übernehmen; eigene Karten bleiben dieselben Objekte (Eingaben gehen nicht verloren)
        const local = new Map(cards.map((c) => [c.id, c]));
        const server = new Set(r.cards.map((c) => c.id));
        const merged = r.cards.map((c) => {
          const l = local.get(c.id);
          if (l && mine(c)) return Object.assign(l, { by: c.by, byName: c.byName });
          return l ? Object.assign(l, c) : c;
        });
        const pending = cards.filter((c) => !server.has(c.id) && !((c.f || c.fi) && (c.b || c.bi)));
        const changed = merged.length !== cards.length - pending.length || merged.some((c, i) => c !== cards[i]);
        cards = [...merged, ...pending];
        if (changed && !list.contains(document.activeElement)) render();
      }
    } catch (x) {
      state.textContent = '';
      toast(x.message, true);
    }
  };
  const later = () => {
    state.textContent = 'Ungespeichert …';
    clearTimeout(timer);
    timer = setTimeout(save, 900);
  };
  title.addEventListener('input', later);
  const render = () => {
    list.replaceChildren(...cards.map((c, i) => h('div', { class: 'crow' },
      h('span', { class: 'no' }, i + 1),
      h('div', { class: 'cside' }, c.fi ? img(h, c.fi) : null,
        h('textarea', { rows: 2, placeholder: 'Vorderseite (Frage, Begriff)', value: c.f || '', ...(mine(c) ? {} : { readonly: '' }), oninput: (e) => { c.f = e.target.value; later(); } })),
      h('div', { class: 'cside' }, c.bi ? img(h, c.bi) : null,
        h('textarea', { rows: 2, placeholder: 'Rückseite (Antwort, Erklärung)', value: c.b || '', ...(mine(c) ? {} : { readonly: '' }), oninput: (e) => { c.b = e.target.value; later(); } }),
        isClass ? h('span', { class: 'by muted small' }, c.byName ? `eingestellt von ${c.by === d.me ? 'dir' : c.byName}` : 'neu – von dir') : null),
      mine(c) ? h('button', { class: 'x', title: 'Karte löschen', onclick: () => { cards.splice(i, 1); render(); later(); } }, '×') : h('span'))));
    for (const ta of list.querySelectorAll('textarea')) ta.value = ta.getAttribute('value') || ta.value;
  };
  render();
  const imp = h('textarea', { rows: 4, placeholder: 'Viele Karten auf einmal: eine Zeile pro Karte, Vorder- und Rückseite durch ; oder Tab getrennt\nz. B. DHCP;vergibt IP-Adressen automatisch' });
  $app.replaceChildren(h('div', { class: 'card cardeditor' },
    title,
    h('div', { class: 'row', style: 'margin:.5rem 0' },
      h('a', { class: 'btn primary', href: `#/karten/${key}`, onclick: () => save() }, '▶ Lernen'),
      isClass ? h('span', { class: 'badge points', title: 'Alle in der Klasse können Karten hinzufügen' }, `👥 Stapel der Klasse · angelegt von ${d.owner}`) : h('label', { class: 'chk', title: 'Alle in der Klasse sehen den Stapel unter „Lernkarten der Klasse“ und können ihn lernen und kopieren – ändern kannst nur du.' },
        h('input', { type: 'checkbox', ...(d.shared ? { checked: '' } : {}), onchange: async (e) => {
          try {
            const r = await api(`/decks/${id}`, { method: 'PUT', body: { shared: e.target.checked } });
            toast(r.shared ? 'Mit der Klasse geteilt.' : 'Nicht mehr geteilt.');
          } catch (x) { e.target.checked = !e.target.checked; toast(x.message, true); }
        } }), ' 👥 mit der Klasse teilen'),
      printMenu(h, key),
      state,
      h('span', { style: 'flex:1' }),
      isClass && !d.manage ? null : h('button', { class: 'danger', onclick: async () => {
        if (!confirm(isClass ? `Stapel der Klasse „${d.title}“ mit allen Karten für alle löschen?` : `Stapel „${d.title}“ mit allen Karten löschen?`)) return;
        await api(`/decks/${id}`, { method: 'DELETE' });
        location.hash = `#/klasse/${d.classId}/karten`;
      } }, 'Stapel löschen')),
    list,
    h('button', { onclick: () => { cards.push({ id: newId(), f: '', b: '' }); render(); list.lastChild?.querySelector('textarea')?.focus(); } }, '+ Karte'),
    h('details', { style: 'margin-top:1rem' }, h('summary', {}, 'Liste einfügen (z. B. aus Excel)'), imp,
      h('button', { onclick: () => {
        const rows = imp.value.split(/\r?\n/).map((l) => l.split(/\t|;/)).filter((r) => r[0]?.trim() && r[1]?.trim());
        cards.push(...rows.map((r) => ({ id: newId(), f: r[0].trim(), b: r.slice(1).join('; ').trim() })));
        imp.value = '';
        render();
        save();
      } }, 'Übernehmen'))));
}
