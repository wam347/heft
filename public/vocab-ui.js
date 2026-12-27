// Vokabelbuch: Tabelle je Klasse, gemeinsam (alle bearbeiten, live) oder persönlich.
const LANG = { term: 'de', meaning: 'de', en: 'en', uk: 'uk', tr: 'tr', other: '' };
const SPEAK = { en: 'en-GB', uk: 'uk-UA', tr: 'tr-TR', term: 'de-DE', meaning: 'de-DE' };
const HIDE_KEY = 'jbs-vokabeln-spalten';
let pollTimer = null;

export function stopVocab() {
  clearInterval(pollTimer);
  pollTimer = null;
}

function speak(text, lang) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch {}
}

export async function vocabView(cls, { api, h, toast }, scope = 'klasse') {
  stopVocab();
  let d;
  try {
    d = await api(`/vokabeln?classId=${cls.id}&scope=${scope}`);
  } catch (x) {
    return h('p', { class: 'muted' }, x.message);
  }
  const FIELDS = d.fields;
  const L = d.labels;
  let hidden = new Set();
  try { hidden = new Set(JSON.parse(localStorage.getItem(HIDE_KEY) || '[]')); } catch {}
  let sort = { f: 'term', dir: 1 };
  let filter = '';
  let entries = d.entries;
  let rev = d.rev;
  const ro = d.readOnly;
  const shared = scope === 'klasse';
  const selected = new Set();

  const wrap = h('div', { class: 'vocab' });
  const table = h('table', { class: 'vocabtable' });
  const tbody = h('tbody');
  const countEl = h('span', { class: 'muted small' });
  const rows = new Map(); // id -> { tr, inputs }

  const visible = () => FIELDS.filter((f) => f === 'term' || !hidden.has(f));
  const canDelete = (e) => !shared || e.createdBy === d.me || d.teacher;

  // ---------- Kopf ----------
  const scopeBtns = h('div', { class: 'seg' },
    h('a', { href: `#/klasse/${cls.id}/vokabeln`, class: shared ? 'on' : '' }, '👥 Klasse (gemeinsam)'),
    h('a', { href: `#/klasse/${cls.id}/vokabeln/ich`, class: shared ? '' : 'on' }, '🔒 Meine Liste'));
  const search = h('input', { type: 'search', placeholder: 'Suchen in allen Spalten …', class: 'vsearch', oninput: (e) => { filter = e.target.value.trim().toLowerCase(); render(); } });
  const colPick = h('details', { class: 'colpick' }, h('summary', {}, 'Spalten'),
    h('div', { class: 'menu' }, FIELDS.filter((f) => f !== 'term').map((f) =>
      h('label', {}, h('input', { type: 'checkbox', ...(hidden.has(f) ? {} : { checked: '' }), onchange: (e) => {
        if (e.target.checked) hidden.delete(f); else hidden.add(f);
        try { localStorage.setItem(HIDE_KEY, JSON.stringify([...hidden])); } catch {}
        buildHead();
        rows.clear();
        tbody.replaceChildren();
        render();
      } }), ' ', L[f]))));

  const pdfLink = () => `/api/vokabeln/druck.pdf?classId=${cls.id}&scope=${scope}&spalten=${visible().join(',')}`;
  const selBar = h('div', { class: 'selbar', hidden: true });
  const renderSel = () => {
    selBar.hidden = !selected.size;
    selBar.replaceChildren(
      h('b', {}, `${selected.size} ausgewählt`),
      h('button', { onclick: () => copyTo([...selected]) }, shared ? '→ In meine Liste' : '→ In die Klassenliste'),
      h('button', { onclick: () => makeCards([...selected]) }, '🃏 Als Lernkarten'),
      h('button', { onclick: () => { selected.clear(); render(); } }, 'Auswahl aufheben'));
  };

  const tools = h('div', { class: 'row vtools' },
    search, colPick,
    h('span', { style: 'flex:1' }),
    h('a', { class: 'btn', href: pdfLink(), target: '_blank', onclick: (e) => { e.currentTarget.href = pdfLink(); } }, '🖨 PDF'),
    h('a', { class: 'btn', href: `/api/vokabeln/export.xlsx?classId=${cls.id}&scope=${scope}` }, '⬇ Excel'),
    h('button', { onclick: () => makeCards(null) }, '🃏 Lernkarten'));

  // ---------- Tabelle ----------
  const thead = h('thead');
  function buildHead() {
    thead.replaceChildren(h('tr', {},
      h('th', { class: 'sel' }),
      visible().map((f) => h('th', { class: `c-${f}`, title: 'Sortieren', onclick: () => {
        sort = sort.f === f ? { f, dir: -sort.dir } : { f, dir: 1 };
        buildHead();
        render(true);
      } }, L[f], sort.f === f ? (sort.dir > 0 ? ' ▲' : ' ▼') : '')),
      h('th', { class: 'act' })));
  }
  buildHead();
  table.append(thead, tbody);

  const autosize = (ta) => {
    if (!ta.isConnected) return;
    ta.style.height = 'auto';
    if (ta.scrollHeight) ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`;
  };
  const timers = new Map();

  function saveLater(e, f, value) {
    e[f] = value;
    const key = `${e.id}`;
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(async () => {
      timers.delete(key);
      try {
        const r = await api(`/vokabeln/${e.id}`, { method: 'PUT', body: Object.fromEntries(FIELDS.map((k) => [k, e[k]])) });
        rev = r.rev;
      } catch (x) { toast(x.message, true); }
    }, 600));
  }

  function rowFor(e) {
    let r = rows.get(e.id);
    if (!r) {
      const inputs = {};
      const tds = visible().map((f) => {
        const ta = h('textarea', { rows: 1, lang: LANG[f] || null, spellcheck: f === 'term' ? 'false' : 'true', 'aria-label': L[f], ...(ro ? { readonly: '' } : {}) });
        ta.value = e[f] || '';
        ta.addEventListener('input', () => { autosize(ta); saveLater(e, f, ta.value); });
        inputs[f] = ta;
        const say = SPEAK[f] ? h('button', { class: 'say', title: 'Vorlesen', tabindex: -1, onclick: () => ta.value.trim() && speak(ta.value, SPEAK[f]) }, '🔊') : null;
        return h('td', { class: `c-${f}` }, ta, say);
      });
      const box = h('input', { type: 'checkbox', 'aria-label': 'Auswählen', onchange: (ev) => { if (ev.target.checked) selected.add(e.id); else selected.delete(e.id); renderSel(); } });
      const tr = h('tr', {},
        h('td', { class: 'sel' }, box),
        tds,
        h('td', { class: 'act' },
          ro ? null : h('button', { class: 'mini', title: shared ? 'In meine Liste übernehmen' : 'In die Klassenliste übernehmen', onclick: () => copyTo([e.id]) }, shared ? '→ 🔒' : '→ 👥'),
          !ro && canDelete(e) ? h('button', { class: 'mini x', title: 'Eintrag löschen', onclick: async () => {
            if (!confirm(`„${e.term || e.meaning}“ löschen?`)) return;
            try {
              await api(`/vokabeln/${e.id}`, { method: 'DELETE' });
              entries = entries.filter((x) => x.id !== e.id);
              selected.delete(e.id);
              render();
            } catch (x) { toast(x.message, true); }
          } }, '×') : null));
      r = { tr, inputs, box, e };
      rows.set(e.id, r);
    } else {
      // von anderen geändert: Werte übernehmen, außer im Feld, in dem gerade geschrieben wird
      r.e = e;
      for (const f of visible()) {
        const ta = r.inputs[f];
        if (document.activeElement !== ta && !timers.has(`${e.id}`) && ta.value !== (e[f] || '')) {
          ta.value = e[f] || '';
          ta.classList.add('flash');
          setTimeout(() => ta.classList.remove('flash'), 1200);
        }
      }
    }
    r.tr.title = shared && e.updatedByName ? `zuletzt geändert von ${e.updatedByName}` : '';
    r.box.checked = selected.has(e.id);
    return r;
  }

  function render(force = false) {
    const cmp = (a, b) => (a[sort.f] || '').localeCompare(b[sort.f] || '', 'de', { sensitivity: 'base' }) * sort.dir || a.id - b.id;
    const list = entries.filter((e) => !filter || FIELDS.some((f) => (e[f] || '').toLowerCase().includes(filter))).sort(cmp);
    const keep = new Set(list.map((e) => e.id));
    for (const [id, r] of rows) if (!entries.some((e) => e.id === id)) { r.tr.remove(); rows.delete(id); }
    const editing = tbody.contains(document.activeElement);
    const trs = list.map((e) => rowFor(e).tr);
    if (!editing || force) tbody.replaceChildren(...trs);
    else {
      for (const tr of trs) if (!tr.isConnected) tbody.append(tr);
      for (const [id, r] of rows) if (!keep.has(id)) r.tr.remove();
    }
    for (const tr of trs) for (const ta of tr.querySelectorAll('textarea')) autosize(ta);
    countEl.textContent = `${entries.length} Einträge${filter ? ` · ${list.length} gefunden` : ''}`;
    renderSel();
  }

  // ---------- Neuer Eintrag ----------
  const fresh = {};
  const addRow = h('div', { class: 'vadd' },
    FIELDS.map((f) => {
      const inp = h('input', { placeholder: f === 'term' ? 'Begriff / Abk.' : L[f], lang: LANG[f] || null, 'aria-label': `Neu: ${L[f]}` });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      fresh[f] = inp;
      return inp;
    }),
    h('button', { class: 'primary', onclick: () => add() }, '+ Eintragen'));
  async function add() {
    const body = { classId: cls.id, scope, ...Object.fromEntries(FIELDS.map((f) => [f, fresh[f].value])) };
    if (!FIELDS.some((f) => fresh[f].value.trim())) return fresh.term.focus();
    try {
      await api('/vokabeln', { body });
      for (const f of FIELDS) fresh[f].value = '';
      fresh.term.focus();
      await refresh(true);
    } catch (x) { toast(x.message, true); }
  }

  const paste = h('textarea', { rows: 4, placeholder: `Mehrere Zeilen auf einmal (z. B. aus Excel kopiert): Spalten durch Tab oder ; getrennt in der Reihenfolge\n${FIELDS.map((f) => L[f]).join(' ; ')}` });
  const importBox = h('details', { class: 'vimport' }, h('summary', {}, 'Liste einfügen'), paste,
    h('button', { onclick: async () => {
      if (!paste.value.trim()) return;
      try {
        const r = await api('/vokabeln', { body: { classId: cls.id, scope, text: paste.value } });
        paste.value = '';
        toast(`${r.ids.length} Einträge übernommen.`);
        await refresh(true);
      } catch (x) { toast(x.message, true); }
    } }, 'Übernehmen'));

  // ---------- Aktionen ----------
  async function copyTo(ids) {
    try {
      const r = await api('/vokabeln/kopie', { body: { ids, to: shared ? 'ich' : 'klasse' } });
      toast(r.copied ? `${r.copied} ${r.copied === 1 ? 'Eintrag' : 'Einträge'} ${shared ? 'in deine Liste' : 'in die Klassenliste'} übernommen.` : 'Schon vorhanden – nichts übernommen.');
      selected.clear();
      render();
    } catch (x) { toast(x.message, true); }
  }

  function makeCards(ids) {
    const dlg = h('dialog', { class: 'vdlg' });
    const title = h('input', { value: shared ? `Vokabeln ${cls.name}` : 'Meine Vokabeln', maxlength: 80 });
    const backs = FIELDS.filter((f) => f !== 'term').map((f) => h('label', {}, h('input', { type: 'checkbox', value: f, ...(f === 'meaning' ? { checked: '' } : {}) }), ' ', L[f]));
    dlg.append(
      h('h3', {}, '🃏 Lernkarten aus Vokabeln'),
      h('p', { class: 'muted small' }, `${ids ? ids.length : entries.length} Einträge · Vorderseite: Abkürzung / Begriff`),
      h('label', {}, 'Name des Stapels', title),
      h('div', { class: 'muted small', style: 'margin-top:.6rem' }, 'Auf die Rückseite:'),
      h('div', { class: 'vbacks' }, backs),
      h('div', { class: 'row', style: 'margin-top:1rem;justify-content:flex-end' },
        h('button', { onclick: () => dlg.close() }, 'Abbrechen'),
        h('button', { class: 'primary', onclick: async () => {
          const back = backs.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
          try {
            const r = await api('/vokabeln/lernkarten', { body: { classId: cls.id, scope, ids, back, title: title.value } });
            dlg.close();
            toast(`Stapel mit ${r.count} Karten angelegt.`);
            location.hash = `#/karten/${r.key}`;
          } catch (x) { toast(x.message, true); }
        } }, 'Anlegen')));
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }

  // ---------- live ----------
  async function refresh(force = false) {
    try {
      if (!force) {
        const r = await api(`/vokabeln/rev?classId=${cls.id}&scope=${scope}`);
        if (r.rev === rev) return;
      }
      const n = await api(`/vokabeln?classId=${cls.id}&scope=${scope}`);
      rev = n.rev;
      entries = n.entries;
      render();
    } catch {}
  }
  pollTimer = setInterval(() => {
    if (!wrap.isConnected) return stopVocab();
    if (document.visibilityState === 'visible') refresh();
  }, shared ? 4000 : 15000);

  wrap.append(
    h('div', { class: 'row vhead' }, scopeBtns, countEl),
    h('p', { class: 'muted small' }, shared
      ? 'Gemeinsame Liste der Klasse: alle können eintragen und verbessern, Änderungen erscheinen bei allen nach wenigen Sekunden. Löschen kann, wer den Eintrag angelegt hat, und die Lehrkraft.'
      : 'Deine persönliche Liste – nur du siehst sie. Einträge aus der Klassenliste übernimmst du mit „→ 🔒“.'),
    ro ? h('div', { class: 'banner info' }, 'Archiv – nur lesen.') : h('div', {}, addRow, importBox),
    tools, selBar,
    h('div', { class: 'vscroll' }, table));
  render(true);
  // Höhe der Zellen erst, wenn die Tabelle auf der Seite steht
  requestAnimationFrame(() => { for (const ta of tbody.querySelectorAll('textarea')) autosize(ta); });
  return wrap;
}
