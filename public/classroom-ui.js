// Unterricht: Timer (Beamer), Blitzumfrage, Zufall und Gruppen; Lernstand; Schuljahreswechsel
import { subjectGroups, underSubjects } from './folds.js';
import { renderJobPill } from './auftrag-ui.js';
import { quizMessage, quizCard, stopQuiz } from './quiz-ui.js';
import { methodenMessage, methodenCards, stopMethoden } from './methoden-ui.js';

const state = new Map(); // classId -> { poll, timer, offset }
let source = null;

// ---------- Live-Verbindung (alle Geräte) ----------
export function watchClassroom(ctx) {
  if (source || typeof EventSource === 'undefined') return;
  try {
    source = new EventSource('/api/classroom/events');
    source.onmessage = (e) => {
      const msg = JSON.parse(e.data || '{}');
      if (msg.type === 'auftrag') return window.dispatchEvent(new CustomEvent('heft-auftrag', { detail: msg }));
      if (msg.type === 'chat') {
        const j = state.get(msg.classId)?.job;
        if (msg.neu && j?.groupId === msg.groupId && msg.by !== ctx.me.id) { j.chat = (j.chat || 0) + 1; refreshPill(ctx); }
        return window.dispatchEvent(new CustomEvent('heft-chat', { detail: msg }));
      }
      if (msg.type === 'methoden') return methodenMessage(ctx, msg);
      if (msg.type === 'quiz') return quizMessage(ctx, msg.classId, msg.quiz);
      if (msg.type !== 'class') return;
      const offset = msg.timer ? msg.timer.now - Date.now() : 0;
      state.set(msg.classId, { poll: msg.poll, timer: msg.timer, job: msg.job, offset });
      window.dispatchEvent(new CustomEvent('heft-classroom', { detail: msg.classId }));
      renderOverlays(ctx);
    };
  } catch {}
}
export function stopClassroom() {
  stopQuiz();
  stopMethoden();
  source?.close();
  source = null;
  state.clear();
  document.getElementById('poll-overlay')?.remove();
  document.getElementById('timer-badge')?.remove();
  document.getElementById('job-pill')?.remove();
}
// Leiste „Auftrag öffnen“ nach einem Seitenwechsel neu zeichnen
export const refreshPill = (ctx) => renderJobPill(ctx, [...state.values()].map((s) => s.job));

// Chat gelesen: Zahl an der Leiste zurücksetzen
export function chatRead(groupId) {
  for (const s of state.values()) if (s.job?.groupId === groupId) s.job.chat = 0;
}

// Restzeit; bei Schülern mit Zeitzuschlag (extraMs) entsprechend länger
const left = (t, offset = 0) => (t.pausedLeft != null ? t.pausedLeft + (t.extraMs || 0) : Math.max(0, t.endsAt + (t.extraMs || 0) - (Date.now() + offset)));
const fmtTime = (ms) => {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(x).padStart(2, '0');
};

let badgeTimer = null;
function renderOverlays(ctx) {
  const { h, api, toast, me } = ctx;
  refreshPill(ctx);
  // Timer-Plakette (unten links), auf allen Seiten
  const timers = [...state.entries()].filter(([, s]) => s.timer && !s.timer.submitted);
  let badge = document.getElementById('timer-badge');
  if (!timers.length) {
    badge?.remove();
    clearInterval(badgeTimer);
    badgeTimer = null;
  } else {
    if (!badge) {
      badge = h('div', { id: 'timer-badge', role: 'timer' });
      document.body.append(badge);
    }
    const tick = () => {
      badge.replaceChildren(...timers.map(([, s]) => {
        const ms = left(s.timer, s.offset);
        return h('div', { class: 'tb' + (ms <= 60000 ? ' soon' : '') + (ms === 0 ? ' over' : '') },
          h('span', {}, '⏱'), h('b', {}, ms === 0 ? 'Zeit ist um' : fmtTime(ms)), s.timer.label ? h('span', { class: 'lbl' }, s.timer.label) : null,
          s.timer.extraMs ? h('span', { class: 'lbl' }, 'mit Zeitzuschlag') : null,
          s.timer.pausedLeft != null ? h('span', { class: 'lbl' }, '(angehalten)') : null);
      }));
    };
    tick();
    clearInterval(badgeTimer); // sonst zeigt der alte Takt weiter den vorigen Timer
    badgeTimer = setInterval(tick, 500);
  }
  // Umfrage für Schüler
  let ov = document.getElementById('poll-overlay');
  const polls = [...state.values()].map((s) => s.poll).filter((p) => p && !p.dabei && p.open && me?.role === 'student');
  const results = [...state.values()].map((s) => s.poll).filter((p) => p && p.showResults && me?.role === 'student' && !polls.includes(p));
  const p = polls[0] || results[0];
  if (!p) return ov?.remove();
  if (ov?.dataset.key === `${p.id}:${!p.dabei}:${p.showResults}:${JSON.stringify(p.counts || p.words || '')}`) return;
  if (!ov) {
    ov = h('div', { id: 'poll-overlay' });
    document.body.append(ov);
  }
  ov.dataset.key = `${p.id}:${!p.dabei}:${p.showResults}:${JSON.stringify(p.counts || p.words || '')}`;
  const vote = async (answer) => {
    try {
      await api(`/polls/${p.id}/vote`, { body: { answer } });
      toast('Danke! Deine Antwort ist anonym.');
    } catch (x) { toast(x.message, true); }
  };
  const box = h('div', { class: 'pollcard' },
    h('div', { class: 'pq' }, '📊 ', p.question),
    !p.dabei && p.open
      ? (p.kind === 'wort'
        ? (() => {
          const inp = h('input', { maxlength: 40, placeholder: 'Ein Wort oder kurz …' });
          return h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); if (inp.value.trim()) vote(inp.value); } }, inp, h('button', { class: 'primary' }, 'Senden'));
        })()
        : h('div', { class: 'popts' }, p.options.map((o, i) => h('button', { onclick: () => vote(i) }, o))))
      : pollResults(h, p),
    !p.dabei && p.open ? h('div', { class: 'muted small' }, 'Anonym: Gespeichert wird nur, wie oft eine Antwort gewählt wurde. Deine Stimme lässt sich danach nicht ändern.') : h('button', { class: 'x', style: 'align-self:flex-end', onclick: () => ov.remove() }, 'Schließen'));
  ov.replaceChildren(box);
}

function pollResults(h, p, big = false) {
  if (p.kind === 'wort') {
    const max = Math.max(1, ...(p.words || []).map((w) => w.n));
    return h('div', { class: 'pwords' + (big ? ' big' : '') }, (p.words || []).map((w) => h('span', { style: `font-size:${(big ? 1.2 : 0.9) + (w.n / max) * (big ? 2.6 : 1.2)}rem` }, w.w)),
      !(p.words || []).length ? h('span', { class: 'muted' }, 'Noch keine Antworten.') : null);
  }
  const total = (p.counts || []).reduce((a, b) => a + b, 0);
  return h('div', { class: 'pres' + (big ? ' big' : '') }, p.options.map((o, i) => {
    const n = p.counts?.[i] || 0;
    const pc = total ? Math.round((n / total) * 100) : 0;
    return h('div', { class: 'pr' }, h('span', { class: 'po' }, o), h('div', { class: 'pbar' }, h('i', { style: `width:${pc}%` })), h('b', {}, `${n}`), h('span', { class: 'muted small' }, `${pc} %`));
  }));
}

// ---------- Beamer (Vollbild) ----------
export function beamer(h, render, onClose) {
  const el = h('div', { class: 'beamer', onclick: (e) => e.target.classList.contains('bclose') && close() });
  const close = () => {
    clearInterval(iv);
    window.removeEventListener('heft-classroom', upd);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    el.remove();
    onClose?.();
  };
  const upd = () => el.replaceChildren(h('button', { class: 'bclose', title: 'Schließen (Esc)' }, '×'), render());
  const iv = setInterval(upd, 500);
  window.addEventListener('heft-classroom', upd);
  el.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  document.body.append(el);
  upd();
  el.tabIndex = -1;
  el.focus();
  el.requestFullscreen?.().catch(() => {});
  document.addEventListener('fullscreenchange', function f() { if (!document.fullscreenElement && el.isConnected) { document.removeEventListener('fullscreenchange', f); close(); } });
}

// ---------- Reiter „Unterricht“ (Lehrkraft) ----------
export async function toolsView(cls, ctx) {
  const { h, api, toast } = ctx;
  const wrap = h('div', { class: 'tools' });
  const studentsAll = (await api(`/classes/${cls.id}/members`)).filter((m) => m.role === 'student');
  const s = () => state.get(cls.id) || {};
  if (!state.has(cls.id)) {
    const [p, t] = await Promise.all([api(`/classes/${cls.id}/poll`).catch(() => ({})), api(`/classes/${cls.id}/timer`).catch(() => ({}))]);
    state.set(cls.id, { poll: p.poll || null, timer: t.timer || null, offset: t.timer ? t.timer.now - Date.now() : 0 });
  }

  // Timer
  const timerCard = h('section', { class: 'box' });
  const examRunning = !!cls.examRunning;
  const renderTimer = () => {
    const t = s().timer;
    const label = h('input', { placeholder: 'Wofür? z. B. Einzelarbeit Aufgabe 2', maxlength: 80 });
    const custom = h('input', { type: 'number', min: 1, max: 360, value: 10, style: 'width:5rem', 'aria-label': 'Minuten' });
    const collect = h('select', {}, h('option', { value: '' }, 'Bei 0: nur „Zeit ist um“ – ich sammle selbst ein'), h('option', { value: '1' }, 'Bei 0 automatisch einsammeln – Zeitzuschläge laufen weiter'));
    const start = async (min) => {
      try {
        const r = await api(`/classes/${cls.id}/timer`, { body: { seconds: Math.round(min * 60), label: label.value, collect: collect.value === '1' } });
        state.set(cls.id, { ...s(), timer: r.timer, offset: r.timer.now - Date.now() });
        renderTimer();
      } catch (x) { toast(x.message, true); }
    };
    const act = async (a, body = {}) => {
      try {
        const r = await api(`/classes/${cls.id}/timer/${a}`, { body });
        state.set(cls.id, { ...s(), timer: r.timer, offset: r.timer ? r.timer.now - Date.now() : 0 });
        renderTimer();
      } catch (x) { toast(x.message, true); }
    };
    const display = h('div', { class: 'tdisp' });
    const tick = () => {
      const tt = s().timer;
      display.textContent = tt ? (left(tt, s().offset) === 0 ? 'Zeit ist um' : fmtTime(left(tt, s().offset))) : '–';
    };
    clearInterval(timerCard._iv);
    timerCard._iv = setInterval(() => { if (!timerCard.isConnected) return clearInterval(timerCard._iv); tick(); }, 500);
    tick();
    timerCard.replaceChildren(
      h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '⏱'), 'Timer'), h('span', { class: 'spacer' }),
        h('button', { onclick: () => beamer(h, () => {
          const tt = s().timer;
          const ms = tt ? left(tt, s().offset) : 0;
          return h('div', { class: 'btimer' + (tt && ms <= 60000 ? ' soon' : '') + (tt && ms === 0 ? ' over' : '') },
            tt?.label ? h('div', { class: 'blabel' }, tt.label) : null,
            h('div', { class: 'bclock' }, tt ? (ms === 0 ? 'Zeit ist um' : fmtTime(ms)) : '–'),
            tt ? h('div', { class: 'bprog' }, h('i', { style: `width:${Math.min(100, (ms / (tt.total * 1000)) * 100)}%` })) : null);
        }) }, '🖥 Beamer')),
      display,
      t ? h('div', { class: 'row' },
        t.pausedLeft != null ? h('button', { class: 'primary', onclick: () => act('weiter') }, '▶ Weiter') : h('button', { onclick: () => act('pause') }, '⏸ Anhalten'),
        h('button', { onclick: () => act('minus', { seconds: 300 }) }, '−5 min'),
        h('button', { onclick: () => act('minus', { seconds: 60 }) }, '−1 min'),
        h('button', { onclick: () => act('plus', { seconds: 60 }) }, '+1 min'),
        h('button', { onclick: () => act('plus', { seconds: 300 }) }, '+5 min'),
        h('button', { class: 'danger', onclick: () => act('stop') }, '■ Stopp'),
        t.collect ? h('span', { class: 'badge due-today' }, 'Prüfung wird bei 0 eingesammelt (Zeitzuschläge laufen weiter)') : t.exam ? h('span', { class: 'badge' }, 'Prüfung: du sammelst selbst ein') : null,
        t.exam ? h('a', { class: 'small', style: 'flex-basis:100%', href: `#/klasse/${cls.id}` }, '📝 Zur Prüfung: Restzeit je Schüler, +5 min, einzeln oder alle einsammeln →') : null)
        : h('div', {},
          label,
          h('div', { class: 'row', style: 'margin-top:.5rem' }, [3, 5, 10, 15, 20, 30, 45].map((m) => h('button', { onclick: () => start(m) }, `${m} min`)),
            h('span', {}, custom, ' min'), h('button', { class: 'primary', onclick: () => start(Number(custom.value) || 10) }, 'Start')),
          examRunning ? h('div', { style: 'margin-top:.5rem' }, h('div', { class: 'small' }, '📝 Es läuft eine Prüfung:'), collect, h('div', { class: 'muted small' }, 'Zeitzuschläge (Nachteilsausgleich) stellst du unter „Mitglieder“ ein; die Schüler sehen ihre eigene, längere Restzeit.')) : null,
          h('p', { class: 'muted small' }, 'Die Schüler sehen die Restzeit unten links auf ihrem Gerät.')));
  };

  // Blitzumfrage
  const pollCard = h('section', { class: 'box' });
  const renderPoll = () => {
    const p = s().poll;
    if (p && p.open) {
      pollCard.replaceChildren(
        h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '📊'), 'Blitzumfrage läuft'), h('span', { class: 'spacer' }),
          h('button', { onclick: () => beamer(h, () => { const q = s().poll; return q ? h('div', { class: 'bpoll' }, h('div', { class: 'bq' }, q.question), pollResults(h, q, true), h('div', { class: 'bvoted' }, `${q.voted} von ${q.total} haben geantwortet`)) : h('div', {}, '–'); }) }, '🖥 Beamer')),
        h('div', { class: 'pq' }, p.question),
        pollResults(h, p),
        h('div', { class: 'muted small' }, `${p.voted} von ${p.total} haben geantwortet`),
        h('div', { class: 'row', style: 'margin-top:.5rem' },
          h('button', { onclick: () => api(`/polls/${p.id}/show`, { body: { show: !p.showResults } }).catch((x) => toast(x.message, true)) }, p.showResults ? 'Ergebnis bei Schülern ausblenden' : 'Ergebnis den Schülern zeigen'),
          h('button', { class: 'danger', onclick: () => api(`/polls/${p.id}/close`, { body: {} }).catch((x) => toast(x.message, true)) }, '■ Beenden')));
      return;
    }
    const q = h('input', { placeholder: 'Frage, z. B. „Habt ihr Subnetting verstanden?“', maxlength: 300, style: 'width:100%' });
    const kind = h('select', {}, h('option', { value: 'daumen' }, '👍 🤷 👎 Daumen'), h('option', { value: 'ampel' }, '🟢 🟡 🔴 Ampel'), h('option', { value: 'auswahl' }, 'Auswahl (eigene Antworten)'), h('option', { value: 'wort' }, 'Ein Wort (Wortwolke)'));
    const opts = h('textarea', { rows: 3, placeholder: 'Eine Antwort pro Zeile, z. B.\n/24\n/25\n/26', style: 'width:100%', hidden: true });
    kind.addEventListener('change', () => (opts.hidden = kind.value !== 'auswahl'));
    pollCard.replaceChildren(
      h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '📊'), 'Blitzumfrage')),
      ...[q, h('div', { class: 'row', style: 'margin:.5rem 0' }, kind), opts,
      h('button', { class: 'primary', onclick: async () => {
        try {
          await api(`/classes/${cls.id}/poll`, { body: { question: q.value, kind: kind.value, options: opts.value.split('\n') } });
          const r = await api(`/classes/${cls.id}/poll`);
          state.set(cls.id, { ...s(), poll: r.poll });
          renderPoll();
        } catch (x) { toast(x.message, true); }
      } }, 'Umfrage starten'),
      p ? h('div', { style: 'margin-top:.8rem' }, h('div', { class: 'muted small' }, `Letzte Umfrage: ${p.question}`), pollResults(h, p)) : null,
      h('p', { class: 'muted small' }, 'Die Schüler bekommen die Frage sofort auf ihrem Gerät und antworten anonym.')].filter(Boolean));
  };

  // Zufall
  const KEY = `heft-zufall:${cls.id}`;
  let absent = new Set((await api(`/classes/${cls.id}/anwesenheit`)).students.filter((x) => !x.present).map((x) => x.id));
  let called = [];
  try { const j = JSON.parse(localStorage.getItem(KEY) || '{}'); called = j.called || []; } catch {}
  const saveZ = () => { try { localStorage.setItem(KEY, JSON.stringify({ called })); } catch {} };
  const present = () => studentsAll.filter((m) => !absent.has(m.id));
  const randCard = h('section', { class: 'box' });
  const groupCard = h('section', { class: 'box' });
  const renderRand = () => {
    const out = h('div', { class: 'randname' }, '?');
    const pick = () => {
      const pool = present().filter((m) => !called.includes(m.id));
      const list = pool.length ? pool : present();
      if (!list.length) return toast('Niemand anwesend.', true);
      if (!pool.length) called = [];
      const winner = list[Math.floor(Math.random() * list.length)];
      // kurz „durchmischen“
      let k = 0;
      const iv = setInterval(() => {
        out.textContent = list[Math.floor(Math.random() * list.length)].displayName;
        if (++k > 14) {
          clearInterval(iv);
          out.textContent = winner.displayName;
          out.classList.add('win');
          called.push(winner.id);
          saveZ();
          info.textContent = `${called.length} von ${present().length} dran gewesen – niemand kommt doppelt, bis alle einmal dran waren.`;
        }
      }, 70);
      out.classList.remove('win');
    };
    const info = h('div', { class: 'muted small' }, `${called.length} von ${present().length} dran gewesen.`);
    randCard.replaceChildren(
      h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '🎲'), 'Zufällig aufrufen'), h('span', { class: 'spacer' }),
        h('button', { title: 'Alle wieder in den Topf', onclick: () => { called = []; saveZ(); renderRand(); } }, '↺')),
      out,
      h('div', { class: 'row' }, h('button', { class: 'primary', style: 'font-size:1.1rem', onclick: pick }, '🎲 Wer ist dran?'),
        h('button', { onclick: () => beamer(h, () => h('div', { class: 'brand' }, out.cloneNode(true))) }, '🖥 Beamer')),
      info,
      h('details', { style: 'margin-top:.6rem' }, h('summary', {}, `Anwesend: ${present().length} von ${studentsAll.length}`),
        h('div', { class: 'attend' }, studentsAll.map((m) => h('label', { class: 'chk' },
          h('input', { type: 'checkbox', checked: !absent.has(m.id), onchange: (e) => { if (e.target.checked) absent.delete(m.id); else absent.add(m.id); api(`/classes/${cls.id}/anwesenheit`, { method: 'PUT', body: { students: [{ id: m.id, present: e.target.checked }] } }).catch((x) => toast(x.message, true)); renderRand(); renderGroups(); } }), m.displayName)))));
  };

  // Gruppen
  let groups = [];
  let repeats = 0;
  const renderGroups = () => {
    const mode = h('select', {}, h('option', { value: 'size' }, 'Gruppen mit höchstens'), h('option', { value: 'count' }, 'Anzahl Gruppen:'));
    const n = h('input', { type: 'number', min: 1, max: 30, value: 3, style: 'width:4.5rem' });
    const draw = async () => {
      try {
        const r = await api(`/classes/${cls.id}/gruppen/auslosen`, { body: { mode: mode.value, n: Number(n.value) || 3 } });
        if (!r.groups.length) return toast('Niemand anwesend.', true);
        groups = r.groups;
        repeats = r.repeats;
        renderGroups();
      } catch (x) { toast(x.message, true); }
    };
    const sheetSel = h('select', {}, h('option', { value: '' }, 'leere Seite (kariert)'));
    api(`/classes/${cls.id}/notebook`).then((nb) => {
      for (const sec of nb.sections) for (const it of sec.items) if (it.kind === 'pdf' && sec.area === 'bibliothek') sheetSel.append(h('option', { value: it.id }, it.title));
    }).catch(() => {});
    const title = h('input', { value: 'Gruppenarbeit', maxlength: 60 });
    groupCard.replaceChildren(...[
      h('header', {}, h('h2', {}, h('span', { class: 'ico' }, '👥'), 'Gruppen auslosen'), h('span', { class: 'spacer' }),
        groups.length ? h('button', { onclick: () => beamer(h, () => h('div', { class: 'bgroups' }, groups.map((g) => h('div', { class: 'bg' }, h('b', {}, g.name), g.members.map((m) => h('div', {}, m.displayName)))))) }, '🖥 Beamer') : null),
      h('div', { class: 'row' }, mode, n, h('span', { class: 'muted small' }, mode.value === 'size' ? 'Personen' : ''), h('button', { class: 'primary', onclick: draw }, groups.length ? 'Neu auslosen' : 'Auslosen')),
      groups.length ? h('div', { class: 'groups' }, groups.map((g) => h('div', { class: 'grp' }, h('b', {}, g.name, h('span', { class: 'muted small' }, ` (${g.members.length})`)), ...g.members.map((m) => h('div', {}, m.displayName))))) : null,
      groups.length ? h('p', { class: 'muted small' }, repeats ? `${repeats} ${repeats === 1 ? 'Paar war' : 'Paare waren'} schon einmal zusammen.` : 'Niemand war mit den anderen schon einmal in einer Gruppe.') : null,
      groups.length ? h('div', { class: 'gmake' }, h('div', { class: 'muted small' }, 'Für jede Gruppe eine gemeinsame Seite anlegen (nur die Gruppe und Lehrkräfte sehen sie):'),
        h('div', { class: 'row' }, title, sheetSel, h('button', { onclick: async () => {
          try {
            const r = await api(`/classes/${cls.id}/gruppen`, { body: { title: title.value, sheetId: sheetSel.value || null, groups: groups.map((g) => ({ name: g.name, members: g.members.map((m) => m.id) })) } });
            toast(`${r.boards.length} Gruppenseiten angelegt – sie stehen bei den Schülern unter „Geteilte Seiten“.`);
          } catch (x) { toast(x.message, true); }
        } }, 'Gruppenseiten anlegen'))) : null].filter(Boolean));
    mode.addEventListener('change', () => groupCard.querySelector('.row .muted.small') && (groupCard.querySelector('.row .muted.small').textContent = mode.value === 'size' ? 'Personen' : ''));
  };

  renderTimer();
  renderPoll();
  renderRand();
  renderGroups();
  const onUpd = (e) => {
    if (!wrap.isConnected) return window.removeEventListener('heft-classroom', onUpd);
    if (e.detail !== cls.id) return;
    renderPoll();
    if (!s().timer || !timerCard.querySelector('.row button.danger')) renderTimer();
  };
  window.addEventListener('heft-classroom', onUpd);
  wrap.append(h('div', { class: 'toolgrid' }, timerCard, pollCard, await quizCard(cls, ctx), randCard, groupCard, await methodenCards(cls, ctx)));
  return wrap;
}

// ---------- Lernstand ----------
export async function progressView(cls, { h, api }) {
  const r = await api(`/classes/${cls.id}/lernstand`);
  const wrap = h('div', { class: 'lernstand' });
  if (!r.lernfelder.length) {
    wrap.append(h('p', { class: 'muted' }, 'Noch keine Blätter mit Punkten, Abgaben oder Lernkarten.'));
    return wrap;
  }
  const color = (v) => (v == null ? '#f1f2f4' : v >= 85 ? '#c9efd3' : v >= 65 ? '#e3f3c4' : v >= 50 ? '#fff1c2' : '#f8c9cf');
  const cell = (x, avg) => {
    const done = x.total ? Math.round((x.done / x.total) * 100) : null;
    return h('td', { style: `background:${color(x.points ?? done)}`, title: [x.points != null ? `Punkte: ${x.score}/${x.max}` : null, x.total ? `Erledigt: ${x.done}/${x.total}` : null, x.kt ? `Lernkarten: ${x.kl}/${x.kt} gelernt` : null, avg?.points != null ? `Klasse: ${avg.points} %` : null].filter(Boolean).join('\n') },
      h('b', {}, x.points != null ? `${x.points} %` : '–'),
      h('div', { class: 'small' }, x.total ? `✓ ${x.done}/${x.total}` : '', x.kt ? ` · 🃏 ${x.karten} %` : ''));
  };
  if (r.teacher) {
    const groups = subjectGroups(cls, r.lernfelder, (lf) => [lf]);
    const lfs = groups.flatMap((g) => g.items);
    wrap.append(
      h('p', { class: 'muted small' }, 'Je Lernfeld: Anteil der erreichten Punkte (Selbstkontrolle, Webapps, Prüfungen), darunter erledigte Blätter (abgegeben oder selbst kontrolliert) und gelernte Lernkarten. Farbe nach Punkten, sonst nach erledigten Blättern.'),
      h('div', { class: 'row', style: 'margin-bottom:.8rem' }, h('a', { class: 'btn', href: `/api/classes/${cls.id}/lernstand.pdf`, target: '_blank', rel: 'noopener', title: 'Eine Seite je Schüler: Stärken, Lücken, offene Blätter, Platz für Notizen' }, '🖨 Lernstand-Blätter der Klasse'), h('span', { class: 'muted small' }, 'Für ein einzelnes Blatt den Namen antippen.')),
      h('div', { class: 'matrix-wrap' }, h('table', { class: 'matrix lstable' },
        h('thead', {}, groups.some((g) => g.fach) ? h('tr', { class: 'subjects' }, h('th', {}), groups.map((g) => h('th', { colspan: g.items.length }, g.fach))) : null,
          h('tr', {}, h('th', {}, 'Schüler/in'), lfs.map((lf) => h('th', {}, lf)))),
        h('tbody', {}, r.students.map((s) => h('tr', {}, h('th', {}, h('a', { href: `/api/classes/${cls.id}/lernstand.pdf?schueler=${s.id}`, target: '_blank', rel: 'noopener', title: 'Lernstand-Blatt zum Drucken' }, s.name)), lfs.map((lf) => cell(s.lf[lf], r.avg[lf]))))),
        h('tfoot', {}, h('tr', {}, h('th', {}, 'Klasse'), lfs.map((lf) => h('td', {}, h('b', {}, r.avg[lf].points != null ? `${r.avg[lf].points} %` : '–'), h('div', { class: 'small' }, r.avg[lf].done != null ? `✓ ${r.avg[lf].done} %` : '', r.avg[lf].karten != null ? ` · 🃏 ${r.avg[lf].karten} %` : ''))))))));
    return wrap;
  }
  // Schüler: eigene Balken mit Klassendurchschnitt
  const me = r.students[0];
  wrap.append(h('p', { class: 'muted small' }, 'Dein Stand je Lernfeld. Der Strich zeigt den Durchschnitt der Klasse.'),
    h('div', { class: 'lsbars' }, underSubjects(h, cls, r.lernfelder, (lf) => [lf], (lf) => {
      const x = me?.lf[lf] || {};
      const v = x.points ?? (x.total ? Math.round((x.done / x.total) * 100) : null);
      const avg = r.avg[lf].points ?? r.avg[lf].done;
      return h('div', { class: 'lsrow' },
        h('div', { class: 'lslf' }, lf),
        h('div', { class: 'lsbar' }, h('i', { style: `width:${v || 0}%;background:${color(v)}` }), avg != null ? h('span', { class: 'avg', style: `left:${avg}%`, title: `Klasse: ${avg} %` }) : null),
        h('div', { class: 'lsval' }, v != null ? `${v} %` : '–', h('div', { class: 'muted small' }, [x.total ? `✓ ${x.done}/${x.total}` : null, x.kt ? `🃏 ${x.kl}/${x.kt}` : null].filter(Boolean).join(' · '))));
    })));
  return wrap;
}

// ---------- Schuljahreswechsel ----------
export async function schoolYearView({ h, api, toast, crumbs, $app }) {
  crumbs({ label: 'Schuljahreswechsel' });
  const d = await api('/schuljahr');
  const rows = d.active.map((c) => {
    const name = h('input', { value: c.suggestName, style: 'width:8rem' });
    const year = h('input', { value: c.suggestYear, style: 'width:6.5rem' });
    const mode = h('select', {}, h('option', { value: 'hoch', selected: !c.last }, 'hochstufen'), h('option', { value: 'archiv', selected: c.last }, 'Ausbildung beendet – archivieren'));
    const go = h('button', { class: 'primary', onclick: async () => {
      const arch = mode.value === 'archiv';
      if (!confirm(arch ? `${c.name} ins Archiv verschieben? Die Schüler sehen ihr Lernportfolio dann nur noch zum Lesen.` : `${c.name} → ${name.value} (${year.value})? Die alte Klasse kommt ins Archiv, Schüler und Lehrkräfte sind in der neuen Klasse.`)) return;
      try {
        await api(`/classes/${c.id}/hochstufen`, { body: arch ? { nurArchivieren: true } : { name: name.value, schoolYear: year.value } });
        toast(arch ? `${c.name} ist im Archiv.` : `${c.name} → ${name.value} – das Material wird abgeglichen.`);
        schoolYearView({ h, api, toast, crumbs, $app });
      } catch (x) { toast(x.message, true); }
    } }, 'Ausführen');
    const toggle = () => { name.disabled = year.disabled = mode.value === 'archiv'; };
    mode.addEventListener('change', toggle);
    toggle();
    return h('tr', {}, h('td', {}, h('b', {}, c.name), h('div', { class: 'muted small' }, `${c.schoolYear || 'ohne Schuljahr'} · ${c.students} Schüler`)), h('td', {}, mode), h('td', {}, name), h('td', {}, year), h('td', {}, go));
  });
  $app.replaceChildren(h('div', { class: 'card' },
    h('h1', { style: 'margin-top:0' }, 'Schuljahreswechsel'),
    h('p', { class: 'muted' }, 'Hochstufen legt die neue Klasse mit denselben Schülern und Lehrkräften an und bekommt das Material aus dem passenden Ordner. Die alte Klasse bleibt als Archiv erhalten: Die Schüler sehen ihr bisheriges Lernportfolio weiter, aber nur zum Lesen. Am besten von oben nach unten vorgehen (erst die Abschlussklassen, dann die anderen).'),
    d.active.length ? h('table', { class: 'list' }, h('tr', {}, h('th', {}, 'Klasse'), h('th', {}, 'Was passiert'), h('th', {}, 'Neuer Name'), h('th', {}, 'Schuljahr'), h('th', {}, '')), rows) : h('p', { class: 'muted' }, 'Keine aktiven Klassen.'),
    h('h2', {}, 'Archiv'),
    d.archived.length ? h('table', { class: 'list' }, d.archived.map((c) => h('tr', {},
      h('td', {}, h('a', { href: `#/klasse/${c.id}` }, c.name), h('div', { class: 'muted small' }, `${c.students} Schüler · archiviert ${String(c.archivedAt || '').slice(0, 10).split('-').reverse().join('.')}`)),
      h('td', {}, h('a', { class: 'btn', href: `/api/classes/${c.id}/hefte.zip` }, '⤓ Alle Lernportfolios als ZIP')),
      h('td', {}, h('button', { onclick: async () => { if (!confirm(`${c.name} wieder aktivieren (bearbeitbar)?`)) return; await api(`/classes/${c.id}/reaktivieren`, { body: {} }); schoolYearView({ h, api, toast, crumbs, $app }); } }, 'Wieder aktivieren'))))) : h('p', { class: 'muted small' }, 'Noch nichts im Archiv.')));
}
