// Oberfläche: kleine Single-Page-App ohne Framework, Routing über #/...
import { openViewer, openBoard } from './viewer.js';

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
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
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
const STATUS_LABEL = { offen: 'offen', begonnen: 'begonnen', abgegeben: 'abgegeben', korrigiert: 'korrigiert' };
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
        await api('/logout', { body: {} }).catch(() => {});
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
          renderUser();
          location.hash = '#/';
        } catch (x) {
          err.textContent = x.message;
        }
      },
    },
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

async function viewHome() {
  crumbs();
  const classes = await api('/classes');
  const isTeacher = me.role !== 'student';
  const out = [h('h1', {}, isTeacher ? 'Meine Klassen' : 'Meine Hefte')];
  if (!classes.length) out.push(h('p', { class: 'muted' }, isTeacher ? 'Noch keine Klassen. Lege unten die erste an.' : 'Du bist noch in keiner Klasse.'));
  out.push(
    h(
      'div',
      { class: 'grid' },
      classes.map((c) =>
        h(
          'a',
          { class: 'tile', href: `#/klasse/${c.id}` },
          h('div', { class: 'name' }, c.name),
          h('div', { class: 'muted small' }, c.staff ? 'gemeinsamer Bereich aller Lehrkräfte' : [c.schoolYear, isTeacher ? `${c.students} Schüler` : null].filter(Boolean).join(' · ')),
          h('div', { class: 'muted small' }, c.teachers.join(', '))
        )
      )
    )
  );

  if (isTeacher) {
    const msg = h('p', { class: 'error' });
    const f = h(
      'form',
      {
        class: 'card',
        style: 'margin-top:1.5rem',
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            const r = await api('/classes', { body: { name: f.cname.value, schoolYear: f.year.value } });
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
        h('button', { class: 'primary' }, 'Anlegen')
      ),
      msg
    );
    out.push(f);
  }
  if (me.role === 'admin') out.push(await adminTeachers(), await adminWebapps());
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
    box, h('div', { style: 'margin-top:1rem' }, f));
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
  const tabs = [['heft', teacher ? 'Notizbuch' : 'Mein Heft']];
  if (teacher) tabs.push(['status', 'Statusmatrix'], ['mitglieder', 'Mitglieder'], ['material', 'Material']);
  return h('nav', { class: 'tabs' }, tabs.map(([k, l]) => h('a', { href: `#/klasse/${cls.id}/${k}`, class: k === active ? 'active' : '' }, l)));
}

async function viewClass(id, tab = 'heft') {
  const nb = await api(`/classes/${id}/notebook`);
  const cls = nb.class;
  crumbs({ label: cls.name, href: `#/klasse/${cls.id}` });
  const head = [h('h1', {}, cls.name, cls.schoolYear ? h('span', { class: 'muted', style: 'font-weight:400' }, ` · ${cls.schoolYear}`) : null), classTabs(cls, tab, nb.teacher)];

  if (tab === 'status' && nb.teacher) return $app.replaceChildren(...head, await matrixView(cls));
  if (tab === 'mitglieder' && nb.teacher) return $app.replaceChildren(...head, await membersView(cls));
  if (tab === 'material' && nb.teacher) return $app.replaceChildren(...head, await materialView(cls));

  const bd = await api(`/classes/${cls.id}/boards`);
  const body = [];
  const examMode = !nb.teacher && cls.examRunning;
  if (!nb.teacher) watchExam(id, tab, cls.examRunning, nb);
  if (examMode) {
    body.push(h('div', { class: 'banner exam', style: 'margin-bottom:1rem;border-radius:6px' }, '📝 Prüfung läuft. Das übrige Heft ist bis zum Einsammeln gesperrt.'));
  } else if (!nb.teacher) {
    body.push(
      h('div', { class: 'row', style: 'margin-bottom:1rem' },
        h('a', { class: 'btn', href: `/api/classes/${cls.id}/heft.pdf`, target: '_blank', rel: 'noopener' }, '⤓ Ganzes Heft als PDF'),
        h('button', { onclick: () => newBoard(cls.id, false) }, '+ Neue Seite')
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
        }, bd.locked ? '🔒 Teilen gesperrt – entsperren' : '🔓 Teilen sperren')
      )
    );
  }
  if (bd.locked && !nb.teacher && !examMode) {
    body.push(h('div', { class: 'banner info', style: 'margin-bottom:1rem;border-radius:6px' }, '🔒 Teilen und Zusammenarbeit sind gerade von der Lehrkraft gesperrt.'));
  }
  if (!nb.sections.length) {
    body.push(h('p', { class: 'muted' }, nb.teacher
      ? 'Noch kein Material. Lege im Material-Repo einen Ordner mit dem Klassennamen an und pushe Arbeitsblätter hinein (siehe Reiter „Material“).'
      : 'Noch keine Arbeitsblätter.'));
  }
  const oldOwn = nb.sections.find((x) => x.area === 'eigene');
  const tree = { children: new Map(), lists: [], items: [] };
  let treeSlot = null;
  for (const sec of nb.sections.filter((x) => x.area !== 'eigene')) {
    const items = sec.items.map((it) => {
      if (sec.area === 'pruefung') return nb.teacher ? examTeacherItem(it, cls, () => viewClass(id, tab)) : examStudentItem(it);
      if (nb.teacher) {
        return h('li', {},
          h('div', { class: 'title' }, h('a', { href: `#/vorschau/${it.id}` }, it.title),
            it.kind === 'webapp' ? h('span', { class: 'badge points', style: 'margin-left:.5rem' }, 'Webapp') : null,
            it.kind === 'file' ? h('a', { class: 'badge points', style: 'margin-left:.5rem', href: `/api/sheets/${it.id}/download` }, '⤓ Download') : null,
            it.fieldCount ? h('span', { class: 'badge points', style: 'margin-left:.5rem' }, `${it.fieldCount} Lösungsfelder`) : null,
            it.html ? h('a', { class: 'badge points', style: 'margin-left:.5rem', href: `/api/sheets/${it.id}/sheet.html`, target: '_blank' }, '🌐 im Browser') : null,
            h('div', { class: 'muted small' }, it.path)),
          sec.area === 'bibliothek' ? h('span', { class: 'muted small' }, `${it.submitted} abgegeben · ${it.corrected} korrigiert · ${it.copies} Schüler`) : h('span', { class: 'badge' }, 'nur Lehrkräfte'),
          it.kind === 'pdf' ? h('button', { title: 'Als gemeinsame Seite in den Zusammenarbeitsbereich stellen', onclick: async () => {
            const r = await api(`/classes/${cls.id}/boards`, { body: { inArea: true, sheetId: it.id } });
            toast('Im Zusammenarbeitsbereich abgelegt.');
            location.hash = `#/seite/${r.id}`;
          } }, '👥 Gruppenarbeit') : null
        );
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
          it.html ? h('a', { class: 'muted small', style: 'margin-left:.6rem', href: `#/blatt/${it.copyId}` }, 'als Heftseite') : null,
          it.updateAvailable ? h('span', { class: 'badge neu', style: 'margin-left:.5rem' }, 'neue Version') : null),
        it.kind === 'webapp' ? h('span', { class: 'badge points' }, 'Webapp') : null,
        it.maxScore != null && it.score != null && (it.kind === 'webapp' || ['abgegeben', 'korrigiert'].includes(it.status))
          ? h('span', { class: 'badge points' }, `${fmtNum(it.score)}/${fmtNum(it.maxScore)} P.`)
          : null,
        it.kind === 'blank' ? h('span', { class: 'muted small' }, 'eigene Seite') : badge(it.status)
      );
    });
    const list = items.length ? h('ul', { class: 'sheet-list' }, items) : h('p', { class: 'muted small' }, 'Noch nichts hier.');
    // Material aus Ordnern: aufklappbarer Baum wie im Material-Repo (LF › Kapitel › …)
    if (sec.area === 'bibliothek' && sec.folder) {
      const parts = sec.folder.split('/');
      const titles = sec.title.split(' › ');
      let node = tree;
      parts.forEach((p, k) => {
        if (!node.children.has(p)) node.children.set(p, { title: titles[k] || p, key: parts.slice(0, k + 1).join('/'), children: new Map(), lists: [], items: [] });
        node = node.children.get(p);
      });
      node.lists.push(list);
      node.items.push(...sec.items);
      if (!treeSlot) {
        treeSlot = h('div', { class: 'tree' });
        body.push(treeSlot);
      }
      continue;
    }
    body.push(h('div', { class: 'section' + (sec.title.includes(' › ') ? ' sub' : '') }, sectionHead(sec.title), list));
  }
  if (treeSlot) treeSlot.append(...[...tree.children.values()].map((n) => renderFolder(n, cls.id, nb.teacher, 0)));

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

// Aufklappbarer Ordner; Zustand je Klasse und Ordner im Browser gemerkt (Standard: oberste Ebene offen)
function renderFolder(node, classId, teacher, depth) {
  const all = [];
  const collect = (n) => {
    all.push(...n.items);
    n.children.forEach(collect);
  };
  collect(node);
  const key = `heft-ordner:${classId}:${node.key}`;
  let open = depth === 0;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) open = saved === '1';
  } catch {
    /* privat */
  }
  const open$ = all.filter((i) => ['offen', 'begonnen'].includes(i.status) && i.kind !== 'file').length;
  const info = teacher
    ? `${all.length} ${all.length === 1 ? 'Eintrag' : 'Einträge'}`
    : open$ ? `${open$} offen` : all.length ? 'alles erledigt' : '';
  const d = h('details', { class: `folder depth-${Math.min(depth, 3)}` },
    h('summary', {}, h('span', { class: 'ftitle' }, node.title), info ? h('span', { class: `finfo${!teacher && open$ ? ' todo' : ''}` }, info) : null),
    ...node.lists,
    ...[...node.children.values()].map((c) => renderFolder(c, classId, teacher, depth + 1)));
  d.open = open;
  d.addEventListener('toggle', () => {
    try {
      localStorage.setItem(key, d.open ? '1' : '0');
    } catch {
      /* privat */
    }
  });
  return d;
}

// "LF2 IT-Technik › Hardware": übergeordnete Ordner klein davor
function sectionHead(title) {
  const parts = title.split(' › ');
  const last = parts.pop();
  return h('h3', {}, parts.length ? h('span', { class: 'muted', style: 'font-weight:400' }, parts.join(' › ') + ' › ') : null, last);
}

// ---------- Prüfungen ----------
const EXAM_LABEL = { bereit: 'bereit', laeuft: 'läuft', eingesammelt: 'eingesammelt', freigegeben: 'freigegeben' };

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
  if (st === 'laeuft') buttons.push(h('button', { class: 'danger', onclick: () => act('collect', 'Eingesammelt. Das Heft ist wieder frei.', 'Jetzt einsammeln? Wer noch nicht abgegeben hat, gibt automatisch ab.') }, '■ Einsammeln'));
  if (st === 'eingesammelt') buttons.push(h('button', { onclick: () => act('release', 'Freigegeben: Schüler sehen ihre korrigierte Prüfung.', 'Korrektur für die Schüler freigeben?') }, '👁 Freigeben'));
  if (st === 'freigegeben') buttons.push(h('button', { onclick: () => act('release', 'Freigabe zurückgenommen.', null, { back: true }) }, 'Freigabe zurücknehmen'));
  if (st === 'eingesammelt' || st === 'freigegeben') {
    buttons.push(it.examHidden
      ? h('button', { onclick: () => act('hide', 'Wieder bei den Schülern im Heft.', null, { hidden: false }) }, '↩ Wieder einblenden')
      : h('button', { title: 'Bei den Schülern aus dem Heft nehmen. Bei dir bleibt alles erhalten.', onclick: () => act('hide', 'Bei den Schülern ausgeblendet.', 'Prüfung bei allen Schülern aus dem Heft nehmen? Bei dir bleibt sie mit Korrektur erhalten.', { hidden: true }) }, '🙈 Bei Schülern ausblenden'));
  }
  if (st !== 'bereit') buttons.push(h('a', { class: 'btn', href: `/api/exams/${it.id}/export.zip`, title: 'Alle Prüfungen als PDF (je Schüler und gesamt) in einer ZIP-Datei' }, '⤓ ZIP'));
  const progress = st === 'bereit' ? 'noch nicht gestartet' : `${it.submitted + it.corrected} von ${it.copies} abgegeben · ${it.corrected} korrigiert`;
  return h('li', {},
    h('div', { class: 'title' }, h('a', { href: `#/vorschau/${it.id}` }, it.title),
      it.fieldCount ? h('span', { class: 'badge points', style: 'margin-left:.5rem' }, `${it.fieldCount} Felder`) : null,
      h('div', { class: 'muted small' }, progress)),
    h('span', { class: `badge exam-${st}` }, EXAM_LABEL[st]),
    it.examHidden ? h('span', { class: 'badge', title: 'Schüler sehen diese Prüfung nicht mehr' }, 'ausgeblendet') : null,
    h('span', { class: 'row', style: 'gap:.4rem' }, buttons));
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
  const tpl = h('select', {}, h('option', { value: 'kariert' }, 'kariert'), h('option', { value: 'liniert' }, 'liniert'), h('option', { value: 'blanko' }, 'leer'));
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

async function matrixView(cls) {
  const m = await api(`/classes/${cls.id}/matrix`);
  if (!m.students.length || !m.sheets.length) {
    return h('p', { class: 'muted' }, !m.students.length ? 'Noch keine Schüler in der Klasse.' : 'Noch keine Arbeitsblätter verteilt.');
  }
  const byKey = new Map(m.cells.map((c) => [`${c.studentId}:${c.sheetId}`, c]));
  const thead = h('thead', {}, h('tr', {}, h('th', {}, 'Schüler'),
    m.sheets.map((s) => h('th', { title: s.title }, h('span', { class: 'sec' }, s.section + (s.kind === 'webapp' ? ' · Webapp' : s.kind === 'file' ? ' · Download' : '')), s.title)),
    h('th', {}, 'Heft')));
  const tbody = h('tbody', {}, m.students.map((st) =>
    h('tr', {}, h('th', {}, st.name),
      m.sheets.map((s) => {
        const c = byKey.get(`${st.id}:${s.id}`);
        if (!c) return h('td', {}, '–');
        const time = c.status === 'korrigiert' ? c.correctedAt : c.status === 'abgegeben' ? c.submittedAt : c.status === 'begonnen' ? (c.lastEdit || c.startedAt) : null;
        const tip = [`begonnen: ${fmt(c.startedAt) || '–'}`, `zuletzt bearbeitet: ${fmt(c.lastEdit) || '–'}`, `abgegeben: ${fmt(c.submittedAt) || '–'}`, `korrigiert: ${fmt(c.correctedAt) || '–'}`].join('\n');
        const pts = c.maxScore != null && c.score != null ? h('span', { class: 't' }, `${fmtNum(c.score)}/${fmtNum(c.maxScore)} P.`) : null;
        if (s.kind === 'file') {
          return h('td', { class: `cell ${c.status}`, title: c.startedAt ? `heruntergeladen: ${fmt(c.startedAt)}` : 'noch nicht heruntergeladen' },
            c.status === 'offen' ? 'offen' : 'geladen', c.startedAt ? h('span', { class: 't' }, fmt(c.startedAt)) : null);
        }
        return h('td', { class: `cell ${c.status}`, title: tip, onclick: () => (location.hash = `#/blatt/${c.id}`) }, STATUS_LABEL[c.status], pts, time ? h('span', { class: 't' }, fmt(time)) : null);
      }),
      h('td', {}, h('a', { href: `/api/classes/${cls.id}/heft.pdf?student=${st.id}`, target: '_blank', rel: 'noopener', title: 'Heft als PDF' }, '⤓ PDF'))
    )));
  const tfoot = h('tfoot', {}, h('tr', {}, h('td', {}, ''),
    m.sheets.map((s) => {
      const cs = m.cells.filter((c) => c.sheetId === s.id);
      const n = (st) => cs.filter((c) => c.status === st).length;
      return h('td', {}, `${n('abgegeben') + n('korrigiert')}/${cs.length} abgegeben`);
    }), h('td', {})));
  return h('div', {},
    h('div', { class: 'legend' }, ['offen', 'begonnen', 'abgegeben', 'korrigiert'].map(badge),
      h('span', { class: 'muted small' }, 'Klick auf eine Zelle öffnet das Blatt des Schülers. Zeitstempel beim Überfahren.')),
    h('div', { class: 'matrix-wrap' }, h('table', { class: 'matrix' }, thead, tbody, tfoot)));
}

async function membersView(cls) {
  const members = await api(`/classes/${cls.id}/members`);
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

  const addTeacher = h('form', {
    class: 'row',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api(`/classes/${cls.id}/teachers`, { body: { username: addTeacher.un.value } });
        addTeacher.reset();
        toast('Lehrkraft hinzugefügt.');
        refreshList();
      } catch (x) {
        toast(x.message, true);
      }
    },
  }, h('input', { name: 'un', placeholder: 'Benutzername der Lehrkraft', required: true }), h('button', {}, 'Zur Klasse hinzufügen'));

  const listBox = h('div');
  function renderList(rows) {
    listBox.replaceChildren(h('table', { class: 'list' },
      h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Benutzername'), h('th', {}, 'Rolle'), h('th', {}, '')),
      rows.map((u) => h('tr', {},
        h('td', {}, u.displayName), h('td', {}, u.username), h('td', {}, u.role === 'teacher' ? 'Lehrkraft' : 'Schüler'),
        h('td', { style: 'text-align:right' },
          u.ldap ? h('span', { class: 'muted small' }, 'LLDAP') : u.role === 'student' ? h('button', { onclick: async () => {
            if (!confirm(`Neues Passwort für ${u.displayName} erzeugen?`)) return;
            const r = await api(`/users/${u.id}/reset-password`, { body: {} });
            result.replaceChildren(credTable([r]));
          } }, 'Passwort zurücksetzen') : null,
          ' ',
          u.id !== me.id ? h('button', { class: 'danger', onclick: async () => {
            if (!confirm(`${u.displayName} aus der Klasse entfernen? Das Heft bleibt gespeichert.`)) return;
            await api(`/classes/${cls.id}/members/${u.id}`, { method: 'DELETE' });
            refreshList();
          } }, 'Entfernen') : null)
      ))));
  }
  async function refreshList() {
    renderList(await api(`/classes/${cls.id}/members`));
  }
  renderList(members);
  return h('div', {},
    result,
    h('div', { class: 'card' }, addStudents),
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Gemeinsame Klasse'), h('p', { class: 'muted small' }, 'Kolleginnen und Kollegen sehen dann Notizbuch, Statusmatrix und können korrigieren.'), addTeacher),
    h('h2', {}, 'Mitglieder'),
    listBox);
}

async function materialView(cls) {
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
      renderLog((await api('/sync/log')).log);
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
      const worked = rem.reduce((n, r) => n + r.worked, 0);
      removedCard = h('div', { class: 'card' },
        h('h3', { style: 'margin-top:0' }, `Nicht mehr im Material (${rem.length})`),
        h('p', { class: 'muted small' }, 'Diese Blätter liegen nicht mehr im Material-Repo. Schüler sehen sie nur noch, wenn sie schon daran gearbeitet haben.'),
        h('ul', { class: 'small', style: 'max-height:12rem;overflow:auto' }, rem.map((r) => h('li', {}, `${r.className}: ${r.path}`, r.worked ? h('b', {}, ` – ${r.worked} mit Schülerarbeit`) : null))),
        h('button', { class: 'danger', onclick: async () => {
          if (!confirm(`${rem.length} Blätter endgültig löschen?${worked ? ` Dabei gehen ${worked} bearbeitete Schülerkopien verloren.` : ''} Das lässt sich nicht rückgängig machen.`)) return;
          const r = await api('/sync/purge', { body: {} });
          toast(`${r.deleted} Blätter gelöscht.`);
          removedCard.remove();
        } }, '🗑️ Endgültig löschen'));
    }
  }
  return h('div', {},
    removedCard,
    h('div', { class: 'card' },
      h('div', { class: 'row' }, btn, h('span', { class: 'muted small' },
        info.repo ? `Repo: ${info.repo}` : `Lokaler Ordner: ${info.dir}`,
        ` · automatisch alle ${info.intervalMin} Min.`, info.webhook ? ' · Webhook aktiv' : '')),
      h('h3', {}, 'Ordnerkonvention im Material-Repo'),
      h('pre', { class: 'tree' }, `${cls.name}/
├── 01_LF2 Betriebssysteme/
│   ├── 01_Dateisysteme.pptx     → wird zu PDF umgewandelt
│   └── 02_Partitionierung.pdf
├── 02_LF3 Netzwerke/
│   └── 01_Subnetting.docx
└── _Lehrer/
    └── Lösungen.pdf             → nur für Lehrkräfte`),
      h('p', { class: 'muted small' }, 'Ein Ordner ohne Buchstaben gilt auch für die Parallelklassen: „IT10“ geht an IT10A, IT10B … (zusätzlich kann es einen eigenen Ordner „IT10A“ geben). Führende Nummern legen die Reihenfolge fest und werden im Titel ausgeblendet. Jede geänderte Datei wird eine neue Version: Wer noch nicht angefangen hat, bekommt sie automatisch, alle anderen sehen einen Hinweis.'),
      h('h3', {}, 'Selbstkontrolle in PowerPoint'),
      h('p', { class: 'small' }, 'Textfelder, die im Auswahlbereich „Lösung …“ heißen, oder Text in ', h('strong', { style: `color:#${info.color}` }, `der Lösungsfarbe #${info.color}`), ' werden zu Eingabefeldern. Zahlen mit Einheit werden als Zahl geprüft, kurze Antworten als Wort, lange Antworten und Rechenwege sind Freitext mit aufdeckbarer Lösung. Geprüft wird nach der Abgabe.'),
      h('table', { class: 'list small' },
        h('tr', {}, h('th', {}, 'Im Textfeld'), h('th', {}, 'Bedeutung')),
        h('tr', {}, h('td', {}, h('code', {}, 'NTFS')), h('td', {}, 'Wort, Groß-/Kleinschreibung und Leerzeichen egal (Alternativen mit | trennen)')),
        h('tr', {}, h('td', {}, h('code', {}, '#24 ±1')), h('td', {}, 'Zahl mit Toleranz, Einheit dahinter erlaubt')),
        h('tr', {}, h('td', {}, h('code', {}, '[x]'), ' / ', h('code', {}, '[ ]')), h('td', {}, 'Ankreuzfeld: muss angekreuzt bzw. leer sein')),
        h('tr', {}, h('td', {}, h('code', {}, '?Musterlösung')), h('td', {}, 'Freitext ohne Prüfung, Lösung nach der Abgabe aufdeckbar'))),
      h('h3', {}, 'Webapp einbinden'),
      h('p', { class: 'small' }, 'Lege eine Textdatei mit der Endung ', h('code', {}, '.webapp'), ' in den Abschnitt. Die App muss vorher auf der Startseite (Admin) registriert sein.'),
      h('pre', { class: 'tree' }, `name: Netzwerk-Rallye
app: netzwerk-rally
url: https://rallye.example.de/`)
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
      s.solutionUrl ? h('a', { class: 'btn', href: s.solutionUrl, target: '_blank', title: 'Blatt mit allen Lösungen in Rot, zum Drucken' }, 'Mit Lösung öffnen (PDF)') : null,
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
      } }, 'Webapp als Lehrkraft öffnen') : null,
      s.webapp ? h('span', { class: 'muted small' }, `${s.webapp.app} · ${s.webapp.url}`) : null),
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
    box.append(h('b', {}, `Die Webapp „${s.webapp.app}“ ist im Heft noch nicht registriert.`),
      h('p', { class: 'muted small' }, 'Das kann nur der Admin (Startseite → Webapps).'));
    return box;
  }
  box.append(
    h('b', {}, `Die Webapp „${s.webapp.app}“ ist im Heft noch nicht registriert.`),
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

function viewSettings() {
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
        msg.textContent = r.central ? 'Passwort geändert. Es gilt ab sofort für alle Schuldienste (Heft, Spiele …).' : 'Passwort geändert.';
        f.reset();
      } catch (x) {
        msg.className = 'error';
        msg.textContent = x.message;
      }
    },
  },
  h('h1', {}, 'Konto'),
  h('p', { class: 'muted' }, `${me.displayName} · ${me.username}`),
  h('p', { class: 'small muted' }, 'Tipp fürs iPad: In Safari auf Teilen → „Zum Home-Bildschirm“ tippen. Dann startet das Heft wie eine App, ohne Safari-Leiste.'),
  h('h2', { style: 'font-size:1.1rem;margin-bottom:0' }, 'Passwort ändern'),
  me.ldap ? h('p', { class: 'small muted' }, 'Dein Schulkonto gilt für alle Dienste. Das neue Passwort gilt danach überall.') : null,
  h('label', {}, 'Bisheriges Passwort'), h('input', { name: 'o', type: 'password', autocomplete: 'current-password', required: true }),
  h('label', {}, 'Neues Passwort (mind. 8 Zeichen)'), h('input', { name: 'n', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 }),
  h('label', {}, 'Neues Passwort wiederholen'), h('input', { name: 'w', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 }),
  h('div', { style: 'margin-top:1rem' }, h('button', { class: 'primary' }, 'Ändern')), msg);
  $app.replaceChildren(f);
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
  if (!me && hash !== '#/login') {
    try {
      me = (await api('/me')).user;
    } catch {
      return;
    }
  }
  renderUser();
  const parts = hash.slice(2).split('/');
  try {
    if (parts[0] === 'login') return viewLogin();
    if (parts[0] === 'klasse') return await viewClass(Number(parts[1]), parts[2] || 'heft');
    if (parts[0] === 'seite') {
      document.querySelector('main').className = 'wide';
      document.body.classList.add('viewing');
      cleanup = await openBoard($app, Number(parts[1]), { me, api, h, toast, crumbs, fmt });
      return;
    }
    if (parts[0] === 'blatt') {
      document.querySelector('main').className = 'wide';
      document.body.classList.add('viewing');
      cleanup = await openViewer($app, Number(parts[1]), { me, api, h, toast, crumbs, fmt });
      return;
    }
    if (parts[0] === 'vorschau') return await viewPreview(Number(parts[1]));
    if (parts[0] === 'einstellungen') return viewSettings();
    return await viewHome();
  } catch (x) {
    $app.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'error' }, x.message), h('a', { href: '#/' }, 'Zur Startseite')));
  }
}

window.addEventListener('hashchange', route);
route();
