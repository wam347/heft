// Gruppen-Chat eines Auftrags: Knopf unten rechts, Fenster daneben. Bleibt beim Wechsel der Phase offen.
import { chatRead } from './classroom-ui.js';

const stamp = (iso) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} ${time}`;
};

export function groupChat(groupId, { h, api, toast, me, startOpen }) {
  const url = `/auftrag-gruppen/${groupId}/chat`;
  let data = null, open = false, alive = true, busy = false, again = false, drawn = '';

  const list = h('div', { class: 'cmsgs', role: 'log', 'aria-live': 'polite', tabindex: 0, 'aria-label': 'Nachrichten' });
  const info = h('p', { class: 'cinfo' });
  const input = h('textarea', { rows: 1, 'aria-label': 'Nachricht an deine Gruppe', placeholder: 'Nachricht an deine Gruppe …' });
  const sendBtn = h('button', { class: 'primary', type: 'submit' }, 'Senden');
  const form = h('form', { class: 'cform' }, input, sendBtn);
  const closed = h('p', { class: 'cclosed muted small' }, 'Hier kann man nur noch lesen.');
  const badge = h('span', { class: 'cbadge' });
  const button = h('button', { class: 'cbtn primary', 'aria-expanded': 'false', 'aria-controls': 'job-chat', onclick: () => toggle(true) }, '💬 Gruppen-Chat', badge);
  const panel = h('section', { id: 'job-chat', class: 'cpanel', 'aria-label': 'Gruppen-Chat' },
    h('header', {}, h('b', {}, '💬 Gruppen-Chat'), h('button', { 'aria-label': 'Chat schließen', onclick: () => { toggle(false); button.focus(); } }, '✕')),
    info, list, form, closed);
  panel.hidden = true;
  const el = h('div', { class: 'jchat' }, button, panel);

  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  const toEnd = () => { list.scrollTop = list.scrollHeight; };
  const remove = async (m) => {
    if (!confirm(m.userId === me.id ? 'Deine Nachricht löschen?' : `Nachricht von ${m.name} löschen?`)) return;
    try { data = await api(`${url}/${m.id}`, { method: 'DELETE' }); draw(); } catch (x) { toast(x.message, true); }
  };
  const bubble = (m) => {
    const mine = m.userId === me.id;
    return h('div', { class: 'cmsg' + (mine ? ' mine' : '') + (m.deleted ? ' gone' : '') },
      h('div', { class: 'cmeta' }, h('b', {}, mine ? 'Du' : m.name), h('span', {}, stamp(m.at)),
        !m.deleted && (mine || data.teacher) ? h('button', { class: 'cdel', title: 'Löschen', 'aria-label': `Nachricht von ${mine ? 'dir' : m.name} löschen`, onclick: () => remove(m) }, '🗑') : null),
      h('div', { class: 'ctext' }, m.deleted ? (m.deleted === 'lehrkraft' ? 'Von der Lehrkraft gelöscht' : 'Nachricht gelöscht') : m.text));
  };
  const markRead = () => {
    const last = data.messages.at(-1)?.id;
    if (!last || !data.unread || data.teacher) return;
    data.unread = 0;
    chatRead(groupId);
    api(`${url}/gelesen`, { body: { id: last } }).catch(() => {});
  };
  function draw() {
    if (!data) return;
    if (open && !document.hidden) markRead();
    const n = data.teacher ? data.messages.filter((m) => !m.deleted).length : data.unread;
    badge.textContent = n || '';
    badge.hidden = !n;
    badge.classList.toggle('quiet', data.teacher);
    badge.setAttribute('aria-label', data.teacher ? `${n} Nachrichten` : `${n} neue Nachrichten`);
    info.textContent = data.teacher
      ? `Du liest mit und kannst Nachrichten löschen. Im Chat der Gruppe steht, dass Lehrkräfte mitlesen können. Nachrichten werden nicht gespeichert: Sie verschwinden mit dem Abschluss des Auftrags, spätestens nach ${data.stunden} Stunden.`
      : `Lehrkräfte können mitlesen und Nachrichten löschen. Nachrichten werden nicht gespeichert: Sie verschwinden, wenn der Auftrag fertig ist, spätestens nach ${data.stunden} Stunden. Wichtiges gehört in eure Doku.`;
    form.hidden = !data.canWrite;
    closed.hidden = data.canWrite || data.teacher;
    input.maxLength = data.max;
    const now = JSON.stringify(data.messages);
    if (now === drawn) return;
    const stay = drawn && !atEnd();
    drawn = now;
    const top = list.scrollTop;
    list.replaceChildren(...(data.messages.length ? data.messages.map(bubble) : [h('p', { class: 'muted small' }, data.teacher ? 'Noch keine Nachrichten.' : 'Noch keine Nachrichten. Schreib zum Beispiel: „Wer macht was?“')]));
    if (stay) list.scrollTop = top; else toEnd();
  }
  const refresh = async () => {
    if (!alive) return;
    if (busy) return void (again = true);
    busy = true;
    try {
      const n = await api(url);
      if (alive) { data = n; draw(); }
    } catch (x) {
      if (!x.offline && alive) stop(); // nicht mehr in der Gruppe, Prüfung läuft …
    } finally {
      busy = false;
      if (again) { again = false; refresh(); }
    }
  };
  function toggle(on) {
    open = on;
    panel.hidden = !on;
    button.hidden = on;
    button.setAttribute('aria-expanded', String(on));
    document.body.classList.toggle('chat-open', on);
    if (!on) return;
    draw();
    toEnd();
    if (data?.canWrite) input.focus();
  }
  const fit = () => { input.style.height = 'auto'; input.style.height = `${Math.min(130, input.scrollHeight + 2)}px`; };
  const send = async () => {
    const text = input.value.trim();
    if (!text || sendBtn.disabled) return;
    sendBtn.disabled = true;
    try {
      data = await api(url, { body: { text } });
      if (input.value.trim() === text) input.value = ''; // sonst wurde inzwischen weitergeschrieben
      fit();
      draw();
      toEnd();
    } catch (x) { toast(x.message, true); } finally { sendBtn.disabled = false; }
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
  input.addEventListener('input', fit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggle(false); button.focus(); } });
  const onMsg = (e) => { if (e.detail.groupId === groupId) refresh(); };
  const onShow = () => { if (!document.hidden) refresh(); };
  window.addEventListener('heft-chat', onMsg);
  document.addEventListener('visibilitychange', onShow);
  const iv = setInterval(refresh, 10000); // falls die Live-Verbindung fehlt
  function stop() {
    alive = false;
    clearInterval(iv);
    window.removeEventListener('heft-chat', onMsg);
    document.removeEventListener('visibilitychange', onShow);
    document.body.classList.remove('chat-open');
    el.remove();
  }
  refresh().then(() => { if (alive && startOpen) toggle(true); });
  return { el, stop, refresh };
}
