// Oberfläche: kleine Single-Page-App ohne Framework, Routing über #/...
import { openViewer, openBoard } from './viewer.js';
import * as offline from './offline.js';
import * as pushc from './push.js';
import { decksView, viewCards, editDeck } from './cards-ui.js';
import { vocabView, stopVocab } from './vocab-ui.js';
import { viewLive } from './live-ui.js';
import { deleteCard } from './loeschen-ui.js';
import { teilPanel } from './teil-ui.js';
import { mitPasswort, passwortBereich } from './sicherung-ui.js';
import { protocolCard } from './protokoll-ui.js';
import { privacyView } from './datenschutz-ui.js';
import { weatherBox } from './weather.js';
import { themenView } from './themen-ui.js';
import { teachersCard, staffRoles } from './rollen-ui.js';
import { foldable, underSubjects } from './folds.js';
import { kompetenzCard } from './kompetenz-ui.js';
import { ansichten } from './lernpfad-ui.js';
import { jobsView, viewJob } from './auftrag-ui.js';
import { errorsView } from './fehler-ui.js';
import { weekView } from './woche-ui.js';
import { pizzaKachel } from './pizza-ui.js';
import { missedView } from './verpasst-ui.js';
import { watchClassroom, stopClassroom, refreshPill, toolsView, progressView, schoolYearView, beamer } from './classroom-ui.js';
import { openScanner, uploadScan, fitOnPage } from './scan.js';
import { dateienAbfangen, oeffneDatei } from './datei-ui.js';

const $app = document.getElementById('app');
const $crumbs = document.getElementById('crumbs');
const $user = document.getElementById('userbox');
let me = null;
let cleanup = null;

// ---------- Hilfen ----------
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch('/api' + path, {
      method: opts.method || (opts.body ? 'POST' : 'GET'),
      headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    offline.markNetwork(false);
    const err = new Error('Keine Verbindung – das geht nur online.');
    err.offline = true;
    throw err;
  }
  const fromCache = res.headers.get('X-Heft-Offline') === '1';
  offline.markNetwork(!fromCache, fromCache);
  const data = await res.json().catch(() => ({}));
  if (fromCache && res.status === 503) {
    const err = new Error(data.error || 'Offline');
    err.offline = true;
    throw err;
  }
  if (res.status === 401 && path !== '/login') {
    me = null;
    location.hash = '#/login';
    throw new Error(data.error || 'Bitte anmelden.');
  }
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

export function toast(msg, err = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), err ? 6000 : 2500);
}

export function fmt(ts) {
  if (!ts) return '';
  const d = new Date(ts.replace(' ', 'T') + 'Z');
  return d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function crumbs(...items) {
  $crumbs.replaceChildren(...items.map((it) => h('span', {}, it.href ? h('a', { href: it.href }, it.label) : it.label)));
}

const fmtNum = (n) => (Number.isInteger(n) ? String(n) : Number(n).toLocaleString('de-DE', { maximumFractionDigits: 1 }));
const STATUS_LABEL = { offen: 'offen', begonnen: 'begonnen', abgegeben: 'abgegeben', korrigiert: 'korrigiert', kontrolliert: 'selbst kontrolliert' };
const badge = (status) => h('span', { class: `badge ${status}` }, STATUS_LABEL[status] || status);

function renderUser() {
  $user.replaceChildren();
  if (!me) return;
  $user.append(
    h('span', { class: 'muted' }, me.displayName),
    h('a', { href: '#/einstellungen' }, 'Konto'),
    h('a', {
      href: '#/',
      onclick: async (e) => {
        e.preventDefault();
        await pushc.disable(api).catch(() => {});
        presentSource?.close();
        presentSource = null;
        stopClassroom();
        stopVocab();
        questionSource?.close();
        questionSource = null;
        questionItems = [];
        renderQuestionBanner();
        presentItems = [];
        renderPresentBanner();
        await api('/logout', { body: {} }).catch(() => {});
        await offline.clearOnLogout();
        me = null;
        location.hash = '#/login';
      },
    }, 'Abmelden')
  );
}

// ---------- Ansichten ----------
function viewLogin() {
  crumbs();
  const err = h('p', { class: 'error' });
  const form = h(
    'form',
    {
      class: 'card login',
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        try {
          const r = await api('/login', { body: { username: form.username.value, password: form.password.value } });
          me = r.user;
          if (!me.mustChangePassword) offline.init(me);
          renderUser();
          location.hash = '#/';
        } catch (x) {
          err.textContent = x.message;
        }
      },
    },
    h('img', { class: 'logo', src: '/icons/jbs-mm.svg', alt: 'jbs.mm – Staatliche Berufsschule I' }),
    h('h1', {}, 'Anmelden'),
    h('label', { for: 'u' }, 'Benutzername'),
    h('input', { id: 'u', name: 'username', autocomplete: 'username', autocapitalize: 'none', required: true }),
    h('label', { for: 'p' }, 'Passwort'),
    h('input', { id: 'p', name: 'password', type: 'password', autocomplete: 'current-password', required: true }),
    h('div', { style: 'margin-top:1rem' }, h('button', { class: 'primary', type: 'submit' }, 'Anmelden')),
    err
  );
  $app.replaceChildren(form);
  form.username.focus();
}

// ---------- Startseite ----------
const WOCHENTAG = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MONAT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const parseDay = (d) => new Date(`${d}T12:00:00`);
const daysUntil = (d) => Math.round((parseDay(d) - parseDay(new Date().toISOString().slice(0, 10))) / 864e5);
export function dueText(d) {
  const n = daysUntil(d);
  if (n < 0) return n === -1 ? 'seit gestern fällig' : `seit ${-n} Tagen fällig`;
  if (n === 0) return 'heute';
  if (n === 1) return 'morgen';
  if (n < 7) return `in ${n} Tagen`;
  const t = parseDay(d);
  return `bis ${WOCHENTAG[t.getDay()]} ${t.getDate()}. ${MONAT[t.getMonth()]}`;
}
export function dueBadge(d, done = false) {
  if (!d) return null;
  const n = daysUntil(d);
  const cls = done ? '' : n < 0 ? ' late' : n <= 2 ? ' soon' : '';
  return h('span', { class: `badge due${cls}`, title: `Abgabetermin ${parseDay(d).toLocaleDateString('de-DE')}` }, '📅 ', done ? 'erledigt' : dueText(d));
}
const favicon = (url) => {
  try {
    return `${new URL(url).origin}/favicon.ico`;
  } catch {
    return null;
  }
};

function box(icon, title, { action, children = [], add } = {}) {
  return h('section', { class: 'box' },
    h('header', {}, h('h2', {}, h('span', { class: 'ico', 'aria-hidden': 'true' }, icon), title), h('span', { class: 'spacer' }), action || null),
    ...children,
    add || null);
}

// ---------- Notizblock: tippen oder mit dem Stift schreiben ----------
let notepadFlush = null; // vor dem Neuladen der Startseite offene Änderungen speichern
function notepadBox(np) {
  const U = 1000; // Striche in Einheiten der Breite (passt sich jeder Bildschirmbreite an)
  const LINE = 28;
  const state = { text: np.text || '', strokes: Array.isArray(np.strokes) ? np.strokes : [] };
  let mode = localStorage.getItem('heft-notiz-modus') || 'text';
  const undo = [];
  let timer = null;
  let dirty = false;
  const info = h('span', { class: 'muted small np-state' }, np.wait ? '⟳ wartet auf Verbindung' : '');
  const ta = h('textarea', { class: 'np-text', 'aria-label': 'Notizblock', placeholder: 'Notizen, Ideen, Merkzettel … (✎ Stift: mit dem Stift schreiben)', spellcheck: 'true' });
  ta.value = state.text;
  const cv = h('canvas', { class: 'np-ink', 'aria-hidden': 'true' });
  const surface = h('div', { class: 'notepad' }, ta, cv);
  const k = () => surface.clientWidth / U;

  function size() {
    const w = surface.clientWidth;
    if (!w) return;
    ta.style.height = 'auto';
    let maxY = 0;
    for (const st of state.strokes) for (let i = 1; i < st.pts.length; i += 2) maxY = Math.max(maxY, st.pts[i]);
    const hgt = Math.max(260, ta.scrollHeight + LINE, maxY * k() + 3 * LINE);
    surface.style.height = `${hgt}px`;
    ta.style.height = `${hgt}px`;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(hgt * dpr);
    cv.style.width = `${w}px`;
    cv.style.height = `${hgt}px`;
    draw();
  }
  function draw() {
    const ctx = cv.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    const f = k();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const st of state.strokes) {
      ctx.strokeStyle = st.c;
      ctx.lineWidth = st.w * f * 2;
      ctx.beginPath();
      for (let i = 0; i < st.pts.length; i += 2) {
        const x = st.pts[i] * f, y = st.pts[i + 1] * f;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      if (st.pts.length === 2) ctx.lineTo(st.pts[0] * f + 0.1, st.pts[1] * f);
      ctx.stroke();
    }
  }
  async function save() {
    clearTimeout(timer);
    if (!dirty) return;
    dirty = false;
    const body = { text: ta.value, strokes: state.strokes };
    try {
      await api('/notepad', { method: 'PUT', body });
      info.textContent = `gespeichert ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
    } catch (x) {
      if (!x.offline) {
        dirty = true;
        info.textContent = `⚠ ${x.message}`;
        return;
      }
      await offline.queueAction({ method: 'PUT', path: '/notepad', body });
      info.textContent = '✓ auf dem Gerät gespeichert';
    }
  }
  const changed = () => {
    dirty = true;
    info.textContent = '…';
    clearTimeout(timer);
    timer = setTimeout(save, 1200);
  };
  notepadFlush = save;
  ta.addEventListener('input', () => { changed(); size(); });
  ta.addEventListener('blur', save);

  // Stift: Apple Pencil, Maus oder Touchpad zeichnet; der Finger scrollt
  let cur = null;
  const pos = (e) => {
    const r = cv.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / k()) * 10) / 10, Math.round(((e.clientY - r.top) / k()) * 10) / 10];
  };
  const eraseAt = ([x, y]) => {
    const r = 10;
    const before = state.strokes.length;
    state.strokes = state.strokes.filter((st) => {
      for (let i = 0; i < st.pts.length; i += 2) if (Math.hypot(st.pts[i] - x, st.pts[i + 1] - y) < r) return false;
      return true;
    });
    if (state.strokes.length !== before) { draw(); changed(); }
  };
  cv.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return; // Finger scrollt
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    undo.push(JSON.stringify(state.strokes));
    if (undo.length > 50) undo.shift();
    if (mode === 'erase' || e.buttons === 32) {
      cur = { erase: true, id: e.pointerId };
      eraseAt(pos(e));
      return;
    }
    cur = { id: e.pointerId, st: { c: '#0B3D91', w: 2, pts: pos(e) } };
    state.strokes.push(cur.st);
    draw();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!cur || e.pointerId !== cur.id) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs.length ? evs : [e]) {
      const p = pos(ev);
      if (cur.erase) { eraseAt(p); continue; }
      const pts = cur.st.pts;
      if (Math.hypot(p[0] - pts[pts.length - 2], p[1] - pts[pts.length - 1]) >= 1) pts.push(p[0], p[1]);
    }
    if (!cur.erase) draw();
  });
  const end = (e) => {
    if (!cur || e.pointerId !== cur.id) return;
    const wasErase = cur.erase;
    cur = null;
    if (!wasErase) { changed(); size(); }
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);

  const btn = (m, label, title) => h('button', { class: mode === m ? 'on' : '', title, 'aria-pressed': mode === m ? 'true' : 'false', onclick: () => setMode(m) }, label);
  const bar = h('span', { class: 'np-bar' });
  function setMode(m) {
    mode = m;
    localStorage.setItem('heft-notiz-modus', m);
    surface.classList.toggle('pen', m !== 'text');
    if (m === 'text') ta.focus();
    renderBar();
  }
  function renderBar() {
    bar.replaceChildren(
      btn('text', '⌨', 'Tippen'),
      btn('pen', '✎', 'Mit Stift oder Maus schreiben (der Finger scrollt)'),
      btn('erase', '⌫', 'Radierer'),
      h('button', { title: 'Letzten Strich zurücknehmen', onclick: () => { if (!undo.length) return; state.strokes = JSON.parse(undo.pop()); draw(); changed(); } }, '↶'),
      h('button', { title: 'Notizblock leeren', onclick: () => {
        if (!confirm('Ganzen Notizblock leeren (Text und Striche)?')) return;
        undo.push(JSON.stringify(state.strokes));
        state.strokes = [];
        ta.value = '';
        size();
        changed();
      } }, '🗑'));
  }
  renderBar();
  surface.classList.toggle('pen', mode !== 'text');
  requestAnimationFrame(size);
  window.addEventListener('resize', () => surface.isConnected && size());
  window.addEventListener('hashchange', () => save(), { once: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  return box('✎', 'Notizblock', { action: info, children: [h('div', { class: 'np-top' }, bar), surface] });
}

// Noch nicht übertragene Einträge (offline angelegt, geändert, gelöscht) in die Startseite einrechnen
function applyPendingActions(d, actions) {
  const today = d.today;
  const cls = (id) => d.classes.find((c) => String(c.id) === String(id));
  const normUrl = (u) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
  for (const a of actions) {
    const b = a.body || {};
    const id = (a.path.split('/')[2] || '');
    const wait = true;
    if (a.path === '/todos' && a.method === 'POST') d.todos.unshift({ id: a.tempId, text: b.text, done: !!b.done, wait });
    else if (a.path === '/todos/clear-done') d.todos = d.todos.filter((t) => !t.done);
    else if (a.path.startsWith('/todos/') && a.method === 'PATCH') d.todos.forEach((t) => { if (String(t.id) === id) Object.assign(t, b, { wait }); });
    else if (a.path.startsWith('/todos/') && a.method === 'DELETE') d.todos = d.todos.filter((t) => String(t.id) !== id);
    else if (a.path === '/termine' && a.method === 'POST') {
      if (b.date >= today) d.termine.push({ id: a.tempId, title: b.title, date: b.date, time: b.time, exam: !!b.exam, classId: b.classId || null, className: cls(b.classId)?.name, own: !b.classId, kind: 'termin', canDelete: true, wait });
    } else if (a.path.startsWith('/termine/') && a.method === 'DELETE') d.termine = d.termine.filter((t) => !(t.kind === 'termin' && String(t.id) === id));
    else if (a.path === '/links' && a.method === 'POST') {
      const url = normUrl(String(b.url || '').trim());
      let title = b.title;
      try { title = title || new URL(url).hostname; } catch {}
      d.links.push({ id: a.tempId, title, url, classId: b.classId || null, className: cls(b.classId)?.name, own: !b.classId, canDelete: true, wait });
    } else if (a.path.startsWith('/links/') && a.method === 'DELETE') d.links = d.links.filter((l) => String(l.id) !== id);
    else if (a.path === '/pins' && a.method === 'POST') d.pins.unshift({ id: a.tempId, text: b.text, classId: b.classId, className: cls(b.classId)?.name, author: me.displayName, at: null, canDelete: true, wait });
    else if (a.path.startsWith('/pins/') && a.method === 'DELETE') d.pins = d.pins.filter((p) => String(p.id) !== id);
    else if (a.path === '/notepad' && a.method === 'PUT') d.notepad = { ...b, wait };
  }
  d.termine.sort((x, y) => (x.date + (x.time || '')).localeCompare(y.date + (y.time || '')));
}

// ---------- Papier scannen → eigene Seite ----------
async function scanToBoard(classId) {
  const scans = await openScanner({ h, toast });
  if (!scans.length) return;
  try {
    toast('Scan wird gespeichert …');
    const ids = [];
    for (const sc of scans) {
      ids.push(await uploadScan(sc.blob));
      URL.revokeObjectURL(sc.url);
    }
    const title = `Scan vom ${new Date().toLocaleDateString('de-DE')}`;
    const b = await api(`/classes/${classId}/boards`, { body: { title, template: 'blanko' } });
    const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    await api(`/boards/${b.id}/ops`, { body: { pageCount: scans.length, ops: scans.map((sc, i) => ({ id: rid(), page: i, kind: 'i', data: { src: ids[i], ...fitOnPage(sc.w, sc.h) } })) } });
    location.hash = `#/seite/${b.id}`;
    toast('Eingescannt – der Text wird im Hintergrund erkannt und ist bald in der Suche zu finden.');
  } catch (x) {
    toast(x.offline ? 'Scannen geht nur mit Verbindung.' : x.message, true);
  }
}

// ---------- Präsentieren ----------
// Ankreuzfelder: Was dürfen die Schüler mit dieser Präsentation? Wird je Blatt gemerkt.
function presentRights(s) {
  const box = (key, col, label, title) => h('label', { title }, h('input', { type: 'checkbox', checked: !s[col], onchange: async (e) => {
    const el = e.target;
    el.disabled = true;
    try {
      const r = await api(`/sheets/${s.id}/praesentieren`, { method: 'PUT', body: { [key]: el.checked } });
      s[col] = r[key] ? 0 : 1;
    } catch (x) { toast(x.message, true); }
    el.checked = !s[col];
    el.disabled = false;
  } }), label);
  return h('span', { class: 'prights' }, h('span', { class: 'muted' }, 'Schüler dürfen:'),
    box('mayTake', 'noTake', 'Übernehmen', 'Schüler dürfen die Präsentation in ihr Lernportfolio übernehmen'),
    box('mayPdf', 'noPdf', 'PDF', 'Schüler dürfen die Präsentation als PDF speichern'));
}
// Ankreuzfelder: Selbstkorrektur (normal an) und Abgabepflicht (normal aus)
function submitRules(s, hasFields) {
  const box = (key, on, label, title, apply) => h('label', { title }, h('input', { type: 'checkbox', checked: on(), onchange: async (e) => {
    const el = e.target;
    el.disabled = true;
    try {
      apply(await api(`/sheets/${s.id}/abgabe`, { method: 'PUT', body: { [key]: el.checked } }));
    } catch (x) { toast(x.message, true); }
    el.checked = on();
    el.disabled = false;
  } }), label);
  return h('span', { class: 'prights rules' },
    hasFields ? box('selfCheck', () => !s.noSelfCheck, 'Selbstkorrektur', 'Schüler kontrollieren ihr Blatt selbst, jeder Durchgang wird mit Punkten gespeichert', (r) => (s.noSelfCheck = r.selfCheck ? 0 : 1)) : null,
    box('mustSubmit', () => !!s.mustSubmit, 'Abgabepflicht', 'Schüler müssen das Blatt bei dir abgeben (sonst freiwillig)', (r) => (s.mustSubmit = r.mustSubmit ? 1 : 0)));
}
// Original in PowerPoint öffnen oder für LibreOffice und OpenOffice herunterladen. Ob das geklappt hat, erfährt der Browser nicht: Deshalb bleibt ein
// Fenster mit Auswegen stehen, bis die Lehrkraft „Hat geklappt“ drückt. Programm und Antwort merkt sich das Gerät.
const PROGRAMS = { powerpoint: 'PowerPoint', datei: 'LibreOffice, OpenOffice oder anderes Programm (Datei herunterladen)' };
const program = () => (PROGRAMS[localStorage.getItem('heft-praes-programm')] ? localStorage.getItem('heft-praes-programm') : 'powerpoint');
const hasOriginal = (it) => /\.(pptx?|odp)( → [^/]*)?$/i.test(it.path || '');
function openDialog(it, classId) {
  document.querySelector('.modal-back.oeffnen')?.remove();
  const close = () => box.remove();
  const box = h('div', { class: 'modal-back oeffnen', onclick: (ev) => ev.target === box && close() });
  const p = program();
  box.append(h('div', { class: 'modal', style: 'max-width:520px', role: 'dialog', 'aria-label': 'Präsentation öffnen' },
    h('h2', { style: 'margin-top:0' }, it ? it.title : 'Womit präsentieren?'),
    it ? h('p', {}, p === 'datei' ? 'Die Datei wird heruntergeladen. Öffne sie mit einem Klick auf den Download.' : `PowerPoint wird gestartet. Fragt der Browser nach, erlaube das Öffnen. Starte dann die Bildschirmpräsentation mit F5.`) : null,
    h('p', {}, it ? h('b', {}, 'Es öffnet sich nichts? ') : null, 'Programm auf diesem Gerät:'),
    ...Object.entries(PROGRAMS).map(([k, label]) => h('p', { style: 'margin:.3rem 0' }, h('label', { style: 'font-weight:400' }, h('input', { type: 'radio', name: 'programm', checked: k === p, style: 'width:auto;margin-right:.5rem', onchange: () => {
      localStorage.setItem('heft-praes-programm', k);
      localStorage.removeItem('heft-praes-klappt');
    } }), label))),
    h('div', { class: 'row', style: 'margin-top:1rem' },
      it ? h('button', { onclick: () => openOriginal(it, classId, true) }, 'Noch einmal öffnen') : null,
      it ? h('button', { onclick: () => { close(); startPresent({ classId, sheetId: it.id }); } }, '▶ In Notizbuch präsentieren') : null,
      h('button', { class: 'primary', title: it ? 'Dieses Fenster auf diesem Gerät nicht mehr zeigen' : null, onclick: () => { if (it) localStorage.setItem('heft-praes-klappt', '1'); close(); } }, it ? '✓ Hat geklappt' : 'Fertig'))));
  document.body.append(box);
}
async function openOriginal(it, classId, again = false) {
  const solutions = it.fieldCount ?? it.fields?.length;
  if (!again && solutions && !confirm('Im Original sind die Lösungen sichtbar. Trotzdem öffnen?')) return;
  try {
    const p = program();
    if (p === 'datei') oeffneDatei(`/api/sheets/${it.id}/original`);
    else {
      const r = await api(`/sheets/${it.id}/oeffnen`, { body: {} });
      location.href = `ms-powerpoint:ofv|u|${location.origin}${r.path}`;
    }
    if (localStorage.getItem('heft-praes-klappt') !== '1') openDialog(it, classId);
  } catch (x) { toast(x.offline ? 'Das geht nur mit Verbindung.' : x.message, true); }
}
// Präsentation: „Präsentieren“ öffnet das Original, „In Notizbuch präsentieren“ zeigt sie im Heft (Schüler folgen live)
function presentButtons(it, classId) {
  const original = hasOriginal(it);
  return [
    original ? h('button', { class: 'primary', title: 'Öffnet die Präsentation in PowerPoint (oder lädt sie für LibreOffice und OpenOffice herunter). Die Schüler folgen dabei nicht live.', onclick: () => openOriginal(it, classId) }, '▶ Präsentieren') : null,
    h('button', { class: original ? '' : 'primary', title: 'Der Klasse zeigen und darauf schreiben – die Schüler können live folgen', onclick: () => startPresent({ classId, sheetId: it.id }) }, '▶ In Notizbuch präsentieren'),
  ];
}
async function startPresent(body) {
  try {
    const r = await api('/present/start', { body });
    location.hash = `#/seite/${r.boardId}`;
  } catch (x) {
    toast(x.message, true);
  }
}
// Hinweis oben, sobald eine Lehrkraft in einer meiner Klassen präsentiert
let presentSource = null;
let presentItems = [];
function renderPresentBanner() {
  let el = document.getElementById('present-banner');
  const items = presentItems.filter((p) => location.hash !== `#/seite/${p.boardId}`);
  if (!items.length) return el?.remove();
  if (!el) {
    el = h('div', { id: 'present-banner', role: 'status' });
    document.body.append(el);
  }
  el.replaceChildren(...items.map((p) => p.mine ? h('div', { class: 'pb mine' },
    h('span', {}, '📺 ', h('b', {}, 'Deine Präsentation läuft noch'), ` in ${p.className}: ${p.title}`),
    h('a', { class: 'btn', href: `#/seite/${p.boardId}` }, 'Öffnen'),
    h('button', { class: 'btn stop', title: 'Beendet die Präsentation auch bei allen Schülern', onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        await api(`/present/${p.classId}/stop`, { body: {} });
        toast('Präsentation beendet.');
      } catch (x) {
        b.disabled = false;
        toast(x.message, true);
      }
    } }, '■ Beenden')) : h('div', { class: 'pb' },
    h('span', {}, '📺 ', h('b', {}, p.teacherName || 'Die Lehrkraft'), ` präsentiert in ${p.className}: ${p.title}`),
    h('a', { class: 'btn primary', href: `#/seite/${p.boardId}` }, 'Folgen'))));
}
let questionSource = null;
let questionItems = [];
function renderQuestionBanner() {
  let el = document.getElementById('question-banner');
  const items = questionItems.filter((q) => location.hash !== `#/live/${q.sheetId}`);
  if (!items.length) return el?.remove();
  if (!el) {
    el = h('div', { id: 'question-banner', role: 'status' });
    document.body.append(el);
  }
  const bySheet = new Map();
  for (const q of items) (bySheet.get(q.sheetId) || bySheet.set(q.sheetId, []).get(q.sheetId)).push(q);
  el.replaceChildren(...[...bySheet.values()].slice(0, 3).map((qs) => h('div', { class: 'qb' },
    h('span', {}, '✋ ', qs.length === 1 ? h('b', {}, qs[0].name) : h('b', {}, `${qs.length} Fragen`), ` · ${qs[0].className} · ${qs[0].sheetTitle}${qs.length === 1 && qs[0].text ? ` – „${qs[0].text}“` : ''}`),
    h('a', { class: 'btn', href: `#/live/${qs[0].sheetId}` }, 'Ansehen'))));
}
function watchQuestions() {
  if (questionSource || !me || me.role === 'student' || typeof EventSource === 'undefined') return;
  try {
    questionSource = new EventSource('/api/questions/events');
    questionSource.onmessage = (e) => {
      const msg = JSON.parse(e.data || '{}');
      if (msg.type === 'questions') {
        const before = new Set(questionItems.map((q) => q.id));
        questionItems = msg.items || [];
        if (questionItems.some((q) => !before.has(q.id)) && before.size >= 0 && questionSource._seen) toast('✋ Neue Frage');
        questionSource._seen = true;
        renderQuestionBanner();
      }
    };
  } catch {}
}
window.addEventListener('hashchange', renderQuestionBanner);
function watchPresentations() {
  watchQuestions();
  if (presentSource || !me || typeof EventSource === 'undefined') return;
  try {
    presentSource = new EventSource('/api/present/events');
    presentSource.onmessage = (e) => {
      const msg = JSON.parse(e.data || '{}');
      if (msg.type === 'list') {
        presentItems = msg.items || [];
        renderPresentBanner();
      }
    };
  } catch {}
}
window.addEventListener('hashchange', renderPresentBanner);

// Suche (Kopfband der Startseite und Seite #/suche)
function searchForm(q = '') {
  const f = h('form', { class: 'search', role: 'search', onsubmit: (e) => {
    e.preventDefault();
    const v = f.q.value.trim();
    if (v) location.hash = `#/suche/${encodeURIComponent(v)}`;
  } },
  h('input', { name: 'q', type: 'search', value: q, placeholder: 'Suchen in Blättern, Seiten, Notizen …', 'aria-label': 'Suchen', enterkeyhint: 'search', autocomplete: 'off' }),
  h('button', { 'aria-label': 'Suchen' }, '🔍'));
  return f;
}

const SEARCH_TYPE = { blatt: ['📄', 'Blatt'], eintrag: ['✎', 'eigener Eintrag'], seite: ['▦', 'Seite'], notiz: ['🗒', 'Notizblock'], todo: ['☑', 'ToDo'], termin: ['📅', 'Termin'], link: ['🔗', 'Link'], pinnwand: ['📌', 'Pinnwand'] };
async function viewSearch(q) {
  crumbs({ label: 'Suche' });
  const wrap = h('div', { class: 'card searchpage' }, h('h1', { style: 'margin-top:0' }, 'Suche'), searchForm(q));
  $app.replaceChildren(wrap);
  if (!q) return;
  let r;
  try {
    r = await api(`/search?q=${encodeURIComponent(q)}`);
  } catch (x) {
    wrap.append(h('p', { class: x.offline ? 'muted' : 'error' }, x.offline ? 'Die Suche geht nur mit Verbindung.' : x.message));
    return;
  }
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
  const mark = (text) => {
    if (!text || !words.length) return text || '';
    const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    return String(text).split(re).map((part, i) => (i % 2 ? h('mark', {}, part) : part));
  };
  wrap.append(
    h('p', { class: 'muted small' }, r.results.length ? `${r.results.length} Treffer, ${r.results.reduce((a, x) => a + Math.max(1, (x.hits || []).length), 0)} Fundstellen` : 'Nichts gefunden.', r.indexing ? ' · Der Text einiger Blätter wird gerade noch erfasst.' : ''),
    h('ul', { class: 'rows results' }, r.results.map((x) => {
      const [ico, label] = SEARCH_TYPE[x.type] || ['•', x.type];
      const link = x.href ? h('a', { href: x.href, target: '_blank', rel: 'noopener' }, mark(x.title)) : h('a', { href: x.url }, mark(x.title));
      const hits = x.hits || [];
      const hitEl = (y) => {
        const label2 = y.page != null ? `S. ${y.page + 1}` : y.mine ? 'Antwort' : '';
        const body = [label2 ? h('span', { class: 'pg' }, label2) : null, y.mine ? h('span', { class: 'mine', title: 'Deine Eintragung' }, '✎') : null, h('span', {}, mark(y.snippet))];
        const target = y.href || y.url;
        return h('li', {}, target ? h('a', { href: target, ...(y.href ? { target: '_blank', rel: 'noopener' } : {}) }, ...body) : h('span', {}, ...body));
      };
      const SHOW = 4;
      const list = hits.length ? h('ul', { class: 'hits' }, hits.slice(0, SHOW).map(hitEl)) : null;
      const more = hits.length > SHOW
        ? h('button', { class: 'linkish', onclick: (e) => { list.append(...hits.slice(SHOW).map(hitEl)); e.target.remove(); } }, `alle ${hits.length} Fundstellen zeigen`)
        : null;
      const count = hits.length > 1 ? `${hits.length} Fundstellen` : null;
      return h('li', {}, h('span', { class: 'ico', 'aria-hidden': 'true' }, ico),
        h('div', { class: 'main' }, link, h('div', { class: 'meta' }, [label, x.sub, count].filter(Boolean).join(' · ')),
          x.snippet ? h('div', { class: 'snip' }, mark(x.snippet)) : null, list, more));
    })));
}

// Heute dran
function heuteBox(d, isTeacher) {
  const items = d.heute || [];
  const rows = items.map((x) => {
    if (x.kind === 'neu') return h('li', {}, h('span', { class: 'badge neu' }, 'neu'), h('div', { class: 'main' }, h('a', { href: `#/blatt/${x.copyId}` }, x.title), h('div', { class: 'meta' }, x.className)));
    if (x.kind === 'abgabe') return h('li', {}, h('span', { class: 'badge ' + (x.when === 'heute' ? 'due-today' : 'due-soon') }, `Abgabe ${x.when}`), h('div', { class: 'main' }, h('a', { href: `#/blatt/${x.copyId}` }, x.title), h('div', { class: 'meta' }, x.className)));
    if (x.kind === 'abgabe-l') return h('li', {}, h('span', { class: 'badge due-today' }, 'Abgabe heute'), h('div', { class: 'main' }, h('a', { href: `#/klasse/${x.classId}/status/${x.sheetId || ''}` }, x.title), h('div', { class: 'meta' }, `${x.className} · ${x.doneCount}/${x.total} erledigt`)));
    if (x.kind === 'karten') return h('li', {}, h('span', { class: 'badge abgegeben' }, `🃏 ${x.due} fällig`), h('div', { class: 'main' }, h('a', { href: `#/karten/${x.key}` }, x.title), h('div', { class: 'meta' }, `Lernkarten · ${x.learned} von ${x.total} gelernt`)));
    if (x.kind === 'rueckmeldung') return h('li', {}, h('span', { class: 'badge korrigiert' }, '💬 Rückmeldung'), h('div', { class: 'main' }, h('a', { href: `#/blatt/${x.copyId}` }, x.title)));
    return h('li', {}, h('span', { class: 'badge' + (x.exam ? ' due-today' : '') }, x.exam ? '📝 Prüfung' : 'Termin'), h('div', { class: 'main' }, h('span', { style: 'font-weight:600' }, x.title), h('div', { class: 'meta' }, [x.time ? `${x.time} Uhr` : null, x.className].filter(Boolean).join(' · '))));
  });
  // Hinweis auf Benachrichtigungen (einmal ausblendbar)
  let hint = null;
  const sup = pushc.support();
  let dismissed = false;
  try { dismissed = localStorage.getItem('heft-push-hinweis') === 'weg'; } catch {}
  if (!dismissed && (sup.ok ? Notification.permission === 'default' : sup.homescreen)) {
    hint = h('div', { class: 'pushhint' },
      h('span', {}, '🔔 ', sup.ok ? 'Benachrichtigungen bei neuen Blättern, Korrekturen und Pinnwand-Nachrichten?' : sup.why),
      sup.ok ? h('button', { class: 'primary', onclick: async () => {
        try {
          await pushc.enable(api);
          toast('Benachrichtigungen sind eingeschaltet.');
          hint.remove();
        } catch (x) { toast(x.message, true); }
      } }, 'Einschalten') : null,
      h('button', { class: 'x', 'aria-label': 'Hinweis ausblenden', onclick: () => { try { localStorage.setItem('heft-push-hinweis', 'weg'); } catch {} hint.remove(); } }, '×'));
  }
  if (!rows.length && !hint) return null;
  return box('☀', 'Heute dran', {
    children: [rows.length ? h('ul', { class: 'rows' }, rows) : h('p', { class: 'empty' }, isTeacher ? 'Heute steht nichts Besonderes an.' : 'Heute ist nichts fällig. 👍'), hint],
  });
}

async function viewHome() {
  crumbs();
  const [d, classes] = await Promise.all([api('/home'), api('/classes')]);
  applyPendingActions(d, await offline.pendingActions());
  // Nach dem Übertragen offline angelegter Einträge neu laden
  if (!window.__heftSyncHook) {
    window.__heftSyncHook = true;
    window.addEventListener('heft-synced', () => { if (/^#\/?$/.test(location.hash || '#/')) viewHome().catch(() => {}); });
  }
  const isTeacher = me.role !== 'student';
  const reload = () => viewHome().catch((x) => toast(x.message, true));
  const manageable = d.classes.filter((c) => c.canManage);
  const classSelect = (name, withOwn = true) => h('select', { name, 'aria-label': 'Für wen' },
    withOwn ? h('option', { value: '' }, 'nur für mich') : null,
    manageable.map((c) => h('option', { value: c.id }, `Klasse ${c.name}`)));
  // Online sofort; ohne Verbindung auf dem Gerät merken und später übertragen
  const act = async (path, opts = {}) => {
    try {
      await api(path, opts);
    } catch (x) {
      if (!x.offline || !offline.canQueue(path)) return toast(x.message, true);
      await offline.queueAction({ method: opts.method || 'POST', path, body: opts.body || {} });
      toast('Ohne Verbindung gespeichert – wird übertragen, sobald das Gerät wieder online ist.');
    }
    if (notepadFlush) await notepadFlush();
    reload();
  };

  // Kopfband
  const hour = new Date().getHours();
  const hello = hour < 11 ? 'Guten Morgen' : hour < 17 ? 'Hallo' : 'Guten Abend';
  const first = String(me.displayName || '').split(/\s+/)[0];
  const now = new Date();
  const openTotal = d.classes.reduce((a, c) => a + (c.open || 0), 0);
  const actions = [];
  if (d.last) {
    let pg = 0;
    try {
      pg = Number(localStorage.getItem(`heft-seite:${d.last.copyId}`) || 0);
    } catch {}
    actions.push(h('a', { class: 'weiter', href: `#/blatt/${d.last.copyId}` },
      h('span', {}, 'Weiter: ', d.last.title, h('small', {}, [d.last.className, pg ? `Seite ${pg + 1}` : null].filter(Boolean).join(' · '))),
      h('span', { class: 'go', 'aria-hidden': 'true' }, '→')));
  }
  if (!isTeacher && openTotal) actions.push(h('span', { class: 'pill' }, h('b', {}, openTotal), openTotal === 1 ? 'Blatt offen' : 'Blätter offen'));
  if (d.cockpit) actions.push(h('span', { class: 'pill' }, h('b', {}, d.cockpit.toCorrectTotal), 'zu korrigieren'));
  if (d.countdown) {
    const c = d.countdown;
    const day = parseDay(c.date);
    const when = c.days === 0 ? 'heute' : c.days === 1 ? 'morgen' : `in ${c.days} Tagen`;
    actions.push(h('span', { class: 'pill countdown' + (c.days <= 3 ? ' near' : ''), title: `${WOCHENTAG[day.getDay()]} ${day.getDate()}. ${MONAT[day.getMonth()]}${c.time ? ', ' + c.time + ' Uhr' : ''}` },
      '⏱ ', c.title, c.className ? ` (${c.className})` : '', ' ', h('b', {}, when)));
  }
  for (const e of d.exams) {
    actions.push(h('a', { class: 'pill', href: `#/klasse/${e.classId}${isTeacher ? '/pruefungen' : ''}`, style: 'background:var(--jbs-rot)' }, '● Prüfung läuft: ', e.title, ` (${e.className})`));
  }
  // Offline-Bereitschaft (wichtig vor dem Flugmodus / ohne WLAN)
  const offlineInfo = h('div', { class: 'offline-ready', 'aria-live': 'polite' });
  const showReady = (st) => {
    if (!offlineInfo.isConnected && offlineInfo._seen) return false;
    offlineInfo._seen = offlineInfo._seen || offlineInfo.isConnected;
    const r = st?.ready || offline.getReadiness();
    if (!('serviceWorker' in navigator)) offlineInfo.textContent = 'Offline in diesem Browser nicht möglich';
    else if (st?.offline) offlineInfo.textContent = 'Offline – du arbeitest mit dem Stand auf diesem Gerät';
    else if (r.loading) offlineInfo.textContent = `⏳ Offline wird vorbereitet … ${r.done}/${r.total} Blätter`;
    else if (r.shell && r.at) offlineInfo.textContent = `✓ Offline bereit · ${r.total} ${r.total === 1 ? 'Blatt' : 'Blätter'} auf diesem Gerät`;
    else offlineInfo.textContent = '⏳ Offline noch nicht bereit – JBS bitte kurz geöffnet lassen';
    return true;
  };
  const unsub = offline.onChange((st) => { if (showReady(st) === false) unsub(); });
  showReady(null);
  const pizzen = d.classes.map((c) => c.pizza).filter((p) => p?.karte); // ohne Karte: alter Stand vom Gerät
  const hero = h('div', { class: 'hero' + (!isTeacher && d.exams.length ? ' exam' : '') },
    h('div', { class: 'hero-main' },
      h('h1', {}, `${hello}, ${first}`),
      h('div', { class: 'sub' }, `${['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'][now.getDay()]}, ${now.getDate()}. ${MONAT[now.getMonth()]} · `,
        d.classes.filter((c) => !c.staff).map((c) => c.name).join(', ') || 'noch keine Klasse'),
      h('div', { class: 'actions' }, actions, offlineInfo)),
    h('div', { class: 'hero-side' }, weatherBox(h), searchForm()),
    // Klassen-Pizza: eigene Zeile über die ganze Breite. Zum Verschieben diese Zeile an eine andere Stelle setzen
    pizzen.length ? h('div', { class: 'pizza-reihe' }, pizzen.map((p) => pizzaKachel(h, p, { mitName: pizzen.length > 1 }))) : null);

  // Klassen
  const classBox = box('▤', isTeacher ? 'Meine Klassen' : 'Meine Lernportfolios', {
    children: [
      d.classes.length
        ? h('div', { class: 'classgrid' }, d.classes.map((c) => {
          const full = classes.find((x) => x.id === c.id) || {};
          const pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
          return h('a', { class: 'ctile' + (c.staff ? ' staff' : ''), href: `#/klasse/${c.id}` },
            h('div', { class: 'name' }, c.name),
            h('div', { class: 'meta' }, c.staff ? 'gemeinsamer Bereich aller Lehrkräfte'
              : isTeacher ? [full.schoolYear, `${c.students ?? full.students ?? 0} Schüler`].filter(Boolean).join(' · ')
                : `${c.done} von ${c.total} erledigt`),
            !isTeacher && !c.staff ? h('div', { class: 'bar' }, h('i', { style: `width:${pct}%` })) : null,
            h('div', { class: 'badges' },
              c.fresh ? h('span', { class: 'badge neu' }, `${c.fresh} neu`) : null,
              c.open ? h('span', { class: 'badge begonnen' }, `${c.open} offen`) : null,
              c.toCorrect ? h('span', { class: 'badge abgegeben' }, `${c.toCorrect} zu korrigieren`) : null));
        }))
        : h('p', { class: 'empty' }, isTeacher ? 'Noch keine Klassen. Lege unten die erste an.' : 'Du bist noch in keiner Klasse.'),
      d.archived?.length ? h('p', { class: 'muted small', style: 'margin:.7rem 0 0' }, '📦 Archiv: ', ...d.archived.flatMap((c, i) => [i ? ' · ' : '', h('a', { href: `#/klasse/${c.id}` }, c.name)])) : null,
    ],
  });

  // Lehrer-Cockpit
  let cockpit = null;
  if (d.cockpit) {
    cockpit = box('✓', 'Zu korrigieren', {
      action: h('span', { class: 'stat' }, h('b', {}, d.cockpit.toCorrectTotal)),
      children: [
        d.cockpit.questions?.length ? h('ul', { class: 'rows', style: 'margin-bottom:.6rem' }, d.cockpit.questions.map((q) => h('li', {},
          h('span', { class: 'badge due-today' }, '✋ Frage'),
          h('div', { class: 'main' }, h('a', { href: `#/live/${q.sheetId}` }, q.name), h('div', { class: 'meta' }, `${q.className} · ${q.sheetTitle}${q.page != null ? ` · S. ${q.page + 1}` : ''}${q.text ? ` · „${q.text}“` : ''}`))))) : null,
        d.cockpit.toCorrect.length
          ? h('ul', { class: 'rows' }, d.cockpit.toCorrect.map((r) => h('li', {},
            h('div', { class: 'main' }, h('a', { href: `#/klasse/${r.classId}/status/${r.sheetId}` }, r.title), h('div', { class: 'meta' }, `${r.className} · zuletzt ${fmt(r.last)}`)),
            h('span', { class: 'badge abgegeben' }, `${r.n} neu`))))
          : h('p', { class: 'empty' }, 'Alles korrigiert. 👍'),
        d.cockpit.ohneLehrkraft?.length ? h('h3', { style: 'margin:.9rem 0 .2rem;color:var(--jbs-blau);font-size:.95rem' }, 'Abgaben ohne zuständige Lehrkraft') : null,
        d.cockpit.ohneLehrkraft?.length ? h('ul', { class: 'rows' }, d.cockpit.ohneLehrkraft.map((r) => h('li', {},
          h('div', { class: 'main' }, h('a', { href: `#/klasse/${r.classId}/${r.fach == null ? 'pruefungen' : 'mitglieder'}` }, r.fach || (r.fach == null ? 'ohne Fach' : 'für alle Fächer')), h('div', { class: 'meta' }, `${r.className} · ${r.fach == null ? 'bitte das Fach wählen' : 'bitte eine Lehrkraft eintragen'}`)),
          h('span', { class: 'badge neu' }, `${r.n} offen`)))) : null,
        d.cockpit.behind.length ? h('h3', { style: 'margin:.9rem 0 .2rem;color:var(--jbs-blau);font-size:.95rem' }, 'Wer hängt hinterher?') : null,
        d.cockpit.behind.length
          ? h('ul', { class: 'rows' }, d.cockpit.behind.map((r) => h('li', {},
            h('div', { class: 'main' }, h('a', { href: `#/klasse/${r.classId}/status/s${r.id}` }, r.name), h('div', { class: 'meta' }, r.className)),
            h('span', { class: 'badge neu' }, `${r.n} offen`))))
          : null,
        d.cockpit.behind.length ? h('p', { class: 'muted small', style: 'margin:.3rem 0 0' }, 'Offene Blätter nach dem Abgabetermin oder seit über 14 Tagen.') : null,
      ],
    });
  }

  // Termine
  const tForm = h('form', { class: 'add', onsubmit: (e) => {
    e.preventDefault();
    act('/termine', { body: { title: tForm.t.value, date: tForm.d.value, time: tForm.z.value || null, classId: tForm.k?.value || null, exam: tForm.x.checked } });
  } },
  h('input', { name: 't', placeholder: 'Neuer Termin', required: true, maxlength: 120 }),
  h('input', { name: 'd', type: 'date', required: true, value: d.today, 'aria-label': 'Datum' }),
  h('input', { name: 'z', type: 'time', 'aria-label': 'Uhrzeit', style: 'flex:0 1 6.5rem' }),
  manageable.length ? classSelect('k') : null,
  h('label', { class: 'chk', title: 'Mit Countdown auf der Startseite' }, h('input', { type: 'checkbox', name: 'x' }), 'Prüfung'),
  h('button', { class: 'primary' }, '+'));
  const termine = box('📅', 'Termine', {
    children: [d.termine.length
      ? h('ul', { class: 'rows' }, d.termine.slice(0, 12).map((t) => {
        const day = parseDay(t.date);
        const soon = !t.done && daysUntil(t.date) <= 2;
        const dateCls = t.kind === 'abgabe' ? 'abgabe' : t.own ? 'own' : '';
        const meta = t.kind === 'abgabe'
          ? [t.className, 'Abgabe', t.total != null ? `${t.doneCount}/${t.total} erledigt` : t.done ? 'erledigt ✓' : dueText(t.date)]
          : [t.exam ? '📝 Prüfung' : null, t.time ? `${t.time} Uhr` : null, t.own ? 'eigener Termin' : t.className, dueText(t.date), t.wait ? '⟳ wartet auf Verbindung' : null];
        return h('li', { class: t.done ? 'done' : '' },
          h('div', { class: `date ${dateCls}${t.exam ? ' exam' : ''}${soon ? ' soon' : ''}` }, WOCHENTAG[day.getDay()], h('b', {}, day.getDate()), MONAT[day.getMonth()]),
          h('div', { class: 'main' },
            t.kind === 'abgabe' ? h('a', { href: t.copyId ? `#/blatt/${t.copyId}` : `#/klasse/${t.classId}/status` }, t.title) : h('span', { style: 'font-weight:600' }, t.title),
            h('div', { class: 'meta' }, meta.filter(Boolean).join(' · '))),
          t.canDelete ? h('button', { class: 'x', title: 'Termin löschen', 'aria-label': 'Termin löschen', onclick: () => confirm(`„${t.title}“ löschen?`) && act(`/termine/${t.id}`, { method: 'DELETE' }) }, '×') : null);
      }))
      : h('p', { class: 'empty' }, 'Keine Termine in nächster Zeit.')],
    add: tForm,
  });

  // ToDos
  const todoForm = h('form', { class: 'add', onsubmit: (e) => {
    e.preventDefault();
    act('/todos', { body: { text: todoForm.t.value } });
  } }, h('input', { name: 't', placeholder: 'Neues ToDo …', required: true, maxlength: 200 }), h('button', { class: 'primary' }, '+'));
  const doneCount = d.todos.filter((t) => t.done).length;
  const todos = box('☑', 'Meine ToDos', {
    action: doneCount ? h('button', { onclick: () => act('/todos/clear-done', { body: {} }) }, 'Erledigte entfernen') : null,
    children: [d.todos.length
      ? h('ul', { class: 'rows' }, d.todos.map((t) => h('li', { class: t.done ? 'done' : '' },
        h('button', { class: 'check' + (t.done ? ' on' : ''), 'aria-label': t.done ? 'Als offen markieren' : 'Als erledigt markieren', 'aria-pressed': t.done ? 'true' : 'false',
          onclick: () => act(`/todos/${t.id}`, { method: 'PATCH', body: { done: !t.done } }) }, t.done ? '✓' : ''),
        h('div', { class: 'main' }, t.text, t.copyId ? h('div', { class: 'meta' }, '↳ ', h('a', { href: `#/blatt/${t.copyId}`, style: 'font-weight:400' }, t.copyTitle)) : null,
          t.wait ? h('div', { class: 'meta' }, '⟳ wartet auf Verbindung') : null),
        h('button', { class: 'x', 'aria-label': 'ToDo löschen', title: 'Löschen', onclick: () => act(`/todos/${t.id}`, { method: 'DELETE' }) }, '×'))))
      : h('p', { class: 'empty' }, 'Nichts zu tun – oder trag dir etwas ein.')],
    add: todoForm,
  });

  // Links
  const linkForm = h('form', { class: 'add', onsubmit: (e) => {
    e.preventDefault();
    act('/links', { body: { title: linkForm.n.value, url: linkForm.u.value, classId: linkForm.k?.value || null } });
  } },
  h('input', { name: 'n', placeholder: 'Name', maxlength: 60 }),
  h('input', { name: 'u', placeholder: 'https://…', required: true, inputmode: 'url' }),
  manageable.length ? classSelect('k') : null,
  h('button', { class: 'primary' }, '+'));
  const links = box('🔗', 'Wichtige Links', {
    children: [d.links.length
      ? h('div', { class: 'linkgrid' }, d.links.map((l) => h('div', { style: 'position:relative' },
        h('a', { class: 'lk', href: l.url, target: '_blank', rel: 'noopener' },
          h('img', { src: favicon(l.url), alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }),
          h('span', { class: 't' }, l.title, h('span', { class: 'c' }, l.wait ? '⟳ wartet' : l.own ? 'eigener Link' : l.className))),
        l.canDelete ? h('button', { class: 'x', style: 'position:absolute;top:0;right:0;border:0;background:none;color:var(--jbs-dunkelgrau);padding:.1rem .35rem;min-width:0', 'aria-label': `Link ${l.title} löschen`,
          onclick: () => confirm(`Link „${l.title}“ löschen?`) && act(`/links/${l.id}`, { method: 'DELETE' }) }, '×') : null)))
      : h('p', { class: 'empty' }, 'Noch keine Links.')],
    add: linkForm,
  });

  // Pinnwand
  let pinForm = null;
  if (manageable.length) {
    pinForm = h('form', { class: 'add', onsubmit: (e) => {
      e.preventDefault();
      act('/pins', { body: { text: pinForm.t.value, classId: pinForm.k.value } });
    } },
    h('input', { name: 't', placeholder: 'Nachricht an die Klasse, z. B. „Morgen Raum U20“', required: true, maxlength: 500, style: 'flex-basis:100%' }),
    classSelect('k', false),
    h('button', { class: 'primary' }, 'Anheften'));
  }
  const pins = d.pins.length || pinForm
    ? box('📌', 'Pinnwand', {
      children: [d.pins.length
        ? d.pins.map((p) => h('div', { class: 'pin' }, h('p', {}, p.text),
          h('div', { class: 'meta' }, `${p.className} · ${p.author || ''} · ${p.wait ? '⟳ wartet auf Verbindung' : fmt(p.at)}`,
            p.canDelete ? h('button', { class: 'x', style: 'border:0;background:none;color:var(--jbs-dunkelgrau);padding:0 .2rem;min-width:0', 'aria-label': 'Nachricht entfernen',
              onclick: () => act(`/pins/${p.id}`, { method: 'DELETE' }) }, '×') : null)))
        : h('p', { class: 'empty' }, 'Noch keine Nachrichten.')],
      add: pinForm,
    })
    : null;

  const heute = heuteBox(d, isTeacher);
  const notes = notepadBox(d.notepad || { text: '', strokes: [] });
  const left = [heute, cockpit, classBox, termine];
  const right = [pins, todos, notes, links];
  if (!isTeacher) {
    left.splice(0, 3, heute, d.pins.length ? pins : null, termine, classBox);
    right.splice(0, right.length, todos, notes, links);
  }
  const out = [h('div', { class: 'home' }, hero, h('div', { class: 'col' }, left.filter(Boolean)), h('div', { class: 'col' }, right.filter(Boolean)))];

  if (me.role === 'admin' || me.fachbereiche?.length) {
    const msg = h('p', { class: 'error' });
    const f = h(
      'form',
      {
        class: 'card',
        style: 'margin-top:1rem',
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            const r = await api('/classes', { body: { name: f.cname.value, schoolYear: f.year.value, fachbereich: Number(f.dep.value) || null, joinAsTeacher: f.own.checked } });
            location.hash = `#/klasse/${r.id}/mitglieder`;
          } catch (x) {
            msg.textContent = x.message;
          }
        },
      },
      h('h2', { style: 'margin-top:0' }, 'Neue Klasse'),
      h('p', { class: 'muted small' }, 'Der Name muss dem Ordnernamen im Material-Repo entsprechen, z. B. TAI11.'),
      h('div', { class: 'row' },
        h('input', { name: 'cname', placeholder: 'Klassenname', required: true }),
        h('input', { name: 'year', placeholder: 'Schuljahr, z. B. 2026/27' }),
        h('select', { name: 'dep', 'aria-label': 'Fachbereich' }, h('option', { value: '' }, 'Fachbereich nach dem Namen'), (me.fachbereiche || []).map((x) => h('option', { value: x.id }, x.name))),
        h('button', { class: 'primary' }, 'Anlegen')
      ),
      h('label', { class: 'small', style: 'display:block;margin-top:.6rem' }, h('input', { type: 'checkbox', name: 'own', style: 'width:auto' }), ' Ich leite diese Klasse und unterrichte dort (Fächer danach unter „Mitglieder“ einschränken)'),
      msg
    );
    out.push(f);
  }
  if (me.role === 'admin') out.push(await adminTeachers(), await adminWebapps(), backupCard(), deleteCard({ h, api, toast }), protocolCard({ h, api, fmt }));
  $app.replaceChildren(...out);
}

async function adminTeachers() {
  const list = await api('/teachers');
  const result = h('div');
  const f = h(
    'form',
    {
      class: 'row',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const r = await api('/teachers', { body: { displayName: f.dn.value, username: f.un.value } });
          result.replaceChildren(credTable([r]));
          f.reset();
        } catch (x) {
          toast(x.message, true);
        }
      },
    },
    h('input', { name: 'dn', placeholder: 'Name, z. B. Anna Huber', required: true }),
    h('input', { name: 'un', placeholder: 'Benutzername (optional)' }),
    h('button', { class: 'primary' }, 'Lehrkraft anlegen')
  );
  return h(
    'div',
    { class: 'card' },
    h('h2', { style: 'margin-top:0' }, 'Lehrkräfte (Administration)'),
    h('table', { class: 'list' }, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Benutzername'), h('th', {}, 'Rolle'), h('th', {}, '')),
      list.map((t) => h('tr', {}, h('td', {}, t.displayName), h('td', {}, t.username), h('td', {}, t.role === 'admin' ? 'Admin' : 'Lehrkraft'),
        h('td', { style: 'text-align:right' }, t.ldap ? h('span', { class: 'muted small' }, 'LLDAP') : t.id !== me.id ? h('button', { onclick: async () => {
          if (!confirm(`Neues Passwort für ${t.displayName} erzeugen? Das alte gilt dann nicht mehr.`)) return;
          try {
            result.replaceChildren(credTable([await api(`/users/${t.id}/reset-password`, { body: {} })]));
          } catch (x) {
            toast(x.message, true);
          }
        } }, 'Passwort zurücksetzen') : null)))),
    h('div', { style: 'margin-top:1rem' }, f),
    result
  );
}

async function adminWebapps() {
  const box = h('div');
  const render = async () => {
    const apps = await api('/webapps');
    box.replaceChildren(h('table', { class: 'list' },
      h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Kennung (app:)'), h('th', {}, 'Adresse'), h('th', {}, 'Secret'), h('th', {}, '')),
      apps.map((a) => h('tr', {},
        h('td', {}, a.name), h('td', {}, h('code', {}, a.key)), h('td', { class: 'small' }, a.baseUrl),
        h('td', { class: 'secret' }, a.secret),
        h('td', { style: 'text-align:right;white-space:nowrap' },
          h('button', { onclick: async () => {
            if (!confirm(`Neues Secret für ${a.name} erzeugen? Die App muss danach das neue Secret bekommen.`)) return;
            await api(`/webapps/${a.key}/secret`, { body: {} });
            render();
          } }, 'Neues Secret'),
          a.key !== 'demo' ? h('button', { class: 'danger', onclick: async () => {
            if (!confirm(`${a.name} entfernen?`)) return;
            await api(`/webapps/${a.key}`, { method: 'DELETE' });
            render();
          } }, 'Entfernen') : null)))));
  };
  await render();
  const f = h('form', {
    class: 'row',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('/webapps', { body: { name: f.wn.value, key: f.wk.value, baseUrl: f.wu.value } });
        f.reset();
        render();
      } catch (x) {
        toast(x.message, true);
      }
    },
  },
  h('input', { name: 'wn', placeholder: 'Name, z. B. Netzwerk-Rallye', required: true }),
  h('input', { name: 'wk', placeholder: 'Kennung, z. B. netzwerk-rally', required: true }),
  h('input', { name: 'wu', placeholder: 'https://rallye.example.de/', required: true, style: 'min-width:16rem' }),
  h('button', { class: 'primary' }, 'Webapp registrieren'));
  return h('div', { class: 'card' },
    h('h2', { style: 'margin-top:0' }, 'Webapps (Administration)'),
    h('p', { class: 'muted small' }, 'Jede eigene Webapp bekommt eine Kennung und ein Secret. Mit dem Secret prüft die App das Anmelde-Token und signiert ihr Ergebnis. Anleitung: WEBAPPS.md im Repo.'),
    box, h('div', { style: 'margin-top:1rem' }, f), await appKlassen());
}

// Klassen ankreuzen, die das Heft in den Apps anlegt (src/app-klassen.js)
async function appKlassen() {
  const box = h('div');
  const render = (d) => {
    const haken = d.klassen.map((k) => h('label', { style: 'display:inline-flex;align-items:center;gap:.4rem;margin:0 1rem .4rem 0' },
      h('input', { type: 'checkbox', value: k.id, checked: k.an }), `${k.name}${k.schoolYear && !k.archived ? ` (${k.schoolYear})` : ''}`));
    const knopf = h('button', { class: 'primary', onclick: async () => {
      knopf.disabled = true;
      try {
        const ids = haken.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => Number(i.value));
        render(await api('/webapps/klassen', { method: 'PUT', body: { ids } }));
        toast('Gespeichert. Wie es in den Apps aussieht, steht unten.');
      } catch (x) {
        toast(x.message, true);
        knopf.disabled = false;
      }
    } }, 'Speichern und senden');
    box.replaceChildren(
      d.klassen.length ? h('div', {}, haken) : h('p', { class: 'muted' }, 'Noch keine Klasse angelegt.'),
      knopf,
      d.apps.some((a) => a.stand) ? h('table', { class: 'list', style: 'margin-top:.8rem' },
        h('tr', {}, h('th', {}, 'App'), h('th', {}, 'Letzte Übertragung'), h('th', {}, 'Ergebnis')),
        d.apps.map((a) => h('tr', {}, h('td', {}, a.name),
          h('td', { class: 'small' }, a.stand ? new Date(a.stand.zeit).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–'),
          h('td', { class: 'small' }, a.stand ? `${a.stand.ok ? '✓' : '⚠'} ${a.stand.text}` : '–')))) : '');
  };
  render(await api('/webapps/klassen'));
  return h('div', {},
    h('h3', {}, 'Klassen in die Apps übernehmen'),
    h('p', { class: 'muted small' }, 'Angekreuzte Klassen legt das Heft in den Apps an und hält Name, Schuljahr und Archiv aktuell. Übertragen werden keine Schülerdaten. Abwählen löscht in den Apps nichts. Die LLDAP-Gruppe der Schüler muss so heißen wie die Klasse.'),
    box);
}

function credTable(rows) {
  return h(
    'div',
    { class: 'card' },
    h('p', {}, h('strong', {}, 'Zugangsdaten – nur jetzt sichtbar. '), 'Bitte ausdrucken oder notieren.'),
    h('table', { class: 'list credentials' },
      h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Benutzername'), h('th', {}, 'Passwort')),
      rows.map((r) => h('tr', {}, h('td', {}, r.displayName), h('td', {}, r.username), h('td', {}, r.password)))
    ),
    h('div', { class: 'row no-print', style: 'margin-top:.75rem' }, h('button', { onclick: () => window.print() }, 'Drucken'))
  );
}

function classTabs(cls, active, teacher) {
  if (active === 'material' && cls.themen) active = 'themen';
  const tabs = [['heft', teacher ? 'Notizbuch' : 'Mein Lernportfolio']];
  tabs.push(['auftraege', 'Aufträge'], ['karten', 'Lernkarten'], ['vokabeln', 'Vokabeln'], ['lernstand', 'Lernstand']);
  if (teacher) tabs.splice(2, 0, ['praesentationen', 'Präsentationen'], ['pruefungen', 'Prüfungen']);
  if (teacher && !cls.archived) tabs.splice(4, 0, ['unterricht', 'Unterricht']);
  if (teacher) tabs.push(['status', 'Statusmatrix'], ['mitglieder', 'Mitglieder']);
  if (teacher && !cls.archived) tabs.push(cls.themen ? ['themen', cls.neueThemen ? `Themen (${cls.neueThemen} neu)` : 'Themen'] : ['material', 'Material']);
  return h('nav', { class: 'tabs' }, tabs.map(([k, l]) => h('a', { href: `#/klasse/${cls.id}/${k}`, class: k === active ? 'active' : '' }, l)));
}

// Abgabetermin eines Blatts (Lehrkraft): Datum wählen oder entfernen
function dueControl(it) {
  const wrap = h('span', { class: 'due-ctl' });
  const render = () => {
    wrap.replaceChildren(...[
      it.dueDate ? dueBadge(it.dueDate) : null,
      h('label', { class: 'due-pick', title: it.dueDate ? 'Abgabetermin ändern' : 'Abgabetermin festlegen', onclick: (e) => {
        const inp = e.currentTarget.querySelector('input');
        if (e.target !== inp && inp.showPicker) { e.preventDefault(); try { inp.showPicker(); } catch {} }
      } },
        it.dueDate ? '✎' : '📅 Termin',
        h('input', { type: 'date', value: it.dueDate || '', 'aria-label': `Abgabetermin für ${it.title}`, onchange: async (e) => {
          try {
            const r = await api(`/sheets/${it.id}/due`, { method: 'PUT', body: { date: e.target.value || null } });
            it.dueDate = r.date;
            render();
            toast(r.date ? `Abgabe ${dueText(r.date)}` : 'Abgabetermin entfernt.');
          } catch (x) {
            toast(x.message, true);
          }
        } })),
      it.dueDate ? h('button', { class: 'x-mini', title: 'Abgabetermin entfernen', 'aria-label': 'Abgabetermin entfernen', onclick: async () => {
        await api(`/sheets/${it.id}/due`, { method: 'PUT', body: { date: null } });
        it.dueDate = null;
        render();
      } }, '×') : null].filter(Boolean));
  };
  render();
  return wrap;
}

async function viewClass(id, tab = 'heft', sub = '') {
  const nb = await api(`/classes/${id}/notebook`);
  const cls = nb.class;
  crumbs({ label: cls.name, href: `#/klasse/${cls.id}` });
  const head = [h('h1', {}, cls.name, cls.schoolYear ? h('span', { class: 'muted', style: 'font-weight:400' }, ` · ${cls.schoolYear}`) : null), classTabs(cls, tab, nb.teacher)];
  if (cls.archived) head.push(h('div', { class: 'banner info', style: 'margin-bottom:1rem;border-radius:6px' }, cls.frueher ? '📦 Deine frühere Klasse. Was du hier gemacht hast, bleibt dir zum Lesen. Alles andere ist in deine neue Klasse mitgekommen.' : '📦 Archiv – dieses Lernportfolio ist aus einem früheren Schuljahr und nur noch zum Lesen.'));

  if (tab === 'status' && nb.teacher) return $app.replaceChildren(...head, await matrixView(cls, sub));
  // Alte Adresse …/material führt ebenfalls hierher
  if ((tab === 'themen' || tab === 'material') && nb.teacher && !cls.archived) {
    const reload = () => viewClass(id, tab);
    return $app.replaceChildren(...head, await materialView(cls, cls.themen ? await themenView(cls, { h, api, toast }, reload) : null, reload));
  }
  if (tab === 'praesentationen' && nb.teacher) return $app.replaceChildren(...head, slidesView(nb));
  if (tab === 'pruefungen' && nb.teacher) return $app.replaceChildren(...head, examsView(nb, () => viewClass(id, tab)));
  if (tab === 'unterricht' && nb.teacher) return $app.replaceChildren(...head, await toolsView(cls, { h, api, toast }));
  if (tab === 'auftraege' && (nb.teacher || !cls.examRunning)) return $app.replaceChildren(...head, await jobsView(cls, { h, api, toast }, nb.teacher));
  if (tab === 'lernstand' && !cls.examRunning) return $app.replaceChildren(...head, await kompetenzCard(cls, { h, api, toast }), await progressView(cls, { h, api }));
  if (tab === 'karten' && !cls.examRunning) return $app.replaceChildren(...head, await decksView(cls, { api, h, toast }));
  if (tab === 'vokabeln' && !cls.examRunning) return $app.replaceChildren(...head, await vocabView(cls, { api, h, toast }, sub || 'lehrkraft'));
  if (tab === 'mitglieder' && nb.teacher) return $app.replaceChildren(...head, await membersView(cls));

  // Gemeinsame Seiten gibt es nur online – offline die zuletzt bekannte Liste oder keine
  const bd = await api(`/classes/${cls.id}/boards`).catch((x) => { if (x.offline) return { boards: [], locked: false }; throw x; });
  const body = [];
  const examMode = !nb.teacher && cls.examRunning;
  if (!nb.teacher) watchExam(id, tab, cls.examRunning, nb);
  if (examMode) {
    body.push(h('div', { class: 'banner exam', style: 'margin-bottom:1rem;border-radius:6px' }, '📝 Prüfung läuft. Das übrige Lernportfolio ist bis zum Einsammeln gesperrt.'));
  } else if (!nb.teacher) {
    body.push(
      h('div', { class: 'row', style: 'margin-bottom:1rem' },
        h('a', { class: 'btn', href: `/api/classes/${cls.id}/heft.pdf`, target: '_blank', rel: 'noopener' }, '⤓ Ganzes Lernportfolio als PDF'),
        cls.archived ? null : h('a', { class: 'btn', href: '#/woche', title: 'Was habe ich diese Woche gemacht? Zum Kopieren, z. B. für das Berichtsheft' }, '🗓 Wochenrückblick'),
        cls.archived ? null : h('a', { class: 'btn', href: `#/verpasst/${cls.id}`, title: 'Du hast gefehlt? Hier siehst du, was dran war und was noch offen ist' }, '🤒 Das habe ich verpasst'),
        h('button', { onclick: () => newBoard(cls.id, false) }, '+ Neue Seite'),
        h('button', { title: 'Papier abfotografieren: Rand wird erkannt, gerade gerückt, Text erkannt – als eigene Seite(n) im Lernportfolio', onclick: () => scanToBoard(cls.id) }, '📷 Seiten scannen')
      )
    );
  } else {
    body.push(
      h('div', { class: 'row', style: 'margin-bottom:1rem' },
        h('button', {
          class: bd.locked ? 'danger' : '',
          title: 'Sperrt eigene geteilte Seiten und den Zusammenarbeitsbereich für die Schüler, z. B. während einer Prüfung',
          onclick: async () => {
            await api(`/classes/${cls.id}/sharing`, { method: 'PUT', body: { locked: !bd.locked } });
            toast(bd.locked ? 'Teilen wieder erlaubt.' : 'Teilen und Zusammenarbeit gesperrt.');
            viewClass(id, tab);
          },
        }, bd.locked ? '🔒 Teilen gesperrt – entsperren' : '🔓 Teilen sperren'),
        h('button', { title: 'Leere Tafel zeigen – die Schüler folgen live. Ein Arbeitsblatt präsentierst du über seine Vorschau.', onclick: () => startPresent({ classId: cls.id }) }, '▶ Tafel präsentieren'),
        cls.archived || !cls.themen ? null : h('button', {
          title: 'Die Schüler können ihr Lernportfolio dann auch als Pfad oder Karte ansehen. Jeder wählt selbst, am Anfang steht die Liste.',
          onclick: async () => {
            await api(`/classes/${cls.id}/lernpfad`, { method: 'PUT', body: { an: !cls.lernpfad } });
            toast(cls.lernpfad ? 'Die Klasse sieht nur noch die Liste.' : 'Die Klasse kann jetzt zwischen Liste, Pfad und Karte wählen.');
            viewClass(id, tab);
          },
        }, cls.lernpfad ? '🧭 Pfad und Karte ausschalten' : '🧭 Pfad und Karte einschalten')
      )
    );
    const pizza = cls.archived ? null : await api(`/classes/${cls.id}/pizza`).catch(() => null);
    if (pizza?.karte) body.push(h('div', { class: 'pizza-reihe lehrer' }, pizzaKachel(h, pizza, { beamer })));
  }
  if (bd.locked && !nb.teacher && !examMode) {
    body.push(h('div', { class: 'banner info', style: 'margin-bottom:1rem;border-radius:6px' }, '🔒 Teilen und Zusammenarbeit sind gerade von der Lehrkraft gesperrt.'));
  }
  if (!nb.sections.length) {
    body.push(h('p', { class: 'muted' }, nb.teacher
      ? (cls.themen ? 'Noch keine Themen. Kreuze im Reiter „Themen“ an, was die Klasse bekommt.' : 'Noch kein Material. Lege im Material-Repo einen Ordner mit dem Klassennamen an (siehe Reiter „Material“).')
      : 'Noch keine Arbeitsblätter.'));
  }
  const oldOwn = nb.sections.find((x) => x.area === 'eigene');
  const tree = { children: new Map(), lists: [], items: [] };
  let treeSlot = null;
  if (nb.teacher) {
    // Prüfungen haben bei Lehrkräften einen eigenen Reiter; hier nur der Hinweis, solange eine läuft
    const running = nb.sections.filter((x) => x.area === 'pruefung').flatMap((x) => x.items).find((i) => i.examState === 'laeuft');
    if (running) body.push(h('a', { class: 'jnow', href: `#/klasse/${cls.id}/pruefungen` }, h('b', {}, '📝 Prüfung läuft: ', running.title), h('span', {}, 'zum Reiter „Prüfungen“')));
  }
  for (const sec of nb.sections.filter((x) => x.area !== 'eigene' && !(nb.teacher && x.area === 'pruefung'))) {
    // Präsentationen aus dem Lehrerbereich stehen im eigenen Reiter
    const shown = sec.area === 'lehrer' ? sec.items.filter((it) => !isSlides(it, sec)) : sec.items;
    if (sec.area === 'lehrer' && !shown.length) continue;
    const items = shown.map((it) => {
      if (sec.area === 'pruefung') return examStudentItem(it);
      if (nb.teacher) {
        return h('li', {},
          h('div', { class: 'title' }, h('a', { href: it.kind === 'karten' ? `#/karten/s${it.id}` : `#/vorschau/${it.id}` }, it.kind === 'karten' ? '🃏 ' : '', it.title),
            it.kind === 'webapp' ? h('span', { class: 'badge points', style: 'margin-left:.5rem' }, 'Webapp') : null,
            it.kind === 'karten' ? h('span', { class: 'badge points', style: 'margin-left:.5rem' }, 'Lernkarten') : null,
            it.kind === 'file' ? h('a', { class: 'badge points', style: 'margin-left:.5rem', href: `/api/sheets/${it.id}/download` }, '⤓ Download') : null,
            it.fieldCount ? h('span', { class: 'badge points', style: 'margin-left:.5rem' }, `${it.fieldCount} Lösungsfelder`) : null,
            it.html ? h('a', { class: 'badge points', style: 'margin-left:.5rem', href: `/api/sheets/${it.id}/sheet.html`, target: '_blank' }, '🌐 im Browser') : null,
            h('div', { class: 'muted small' }, it.path)),
          sec.area === 'bibliothek' && it.kind !== 'file' && it.kind !== 'karten' ? dueControl(it) : null,
          sec.area === 'bibliothek' ? h('span', { class: 'muted small' }, `${it.checked ? `${it.checked} kontrolliert · ` : ''}${it.submitted} abgegeben · ${it.corrected} korrigiert · ${it.copies} Schüler`) : h('span', { class: 'badge' }, 'nur Lehrkräfte'),
          it.kind === 'pdf' && sec.area === 'bibliothek' && !cls.archived ? submitRules(it, it.fieldCount) : null,
          it.kind === 'pdf' && sec.area === 'bibliothek' ? h('a', { class: 'btn', href: `#/live/${it.id}`, title: 'Live-Blick: alle Schülerblätter auf einen Blick, mit Fragen' }, '👁 Live') : null,
          it.kind === 'pdf' && sec.area === 'bibliothek' && it.fieldCount ? h('a', { class: 'btn', href: `#/fehler/${it.id}`, title: 'Fehlerübersicht: Welche Aufgaben waren oft falsch? Ohne Namen.' }, '📊 Fehler') : null,
          it.kind === 'pdf' ? h('button', { title: 'Als gemeinsame Seite in den Zusammenarbeitsbereich stellen', onclick: () => toBoard(cls, it) }, '👥 Gruppenarbeit') : null
        );
      }
      if (it.kind === 'karten') {
        return h('li', {},
          h('div', { class: 'title' }, h('a', { href: `#/karten/s${it.id}` }, '🃏 ', it.title)),
          h('span', { class: 'badge points' }, 'Lernkarten'),
          it.maxScore ? h('span', { class: 'muted small' }, `${fmtNum(it.score || 0)} von ${fmtNum(it.maxScore)} gelernt`) : h('span', { class: 'badge neu' }, 'neu'));
      }
      if (it.kind === 'file') {
        return h('li', {},
          h('div', { class: 'title' }, h('a', { href: `/api/copies/${it.copyId}/download`, onclick: () => setTimeout(() => viewClass(id, tab), 1500) }, '⤓ ', it.title),
            it.updateAvailable ? h('span', { class: 'badge neu', style: 'margin-left:.5rem' }, 'neue Version') : null),
          h('span', { class: 'badge points' }, 'Download'),
          it.status === 'offen' ? h('span', { class: 'muted small' }, 'noch nicht geladen') : h('span', { class: 'badge abgegeben' }, 'geladen'));
      }
      return h('li', {},
        h('div', { class: 'title' },
          it.html
            ? h('a', { href: `/api/copies/${it.copyId}/sheet.html`, target: '_blank', title: 'Im eigenen Browserfenster öffnen' }, '🌐 ', it.title)
            : h('a', { href: `#/blatt/${it.copyId}` }, it.title),
          it.html ? h('a', { class: 'muted small', style: 'margin-left:.6rem', href: `#/blatt/${it.copyId}` }, 'als Seite im Lernportfolio') : null,
          it.updateAvailable ? h('span', { class: 'badge neu', style: 'margin-left:.5rem' }, 'neue Version') : null),
        it.kind === 'webapp' ? h('span', { class: 'badge points' }, 'Webapp') : null,
        it.dueDate ? dueBadge(it.dueDate, !!it.done) : null,
        it.feedbackNew ? h('span', { class: 'badge korrigiert', title: 'Neue Rückmeldung der Lehrkraft' }, '💬 Rückmeldung') : null,
        it.maxScore != null && it.score != null && (it.kind === 'webapp' || it.runs || ['abgegeben', 'korrigiert'].includes(it.status))
          ? h('span', { class: 'badge points' }, `${fmtNum(it.score)}/${fmtNum(it.maxScore)} P.`)
          : null,
        it.kind === 'blank' ? h('span', { class: 'muted small' }, 'eigene Seite') : it.runs && it.status === 'begonnen' ? badge('kontrolliert') : badge(it.status),
        it.mustSubmit && ['offen', 'begonnen'].includes(it.status) ? h('span', { class: 'badge neu' }, 'Abgabe nötig') : null
      );
    });
    const list = items.length ? h('ul', { class: 'sheet-list' }, items) : h('p', { class: 'muted small' }, 'Noch nichts hier.');
    // Material aus Ordnern: aufklappbarer Baum wie im Material-Repo (LF › Kapitel › …)
    // Lehrerbereich: ein eigener Ast „Lehrerbereich › LF › Kapitel“ unter dem Material
    if ((sec.area === 'bibliothek' || sec.area === 'lehrer') && sec.folder) {
      const titles = sec.title.split(' › ');
      const parts = sec.area === 'lehrer' ? titles : sec.folder.split('/');
      let node = tree;
      parts.forEach((p, k) => {
        if (!node.children.has(p)) node.children.set(p, { title: titles[k] || p, key: parts.slice(0, k + 1).join('/'), children: new Map(), lists: [], items: [] });
        node = node.children.get(p);
      });
      node.lists.push(list);
      node.items.push(...shown);
      if (!treeSlot) {
        treeSlot = h('div', { class: 'tree' });
        body.push(treeSlot);
      }
      continue;
    }
    body.push(h('div', { class: 'section' + (sec.title.includes(' › ') ? ' sub' : '') }, sectionHead(sec.title), list));
  }
  if (treeSlot) treeSlot.append(...underSubjects(h, cls, [...tree.children.values()], treeNames, (n) => renderFolder(n, cls.id, nb.teacher, 0)));
  if (treeSlot && cls.lernpfad && !examMode) {
    // Umschalter in die Knopfzeile: Schüler ganz links, Lehrkräfte ganz rechts
    const [umschalter, platz] = ansichten(nb, treeSlot, { h, api, toast, me });
    const zeile = body.find((x) => x.classList.contains('row'));
    if (nb.teacher) zeile.append(umschalter); else zeile.prepend(umschalter);
    body.splice(body.indexOf(treeSlot), 0, platz);
  }

  if (examMode) return $app.replaceChildren(...head, ...body);

  // ---------- Gemeinsame Seiten ----------
  const boardItem = (b) =>
    h('li', {},
      h('div', { class: 'title' }, h('a', { href: `#/seite/${b.id}` }, b.title),
        !b.mine && b.ownerName ? h('div', { class: 'muted small' }, `von ${b.ownerName}`) : null),
      h('span', { class: 'badge points' }, boardLabel(b)),
      h('span', { class: 'muted small' }, fmt(b.updatedAt)));
  const list = (items, empty) => (items.length ? h('ul', { class: 'sheet-list' }, items) : h('p', { class: 'muted small' }, empty));
  const area = bd.boards.filter((b) => b.inArea);
  const sectionAreaHead = h('h3', { class: 'row', style: 'justify-content:space-between' }, 'Zusammenarbeitsbereich',
    !bd.locked || nb.teacher ? h('button', { onclick: () => newBoard(cls.id, true) }, '+ Seite') : null);
  if (nb.teacher) {
    body.push(h('div', { class: 'section' }, sectionAreaHead, list(area.map(boardItem), 'Noch keine Seiten. „+ Seite“ legt eine leere Seite an, „👥 Gruppenarbeit“ bei einem Blatt legt es hier ab.')));
    body.push(h('div', { class: 'section' }, h('h3', {}, 'Geteilte Seiten der Schüler'), list(bd.boards.filter((b) => !b.inArea).map(boardItem), 'Keine Seiten geteilt.')));
  } else {
    const own = bd.boards.filter((b) => b.mine && !b.inArea).map(boardItem);
    const oldItems = (oldOwn?.items || []).map((it) => h('li', {}, h('div', { class: 'title' }, h('a', { href: `#/blatt/${it.copyId}` }, it.title)), h('span', { class: 'muted small' }, 'eigene Seite')));
    body.push(h('div', { class: 'section' }, h('h3', {}, 'Eigene Seiten'), list([...own, ...oldItems], 'Mit „+ Neue Seite“ legst du eine Seite an. Teilen kannst du sie in der Seite mit „👥 Teilen“.')));
    const shared = bd.boards.filter((b) => !b.mine && !b.inArea);
    if (shared.length) body.push(h('div', { class: 'section' }, h('h3', {}, 'Mit mir geteilt'), list(shared.map(boardItem), '')));
    body.push(h('div', { class: 'section' }, sectionAreaHead, list(area.map(boardItem), bd.locked ? 'Gerade gesperrt.' : 'Noch keine Seiten – leg die erste an.')));
  }
  $app.replaceChildren(...head, ...body);
}

// Ordner oder Titel des obersten Ordners: daran hängt das Fach
const treeNames = (n) => [n.title, n.key.split('/').pop()];

// Aufklappbarer Ordner; Zustand je Klasse und Ordner (beim Start der App alles zugeklappt)
function renderFolder(node, classId, teacher, depth, infoOf) {
  const all = [];
  const collect = (n) => {
    all.push(...n.items);
    n.children.forEach(collect);
  };
  collect(node);
  const key = `heft-ordner:${classId}:${node.key}`;
  const open$ = all.filter((i) => ['offen', 'begonnen'].includes(i.status) && !i.done && i.kind !== 'file').length;
  const own = infoOf?.(all);
  const info = own ? own.text : teacher
    ? `${all.length} ${all.length === 1 ? 'Eintrag' : 'Einträge'}`
    : open$ ? `${open$} offen` : all.length ? 'alles erledigt' : '';
  const d = h('details', { class: `folder depth-${Math.min(depth, 3)}` },
    h('summary', {}, h('span', { class: 'ftitle' }, node.title), info ? h('span', { class: `finfo${own?.todo || (!teacher && open$) ? ' todo' : ''}` }, info) : null),
    ...node.lists,
    ...[...node.children.values()].map((c) => renderFolder(c, classId, teacher, depth + 1, infoOf)));
  return foldable(d, key);
}

// "LF2 IT-Technik › Hardware": übergeordnete Ordner klein davor
function sectionHead(title) {
  const parts = title.split(' › ');
  const last = parts.pop();
  return h('h3', {}, parts.length ? h('span', { class: 'muted', style: 'font-weight:400' }, parts.join(' › ') + ' › ') : null, last);
}

// ---------- Präsentationen (Lehrkraft) ----------
// erkannt am Namen („2.1.1 PR Grundlagen …“, „PPT …“, „Präsentation …“) oder an einem Ordner „Präsentationen“
const isSlides = (it, sec) => it.kind === 'pdf' && (/(^|[^A-Za-zÄÖÜäöüß])(PR|PPT|Pr(ä|ae)sentation(en)?)(?![A-Za-zÄÖÜäöüß])/.test(it.title.normalize('NFC')) || /(^|\/)[\d\s._-]*pr(ä|ae)sentation(en)?(\/|$)/i.test((sec.folder || '').normalize('NFC')));
function slidesView(nb) {
  const cls = nb.class;
  const tree = { children: new Map(), lists: [], items: [] };
  for (const sec of nb.sections.filter((x) => x.area === 'lehrer' || x.area === 'bibliothek')) {
    const items = sec.items.filter((it) => isSlides(it, sec));
    if (!items.length) continue;
    // „Lehrerbereich“ und ein Ordner „Präsentationen“ sind keine eigene Ebene
    const path = (sec.title || '').split(' › ').filter((t, k) => t && !(k === 0 && t === 'Lehrerbereich') && !/^[\d\s._-]*pr(ä|ae)sentation(en)?$/i.test(t.normalize('NFC')));
    let node = tree;
    path.forEach((t, k) => {
      if (!node.children.has(t)) node.children.set(t, { title: t, key: `praesentationen/${path.slice(0, k + 1).join('/')}`, children: new Map(), lists: [], items: [] });
      node = node.children.get(t);
    });
    node.items.push(...items);
    node.lists.push(h('ul', { class: 'sheet-list' }, items.map((it) => h('li', {},
      h('div', { class: 'title' }, h('a', { href: `#/vorschau/${it.id}` }, it.title), it.fieldCount ? h('span', { class: 'badge points', style: 'margin-left:.5rem' }, `${it.fieldCount} Lösungsfelder`) : null),
      cls.archived ? null : presentRights(it),
      cls.archived ? null : h('button', { title: 'Als gemeinsame Seite in den Zusammenarbeitsbereich stellen', onclick: () => toBoard(cls, it) }, '👥 Gruppenarbeit'),
      ...(cls.archived ? [] : presentButtons(it, cls.id))))));
  }
  if (!tree.items.length && !tree.children.size && !tree.lists.length) return h('p', { class: 'muted' }, 'Noch keine Präsentationen. Lege sie im Material-Repo in den Ordner „_Lehrer“ des Kapitels, mit „PR“ im Namen, z. B. „2.1.1 PR Grundlagen.pptx“.');
  const info = (all) => ({ text: `${all.length} ${all.length === 1 ? 'Präsentation' : 'Präsentationen'}` });
  return h('div', { class: 'tree' },
    cls.archived ? null : h('p', { class: 'small' }, h('button', { title: 'PowerPoint oder Datei herunterladen – gilt für dieses Gerät', onclick: () => openDialog(null) }, '⚙ Womit präsentieren?')),
    tree.lists, underSubjects(h, cls, [...tree.children.values()], treeNames, (n) => renderFolder(n, cls.id, true, 0, info)));
}
async function toBoard(cls, it) {
  try {
    const r = await api(`/classes/${cls.id}/boards`, { body: { inArea: true, sheetId: it.id } });
    toast('Im Zusammenarbeitsbereich abgelegt.');
    location.hash = `#/seite/${r.id}`;
  } catch (x) { toast(x.message, true); }
}

// ---------- Prüfungen ----------
const EXAM_LABEL = { bereit: 'bereit', laeuft: 'läuft', eingesammelt: 'eingesammelt', freigegeben: 'freigegeben' };

// Reiter „Prüfungen“ (Lehrkraft): Laufendes oben, darunter je Fach eine aufklappbare Zeile mit allen Prüfungen
function examsView(nb, refresh) {
  const cls = nb.class;
  const wrap = h('div');
  const running = [];
  const groups = new Map((cls.pruefungsFaecher || []).map((f) => [f.fach, []]));
  // Ohne Fach (Ordner „Prüfungen“ der Klasse): nach Unterordner, bis die Leitung ein Fach wählt
  const open = new Map();
  const EXAM_DIR = /^(\d+[\s._-]*)?(prüfung|pruefung|prüfungen|pruefungen|klausur|klausuren|leistungsnachweis|leistungsnachweise)$/i;
  for (const sec of nb.sections.filter((x) => x.area === 'pruefung')) {
    const names = (sec.title || '').split(' › ');
    const sub = (sec.folder || '').split('/').map((p, k) => (p && !EXAM_DIR.test(p.normalize('NFC').trim()) ? names[k] || p : '')).filter(Boolean).join(' › ');
    for (const it of sec.items) {
      const [map, key] = it.fach ? [groups, it.fach] : [open, sub || 'Ohne Fach'];
      if (it.examState === 'laeuft') running.push(it);
      else (map.get(key) || map.set(key, []).get(key)).push(it);
    }
  }
  const order = (it) => { const l = examFields(cls, it); const i = l.findIndex((x) => x.folder === it.lernfeld); return i < 0 ? l.length : i; };
  for (const list of groups.values()) list.sort((a, b) => order(a) - order(b));
  const info = (all) => {
    const todo = all.reduce((n, i) => n + (i.examState === 'eingesammelt' ? i.submitted : 0), 0);
    return { text: todo ? `${todo} zu korrigieren` : `${all.length} ${all.length === 1 ? 'Prüfung' : 'Prüfungen'}`, todo: !!todo };
  };
  if (running.length) wrap.append(h('div', { class: 'section' }, h('h3', {}, 'Läuft gerade'), h('ul', { class: 'sheet-list' }, running.map((it) => examTeacherItem(it, cls, refresh)))));
  const folders = [...[...open].map((g) => ['ohne', ...g]), ...[...groups].map((g) => ['fach', ...g])].filter(([, , items]) => items.length);
  if (folders.length) wrap.append(h('div', { class: 'tree' }, folders.map(([art, title, items]) =>
    renderFolder({ title, key: `pruefungen/${art}/${title}`, children: new Map(), items, lists: [h('ul', { class: 'sheet-list' }, items.map((it) => examTeacherItem(it, cls, refresh)))] }, cls.id, true, 0, info))));
  if (!running.length && !folders.length) wrap.append(h('p', { class: 'muted' }, 'Noch keine Prüfungen. Lege sie im Material-Repo in den Ordner „00_Prüfungen“ des Fachs. Schüler sehen sie erst, wenn du sie startest.'));
  return wrap;
}

// Lernfelder im Fach der Prüfung; allgemeinbildende Fächer haben keine
const examFields = (cls, it) => (cls.pruefungsFaecher || []).find((f) => f.fach === it.fach)?.lernfelder || [];

function examTeacherItem(it, cls, refresh) {
  const st = it.examState || 'bereit';
  const act = async (path, msg, confirmText, body = {}) => {
    if (confirmText && !confirm(confirmText)) return;
    try {
      await api(`/exams/${it.id}/${path}`, { body });
      toast(msg);
      refresh();
    } catch (x) {
      toast(x.message, true);
    }
  };
  const buttons = [];
  if (st === 'bereit' && it.kind === 'pdf') buttons.push(h('button', { class: 'primary', onclick: () => act('start', 'Prüfung gestartet.', `„${it.title}“ jetzt für ${cls.name} starten? Die Schüler sehen dann nur noch die Prüfung.`) }, '▶ Starten'));
  const panel = h('div', { class: 'exampanel', hidden: true });
  if (st === 'laeuft') {
    buttons.push(h('button', { onclick: () => { panel.hidden = !panel.hidden; if (!panel.hidden) examPanel(it, cls, panel, refresh); } }, '👥 Schüler & Zeit'));
    buttons.push(h('button', { class: 'danger', onclick: () => collectDialog(it, refresh) }, '■ Einsammeln'));
  }
  if (st === 'eingesammelt') buttons.push(h('button', { onclick: () => act('release', 'Freigegeben: Schüler sehen ihre korrigierte Prüfung.', 'Korrektur für die Schüler freigeben?') }, '👁 Freigeben'));
  if (st === 'freigegeben') buttons.push(h('button', { onclick: () => act('release', 'Freigabe zurückgenommen.', null, { back: true }) }, 'Freigabe zurücknehmen'));
  if (st === 'eingesammelt' || st === 'freigegeben') {
    buttons.push(it.examHidden
      ? h('button', { onclick: () => act('hide', 'Wieder bei den Schülern im Lernportfolio.', null, { hidden: false }) }, '↩ Wieder einblenden')
      : h('button', { title: 'Bei den Schülern aus dem Lernportfolio nehmen. Bei dir bleibt alles erhalten.', onclick: () => act('hide', 'Bei den Schülern ausgeblendet.', 'Prüfung bei allen Schülern aus dem Lernportfolio nehmen? Bei dir bleibt sie mit Korrektur erhalten.', { hidden: true }) }, '🙈 Bei Schülern ausblenden'));
  }
  if (st !== 'bereit') buttons.push(h('a', { class: 'btn', href: `/api/exams/${it.id}/export.zip`, title: 'Alle Prüfungen als PDF (je Schüler und gesamt) in einer ZIP-Datei' }, '⤓ ZIP'));
  if (st === 'eingesammelt' || st === 'freigegeben') buttons.push(h('button', { class: 'danger', onclick: () => examSaveDelete(it, cls, refresh) }, '⤓ Als PDF sichern und löschen …'));
  // Art (für alle) und Lernfeld (nur die des Fachs)
  const choice = (name, key, options) => {
    const sel = h('select', { 'aria-label': `${name} der Prüfung ${it.title}`, title: name, disabled: !!cls.archived, onchange: async () => {
      try {
        await api(`/exams/${it.id}/angaben`, { method: 'PUT', body: { [key]: sel.value } });
        it[key] = sel.value;
        sel.querySelector('option[value=""]')?.remove();
        toast(`${name} gespeichert.`);
      } catch (x) { sel.value = it[key] || ''; toast(x.message, true); }
    } }, it[key] ? null : h('option', { value: '' }, `${name} wählen …`), options.map(([v, l]) => h('option', { value: v, selected: v === it[key] }, l)));
    return sel;
  };
  const art = choice('Art', 'art', (cls.pruefungsArten || []).map((a) => [a, a]));
  const fields = examFields(cls, it);
  const lernfeld = fields.length ? choice('Lernfeld', 'lernfeld', fields.map((l) => [l.folder, l.title])) : null;
  // Das Fach kommt aus dem Ordner. Nur wenn es dort keines gibt oder jemand es von Hand gewählt hat, steht es zur Wahl.
  const fach = cls.leitung && cls.faecher?.length && !cls.archived && (!it.fach || it.fachVonHand) ? h('select', { 'aria-label': `Fach der Prüfung ${it.title}`, title: 'Lehrkräfte dieses Fachs sehen und korrigieren die Prüfung', onchange: async () => {
    try { await api(`/exams/${it.id}/fach`, { method: 'PUT', body: { fach: fach.value } }); toast('Fach gespeichert.'); } catch (x) { toast(x.message, true); }
    refresh();
  } }, h('option', { value: '' }, 'Fach wählen …'), cls.faecher.map((f) => h('option', { value: f, selected: f === it.fach }, f))) : null;
  const progress = st === 'bereit' ? (it.examDeletedAt ? `Abgaben als PDF gesichert und gelöscht am ${fmt(it.examDeletedAt)}` : 'noch nicht gestartet') : `${it.submitted + it.corrected} von ${it.copies} abgegeben · ${it.corrected} korrigiert`;
  return h('li', {},
    h('div', { class: 'title' }, h('a', { href: `#/vorschau/${it.id}` }, it.title),
      it.fieldCount ? h('span', { class: 'badge points', style: 'margin-left:.5rem' }, `${it.fieldCount} Felder`) : null,
      h('div', { class: 'muted small' }, progress)),
    h('span', { class: 'examsel' }, fach, art, lernfeld),
    h('span', { class: `badge exam-${st}` }, EXAM_LABEL[st]),
    it.examHidden ? h('span', { class: 'badge', title: 'Schüler sehen diese Prüfung nicht mehr' }, 'ausgeblendet') : null,
    h('span', { class: 'row', style: 'gap:.4rem' }, buttons),
    panel);
}

// Prüfung abschließen: erst die PDFs herunterladen, dann (mit eigener Bestätigung) alle Abgaben löschen
function examSaveDelete(it, cls, refresh) {
  let stand = null;
  const info = h('p', { class: 'small', 'aria-live': 'polite' });
  const ok = h('input', { type: 'checkbox', disabled: true, onchange: () => { del.disabled = !ok.checked; } });
  const del = h('button', { class: 'danger', disabled: true, onclick: async () => {
    if (!confirm(`Alle Abgaben von „${it.title}“ in ${cls.name} endgültig löschen?\nDas lässt sich nicht rückgängig machen.`)) return;
    del.disabled = true;
    try {
      const r = await api(`/exams/${it.id}/loeschen`, { body: { gesichert: true, stand } });
      toast(`${r.abgaben} Abgaben gelöscht.`);
      box.remove();
      refresh();
    } catch (x) { info.className = 'error small'; info.textContent = x.message; ok.checked = false; }
  } }, 'Abgaben löschen …');
  const load = h('button', { class: 'primary', onclick: async () => {
    load.disabled = ok.disabled = del.disabled = true;
    ok.checked = false;
    stand = null;
    info.className = 'small';
    info.textContent = '⏳ PDFs werden erstellt …';
    try {
      const res = await fetch(`/api/exams/${it.id}/export.zip`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Herunterladen fehlgeschlagen.');
      const blob = await res.blob();
      const soll = Number(res.headers.get('Content-Length'));
      if (!blob.size || (soll && !res.headers.get('Content-Encoding') && soll !== blob.size)) throw new Error('Die Datei ist nicht vollständig angekommen. Bitte noch einmal herunterladen.');
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: `${cls.name} ${it.title}.zip`.replace(/[\\/:*?"<>|]+/g, ' ') });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      stand = res.headers.get('X-Heft-Stand');
      ok.disabled = false;
      info.textContent = '✓ Heruntergeladen. Bitte die ZIP öffnen und kurz prüfen, ob alle Prüfungen da sind.';
    } catch (x) {
      info.className = 'error small';
      info.textContent = x.message;
    }
    load.disabled = false;
  } }, '⤓ PDFs herunterladen');
  const box = h('div', { class: 'modal-back', onclick: (e) => e.target === box && box.remove() });
  box.append(h('div', { class: 'modal', style: 'max-width:520px' },
    h('h2', { style: 'margin-top:0' }, 'Prüfung sichern und löschen'),
    h('p', {}, `„${it.title}“, ${cls.name}: ${it.submitted + it.corrected} von ${it.copies} abgegeben, ${it.corrected} korrigiert.`),
    it.submitted ? h('p', { class: 'error small' }, `${it.submitted} ${it.submitted === 1 ? 'Abgabe ist' : 'Abgaben sind'} noch nicht als korrigiert markiert.`) : null,
    h('p', {}, h('b', {}, '1. Sichern')), h('p', { class: 'small' }, 'Die ZIP enthält eine PDF je Schüler, eine PDF mit allen Prüfungen und eine Übersicht der Ergebnisse.'), load, info,
    h('p', {}, h('b', {}, '2. Löschen')), h('p', { class: 'small' }, 'Danach sehen auch die Schüler ihre Prüfung und die Punkte nicht mehr. Leistungsnachweise hebt die Schule zwei Jahre auf, gezählt ab Ende des Schuljahres. Das gilt jetzt für deine PDFs.'),
    h('label', { class: 'chk' }, ok, ' Ich habe die PDFs geöffnet und sicher abgelegt.'),
    h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:.8rem' }, h('button', { onclick: () => box.remove() }, 'Schließen'), del)));
  document.body.append(box);
}

// Einsammeln: alle oder nur wer keinen Zeitzuschlag hat
async function collectDialog(it, refresh) {
  let e;
  try { e = await api(`/exams/${it.id}`); } catch (x) { return toast(x.message, true); }
  const open = e.copies.filter((c) => ['offen', 'begonnen'].includes(c.status));
  const withExtra = open.filter((c) => c.extra.percent || c.extra.minutes || c.extra.adhoc);
  const run = async (body, msg) => {
    try {
      const r = await api(`/exams/${it.id}/collect`, { body });
      toast(r.state === 'eingesammelt' ? 'Eingesammelt. Das Lernportfolio ist wieder frei.' : msg.replace('{n}', r.eingesammelt));
      box.remove();
      refresh();
    } catch (x) { toast(x.message, true); }
  };
  const box = h('div', { class: 'modal-back', onclick: (ev) => ev.target === box && box.remove() });
  box.append(h('div', { class: 'modal', style: 'max-width:480px' },
    h('h2', { style: 'margin-top:0' }, 'Prüfung einsammeln'),
    h('p', {}, `${open.length} von ${e.copies.length} haben noch nicht abgegeben.`),
    withExtra.length ? h('p', { class: 'muted small' }, `Mit Zeitzuschlag: ${withExtra.map((c) => c.name).join(', ')}`) : null,
    h('div', { style: 'display:flex;flex-direction:column;gap:.5rem;margin-top:.8rem' },
      withExtra.length ? h('button', { class: 'primary', onclick: () => run({ ohneZuschlag: true }, '{n} eingesammelt – wer Zeitzuschlag hat, schreibt weiter.') }, `Alle ohne Zeitzuschlag einsammeln (${open.length - withExtra.length})`) : null,
      h('button', { class: withExtra.length ? 'danger' : 'primary danger', onclick: () => run({}, '{n} eingesammelt.') }, `Alle einsammeln (${open.length})`),
      h('button', { onclick: () => box.remove() }, 'Abbrechen – noch weiterschreiben lassen'))));
  document.body.append(box);
}

// Schüler einer laufenden Prüfung: Restzeit (mit Zeitzuschlag), Extra-Minuten, einzeln einsammeln
async function examPanel(it, cls, panel, refresh) {
  let e;
  try { e = await api(`/exams/${it.id}`); } catch (x) { panel.textContent = x.message; return; }
  const t = e.timer;
  const offset = t ? t.now - Date.now() : 0;
  const ms = (c) => {
    if (!t) return null;
    const extra = Math.round(t.total * 1000 * (c.extra.percent / 100)) + (c.extra.minutes + c.extra.adhoc) * 60000;
    return t.pausedLeft != null ? t.pausedLeft + extra : Math.max(0, t.endsAt + extra - (Date.now() + offset));
  };
  const fmtMs = (v) => { const s = Math.ceil(v / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const rows = e.copies.map((c) => {
    const open = ['offen', 'begonnen'].includes(c.status);
    const ex = [c.extra.percent ? `+${c.extra.percent} %` : null, c.extra.minutes ? `+${c.extra.minutes} min` : null, c.extra.adhoc ? `+${c.extra.adhoc} min heute` : null].filter(Boolean).join(' ');
    const rest = h('span', { class: 'rest', 'data-copy': c.id });
    return h('tr', {},
      h('td', {}, c.name), h('td', {}, badge(c.status)), h('td', { class: 'small' }, ex || '–'), h('td', {}, open ? rest : ''),
      h('td', { class: 'nowrap', style: 'text-align:right' },
        open ? h('button', { title: 'Nur für diesen Schüler 5 Minuten mehr', onclick: async () => { await api(`/exams/${it.id}/extra`, { body: { studentId: c.studentId, minutes: 5 } }).catch((x) => toast(x.message, true)); examPanel(it, cls, panel, refresh); } }, '+5 min') : null,
        open ? h('button', { onclick: async () => {
          if (!confirm(`${c.name} jetzt einsammeln?`)) return;
          try { const r = await api(`/exams/${it.id}/collect`, { body: { students: [c.studentId] } }); toast('Eingesammelt.'); r.state === 'eingesammelt' ? refresh() : examPanel(it, cls, panel, refresh); } catch (x) { toast(x.message, true); }
        } }, 'Einsammeln') : null));
  });
  panel.replaceChildren(
    h('p', { class: 'muted small', style: 'margin:.3rem 0' }, t ? (t.collect ? 'Timer läuft – bei 0 wird automatisch eingesammelt, Zeitzuschläge laufen weiter.' : 'Timer läuft – bei 0 wird nichts eingesammelt, du entscheidest selbst.') : 'Kein Timer – Restzeit gibt es mit dem Timer im Reiter „Unterricht“. Zeitzuschläge stellst du unter „Mitglieder“ ein.'),
    h('table', { class: 'list' }, h('tr', {}, h('th', {}, 'Schüler/in'), h('th', {}, 'Status'), h('th', {}, 'Zeitzuschlag'), h('th', {}, 'Restzeit'), h('th', {}, '')), rows));
  const tick = () => {
    if (!panel.isConnected || panel.hidden) return clearInterval(panel._iv);
    for (const el of panel.querySelectorAll('.rest')) {
      const c = e.copies.find((x) => String(x.id) === el.dataset.copy);
      const v = c && ms(c);
      el.textContent = v == null ? '–' : v === 0 ? 'Zeit um' : fmtMs(v);
      el.classList.toggle('over', v === 0);
    }
  };
  clearInterval(panel._iv);
  panel._iv = setInterval(tick, 1000);
  tick();
}

function examStudentItem(it) {
  const st = it.examState;
  if (st === 'eingesammelt') {
    return h('li', {}, h('div', { class: 'title' }, it.title), h('span', { class: 'badge exam-eingesammelt' }, 'wird korrigiert'));
  }
  return h('li', {},
    h('div', { class: 'title' }, h('a', { href: `#/blatt/${it.copyId}` }, '📝 ', it.title)),
    st === 'freigegeben' && it.maxScore != null && it.score != null ? h('span', { class: 'badge points' }, `${fmtNum(it.score)}/${fmtNum(it.maxScore)} P.`) : null,
    st === 'laeuft' ? h('span', { class: 'badge exam-laeuft' }, it.status === 'abgegeben' ? 'abgegeben' : 'Prüfung läuft') : badge(it.status));
}

// Schüler: Start und Ende einer Prüfung ohne Neuladen mitbekommen
let examWatch = null;
function watchExam(classId, tab, running, nb) {
  clearInterval(examWatch);
  const sig = (n) => JSON.stringify([n.class.examRunning, n.sections.filter((x) => x.area === 'pruefung').map((x) => x.items.map((i) => [i.id, i.examState]))]);
  const before = sig(nb);
  examWatch = setInterval(async () => {
    if (!location.hash.startsWith(`#/klasse/${classId}`) || document.hidden) return;
    try {
      const n = await api(`/classes/${classId}/notebook`);
      if (sig(n) !== before) {
        clearInterval(examWatch);
        viewClass(classId, tab);
      }
    } catch {
      /* später nochmal */
    }
  }, 10000);
}

function boardLabel(b) {
  if (b.inArea) return 'für alle';
  if (b.shareClass) return 'mit Klasse geteilt';
  if (b.shares?.length) return `geteilt mit ${b.shares.length}`;
  return 'privat';
}

function newBoard(classId, inArea) {
  const box = h('div', { class: 'modal-back', onclick: (e) => e.target === box && box.remove() });
  const title = h('input', { value: inArea ? 'Gruppenarbeit' : 'Notizen', style: 'width:100%' });
  const tpl = h('select', {}, [['kariert', 'kariert'], ['liniert', 'liniert'], ['punktiert', 'Punktraster'], ['millimeter', 'Millimeterpapier'], ['cornell', 'Cornell-Notizen'], ['isometrisch', 'isometrisch'], ['blanko', 'leer']]
    .map(([v, l]) => h('option', { value: v }, l)));
  const create = async () => {
    try {
      const r = await api(`/classes/${classId}/boards`, { body: { inArea, title: title.value, template: tpl.value } });
      box.remove();
      location.hash = `#/seite/${r.id}`;
    } catch (x) {
      toast(x.message, true);
    }
  };
  title.addEventListener('keydown', (e) => e.key === 'Enter' && create());
  box.append(h('div', { class: 'modal' },
    h('h2', { style: 'margin-top:0' }, inArea ? 'Neue Seite im Zusammenarbeitsbereich' : 'Neue eigene Seite'),
    h('label', {}, 'Titel'), title,
    h('label', {}, 'Vorlage'), tpl,
    h('p', { class: 'muted small' }, inArea ? 'Alle aus der Klasse können diese Seite bearbeiten.' : 'Die Seite ist zuerst privat. Teilen kannst du sie in der Seite mit „👥 Teilen“.'),
    h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { onclick: () => box.remove() }, 'Abbrechen'), h('button', { class: 'primary', onclick: create }, 'Anlegen'))));
  document.body.append(box);
  title.select();
}

async function newBlank(classId, template) {
  const title = prompt('Titel der Seite:', template === 'kariert' ? 'Rechnungen' : 'Notizen');
  if (title === null) return;
  const r = await api(`/classes/${classId}/blank`, { body: { template, title } });
  location.hash = `#/blatt/${r.copyId}`;
}

// focus: Blatt-ID (Spalte) oder „s“ + Schüler-ID (Zeile), zu der gesprungen wird
async function matrixView(cls, focus = '') {
  const m = await api(`/classes/${cls.id}/matrix`);
  if (!m.students.length || !m.sheets.length) {
    return h('p', { class: 'muted' }, !m.students.length ? 'Noch keine Schüler in der Klasse.' : 'Noch keine Arbeitsblätter verteilt.');
  }
  const byKey = new Map(m.cells.map((c) => [`${c.studentId}:${c.sheetId}`, c]));
  const thead = h('thead', {}, h('tr', {}, h('th', {}, 'Schüler'),
    m.sheets.map((s) => h('th', { title: s.title, 'data-sheet': s.id }, h('span', { class: 'sec' }, s.section + (s.kind === 'webapp' ? ' · Webapp' : s.kind === 'file' ? ' · Download' : '')), s.title)),
    h('th', {}, 'Lernportfolio')));
  const tbody = h('tbody', {}, m.students.map((st) =>
    h('tr', { 'data-student': st.id }, h('th', {}, st.name),
      m.sheets.map((s) => {
        const c = byKey.get(`${st.id}:${s.id}`);
        if (!c) return h('td', {}, '–');
        const time = c.status === 'korrigiert' ? c.correctedAt : c.status === 'abgegeben' ? c.submittedAt : c.status === 'begonnen' ? (c.lastEdit || c.startedAt) : null;
        const tip = [`begonnen: ${fmt(c.startedAt) || '–'}`, `zuletzt bearbeitet: ${fmt(c.lastEdit) || '–'}`, `abgegeben: ${fmt(c.submittedAt) || '–'}`, `korrigiert: ${fmt(c.correctedAt) || '–'}`,
          ...(c.runs || []).map((r, k) => `${k + 1}. Durchgang (${fmt(r.at)}): ${fmtNum(r.score)}/${fmtNum(r.max)} P.${r.total > 1 ? `, ${r.filled} von ${r.total} ausgefüllt` : ''}${r.kind === 'abgabe' ? ', Abgabe' : ''}${r.afterSolution ? ', nach Lösung' : ''}`)].join('\n');
        // Selbstkorrektur: Punkte aller Durchgänge (höchstens die letzten vier), 💡 = Lösung angesehen
        const runs = c.runs || [];
        const seen = runs.findIndex((r) => r.afterSolution);
        const chain = runs.map((r, k) => `${k === seen ? '💡 ' : ''}${fmtNum(r.score)}`).slice(-4).join(' → ');
        const checked = runs.length && c.status === 'begonnen';
        const pts = runs.length ? h('span', { class: 't' }, `${runs.length > 4 ? '… ' : ''}${chain} / ${fmtNum(runs[runs.length - 1].max)} P.`) : c.maxScore != null && c.score != null ? h('span', { class: 't' }, `${fmtNum(c.score)}/${fmtNum(c.maxScore)} ${s.kind === 'karten' ? 'gelernt' : 'P.'}`) : null;
        if (s.kind === 'karten') return h('td', { class: `cell ${c.status}`, title: 'Lernkarten: gelernt = mindestens in Fach 4' }, c.status === 'offen' ? 'offen' : 'lernt', pts);
        if (s.kind === 'file') {
          return h('td', { class: `cell ${c.status}`, title: c.startedAt ? `heruntergeladen: ${fmt(c.startedAt)}` : 'noch nicht heruntergeladen' },
            c.status === 'offen' ? 'offen' : 'geladen', c.startedAt ? h('span', { class: 't' }, fmt(c.startedAt)) : null);
        }
        return h('td', { class: `cell ${checked ? 'kontrolliert' : c.status}`, title: tip, 'data-sheet': s.id, onclick: () => (location.hash = `#/blatt/${c.id}`) }, checked ? 'kontrolliert' : STATUS_LABEL[c.status], pts, time ? h('span', { class: 't' }, fmt(time)) : null);
      }),
      h('td', {}, h('a', { href: `/api/classes/${cls.id}/heft.pdf?student=${st.id}`, target: '_blank', rel: 'noopener', title: 'Lernportfolio als PDF' }, '⤓ PDF'))
    )));
  const tfoot = h('tfoot', {}, h('tr', {}, h('td', {}, ''),
    m.sheets.map((s) => {
      const cs = m.cells.filter((c) => c.sheetId === s.id);
      const n = (st) => cs.filter((c) => c.status === st).length;
      const k = cs.filter((c) => c.runs?.length && c.status === 'begonnen').length;
      return h('td', {}, `${n('abgegeben') + n('korrigiert')}/${cs.length} abgegeben`, k ? h('span', { class: 't' }, `${k} selbst kontrolliert`) : null);
    }), h('td', {})));
  const wrap = h('div', { class: 'matrix-wrap' }, h('table', { class: 'matrix' }, thead, tbody, tfoot));
  if (focus) requestAnimationFrame(() => focusMatrix(wrap, focus));
  return h('div', {},
    h('div', { class: 'row', style: 'margin-bottom:.6rem' },
      h('a', { class: 'btn', href: `/api/classes/${cls.id}/punkte.xlsx`, download: '' }, '⤓ Punkte als Excel'),
      h('span', { class: 'muted small' }, 'Ein Reiter pro Lernfeld, dazu eine Übersicht in Prozent.')),
    h('div', { class: 'legend' }, ['offen', 'begonnen', 'kontrolliert', 'abgegeben', 'korrigiert'].map(badge),
      h('span', { class: 'muted small' }, 'Klick auf eine Zelle öffnet das Blatt des Schülers. Zeitstempel und alle Durchgänge beim Überfahren; 💡 = ab hier war die Lösung angesehen.')),
    wrap);
}
// Tabelle zur gesuchten Spalte bzw. Zeile rollen (feste Kopfzeile und Namensspalte beachten) und kurz hervorheben
function focusMatrix(wrap, focus) {
  const row = focus.startsWith('s') ? wrap.querySelector(`tr[data-student="${CSS.escape(focus.slice(1))}"]`) : null;
  const col = row ? null : wrap.querySelector(`thead th[data-sheet="${CSS.escape(focus)}"]`);
  const cells = row ? [...row.children] : col ? [...wrap.querySelectorAll(`[data-sheet="${CSS.escape(focus)}"]`)] : [];
  if (!cells.length) return;
  const target = row ? row.querySelector('td.offen, td.begonnen') || row.children[1] : cells.find((c) => c.classList.contains('abgegeben')) || col;
  const box = wrap.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  const left = wrap.querySelector('thead th').offsetWidth;
  const top = wrap.querySelector('thead').offsetHeight;
  wrap.scrollLeft += r.left - box.left - left - Math.max(0, (box.width - left - r.width) / 2);
  if (target !== col) wrap.scrollTop += r.top - box.top - top - Math.max(0, (box.height - top - r.height) / 2);
  wrap.scrollIntoView({ block: 'nearest' });
  cells.forEach((c) => c.classList.add('focus'));
  if (!row) cells.filter((c) => c.classList.contains('abgegeben')).forEach((c) => c.classList.add('todo'));
}

async function membersView(cls) {
  // Lehrerklasse: alle Lehrkräfte sind Teilnehmende, hier verteilt der Admin die Rollen
  if (cls.themen === false) return h('div', {}, await staffRoles({ h, api, toast }));
  const teachers = await teachersCard(cls, { h, api, toast, me });
  const members = await api(`/classes/${cls.id}/members`);
  const students = (rows) => rows.filter((u) => u.role === 'student');
  let extras = new Map();
  try { extras = new Map((await api(`/classes/${cls.id}/zeitzuschlag`)).map((x) => [x.userId, x])); } catch {}
  if (!cls.leitung) {
    const zuschlag = (x) => (x ? [x.percent ? `+${x.percent} %` : '', x.minutes ? `+${x.minutes} min` : ''].filter(Boolean).join(' ') : '–');
    return h('div', {}, teachers, h('h2', {}, 'Schüler'),
      h('table', { class: 'list' }, h('tr', {}, h('th', {}, 'Name'), h('th', { title: 'Nachteilsausgleich bei Prüfungen, festgelegt von der Klassenleitung' }, 'Zeitzuschlag')),
        students(members).map((u) => h('tr', {}, h('td', {}, u.displayName), h('td', {}, zuschlag(extras.get(u.id)))))));
  }
  const result = h('div');
  const addStudents = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const r = await api(`/classes/${cls.id}/students`, { body: { names: addStudents.names.value } });
        addStudents.reset();
        result.replaceChildren(credTable(r.created));
        toast(`${r.created.length} Schüler angelegt.`);
        refreshList();
      } catch (x) {
        toast(x.message, true);
      }
    },
  },
  h('label', {}, 'Schüler hinzufügen – ein Name pro Zeile („Vorname Nachname“)'),
  h('textarea', { name: 'names', placeholder: 'Olena Kovalenko\nMehmet Yilmaz\n…' }),
  h('div', { style: 'margin-top:.5rem' }, h('button', { class: 'primary' }, 'Konten anlegen')));

  const listBox = h('div');
  const extraCell = (u) => {
    const x = extras.get(u.id) || { percent: 0, minutes: 0 };
    const save = async () => {
      try {
        const r = await api(`/classes/${cls.id}/zeitzuschlag`, { method: 'PUT', body: { userId: u.id, percent: pc.value, minutes: mi.value } });
        extras.set(u.id, { userId: u.id, ...r });
        toast(r.percent || r.minutes ? `Zeitzuschlag für ${u.displayName} gespeichert.` : `Kein Zeitzuschlag mehr für ${u.displayName}.`);
      } catch (e) { toast(e.message, true); }
    };
    const pc = h('input', { type: 'number', min: 0, max: 200, step: 5, value: x.percent || '', placeholder: '0', style: 'width:4rem', 'aria-label': `Zeitzuschlag in Prozent für ${u.displayName}`, onchange: save });
    const mi = h('input', { type: 'number', min: 0, max: 240, value: x.minutes || '', placeholder: '0', style: 'width:4rem', 'aria-label': `Zeitzuschlag in Minuten für ${u.displayName}`, onchange: save });
    return h('td', { class: 'nowrap', title: 'Nachteilsausgleich bei Prüfungen: Prozent der Bearbeitungszeit und/oder feste Minuten' }, '+', pc, ' % ', '+', mi, ' min');
  };
  let wechselKlassen = [];
  try { if (!cls.archived) wechselKlassen = (await api(`/classes/${cls.id}/wechsel`)).klassen; } catch {}
  const wechselDialog = (u) => {
    const wahl = h('select', { required: '' }, h('option', { value: '' }, 'Klasse auswählen …'), wechselKlassen.map((c) => h('option', { value: c.id }, c.name)));
    const d = h('dialog', { class: 'vdlg' }, h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const ziel = wahl.selectedOptions[0].textContent;
      try {
        const r = await api(`/classes/${cls.id}/wechsel`, { body: { userId: u.id, nach: Number(wahl.value) } });
        d.close();
        const blatt = (n) => (n === 1 ? '1 bearbeitetes Blatt' : `${n} bearbeitete Blätter`);
        result.replaceChildren(h('div', { class: 'banner info' }, `${u.displayName} ist jetzt in ${ziel}. ${blatt(r.mit)} mitgenommen.`,
          r.dort ? ` ${blatt(r.dort)} gibt es in ${ziel} nicht, zum Beispiel Prüfungen: Das bleibt in ${cls.name} lesbar.` : '',
          r.doppelt ? ` ${blatt(r.doppelt)} war in beiden Klassen bearbeitet: Beide Stände bleiben erhalten.` : '',
          u.ldap ? ` Ändere auch die Gruppe in LLDAP auf ${ziel}.` : ''));
        refreshList();
      } catch (x) { toast(x.message, true); }
    } },
    h('h3', {}, `${u.displayName}: Klasse wechseln`),
    h('p', { class: 'small' }, 'Bearbeitete Blätter, eigene Seiten, Lernkarten, Vokabeln und Zeitzuschlag kommen mit. Prüfungen und Aufträge bleiben hier und sind für den Schüler weiter lesbar. Es wird nichts gelöscht.'),
    h('label', {}, 'Neue Klasse', wahl),
    h('div', { class: 'row', style: 'margin-top:.9rem;justify-content:flex-end' }, h('button', { type: 'button', onclick: () => d.close() }, 'Abbrechen'), h('button', { class: 'primary' }, 'Wechseln'))));
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
  };
  function renderList(rows) {
    listBox.replaceChildren(h('table', { class: 'list' },
      h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Benutzername'), h('th', { title: 'Nachteilsausgleich: gilt bei Prüfungen mit Timer' }, 'Zeitzuschlag'), h('th', {}, '')),
      students(rows).map((u) => h('tr', {},
        h('td', {}, u.displayName), h('td', {}, u.username), extraCell(u),
        h('td', { style: 'text-align:right' },
          u.ldap ? h('span', { class: 'muted small' }, 'LLDAP') : u.role === 'student' ? h('button', { onclick: async () => {
            if (!confirm(`Neues Passwort für ${u.displayName} erzeugen?`)) return;
            const r = await api(`/users/${u.id}/reset-password`, { body: {} });
            result.replaceChildren(credTable([r]));
          } }, 'Passwort zurücksetzen') : null,
          ' ',
          wechselKlassen.length ? h('button', { title: 'In eine andere Klasse, mit dem bisherigen Stand', onclick: () => wechselDialog(u) }, 'Klasse wechseln …') : null,
          ' ',
          u.id !== me.id ? h('button', { class: 'danger', onclick: async () => {
            if (!confirm(`${u.displayName} aus der Klasse entfernen?\n\nDas ist für Schüler, die die Schule verlassen: Ohne Klasse beginnt die Löschfrist. Für eine andere Klasse nimm „Klasse wechseln …“, dann kommt der Stand mit.`)) return;
            await api(`/classes/${cls.id}/members/${u.id}`, { method: 'DELETE' });
            refreshList();
          } }, 'Entfernen') : null)
      ))));
  }
  async function refreshList() {
    renderList(await api(`/classes/${cls.id}/members`));
  }
  renderList(members);
  const daten = h('form', { class: 'card', style: 'margin-top:1.2rem', onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api(`/classes/${cls.id}/daten`, { method: 'PUT', body: { schoolYear: daten.sy.value, beruf: daten.beruf.value } });
      cls.schoolYear = daten.sy.value;
      cls.beruf = daten.beruf.value;
      toast('Klassendaten gespeichert.');
    } catch (x) { toast(x.message, true); }
  } },
  h('h3', { style: 'margin-top:0' }, 'Klassendaten'),
  h('p', { class: 'muted small' }, 'Stehen auf dem Deckblatt des Lernportfolio-PDFs.'),
  h('div', { class: 'row' },
    h('label', { style: 'flex:0 0 9rem;display:flex;flex-direction:column;gap:.2rem' }, 'Schuljahr', h('input', { name: 'sy', value: cls.schoolYear || '', placeholder: '2026/27' })),
    h('label', { style: 'flex:1;min-width:16rem;display:flex;flex-direction:column;gap:.2rem' }, 'Ausbildungsberuf', h('input', { name: 'beruf', value: cls.beruf || '', placeholder: cls.berufGuess || 'z. B. Fachinformatiker/in für Systemintegration' })),
    h('button', { class: 'primary', style: 'align-self:flex-end' }, 'Speichern')));
  return h('div', {},
    result,
    teachers,
    h('div', { class: 'card' }, addStudents),
    h('h2', {}, 'Schüler'),
    listBox,
    daten);
}

// Abgleich, Informationen und Protokoll: stehen im Reiter „Themen“ (Lehrerklasse: Reiter „Material“, dort ohne Tabelle)
async function materialView(cls, topics, reload) {
  const info = await api('/sync/log');
  const logBox = h('div', { class: 'log' });
  const renderLog = (rows) => logBox.replaceChildren(...rows.map((r) => h('div', { class: r.level }, `${fmt(r.at)}  ${r.message}`)));
  renderLog(info.log);
  const btn = h('button', { class: 'primary', onclick: async () => {
    btn.disabled = true;
    btn.textContent = 'Gleiche ab …';
    try {
      const r = await api('/sync', { body: {} });
      toast(`${r.neu} neu, ${r.aktualisiert} aktualisiert, ${r.verteilt} Kopien verteilt${r.fehler ? `, ${r.fehler} Fehler` : ''}`, !!r.fehler);
      reload();
    } catch (x) {
      toast(x.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Jetzt abgleichen';
    }
  } }, 'Jetzt abgleichen');
  // Admin: Blätter, die nicht mehr im Material-Repo liegen, endgültig löschen
  let removedCard = null;
  if (me.role === 'admin') {
    const rem = (await api('/sync/removed')).items;
    if (rem.length) {
      const frei = rem.filter((r) => !r.worked).length;
      removedCard = h('div', { class: 'card' },
        h('h3', { style: 'margin-top:0' }, `Nicht mehr im Material (${rem.length})`),
        h('p', { class: 'muted small' }, 'Diese Blätter liegen nicht mehr im Material-Repo oder wurden nach dem Hochladen gelöscht. Schüler sehen sie nur noch, wenn sie schon daran gearbeitet haben. Blätter mit Schülerarbeit lassen sich hier nicht löschen.'),
        h('ul', { class: 'small', style: 'max-height:12rem;overflow:auto' }, rem.map((r) => h('li', {}, `${r.className}: ${r.path}`, r.worked ? h('b', {}, ` – ${r.worked} mit Schülerarbeit`) : null))),
        !frei ? '' : h('button', { class: 'danger', onclick: async () => {
          if (!confirm(`${frei} ${frei === 1 ? 'unbearbeitetes Blatt' : 'unbearbeitete Blätter'} endgültig löschen? Das lässt sich nicht rückgängig machen.`)) return;
          const r = await api('/sync/purge', { body: {} });
          toast(`${r.deleted} Blätter gelöscht.`);
          reload();
        } }, `🗑️ Unbearbeitete endgültig löschen (${frei})`));
    }
  }
  // Schutz: Im Material fehlt plötzlich fast alles
  const f = info.fehlend;
  const warnung = !f ? null : h('div', { class: 'banner error' },
    h('div', {}, `Im Material fehlen plötzlich ${f.fehlen} von ${f.von} Blättern. Heft zeigt sie zur Sicherheit weiter an. Bitte prüfe das Material-Repo. Ist das Material wieder da, verschwindet diese Meldung von selbst.`),
    me.role !== 'admin' ? '' : h('button', { style: 'margin-top:.5rem', onclick: async () => {
      if (!confirm(`${f.fehlen} Blätter wirklich ausblenden?\n\nAbgaben bleiben erhalten. Schüler sehen nur noch Blätter, an denen sie gearbeitet haben.`)) return;
      try { await api('/sync', { body: { ausblenden: true } }); reload(); } catch (x) { toast(x.message, true); }
    } }, 'Die Blätter sind absichtlich weg: ausblenden …'));
  const last = info.log.find((r) => r.message.startsWith('Abgleich fertig'));
  const code = (t) => h('code', {}, t);
  return h('div', { class: 'topics-page' },
    warnung,
    h('div', { class: 'row', style: 'margin-bottom:1rem' }, btn, h('span', { class: 'muted small' },
      last ? `Zuletzt: ${fmt(last.at)} · ` : '',
      info.webhook ? 'sofort nach jedem Hochladen' : null, info.webhook && info.intervalMin > 0 ? ' und ' : null, info.intervalMin > 0 ? `automatisch alle ${info.intervalMin} Min.` : null, !info.webhook && !(info.intervalMin > 0) ? 'nur über diese Taste' : null,
      ` · ${info.repo ? `Repo: ${info.repo}` : `Lokaler Ordner: ${info.dir}`}`)),
    topics,
    removedCard,
    h('h2', {}, 'Informationen'),
    h('div', { class: 'card topics-info' },
      h('h3', { style: 'margin-top:0' }, 'So ist das Material geordnet'),
      h('pre', { class: 'tree' }, `00_Lehrer/                                 → Klasse „Lehrer“
Informatik/                                → Bereich
├── 00_Lehrer/                             → Klasse „Lehrer“, unter „Informatik“
└── Netzwerktechnik/                       → Fach
    ├── 00_Prüfungen/                      → Prüfungen, für Schüler erst nach dem Start sichtbar
    └── 3.4 Strukturen/                    → Thema (eine Zeile in der Tabelle)
        ├── 3.4.1 AB Topologie.pptx        → Blatt, wird zu PDF umgewandelt
        ├── _Zusatz/                       → Lernkarten, Wortspeicher, Aufträge
        └── _Lehrer/                       → Präsentationen, Lösungen (nur Lehrkräfte)
_Umzug.txt                                 → Liste der umbenannten Ordner und Dateien`),
      h('ul', { class: 'small' },
        h('li', {}, h('b', {}, 'Im Browser hochladen: '), 'Klappe in der Tabelle ein Thema auf und nimm „⬆ Datei hochladen“. Die Datei liegt auf dem Server und steht neben dem Material aus dem Repo. Ersetzen und löschen geht nur bei hochgeladenen Dateien.'),
        h('li', {}, h('b', {}, 'Neues Blatt in einem angekreuzten Thema: '), 'Die Klasse bekommt es beim nächsten Abgleich von selbst.'),
        h('li', {}, h('b', {}, 'Neues Thema: '), 'Es wartet auf dein Kreuz und ist in der Tabelle mit „neu“ markiert.'),
        h('li', {}, h('b', {}, 'Geändertes Blatt: '), 'Wer noch nicht angefangen hat, bekommt die neue Version automatisch. Alle anderen sehen einen Hinweis.'),
        h('li', {}, h('b', {}, 'Kapitelnummer im Namen: '), 'Lernkarten, Wortspeicher, Auftrag und Präsentation gehören zum Blatt mit derselben Nummer, zum Beispiel 3.4.1.'),
        h('li', {}, h('b', {}, 'Andere Nummer in dieser Klasse: '), 'Trag sie in der Tabelle vor dem Thema oder Blatt ein. Die Dateien im Material behalten ihren Namen. Schreib deshalb auf Blätter und Präsentationen kein Lernfeld und keine Nummer.'),
        h('li', {}, h('b', {}, 'Umbenennen oder verschieben: '), 'Schreibe unten in ', code('_Umzug.txt'), ' eine Zeile ', code('alter Pfad -> neuer Pfad'), '. So bleiben Kreuze, Abgaben und Punkte erhalten. Alte Zeilen bleiben stehen.'),
        h('li', {}, h('b', {}, 'Nur zum Herunterladen: '), 'Andere Dateitypen (zum Beispiel ', code('.pkt'), ' oder ', code('.zip'), ') und alles in einem Ordner ', code('Downloads'), '.'),
        h('li', {}, h('b', {}, 'Name beginnt mit „_“: '), 'Das Heft zeigt die Datei oder den Ordner nicht in der Übersicht. Lernkarten, Wortspeicher und Aufträge erscheinen trotzdem in ihren Reitern.'),
        h('li', {}, h('b', {}, 'Klassenordner: '), code('IT10'), ' gilt auch für IT10A, IT10B und so weiter. Der Ordner ', code('Lehrer'), ' gehört der Lehrerklasse und braucht keine Kreuze.')),
      h('h3', {}, 'Selbstkontrolle in PowerPoint'),
      h('p', { class: 'small' }, 'Textfelder, die im Auswahlbereich „Lösung …“ heißen, oder Text in ', h('strong', { style: `color:#${info.color}` }, `der Lösungsfarbe #${info.color}`), ' werden zu Eingabefeldern. Zahlen mit Einheit werden als Zahl geprüft, kurze Antworten als Wort, lange Antworten und Rechenwege sind Freitext mit aufdeckbarer Lösung. Die Schüler prüfen mit „✓ Kontrollieren“ selbst; danach können sie die Lösung ansehen. In Prüfungen siehst bis zur Freigabe nur du das Ergebnis.'),
      h('table', { class: 'list small' },
        h('tr', {}, h('th', {}, 'Im Textfeld'), h('th', {}, 'Bedeutung')),
        h('tr', {}, h('td', {}, h('code', {}, 'NTFS')), h('td', {}, 'Wort, Groß-/Kleinschreibung und Leerzeichen egal (Alternativen mit | trennen)')),
        h('tr', {}, h('td', {}, h('code', {}, '#24 ±1')), h('td', {}, 'Zahl mit Toleranz, Einheit dahinter erlaubt')),
        h('tr', {}, h('td', {}, h('code', {}, '[x]'), ' / ', h('code', {}, '[ ]')), h('td', {}, 'Ankreuzfeld: muss angekreuzt bzw. leer sein (auch X oder ✓ und – oder ✗)')),
        h('tr', {}, h('td', {}, h('code', {}, '?Musterlösung')), h('td', {}, 'Freitext ohne Prüfung, Lösung danach aufdeckbar'))),
      h('h3', {}, 'Webapp einbinden'),
      h('p', { class: 'small' }, 'Lege eine Textdatei mit der Endung ', h('code', {}, '.webapp'), ' in den Ordner des Themas. Die App muss vorher auf der Startseite (Admin) registriert sein.'),
      h('pre', { class: 'tree' }, `name: Netzwerk-Rallye
app: netzwerk-rally
url: https://rallye.example.de/`),
      h('p', { class: 'small' }, 'Apps ohne Anmeldung: Zeile ', h('code', {}, 'anmeldung: nein'), ' ergänzen. Dann ist keine Registrierung nötig, und die Schüler melden selbst, dass sie fertig sind.'),
      h('p', { class: 'small' }, 'LearningApps und H5P: das SCORM-Paket (ZIP) oder die .h5p-Datei in den Ordner des Themas legen, oder im Reiter „Themen“ hochladen. Die Punkte erscheinen von selbst.')
    ),
    h('h2', {}, 'Protokoll'),
    logBox);
}

async function viewPreview(sheetId) {
  const s = await api(`/sheets/${sheetId}`);
  const back = location.hash;
  crumbs({ label: 'Klasse', href: 'javascript:history.back()' }, { label: s.title });
  $app.replaceChildren(...[
    h('h1', {}, s.title),
    h('p', { class: 'muted small' }, `${s.path}${s.gitCommit ? ' · Commit ' + s.gitCommit : ''} · ${s.pages.length} Seite(n)`),
    h('div', { class: 'row', style: 'margin-bottom:1rem' },
      s.pdfUrl ? h('a', { class: 'btn', href: s.pdfUrl, target: '_blank' }, 'Original-PDF öffnen') : null,
      s.pdfUrl && s.fields?.length ? h('a', { class: 'btn', href: `${s.pdfUrl}?felder=1`, title: 'Original mit Feldern zum Eintippen und Ankreuzen – lässt sich in jedem PDF-Programm ausfüllen (ohne Lösungen)' }, '⌨ Original zum Ausfüllen (PDF)') : null,
      s.kind === 'pdf' && s.fields?.length && s.copies.length ? h('a', { class: 'btn', href: `#/fehler/${s.id}` }, '📊 Fehlerübersicht') : null,
      s.solutionUrl ? h('a', { class: 'btn', href: s.solutionUrl, target: '_blank', title: 'Blatt mit allen Lösungen in Rot, zum Drucken' }, 'Mit Lösung öffnen (PDF)') : null,
      ...(s.kind === 'pdf' && !s.exam && isSlides(s, { folder: s.path.split('/').slice(0, -1).join('/') }) ? presentButtons(s, s.classId) : []),
      s.kind === 'pdf' && !s.exam && !isSlides(s, { folder: s.path.split('/').slice(0, -1).join('/') }) ? h('button', { title: 'Das Blatt der Klasse zeigen und darauf schreiben – die Schüler folgen live', onclick: () => startPresent({ classId: s.classId, sheetId: s.id }) }, '▶ Präsentieren') : null,
      s.kind === 'pdf' && !s.exam ? presentRights(s) : null,
      s.kind === 'pdf' && !s.exam && s.copies.length ? submitRules(s, s.fields.length) : null,
      s.htmlUrl ? h('a', { class: 'btn primary', href: s.htmlUrl, target: '_blank' }, '🌐 Im Browser öffnen') : null,
      s.download ? h('a', { class: 'btn primary', href: s.download.url }, `⤓ ${s.download.name || 'Datei'} herunterladen`) : null,
      s.download ? h('span', { class: 'muted small' }, `${Math.max(1, Math.round((s.download.size || 0) / 1024))} KB`) : null,
      s.webapp ? h('button', { onclick: async () => {
        try {
          const r = await api(`/sheets/${s.id}/launch`);
          window.open(r.url, '_blank');
        } catch (x) {
          toast(x.message, true);
        }
      } }, s.webapp.art ? 'Übung öffnen' : 'Webapp als Lehrkraft öffnen') : null,
      s.webapp ? h('span', { class: 'muted small' }, [s.webapp.app, s.webapp.url].filter(Boolean).join(' · ')) : null),
    s.webapp && !s.webapp.registered ? webappMissing(s) : null,
    s.fields.length ? h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, `Selbstkontrolle: ${s.fields.length} Lösungsfelder`),
      h('table', { class: 'list' }, h('tr', {}, h('th', {}, 'Seite'), h('th', {}, 'Art'), h('th', {}, 'Lösung'), h('th', {}, 'Punkte')),
        s.fields.map((f) => h('tr', {}, h('td', {}, f.page + 1), h('td', {}, { text: 'Wort', zahl: 'Zahl', check: 'Ankreuzen', frei: 'Freitext', rechnung: 'Rechnung (Ergebnis)' }[f.type]), h('td', {}, f.solution), h('td', {}, f.points))))) : null,
    s.copies.length
      ? h('ul', { class: 'sheet-list' }, s.copies.map((c) => h('li', {}, h('div', { class: 'title' }, h('a', { href: `#/blatt/${c.id}` }, c.name)),
          c.maxScore != null && c.score != null ? h('span', { class: 'badge points' }, `${fmtNum(c.score)}/${fmtNum(c.maxScore)} P.`) : null,
          badge(c.status))))
      : h('p', { class: 'muted' }, 'Dieses Blatt hat keine Schülerkopien (Lehrerbereich oder noch keine Schüler).'),
  ].filter(Boolean));
  void back;
}

// Webapp aus der .webapp-Datei ist im Heft noch nicht registriert: Admin kann es hier mit einem Klick erledigen
function webappMissing(s) {
  const box = h('div', { class: 'card', style: 'border-color:#e0a800;background:#fff8e1' });
  const base = (() => {
    try {
      const u = new URL(s.webapp.url);
      return `${u.origin}/`;
    } catch {
      return s.webapp.url;
    }
  })();
  if (me.role !== 'admin') {
    box.append(h('b', {}, `Die Webapp „${s.webapp.app}“ ist in JBS noch nicht registriert.`),
      h('p', { class: 'muted small' }, 'Das kann nur der Admin (Startseite → Webapps).'));
    return box;
  }
  box.append(
    h('b', {}, `Die Webapp „${s.webapp.app}“ ist in JBS noch nicht registriert.`),
    h('p', { class: 'small' }, `Registrieren mit Kennung ${s.webapp.app} und Adresse ${base}. Danach das Secret im Stack der App als HEFT_SECRET eintragen.`),
    h('button', { class: 'primary', onclick: async () => {
      try {
        const a = await api('/webapps', { body: { key: s.webapp.app, name: s.webapp.name, baseUrl: base } });
        box.replaceChildren(
          h('b', {}, 'Registriert. Secret für die App (HEFT_SECRET):'),
          h('pre', { class: 'secret', style: 'user-select:all;white-space:pre-wrap;word-break:break-all' }, a.secret),
          h('p', { class: 'muted small' }, 'Im Portainer-Stack der App als Umgebungsvariable HEFT_SECRET eintragen und neu deployen. Das Secret steht auch unter Startseite → Webapps.'));
      } catch (x) {
        toast(x.message, true);
      }
    } }, 'Jetzt registrieren'));
  return box;
}

async function viewSettings() {
  crumbs({ label: 'Konto' });
  const msg = h('p');
  const f = h('form', {
    class: 'card', style: 'max-width:420px',
    onsubmit: async (e) => {
      e.preventDefault();
      if (f.n.value !== f.w.value) {
        msg.className = 'error';
        msg.textContent = 'Die beiden neuen Passwörter sind nicht gleich.';
        return;
      }
      msg.className = 'muted';
      msg.textContent = '…';
      try {
        const r = await api('/me/password', { body: { oldPassword: f.o.value, newPassword: f.n.value } });
        msg.className = '';
        msg.textContent = r.central ? 'Passwort geändert. Es gilt ab sofort für alle Schuldienste (JBS, Spiele …).' : 'Passwort geändert.';
        f.reset();
        if (me.mustChangePassword) {
          delete me.mustChangePassword;
          offline.init(me);
          location.hash === '#/' ? route() : (location.hash = '#/');
          toast('Passwort geändert.');
        }
      } catch (x) {
        msg.className = 'error';
        msg.textContent = x.message;
      }
    },
  },
  h('h1', {}, 'Konto'),
  h('p', { class: 'muted' }, `${me.displayName} · ${me.username}`),
  h('p', { class: 'small muted' }, 'Tipp fürs iPad: In Safari auf Teilen → „Zum Home-Bildschirm“ tippen. Dann startet JBS wie eine App, ohne Safari-Leiste.'),
  h('h2', { style: 'font-size:1.1rem;margin-bottom:0' }, 'Passwort ändern'),
  me.ldap ? h('p', { class: 'small muted' }, 'Dein Schulkonto gilt für alle Dienste. Das neue Passwort gilt danach überall.') : null,
  h('label', {}, 'Bisheriges Passwort'), h('input', { name: 'o', type: 'password', autocomplete: 'current-password', required: true }),
  h('label', {}, 'Neues Passwort (mind. 8 Zeichen)'), h('input', { name: 'n', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 }),
  h('label', {}, 'Neues Passwort wiederholen'), h('input', { name: 'w', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 }),
  h('div', { style: 'margin-top:1rem' }, h('button', { class: 'primary' }, 'Ändern')), msg);
  if (me.mustChangePassword) {
    f.prepend(h('div', { class: 'banner info' }, 'Bitte zuerst das Startpasswort ändern. Danach geht es weiter.'));
    $app.replaceChildren(h('div', { class: 'settings' }, f));
    return;
  }
  $app.replaceChildren(h('div', { class: 'settings' }, f, pushCard(),
    me.role !== 'student' ? h('section', { class: 'card', style: 'max-width:420px' }, h('h2', { style: 'margin-top:0;font-size:1.1rem' }, '📅 Schuljahreswechsel'),
      h('p', { class: 'small muted' }, 'Klassen hochstufen (z. B. IT10A → IT11A), alte Lernportfolios archivieren, alle Lernportfolios einer Klasse als ZIP.'),
      h('a', { class: 'btn', href: '#/schuljahr' }, 'Zum Schuljahreswechsel')) : '',
    me.role === 'admin' ? backupCard() : '', me.role === 'admin' ? deleteCard({ h, api, toast }) : '', me.role === 'admin' ? protocolCard({ h, api, fmt }) : ''));
}

// Benachrichtigungen (je Gerät einschalten, Arten für das ganze Konto)
function pushCard() {
  const card = h('section', { class: 'card', style: 'max-width:420px' }, h('h2', { style: 'margin-top:0;font-size:1.1rem' }, '🔔 Benachrichtigungen'));
  const body = h('div', {}, h('p', { class: 'muted small' }, '…'));
  card.append(body);
  (async () => {
    const sup = pushc.support();
    let info;
    try { info = await api('/push'); } catch (x) { body.replaceChildren(h('p', { class: 'muted small' }, x.offline ? 'Nur mit Verbindung einstellbar.' : x.message)); return; }
    const sub = sup.ok ? await pushc.current().catch(() => null) : null;
    const on = !!sub && Notification.permission === 'granted';
    const LABEL = { blatt: 'Neues Blatt und Abgabetermin morgen', korrektur: 'Korrektur oder Rückmeldung da', pinnwand: 'Neue Nachricht auf der Pinnwand' };
    body.replaceChildren(
      h('p', { class: 'small' }, sup.ok ? (on ? '✓ Auf diesem Gerät eingeschaltet.' : 'Auf diesem Gerät aus.') : sup.why),
      sup.ok ? h('div', { class: 'row' },
        h('button', { class: on ? '' : 'primary', onclick: async () => {
          try {
            on ? await pushc.disable(api) : await pushc.enable(api);
            toast(on ? 'Ausgeschaltet.' : 'Eingeschaltet.');
          } catch (x) { toast(x.message, true); }
          card.replaceWith(pushCard());
        } }, on ? 'Auf diesem Gerät ausschalten' : 'Auf diesem Gerät einschalten'),
        on ? h('button', { onclick: async () => {
          const r = await api('/push/test', { body: {} }).catch((x) => ({ error: x.message }));
          toast(r.ok ? 'Test verschickt – kommt gleich an.' : r.error || 'Kein Gerät erreichbar.', !r.ok);
        } }, 'Test senden') : null) : '',
      h('p', { class: 'small', style: 'margin:.9rem 0 .2rem;font-weight:600' }, 'Benachrichtigen bei'),
      ...Object.entries(LABEL).map(([k, l]) => h('label', { class: 'chk' },
        h('input', { type: 'checkbox', checked: info.prefs[k], onchange: (e) => api('/push/prefs', { method: 'PUT', body: { [k]: e.target.checked } }).catch((x) => toast(x.message, true)) }), l)),
      info.devices ? h('p', { class: 'muted small' }, `Eingeschaltet auf ${info.devices} ${info.devices === 1 ? 'Gerät' : 'Geräten'}.`) : '');
  })();
  return card;
}

// Sicherung (nur Admin)
function backupCard() {
  const card = h('section', { class: 'card' }, h('h2', { style: 'margin-top:0;font-size:1.1rem' }, '💾 Datensicherung ', h('span', { class: 'muted small' }, '– nur für Administratoren')));
  const body = h('div', {}, h('p', { class: 'muted small' }, '…'));
  const einzeln = h('div', {}); // geöffnete Sicherung: Konto oder Klasse auswählen
  card.append(einzeln, body);
  const auswahl = async (name, send) => {
    einzeln.replaceChildren(h('div', { class: 'banner info' }, `Öffne „${name}“ …`));
    card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    try {
      const j = await mitPasswort(h, send);
      einzeln.replaceChildren(teilPanel({ h, api, toast, sicherung: { ...j, name }, onDone: () => load(), onClose: () => einzeln.replaceChildren() }));
    } catch (x) { einzeln.replaceChildren(h('div', { class: 'banner error' }, `Öffnen fehlgeschlagen: ${x.message}`)); }
  };
  const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  const back = h('input', { type: 'checkbox' }); // versehentlich gelöschte Konten wiederholen
  const url = (p) => `${p}${back.checked ? '?geloeschte=zurueck' : ''}`;
  const load = async () => {
    let st;
    try { st = await api('/backup'); } catch (x) { body.replaceChildren(h('p', { class: 'error' }, x.message)); return; }
    const l = st.last;
    body.replaceChildren(
      h('p', { class: 'small' }, /^(aus|off|none)$/i.test(st.time) ? `Automatische Sicherung ist ausgeschaltet (BACKUP_TIME=aus) · Ordner ${st.dir}` : `Täglich um ${st.time} Uhr nach ${st.dir} · aufbewahrt: 7 täglich, 4 wöchentlich, 6 monatlich.`),
      h('p', { class: l?.ok ? 'small' : 'error' }, !l ? 'Noch keine Sicherung.' : l.ok
        ? `✓ Letzte Sicherung ${fmt(l.at.replace('T', ' ').slice(0, 19))} (${l.reason}) · Datenbank ${size(l.dbBytes)} · ${l.files} Dateien, davon ${l.copied} neu`
        : `✗ Letzte Sicherung fehlgeschlagen: ${l.error}`),
      passwortBereich({ h, api, toast, fmt, seit: st.passwort, onDone: load }),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:.4rem' },
        h('a', { class: 'btn primary', href: '/api/backup/komplett', title: 'Datenbank und alle Dateien (PDFs, Bilder, Downloads, Sprachnachrichten) als eine Datei' }, '⬇ Sicherung des gesamten Lernportfolios'),
        h('label', { class: 'btn', style: 'margin:0', title: 'Eine heruntergeladene Sicherung (.zip oder .tar.gz) oder eine Datenbank-Sicherung zurückholen' }, '⬆ Alles einspielen …',
          h('input', { type: 'file', accept: '.gz,.tgz,.sqlite,.zip', hidden: '', onchange: (e) => {
            const file = e.target.files[0];
            e.target.value = '';
            if (file) restore(file.name, (k) => fetch(url('/api/backup/einspielen'), { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...k }, body: file, credentials: 'same-origin' }));
          } })),
        h('label', { class: 'btn', style: 'margin:0', title: 'Nur ein Konto oder eine Klasse aus einer heruntergeladenen Sicherung zurückholen' }, '⬆ Konto oder Klasse einspielen …',
          h('input', { type: 'file', accept: '.gz,.tgz,.sqlite,.zip', hidden: '', onchange: (e) => {
            const file = e.target.files[0];
            e.target.value = '';
            if (file) auswahl(file.name, (k) => fetch('/api/backup/auswahl', { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...k }, body: file, credentials: 'same-origin' }));
          } })),
        h('button', { disabled: st.running, onclick: async (e) => {
          e.target.disabled = true;
          e.target.textContent = 'Sichert …';
          const r = await api('/backup/run', { body: {} }).catch((x) => ({ error: x.message }));
          toast(r.ok ? 'Gesichert.' : r.error, !r.ok);
          load();
        } }, st.running ? 'Sichert …' : '💾 Jetzt sichern')),
      h('p', { class: 'muted small' }, 'Die Sicherung des gesamten Lernportfolios enthält die Datenbank und alle Dateien: Arbeitsblätter, Bilder, Downloads und Sprachnachrichten. Für den Umzug oder einen defekten Server.'),
      h('h3', { style: 'margin:1rem 0 .3rem;font-size:1rem' }, 'Sicherung der Datenbank ', h('span', { class: 'muted small' }, `(${st.list.length})`)),
      h('p', { class: 'muted small' }, 'Enthält alle Einträge der Schüler, Korrekturen, Punkte, Konten und Klassen, aber keine Dateien. Die liegen einmal im Sicherungsordner auf dem Server.'),
      st.list.length ? h('ul', { class: 'rows' }, st.list.map((f) => h('li', {},
        h('div', { class: 'main' }, f.geheim ? '🔒 ' : '', f.file, h('div', { class: 'meta' }, size(f.bytes) + ({ 'von-hand': ' · von Hand', 'vor-einspielen': ' · vor dem Einspielen' }[f.art] || ''))),
        h('a', { class: 'btn', href: `/api/backup/download/${f.file}`, title: 'Herunterladen' }, '⤓'),
        h('button', { title: 'Nur ein Konto oder eine Klasse zurückholen', onclick: () => auswahl(f.file, (k) => fetch(`/api/backup/auswahl/${f.file}`, { method: 'POST', headers: k, credentials: 'same-origin' })) }, 'Einzeln …'),
        h('button', { title: 'Diesen Stand für alle zurückholen', onclick: () => restore(f.file, (k) => fetch(url(`/api/backup/einspielen/${f.file}`), { method: 'POST', headers: k, credentials: 'same-origin' })) }, '↺ Alles')))) : h('p', { class: 'muted small' }, 'Noch keine.'),
      h('label', { class: 'chk small wrap' }, back, ' Bei „Alles“ auch endgültig gelöschte Konten und Klassen zurückholen (nur nach einem Versehen; ihre Bilder und Sprachnachrichten sind nur in einer heruntergeladenen Sicherung noch dabei)'),
      h('p', { class: 'muted small' }, '„Alles“ ersetzt den Stand aller Klassen: Der jetzige Stand wird gesichert, dann startet der Server neu (ca. 10 Sekunden). Alle müssen sich danach ggf. neu anmelden. „Einzeln …“ holt nur ein Konto oder eine Klasse zurück, ohne Neustart.'));
  };
  // Einspielen: nachfragen, hochladen, auf den Neustart warten, Seite neu laden
  const restore = async (name, send) => {
    if (!confirm(`Sicherung „${name}“ einspielen?\n\nDer jetzige Stand wird vorher gesichert und dann durch die Sicherung ersetzt. Der Server startet neu.${back.checked ? '\n\nAuch endgültig gelöschte Konten und Klassen aus dieser Sicherung kommen zurück.' : ''}`)) return;
    const box = h('div', { class: 'banner info' }, `Spiele „${name}“ ein …`);
    body.prepend(box);
    try {
      const j = await mitPasswort(h, send);
      box.textContent = `Eingespielt (${j.users} Benutzer${j.files ? `, ${j.files} Dateien` : ''}). Server startet neu …`;
      await new Promise((ok) => setTimeout(ok, 2500));
      for (let i = 0; i < 60; i++) {
        try { if ((await fetch('/api/me', { cache: 'no-store' })).status < 500) break; } catch {}
        await new Promise((ok) => setTimeout(ok, 1500));
      }
      location.reload();
    } catch (x) {
      box.className = 'banner error';
      box.textContent = `Einspielen fehlgeschlagen: ${x.message}`;
    }
  };
  load();
  return card;
}

// ---------- Router ----------
async function route() {
  if (cleanup) {
    const c = cleanup;
    cleanup = null;
    if ((await c()) === false) return;
  }
  document.querySelector('main').className = '';
  document.body.classList.remove('viewing');
  const hash = location.hash || '#/';
  // Infoseite: auch ohne Anmeldung
  if (hash === '#/datenschutz' && (me || !(await fetch('/api/me', { credentials: 'same-origin' }).catch(() => null))?.ok)) {
    renderUser();
    return privacyView({ h, crumbs, $app, me });
  }
  if (!me && hash !== '#/login') {
    try {
      me = (await api('/me')).user;
      if (!me.mustChangePassword) {
        offline.init(me);
        pushc.refresh(api);
      }
    } catch (x) {
      if (x.offline) $app.replaceChildren(h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'Keine Verbindung'), h('p', {}, 'Auf diesem Gerät ist noch kein Lernportfolio gespeichert. Bitte einmal mit Verbindung anmelden – danach geht es auch offline.')));
      return;
    }
  }
  renderUser();
  if (me && hash === '#/datenschutz') return privacyView({ h, crumbs, $app, me });
  if (me?.mustChangePassword && hash !== '#/login') return viewSettings();
  if (me) {
    watchPresentations();
    watchClassroom({ h, api, toast, me });
    refreshPill({ h });
  }
  const parts = hash.slice(2).split('/');
  try {
    if (parts[0] === 'login') return viewLogin();
    if (parts[0] === 'klasse') return await viewClass(Number(parts[1]), parts[2] || 'heft', parts[3]);
    if (parts[0] === 'seite') {
      document.querySelector('main').className = 'wide';
      document.body.classList.add('viewing');
      cleanup = await openBoard($app, Number(parts[1]), { me, api, h, toast, crumbs, fmt });
      return;
    }
    if (parts[0] === 'blatt') {
      document.querySelector('main').className = 'wide';
      document.body.classList.add('viewing');
      cleanup = await openViewer($app, Number(parts[1]), { me, api, h, toast, crumbs, fmt, startPage: Number(parts[2]) || 0 });
      return;
    }
    if (parts[0] === 'fehler') return await errorsView(Number(parts[1]), { api, h, crumbs, $app });
    if (parts[0] === 'woche') return await weekView(parts[1], { api, h, toast, crumbs, $app });
    if (parts[0] === 'verpasst') return await missedView(Number(parts[1]), parts[2], parts[3], { api, h, crumbs, $app });
    if (parts[0] === 'vorschau') return await viewPreview(Number(parts[1]));
    if (parts[0] === 'live') {
      document.querySelector('main').className = 'wide';
      cleanup = await viewLive(Number(parts[1]), { api, h, toast, crumbs, $app });
      return;
    }
    if (parts[0] === 'auftrag') {
      cleanup = await viewJob(Number(parts[1]), { me, api, h, toast, crumbs, $app, startOpen: parts[2] === 'chat' });
      return;
    }
    if (parts[0] === 'karten') return parts[2] === 'bearbeiten' ? await editDeck(parts[1], { api, h, toast, crumbs, $app }) : await viewCards(parts[1], { api, h, toast, crumbs, $app });
    if (parts[0] === 'einstellungen') return await viewSettings();
    if (parts[0] === 'schuljahr') return await schoolYearView({ h, api, toast, crumbs, $app });
    if (parts[0] === 'suche') return await viewSearch(decodeURIComponent(parts.slice(1).join('/') || ''));
    return await viewHome();
  } catch (x) {
    $app.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'error' }, x.message), h('a', { href: '#/' }, 'Zur Startseite')));
  }
}

dateienAbfangen({ h, toast });
window.addEventListener('hashchange', route);
route();
