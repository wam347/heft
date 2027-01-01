// Material im Browser hochladen (Reiter „Themen“), für Lehrkräfte ohne GitHub.
//
// Die Datei liegt im Datenordner unter hochgeladen/<Prüfsumme>/<Name>, nie im Klon des Material-Repos (git reset --hard).
// Der Ordner ändert sich nie: Ersetzen legt einen neuen an. Deshalb passt er in die nächtliche Sicherung (backup.js).
// Was gilt, steht in der Tabelle uploads. src = Platz im Material, als läge die Datei dort im Repo; themen.catalog() legt
// beides zusammen. Liegt am selben Platz auch eine Datei aus dem Repo, gilt die aus dem Repo.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const db = require('./db');
const cfg = require('./config');
const auth = require('./auth');
const rollen = require('./rollen');
const verweis = require('./verweis');
const { isExamFolder } = require('./exams');
const uebung = require('./uebung');

db.exec(`
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY,
  src TEXT NOT NULL UNIQUE,                                      -- <Bereich>/<Fach>/<Thema>/[_Lehrer/]<Name>
  ablage TEXT NOT NULL,                                          -- <Prüfsumme>/<Name> in DATA_DIR/hochgeladen
  bytes INTEGER NOT NULL,
  eigenes_thema INTEGER NOT NULL DEFAULT 0,                      -- 1 = Thema im Browser angelegt, folgt keinem Ordner im Repo
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

const DIR = path.join(cfg.DATA_DIR, 'hochgeladen');
const MAX = 200 * 1024 * 1024; // wie bei Downloads aus dem Material
const nfc = (s) => String(s).normalize('NFC');
const bad = (res, code, msg) => res.status(code).json({ error: msg });
class Hinweis extends Error {}

const ort = (u) => path.join(DIR, u.ablage);
const all = () => db.prepare('SELECT u.*, p.display_name AS von FROM uploads u LEFT JOIN users p ON p.id = u.user_id ORDER BY u.src').all();
function fileOf(src) {
  const u = db.prepare('SELECT * FROM uploads WHERE src = ?').get(nfc(src));
  return u && fs.existsSync(ort(u)) ? ort(u) : null;
}

// ---------- Namen ----------
const sauber = (s) => nfc(s).replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '-').replace(/\s*→\s*/g, '-').replace(/\s+/g, ' ').trim();
const OFFICE = { '.pptx': 'zip', '.docx': 'zip', '.xlsx': 'zip', '.odt': 'zip', '.odp': 'zip', '.ods': 'zip', '.ppt': 'ole', '.doc': 'ole', '.pdf': 'pdf' };
function dateiName(raw) {
  const name = sauber(raw);
  const ext = path.extname(name).toLowerCase();
  const { isCardFile } = require('./cards');
  const { isVocabFile } = require('./vocab');
  if (!name || !ext || ext === '.') throw new Hinweis('Der Dateiname braucht eine Endung, zum Beispiel .pptx oder .pdf.');
  if (Buffer.byteLength(name) > 150) throw new Hinweis('Der Dateiname ist zu lang. Bitte höchstens etwa 120 Zeichen.');
  if (isCardFile(name) || isVocabFile(name)) throw new Hinweis('Lernkarten und Wortspeicher kommen nur über das Material-Repo.');
  if (/^(\.|_|~\$)/.test(name) || /^(thumbs\.db|desktop\.ini|readme\.(md|txt))$/i.test(name)) throw new Hinweis('Dateien, deren Name mit „_“ oder „.“ beginnt, zeigt Heft nicht an. Bitte umbenennen.');
  if (['.html', '.htm', '.webapp'].includes(ext)) throw new Hinweis('HTML-Blätter und Webapps kommen nur über das Material-Repo.');
  return name;
}
function themaName(raw) {
  const name = sauber(raw).replace(/^[._\s]+|[.\s]+$/g, '');
  if (!name) throw new Hinweis('Bitte einen Namen für das Thema angeben.');
  if (name.length > 80) throw new Hinweis('Der Name des Themas ist zu lang (höchstens 80 Zeichen).');
  if (verweis.isTeacherPart(name) || isExamFolder(name) || /^(\d+[\s._-]*)?(downloads?|dateien)$/i.test(name) || /^(?:\d+[\s_.-]+)?LF\s*\d+/i.test(name)) throw new Hinweis('Dieser Name ist im Material schon anders belegt. Bitte einen anderen wählen.');
  return name;
}

// Link zu LearningApps: Heft legt dafür dieselbe .webapp-Datei an, die man auch ins Material-Repo legen kann
function ausLink(link, titel) {
  const id = uebung.learningappsId(link);
  if (!id) throw new Hinweis('Das ist kein Link zu einer Übung auf learningapps.org. Bitte in LearningApps unter der Übung den Link kopieren.');
  const name = sauber(titel).replace(/\.webapp$/i, '');
  if (!name) throw new Hinweis('Bitte einen Namen angeben, am besten mit Nummer.');
  dateiName(`${name}.pdf`); // dieselben Regeln für den Namen
  return { name: `${name}.webapp`, inhalt: Readable.from([Buffer.from(`url: ${uebung.learningappsUrl(id)}\nanmeldung: nein\n`)]) };
}

// ---------- Ablage ----------
// Datei aus der Anfrage ablegen. Zwischenstand in tmp/, das ist in keiner Sicherung.
async function ablegen(req, name) {
  const tmpDir = path.join(cfg.DATA_DIR, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, `upload-${crypto.randomBytes(8).toString('hex')}`);
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  const kopf = [];
  try {
    await pipeline(req, async function* (source) {
      for await (const c of source) {
        if (bytes < 8) kopf.push(c);
        bytes += c.length;
        if (bytes > MAX) throw new Hinweis('Die Datei ist zu groß (höchstens 200 MB).');
        hash.update(c);
        yield c;
      }
    }, fs.createWriteStream(tmp));
    if (!bytes) throw new Hinweis('Die Datei ist leer.');
    const art = OFFICE[path.extname(name).toLowerCase()];
    const head = Buffer.concat(kopf);
    const ok = !art || (art === 'pdf' ? head.subarray(0, 5).toString('latin1') === '%PDF-' : art === 'zip' ? head.subarray(0, 2).toString('latin1') === 'PK' : head.readUInt32BE(0) === 0xd0cf11e0);
    if (!ok) throw new Hinweis(head.length > 3 && head.readUInt32BE(0) === 0xd0cf11e0 ? 'Die Datei hat ein Kennwort oder ein altes Format. Bitte ohne Kennwort neu speichern.' : 'Die Datei ist beschädigt oder hat die falsche Endung.');
    if (/\.h5p$/i.test(name)) await uebung.oeffnen(fs.readFileSync(tmp)).catch((e) => { throw e instanceof uebung.PaketFehler ? new Hinweis(e.message) : e; });
    const ablage = `${hash.digest('hex').slice(0, 40)}/${name}`;
    const ziel = path.join(DIR, ablage);
    fs.mkdirSync(path.dirname(ziel), { recursive: true });
    fs.renameSync(tmp, ziel);
    return { ablage, bytes };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
// Nicht mehr gebrauchte Datei vom Server nehmen (in der Sicherung bleibt sie)
function aufraeumen(ablage) {
  if (db.prepare('SELECT 1 FROM uploads WHERE ablage = ?').get(ablage)) return;
  const file = path.join(DIR, ablage);
  fs.rmSync(file, { force: true });
  try { fs.rmdirSync(path.dirname(file)); } catch { /* noch eine andere Datei mit gleichem Inhalt */ }
}

// ---------- Ordner im Repo umbenannt oder verschoben ----------
// Der Ordner des Themas ist im Repo weg: Die hochgeladenen Dateien ziehen mit, nach _Umzug.txt oder wenn im Fach genau ein
// Thema mit derselben Nummer liegt. Ohne neues Ziel bleibt das Thema stehen. true = es hat sich etwas geändert.
function nachziehen(cat, ziel, log) {
  const imRepo = (t) => t.files.some((f) => !f.upload);
  let n = 0;
  for (const t of [...cat.topics.values()]) {
    const mine = t.files.filter((f) => f.upload);
    if (!mine.length || imRepo(t) || !t.name || mine.every((f) => f.upload.eigenes_thema)) continue;
    let to = cat.topics.get(ziel(t.src));
    if (!to || to === t || !imRepo(to)) {
      const no = verweis.numberOf(t.name);
      const hits = [...cat.topics.values()].filter((x) => x !== t && x.name && x.dir === t.dir && x.lf === t.lf && x.under === t.under && no && verweis.numberOf(x.name) === no && imRepo(x));
      to = hits.length === 1 ? hits[0] : null;
    }
    if (!to) continue;
    db.transaction(() => {
      for (const { src } of mine) {
        const neu = to.src + src.slice(t.src.length);
        if (db.prepare('UPDATE OR IGNORE uploads SET src = ? WHERE src = ?').run(neu, src).changes === 0) continue;
        for (const table of ['topic_picks', 'topic_numbers', 'sheets']) db.prepare(`UPDATE OR IGNORE ${table} SET src = ? WHERE src = ?`).run(neu, src);
        n++;
      }
    })();
    log('info', `Hochgeladene Dateien aus „${t.src}“ liegen jetzt in „${to.src}“.`);
  }
  return n > 0;
}

// ---------- Rechte ----------
// Gilt die Spalte der Klasse als eigenes Fach des Benutzers?
function meineSpalte(user, classId, col) {
  if (!auth.teachesClass(user, classId)) return false;
  const own = rollen.ownColumns(user, classId);
  return !own || own.has(col);
}
// Ändern und löschen: wer hochgeladen hat, der Admin, und wer in allen Klassen, die die Datei haben, das Fach unterrichtet
function darfAendern(user, u, spalten) {
  if (user.role === 'admin' || u.user_id === user.id) return true;
  return spalten.length > 0 && spalten.every((s) => meineSpalte(user, s.cls.id, s.col));
}

function register(api) {
  const themen = require('./themen');
  const sync = require('./sync');
  const load = (req, res) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    if (!cls || !auth.teachesClass(req.user, cls.id)) return void bad(res, 404, 'Klasse nicht gefunden.');
    if (!themen.inUse(cls)) return void bad(res, 409, cls.archived ? 'Die Klasse ist im Archiv – nur lesen.' : 'Die Lehrerklasse hat keine Themen-Tabelle.');
    return cls;
  };
  // Hochgeladene Datei, an die der Benutzer über diese Klasse kommt
  const loadFile = (req, res, { write = true } = {}) => {
    const cls = load(req, res);
    if (!cls) return;
    const cat = themen.catalog();
    const u = db.prepare('SELECT * FROM uploads WHERE id = ?').get(Number(req.params.uid));
    const t = u && themen.topicOf(cat, u.src);
    if (!t || !themen.uploadGroups(req.user, cls, cat).has(`${t.dir}/${t.lf}`)) return void bad(res, 404, 'Datei nicht gefunden.');
    if (write && !darfAendern(req.user, u, themen.receivers(cat, u.src))) return void bad(res, 403, 'Diese Datei gehört einer anderen Lehrkraft und liegt in Klassen, in denen du das Fach nicht unterrichtest.');
    return { cls, cat, u };
  };
  const fail = (res, e) => {
    if (res.headersSent || res.destroyed) return;
    if (!(e instanceof Hinweis)) console.error('[upload]', e);
    bad(res, e instanceof Hinweis ? 400 : 500, e instanceof Hinweis ? e.message : 'Das Hochladen hat nicht geklappt.');
  };

  // Datei hochladen. thema = src eines Themas, oder fach = <Bereich>/<Fach> und neu = Name eines neuen Themas.
  // Der Inhalt ist die Datei selbst. Verteilt wird danach gemeinsam über …/hochladen/fertig.
  api.post('/classes/:id/hochladen', auth.requireTeacher, async (req, res) => {
    const cls = load(req, res);
    if (!cls) return;
    try {
      const cat = themen.catalog();
      const q = (k) => nfc(typeof req.query[k] === 'string' ? req.query[k] : '');
      const darf = themen.uploadGroups(req.user, cls, cat);
      let t = q('thema') ? cat.topics.get(q('thema')) : null;
      let home = null;
      if (q('thema') && !t) throw new Hinweis('Das Material hat sich geändert. Bitte die Seite neu laden.');
      if (!darf.has(t ? `${t.dir}/${t.lf}` : q('fach'))) return bad(res, 403, 'Du kannst nur in deinem Fach hochladen.');
      if (!t) {
        const neu = themaName(q('neu'));
        home = `${nfc(q('fach'))}/${neu}`;
        t = [...cat.topics.values()].find((x) => x.src.toLowerCase() === home.toLowerCase()) || null;
      }
      if (t) home = t.src.replace(/\/\.$/, '');
      const link = q('link') ? ausLink(q('link'), q('name')) : null;
      const name = link ? link.name : dateiName(q('name'));
      const src = [home, q('lehrer') === '1' ? '_Lehrer' : '', name].filter(Boolean).join('/');
      const da = () => [...themen.catalog().sources, ...all().map((u) => u.src)].some((s) => s.toLowerCase() === src.toLowerCase());
      const doppelt = () => new Hinweis(`„${name}“ gibt es in diesem Thema schon. Zum Ändern „Ersetzen“ nehmen, sonst die Datei anders nennen.`);
      if (da()) throw doppelt();
      const d = await ablegen(link ? link.inhalt : req, name);
      if (da()) { aufraeumen(d.ablage); throw doppelt(); }
      db.transaction(() => {
        const eigen = !t || (t.files.length > 0 && t.files.every((f) => f.upload?.eigenes_thema));
        db.prepare('INSERT INTO uploads (src, ablage, bytes, eigenes_thema, user_id) VALUES (?, ?, ?, ?, ?)').run(src, d.ablage, d.bytes, eigen ? 1 : 0, req.user.id);
        // In fremden Klassen und Fächern kommt ein neues Blatt nicht von selbst dazu: dort wartet es ohne Kreuz.
        // Gelöscht und wieder hochgeladen: Wer es schon hatte, bekommt es zurück.
        for (const s of t ? themen.receivers(cat, t.src) : [])
          if (!meineSpalte(req.user, s.cls.id, s.col) && !db.prepare('SELECT 1 FROM sheets WHERE class_id = ? AND src = ?').get(s.cls.id, src)) db.prepare('INSERT OR IGNORE INTO topic_picks (class_id, src, column_id) VALUES (?, ?, NULL)').run(s.cls.id, src);
      })();
      themen.catalog(true);
      sync.log('info', `Hochgeladen: ${src}`);
      res.json({ ok: true, src, thema: t ? t.src : home });
    } catch (e) {
      fail(res, e);
    }
  });

  // Andere Fassung: Platz und Name bleiben, die Klassen bekommen sie als neue Version
  api.put('/classes/:id/hochladen/:uid', auth.requireTeacher, async (req, res) => {
    const x = loadFile(req, res);
    if (!x) return;
    try {
      const name = path.posix.basename(x.u.src);
      const ext = path.extname(name).toLowerCase();
      const link = ext === '.webapp' ? ausLink(String(req.query.link || ''), name) : null;
      if (!link && path.extname(String(req.query.name || '')).toLowerCase() !== ext) throw new Hinweis(`Bitte wieder eine Datei mit der Endung ${ext} wählen.`);
      const d = await ablegen(link ? link.inhalt : req, name);
      const jetzt = db.prepare('SELECT ablage FROM uploads WHERE id = ?').get(x.u.id);
      if (!jetzt) { aufraeumen(d.ablage); return bad(res, 404, 'Die Datei wurde inzwischen gelöscht.'); }
      db.prepare("UPDATE uploads SET ablage = ?, bytes = ?, at = datetime('now') WHERE id = ?").run(d.ablage, d.bytes, x.u.id);
      aufraeumen(jetzt.ablage);
      themen.catalog(true);
      sync.log('info', `Ersetzt: ${x.u.src}`);
      res.json({ ok: true, src: x.u.src });
    } catch (e) {
      fail(res, e);
    }
  });

  // Löschen: Das Blatt verschwindet wie bei einer im Repo gelöschten Datei. Abgaben bleiben.
  api.delete('/classes/:id/hochladen/:uid', auth.requireTeacher, (req, res) => {
    const x = loadFile(req, res);
    if (!x) return;
    const verdeckt = x.cat.verdeckt.has(x.u.src);
    db.transaction(() => {
      db.prepare('DELETE FROM uploads WHERE id = ?').run(x.u.id);
      // Gleich ausblenden: Das ist Absicht und zählt nicht als „im Material fehlt plötzlich viel“ (Schutz in sync.js)
      if (!verdeckt) db.prepare('UPDATE sheets SET removed = 1 WHERE src = ? AND removed = 0 AND class_id NOT IN (SELECT id FROM classes WHERE archived = 1)').run(x.u.src);
    })();
    aufraeumen(x.u.ablage);
    themen.catalog(true);
    sync.log('info', `Hochgeladene Datei gelöscht: ${x.u.src}`);
    sync.syncAgain().catch(() => {});
    res.json({ ok: true });
  });

  // Nach dem Hochladen verteilen. Umwandeln kann dauern: nach 20 s antworten, der Abgleich läuft weiter.
  api.post('/classes/:id/hochladen/fertig', auth.requireTeacher, async (req, res) => {
    const cls = load(req, res);
    if (!cls) return;
    const srcs = (Array.isArray(req.body?.srcs) ? req.body.srcs : []).slice(0, 200).map((s) => path.posix.basename(nfc(s)));
    const ab = db.prepare('SELECT COALESCE(MAX(id), 0) FROM sync_log').pluck().get();
    const run = sync.syncAgain().then(() => true, () => true);
    let timer;
    const fertig = await Promise.race([run, new Promise((ok) => (timer = setTimeout(ok, 20e3, false)))]);
    clearTimeout(timer);
    const fehler = db.prepare("SELECT DISTINCT message FROM sync_log WHERE id > ? AND level = 'error' ORDER BY id").pluck().all(ab).filter((m) => srcs.some((s) => nfc(m).includes(s)));
    res.json({ ok: true, fertig, fehler });
  });

  const kopf = (res, name) => {
    res.set('Cache-Control', 'private, no-cache');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  };
  api.get('/classes/:id/hochladen/:uid/original', auth.requireTeacher, (req, res) => {
    const x = loadFile(req, res, { write: false });
    if (!x) return;
    if (!fs.existsSync(ort(x.u))) return bad(res, 404, 'Die Datei fehlt auf dem Server. Sie liegt in der nächtlichen Sicherung.');
    kopf(res, path.posix.basename(x.u.src));
    res.type('application/octet-stream').sendFile(ort(x.u), { dotfiles: 'allow' });
  });
  // Alle hochgeladenen Originale der eigenen Fächer, in Ordnern wie im Material
  api.get('/classes/:id/hochgeladen.zip', auth.requireTeacher, (req, res) => {
    const cls = load(req, res);
    if (!cls) return;
    const cat = themen.catalog();
    const darf = themen.uploadGroups(req.user, cls, cat);
    const list = all().filter((u) => { const t = themen.topicOf(cat, u.src); return t && darf.has(`${t.dir}/${t.lf}`) && fs.existsSync(ort(u)); });
    if (!list.length) return bad(res, 404, 'Es gibt noch keine hochgeladenen Dateien.');
    const zip = new (require('jszip'))();
    for (const u of list) zip.file(u.src, fs.promises.readFile(ort(u)));
    kopf(res, `Hochgeladenes Material ${new Date().toISOString().slice(0, 10)}.zip`);
    res.type('application/zip');
    zip.generateNodeStream({ streamFiles: true, compression: 'STORE' }).on('error', () => res.destroy()).pipe(res);
  });
}

module.exports = { register, all, ort, fileOf, nachziehen, darfAendern, meineSpalte };
