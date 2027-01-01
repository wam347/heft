// Ein einzelnes Konto oder eine einzelne Klasse aus einer Sicherung zurückholen (nur Admin). Der Server läuft weiter,
// alle anderen Konten und Klassen behalten ihren Stand.
//
// Regeln: Was in der Sicherung bearbeitet ist, ersetzt den heutigen Stand. Was dort leer war oder noch nicht existierte,
// bleibt, wie es heute ist. Blätter, Themen und Namen einer vorhandenen Klasse kommen weiter aus dem Material.
// Nummern (id) können inzwischen neu vergeben sein, und ganze Listen entstehen in derselben Sekunde. „Dasselbe“ ist ein
// Eintrag deshalb erst, wenn Anlagezeit, Zugehörigkeit und Bezeichnung passen (siehe gleich()). Sonst bekommt er eine neue Nummer.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const cfg = require('./config');
const db = require('./db');
const staff = require('./staff');

const ORDNER = ['bilder', 'audio', 'pdf', 'dateien'];
// Woran ein Eintrag zu erkennen ist: wem er gehört und wie er heißt
const KENNUNG = {
  users: [[], 'username'], classes: [[], 'name'], sheets: [['class_id', 'owner_id'], 'title'], boards: [['class_id'], 'title'], decks: [[], 'title'],
  vocab: [['class_id', 'owner_id'], 'term'], todos: [['user_id'], 'text'], termine: [['class_id', 'user_id'], 'title'], links: [['class_id', 'user_id'], 'title'],
  pins: [['class_id'], 'text'], polls: [['class_id'], 'question'], jobs: [['class_id'], 'title'], stickers: [['user_id'], 'name'], textbausteine: [['user_id'], 'text'],
};
class Hinweis extends Error {}
const nocase = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const ohneArchiv = (p) => String(p).replace(/ \[Archiv \d+\]$/, '');

class Teil {
  constructor(file, filesDir, passwoerter = []) {
    this.alt = new Database(file, { readonly: true, fileMustExist: true });
    this.filesDir = filesDir;
    this.passwoerter = passwoerter;
    this.map = {}; // Tabelle → alte Nummer → heutige Nummer (null = gibt es nicht)
    this.namen = new Set(); // Dateinamen in zurückgeholten Einträgen
    this.wieder = []; // zurückgeholte Konten und Klassen, für die Merkliste der gelöschten
    this.spalten = {};
    this.zahl = { blaetter: 0, seiten: 0, konten: 0, klassen: 0, ohneBlatt: 0 };
    this.notify = [];
    this.geloescht = new Set(require('./loeschen').lesen().filter((e) => e.art === 'kopie').map((e) => `${e.id}:${e.angelegt}`));
  }

  // ---------- Hilfen ----------
  cols(t) {
    return (this.spalten[t] ||= (() => {
      const da = new Set(this.alt.pragma(`table_info("${t}")`).map((c) => c.name));
      return db.pragma(`table_info("${t}")`).map((c) => c.name).filter((c) => da.has(c));
    })());
  }
  rows(t, where, ...args) {
    return this.cols(t).length ? this.alt.prepare(`SELECT * FROM ${t} WHERE ${where}`).all(...args) : [];
  }
  one(t, id) {
    return id == null ? undefined : this.rows(t, 'id = ?', id)[0];
  }
  merken(t, alt, neu) {
    (this.map[t] ||= new Map()).set(alt, neu);
    return neu;
  }
  texte(t, r) {
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === 'string' && v.length >= 5 && k !== 'text_content') for (const m of v.matchAll(/\b[a-f0-9]{32,64}\.[a-z0-9]{2,5}\b/g)) this.namen.add(m[0]);
    }
  }
  // Einfügen; die alte Nummer bleibt, wenn sie frei ist
  insert(t, r, { ignore = false } = {}) {
    const row = {};
    for (const c of this.cols(t)) if (c in r) row[c] = r[c];
    if (typeof row.id === 'number' && db.prepare(`SELECT 1 FROM ${t} WHERE id = ?`).get(row.id)) row.id = this.neueNummer(t);
    const k = Object.keys(row);
    const x = db.prepare(`INSERT ${ignore ? 'OR IGNORE ' : ''}INTO ${t} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).run(...k.map((c) => row[c]));
    this.texte(t, row);
    return x.changes ? x.lastInsertRowid : null;
  }
  update(t, id, r, nicht = []) {
    const k = this.cols(t).filter((c) => c in r && !['id', 'created_at', ...nicht].includes(c));
    db.prepare(`UPDATE ${t} SET ${k.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...k.map((c) => r[c]), id);
    this.texte(t, r);
  }
  // Nie eine Nummer, die in der Sicherung oder in der Merkliste der gelöschten Konten und Klassen steht
  neueNummer(t) {
    const max = (d) => d.prepare(`SELECT COALESCE(MAX(id), 0) FROM ${t}`).pluck().get();
    const art = { users: 'konto', classes: 'klasse' }[t];
    const weg = art ? require('./loeschen').lesen().filter((e) => e.art === art).map((e) => e.id) : [];
    return Math.max(max(db), max(this.alt), ...weg) + 1;
  }
  gleich(t, r) {
    const [scope, label] = KENNUNG[t];
    const ziel = { class_id: (v) => this.klasse(v), user_id: (v) => this.user(v), owner_id: (v) => this.user(v) };
    const vergeben = new Set(this.map[t]?.values());
    const da = db.prepare(`SELECT id, ${[...scope, label].join(', ')} FROM ${t} WHERE created_at = ? ORDER BY id = ? DESC, id`).all(r.created_at, r.id)
      .filter((x) => !vergeben.has(x.id) && scope.every((s) => x[s] === ziel[s](r[s])));
    const x = da.find((y) => nocase(y[label], r[label]));
    if (x) return x.id;
    // Umbenannt: dieselbe Nummer, und den heutigen Namen trägt in der Sicherung kein anderer Eintrag von damals
    const u = da.find((y) => y.id === r.id);
    return u && !this.rows(t, `created_at = ? AND ${label} = ?`, r.created_at, u[label]).length ? u.id : null;
  }

  // ---------- Zuordnung alt → heute ----------
  user(id) {
    if (id == null) return null;
    if (this.map.users?.has(id)) return this.map.users.get(id);
    const u = this.one('users', id);
    if (!u) return null;
    const x = db.prepare('SELECT id, display_name FROM users WHERE username = ?').get(u.username);
    return this.merken('users', id, this.gleich('users', u) ?? (x && nocase(x.display_name, u.display_name) ? x.id : null));
  }
  klasse(id) {
    if (id == null) return null;
    if (this.map.classes?.has(id)) return this.map.classes.get(id);
    const c = this.one('classes', id);
    if (!c) return null;
    const x = db.prepare('SELECT id, school_year FROM classes WHERE name = ? COLLATE NOCASE').get(c.name);
    return this.merken('classes', id, this.gleich('classes', c) ?? (x && x.school_year === c.school_year ? x.id : null));
  }
  abschnitt(id) {
    const s = this.one('sections', id);
    const k = s && this.klasse(s.class_id);
    if (!k) return null;
    return db.prepare('SELECT id FROM sections WHERE class_id = ? AND folder = ?').pluck().get(k, s.folder) ?? this.insert('sections', { ...s, class_id: k });
  }
  // neu: fehlende Blätter anlegen (ganze Klasse oder eigene Seiten eines Kontos)
  blatt(id, neu = false) {
    const bekannt = this.map.sheets?.get(id);
    if (bekannt != null || (bekannt === null && !neu)) return bekannt;
    const s = this.one('sheets', id);
    const k = s && this.klasse(s.class_id);
    if (!k) return null;
    const p = s.path && ohneArchiv(s.path);
    let da = (p && db.prepare("SELECT id FROM sheets WHERE class_id = ? AND path IN (?, ? || ' [Archiv ' || class_id || ']')").pluck().get(k, p, p)) || null;
    if (da == null) {
      // ohne Pfad: eigene Seite; mit Pfad: im Material umgezogen, dann gibt es den heutigen Pfad in der Sicherung nicht
      if (!p) da = this.gleich('sheets', s);
      else {
        const x = db.prepare('SELECT id, path FROM sheets WHERE id = ? AND class_id = ? AND created_at = ? AND path IS NOT NULL').get(s.id, k, s.created_at);
        if (x && !this.rows('sheets', 'path = ? OR path LIKE ?', x.path, `${ohneArchiv(x.path)} [Archiv %`).length) da = x.id;
      }
    }
    if (da == null && neu) {
      const owner = this.user(s.owner_id);
      if (s.owner_id != null && owner == null) return this.merken('sheets', id, null);
      da = this.insert('sheets', { ...s, class_id: k, section_id: this.abschnitt(s.section_id), owner_id: owner, current_version_id: null });
      this.merken('sheets', id, da);
      for (const v of this.rows('versions', 'sheet_id = ?', id)) this.version(v.id);
      db.prepare('UPDATE sheets SET current_version_id = ? WHERE id = ?').run(this.version(s.current_version_id), da);
      for (const e of this.rows('exams', 'sheet_id = ?', id)) {
        this.insert('exams', { ...e, sheet_id: da, started_by: this.user(e.started_by), state: e.state === 'laeuft' ? 'eingesammelt' : e.state }, { ignore: true });
      }
    }
    return this.merken('sheets', id, da);
  }
  version(id) {
    if (id == null) return null;
    if (this.map.versions?.has(id)) return this.map.versions.get(id);
    const v = this.one('versions', id);
    const s = v && this.blatt(v.sheet_id);
    if (!s) return null;
    const da = db.prepare('SELECT id FROM versions WHERE sheet_id = ? AND hash = ? ORDER BY id = ? DESC, id DESC').pluck().get(s, v.hash, id);
    return this.merken('versions', id, da ?? this.insert('versions', { ...v, sheet_id: s }));
  }

  // ---------- Inhalte ----------
  // Blatt eines Schülers mit Einträgen, Korrektur, Rückmeldungen und Fragen
  kopie(c, neu) {
    const student = this.user(c.student_id);
    if (!student || this.map.copies?.has(c.id)) return;
    if (this.geloescht.has(`${c.id}:${c.created_at}`)) return; // als PDF gesichert und gelöscht (Prüfung)
    const sheet = this.blatt(c.sheet_id, neu);
    const kinder = Object.fromEntries(['layers', 'feedback', 'checks', 'questions', 'events', 'ki_urteile'].map((t) => [t, this.rows(t, 'copy_id = ?', c.id)]));
    const leer = c.status === 'offen' && c.score == null && !c.kompetenz && !kinder.layers.length && !kinder.feedback.length && !kinder.checks.length && !kinder.questions.length;
    if (!sheet) {
      if (!leer) this.zahl.ohneBlatt++; // Blatt oder Klasse gibt es heute nicht mehr
      return;
    }
    const da = db.prepare('SELECT * FROM copies WHERE sheet_id = ? AND student_id = ?').get(sheet, student);
    const layers = (list) => JSON.stringify(list.map((l) => [l.kind, l.data]).sort());
    const heute = da && db.prepare('SELECT * FROM layers WHERE copy_id = ?').all(da.id);
    const gleich = da && !leer && ['status', 'score', 'max_score', 'results_json', 'submitted_at', 'corrected_at', 'solution_at'].every((k) => (da[k] ?? null) === (c[k] ?? null)) && (da.kompetenz || 0) === (c.kompetenz || 0)
      && layers(heute) === layers(kinder.layers)
      && ['feedback', 'checks', 'questions'].every((t) => db.prepare(`SELECT COUNT(*) FROM ${t} WHERE copy_id = ?`).pluck().get(da.id) === kinder[t].length);
    if (da && (leer || gleich)) {
      for (const l of kinder.layers) this.texte('layers', l); // fehlende Bilder trotzdem holen
      for (const f of kinder.feedback) this.texte('feedback', f);
      return this.merken('copies', c.id, da.id);
    }
    const version = this.version(c.version_id);
    const aktuell = db.prepare('SELECT current_version_id FROM sheets WHERE id = ?').pluck().get(sheet);
    const row = { ...c, sheet_id: sheet, student_id: student, version_id: version, update_available: version !== aktuell ? 1 : 0 };
    const id = da ? da.id : this.insert('copies', row);
    this.merken('copies', c.id, id);
    if (da) {
      this.update('copies', id, row);
      for (const t of Object.keys(kinder)) db.prepare(`DELETE FROM ${t} WHERE copy_id = ?`).run(id);
    }
    // rev steigt, damit offene Geräte den neuen Stand bemerken
    for (const l of kinder.layers) this.insert('layers', { ...l, copy_id: id, updated_by: this.user(l.updated_by), rev: Math.max(l.rev || 0, heute?.find((x) => x.kind === l.kind)?.rev || 0) + 1 });
    for (const f of kinder.feedback) this.insert('feedback', { ...f, copy_id: id, author_id: this.user(f.author_id) });
    for (const x of kinder.checks) this.insert('checks', { ...x, copy_id: id });
    for (const k of kinder.ki_urteile) db.prepare('INSERT INTO ki_urteile (copy_id, field_id, version_id, antwort_hash, vorschlag, hinweis, urteil, urteil_von, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, k.field_id, version, k.antwort_hash, k.vorschlag, k.hinweis, k.urteil, this.user(k.urteil_von) ?? null, k.at);
    for (const e of kinder.events) this.insert('events', { ...e, copy_id: id, by_user: this.user(e.by_user) });
    for (const q of kinder.questions) {
      const u = this.user(q.user_id);
      if (u) this.insert('questions', { ...q, copy_id: id, user_id: u, class_id: this.klasse(q.class_id), sheet_id: sheet, resolved_by: this.user(q.resolved_by) });
    }
    if (!leer) this.zahl.blaetter++;
  }

  seite(b) {
    const k = this.klasse(b.class_id);
    if (!k || this.map.boards?.has(b.id)) return;
    const row = { ...b, class_id: k, owner_id: this.user(b.owner_id), version_id: this.version(b.version_id) };
    const da = this.gleich('boards', b);
    const items = this.rows('board_items', 'board_id = ?', b.id);
    if (da && (!items.some((i) => !i.deleted) || db.prepare('SELECT rev FROM boards WHERE id = ?').pluck().get(da) === b.rev)) {
      db.prepare('UPDATE boards SET owner_id = COALESCE(owner_id, ?) WHERE id = ?').run(row.owner_id, da);
      for (const i of items) this.texte('board_items', i);
      return this.merken('boards', b.id, da);
    }
    const rev = Math.max(b.rev || 0, da ? db.prepare('SELECT rev FROM boards WHERE id = ?').pluck().get(da) : 0) + 1;
    let id = da;
    if (da) {
      this.update('boards', da, { ...row, rev });
      db.prepare('UPDATE board_items SET deleted = 1, rev = ? WHERE board_id = ? AND deleted = 0').run(rev, da);
    } else id = this.insert('boards', { ...row, rev });
    this.merken('boards', b.id, id);
    const felder = this.cols('board_items');
    const put = db.prepare(`INSERT OR REPLACE INTO board_items (${felder.join(', ')}) VALUES (${felder.map(() => '?').join(', ')})`);
    for (const i of items) {
      const r = { ...i, board_id: id, rev, author_id: this.user(i.author_id) };
      put.run(...felder.map((c) => r[c]));
      this.texte('board_items', r);
    }
    for (const s of this.rows('board_shares', 'board_id = ?', b.id)) if (this.user(s.user_id)) this.insert('board_shares', { board_id: id, user_id: this.user(s.user_id) }, { ignore: true });
    this.zahl.seiten++;
    this.notify.push([id, rev]);
  }

  stapel(d, { ganz, ersatz }) {
    if (this.map.decks?.has(d.id)) return;
    const user = this.user(d.user_id) ?? (d.class_deck ? ersatz : null);
    if (!user) return;
    let cards = [];
    try { cards = JSON.parse(d.cards); } catch {}
    cards = cards.map(({ by, ...c }) => (by != null && this.user(by) ? { ...c, by: this.user(by) } : c));
    const row = { ...d, user_id: user, class_id: this.klasse(d.class_id), cards: JSON.stringify(cards) };
    const da = this.gleich('decks', d);
    // Stapel der Klasse: Beim einzelnen Konto bleiben die Karten der anderen, nur der Besitzer kommt zurück
    if (da) this.update('decks', da, !ganz && (d.class_deck || d.shared) ? { user_id: user } : row);
    this.merken('decks', d.id, da ?? this.insert('decks', row));
  }
  lernstand(rows) {
    for (const p of rows) {
      const m = /^([ds])(\d+)$/.exec(p.deck);
      const ziel = m && (m[1] === 'd' ? this.map.decks?.get(Number(m[2])) : this.blatt(Number(m[2])));
      const u = this.user(p.user_id);
      if (!ziel || !u) continue;
      db.prepare('DELETE FROM card_progress WHERE user_id = ? AND deck = ? AND card = ?').run(u, m[1] + ziel, p.card);
      this.insert('card_progress', { ...p, user_id: u, deck: m[1] + ziel });
    }
  }
  vokabeln(rows) {
    const rev = new Set();
    for (const v of rows) {
      if (this.map.vocab?.has(v.id)) continue;
      const k = this.klasse(v.class_id);
      const o = this.user(v.owner_id);
      if (!k || (v.owner_id != null && !o)) continue;
      const row = { ...v, class_id: k, owner_id: o, created_by: this.user(v.created_by), updated_by: this.user(v.updated_by) };
      const da = this.gleich('vocab', v);
      if (da) this.update('vocab', da, row);
      this.merken('vocab', v.id, da ?? this.insert('vocab', row));
      rev.add(`${k}:${o || 0}`);
    }
    for (const r of rev) db.prepare('INSERT INTO vocab_rev (class_id, owner_id, rev) VALUES (?, ?, 1) ON CONFLICT (class_id, owner_id) DO UPDATE SET rev = rev + 1').run(...r.split(':').map(Number));
  }
  // Kleine Einträge: nur ergänzen, was fehlt
  fehlende(t, rows, fuer) {
    for (const r of rows) {
      if (this.map[t]?.has(r.id)) continue; // schon mit der Klasse geholt
      const da = this.gleich(t, r);
      const row = da ? null : fuer(r);
      this.merken(t, r.id, da ?? (row ? this.insert(t, row) : null));
    }
  }
  zeilen(t, rows, fuer) {
    for (const r of rows) {
      const row = fuer(r);
      if (row) this.insert(t, row, { ignore: true });
    }
  }
  mitglied(m) {
    const u = this.user(m.user_id);
    const k = this.klasse(m.class_id);
    if (!u || !k || db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND class_id = ?').get(u, k)) return;
    this.insert('memberships', { ...m, user_id: u, class_id: k });
    this.zeilen('teacher_subjects', this.rows('teacher_subjects', 'user_id = ? AND class_id = ?', m.user_id, m.class_id), (r) => ({ ...r, user_id: u, class_id: k }));
  }

  // ---------- Ein Konto ----------
  kontoAnlegen(id) {
    const u = this.one('users', id);
    if (!u) throw new Hinweis('Das Konto steht nicht in dieser Sicherung.');
    const da = this.user(id);
    if (da) return { u, neu: false };
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(u.username)) throw new Hinweis(`Den Benutzernamen „${u.username}“ hat inzwischen jemand anderes.`);
    this.merken('users', id, this.insert('users', { ...u, ldap_fehlt_seit: null, verlassen_am: null }));
    this.wieder.push(['konto', id, u.created_at]);
    this.zahl.konten++;
    return { u, neu: true };
  }
  konto(id) {
    this.kontoAnlegen(id);
    const uid = this.user(id);
    const lauf = db.prepare("SELECT 1 FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ? AND m.role = 'student' AND c.exam_sheet_id IS NOT NULL").get(uid);
    if (lauf) throw new Hinweis('In der Klasse läuft gerade eine Prüfung.');
    // Wer heute schon in einer Klasse ist, bleibt nur dort (Klassenwechsel nicht rückgängig machen)
    if (!db.prepare('SELECT 1 FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ? AND c.archived = 0').get(uid)) {
      for (const m of this.rows('memberships', 'user_id = ?', id)) this.mitglied(m);
    }
    for (const s of this.rows('sheets', 'owner_id = ?', id)) this.blatt(s.id, true);
    for (const c of this.rows('copies', 'student_id = ?', id)) this.kopie(c);
    const gruppe = this.cols('job_groups').length ? 'OR id IN (SELECT board_id FROM job_groups WHERE board_id IS NOT NULL)' : '';
    for (const b of this.rows('boards', 'owner_id = ?', id)) {
      const gemeinsam = this.rows('boards', `id = ? AND (in_area = 1 OR share_class = 1 ${gruppe})`, b.id).length;
      const da = this.map.boards?.get(b.id) ?? this.gleich('boards', b);
      if (!gemeinsam || (!da && !b.in_area)) this.seite(b);
      else if (da) db.prepare('UPDATE boards SET owner_id = ? WHERE id = ? AND owner_id IS NULL').run(uid, da); // Gemeinsames bleibt, der Name kommt zurück
    }
    for (const d of this.rows('decks', 'user_id = ?', id)) this.stapel(d, { ganz: false });
    for (const d of this.rows('decks', 'id IN (SELECT CAST(substr(deck, 2) AS INTEGER) FROM card_progress WHERE user_id = ? AND deck LIKE ?)', id, 'd%')) if (!this.map.decks?.has(d.id) && this.gleich('decks', d)) this.merken('decks', d.id, this.gleich('decks', d));
    this.lernstand(this.rows('card_progress', 'user_id = ?', id));
    this.vokabeln(this.rows('vocab', 'owner_id = ?', id));
    for (const n of this.rows('notepads', 'user_id = ?', id)) {
      if (!n.text && n.strokes === '[]') continue;
      db.prepare('DELETE FROM notepads WHERE user_id = ?').run(uid);
      this.insert('notepads', { ...n, user_id: uid });
    }
    const eigen = (r) => ({ ...r, user_id: uid, ...('created_by' in r ? { created_by: this.user(r.created_by) } : {}) });
    this.fehlende('todos', this.rows('todos', 'user_id = ?', id), (r) => ({ ...eigen(r), copy_id: this.map.copies?.get(r.copy_id) ?? null }));
    for (const t of ['termine', 'links']) this.fehlende(t, this.rows(t, 'user_id = ?', id), (r) => (r.class_id != null && !this.klasse(r.class_id) ? null : { ...eigen(r), class_id: this.klasse(r.class_id) }));
    this.fehlende('stickers', this.rows('stickers', 'user_id = ?', id), eigen);
    this.fehlende('textbausteine', this.rows('textbausteine', 'user_id = ?', id), eigen);
    for (const t of ['time_extra', 'attendance']) this.zeilen(t, this.rows(t, 'user_id = ?', id), (r) => (this.klasse(r.class_id) ? { ...eigen(r), class_id: this.klasse(r.class_id) } : null));
    this.zeilen('exam_extra', this.rows('exam_extra', 'user_id = ?', id), (r) => (this.blatt(r.sheet_id) ? { ...eigen(r), sheet_id: this.blatt(r.sheet_id) } : null));
    this.zeilen('push_prefs', this.rows('push_prefs', 'user_id = ?', id), eigen);
    this.zeilen('fruehere_klassen', this.rows('fruehere_klassen', 'user_id = ?', id), (r) => (this.klasse(r.class_id) ? { ...eigen(r), class_id: this.klasse(r.class_id) } : null));
    // Gruppe eines Auftrags, wenn es Auftrag und Gruppe noch gibt
    for (const m of this.rows('job_members', 'user_id = ?', id)) {
      const j = this.one('jobs', m.job_id);
      const da = j && (this.map.jobs?.get(j.id) ?? this.gleich('jobs', j));
      const g = da && db.prepare('SELECT id FROM job_groups WHERE job_id = ? AND name = ?').pluck().get(da, this.one('job_groups', m.group_id)?.name);
      if (g) this.insert('job_members', { ...eigen(m), job_id: da, group_id: g }, { ignore: true });
    }
    return uid;
  }

  // ---------- Eine Klasse ----------
  klasseHolen(id, { konten, admin }) {
    const c = this.one('classes', id);
    if (!c) throw new Hinweis('Die Klasse steht nicht in dieser Sicherung.');
    if (staff.isStaffName(c.name)) throw new Hinweis('Die Lehrerklasse lässt sich nicht einzeln zurückholen.');
    let k = this.klasse(id);
    if (k && db.prepare('SELECT exam_sheet_id FROM classes WHERE id = ?').pluck().get(k)) throw new Hinweis('In der Klasse läuft gerade eine Prüfung.');
    const mitglieder = this.rows('memberships', 'class_id = ?', id);
    const fehlen = mitglieder.filter((m) => !this.user(m.user_id)).map((m) => m.user_id);
    if (konten) for (const u of fehlen) this.kontoAnlegen(u);
    const neu = !k;
    if (neu) {
      if (db.prepare('SELECT 1 FROM classes WHERE name = ? COLLATE NOCASE').get(c.name)) throw new Hinweis(`Es gibt schon eine andere Klasse „${c.name}“. Bitte diese zuerst archivieren.`);
      const dep = this.one('departments', c.department_id);
      k = this.insert('classes', { ...c, exam_sheet_id: null, department_id: dep ? db.prepare('SELECT id FROM departments WHERE name = ?').pluck().get(dep.name) ?? null : null });
      this.merken('classes', id, k);
      this.wieder.push(['klasse', id, c.created_at]);
      this.zahl.klassen++;
      for (const s of this.rows('sections', 'class_id = ?', id)) this.abschnitt(s.id);
      for (const t of this.rows('topic_columns', 'class_id = ?', id)) this.merken('topic_columns', t.id, this.insert('topic_columns', { ...t, class_id: k }));
      this.zeilen('topic_picks', this.rows('topic_picks', 'class_id = ?', id), (r) => ({ ...r, class_id: k, column_id: this.map.topic_columns?.get(r.column_id) ?? null }));
      for (const t of ['topic_known', 'topic_numbers', 'topic_offered']) this.zeilen(t, this.rows(t, 'class_id = ?', id), (r) => ({ ...r, class_id: k }));
    }
    for (const m of mitglieder) this.mitglied(m);
    for (const s of this.rows('sheets', 'class_id = ?', id)) this.blatt(s.id, true);
    for (const x of this.rows('copies', 'sheet_id IN (SELECT id FROM sheets WHERE class_id = ?)', id)) this.kopie(x, true);
    for (const b of this.rows('boards', 'class_id = ?', id)) this.seite(b);
    for (const d of this.rows('decks', 'class_id = ?', id)) this.stapel(d, { ganz: true, ersatz: admin });
    this.lernstand(this.rows('card_progress', "deck IN (SELECT 'd' || id FROM decks WHERE class_id = ?) OR deck IN (SELECT 's' || id FROM sheets WHERE class_id = ?)", id, id));
    this.vokabeln(this.rows('vocab', 'class_id = ?', id));
    const inKlasse = (r) => {
      const row = { ...r, class_id: k };
      for (const f of ['user_id', 'created_by', 'teacher_id']) if (f in r) row[f] = this.user(r[f]);
      return r.user_id != null && row.user_id == null ? null : row;
    };
    for (const t of ['termine', 'links', 'pins', 'polls']) this.fehlende(t, this.rows(t, 'class_id = ?', id), inKlasse);
    for (const p of this.rows('polls', 'class_id = ?', id)) {
      this.zeilen('poll_counts', this.rows('poll_counts', 'poll_id = ?', p.id), (v) => (this.map.polls.get(p.id) ? { ...v, poll_id: this.map.polls.get(p.id) } : null));
    }
    for (const t of ['time_extra', 'attendance']) this.zeilen(t, this.rows(t, 'class_id = ?', id), inKlasse);
    this.zeilen('exam_extra', this.rows('exam_extra', 'sheet_id IN (SELECT id FROM sheets WHERE class_id = ?)', id), (r) => (this.user(r.user_id) && this.blatt(r.sheet_id) ? { ...r, user_id: this.user(r.user_id), sheet_id: this.blatt(r.sheet_id) } : null));
    for (const j of this.rows('jobs', 'class_id = ?', id)) this.auftrag(j, k);
    if (konten) for (const u of fehlen) this.konto(u);
    return k;
  }
  auftrag(j, k) {
    const row = { ...j, class_id: k, teacher_id: this.user(j.teacher_id) };
    const da = this.gleich('jobs', j);
    const id = this.merken('jobs', j.id, da ?? this.insert('jobs', row));
    if (da) this.update('jobs', da, { phase: j.phase, done: j.done });
    for (const g of this.rows('job_groups', 'job_id = ?', j.id)) {
      const gda = db.prepare('SELECT id FROM job_groups WHERE job_id = ? AND (name = ? OR id = ?) ORDER BY name = ? DESC').pluck().get(id, g.name, g.id, g.name);
      const gid = gda ?? this.insert('job_groups', { ...g, job_id: id, board_id: this.map.boards?.get(g.board_id) ?? null });
      if (gda) db.prepare('UPDATE job_groups SET board_id = COALESCE(board_id, ?) WHERE id = ?').run(this.map.boards?.get(g.board_id) ?? null, gid);
      this.zeilen('job_members', this.rows('job_members', 'group_id = ?', g.id), (m) => (this.user(m.user_id) ? { ...m, job_id: id, group_id: gid, user_id: this.user(m.user_id) } : null));
      for (const f of this.rows('job_fields', 'group_id = ?', g.id)) {
        db.prepare('DELETE FROM job_fields WHERE group_id = ? AND key = ?').run(gid, f.key);
        this.insert('job_fields', { ...f, group_id: gid, by_user: this.user(f.by_user) });
      }
    }
  }

  // ---------- Dateien ----------
  // Nur, was die zurückgeholten Einträge brauchen und auf dem Server fehlt
  dateien() {
    let geholt = 0;
    let fehlen = 0;
    for (const n of this.namen) {
      const orte = ORDNER.map((o) => path.join(cfg.DATA_DIR, o, n));
      if (orte.some((p) => fs.existsSync(p))) continue;
      let da = false;
      for (const [i, o] of ORDNER.entries()) {
        const s = this.filesDir && path.join(this.filesDir, o, n);
        if (!s || !require('./krypto').holen(s, orte[i], this.passwoerter)) continue;
        geholt++;
        da = true;
      }
      if (!da && /^[a-f0-9]{32}\.\w+$/.test(n)) fehlen++;
    }
    return { dateien: geholt, fehlen };
  }

  // ---------- Übersicht ----------
  inhalt() {
    const stand = (x) => (x ? 'da' : 'weg');
    return {
      klassen: this.rows('classes', '1 ORDER BY archived, name COLLATE NOCASE').filter((c) => !staff.isStaffName(c.name)).map((c) => {
        const m = this.rows('memberships', 'class_id = ?', c.id);
        return { id: c.id, name: c.name, archived: !!c.archived, schueler: m.filter((x) => x.role === 'student').length, stand: stand(this.klasse(c.id)), kontenWeg: m.filter((x) => !this.user(x.user_id)).length };
      }),
      konten: this.rows('users', '1 ORDER BY display_name COLLATE NOCASE').filter((u) => !nocase(u.username, cfg.ADMIN_USER)).map((u) => ({
        id: u.id, name: u.display_name, username: u.username, lehrkraft: u.role !== 'student', stand: stand(this.user(u.id)),
        klassen: this.rows('classes', 'id IN (SELECT class_id FROM memberships WHERE user_id = ?) ORDER BY archived, id DESC LIMIT 3', u.id).map((c) => c.name).join(', '),
        blaetter: this.alt.prepare("SELECT COUNT(DISTINCT c.id) FROM copies c JOIN layers l ON l.copy_id = c.id WHERE c.student_id = ? AND l.kind = 'student'").pluck().get(u.id),
      })),
    };
  }
  close() { this.alt.close(); }
}

// Liefert Zahlen für die Meldung. Ein Fehler lässt alles, wie es war.
function zurueckholen({ file, filesDir, passwoerter, art, id, konten = false, admin }) {
  const t = new Teil(file, filesDir, passwoerter);
  try {
    const { merklisteOhne, verlassenPruefen } = require('./loeschen');
    db.transaction(() => {
      if (art === 'konto') {
        if (nocase(t.one('users', id)?.username, cfg.ADMIN_USER)) throw new Hinweis('Das Admin-Konto ist der Notfallzugang und bleibt, wie es ist.');
        t.konto(id);
      } else t.klasseHolen(id, { konten, admin });
    })();
    const dateien = t.dateien();
    // Was wieder da ist, darf beim nächsten Start nicht als „gelöscht“ gelten
    merklisteOhne(t.wieder);
    verlassenPruefen();
    for (const [b, rev] of t.notify) require('./boards').notify(b, rev, 0);
    return { ...t.zahl, ...dateien };
  } finally {
    t.close();
  }
}

// Ältere Sicherung (Arbeitskopie): fehlende Spalten mit ihrem Standardwert ergänzen
function vorbereiten(file) {
  const alt = new Database(file, { fileMustExist: true });
  try {
    require('./umfrage').umstellen(alt); // alte Umfragen: nur Zählwerte übernehmen
    for (const t of alt.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all()) {
      const da = new Set(alt.pragma(`table_info("${t}")`).map((c) => c.name));
      for (const c of db.pragma(`table_info("${t}")`)) {
        if (da.has(c.name) || c.pk) continue;
        const fest = c.dflt_value != null && !c.dflt_value.includes('('); // Zeitpunkte wie datetime('now') nicht erfinden
        if (!c.notnull || fest) alt.exec(`ALTER TABLE "${t}" ADD COLUMN "${c.name}" ${c.type}${fest ? ` DEFAULT ${c.dflt_value}` : ''}`);
      }
    }
  } finally { alt.close(); }
}

function inhalt(file) {
  const t = new Teil(file, null);
  try { return t.inhalt(); } finally { t.close(); }
}

module.exports = { zurueckholen, inhalt, vorbereiten, Hinweis };
