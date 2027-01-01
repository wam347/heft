// Reiter „Themen“: Tabelle Thema × Fach/Lernfeld zum Ankreuzen, mit Vorschau vor dem Speichern.
// Noch nicht gespeicherte Kreuze bleiben erhalten, solange die App läuft (z. B. beim Wechsel in einen anderen Reiter).
import { uploadUi } from './upload-ui.js';

const drafts = new Map(); // Klasse → Map(src → Spalten-id | null | 'erben')
const numDrafts = new Map(); // Klasse → Map(src → Nummer, '' = wie im Material)
const opened = new Set(); // beim Start der App ist alles zugeklappt, Geöffnetes bleibt offen (wie in folds.js)
const lf = (s) => /^(?:\d+[\s_.-]+)?LF\s*(\d+)/i.exec(s)?.[1];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export async function themenView(cls, { h, api, toast }, reload) {
  let data = await api(`/classes/${cls.id}/themen`);
  if (!drafts.has(cls.id)) drafts.set(cls.id, new Map());
  const draft = drafts.get(cls.id);
  if (!numDrafts.has(cls.id)) numDrafts.set(cls.id, new Map());
  const nums = numDrafts.get(cls.id);
  const table = h('table', { class: 'topics' });
  const alle = h('a', { class: 'btn', hidden: true, href: `/api/classes/${cls.id}/hochgeladen.zip`, title: 'Alle im Browser hochgeladenen Dateien deiner Fächer als ZIP, in Ordnern wie im Material' }, '⬇ Hochgeladene Originale');
  const bar = h('div', { class: 'card topics-save', hidden: true, 'aria-live': 'polite' });
  const form = h('div');
  // Nach dem Hochladen: Tabelle neu laden, Ungespeichertes bleibt; das Thema steht danach offen
  const hoch = uploadUi(cls, { h, api, toast }, async (src, group) => {
    if (src) opened.add(`${cls.id}:${src}`).add(`${cls.id}:${group}`);
    data = await api(`/classes/${cls.id}/themen`);
    render();
  });
  const topics = () => data.groups.flatMap((g) => g.topics);

  const topicPick = (t) => (draft.has(t.src) ? draft.get(t.src) : t.pick);
  const filePick = (f) => (draft.has(f.src) ? draft.get(f.src) : f.pick);
  const fileCol = (t, f) => (filePick(f) === 'erben' ? topicPick(t) : filePick(f));
  const set = (item, saved, value) => (value === saved ? draft.delete(item.src) : draft.set(item.src, value));
  const setTopic = (t, value) => {
    set(t, t.pick, value);
    for (const f of t.files) set(f, f.pick, 'erben');
  };
  const setFile = (t, f, value) => set(f, f.pick, value === topicPick(t) ? 'erben' : value);
  // Eigene Nummer der Klasse; leer = beim Blatt wie das Thema, sonst wie im Material
  const numOf = (x) => (nums.has(x.src) ? nums.get(x.src) : x.nummer || '');
  const setNum = (x, value) => (value === (x.nummer || '') ? nums.delete(x.src) : nums.set(x.src, value));
  // x: Blatt oder Ordner im Thema; der innerste Ordner mit eigener Nummer zählt (wie labeler in src/themen.js)
  const inherited = (t, x) => {
    const no = x.no || '';
    for (const src of [...x.in].reverse()) {
      const d = src === t.src ? t : t.ordner.find((o) => o.src === src);
      const own = d && numOf(d);
      if (own && d.basis && no.startsWith(d.basis) && /^(\.|[a-z]?$)/.test(no.slice(d.basis.length))) return own + no.slice(d.basis.length);
    }
    return no;
  };
  // Blätter eines Themas oder Ordners in der jetzigen Reihenfolge durchzählen: 4.3.1, 4.3.2 … Gleiche Nummer bleibt gleich (Blatt und Präsentation)
  const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
  const numberAll = (t, d) => {
    const base = numOf(d) || (d === t ? t.no : inherited(t, d));
    const now = (f) => numOf(f) || inherited(t, f);
    const list = t.files.filter((f) => f.in.at(-1) === d.src && now(f)).sort((a, b) => collator.compare(now(a), now(b)) || collator.compare(a.title, b.title));
    const seen = new Map();
    for (const f of list) if (!seen.has(now(f))) seen.set(now(f), `${base}.${seen.size + 1}`);
    const next = list.map((f) => [f, seen.get(now(f))]);
    for (const [f, no] of next) { setNum(f, ''); if (inherited(t, f) !== no) setNum(f, no); }
    changedNow();
  };
  const countButton = (t, d, locked) => {
    const base = numOf(d) || (d === t ? t.no : inherited(t, d)) || '';
    if (data.readOnly || locked || !/^\d{1,3}(\.\d{1,3})+$/.test(base) || !t.files.some((f) => f.in.at(-1) === d.src && f.no)) return null;
    return h('button', { class: 'count', title: `Blätter in dieser Reihenfolge durchzählen: ${base}.1, ${base}.2 …`, onclick: () => numberAll(t, d) }, `${base}.1, .2 …`);
  };
  const numInput = (x, title, placeholder, locked) => h('input', {
    class: 'num', value: numOf(x), placeholder: placeholder || 'Nr.', maxlength: 12, 'data-key': `nr|${x.src}`, disabled: data.readOnly || !!locked,
    'aria-label': `Nummer in dieser Klasse: ${title}`, title: 'Nummer in dieser Klasse. Leer: es gilt die graue Nummer.',
    onchange: (e) => { setNum(x, e.target.value.replace(/\s+/g, '').toLowerCase()); changedNow(); },
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
  });
  const plain = (x) => (x.no ? x.title.replace(new RegExp(`^${x.no.replace(/\./g, '\\.')}\\s+`, 'i'), '') : x.title);
  // an | teil | '' für eine Spalte
  const state = (t, col) => {
    if (!t.files.length) return topicPick(t) === col ? 'an' : '';
    const n = t.files.filter((f) => fileCol(t, f) === col).length;
    return n === 0 ? '' : n === t.files.length ? 'an' : 'teil';
  };
  // Einträge, die es im Material nicht mehr gibt, nicht mitschleppen
  const valid = new Set(topics().flatMap((t) => [t.src, ...t.ordner.map((d) => d.src), ...t.files.map((f) => f.src)]));
  for (const m of [draft, nums]) for (const k of [...m.keys()]) if (!valid.has(k)) m.delete(k);

  const box = (key, st, label, onclick, locked) =>
    h('td', {}, h('button', { class: `tick ${st}`, role: 'checkbox', 'data-key': key, 'aria-checked': st === 'an' ? 'true' : st === 'teil' ? 'mixed' : 'false', 'aria-label': label, disabled: data.readOnly || !!locked, title: locked ? `Schon angekreuzt in „${locked.title}“` : null, onclick },
      h('i', {}, st === 'an' ? '✓' : st === 'teil' ? '–' : '')));
  const arrow = (open, label, onclick) => h('button', { class: 'arrow', 'aria-expanded': String(open), onclick }, h('span', { 'aria-hidden': 'true' }, open ? '▾' : '▸'), label);

  function render() {
    alle.hidden = !topics().some((t) => t.weitere.length || t.files.some((f) => f.upload));
    const focus = document.activeElement?.dataset?.key;
    // Lehrkräfte ohne Leitung: nur die Spalten ihrer Fächer
    const cols = data.columns.filter((c) => c.eigen);
    const other = (id) => data.columns.find((c) => c.id === id && !c.eigen);
    const anyFach = cols.some((c) => c.fach);
    const soft = (s) => s.replace(/\//g, '/\u200b'); // Umbruch nach „/“
    const colHead = (c, span) => h('th', { scope: 'col', rowspan: span, class: c.fach ? 'sub' : null },
      data.readOnly || !data.leitung ? soft(c.title) : h('button', { title: 'Spalte bearbeiten', onclick: () => columnForm(c) }, soft(c.title)));
    const top = [];
    for (let i = 0; i < cols.length; ) {
      if (!cols[i].fach) { top.push(colHead(cols[i], anyFach ? 2 : 1)); i++; continue; }
      let n = 1;
      while (cols[i + n]?.fach === cols[i].fach) n++;
      top.push(h('th', { scope: 'colgroup', colspan: n }, cols[i].fach));
      i += n;
    }
    const rows = [];
    for (const g of data.groups) {
      const chosen = g.topics.filter((t) => data.columns.some((c) => state(t, c.id)));
      const fresh = g.topics.filter((t) => t.neu).length;
      const key = `${cls.id}:${g.key}`;
      const open = opened.has(key);
      rows.push(h('tr', { class: 'grp' }, h('th', { colspan: cols.length + 1 }, arrow(open, h('span', {}, g.title, h('small', {}, `liegt in ${g.dir} · ${g.topics.length ? `${chosen.length} von ${plural(g.topics.length, 'Thema', 'Themen')} angekreuzt` : 'noch keine Themen'}`), fresh ? h('span', { class: 'badge neu' }, `${fresh} neu`) : null), () => {
        open ? opened.delete(key) : opened.add(key);
        render();
      }))));
      if (!open) continue;
      for (const t of g.topics) {
        const tKey = `${cls.id}:${t.src}`;
        const tOpen = opened.has(tKey);
        const was = t.files.length ? t.files.map((f) => (f.pick === 'erben' ? t.pick : f.pick)) : [t.pick];
        const is = t.files.length ? t.files.map((f) => fileCol(t, f)) : [topicPick(t)];
        const changed = was.some((x, i) => x !== is[i]);
        const cl = !changed ? '' : is.every((x) => x === null) ? 'del' : 'add';
        const sheets = t.files.filter((f) => !f.download).length;
        const taken = is.map(other).find(Boolean);
        const info = [sheets ? plural(sheets, 'Blatt', 'Blätter') : null, t.files.length > sheets ? plural(t.files.length - sheets, 'Datei', 'Dateien') : null].filter(Boolean).join(', ');
        // Leitungen können auch Themen ohne Kreuz schon nummerieren
        const num = t.benannt && (data.leitung || is.some((x) => x !== null));
        const name = h('span', {}, num ? plain(t) : t.title, h('small', {}, info), t.unter ? h('small', {}, `aus ${t.unter}`) : null, t.neu ? h('span', { class: 'badge neu' }, 'neu') : null, taken ? h('small', {}, `in „${taken.title}“`) : null);
        rows.push(h('tr', { class: cl }, h('th', { scope: 'row' }, h('div', { class: 'withnum' }, num ? numInput(t, t.title, t.no, taken) : null,
          t.files.length || t.hoch || t.weitere.length ? arrow(tOpen, name, () => { tOpen ? opened.delete(tKey) : opened.add(tKey); render(); }) : h('span', { class: 'arrow' }, name), tOpen ? countButton(t, t, taken) : null)),
          cols.map((c) => { const st = state(t, c.id); return box(`${t.src}|${c.id}`, st, `${t.title}: ${c.title}`, () => { setTopic(t, st === 'an' ? null : c.id); changedNow(); }, taken); })));
        if (!tOpen) continue;
        const fileRow = (f) => {
          const field = data.leitung || fileCol(t, f) !== null;
          const lock = other(fileCol(t, f));
          rows.push(h('tr', { class: `file in${f.in.length}` }, h('th', { scope: 'row' }, h('div', { class: 'withnum' }, field ? numInput(f, f.title, inherited(t, f), lock) : null, h('span', {}, field ? plain(f) : f.title, f.download ? h('small', {}, 'Download') : null, f.upload ? hoch.info(f.upload) : null), f.upload ? hoch.knoepfe(f.upload) : null)),
            cols.map((c) => { const on = fileCol(t, f) === c.id; return box(`${f.src}|${c.id}`, on ? 'an' : '', `${f.title}: ${c.title}`, () => { setFile(t, f, on ? null : c.id); changedNow(); }, lock); })));
        };
        // Erst die Blätter direkt im Thema, dann Ordner für Ordner
        const level = (src, files) => files.filter((f) => (f.in.at(-1) || t.src) === src).forEach(fileRow);
        level(t.src, t.files);
        const sub = (parent) => {
          for (const d of t.ordner.filter((o) => o.in.at(-1) === parent)) {
            const inIt = t.files.filter((f) => f.in.includes(d.src));
            const lock = inIt.map((f) => other(fileCol(t, f))).find(Boolean);
            const field = data.leitung || inIt.some((f) => fileCol(t, f) !== null);
            rows.push(h('tr', { class: `file sub in${d.in.length}` }, h('th', { scope: 'row' }, h('div', { class: 'withnum' }, field ? numInput(d, d.title, inherited(t, d), lock) : null, h('span', {}, field ? plain(d) : d.title, h('small', {}, 'Ordner')), countButton(t, d, lock))),
              cols.map((c) => {
                const n = inIt.filter((f) => fileCol(t, f) === c.id).length;
                const st = n === 0 ? '' : n === inIt.length ? 'an' : 'teil';
                return box(`${d.src}|${c.id}`, st, `${d.title}: ${c.title}`, () => { for (const f of inIt) setFile(t, f, st === 'an' ? null : c.id); changedNow(); }, lock);
              })));
            level(d.src, t.files);
            sub(d.src);
          }
        };
        sub(t.src);
        for (const u of t.weitere) rows.push(h('tr', { class: 'file in1' }, h('th', { scope: 'row', colspan: cols.length + 1 }, h('div', { class: 'withnum' }, h('span', {}, u.name, hoch.info(u)), hoch.knoepfe(u)))));
        if (t.hoch) rows.push(h('tr', { class: 'file in1' }, h('th', { colspan: cols.length + 1 }, h('button', { class: 'hoch', onclick: () => hoch.dialog(g, t) }, '⬆ Datei hochladen'))));
      }
      if (g.hoch) rows.push(h('tr', {}, h('th', { colspan: cols.length + 1 }, h('button', { class: 'hoch', onclick: () => hoch.dialog(g, null) }, '⬆ Neues Thema hochladen'))));
    }
    table.replaceChildren(
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', rowspan: anyFach ? 2 : 1, class: 'first' }, 'Thema'), top), anyFach ? h('tr', {}, cols.filter((c) => c.fach).map((c) => colHead(c, 1))) : null),
      h('tbody', {}, rows));
    if (focus) table.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }

  // ---------- Vorschau und Speichern ----------
  let timer;
  let asked = 0;
  function changedNow() {
    render();
    clearTimeout(timer);
    timer = setTimeout(preview, 250);
  }
  const changes = () => Object.fromEntries(draft);
  async function preview() {
    const no = ++asked;
    if (!draft.size && !nums.size) { bar.hidden = true; return; }
    let p;
    try { p = await api(`/classes/${cls.id}/themen/vorschau`, { body: { changes: changes(), nummern: Object.fromEntries(nums) } }); }
    catch (x) { toast(x.message, true); return; }
    if (no !== asked) return;
    const line = (a) => {
      const n = a.blaetter ? plural(a.blaetter, 'Blatt', 'Blätter') : 'nur Zusatzdateien';
      const who = plural(a.bearbeitet, 'Schüler hat', 'Schüler haben');
      if (a.art === 'nummer') return [h('b', {}, `${a.thema}: `), a.nach ? `Nummer ${a.nach}${a.von ? ` statt ${a.von}` : ''}.` : 'ohne Nummer.'];
      if (a.art === 'dazu') return [h('b', {}, `${a.thema} kommt dazu: `), `${n} für ${plural(p.students, 'Schüler', 'Schüler')} in „${a.nach}“.`];
      if (a.art === 'wechsel') return [h('b', {}, `${a.thema} wechselt: `), `${n} nach „${a.nach}“. Abgaben und Punkte wandern mit.`];
      return [h('b', {}, `${a.thema} fällt weg: `), `${n}. `, a.bearbeitet ? `${who} schon daran gearbeitet und ${a.bearbeitet === 1 ? 'behält' : 'behalten'} die bearbeiteten Blätter und Punkte.` : 'Noch niemand hat daran gearbeitet.'];
    };
    const save = h('button', { class: 'primary', onclick: async () => {
      save.disabled = drop.disabled = true;
      save.textContent = 'Speichere …';
      try {
        const r = await api(`/classes/${cls.id}/themen`, { method: 'PUT', body: { changes: changes(), nummern: Object.fromEntries(nums) } });
        draft.clear();
        nums.clear();
        toast(!r.fertig ? 'Gespeichert. Die Blätter werden noch verteilt.' : r.fehler ? 'Gespeichert. Beim Abgleich gab es Fehler, siehe Protokoll unten.' : 'Gespeichert und verteilt.', !!r.fehler);
        reload();
      } catch (x) {
        toast(x.message, true);
        save.disabled = drop.disabled = false;
        save.textContent = 'Speichern';
      }
    } }, 'Speichern');
    const drop = h('button', { onclick: () => { draft.clear(); nums.clear(); bar.hidden = true; asked++; render(); } }, 'Verwerfen');
    bar.replaceChildren(h('div', {}, h('b', {}, `Noch nicht gespeichert: ${plural(p.aenderungen.length, 'Änderung', 'Änderungen')}`), h('ul', {}, (p.doppelt || []).map((d) => h('li', {}, h('b', {}, `Achtung, ${d.nummer} gibt es doppelt: `), `${d.themen.join(' und ')}.`)), p.aenderungen.map((a) => h('li', {}, line(a))))), h('div', { class: 'row' }, drop, save));
    bar.hidden = false;
  }

  // ---------- Spalten ----------
  const refresh = async () => { data = await api(`/classes/${cls.id}/themen`); render(); };
  function columnForm(col = null) {
    const title = h('input', { value: col?.title || '', placeholder: 'z. B. Mathematik oder LF5 …', required: true, maxlength: 80 });
    const fach = h('input', { value: col?.fach || '', placeholder: 'z. B. Anwendungsentwicklung', maxlength: 80 });
    const close = () => form.replaceChildren();
    const act = async (fn, msg) => { try { await fn(); close(); toast(msg); await refresh(); } catch (x) { toast(x.message, true); } };
    const field = (label, inp) => h('label', { style: 'flex:1;min-width:14rem' }, label, inp);
    form.replaceChildren(h('form', { class: 'card topics-form', onsubmit: (e) => {
      e.preventDefault();
      act(() => api(`/classes/${cls.id}/themen/spalten${col ? `/${col.id}` : ''}`, { method: col ? 'PUT' : 'POST', body: { title: title.value, fach: fach.value } }), 'Spalte gespeichert.');
    } },
    h('div', { class: 'row', style: 'align-items:flex-end' }, field('Fach oder Lernfeld', title), field('Überschrift darüber (kann leer bleiben)', fach),
      h('button', { class: 'primary' }, 'Speichern'), h('button', { type: 'button', onclick: close }, 'Abbrechen'),
      col?.custom && !col.used ? h('button', { type: 'button', class: 'danger', onclick: () => act(() => api(`/classes/${cls.id}/themen/spalten/${col.id}`, { method: 'DELETE' }), 'Spalte gelöscht.') }, 'Löschen') : null)));
    title.focus();
  }

  // ---------- Kreuze einer anderen Klasse ----------
  async function takeOver(id) {
    const from = await api(`/classes/${id}/themen`);
    const map = new Map();
    const find = (c) => data.columns.find((x) => x.folder === c.folder) || data.columns.find((x) => x.title === c.title) || (lf(c.folder) && data.columns.find((x) => lf(x.folder) === lf(c.folder)));
    const used = new Set(from.groups.flatMap((g) => g.topics).flatMap((t) => [t.pick, ...t.files.map((f) => f.pick)]));
    for (const c of from.columns.filter((x) => used.has(x.id))) {
      if (!find(c)) {
        await api(`/classes/${cls.id}/themen/spalten`, { body: { title: c.title, fach: c.fach } });
        data = await api(`/classes/${cls.id}/themen`);
      }
      map.set(c.id, find(c).id);
    }
    const other = new Map(from.groups.flatMap((g) => g.topics).map((t) => [t.src, t]));
    const conv = (v) => (typeof v === 'number' ? map.get(v) : v);
    for (const t of topics()) {
      const o = other.get(t.src);
      if (!o) continue;
      set(t, t.pick, conv(o.pick));
      setNum(t, o.nummer || '');
      for (const d of t.ordner) setNum(d, o.ordner.find((x) => x.src === d.src)?.nummer || '');
      for (const f of t.files) {
        const from = o.files.find((x) => x.src === f.src);
        set(f, f.pick, conv(from?.pick ?? null));
        setNum(f, from?.nummer || '');
      }
    }
    changedNow();
    if (!draft.size && !nums.size) toast('Kreuze und Nummern sind schon gleich.');
  }
  const pick = h('select', { 'aria-label': 'Kreuze übernehmen von einer anderen Klasse', onchange: async () => {
    const id = pick.value;
    pick.value = '';
    try { await takeOver(id); } catch (x) { toast(x.message, true); }
  } }, h('option', { value: '' }, 'Kreuze übernehmen von …'), data.others.map((c) => h('option', { value: c.id }, c.name)));

  const waiting = data.groups.filter((g) => g.own).flatMap((g) => g.topics).filter((t) => t.neu).length;
  render();
  if (draft.size || nums.size) preview();
  return h('div', {},
    h('div', { class: 'row', style: 'margin-bottom:.75rem' },
      h('p', { class: 'muted', style: 'flex:1;min-width:16rem;margin:0' }, 'Ein Kreuz gibt der Klasse das Thema mit Blättern, Lernkarten, Vokabeln und Aufträgen. Themen ohne Kreuz bekommt sie nicht. Über den Pfeil lassen sich einzelne Blätter weglassen. Im Feld vor dem Namen steht die Nummer für diese Klasse, grau ist die aus dem Material. Danach richtet sich auch die Reihenfolge.'),
      data.others.length && !data.readOnly ? pick : null,
      alle,
      data.readOnly || !data.leitung ? null : h('button', { onclick: () => columnForm() }, '+ Fach oder Lernfeld')),
    waiting && !data.readOnly ? h('div', { class: 'banner info', style: 'margin-bottom:.75rem;border-radius:6px' }, `${plural(waiting, 'neues Thema wartet', 'neue Themen warten')} auf dein Kreuz. `,
      h('button', { onclick: async () => { try { await api(`/classes/${cls.id}/themen`, { method: 'PUT', body: { changes: {} } }); reload(); } catch (x) { toast(x.message, true); } } }, 'Als gesehen markieren')) : null,
    form,
    !data.columns.some((c) => c.eigen) ? h('p', { class: 'muted' }, 'Du bist in dieser Klasse noch für kein Fach eingetragen. Das macht die Klassenleitung unter „Mitglieder“.')
      : data.groups.length ? h('div', { class: 'matrix-wrap topics-wrap' }, table) : h('p', { class: 'muted' }, 'Im Material liegen noch keine Themen.'),
    bar);
}
