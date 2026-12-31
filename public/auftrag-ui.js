// Aufträge: Reiter mit Ordnerbaum, Start und Übersicht (Lehrkraft), Gruppenansicht mit sechs Phasen (Schüler), Leiste
import { foldable, underSubjects } from './folds.js';
import { beamer } from './classroom-ui.js';
import { groupChat } from './chat-ui.js';
import { oeffneDatei } from './datei-ui.js';

const deDate = (d) => String(d).split('-').reverse().join('.');
const ICON = ['🎫', '📖', '💡', '🔧', '✅', '📝'];
const put = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));

// ---------- Leiste auf allen Seiten ----------
export function renderJobPill(ctx, jobs) {
  const { h } = ctx;
  let el = document.getElementById('job-pill');
  const mine = jobs.filter((j) => j && !j.teacher && j.groupId && location.hash.split('/').slice(0, 3).join('/') !== `#/auftrag/${j.groupId}`);
  if (!mine.length) return el?.remove();
  if (!el) {
    el = h('div', { id: 'job-pill' });
    document.body.append(el);
  }
  put(el, mine.map((j) => h('a', { href: `#/auftrag/${j.groupId}${j.chat ? '/chat' : ''}` },
    h('span', {}, ICON[j.phase]), h('b', {}, j.phase === 0 ? `Neues Ticket${j.von ? ` von ${j.von}` : ''}` : `${j.phase + 1}. ${j.phaseName}`), h('span', { class: 'lbl' }, `${j.groupName} · öffnen`), j.chat ? h('span', { class: 'cbadge', 'aria-label': `${j.chat} neue Nachrichten im Gruppen-Chat` }, `💬 ${j.chat}`) : null)));
}

// ---------- Ordnerbaum wie im Lernportfolio (LF › Kapitel › Auftrag) ----------
// items: [{ folders: [{ key, title }], node }]; beim Start der App zugeklappt
function jobTree(h, cls, items) {
  const root = { children: new Map(), items: [] };
  for (const it of items) {
    let n = root;
    for (const f of it.folders || []) {
      if (!n.children.has(f.key)) n.children.set(f.key, { ...f, children: new Map(), items: [] });
      n = n.children.get(f.key);
    }
    n.items.push(it);
  }
  const cmp = (a, b) => a.title.localeCompare(b.title, 'de', { numeric: true, sensitivity: 'base' });
  const count = (n) => n.items.length + [...n.children.values()].reduce((s, c) => s + count(c), 0);
  const list = (n) => (n.items.length ? h('ul', { class: 'sheet-list' }, n.items.map((i) => i.node)) : null);
  const draw = (n, depth) => {
    const key = `heft-auftraege:${cls.id}:${n.key}`;
    const c = count(n);
    const d = h('details', { class: `folder depth-${Math.min(depth, 3)}` }, h('summary', {}, h('span', { class: 'ftitle' }, n.title), h('span', { class: 'finfo' }, `${c} ${c === 1 ? 'Eintrag' : 'Einträge'}`)),
      list(n), [...n.children.values()].sort(cmp).map((x) => draw(x, depth + 1)));
    return foldable(d, key);
  };
  return h('div', { class: 'tree' }, list(root), underSubjects(h, cls, [...root.children.values()].sort(cmp), (n) => [n.title, n.key], (n) => draw(n, 0)));
}

// ---------- Reiter „Aufträge“ ----------
export async function jobsView(cls, ctx, teacher) {
  const { h, api } = ctx;
  if (teacher) return h('div', { class: 'tools' }, await jobCard(cls, ctx));
  const wrap = h('div');
  const load = async () => {
    const { mine = [] } = await api(`/classes/${cls.id}/auftraege`);
    const row = (j) => h('li', {},
      h('div', { class: 'title' }, h('a', { href: `#/auftrag/${j.groupId}` }, '🎫 ', j.title), h('div', { class: 'muted small' }, `${deDate(j.day)} · ${j.groupName}`)),
      j.makeup ? h('span', { class: 'badge begonnen' }, 'allein bearbeiten') : j.done ? h('span', { class: 'badge korrigiert' }, 'abgeschlossen') : h('span', { class: 'badge begonnen' }, `läuft: ${j.phaseName}`));
    const now = mine.filter((j) => !j.done && !j.makeup);
    put(wrap,
      now.map((j) => h('a', { class: 'jnow', href: `#/auftrag/${j.groupId}` }, h('span', {}, ICON[j.phase]), h('b', {}, `Jetzt dran: ${j.title}`), h('span', {}, `${j.groupName} · ${j.phase + 1}. ${j.phaseName}`))),
      mine.length ? jobTree(h, cls, mine.map((j) => ({ folders: j.folders, node: row(j) }))) : h('p', { class: 'muted' }, 'Noch keine Aufträge. Wenn deine Lehrkraft einen Auftrag startet, bekommst du hier dein Ticket.'));
  };
  await load();
  const onMsg = (e) => {
    if (!wrap.isConnected) return window.removeEventListener('heft-classroom', onMsg);
    if (e.detail === cls.id) load().catch(() => {});
  };
  window.addEventListener('heft-classroom', onMsg);
  return wrap;
}

// ---------- Ticket ----------
function ticketCard(h, t, day) {
  return h('div', { class: 'ticket' },
    h('div', { class: 'thead' }, h('span', { class: 'tno' }, `🎫 ${t.name}`), h('span', { class: 'spacer' }), day ? h('span', { class: 'small' }, deDate(day)) : null),
    t.von ? h('div', { class: 'tfrom' }, 'Von: ', h('b', {}, t.von)) : null,
    t.betreff ? h('div', { class: 'tsub' }, t.betreff) : null,
    h('div', { class: 'ttext' }, t.text));
}
const linkRow = (h, links) => (links?.length ? h('div', { class: 'row' }, links.map((l) => h('a', { class: 'btn primary', href: l.url, target: '_blank', rel: 'noopener' }, `${l.name} öffnen ↗`))) : null);

// ---------- Gruppenansicht ----------
export async function viewJob(groupId, ctx) {
  const { h, api, toast, crumbs, $app, me } = ctx;
  let d = await api(`/auftrag-gruppen/${groupId}`);
  let shown = d.done || d.teacher ? (d.done ? 5 : d.phase) : d.phase;
  const inputs = new Map(); // key -> { el, note, timer, dirty, focus }
  const root = h('div', { class: 'jobview' });
  let alive = true;

  const save = async (key, end = false) => {
    const f = inputs.get(key);
    if (!f) return;
    clearTimeout(f.timer);
    if (!f.dirty && !end) return;
    const value = f.el.value;
    const changed = f.dirty;
    f.dirty = false;
    try {
      if (changed) {
        await api(`/auftrag-gruppen/${groupId}/feld`, { method: 'PUT', body: { key, value, ende: end } });
        d.values[key] = value;
        if (f.note && !f.dirty) f.note.textContent = '✓ gespeichert';
      } else await api(`/auftrag-gruppen/${groupId}/tippt`, { body: { key, ende: true } });
    } catch (x) {
      if (!changed) return;
      f.dirty = true;
      if (f.note) f.note.textContent = `⚠ nicht gespeichert: ${x.message}`;
      if (alive && document.contains(f.el)) f.timer = setTimeout(() => save(key), 4000);
    }
  };
  const flush = () => Promise.all([...inputs.keys()].map((k) => save(k, inputs.get(k).focus)));
  const setTyping = () => {
    for (const [key, f] of inputs) {
      const t = d.typing?.[key];
      const other = t && t.id !== me.id;
      f.el.disabled = !d.canEdit || !!other;
      f.wrap.classList.toggle('busy', !!other);
      if (other) f.note.textContent = `✎ ${t.name} schreibt …`;
      else if (/^✎/.test(f.note.textContent)) f.note.textContent = '';
    }
  };

  const fieldEl = (f) => {
    const value = d.values[f.key] || '';
    if (!d.canEdit) return h('div', { class: 'jfield' }, h('div', { class: 'jl' }, f.label), h('div', { class: 'jv' + (value ? '' : ' muted') }, value || 'noch leer'));
    if (f.options) {
      return h('div', { class: 'jfield' }, h('div', { class: 'jl' }, f.label), h('div', { class: 'row', role: 'group', 'aria-label': f.label }, f.options.map((o) => h('button', { class: 'opt' + (value === o ? ' on' : ''), 'aria-pressed': String(value === o), onclick: async () => {
        try {
          const v = d.values[f.key] === o ? '' : o;
          await api(`/auftrag-gruppen/${groupId}/feld`, { method: 'PUT', body: { key: f.key, value: v } });
          d.values[f.key] = v;
          await flush();
          render();
        } catch (x) { toast(x.message, true); }
      } }, o))));
    }
    const note = h('span', { class: 'muted small jnote', 'aria-live': 'polite' });
    const ta = h('textarea', { rows: 3, maxlength: 4000, placeholder: f.hint || '', 'aria-label': f.label }, value);
    const wrap = h('label', { class: 'jfield' }, h('div', { class: 'jl' }, f.label, note), ta);
    const st = { el: ta, note, wrap, dirty: false, focus: false, timer: null };
    let beat = null;
    const ping = () => api(`/auftrag-gruppen/${groupId}/tippt`, { body: { key: f.key } }).catch((x) => { if (!x.offline && st.focus) { note.textContent = `✎ ${x.message}`; refresh(); } });
    ta.addEventListener('focus', () => { st.focus = true; ping(); clearInterval(beat); beat = setInterval(() => (st.focus && document.contains(ta) ? ping() : clearInterval(beat)), 5000); });
    ta.addEventListener('blur', () => { st.focus = false; clearInterval(beat); save(f.key, true); });
    ta.addEventListener('input', () => { st.dirty = true; note.textContent = '…'; clearTimeout(st.timer); st.timer = setTimeout(() => save(f.key), 800); fit(ta); });
    inputs.set(f.key, st);
    return wrap;
  };
  const fit = (ta) => { ta.style.height = 'auto'; ta.style.height = `${Math.max(76, ta.scrollHeight + 2)}px`; };

  const content = (p) => {
    const ph = d.phases[p];
    const fields = d.fields.filter((f) => f.phase === p);
    const soll = fields.filter((f) => f.soll), rest = fields.filter((f) => !f.soll);
    // „{ticket}“ in der Ausführung = hier stehen die Aufgaben des eigenen Tickets, sonst am Ende
    const own = p === 3 ? d.ticket.aufgaben : [];
    const list = ph.aufgaben || [];
    const at = list.indexOf('{ticket}');
    const tasks = at < 0 ? [...list, ...own] : [...list.slice(0, at), ...own, ...list.slice(at + 1)];
    const out = [];
    if (tasks.length) out.push(h('ol', { class: 'jtasks' }, tasks.map((t) => h('li', {}, t))));
    const btns = [];
    if (p === 1 || p === 4) {
      if (d.sheet?.copyId) btns.push(h('a', { class: 'btn', href: `#/blatt/${d.sheet.copyId}` }, `📄 Mein Arbeitsblatt: ${d.sheet.title}`));
      else if (d.sheet && d.teacher) btns.push(h('a', { class: 'btn', href: `#/vorschau/${d.sheet.id}` }, `📄 Arbeitsblatt: ${d.sheet.title}`));
    }
    if (p >= 2 && p <= 5 && d.boardId) btns.push(h('a', { class: 'btn', href: `#/seite/${d.boardId}` }, '✏️ Gruppenseite: Skizzen und Fotos'));
    const links = [...(ph.links || []), ...(p === 3 ? d.ticket.links : [])];
    if (links.length || btns.length) out.push(h('div', { class: 'row jlinks' }, linkRow(h, links), btns));
    if (p === 4 && soll.length) out.push(h('h3', {}, 'Das will der Kunde. Ist es erfüllt?'), ...soll.map(fieldEl));
    if (p === 5) {
      const before = d.fields.filter((f) => f.phase >= 2 && f.phase < 5);
      out.push(h('details', { class: 'jsum' }, h('summary', {}, 'Das habt ihr schon aufgeschrieben (kommt automatisch in die Doku)'),
        before.map((f) => h('div', { class: 'jfield' }, h('div', { class: 'jl' }, f.label), h('div', { class: 'jv' + (d.values[f.key] ? '' : ' muted') }, d.values[f.key] || 'noch leer')))));
    }
    out.push(...rest.map(fieldEl));
    if (p === 5) out.push(h('div', { class: 'row', style: 'margin-top:1rem' }, h('button', { onclick: async () => { await flush(); oeffneDatei(`/api/auftrag-gruppen/${groupId}/doku.pdf`, { neuesFenster: true }); } }, '⤓ Dokumentation als PDF'), h('span', { class: 'muted small' }, 'Sie steht auch im Lernportfolio-PDF von jedem in der Gruppe.')));
    return out;
  };

  const render = () => {
    inputs.clear();
    shown = Math.min(shown, d.openUpTo);
    const p = shown;
    put(root,
      h('div', { class: 'jhead' }, h('h1', {}, d.title), h('div', { class: 'jteam' }, h('b', {}, d.name), d.members.map((m) => h('span', { class: 'mem' + (m.id === me.id ? ' me' : '') }, m.name, m.role ? h('small', {}, m.role) : null)))),
      d.makeup ? h('div', { class: 'banner info jban' }, 'Diesen Auftrag bearbeitest du allein in deinem Tempo. Alle Phasen sind offen.') : null,
      d.done && !d.makeup ? h('div', { class: 'banner info jban' }, 'Der Auftrag ist abgeschlossen. Du kannst alles noch lesen.') : null,
      d.lock ? h('div', { class: 'banner info jban' }, d.lock) : null,
      h('nav', { class: 'steps', 'aria-label': 'Phasen' }, d.phases.map((ph, i) => h('button', {
        class: 'step' + (i === p ? ' on' : '') + (i < d.phase || d.done ? ' past' : '') + (i === d.phase && !d.done && !d.makeup ? ' now' : ''), disabled: i > d.openUpTo, 'aria-current': i === p ? 'step' : null,
        onclick: async () => { await flush(); shown = i; render(); },
      }, h('span', { class: 'si' }, i > d.openUpTo ? '🔒' : ICON[i]), h('span', {}, `${i + 1}. ${ph.name}`)))),
      p === 0 ? ticketCard(h, d.ticket, d.day) : h('details', { class: 'tfold' }, h('summary', {}, `🎫 ${d.ticket.von ? `${d.ticket.von}: ` : ''}${d.ticket.betreff || d.ticket.name}`), ticketCard(h, d.ticket, d.day)),
      d.teacher && d.ticket.lehrer ? h('div', { class: 'tteacher' }, h('b', {}, 'Nur für dich: '), d.ticket.lehrer) : null,
      h('section', { class: 'card jphase' }, h('h2', {}, `${ICON[p]} ${p + 1}. ${d.phases[p].name}`),
        p === 0 ? h('p', {}, 'Lest das Ticket gemeinsam. Was ist das Problem? Was will der Kunde? Verteilt die Rollen.') : null,
        ...content(p)));
    for (const f of inputs.values()) fit(f.el);
    setTyping();
  };

  let busy = false, again = false;
  const refresh = async () => {
    if (!alive) return;
    if (busy) return void (again = true);
    busy = true;
    try {
      const n = await api(`/auftrag-gruppen/${groupId}`);
      if (!alive) return;
      const shape = (x) => JSON.stringify([x.phase, x.openUpTo, x.done, x.canEdit, x.members, x.lock, x.name]);
      const options = (x) => JSON.stringify(x.fields.filter((f) => f.options || f.phase !== shown).map((f) => x.values[f.key]));
      if (shape(n) !== shape(d)) {
        await flush();
        const moved = n.phase !== d.phase;
        d = await api(`/auftrag-gruppen/${groupId}`); // mit dem eben Gespeicherten
        if (!alive) return;
        if (moved && !d.teacher) { shown = d.phase; toast(`${ICON[shown]} Jetzt: ${d.phases[shown].name}`); }
        render();
      } else {
        const redraw = options(n) !== options(d) || (!n.canEdit && JSON.stringify(n.values) !== JSON.stringify(d.values));
        d = n;
        for (const [k, f] of inputs) if (!f.focus && !f.dirty && f.el.value !== (d.values[k] || '')) { f.el.value = d.values[k] || ''; fit(f.el); }
        if (redraw && ![...inputs.values()].some((f) => f.focus || f.dirty)) render();
        else setTyping();
      }
    } catch (x) {
      if (!x.offline && alive) { alive = false; chat?.stop(); put(root, h('div', { class: 'card' }, h('p', {}, x.message), h('a', { href: '#/' }, 'Zur Startseite'))); }
    } finally {
      busy = false;
      if (again) { again = false; refresh(); }
    }
  };
  const onMsg = (e) => { if (e.detail.type === 'auftrag' && e.detail.jobId === d.jobId && (!e.detail.groupId || e.detail.groupId === d.id)) refresh(); };
  window.addEventListener('heft-auftrag', onMsg);
  const iv = setInterval(refresh, 10000); // falls die Live-Verbindung fehlt; löst auch abgelaufene „schreibt gerade“
  crumbs({ label: d.class.name, href: `#/klasse/${d.class.id}/auftraege` }, { label: 'Auftrag', href: `#/auftrag/${d.id}` });
  const chat = d.makeup ? null : groupChat(d.id, ctx);
  put($app, root, chat?.el);
  render();
  document.getElementById('job-pill')?.remove();
  return async () => {
    alive = false;
    clearInterval(iv);
    window.removeEventListener('heft-auftrag', onMsg);
    chat?.stop();
    await flush();
  };
}

// ---------- Lehrkraft: vorbereiten, durchführen, nachsehen ----------
async function jobCard(cls, ctx) {
  const { h, api, toast } = ctx;
  const card = h('section', { class: 'box jobcard' });
  let data = await api(`/classes/${cls.id}/auftraege`);
  let detail = null; // früherer Auftrag, der gerade angesehen wird
  let draft = null; // { tpl, students, groups, repeats, pick }
  let withTimer = true;
  const openGroups = new Set();
  const run = async (fn) => { try { await fn(); } catch (x) { toast(x.message, true); } };
  const reload = async () => { data = await api(`/classes/${cls.id}/auftraege`); if (detail) detail = await api(`/auftraege/${detail.id}`).catch(() => null); render(); };

  // ----- Vorbereitung -----
  const newDraft = async (tpl) => {
    const r = await api(`/classes/${cls.id}/anwesenheit`);
    draft = { tpl, students: r.students, groups: null, mode: 'size', n: tpl.size, repeats: 0, pick: null };
    render();
  };
  const setPresent = async (list) => {
    const r = await api(`/classes/${cls.id}/anwesenheit`, { method: 'PUT', body: { students: list } });
    draft.students = r.students;
    draft.groups = null;
    render();
  };
  const draw = async () => {
    const r = await api(`/classes/${cls.id}/gruppen/auslosen`, { body: { mode: draft.mode, n: draft.n, tickets: draft.tpl.tickets.length } });
    if (!r.groups.length) return toast('Niemand anwesend.', true);
    Object.assign(draft, { groups: r.groups, repeats: r.repeats, pick: null });
    render();
  };
  const draftView = () => {
    const { tpl, students, groups } = draft;
    const here = students.filter((s) => s.present), seen = students.filter((s) => s.seen);
    const mode = h('select', { 'aria-label': 'Aufteilung', onchange: (e) => (draft.mode = e.target.value) }, h('option', { value: 'size', selected: draft.mode === 'size' }, 'Gruppen mit höchstens'), h('option', { value: 'count', selected: draft.mode === 'count' }, 'Anzahl Gruppen:'));
    return [
      h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '🎫'), `Auftrag vorbereiten: ${tpl.title}`), h('span', { class: 'spacer' }), h('button', { onclick: () => { draft = null; render(); } }, 'Abbrechen')),
      h('h3', {}, `1. Wer ist da? ${here.length} von ${students.length}`),
      h('div', { class: 'who' }, students.map((s) => h('button', { class: 'chip' + (s.present ? ' on' : ''), 'aria-pressed': String(s.present), title: s.seen ? 'Heute schon in der App' : 'Heute noch nicht in der App', onclick: () => run(() => setPresent([{ id: s.id, present: !s.present }])) }, s.seen ? h('i', { class: 'dot' }) : null, s.name))),
      h('div', { class: 'row' },
        h('button', { disabled: !seen.length, onclick: () => run(() => setPresent(students.map((s) => ({ id: s.id, present: s.seen })))) }, `Nur wer heute in der App war (${seen.length})`),
        h('button', { onclick: () => run(() => setPresent(students.map((s) => ({ id: s.id, present: true })))) }, 'Alle'),
        h('span', { class: 'muted small' }, h('i', { class: 'dot' }), ' = heute schon in der App. Antippen schaltet um.')),
      h('h3', {}, '2. Gruppen'),
      h('div', { class: 'row' }, mode, h('input', { type: 'number', min: 1, max: 30, value: draft.n, style: 'width:4.5rem', 'aria-label': 'Anzahl', onchange: (e) => (draft.n = Math.max(1, Number(e.target.value) || 3)) }),
        h('button', { class: groups ? '' : 'primary', onclick: () => run(draw) }, groups ? '🎲 Neu auslosen' : '🎲 Auslosen')),
      groups ? h('p', { class: 'muted small' }, draft.repeats ? `${draft.repeats} ${draft.repeats === 1 ? 'Paar war' : 'Paare waren'} schon einmal zusammen.` : 'Niemand war mit den anderen schon einmal in einer Gruppe.', ' Zum Tauschen: Namen antippen, dann einen zweiten Namen oder eine Gruppe.') : null,
      groups ? h('div', { class: 'groups jg' }, groups.map((g, gi) => h('div', { class: 'grp' + (draft.pick ? ' target' : ''), onclick: () => {
        const p = draft.pick;
        if (!p || p.gi === gi || groups[p.gi].members.length < 2) return;
        g.members.push(...groups[p.gi].members.splice(p.mi, 1));
        draft.pick = null;
        render();
      } },
        h('b', {}, g.name),
        tpl.tickets.length > 1 ? h('select', { 'aria-label': `Ticket für ${g.name}`, onclick: (e) => e.stopPropagation(), onchange: (e) => (g.ticket = Number(e.target.value)) }, tpl.tickets.map((t, i) => h('option', { value: i, selected: i === g.ticket }, `${t.name}: ${t.betreff}`))) : null,
        g.members.map((m, mi) => h('button', { class: 'mem' + (draft.pick?.gi === gi && draft.pick?.mi === mi ? ' picked' : ''), onclick: (e) => {
          e.stopPropagation();
          const p = draft.pick;
          if (!p) draft.pick = { gi, mi };
          else {
            if (p.gi !== gi) {
              const a = groups[p.gi].members[p.mi], role = a.role;
              groups[p.gi].members[p.mi] = m; g.members[mi] = a;
              a.role = m.role; m.role = role;
            }
            draft.pick = null;
          }
          render();
        } }, m.displayName, m.role ? h('small', {}, m.role) : null))))) : null,
      groups ? h('div', { class: 'row', style: 'margin-top:.8rem' },
        h('button', { class: 'primary', onclick: () => run(async () => {
          await api(`/classes/${cls.id}/auftraege`, { body: { templateId: tpl.id, timer: withTimer, groups: groups.map((g) => ({ ticket: g.ticket, members: g.members.map((m) => ({ id: m.id, role: m.role })) })) } });
          draft = null;
          await reload();
          toast('Die Tickets sind bei den Gruppen.');
        }) }, `▶ Tickets an ${groups.length} ${groups.length === 1 ? 'Gruppe' : 'Gruppen'} schicken`), timerBox()) : null,
    ];
  };
  const timerBox = () => h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: withTimer, onchange: (e) => (withTimer = e.target.checked) }), ' Timer je Phase starten');

  // ----- laufender (oder früherer) Auftrag -----
  const jobView = (j) => {
    const old = j.done;
    const go = (p) => run(async () => { const r = await api(`/auftraege/${j.id}/phase`, { body: { phase: p, timer: withTimer } }); data.active = r; render(); });
    const late = (group, uid) => run(async () => { const r = await api(`/auftraege/${j.id}/mitglied`, { body: { userId: uid, group } }); if (detail) detail = r; else data.active = r; render(); });
    const shift = (a) => run(() => api(`/classes/${cls.id}/timer/${a}`, { body: { seconds: 60 } }));
    const next = j.phase + 1;
    return [
      h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '🎫'), `${old ? 'Auftrag' : 'Auftrag läuft'}: ${j.title}`), h('span', { class: 'muted small' }, deDate(j.day)), h('span', { class: 'spacer' }),
        old ? h('button', { onclick: () => { detail = null; render(); } }, '← zurück') : h('button', { onclick: () => beamer(h, () => beamGroups(h, (data.active || j))) }, '🖥 Gruppen'),
        h('button', { onclick: () => beamer(h, () => beamCompare(h, (old ? detail : data.active) || j)) }, '🖥 Vergleich')),
      old ? null : h('nav', { class: 'steps', 'aria-label': 'Phasen' }, j.phases.map((p, i) => h('button', { class: 'step' + (i === j.phase ? ' on now' : '') + (i < j.phase ? ' past' : ''), 'aria-current': i === j.phase ? 'step' : null, title: i < j.phase ? 'Zurück zu dieser Phase' : '', onclick: () => i !== j.phase && go(i) }, h('span', { class: 'si' }, ICON[i]), h('span', {}, `${i + 1}. ${p.name}`), h('small', {}, `${p.min} min`)))),
      old ? null : h('div', { class: 'row', style: 'margin:.7rem 0' },
        next < j.phases.length ? h('button', { class: 'primary', onclick: () => go(next) }, `▶ Weiter: ${j.phases[next].name}`)
          : h('button', { class: 'primary', onclick: () => run(async () => { if (!confirm('Auftrag abschließen? Die Gruppen können danach nichts mehr ändern.')) return; await api(`/auftraege/${j.id}/fertig`, { body: { done: true } }); await reload(); toast('Abgeschlossen. Die Doku steht im Lernportfolio.'); }) }, '✔ Auftrag abschließen'),
        timerBox(),
        h('span', { class: 'spacer' }), h('button', { title: 'Timer: eine Minute abziehen', onclick: () => shift('minus') }, '−1 min'), h('button', { title: 'Timer: eine Minute dazu', onclick: () => shift('plus') }, '+1 min')),
      h('div', { class: 'jtable' }, h('table', { class: 'list' },
        h('tr', {}, h('th', {}, 'Gruppe'), h('th', {}, 'Ticket'), j.phases.slice(2).map((p) => h('th', {}, p.name))),
        j.groups.map((g) => [
          h('tr', {},
            h('td', {}, h('a', { href: `#/auftrag/${g.id}` }, h('b', {}, g.name)), g.makeup ? h('span', { class: 'badge begonnen', style: 'margin-left:.4rem' }, 'allein') : null, h('div', { class: 'small' }, g.members.map((m) => m.name + (m.role ? ` (${m.role})` : '')).join(', ')), g.makeup ? null : h('a', { class: 'small', href: `#/auftrag/${g.id}/chat` }, `💬 Chat (${g.chat})`)),
            h('td', { class: 'small' }, h('b', {}, j.tickets[g.ticket].name), h('div', {}, j.tickets[g.ticket].betreff)),
            g.progress.slice(2).map((p) => h('td', {}, h('span', { class: 'badge ' + (!p.filled ? 'offen' : p.filled < p.total ? 'begonnen' : 'korrigiert') }, `${p.filled}/${p.total}`)))),
          h('tr', { class: 'jmore' }, h('td', { colspan: 6 }, h('details', { open: openGroups.has(g.id), ontoggle: (e) => (e.target.open ? openGroups.add(g.id) : openGroups.delete(g.id)) }, h('summary', {}, 'Antworten ansehen'),
            j.tickets[g.ticket].lehrer ? h('div', { class: 'tteacher' }, h('b', {}, 'Lösung: '), j.tickets[g.ticket].lehrer) : null,
            g.fields.filter((f) => f.value).map((f) => h('div', { class: 'jfield' }, h('div', { class: 'jl' }, f.label), h('div', { class: 'jv' }, f.value))),
            g.fields.some((f) => f.value) ? null : h('p', { class: 'muted small' }, 'Noch nichts eingetragen.')))),
        ]).flat())),
      j.missing.length ? h('div', { class: 'late' }, h('b', { class: 'small' }, 'Ohne Gruppe: '), j.missing.map((s) => h('span', { class: 'lateone' }, s.name,
        old ? null : h('button', { onclick: () => late('klein', s.id) }, 'kommt dazu'), h('button', { title: 'Bekommt ein eigenes Ticket; alle Phasen sind offen, auch nach der Stunde', onclick: () => late('neu', s.id) }, old ? 'nachholen lassen' : 'arbeitet allein')))) : null,
      h('div', { class: 'row', style: 'margin-top:.8rem' },
        old ? h('button', { onclick: () => run(async () => { await api(`/auftraege/${j.id}/fertig`, { body: { done: false } }); detail = null; await reload(); }) }, '↩ Wieder öffnen') : next < j.phases.length ? h('button', { onclick: () => run(async () => { if (!confirm('Auftrag jetzt beenden? Du kannst ihn später wieder öffnen.')) return; await api(`/auftraege/${j.id}/fertig`, { body: { done: true } }); await reload(); }) }, 'Vorzeitig beenden') : null,
        h('button', { class: 'danger', onclick: () => run(async () => { if (!confirm('Auftrag mit allen Einträgen, Skizzen und Fotos der Gruppen endgültig löschen?')) return; await api(`/auftraege/${j.id}`, { method: 'DELETE' }); detail = null; await reload(); }) }, 'Löschen')),
    ];
  };

  // ----- Auswahl: Vorlagen und frühere Aufträge im selben Ordnerbaum -----
  const listView = () => {
    const items = [
      ...data.templates.map((t) => ({ folders: t.folders, node: h('li', {}, h('div', { class: 'title' }, '🎫 ', t.title, h('div', { class: 'muted small' }, `${t.tickets.length} ${t.tickets.length === 1 ? 'Ticket' : 'Tickets'} · ${t.minutes.reduce((a, b) => a + b, 0)} Minuten`)),
        cls.archived ? null : h('button', { class: 'primary', onclick: () => run(() => newDraft(t)) }, 'Vorbereiten')) })),
      ...data.old.map((o) => ({ folders: o.folders, node: h('li', { class: 'jold' }, h('div', { class: 'title' }, h('button', { class: 'linkbtn', onclick: () => run(async () => { detail = await api(`/auftraege/${o.id}`); render(); }) }, `Durchgeführt am ${deDate(o.day)}: ${o.title}`)), h('span', { class: 'muted small' }, `${o.groups} ${o.groups === 1 ? 'Gruppe' : 'Gruppen'}`)) })),
    ];
    return [
      h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '🎫'), 'Aufträge mit Kunden-Ticket')),
      data.other ? h('p', { class: 'muted small' }, `Gerade läuft in einem anderen Fach der Auftrag „${data.other}“. Danach kannst du einen neuen starten.`) : null,
      items.length ? jobTree(h, cls, items) : null,
      data.templates.length || cls.archived ? null : h('p', { class: 'muted small' }, 'Noch keine Aufträge. Lege im Material-Repo neben das Arbeitsblatt eine Datei „_Auftrag ….txt“ (Anleitung im README).'),
    ];
  };

  const render = () => put(card, ...(detail ? jobView(detail) : data.active ? jobView(data.active) : draft ? draftView() : listView()));
  render();
  let t = null;
  const onMsg = (e) => {
    if (!card.isConnected) { window.removeEventListener('heft-auftrag', onMsg); return window.removeEventListener('heft-chat', onMsg); }
    if (e.detail.classId !== cls.id || draft) return;
    clearTimeout(t);
    t = setTimeout(() => run(reload), 600);
  };
  window.addEventListener('heft-auftrag', onMsg);
  window.addEventListener('heft-chat', onMsg); // Zahl der Nachrichten
  return card;
}

const beamGroups = (h, j) => h('div', { class: 'bgroups' }, j.groups.filter((g) => !g.makeup).map((g) => h('div', { class: 'bg' }, h('b', {}, g.name), h('div', { class: 'bt' }, j.tickets[g.ticket].name), g.members.map((m) => h('div', {}, m.name, m.role ? h('small', {}, ` ${m.role}`) : null)))));

// Gruppen mit demselben Ticket nebeneinander: Entscheidung, Ausführung, Ergebnis
function beamCompare(h, j) {
  const cell = (g, phase) => g.fields.filter((f) => f.phase === phase && f.value && !f.soll);
  const last = (g) => cell(g, 2).slice(-1);
  return h('div', { class: 'bcomp' }, j.tickets.map((t, i) => {
    const gs = j.groups.filter((g) => g.ticket === i);
    return gs.length ? h('section', {}, h('h2', {}, `${t.name}: ${t.betreff}`), h('div', { class: 'bcols' }, gs.map((g) => h('div', { class: 'bg' }, h('b', {}, g.name),
      [...last(g), ...cell(g, 3), ...cell(g, 5).filter((f) => f.options)].map((f) => h('p', {}, h('small', {}, f.label), f.value)),
      last(g).length || cell(g, 3).length ? null : h('p', {}, 'noch leer'))))) : null;
  }));
}
