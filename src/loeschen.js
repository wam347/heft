// Konten, Klassen und Archive endgültig löschen (nur Admin), mit Löschfrist nach dem Verlassen der Schule.
//
// Verlassen: Schüler sind in keiner laufenden Klasse mehr (archiviert, ausgetragen, Klasse gelöscht) oder ihr Schulkonto
// ist in LLDAP gelöscht; Lehrkräfte, sobald ihr Schulkonto in LLDAP gelöscht ist. Kommt jemand zurück, gilt die Frist nicht mehr.
// Sommerferien: Zwischen alter und neuer Klasse sind Schüler oft in keiner laufenden Klasse. Wer zwischen Juni und September nur
// deshalb als „verlassen“ gilt, wird frühestens am 30. September fällig. Ist das Schulkonto in LLDAP gelöscht, zählt nur die Frist.
// Das Heft löscht nie von selbst: Es zeigt, wer fällig ist, der Admin bestätigt.
//
// Dateien (Bilder, Sprachnachrichten) gehen mit, auch im Sicherungsordner. Ältere Datenbank-Sicherungen enthalten die
// Einträge noch, bis sie nach etwa sechs Monaten wegfallen. geloescht.json merkt sich Nummer und Anlagezeit (keine Namen),
// damit das Einspielen einer alten Sicherung gelöschte Konten nicht zurückbringt.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');
const staff = require('./staff');
const abgleich = require('./lldap-abgleich');

const TAGE = cfg.LOESCHFRIST_TAGE;
const protokoll = require('./protokoll');
const RESTE_TAGE = 200; // unbenutzte Dateien: länger als die älteste Datenbank-Sicherung
const LISTE = path.join(cfg.DATA_DIR, 'geloescht.json');

db.addColumn('users', 'verlassen_am', 'TEXT');
db.exec('CREATE TABLE IF NOT EXISTS datei_reste (name TEXT PRIMARY KEY, seit TEXT NOT NULL)');

// ---------- Wer hat die Schule verlassen? ----------
const AKTIV = `EXISTS (SELECT 1 FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = users.id AND m.role = 'student' AND c.archived = 0)`;
// sofort: gerade ausgetragen oder Klasse gelöscht, dann zählt heute und nicht ein älteres Archiv
function verlassenPruefen({ sofort = false } = {}) {
  db.transaction(() => {
    db.prepare(`UPDATE users SET verlassen_am = NULL WHERE verlassen_am IS NOT NULL AND ldap_fehlt_seit IS NULL AND (role != 'student' OR ${AKTIV})`).run();
    db.prepare("UPDATE users SET verlassen_am = ldap_fehlt_seit WHERE verlassen_am IS NULL AND ldap_fehlt_seit IS NOT NULL").run();
    db.prepare(
      `UPDATE users SET verlassen_am = ${sofort ? "datetime('now')" : `COALESCE((SELECT MAX(c.archived_at) FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = users.id AND m.role = 'student'), datetime('now'))`}
       WHERE verlassen_am IS NULL AND role = 'student' AND NOT ${AKTIV}`
    ).run();
  })();
}

const FRIST = `date(verlassen_am, '+${TAGE} days')`;
const FAELLIG_AM = `CASE WHEN role = 'student' AND ldap_fehlt_seit IS NULL AND strftime('%m-%d', verlassen_am) BETWEEN '06-01' AND '09-29'
  THEN MAX(${FRIST}, strftime('%Y', verlassen_am) || '-09-30') ELSE ${FRIST} END`;
// Geschriebene Prüfungen, die noch im Heft liegen: erst als PDF sichern
const PRUEFUNGEN = `(SELECT COUNT(*) FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections x ON x.id = s.section_id WHERE c.student_id = users.id AND x.area = 'pruefung' AND c.status IN ('abgegeben', 'korrigiert'))`;
const PERSON = `id, display_name AS name, username, role, ldap, ldap_fehlt_seit AS ldapFehlt, verlassen_am AS verlassen,
  ${FAELLIG_AM} AS faelligAm, ${PRUEFUNGEN} AS pruefungen,
  (SELECT group_concat(name, ', ') FROM (SELECT c.name FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = users.id ORDER BY c.archived, c.id DESC LIMIT 3)) AS klassen`;
const FAELLIG = `verlassen_am IS NOT NULL AND ${FAELLIG_AM} <= date('now')`;
const person = (r) => ({ ...r, ldap: !!r.ldap && !r.ldapFehlt, ldapFehlt: undefined });

// ---------- Dateien ----------
const DATEI = /\b[a-f0-9]{32}\.(?:jpg|png|webm|m4a|aac|ogg|mp3|wav)\b/g;
// Alle Bilder und Sprachnachrichten, auf die irgendein Text der Datenbank verweist
function benutzt() {
  const out = new Set();
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('image_text', 'datei_reste', 'versions', 'sync_log')").all()) {
    for (const c of db.pragma(`table_info("${name}")`)) {
      if (!/TEXT/i.test(c.type)) continue;
      for (const v of db.prepare(`SELECT "${c.name}" FROM "${name}" WHERE length("${c.name}") >= 35 AND "${c.name}" LIKE '%.%'`).pluck().iterate()) {
        for (const m of String(v).matchAll(DATEI)) out.add(m[0]);
      }
    }
  }
  return out;
}
function dateiWeg(name) {
  for (const base of [cfg.DATA_DIR, path.join(cfg.BACKUP_DIR, 'dateien')]) for (const dir of ['bilder', 'audio']) for (const x of ['', '.sicher.zip']) fs.rmSync(path.join(base, dir, name + x), { force: true });
  db.prepare('DELETE FROM image_text WHERE id = ?').run(name);
  db.prepare('DELETE FROM datei_reste WHERE name = ?').run(name);
}
// Einzeln gelöschte Bilder und Sprachnachrichten: erst weg, wenn auch keine Sicherung sie mehr braucht
function resteAufraeumen() {
  const used = benutzt();
  const da = new Set();
  for (const base of [cfg.DATA_DIR, path.join(cfg.BACKUP_DIR, 'dateien')]) {
    for (const dir of ['bilder', 'audio']) {
      let names = [];
      try { names = fs.readdirSync(path.join(base, dir)).map((n) => n.replace(/\.sicher\.zip$/, '')); } catch {}
      for (const n of names) if (n.match(DATEI)?.[0] === n && !used.has(n)) da.add(n);
    }
  }
  db.transaction(() => {
    for (const r of db.prepare('SELECT name FROM datei_reste').all()) if (!da.has(r.name)) db.prepare('DELETE FROM datei_reste WHERE name = ?').run(r.name);
    for (const n of da) db.prepare("INSERT OR IGNORE INTO datei_reste (name, seit) VALUES (?, datetime('now'))").run(n);
  })();
  const alt = db.prepare(`SELECT name FROM datei_reste WHERE seit < datetime('now', '-${RESTE_TAGE} days')`).all();
  for (const r of alt) dateiWeg(r.name);
  return alt.length;
}

// ---------- Merkliste ----------
const TABELLE = { konto: 'users', klasse: 'classes', kopie: 'copies' }; // kopie: Abgabe einer als PDF gesicherten Prüfung
const key = (e) => `${e.art}:${e.id}:${e.angelegt}`;
function lesen(file = LISTE) {
  try {
    const l = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(l) ? l.filter((e) => e && TABELLE[e.art] && Number.isInteger(e.id) && typeof e.angelegt === 'string') : [];
  } catch { return []; }
}
function schreiben(list) {
  fs.writeFileSync(`${LISTE}.part`, JSON.stringify([...new Map(list.map((e) => [key(e), e])).values()]));
  fs.renameSync(`${LISTE}.part`, LISTE);
}

// ---------- Löschen ----------
const marks = (ids) => ids.map(() => '?').join(',');
function klassenLoeschen(ids) {
  for (const id of ids) {
    db.prepare("DELETE FROM card_progress WHERE deck IN (SELECT 'd' || id FROM decks WHERE class_id = ?) OR deck IN (SELECT 's' || id FROM sheets WHERE class_id = ?)").run(id, id);
    db.prepare('DELETE FROM vocab_rev WHERE class_id = ?').run(id);
    db.prepare('UPDATE boards SET version_id = NULL WHERE version_id IN (SELECT v.id FROM versions v JOIN sheets s ON s.id = v.sheet_id WHERE s.class_id = ?)').run(id);
    db.prepare('UPDATE copies SET version_id = NULL WHERE sheet_id IN (SELECT id FROM sheets WHERE class_id = ?)').run(id);
    db.prepare('DELETE FROM classes WHERE id = ?').run(id);
  }
}
// Abgaben einer Prüfung. Die Prüfung selbst bleibt und ist danach wieder „bereit“.
function kopienLoeschen(ids) {
  const blaetter = new Set();
  for (const id of ids) {
    blaetter.add(db.prepare('SELECT sheet_id FROM copies WHERE id = ?').pluck().get(id));
    db.prepare('DELETE FROM copies WHERE id = ?').run(id);
  }
  for (const s of blaetter) {
    if (db.prepare('SELECT 1 FROM copies WHERE sheet_id = ?').get(s)) continue;
    db.prepare('DELETE FROM exam_extra WHERE sheet_id = ?').run(s);
    db.prepare("UPDATE exams SET state = 'bereit', started_at = NULL, started_by = NULL, collected_at = NULL, released_at = NULL, hidden = 0, gesichert_stand = NULL, geloescht_am = datetime('now') WHERE sheet_id = ?").run(s);
  }
}
function kontenLoeschen(ids) {
  const weg = new Set(ids);
  for (const id of ids) {
    const u = db.prepare('SELECT role FROM users WHERE id = ?').get(id);
    if (!u) continue;
    // Eigene Seiten gehen mit. Gemeinsame Seiten der Klasse und der Gruppen bleiben, ohne Namen.
    db.prepare(
      `DELETE FROM boards WHERE owner_id = ? AND in_area = 0 AND id NOT IN (SELECT board_id FROM job_groups WHERE board_id IS NOT NULL)
       ${u.role === 'student' ? '' : 'AND share_class = 0 AND NOT EXISTS (SELECT 1 FROM board_shares s WHERE s.board_id = boards.id)'}`
    ).run(id);
    // Stapel der Klasse (bei Lehrkräften auch geteilte) gehören allen: an eine Lehrkraft der Klasse oder den Admin übergeben
    for (const d of db.prepare(`SELECT id, class_id FROM decks WHERE user_id = ? AND (class_deck = 1 ${u.role === 'student' ? '' : 'OR shared = 1'})`).all(id)) {
      const heir = db.prepare(
        `SELECT u.id FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.class_id = ? AND m.role = 'teacher'
         WHERE u.active = 1 AND u.id NOT IN (${marks(ids)}) AND (m.user_id IS NOT NULL OR u.role = 'admin') ORDER BY COALESCE(m.leader, -1) DESC, u.id LIMIT 1`
      ).get(d.class_id, ...ids);
      if (heir) db.prepare('UPDATE decks SET user_id = ? WHERE id = ?').run(heir.id, d.id);
    }
    db.prepare("DELETE FROM card_progress WHERE deck IN (SELECT 'd' || id FROM decks WHERE user_id = ?)").run(id);
    db.prepare('DELETE FROM vocab_rev WHERE owner_id = ?').run(id);
    db.prepare('UPDATE layers SET updated_by = NULL WHERE updated_by = ?').run(id);
    db.prepare('UPDATE events SET by_user = NULL WHERE by_user = ?').run(id);
    db.prepare('UPDATE exams SET started_by = NULL WHERE started_by = ?').run(id);
    db.prepare('UPDATE questions SET resolved_by = NULL WHERE resolved_by = ?').run(id);
  }
  for (const d of db.prepare('SELECT id, cards FROM decks WHERE class_deck = 1').all()) {
    const cards = JSON.parse(d.cards);
    if (!cards.some((c) => weg.has(c.by))) continue;
    db.prepare('UPDATE decks SET cards = ? WHERE id = ?').run(JSON.stringify(cards.map(({ by, ...c }) => (weg.has(by) ? c : { ...c, by }))), d.id);
  }
  for (const id of ids) db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

// merken = false: nach dem Einspielen einer Sicherung, die Einträge stehen dann schon in der Liste
function loeschen({ konten = [], klassen = [], kopien = [], merken = true }) {
  verlassenPruefen();
  const vorher = benutzt();
  if (merken) {
    const am = new Date().toISOString().slice(0, 10);
    const row = (art, table) => (id) => ({ art, id, angelegt: db.prepare(`SELECT created_at FROM ${table} WHERE id = ?`).pluck().get(id), am });
    schreiben([...lesen(), ...klassen.map(row('klasse', 'classes')), ...konten.map(row('konto', 'users')), ...kopien.map(row('kopie', 'copies'))]);
  }
  db.pragma('secure_delete = ON'); // Inhalte in der Datei überschreiben, nicht nur freigeben
  try {
    db.transaction(() => {
      kopienLoeschen(kopien);
      klassenLoeschen(klassen);
      kontenLoeschen(konten);
    })();
  } finally {
    db.pragma('secure_delete = OFF');
  }
  db.pragma('wal_checkpoint(TRUNCATE)');
  for (const id of konten) require('./auth').endSessions(id);
  const nachher = benutzt();
  let dateien = 0;
  for (const n of vorher) if (!nachher.has(n)) { dateiWeg(n); dateien++; }
  verlassenPruefen({ sofort: true });
  return { konten: konten.length, klassen: klassen.length, dateien };
}

// ---------- Zusammenspiel mit der Sicherung ----------
// Vor dem Einspielen: Merklisten zusammenführen. zurueck = Admin will versehentlich Gelöschtes wiederhaben.
function vorEinspielen(dbFile, filesDir, zurueck) {
  let list = [...lesen(), ...(filesDir ? lesen(path.join(filesDir, 'geloescht.json')) : [])];
  if (zurueck) {
    const t = new (require('better-sqlite3'))(dbFile, { readonly: true });
    try {
      list = list.filter((e) => t.prepare(`SELECT created_at FROM ${TABELLE[e.art]} WHERE id = ?`).pluck().get(e.id) !== e.angelegt);
    } finally { t.close(); }
  }
  if (list.length || fs.existsSync(LISTE)) schreiben(list);
}
// Beim Start: Was laut Liste gelöscht ist, aber aus einer Sicherung zurückkam, wieder löschen
function nachholen() {
  const da = (art, table) => lesen().filter((e) => e.art === art && db.prepare(`SELECT created_at FROM ${table} WHERE id = ?`).pluck().get(e.id) === e.angelegt).map((e) => e.id);
  const konten = da('konto', 'users');
  const klassen = da('klasse', 'classes');
  const kopien = da('kopie', 'copies');
  if (konten.length || klassen.length || kopien.length) {
    loeschen({ konten, klassen, kopien, merken: false });
    console.log(`[löschen] nach dem Einspielen erneut gelöscht: ${konten.length} Konten, ${klassen.length} Klassen, ${kopien.length} Prüfungsabgaben`);
  }
}

function start() {
  nachholen();
  const tag = () => {
    try {
      verlassenPruefen();
      resteAufraeumen();
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString()); // abgelaufene Anmeldungen
    } catch (e) { console.error('[löschen]', e.message); }
  };
  setTimeout(tag, 90e3).unref();
  setInterval(tag, 24 * 3600e3).unref();
}

// Einzeln aus einer Sicherung zurückgeholt (teilsicherung.js): nicht mehr als gelöscht führen
function merklisteOhne(wieder) {
  const weg = new Set(wieder.map(([art, id, angelegt]) => key({ art, id, angelegt })));
  if (weg.size) schreiben(lesen().filter((e) => !weg.has(key(e))));
}

// ---------- Schnittstelle ----------
function register(api, auth) {
  const bad = (res, code, msg) => res.status(code).json({ error: msg });
  // Nur Schüler, die sonst in keiner Klasse sind
  const nurHier = (classId) =>
    db.prepare(
      `SELECT u.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'student' AND u.role = 'student'
       AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.user_id = u.id AND o.class_id != m.class_id)`
    ).pluck().all(classId);
  // Schüler, die auch in einer anderen Klasse sind (Aufstieg, Klassenwechsel) und hier noch Arbeiten haben: Die bleiben erhalten
  const behalten = (classId) =>
    db.prepare(
      `SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND EXISTS (SELECT 1 FROM memberships o WHERE o.user_id = u.id AND o.class_id != @c) AND (
         EXISTS (SELECT 1 FROM copies k JOIN sheets s ON s.id = k.sheet_id WHERE k.student_id = u.id AND s.class_id = @c AND ${require('./themen').workedSql('k')})
         OR EXISTS (SELECT 1 FROM boards b WHERE b.owner_id = u.id AND (b.class_id = @c OR b.version_id IN (SELECT v.id FROM versions v JOIN sheets s ON s.id = v.sheet_id WHERE s.class_id = @c)))
         OR EXISTS (SELECT 1 FROM job_members m JOIN jobs j ON j.id = m.job_id WHERE m.user_id = u.id AND j.class_id = @c)
         OR EXISTS (SELECT 1 FROM decks d WHERE d.user_id = u.id AND d.class_id = @c AND NOT EXISTS (SELECT 1 FROM decks n WHERE n.user_id = u.id AND n.class_id != @c AND n.title = d.title)))`
    ).pluck().get({ c: classId });
  const schutz = (req, u) =>
    u.id === req.user.id ? 'Das eigene Konto lässt sich nicht löschen.' : u.username.toLowerCase() === cfg.ADMIN_USER.toLowerCase() ? 'Das Admin-Konto ist der Notfallzugang und bleibt.' : null;

  api.get('/loeschen', auth.requireAdmin, (_req, res) => {
    verlassenPruefen();
    res.json({
      tage: TAGE,
      faellig: db.prepare(`SELECT ${PERSON} FROM users WHERE ${FAELLIG} ORDER BY verlassen_am, display_name`).all().map(person),
      spaeter: db.prepare(`SELECT ${PERSON} FROM users WHERE verlassen_am IS NOT NULL AND NOT (${FAELLIG}) ORDER BY verlassen_am, display_name`).all().map(person),
      klassen: db
        .prepare(`SELECT id, name, archived, archived_at AS archiviertAm, (SELECT COUNT(*) FROM memberships m WHERE m.class_id = classes.id AND m.role = 'student') AS schueler,
          (SELECT COUNT(*) FROM copies k JOIN sheets s ON s.id = k.sheet_id JOIN sections x ON x.id = s.section_id WHERE s.class_id = classes.id AND x.area = 'pruefung' AND k.status IN ('abgegeben', 'korrigiert')) AS pruefungen FROM classes ORDER BY archived DESC, name COLLATE NOCASE`)
        .all()
        .filter((c) => !staff.isStaffName(c.name))
        .map((c) => ({ ...c, archived: !!c.archived, nurHier: nurHier(c.id).length, behalten: behalten(c.id) })),
      lldap: { an: !!cfg.LLDAP_URL, ...abgleich.stand },
    });
  });

  api.get('/loeschen/suche', auth.requireAdmin, (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 60);
    if (q.length < 2) return res.json({ items: [] });
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    res.json({ items: db.prepare(`SELECT ${PERSON} FROM users WHERE (display_name LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\') AND lower(username) != lower(?) ORDER BY display_name LIMIT 30`).all(like, like, cfg.ADMIN_USER).map(person) });
  });

  // Fällige Konten, mehrere auf einmal. Der Server prüft die Frist selbst noch einmal.
  api.post('/loeschen/faellig', auth.requireAdmin, (req, res) => {
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number))];
    if (!ids.length) return bad(res, 400, 'Kein Konto ausgewählt.');
    verlassenPruefen();
    let pruefungen = 0;
    for (const id of ids) {
      const u = db.prepare(`SELECT *, ${PRUEFUNGEN} AS pruefungen FROM users WHERE id = ? AND ${FAELLIG}`).get(id);
      pruefungen += u?.pruefungen || 0;
      if (!u) return bad(res, 409, 'Ein Konto ist nicht mehr fällig. Bitte die Liste neu laden.');
      const s = schutz(req, u);
      if (s) return bad(res, 409, s);
    }
    if (pruefungen && req.body?.mitPruefungen !== true) return bad(res, 409, 'Von diesen Konten liegen noch Prüfungen im Lernportfolio. Bitte zuerst als PDF sichern.');
    const r = loeschen({ konten: ids });
    protokoll.merken(req.user, 'loeschen', `Frist abgelaufen: ${ids.length} ${ids.length === 1 ? 'Konto' : 'Konten'} gelöscht${pruefungen ? `, darin ${pruefungen} Prüfungsabgaben` : ''}`);
    res.json({ ok: true, ...r });
  });

  // Ein einzelnes Konto vor Ablauf der Frist: Benutzername zur Bestätigung
  api.post('/loeschen/konto/:id', auth.requireAdmin, (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
    if (!u) return bad(res, 404, 'Konto nicht gefunden.');
    const s = schutz(req, u);
    if (s) return bad(res, 409, s);
    if (String(req.body?.bestaetigung || '').trim().toLowerCase() !== u.username.toLowerCase()) return bad(res, 400, 'Der Benutzername stimmt nicht überein.');
    if (db.prepare("SELECT 1 FROM memberships m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ? AND m.role = 'student' AND c.exam_sheet_id IS NOT NULL").get(u.id)) return bad(res, 409, 'In der Klasse läuft gerade eine Prüfung.');
    const r = loeschen({ konten: [u.id] });
    protokoll.merken(req.user, 'loeschen', `Einzelnes Konto gelöscht (${u.role === 'student' ? 'Schüler' : 'Lehrkraft'})`);
    res.json({ ok: true, ...r });
  });

  api.post('/loeschen/klasse/:id', auth.requireAdmin, (req, res) => {
    const c = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    if (!c) return bad(res, 404, 'Klasse nicht gefunden.');
    if (staff.isStaffName(c.name)) return bad(res, 409, 'Die Lehrerklasse bleibt.');
    if (String(req.body?.bestaetigung || '').trim().toLowerCase() !== c.name.toLowerCase()) return bad(res, 400, 'Der Name der Klasse stimmt nicht überein.');
    if (c.exam_sheet_id) return bad(res, 409, 'In der Klasse läuft gerade eine Prüfung.');
    if (behalten(c.id)) return bad(res, 409, 'In dieser Klasse liegen noch Arbeiten von Schülern, die in einer anderen Klasse weitermachen. Sie bleiben erhalten.');
    const r = loeschen({ klassen: [c.id], konten: req.body?.konten === true ? nurHier(c.id) : [] });
    protokoll.merken(req.user, 'loeschen', `Klasse ${c.name} gelöscht${r.konten ? `, dazu ${r.konten} Konten` : ''}`);
    res.json({ ok: true, ...r });
  });
}

module.exports = { register, start, loeschen, verlassenPruefen, resteAufraeumen, vorEinspielen, merklisteOhne, lesen, LISTE };
