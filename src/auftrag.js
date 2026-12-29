// Aufträge nach der vollständigen Handlung: Ticket → Information → Planung → Ausführung → Kontrolle → Bewertung.
// Die Tickets stehen in „_Auftrag ….txt“ im Material-Repo. Eine Gruppe bearbeitet ein Ticket gemeinsam;
// die Lehrkraft schaltet die Phasen weiter. Dazu: Anwesenheit des Tages und Gruppen, die sich selten wiederholen.
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');
const { groupCount } = require('./auftrag-regeln');
const rollen = require('./rollen');

db.exec(`
CREATE TABLE IF NOT EXISTS attendance (
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  present INTEGER NOT NULL,
  PRIMARY KEY (class_id, user_id, day)
);
CREATE TABLE IF NOT EXISTS job_templates (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  path TEXT NOT NULL UNIQUE,
  folder TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  hash TEXT NOT NULL,
  def TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  def TEXT NOT NULL,                   -- Stand der Ticketdatei beim Start
  folder TEXT NOT NULL DEFAULT '',
  phase INTEGER NOT NULL DEFAULT 0,    -- 0 … 5
  done INTEGER NOT NULL DEFAULT 0,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS job_groups (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ticket INTEGER NOT NULL DEFAULT 0,
  board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL,
  makeup INTEGER NOT NULL DEFAULT 0    -- 1 = wird nachgeholt (alle Phasen offen, auch nach dem Ende)
);
CREATE TABLE IF NOT EXISTS job_members (
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES job_groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (job_id, user_id)
);
CREATE INDEX IF NOT EXISTS job_members_group ON job_members (group_id);
CREATE TABLE IF NOT EXISTS job_fields (
  group_id INTEGER NOT NULL REFERENCES job_groups(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  by_user INTEGER REFERENCES users(id) ON DELETE SET NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (group_id, key)
);
-- Wer war über „Gruppen auslosen“ schon zusammen (Aufträge zählen über job_members)
CREATE TABLE IF NOT EXISTS pair_log (
  a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
try { db.exec('ALTER TABLE users ADD COLUMN seen_day TEXT'); } catch {}

const chat = require('./chat'); // braucht job_groups und job_members

const PHASES = [
  { key: 'ticket', name: 'Ticket', min: 2 },
  { key: 'information', name: 'Information', min: 25 },
  { key: 'planung', name: 'Planung', min: 15 },
  { key: 'ausfuehrung', name: 'Ausführung', min: 20 },
  { key: 'kontrolle', name: 'Kontrolle', min: 15 },
  { key: 'bewertung', name: 'Bewertung', min: 10 },
];
const DEFAULT_FIELDS = {
  2: [
    { label: 'Mögliche Lösung 1', hint: 'Wir können …' },
    { label: 'Vorteile und Nachteile von Lösung 1', hint: 'Gut ist … / Nicht gut ist …' },
    { label: 'Mögliche Lösung 2', hint: 'Wir können auch …' },
    { label: 'Vorteile und Nachteile von Lösung 2', hint: 'Gut ist … / Nicht gut ist …' },
    { label: 'Unsere Entscheidung', hint: 'Wir nehmen Lösung …, weil …' },
  ],
  3: [{ label: 'Das haben wir gemacht', hint: '1. … 2. … 3. …' }],
  4: [{ label: 'So haben wir geprüft', hint: 'Wir haben … getestet. Das Ergebnis war …' }],
  5: [
    { label: 'Hat unsere Lösung funktioniert?', options: ['ja', 'teilweise', 'nein'] },
    { label: 'Warum?', hint: 'Es hat funktioniert, weil … / Das Problem war …' },
    { label: 'Das ändern wir beim nächsten Mal', hint: 'Beim nächsten Mal … zuerst …' },
    { label: 'Nachricht an den Kunden', hint: 'Hallo …, wir haben …' },
  ],
};
// Steht in der Informationsphase immer zuerst (nicht, wenn jemand den Auftrag allein nachholt)
const WAIT = 'Wartet auf Anweisungen und Informationen der Lehrkraft.';
const ROLES = ['Technik', 'Protokoll', 'Präsentation', 'Zeit'];

const today = () => new Date().toLocaleDateString('sv-SE'); // JJJJ-MM-TT in Ortszeit
const bad = (res, code, msg) => res.status(code).json({ error: msg });

// ---------- Ticketdatei ----------
const isJobFile = (name) => /^_Auftrag(?![a-zäöüß]).*\.txt$/i.test(name.normalize('NFC'));
const plain = (s) => s.normalize('NFC').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');

function parseJob(text) {
  const def = { titel: '', blatt: '', gruppen: 3, tickets: [], phasen: PHASES.map((p) => ({ min: p.min, aufgaben: [], links: [], felder: null })) };
  const warnings = [];
  let target = { type: 'kopf' };
  let append = null; // Folgezeilen (eingerückt) gehören zum letzten Eintrag
  const link = (v, n) => {
    const i = v.lastIndexOf('|');
    const url = (i < 0 ? v : v.slice(i + 1)).trim();
    if (!/^https?:\/\/\S+$/i.test(url)) { warnings.push(`Zeile ${n}: Link braucht eine Adresse mit http:// oder https://`); return null; }
    return { name: (i < 0 ? url : v.slice(0, i).trim()) || url, url };
  };
  text.replace(/^\uFEFF/, '').normalize('NFC').split(/\r?\n/).forEach((line, idx) => {
    const n = idx + 1;
    if (!line.trim()) return;
    if (/^\s/.test(line) && append) return append(line.trim());
    if (/^\s*#/.test(line)) return;
    const sec = /^\s*\[(.+?)\]\s*$/.exec(line);
    if (sec) {
      append = null;
      const name = plain(sec[1].trim());
      const pi = PHASES.findIndex((p) => p.key === name);
      if (pi > 0) target = { type: 'phase', o: def.phasen[pi] };
      else if (/^ticket\b/.test(name)) {
        const t = { name: sec[1].trim(), von: '', betreff: '', text: '', soll: [], aufgaben: [], links: [], lehrer: '' };
        def.tickets.push(t);
        target = { type: 'ticket', o: t };
      } else { target = { type: 'x' }; warnings.push(`Zeile ${n}: unbekannter Abschnitt [${sec[1]}]`); }
      return;
    }
    const m = /^\s*([A-Za-zÄÖÜäöüß]+)\s*:\s*(.*?)\s*$/.exec(line);
    append = null;
    if (!m) return void warnings.push(`Zeile ${n}: nicht verstanden („${line.trim().slice(0, 40)}“)`);
    const key = plain(m[1]), v = m[2], o = target.o;
    const text1 = (obj, k) => { obj[k] = v; append = (s) => (obj[k] += (obj[k] ? '\n' : '') + s); };
    const list = (arr) => { arr.push(v); const i = arr.length - 1; append = (s) => (arr[i] += (arr[i] ? '\n' : '') + s); };
    if (target.type === 'kopf' && key === 'titel') return text1(def, 'titel');
    if (target.type === 'kopf' && key === 'blatt') return void (def.blatt = v);
    if (target.type === 'kopf' && key === 'gruppen') return void (def.gruppen = Math.min(6, Math.max(1, parseInt(v, 10) || 3)));
    if (target.type === 'ticket' && ['von', 'betreff', 'text', 'lehrer'].includes(key)) return text1(o, key);
    if (target.type === 'ticket' && key === 'soll') return list(o.soll);
    if (o && key === 'aufgabe') return list(o.aufgaben);
    if (o && key === 'link') { const l = link(v, n); if (l) o.links.push(l); return; }
    if (target.type === 'phase' && key === 'minuten') return void (o.min = Math.min(180, Math.max(1, parseInt(v, 10) || o.min)));
    if (target.type === 'phase' && (key === 'feld' || key === 'wahl')) {
      const p = v.split('|').map((x) => x.trim());
      if (!p[0]) return;
      (o.felder ||= []).push(key === 'wahl' ? { label: p[0], options: p.slice(1).filter(Boolean).length > 1 ? p.slice(1).filter(Boolean) : ['ja', 'nein'] } : { label: p[0], hint: p.slice(1).join(' | ') });
      return;
    }
    if (target.type !== 'x') warnings.push(`Zeile ${n}: „${m[1]}:“ gibt es hier nicht`);
  });
  if (!def.tickets.length) throw new Error('In der Auftragsdatei fehlt mindestens ein Abschnitt [Ticket A].');
  return { def, warnings };
}

// Aufruf aus dem Abgleich mit dem Material-Repo
// renumber: Titel mit der Nummer dieser Klasse (Reiter „Themen“)
function importTemplate(cls, folder, relPath, name, buf, renumber = (s) => s) {
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const old = db.prepare('SELECT id, hash, removed, title, def FROM job_templates WHERE path = ?').get(relPath);
  const titleOf = (def) => renumber(def.titel || name.replace(/^_Auftrag\s*/i, '').replace(/\.txt$/i, '') || 'Auftrag');
  if (old && old.hash === hash) {
    const now = titleOf(JSON.parse(old.def));
    if (now !== old.title) db.prepare('UPDATE job_templates SET title = ? WHERE id = ?').run(now, old.id);
    if (old.removed) db.prepare('UPDATE job_templates SET removed = 0 WHERE id = ?').run(old.id);
    return { changed: false, warnings: [] };
  }
  const { def, warnings } = parseJob(buf.toString('utf8'));
  const title = titleOf(def);
  db.prepare(
    `INSERT INTO job_templates (class_id, path, folder, title, hash, def) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (path) DO UPDATE SET folder = excluded.folder, title = excluded.title, hash = excluded.hash, def = excluded.def, removed = 0`
  ).run(cls.id, relPath, folder, title, hash, JSON.stringify(def));
  return { changed: true, isNew: !old, tickets: def.tickets.length, warnings };
}
function hideMissing(seen) {
  for (const t of db.prepare('SELECT id, path FROM job_templates WHERE removed = 0 AND class_id NOT IN (SELECT id FROM classes WHERE archived = 1)').all()) {
    if (!seen.has(t.path)) db.prepare('UPDATE job_templates SET removed = 1 WHERE id = ?').run(t.id);
  }
}

// ---------- Anwesenheit ----------
// Beim ersten Aufruf am Tag merken, dass jemand da war (nur das Datum, keine Uhrzeit)
function markSeen(user) {
  const d = today();
  if (user.seen_day === d) return;
  db.prepare('UPDATE users SET seen_day = ? WHERE id = ?').run(d, user.id);
}
function attendance(classId) {
  const d = today();
  return db
    .prepare(
      `SELECT u.id, u.display_name AS name, u.seen_day = ? AS seen, COALESCE(a.present, 1) AS present
       FROM memberships m JOIN users u ON u.id = m.user_id
       LEFT JOIN attendance a ON a.class_id = m.class_id AND a.user_id = u.id AND a.day = ?
       WHERE m.class_id = ? AND m.role = 'student' AND u.active = 1 ORDER BY u.display_name COLLATE NOCASE`
    )
    .all(d, d, classId)
    .map((r) => ({ ...r, seen: !!r.seen, present: !!r.present }));
}

// ---------- Gruppen, die sich selten wiederholen ----------
const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
function pairHistory(ids) {
  const set = new Set(ids);
  const count = new Map(), last = new Map();
  const add = (a, b, at) => {
    if (!set.has(a) || !set.has(b)) return;
    const k = pairKey(a, b);
    count.set(k, (count.get(k) || 0) + 1);
    if (!last.has(k) || last.get(k) < at) last.set(k, at);
  };
  for (const r of db.prepare('SELECT x.user_id a, y.user_id b, j.created_at at FROM job_members x JOIN job_members y ON y.group_id = x.group_id AND y.user_id > x.user_id JOIN jobs j ON j.id = x.job_id').all()) add(r.a, r.b, r.at);
  for (const r of db.prepare('SELECT a, b, at FROM pair_log').all()) add(r.a, r.b, r.at);
  const newest = [...last.values()].sort().pop();
  return { count, weight: (a, b) => { const k = pairKey(a, b); const c = count.get(k) || 0; return c * c * 4 + (c && last.get(k) === newest ? 6 : 0); } };
}
function logPairs(groups) {
  const ins = db.prepare('INSERT INTO pair_log (a, b) VALUES (?, ?)');
  for (const g of groups) for (let i = 0; i < g.length; i++) for (let k = i + 1; k < g.length; k++) ins.run(Math.min(g[i], g[k]), Math.max(g[i], g[k]));
}
const shuffle = (list) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; }
  return a;
};
function drawGroups(ids, mode, k) {
  const c = groupCount(ids.length, mode, k);
  if (!c) return { groups: [], repeats: 0 };
  const { count, weight } = pairHistory(ids);
  const cost = (g, id, skip) => g.reduce((s, x) => (x === skip || x === id ? s : s + weight(x, id)), 0);
  let best = null, bestCost = Infinity;
  for (let round = 0; round < 40 && bestCost > 0; round++) {
    const groups = Array.from({ length: c }, () => []);
    shuffle(ids).forEach((id, i) => groups[i % c].push(id));
    // Tauschen, solange es besser wird
    for (let better = true, guard = 0; better && guard < 30; guard++) {
      better = false;
      for (let g1 = 0; g1 < c; g1++) for (let g2 = g1 + 1; g2 < c; g2++) for (let i = 0; i < groups[g1].length; i++) for (let j = 0; j < groups[g2].length; j++) {
        const a = groups[g1][i], b = groups[g2][j];
        const d = cost(groups[g1], b, a) + cost(groups[g2], a, b) - cost(groups[g1], a) - cost(groups[g2], b);
        if (d < 0) { groups[g1][i] = b; groups[g2][j] = a; better = true; }
      }
    }
    const total = groups.reduce((s, g) => s + g.reduce((t, id) => t + cost(g, id), 0) / 2, 0);
    if (total < bestCost) { bestCost = total; best = groups; }
  }
  let repeats = 0;
  for (const g of best) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) if (count.get(pairKey(g[i], g[j]))) repeats++;
  return { groups: best, repeats };
}
// Rollen wechseln: jede Aufgabe geht an die Person, die sie bisher am seltensten hatte
function assignRoles(ids) {
  if (ids.length < 2) return new Map(ids.map((id) => [id, '']));
  const had = (id, role) => db.prepare("SELECT COUNT(*) n FROM job_members WHERE user_id = ? AND ' + ' || role || ' + ' LIKE ?").get(id, `% + ${role} + %`).n;
  const roles = ids.length === 2 ? ['Technik', 'Protokoll + Präsentation'] : ROLES.slice(0, Math.min(ROLES.length, ids.length));
  const free = shuffle(ids), out = new Map();
  for (const role of roles) {
    free.sort((a, b) => had(a, role.split(' + ')[0]) - had(b, role.split(' + ')[0]));
    out.set(free.shift(), role);
  }
  for (const id of free) out.set(id, '');
  return out;
}

// ---------- Auftrag lesen ----------
const getJob = (id) => db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(id));
const activeJob = (classId) => db.prepare('SELECT * FROM jobs WHERE class_id = ? AND done = 0 ORDER BY id DESC LIMIT 1').get(classId) || null;
const membersOf = (groupId) => db.prepare('SELECT u.id, u.display_name AS name, m.role FROM job_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY u.display_name COLLATE NOCASE').all(groupId);
const valuesOf = (groupId) => Object.fromEntries(db.prepare('SELECT key, value FROM job_fields WHERE group_id = ?').all(groupId).map((r) => [r.key, r.value]));
const ticketOf = (def, i) => def.tickets[i] || def.tickets[0];

function fieldsOf(def, ticket) {
  const out = [];
  PHASES.forEach((_, p) => {
    if (p === 4) ticket.soll.forEach((s, i) => out.push({ key: `4.soll${i}`, phase: 4, label: s, options: ['ja', 'nein'], soll: true }));
    (def.phasen[p].felder || DEFAULT_FIELDS[p] || []).forEach((f, i) => out.push({ key: `${p}.${i}`, phase: p, ...f }));
  });
  return out;
}
const publicTicket = (t, teacher) => ({ name: t.name, von: t.von, betreff: t.betreff, text: t.text, soll: t.soll, aufgaben: t.aufgaben, links: t.links, ...(teacher ? { lehrer: t.lehrer } : {}) });

function sheetFor(job, def, user) {
  if (!def.blatt) return null;
  const want = def.blatt.normalize('NFC').toLowerCase();
  const inFolder = db
    .prepare("SELECT s.id, s.title, s.path, sec.folder FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.class_id = ? AND s.removed = 0 AND s.kind = 'pdf'")
    .all(job.class_id)
    .filter((s) => {
      const file = String(s.path || '').replace(/ → [^/]+$/, '').split('/').pop().normalize('NFC').toLowerCase();
      return file === want || file.replace(/\.[^.]+$/, '') === want;
    })
    .sort((a, b) => (b.folder === job.folder) - (a.folder === job.folder));
  const s = inFolder[0];
  if (!s) return null;
  const copy = db.prepare('SELECT id FROM copies WHERE sheet_id = ? AND student_id = ?').get(s.id, user.id);
  return { id: s.id, title: s.title, copyId: copy?.id || null };
}

// Ordner wie im Lernportfolio beschriften: [{ key, title }] vom Lernfeld bis zum Kapitel
function folderNames(classId, folder) {
  if (!folder) return [];
  const parts = folder.split('/');
  const sec = db.prepare('SELECT title FROM sections WHERE class_id = ? AND (folder = ? OR folder LIKE ?) ORDER BY length(folder) LIMIT 1').get(classId, folder, `${folder.replace(/[%_]/g, '_')}/%`);
  const titles = sec ? sec.title.split(' › ') : [];
  return parts.map((p, i) => ({ key: parts.slice(0, i + 1).join('/'), title: titles[i] || p.replace(/^\d+_/, '') }));
}

// Kurzinfo für die Leiste auf allen Seiten
function brief(classId, user) {
  const job = activeJob(classId);
  if (!job) return null;
  const g = db.prepare('SELECT g.* FROM job_groups g JOIN job_members m ON m.group_id = g.id WHERE g.job_id = ? AND m.user_id = ?').get(job.id, user.id);
  if (g && lockReason(classId)) return null;
  const teacher = !g && rollen.mayFolder(user, classId, job.folder);
  if (!g && !teacher) return null;
  const t = g && ticketOf(JSON.parse(job.def), g.ticket);
  return { id: job.id, title: job.title, phase: job.phase, phaseName: PHASES[job.phase].name, teacher, groupId: g?.id || null, groupName: g?.name || null, von: t?.von || null, chat: g && !g.makeup ? chat.unread(g.id, user.id) : 0 };
}

function lockReason(classId) {
  const c = db.prepare('SELECT exam_sheet_id, archived FROM classes WHERE id = ?').get(classId);
  if (c?.exam_sheet_id) return 'Während der Prüfung ist das übrige Lernportfolio gesperrt.';
  if (c?.archived) return 'Die Klasse ist im Archiv – nur lesen.';
  return null;
}

// Zugriff auf eine Gruppe: Mitglieder schreiben, Lehrkräfte der Klasse lesen
function groupAccess(user, groupId) {
  const group = db.prepare('SELECT * FROM job_groups WHERE id = ?').get(Number(groupId));
  if (!group) return {};
  const job = getJob(group.job_id);
  const member = !!db.prepare('SELECT 1 FROM job_members WHERE group_id = ? AND user_id = ?').get(group.id, user.id) && auth.memberOfClass(user, job.class_id);
  const teacher = !member && rollen.mayFolder(user, job.class_id, job.folder);
  // Nach einem Klassenwechsel: die eigene Doku weiter lesen
  if (!member && !teacher && auth.warInKlasse(user, job.class_id) && db.prepare('SELECT 1 FROM job_members WHERE group_id = ? AND user_id = ?').get(group.id, user.id)) return { group, job, member: false, teacher: false };
  if (!member && !teacher) return {};
  return { group, job, member, teacher };
}
const openUpTo = (job, group) => (job.done || group.makeup ? PHASES.length - 1 : job.phase);
const writable = (job, group) => !lockReason(job.class_id) && (!job.done || !!group.makeup);

// ---------- Wer tippt gerade? ----------
const typing = new Map(); // `${groupId}:${key}` -> { user, name, until }
const typingIn = (groupId) => {
  const out = {};
  for (const [k, t] of typing) {
    if (t.until < Date.now()) typing.delete(k);
    else if (k.startsWith(`${groupId}:`)) out[k.slice(String(groupId).length + 1)] = { id: t.user, name: t.name, ms: t.until - Date.now() };
  }
  return out;
};

function groupView(user, a) {
  const { job, group, teacher } = a;
  const def = JSON.parse(job.def);
  const t = ticketOf(def, group.ticket);
  const upTo = teacher ? PHASES.length - 1 : openUpTo(job, group);
  const cls = db.prepare('SELECT id, name FROM classes WHERE id = ?').get(job.class_id);
  const values = valuesOf(group.id);
  return {
    id: group.id, name: group.name, jobId: job.id, title: job.title, class: cls, day: job.day,
    phase: group.makeup ? PHASES.length - 1 : job.phase, openUpTo: upTo, done: !!job.done, makeup: !!group.makeup, teacher,
    canEdit: a.member && writable(job, group), lock: a.member ? lockReason(job.class_id) : null,
    phases: PHASES.map((p, i) => (i <= upTo ? { name: p.name, min: def.phasen[i].min, aufgaben: i === 1 && !group.makeup ? [WAIT, ...def.phasen[i].aufgaben.filter((x) => x !== WAIT)] : def.phasen[i].aufgaben, links: def.phasen[i].links } : { name: p.name, min: def.phasen[i].min })),
    ticket: publicTicket(t, teacher),
    members: membersOf(group.id), boardId: group.board_id,
    sheet: sheetFor(job, def, user),
    fields: fieldsOf(def, t).filter((f) => f.phase <= upTo),
    values, typing: typingIn(group.id),
  };
}

function jobView(job) {
  const def = JSON.parse(job.def);
  const groups = db.prepare('SELECT * FROM job_groups WHERE job_id = ? ORDER BY id').all(job.id).map((g) => {
    const t = ticketOf(def, g.ticket);
    const values = valuesOf(g.id);
    const fields = fieldsOf(def, t);
    return {
      id: g.id, name: g.name, ticket: g.ticket, makeup: !!g.makeup, boardId: g.board_id, members: membersOf(g.id), chat: chat.count(g.id),
      progress: PHASES.map((_, p) => { const f = fields.filter((x) => x.phase === p); return { filled: f.filter((x) => values[x.key]).length, total: f.length }; }),
      fields: fields.map((f) => ({ ...f, value: values[f.key] || '' })),
    };
  });
  const inJob = new Set(groups.flatMap((g) => g.members.map((m) => m.id)));
  return {
    id: job.id, title: job.title, phase: job.phase, done: !!job.done, day: job.day,
    phases: PHASES.map((p, i) => ({ name: p.name, min: def.phasen[i].min })),
    tickets: def.tickets.map((t) => publicTicket(t, true)),
    groups, missing: attendance(job.class_id).filter((s) => !inJob.has(s.id)).map((s) => ({ id: s.id, name: s.name })),
  };
}

// ---------- Doku als Text (für den PDF-Export) ----------
function docBlocks(groupId) {
  const group = db.prepare('SELECT * FROM job_groups WHERE id = ?').get(groupId);
  const job = getJob(group.job_id);
  const def = JSON.parse(job.def);
  const t = ticketOf(def, group.ticket);
  const values = valuesOf(groupId);
  const blocks = [
    { k: 'title', t: job.title },
    { k: 'meta', t: `Auftrag vom ${job.day.split('-').reverse().join('.')} · ${group.name}: ${membersOf(groupId).map((m) => m.name + (m.role ? ` (${m.role})` : '')).join(', ')}` },
    { k: 'h', t: '1 Ticket' },
    { k: 'label', t: [t.von && `Von: ${t.von}`, t.betreff && `Betreff: ${t.betreff}`].filter(Boolean).join('   ·   ') || t.name },
    { k: 'p', t: t.text },
  ];
  const fields = fieldsOf(def, t);
  PHASES.forEach((p, i) => {
    if (i < 2) return;
    const list = fields.filter((f) => f.phase === i);
    if (!list.length) return;
    blocks.push({ k: 'h', t: `${i + 1} ${p.name}` });
    for (const f of list) {
      const v = values[f.key];
      if (f.options) blocks.push({ k: 'choice', t: f.label, v: v || 'offen' });
      else blocks.push({ k: 'label', t: f.label }, { k: 'p', t: v || '–' });
    }
  });
  return blocks;
}
function docsFor(studentId, classId) {
  return db
    .prepare('SELECT g.id AS groupId, g.board_id AS boardId, j.title, j.day, j.folder FROM job_members m JOIN job_groups g ON g.id = m.group_id JOIN jobs j ON j.id = g.job_id WHERE m.user_id = ? AND j.class_id = ? ORDER BY j.day, j.id')
    .all(studentId, classId)
    .map((d) => ({ ...d, boardUsed: !!d.boardId && !!db.prepare('SELECT 1 FROM board_items WHERE board_id = ? AND deleted = 0 LIMIT 1').get(d.boardId) }));
}

function register(api) {
  const classroom = require('./classroom');
  const teacherClass = (req, res, classId = Number(req.params.id)) => {
    if (auth.teachesClass(req.user, classId)) return classId;
    bad(res, 403, 'Nur Lehrkräfte der Klasse.');
    return null;
  };
  const teacherJob = (req, res) => {
    const job = getJob(req.params.id);
    if (!job || !rollen.mayFolder(req.user, job.class_id, job.folder)) { bad(res, 404, 'Auftrag nicht gefunden.'); return null; }
    const lock = lockReason(job.class_id);
    if (lock && req.method !== 'GET') { bad(res, 409, lock); return null; }
    return job;
  };
  const groupChanged = (job, groupId) => {
    const ids = groupId ? membersOf(groupId).map((m) => m.id) : db.prepare('SELECT user_id id FROM job_members WHERE job_id = ?').all(job.id).map((r) => r.id);
    classroom.send(job.class_id, { type: 'auftrag', jobId: job.id, groupId: groupId || null }, ids);
  };
  const wanted = (body) => ({ mode: body?.mode === 'count' ? 'count' : 'size', n: Math.min(40, Math.max(1, Math.round(Number(body?.n)) || 3)) });

  // ---------- Anwesenheit und Gruppen ----------
  api.get('/classes/:id/anwesenheit', auth.requireUser, (req, res) => {
    const id = teacherClass(req, res);
    if (id) res.json({ day: today(), students: attendance(id) });
  });
  api.put('/classes/:id/anwesenheit', auth.requireUser, (req, res) => {
    const id = teacherClass(req, res);
    if (!id) return;
    const list = Array.isArray(req.body?.students) ? req.body.students : [];
    const known = new Set(attendance(id).map((s) => s.id));
    const up = db.prepare('INSERT INTO attendance (class_id, user_id, day, present) VALUES (?, ?, ?, ?) ON CONFLICT (class_id, user_id, day) DO UPDATE SET present = excluded.present');
    db.transaction(() => {
      // Die Liste dient nur dem Unterrichtstag: nach 14 Tagen wird sie gelöscht
      db.prepare("DELETE FROM attendance WHERE day < date('now', '-14 days')").run();
      for (const s of list) if (known.has(Number(s.id))) up.run(id, Number(s.id), today(), s.present ? 1 : 0);
    })();
    res.json({ day: today(), students: attendance(id) });
  });
  api.post('/classes/:id/gruppen/auslosen', auth.requireUser, (req, res) => {
    const id = teacherClass(req, res);
    if (!id) return;
    const here = attendance(id).filter((s) => s.present);
    const name = new Map(here.map((s) => [s.id, s.name]));
    const { mode, n } = wanted(req.body);
    const r = drawGroups(here.map((s) => s.id), mode, n);
    const tickets = Math.max(1, Number(req.body?.tickets) || 1);
    res.json({
      repeats: r.repeats,
      groups: r.groups.map((g, i) => {
        const roles = assignRoles(g);
        return { name: `Gruppe ${i + 1}`, ticket: i % tickets, members: g.map((u) => ({ id: u, displayName: name.get(u), role: roles.get(u) })) };
      }),
    });
  });

  // ---------- Aufträge einer Klasse ----------
  api.get('/classes/:id/auftraege', auth.requireUser, (req, res) => {
    const id = Number(req.params.id);
    if (!auth.memberOfClass(req.user, id) && !auth.warInKlasse(req.user, id)) return bad(res, 403, 'Kein Zugriff.');
    if (auth.teachesClass(req.user, id)) {
      const act = activeJob(id);
      const mine = (x) => rollen.mayFolder(req.user, id, x.folder);
      return res.json({
        active: act && mine(act) ? jobView(act) : null,
        // Je Klasse läuft ein Auftrag: Hinweis, wenn er zu einem anderen Fach gehört
        other: act && !mine(act) ? act.title : null,
        templates: db.prepare('SELECT id, title, folder, def FROM job_templates WHERE class_id = ? AND removed = 0').all(id).filter(mine).map((t) => {
          const d = JSON.parse(t.def);
          return { id: t.id, title: t.title, folders: folderNames(id, t.folder), size: d.gruppen, tickets: d.tickets.map((x) => publicTicket(x, true)), minutes: d.phasen.map((p) => p.min) };
        }).sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true })),
        old: db.prepare('SELECT j.id, j.title, j.day, j.folder, (SELECT COUNT(*) FROM job_groups g WHERE g.job_id = j.id) AS groups FROM jobs j WHERE j.class_id = ? AND j.done = 1 ORDER BY j.id DESC').all(id).filter(mine).map(({ folder, ...j }) => ({ ...j, folders: folderNames(id, folder) })),
      });
    }
    if (db.prepare('SELECT exam_sheet_id FROM classes WHERE id = ?').get(id)?.exam_sheet_id) return res.json({ mine: [] });
    res.json({
      mine: db.prepare('SELECT g.id AS groupId, g.name AS groupName, g.makeup, j.title, j.day, j.done, j.phase, j.folder FROM job_members m JOIN job_groups g ON g.id = m.group_id JOIN jobs j ON j.id = g.job_id WHERE m.user_id = ? AND j.class_id = ? ORDER BY j.id DESC').all(req.user.id, id)
        .map(({ folder, ...r }) => ({ ...r, folders: folderNames(id, folder), done: !!r.done, makeup: !!r.makeup, phaseName: PHASES[r.phase].name })),
    });
  });

  function newGroup(job, name, ticket, members, makeup) {
    const board = db.prepare("INSERT INTO boards (class_id, owner_id, title, template) VALUES (?, ?, ?, 'kariert')").run(job.class_id, job.teacher_id, `${job.title} – ${name} (Skizzen und Fotos)`).lastInsertRowid;
    const gid = db.prepare('INSERT INTO job_groups (job_id, name, ticket, board_id, makeup) VALUES (?, ?, ?, ?, ?)').run(job.id, name, ticket, board, makeup ? 1 : 0).lastInsertRowid;
    for (const m of members) join(job, gid, board, m.id, m.role);
    return gid;
  }
  function join(job, gid, board, userId, role) {
    db.prepare('INSERT INTO job_members (job_id, group_id, user_id, role) VALUES (?, ?, ?, ?)').run(job.id, gid, userId, role || '');
    if (board) db.prepare('INSERT OR IGNORE INTO board_shares (board_id, user_id) VALUES (?, ?)').run(board, userId);
  }
  const startTimer = (job, def, by) => classroom.setTimer(job.class_id, def.phasen[job.phase].min * 60, `${job.phase + 1}. ${PHASES[job.phase].name}`, by);

  api.post('/classes/:id/auftraege', auth.requireUser, (req, res) => {
    const id = teacherClass(req, res);
    if (!id) return;
    const lock = lockReason(id);
    if (lock) return bad(res, 409, lock);
    if (activeJob(id)) return bad(res, 409, 'In dieser Klasse läuft schon ein Auftrag. Bitte zuerst abschließen.');
    const t = db.prepare('SELECT * FROM job_templates WHERE id = ? AND class_id = ? AND removed = 0').get(Number(req.body?.templateId), id);
    if (!t || !rollen.mayFolder(req.user, id, t.folder)) return bad(res, 404, 'Auftrag nicht gefunden.');
    const def = JSON.parse(t.def);
    const known = new Set(attendance(id).map((s) => s.id));
    const used = new Set();
    const groups = (Array.isArray(req.body?.groups) ? req.body.groups.slice(0, 40) : []).map((g) => ({
      ticket: Math.min(def.tickets.length - 1, Math.max(0, Math.round(Number(g.ticket)) || 0)),
      members: (Array.isArray(g.members) ? g.members : []).map((m) => ({ id: Number(m.id), role: String(m.role || '').slice(0, 40) })).filter((m) => known.has(m.id) && !used.has(m.id) && used.add(m.id)),
    })).filter((g) => g.members.length);
    if (!groups.length) return bad(res, 400, 'Bitte zuerst Gruppen auslosen.');
    const job = db.transaction(() => {
      const jid = db.prepare('INSERT INTO jobs (class_id, teacher_id, title, def, folder, day) VALUES (?, ?, ?, ?, ?, ?)').run(id, req.user.id, t.title, t.def, t.folder, today()).lastInsertRowid;
      const j = getJob(jid);
      groups.forEach((g, i) => newGroup(j, `Gruppe ${i + 1}`, g.ticket, g.members, false));
      return j;
    })();
    if (req.body?.timer !== false) startTimer(job, def, req.user.id);
    else classroom.changed(id);
    res.json(jobView(job));
  });

  api.get('/auftraege/:id', auth.requireUser, (req, res) => {
    const job = teacherJob(req, res);
    if (job) res.json(jobView(job));
  });
  api.post('/auftraege/:id/phase', auth.requireUser, (req, res) => {
    const job = teacherJob(req, res);
    if (!job) return;
    if (job.done) return bad(res, 409, 'Der Auftrag ist schon abgeschlossen.');
    const p = Number(req.body?.phase);
    if (!Number.isInteger(p) || p < 0 || p >= PHASES.length) return bad(res, 400, 'Ungültige Phase.');
    db.prepare('UPDATE jobs SET phase = ? WHERE id = ?').run(p, job.id);
    const now = getJob(job.id);
    if (req.body?.timer) startTimer(now, JSON.parse(now.def), req.user.id);
    else classroom.setTimer(job.class_id, 0);
    groupChanged(now);
    res.json(jobView(now));
  });
  api.post('/auftraege/:id/fertig', auth.requireUser, (req, res) => {
    const job = teacherJob(req, res);
    if (!job) return;
    const done = req.body?.done !== false;
    const other = activeJob(job.class_id);
    if (!done && other && other.id !== job.id) return bad(res, 409, 'Es läuft schon ein anderer Auftrag. Bitte zuerst abschließen.');
    db.prepare('UPDATE jobs SET done = ? WHERE id = ?').run(done ? 1 : 0, job.id);
    if (done) chat.removeJob(job.id); // Nachrichten werden nicht aufgehoben
    if (done && !job.done) classroom.setTimer(job.class_id, 0);
    else classroom.changed(job.class_id);
    groupChanged(job);
    res.json(jobView(getJob(job.id)));
  });
  api.delete('/auftraege/:id', auth.requireUser, (req, res) => {
    const job = teacherJob(req, res);
    if (!job) return;
    groupChanged(job);
    db.transaction(() => {
      chat.removeJob(job.id);
      db.prepare('DELETE FROM boards WHERE id IN (SELECT board_id FROM job_groups WHERE job_id = ?)').run(job.id);
      db.prepare('DELETE FROM jobs WHERE id = ?').run(job.id);
    })();
    if (!job.done) classroom.setTimer(job.class_id, 0);
    res.json({ ok: true });
  });
  // Nachzügler: in eine Gruppe stecken (group = Nummer, 'klein' = kleinste Gruppe) oder allein arbeiten lassen ('neu')
  api.post('/auftraege/:id/mitglied', auth.requireUser, (req, res) => {
    const job = teacherJob(req, res);
    if (!job) return;
    const uid = Number(req.body?.userId);
    if (!attendance(job.class_id).some((s) => s.id === uid)) return bad(res, 400, 'Nicht in dieser Klasse.');
    const def = JSON.parse(job.def);
    const groups = db.prepare('SELECT g.*, (SELECT COUNT(*) FROM job_members m WHERE m.group_id = g.id) AS n FROM job_groups g WHERE g.job_id = ? AND g.makeup = 0 ORDER BY n, g.id').all(job.id);
    const target = req.body?.group === 'neu' ? null : req.body?.group === 'klein' ? groups[0] : groups.find((g) => g.id === Number(req.body?.group));
    if (req.body?.group !== 'neu' && !target) return bad(res, 404, 'Gruppe nicht gefunden.');
    db.transaction(() => {
      const old = db.prepare('SELECT g.* FROM job_members m JOIN job_groups g ON g.id = m.group_id WHERE m.job_id = ? AND m.user_id = ?').get(job.id, uid);
      if (old) {
        db.prepare('DELETE FROM job_members WHERE job_id = ? AND user_id = ?').run(job.id, uid);
        if (old.board_id) db.prepare('DELETE FROM board_shares WHERE board_id = ? AND user_id = ?').run(old.board_id, uid);
      }
      if (target) {
        const taken = membersOf(target.id).flatMap((m) => m.role.split(' + '));
        join(job, target.id, target.board_id, uid, ROLES.find((r) => !taken.includes(r)) || '');
      } else {
        const n = db.prepare('SELECT COUNT(*) n FROM job_groups WHERE job_id = ?').get(job.id).n;
        const u = db.prepare('SELECT display_name FROM users WHERE id = ?').get(uid);
        newGroup(job, u.display_name.slice(0, 30), Math.min(def.tickets.length - 1, Math.max(0, Number(req.body?.ticket) || n % def.tickets.length)), [{ id: uid }], true);
      }
      if (req.body?.group !== 'neu' && !job.done) db.prepare('INSERT INTO attendance (class_id, user_id, day, present) VALUES (?, ?, ?, 1) ON CONFLICT (class_id, user_id, day) DO UPDATE SET present = 1').run(job.class_id, uid, today());
    })();
    classroom.changed(job.class_id);
    groupChanged(job);
    res.json(jobView(getJob(job.id)));
  });

  // ---------- Arbeit in der Gruppe ----------
  const groupOr404 = (req, res) => {
    const a = groupAccess(req.user, req.params.id);
    if (!a.group) { bad(res, 404, 'Auftrag nicht gefunden.'); return null; }
    if (a.member && db.prepare('SELECT exam_sheet_id FROM classes WHERE id = ?').get(a.job.class_id)?.exam_sheet_id) { bad(res, 403, 'Während der Prüfung ist das übrige Lernportfolio gesperrt.'); return null; }
    return a;
  };
  chat.register(api, auth, { access: groupOr404, writable, lockReason });
  const editable = (req, res) => {
    const a = groupOr404(req, res);
    if (!a) return null;
    if (!a.member) { bad(res, 403, 'Nur die Gruppe schreibt hier.'); return null; }
    if (!writable(a.job, a.group)) { bad(res, 409, lockReason(a.job.class_id) || 'Der Auftrag ist abgeschlossen.'); return null; }
    const def = JSON.parse(a.job.def);
    const f = fieldsOf(def, ticketOf(def, a.group.ticket)).find((x) => x.key === req.body?.key);
    if (!f || f.phase > openUpTo(a.job, a.group)) { bad(res, 400, 'Dieses Feld ist noch nicht dran.'); return null; }
    const k = `${a.group.id}:${f.key}`;
    const t = typing.get(k);
    if (t && t.until > Date.now() && t.user !== req.user.id) { bad(res, 409, `${t.name} schreibt hier gerade.`); return null; }
    return { ...a, f, k };
  };
  api.get('/auftrag-gruppen/:id', auth.requireUser, (req, res) => {
    const a = groupOr404(req, res);
    if (a) res.json(groupView(req.user, a));
  });
  // Feld belegen, solange jemand darin schreibt (läuft nach 12 s ohne Lebenszeichen ab)
  api.post('/auftrag-gruppen/:id/tippt', auth.requireUser, (req, res) => {
    const a = editable(req, res);
    if (!a) return;
    const had = typing.get(a.k)?.user === req.user.id && typing.get(a.k).until > Date.now();
    if (req.body?.ende) typing.delete(a.k);
    else typing.set(a.k, { user: req.user.id, name: req.user.display_name, until: Date.now() + 12000 });
    if (!had || req.body?.ende) groupChanged(a.job, a.group.id);
    res.json({ ok: true });
  });
  api.put('/auftrag-gruppen/:id/feld', auth.requireUser, (req, res) => {
    const a = editable(req, res);
    if (!a) return;
    let v = String(req.body?.value ?? '').replace(/\r/g, '').slice(0, 4000);
    if (a.f.options && v && !a.f.options.includes(v)) return bad(res, 400, 'Ungültige Auswahl.');
    if (!v.trim()) v = '';
    if (v) db.prepare("INSERT INTO job_fields (group_id, key, value, by_user) VALUES (?, ?, ?, ?) ON CONFLICT (group_id, key) DO UPDATE SET value = excluded.value, by_user = excluded.by_user, at = datetime('now')").run(a.group.id, a.f.key, v, req.user.id);
    else db.prepare('DELETE FROM job_fields WHERE group_id = ? AND key = ?').run(a.group.id, a.f.key);
    if (req.body?.ende) typing.delete(a.k);
    groupChanged(a.job, a.group.id);
    res.json({ ok: true });
  });
}

module.exports = { register, isJobFile, parseJob, importTemplate, hideMissing, markSeen, brief, groupAccess, docBlocks, docsFor, logPairs, drawGroups, PHASES };
