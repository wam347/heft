// Vokabelbuch: drei Listen je Klasse – Vokabeln der Lehrkraft (aus dem Material, nur lesen),
// gemeinsame Liste der Klasse (alle bearbeiten, live) und meine Liste. Filter nach Lernfeld/Kapitel.
import { foldable, underSubjects } from './folds.js';

const LANG = { term: 'de', meaning: 'de', en: 'en', uk: 'uk', tr: 'tr', other: '' };
const SPEAK = { en: 'en-GB', uk: 'uk-UA', tr: 'tr-TR', term: 'de-DE', meaning: 'de-DE' };
const HIDE_KEY = 'jbs-vokabeln-spalten';
const SCOPES = [
  ['lehrkraft', '📚 Lehrkraft'],
  ['klasse', '👥 Klasse (gemeinsam)'],
  ['ich', '🔒 Meine Liste'],
];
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

export async function vocabView(cls, { api, h, toast }, scope = 'lehrkraft') {
  stopVocab();
  if (!SCOPES.some(([s]) => s === scope)) scope = 'lehrkraft';
  let d;
  try {
    d = await api(`/vokabeln?classId=${cls.id}&scope=${scope}`);
  } catch (x) {
    return h('p', { class: 'muted' }, x.message);
  }
  const FIELDS = d.fields;
  const L = d.labels;
  const folders = d.folders || [];
  const folderShort = new Map(folders.map((f) => [f.folder, f.title]));
  const folderPath = (folder) => (folder ? folder.split('/').map((_, k, a) => folderShort.get(a.slice(0, k + 1).join('/')) || a[k]).join(' › ') : '');
  let hidden = new Set();
  try { hidden = new Set(JSON.parse(localStorage.getItem(HIDE_KEY) || '[]')); } catch {}
  // Start immer leer: erst Lernfeld/Kapitel wählen (null = nichts gewählt, '' = alle, NONE = ohne Kapitel)
  const NONE = '#ohne';
  let folder = null;
  const folderName = () => (folder === NONE ? 'ohne Kapitel' : folder ? folderShort.get(folder) : '');
  let sort = { f: scope === 'lehrkraft' ? '' : 'term', dir: 1 }; // Lehrkraft: Reihenfolge wie im Material
  let filter = '';
  let entries = d.entries;
  let rev = d.rev;
  const teacherList = scope === 'lehrkraft';
  const shared = scope === 'klasse';
  const ro = d.readOnly;
  const selected = new Set();
  let freshFolder = null;

  const wrap = h('div', { class: 'vocab' });
  const table = h('table', { class: 'vocabtable' });
  const tbody = h('tbody');
  const countEl = h('span', { class: 'muted small' });
  const rows = new Map(); // id -> { tr, inputs }

  const visible = () => FIELDS.filter((f) => f === 'term' || !hidden.has(f));
  const canDelete = (e) => !shared || e.createdBy === d.me || d.teacher;
  const inFolder = (e) => folder === '' || (folder === NONE ? !e.folder : false) || (folder && folder !== NONE && matches(e, folder));
  const matches = (e, folder) => e.folder === folder || String(e.folder || '').startsWith(`${folder}/`);
  const showFolder = () => !hidden.has('folder') && folders.length > 0;

  // ---------- Kopf ----------
  const scopeBtns = h('div', { class: 'seg' }, SCOPES.map(([s, label]) =>
    h('a', { href: `#/klasse/${cls.id}/vokabeln/${s}`, class: s === scope ? 'on' : '' }, label, s === 'lehrkraft' && d.counts?.lehrkraft ? ` (${d.counts.lehrkraft})` : '')));
  const folderOptions = (sel, empty) => [
    h('option', { value: '', ...(sel ? {} : { selected: '' }) }, empty),
    ...folders.map((f) => h('option', { value: f.folder, ...(sel === f.folder ? { selected: '' } : {}) }, `${'\u00a0\u00a0\u00a0'.repeat(f.depth)}${f.title}`)),
  ];
  const folderSel = h('select', { class: 'vfolder', title: 'Lernfeld/Kapitel wählen', onchange: (e) => choose(e.target.value === '?' ? null : e.target.value) },
    h('option', { value: '?', selected: '' }, 'Lernfeld / Kapitel wählen …'),
    ...folderOptions('x', 'Alle anzeigen'),
    teacherList ? null : h('option', { value: NONE }, 'Ohne Kapitel'));
  function choose(f) {
    folder = f;
    folderSel.value = f === null ? '?' : f;
    if (freshFolder) freshFolder.value = f && f !== NONE ? f : '';
    render(true);
  }
  const search = h('input', { type: 'search', placeholder: 'Suchen in allen Spalten …', class: 'vsearch', oninput: (e) => { filter = e.target.value.trim().toLowerCase(); render(); } });
  const colPick = h('details', { class: 'colpick' }, h('summary', {}, 'Spalten'),
    h('div', { class: 'menu' }, [...(folders.length ? ['folder'] : []), ...FIELDS.filter((f) => f !== 'term')].map((f) =>
      h('label', {}, h('input', { type: 'checkbox', ...(hidden.has(f) ? {} : { checked: '' }), onchange: (e) => {
        if (e.target.checked) hidden.delete(f); else hidden.add(f);
        try { localStorage.setItem(HIDE_KEY, JSON.stringify([...hidden])); } catch {}
        buildHead();
        rows.clear();
        tbody.replaceChildren();
        render(true);
      } }), ' ', f === 'folder' ? 'Lernfeld / Kapitel' : L[f]))));

  const q = () => `classId=${cls.id}&scope=${scope}&ordner=${encodeURIComponent(folder || '')}`;
  const chosen = () => folder !== null || (toast('Bitte zuerst ein Lernfeld oder Kapitel wählen.', true), false);
  const pdfLink = () => `/api/vokabeln/druck.pdf?${q()}&spalten=${visible().join(',')}`;
  const xlsLink = () => `/api/vokabeln/export.xlsx?${q()}`;
  const selBar = h('div', { class: 'selbar', hidden: true });
  const copyButtons = () => teacherList
    ? [h('button', { onclick: () => copyTo([...selected], 'ich') }, '→ In meine Liste'),
      d.archived ? null : h('button', { onclick: () => copyTo([...selected], 'klasse') }, '→ In die Klassenliste')]
    : d.archived ? [] : [h('button', { onclick: () => copyTo([...selected], shared ? 'ich' : 'klasse') }, shared ? '→ In meine Liste' : '→ In die Klassenliste')];
  const renderSel = () => {
    selBar.hidden = !selected.size;
    selBar.replaceChildren(
      h('b', {}, `${selected.size} ausgewählt`),
      ...copyButtons().filter(Boolean),
      h('button', { onclick: () => makeCards([...selected]) }, '🃏 Als Lernkarten'),
      h('button', { onclick: () => { selected.clear(); render(); } }, 'Auswahl aufheben'));
  };

  const tools = h('div', { class: 'row vtools' },
    folderSel, search, colPick,
    h('span', { style: 'flex:1' }),
    h('a', { class: 'btn', href: pdfLink(), target: '_blank', onclick: (e) => { if (!chosen()) return e.preventDefault(); e.currentTarget.href = pdfLink(); } }, '🖨 PDF'),
    h('a', { class: 'btn', href: xlsLink(), onclick: (e) => { if (!chosen()) return e.preventDefault(); e.currentTarget.href = xlsLink(); } }, '⬇ Excel'),
    h('button', { onclick: () => chosen() && makeCards(null) }, '🃏 Lernkarten'));

  // ---------- Tabelle ----------
  const thead = h('thead');
  function buildHead() {
    const th = (f, label) => h('th', { class: `c-${f}`, title: 'Sortieren', onclick: () => {
      sort = sort.f === f ? { f, dir: -sort.dir } : { f, dir: 1 };
      buildHead();
      render(true);
    } }, label, sort.f === f ? (sort.dir > 0 ? ' ▲' : ' ▼') : '');
    thead.replaceChildren(h('tr', {},
      h('th', { class: 'sel' }),
      visible().map((f) => th(f, L[f])),
      showFolder() ? th('folder', 'Lernfeld / Kapitel') : null,
      h('th', { class: 'act' })));
  }
  buildHead();
  table.append(thead, tbody);

  // Höhen gesammelt anpassen (erst alle zurücksetzen, dann alle messen, dann alle setzen) – einzeln wäre es bei
  // langen Listen sehr langsam, weil der Browser die Tabelle nach jedem Feld neu berechnet
  const autosizeAll = (list) => {
    const tas = [...list].filter((ta) => ta.isConnected);
    for (const ta of tas) ta.style.height = 'auto';
    const hs = tas.map((ta) => ta.scrollHeight);
    tas.forEach((ta, i) => { if (hs[i]) ta.style.height = `${Math.min(hs[i], 220)}px`; });
  };
  const autosize = (ta) => autosizeAll([ta]);
  const timers = new Map();

  function saveLater(e, f, value) {
    e[f] = value;
    const key = `${e.id}`;
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(async () => {
      timers.delete(key);
      try {
        const r = await api(`/vokabeln/${e.id}`, { method: 'PUT', body: { ...Object.fromEntries(FIELDS.map((k) => [k, e[k]])), folder: e.folder || '' } });
        rev = r.rev;
      } catch (x) { toast(x.message, true); }
    }, f === 'folder' ? 0 : 600));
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
      let folderTd = null;
      if (showFolder()) {
        if (ro) {
          folderTd = h('td', { class: 'c-folder', title: folderPath(e.folder) },
            h('span', { class: 'small' }, folderShort.get(e.folder) || ''),
            teacherList && e.source ? h('div', { class: 'muted small' }, e.source) : null);
        } else {
          const sel = h('select', { 'aria-label': 'Lernfeld / Kapitel', onchange: (ev) => saveLater(e, 'folder', ev.target.value) }, folderOptions(e.folder || '', '–'));
          inputs.folder = sel;
          folderTd = h('td', { class: 'c-folder' }, sel);
        }
      }
      const box = h('input', { type: 'checkbox', 'aria-label': 'Auswählen', onchange: (ev) => { if (ev.target.checked) selected.add(e.id); else selected.delete(e.id); renderSel(); } });
      const acts = teacherList
        ? [h('button', { class: 'mini', title: 'In meine Liste übernehmen', onclick: () => copyTo([e.id], 'ich') }, '→ 🔒'),
          d.archived ? null : h('button', { class: 'mini', title: 'In die Klassenliste übernehmen', onclick: () => copyTo([e.id], 'klasse') }, '→ 👥')]
        : [ro ? null : h('button', { class: 'mini', title: shared ? 'In meine Liste übernehmen' : 'In die Klassenliste übernehmen', onclick: () => copyTo([e.id], shared ? 'ich' : 'klasse') }, shared ? '→ 🔒' : '→ 👥'),
          !ro && canDelete(e) ? h('button', { class: 'mini x', title: 'Eintrag löschen', onclick: async () => {
            if (!confirm(`„${e.term || e.meaning}“ löschen?`)) return;
            try {
              await api(`/vokabeln/${e.id}`, { method: 'DELETE' });
              entries = entries.filter((x) => x.id !== e.id);
              selected.delete(e.id);
              render();
            } catch (x) { toast(x.message, true); }
          } }, '×') : null];
      const tr = h('tr', {}, h('td', { class: 'sel' }, box), tds, folderTd, h('td', { class: 'act' }, acts.filter(Boolean)));
      r = { tr, inputs, box, e };
      rows.set(e.id, r);
    } else {
      // von anderen geändert: Werte übernehmen, außer im Feld, in dem gerade geschrieben wird
      Object.assign(r.e, e);
      for (const [f, inp] of Object.entries(r.inputs)) {
        const v = e[f] || '';
        if (document.activeElement !== inp && !timers.has(`${e.id}`) && inp.value !== v) {
          inp.value = v;
          inp.classList.add('flash');
          setTimeout(() => inp.classList.remove('flash'), 1200);
        }
      }
    }
    r.tr.title = shared && e.updatedByName ? `zuletzt geändert von ${e.updatedByName}` : '';
    r.box.checked = selected.has(e.id);
    return r;
  }

  // Kapitelauswahl, solange nichts gewählt ist: nur Kapitel, in denen etwas steht
  const picker = h('div', { class: 'vpick' });
  const renderPicker = () => {
    // Baum LF › Kapitel › Unterkapitel; nur, wo etwas steht
    const count = (f) => entries.filter((e) => matches(e, f)).length;
    const list = folders.map((f) => ({ ...f, n: count(f.folder), kids: [] })).filter((f) => f.n);
    const byKey = new Map(list.map((f) => [f.folder, f]));
    const roots = [];
    for (const f of list) (byKey.get(f.folder.slice(0, f.folder.lastIndexOf('/'))) || { kids: roots }).kids.push(f);
    const pick = (label, n, f) => h('li', {}, h('button', { onclick: () => choose(f) }, h('span', {}, label), h('span', { class: 'badge' }, n)));
    const draw = (f, depth) => {
      if (!f.kids.length) return h('ul', { class: 'sheet-list' }, pick(f.title, f.n, f.folder));
      return foldable(h('details', { class: `folder depth-${Math.min(depth, 3)}` },
        h('summary', {}, h('span', { class: 'ftitle' }, f.title), h('span', { class: 'finfo' }, `${f.n} ${f.n === 1 ? 'Vokabel' : 'Vokabeln'}`)),
        h('ul', { class: 'sheet-list' }, pick(depth ? 'Ganzes Kapitel' : 'Ganzes Lernfeld', f.n, f.folder)),
        f.kids.map((x) => draw(x, depth + 1))), `vokabeln:${cls.id}:${scope}:${f.folder}`);
    };
    const none = entries.filter((e) => !e.folder).length;
    picker.replaceChildren(
      h('p', {}, h('b', {}, 'Wähle ein Lernfeld oder Kapitel'), ' – oder suche oben nach einem Wort.'),
      h('div', { class: 'tree' }, underSubjects(h, cls, roots, (f) => [f.title, f.folder], (f) => draw(f, 0))),
      h('ul', { class: 'sheet-list' }, none ? pick('Ohne Kapitel', none, NONE) : null, pick('Alle anzeigen', entries.length, '')));
  };

  const empty = h('p', { class: 'muted small', hidden: true }, teacherList
    ? (d.teacher
      ? 'Noch keine Vokabeln der Lehrkraft. Lege eine Datei mit „Vokabeln“ oder „Wortspeicher“ im Namen in den Kapitelordner im Material-Repo (CSV oder Excel, Spalten: Begriff; Bedeutung; Englisch; Ukrainisch; Türkisch; Sonstiges).'
      : 'Hier gibt es (noch) keine Vokabeln der Lehrkraft.')
    : 'Keine Einträge.');

  function render(force = false) {
    const key = (e) => (sort.f === 'folder' ? folderPath(e.folder) : e[sort.f]);
    const cmp = (a, b) => (sort.f ? String(key(a) || '').localeCompare(String(key(b) || ''), 'de', { sensitivity: 'base', numeric: true }) * sort.dir : 0);
    const list = entries
      .filter((e) => (inFolder(e) || (folder === null && filter)) && (!filter || FIELDS.some((f) => (e[f] || '').toLowerCase().includes(filter))))
      .map((e, i) => [e, i]).sort(([a, i], [b, j]) => cmp(a, b) || i - j).map(([e]) => e);
    const keep = new Set(list.map((e) => e.id));
    for (const [id, r] of rows) if (!entries.some((e) => e.id === id)) { r.tr.remove(); rows.delete(id); }
    const editing = tbody.contains(document.activeElement);
    const trs = list.map((e) => rowFor(e).tr);
    if (!editing || force) tbody.replaceChildren(...trs);
    else {
      for (const tr of trs) if (!tr.isConnected) tbody.append(tr);
      for (const [id, r] of rows) if (!keep.has(id)) r.tr.remove();
    }
    table.hidden = !list.length;
    if (table.parentElement) table.parentElement.hidden = !list.length; // vor dem Messen sichtbar machen
    if (tbody.isConnected) autosizeAll(tbody.querySelectorAll('textarea'));
    countEl.textContent = `${entries.length} Einträge${folder !== '' || filter ? ` · ${list.length} angezeigt` : ''}`;
    const start = folder === null && !filter && entries.length > 0;
    picker.hidden = !start;
    if (start) renderPicker();
    empty.hidden = list.length > 0 || start;
    renderSel();
  }

  // ---------- Neuer Eintrag ----------
  const fresh = {};
  const addRow = h('div', { class: 'vadd' + (folders.length ? ' withfolder' : '') },
    FIELDS.map((f) => {
      const inp = h('input', { placeholder: f === 'term' ? 'Begriff / Abk.' : L[f], lang: LANG[f] || null, 'aria-label': `Neu: ${L[f]}` });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      fresh[f] = inp;
      return inp;
    }),
    folders.length ? (freshFolder = h('select', { 'aria-label': 'Neu: Lernfeld / Kapitel', title: 'Lernfeld / Kapitel' }, folderOptions('', 'Kapitel …'))) : null,
    h('button', { class: 'primary', onclick: () => add() }, '+ Eintragen'));
  // Neues soll sichtbar sein: noch nichts gewählt → dorthin springen, wo der Eintrag liegt
  function showNew(f) {
    if (folder !== null) return;
    folder = f || NONE;
    folderSel.value = folder;
  }
  async function add() {
    const body = { classId: cls.id, scope, folder: freshFolder?.value || '', ...Object.fromEntries(FIELDS.map((f) => [f, fresh[f].value])) };
    if (!FIELDS.some((f) => fresh[f].value.trim())) return fresh.term.focus();
    try {
      await api('/vokabeln', { body });
      for (const f of FIELDS) fresh[f].value = '';
      fresh.term.focus();
      showNew(body.folder);
      await refresh(true);
    } catch (x) { toast(x.message, true); }
  }

  const paste = h('textarea', { rows: 4, placeholder: `Mehrere Zeilen auf einmal (z. B. aus Excel kopiert): Spalten durch Tab oder ; getrennt in der Reihenfolge\n${FIELDS.map((f) => L[f]).join(' ; ')}` });
  const importBox = h('details', { class: 'vimport' }, h('summary', {}, 'Liste einfügen'), paste,
    h('button', { onclick: async () => {
      if (!paste.value.trim()) return;
      try {
        const r = await api('/vokabeln', { body: { classId: cls.id, scope, folder: freshFolder?.value || '', text: paste.value } });
        paste.value = '';
        toast(`${r.ids.length} Einträge übernommen.`);
        showNew(freshFolder?.value || '');
        await refresh(true);
      } catch (x) { toast(x.message, true); }
    } }, 'Übernehmen'));

  // ---------- Aktionen ----------
  async function copyTo(ids, to) {
    try {
      const r = await api('/vokabeln/kopie', { body: { ids, to } });
      toast(r.copied ? `${r.copied} ${r.copied === 1 ? 'Eintrag' : 'Einträge'} ${to === 'ich' ? 'in deine Liste' : 'in die Klassenliste'} übernommen.` : 'Schon vorhanden – nichts übernommen.');
      selected.clear();
      render();
    } catch (x) { toast(x.message, true); }
  }

  function makeCards(ids) {
    const dlg = h('dialog', { class: 'vdlg' });
    const name = { lehrkraft: 'Vokabeln', klasse: `Vokabeln ${cls.name}`, ich: 'Meine Vokabeln' }[scope];
    const title = h('input', { value: folder ? `${name} ${folderName()}` : name, maxlength: 80 });
    const count = ids ? ids.length : entries.filter(inFolder).length;
    const backs = FIELDS.filter((f) => f !== 'term').map((f) => h('label', {}, h('input', { type: 'checkbox', value: f, ...(f === 'meaning' ? { checked: '' } : {}) }), ' ', L[f]));
    dlg.append(
      h('h3', {}, '🃏 Lernkarten aus Vokabeln'),
      h('p', { class: 'muted small' }, `${count} Einträge${!ids && folder ? ` aus ${folder === NONE ? 'Einträgen ohne Kapitel' : folderPath(folder)}` : ''} · Vorderseite: Abkürzung / Begriff`),
      h('label', {}, 'Name des Stapels', title),
      h('div', { class: 'muted small', style: 'margin-top:.6rem' }, 'Auf die Rückseite:'),
      h('div', { class: 'vbacks' }, backs),
      h('div', { class: 'row', style: 'margin-top:1rem;justify-content:flex-end' },
        h('button', { onclick: () => dlg.close() }, 'Abbrechen'),
        h('button', { class: 'primary', onclick: async () => {
          const back = backs.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
          try {
            const r = await api('/vokabeln/lernkarten', { body: { classId: cls.id, scope, ordner: folder || '', ids, back, title: title.value } });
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
  }, shared ? 4000 : teacherList ? 60000 : 15000);

  const info = {
    lehrkraft: 'Vokabeln aus dem Material der Lehrkraft, nach Lernfeld und Kapitel geordnet. Übernimm Einträge mit „→ 🔒“ in deine Liste oder mit „→ 👥“ in die Klassenliste.',
    klasse: 'Gemeinsame Liste der Klasse: alle können eintragen und verbessern, Änderungen erscheinen bei allen nach wenigen Sekunden. Löschen kann, wer den Eintrag angelegt hat, und die Lehrkraft.',
    ich: 'Deine persönliche Liste – nur du siehst sie.',
  }[scope];
  wrap.append(
    h('div', { class: 'row vhead' }, scopeBtns, countEl),
    h('p', { class: 'muted small' }, info),
    d.archived ? h('div', { class: 'banner info' }, 'Archiv – nur lesen.') : teacherList ? '' : h('div', {}, addRow, importBox),
    tools, selBar, picker,
    h('div', { class: 'vscroll', hidden: entries.length > 0 }, table),
    empty);
  render(true);
  return wrap;
}
