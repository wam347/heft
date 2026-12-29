// Rückmeldung am Blatt: Lehrkraft schreibt Kommentare, setzt Stempel und spricht Sprachnachrichten auf.
// Schüler sehen die Rückmeldung oben am Blatt.
export function feedbackPanel({ copyId, role, api, h, toast, fmt }) {
  const el = h('section', { class: 'feedback', hidden: true });
  let items = [];
  let stamps = [];
  let open = false;
  let snippets = null; // eigene Textbausteine, beim ersten Öffnen geladen
  let editSnippets = false;
  let draft = ''; // angefangener Kommentar bleibt beim Neuzeichnen stehen
  const teacher = role === 'teacher';

  const fmtSec = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

  function render() {
    el.hidden = !teacher && !items.length;
    const list = items.length
      ? h('ul', { class: 'fb-list' }, items.map((f) => h('li', { class: `fb fb-${f.kind}` },
        f.kind === 'stamp' ? h('span', { class: 'stamp' + (/verbesser|vervollst|rücksprache/i.test(f.text) ? ' warn' : '') }, f.text)
          : f.kind === 'audio' ? h('span', { class: 'audio' }, '🎙 ', h('audio', { controls: true, preload: 'none', src: f.audioUrl }), f.seconds ? h('span', { class: 'muted small' }, fmtSec(f.seconds)) : null)
            : h('p', {}, f.text),
        h('span', { class: 'meta' }, [f.author, fmt(f.at)].filter(Boolean).join(' · ')),
        teacher ? h('button', { class: 'x', title: 'Entfernen', 'aria-label': 'Rückmeldung entfernen', onclick: async () => {
          if (!confirm('Diese Rückmeldung entfernen?')) return;
          try { items = (await api(`/feedback/${f.id}`, { method: 'DELETE' })).items; render(); } catch (x) { toast(x.message, true); }
        } }, '×') : null)))
      : null;
    const head = h('header', {},
      h('h3', {}, '💬 Rückmeldung', items.length ? h('span', { class: 'count' }, items.length) : null),
      teacher ? h('button', { onclick: () => { open = !open; render(); if (open && !snippets) loadSnippets(); } }, open ? 'Schließen' : '+ Rückmeldung geben') : null);
    const tools = teacher && open ? editor() : null;
    el.replaceChildren(head, list || (teacher && !open ? h('p', { class: 'muted small', style: 'margin:.2rem 0 0' }, 'Noch keine Rückmeldung. Stempel, Kommentar oder Sprachnachricht – der Schüler sieht sie oben am Blatt.') : ''), tools || '');
  }

  async function post(body) {
    try {
      items = (await api(`/copies/${copyId}/feedback`, { body })).items;
      if (body.kind === 'text') draft = '';
      render();
    } catch (x) {
      toast(x.offline ? 'Rückmeldungen gehen nur mit Verbindung.' : x.message, true);
    }
  }

  async function loadSnippets() {
    try { snippets = (await api('/textbausteine')).items; render(); } catch (x) { if (!x.offline) toast(x.message, true); }
  }
  // Eigene Textbausteine: Antippen setzt den Text in den Kommentar, abgeschickt wird erst mit „Senden“
  function snippetBar(ta) {
    if (!snippets) return null;
    const save = async () => {
      if (!ta.value.trim()) { toast('Schreib zuerst einen Kommentar. Dann kannst du ihn als Textbaustein merken.', true); return ta.focus(); }
      try {
        snippets = (await api('/textbausteine', { body: { text: ta.value } })).items;
        render();
        toast('Als Textbaustein gemerkt.');
      } catch (x) { toast(x.message, true); }
    };
    const remove = async (s) => {
      try {
        snippets = (await api(`/textbausteine/${s.id}`, { method: 'DELETE' })).items;
        if (!snippets.length) editSnippets = false;
        render();
      } catch (x) { toast(x.message, true); }
    };
    return h('div', { class: 'snippets' },
      h('span', { class: 'muted small' }, 'Meine Textbausteine:'),
      snippets.length ? snippets.map((s) => (editSnippets
        ? h('button', { class: 'snip del', title: 'Diesen Textbaustein löschen', 'aria-label': `Textbaustein löschen: ${s.text}`, onclick: () => remove(s) }, h('span', {}, s.text), '×')
        : h('button', { class: 'snip', title: s.text, onclick: () => {
          ta.value = draft = (ta.value.trim() ? `${ta.value.trimEnd()} ` : '') + s.text;
          ta.focus();
        } }, h('span', {}, s.text)))) : h('span', { class: 'muted small' }, 'noch keine.'),
      h('button', { class: 'link', onclick: save }, '+ Kommentar als Textbaustein merken'),
      snippets.length ? h('button', { class: 'link', onclick: () => { editSnippets = !editSnippets; render(); } }, editSnippets ? 'Fertig' : 'Löschen …') : null);
  }

  function editor() {
    const ta = h('textarea', { rows: 2, placeholder: 'Kommentar an den Schüler …', maxlength: 2000, oninput: (e) => { draft = e.target.value; } });
    ta.value = draft;
    const rec = recorder();
    return h('div', { class: 'fb-edit' },
      h('div', { class: 'stamps' }, stamps.map((s) => h('button', { class: 'stamp-btn' + (/verbesser|vervollst|rücksprache/i.test(s) ? ' warn' : ''), onclick: () => post({ kind: 'stamp', text: s }) }, s))),
      h('div', { class: 'row' }, ta, h('button', { class: 'primary', onclick: () => ta.value.trim() && post({ kind: 'text', text: ta.value }) }, 'Senden')),
      snippetBar(ta),
      rec);
  }

  function recorder() {
    const wrap = h('div', { class: 'row rec' });
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      wrap.append(h('span', { class: 'muted small' }, 'Sprachnachrichten gehen in diesem Browser nicht.'));
      return wrap;
    }
    let mr = null;
    let chunks = [];
    let t0 = 0;
    let timer = null;
    const label = h('span', { class: 'muted small' });
    const btn = h('button', { onclick: () => (mr ? stop() : start()) }, '🎙 Sprachnachricht aufnehmen');
    wrap.append(btn, label);
    async function start() {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        return toast('Kein Zugriff auf das Mikrofon.', true);
      }
      const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      chunks = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(timer);
        const secs = (Date.now() - t0) / 1000;
        const blob = new Blob(chunks, { type: (mr.mimeType || type || 'audio/webm').split(';')[0] });
        mr = null;
        btn.textContent = '🎙 Sprachnachricht aufnehmen';
        btn.classList.remove('rec-on');
        if (secs < 1) return (label.textContent = 'Zu kurz.');
        label.textContent = 'Wird gesendet …';
        try {
          const r = await fetch(`/api/copies/${copyId}/feedback/audio?s=${secs.toFixed(1)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': blob.type }, body: blob });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || 'Fehler beim Senden.');
          items = j.items;
          open = false;
          render();
        } catch (x) {
          label.textContent = '';
          toast(x.message, true);
        }
      };
      mr.start(1000);
      t0 = Date.now();
      btn.textContent = '■ Aufnahme beenden und senden';
      btn.classList.add('rec-on');
      timer = setInterval(() => {
        const s = (Date.now() - t0) / 1000;
        label.textContent = `● ${fmtSec(s)}`;
        if (s >= 180) stop(); // höchstens 3 Minuten
      }, 250);
    }
    function stop() {
      if (mr && mr.state !== 'inactive') mr.stop();
    }
    return wrap;
  }

  el.load = async () => {
    try {
      const r = await api(`/copies/${copyId}/feedback`);
      items = r.items || [];
      stamps = r.stamps || [];
    } catch {
      items = [];
    }
    render();
  };
  el.load();
  return el;
}
