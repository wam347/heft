// Themen je Klasse ankreuzen: Welches Thema aus dem Material bekommt die Klasse, und in welchem Fach oder Lernfeld?
//
// Thema   = Ordner <Klasse>/<Lernfeld>/<Thema> im Material, egal aus welchem Klassenordner. Blätter direkt im
//           Lernfeld-Ordner bilden ein Thema „Ohne Kapitel“ (src endet auf „/.“).
//           Liegt im Fach ein Lernfeld-Ordner (Computersysteme/LF4 …/2000 Digitaltechnik), sind die Ordner darin die Themen.
// Spalte  = Fach oder Lernfeld der Klasse; „folder“ ist der oberste Ordner im Lernportfolio der Klasse.
// Kreuz   = topic_picks: src (Thema oder einzelnes Blatt) → Spalte; NULL = ausdrücklich weggelassen.
//           Ein Eintrag beim Blatt geht vor dem Eintrag beim Thema.
// Ein Blatt hängt an seiner Quelle (sheets.src). Wechselt es das Lernfeld, wandern Abgaben und Punkte mit.
// Abgewählte Blätter haben sheets.removed = 2: „Endgültig löschen“ (nur removed = 1) fasst sie nie an.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const cfg = require('./config');
const auth = require('./auth');
const staff = require('./staff');
const rollen = require('./rollen');
const verweis = require('./verweis');
const { planFor } = require('./plaene');
const { isExamFolder } = require('./exams');

db.exec(`
CREATE TABLE IF NOT EXISTS topic_columns (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  fach TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  folder TEXT NOT NULL,
  custom INTEGER NOT NULL DEFAULT 0,           -- 1 = in Heft angelegt, 0 = Ordner im Material
  sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE (class_id, folder)
);
CREATE TABLE IF NOT EXISTS topic_picks (
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  src TEXT NOT NULL,
  column_id INTEGER REFERENCES topic_columns(id) ON DELETE CASCADE,
  PRIMARY KEY (class_id, src)
);
CREATE TABLE IF NOT EXISTS topic_known (       -- schon gesehene Themen; alles andere ist „neu“
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  src TEXT NOT NULL,
  PRIMARY KEY (class_id, src)
);
CREATE TABLE IF NOT EXISTS topic_numbers (     -- eigene Nummer der Klasse für ein Thema oder Blatt; ohne Eintrag gilt die im Material
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  src TEXT NOT NULL,
  number TEXT NOT NULL,
  PRIMARY KEY (class_id, src)
);
CREATE TABLE IF NOT EXISTS topic_offered (     -- allgemeinbildende Fächer, die schon einmal als Spalte angelegt wurden
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  fach TEXT NOT NULL,
  PRIMARY KEY (class_id, fach)
);
`);
db.addColumn('classes', 'themen', 'INTEGER NOT NULL DEFAULT 0'); // 1 = die Kreuze gelten
db.addColumn('sheets', 'src', 'TEXT'); // Datei im Material (Pfad ab der obersten Ebene)
db.exec('CREATE INDEX IF NOT EXISTS sheets_src ON sheets (class_id, src)');

// Hat jemand an der Kopie gearbeitet? (k = copies)
const workedSql = (k) => `(${k}.status != 'offen' OR ${k}.score IS NOT NULL OR ${k}.kompetenz != 0
  OR EXISTS (SELECT 1 FROM layers l WHERE l.copy_id = ${k}.id AND length(l.data) > 60)
  OR EXISTS (SELECT 1 FROM checks ch WHERE ch.copy_id = ${k}.id))`;
// Zählt das Blatt (s) mit dieser Kopie (k) noch? Abgewählte Blätter nur, wenn daran gearbeitet wurde.
const countsSql = (s, k) => `(${s}.removed = 0 OR (${s}.removed = 2 AND ${workedSql(k)}))`;

const nfc = (s) => String(s).normalize('NFC');
const norm = (s) => nfc(s).toLowerCase().replace(/\s+/g, '');
const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const { isTeacherPart } = verweis;
const lfNumber = (name) => /^(?:\d+[\s_.-]+)?LF\s*(\d+)/i.exec(nfc(name))?.[1] || null;
const bad = (res, code, msg) => res.status(code).json({ error: msg });

const inUse = (cls) => !!cls && !staff.isStaffName(cls.name) && !cls.archived;

// ---------- Themen im Material ----------
// Ordner mit eigener Nummer: das Thema und die Ordner darin (2.6 Linux und Windows › 2.6.1 Linux), von außen nach innen.
// basis: Anfang der Blattnummern im Ordner. Meist die Nummer des Ordners; in „2000 Digitaltechnik“ heißen die Blätter 4.2.x, dort 4.2.
function foldersIn(topic) {
  if (!topic.name) return [];
  const paths = new Map();
  for (const f of topic.files) {
    const parts = f.rest.split('/');
    const end = parts.findIndex((p) => isTeacherPart(p) || isExamFolder(p));
    for (let n = 1; n <= (end < 0 ? parts.length : end); n++) paths.set(parts.slice(0, n).join('/'), parts[n - 1]);
  }
  return [...paths].sort(([a], [b]) => a.split('/').length - b.split('/').length || collator.compare(a, b)).map(([rel, name]) => {
    const no = verweis.numberOf(name);
    const kids = topic.files.filter((f) => f.sheet && f.number && inside(f.rest, rel)).map((f) => f.number);
    let basis = no;
    if (kids.length && !kids.some((k) => derive(k, no, 'x'))) {
      const same = kids.map((k) => k.split('.').slice(0, -1)).reduce((a, b) => a.slice(0, a.findIndex((x, i) => x !== b[i]) < 0 ? a.length : a.findIndex((x, i) => x !== b[i])));
      if (same.length > 1) basis = same.join('.');
    }
    return { src: nfc(topic.src + rel.slice(topic.name.length)), rel, name, no, basis };
  });
}
const inside = (rest, rel) => rest === rel || rest.startsWith(`${rel}/`);
// 2.4.2 im Ordner 2.4, der hier 4.3 heißt → 4.3.2
const derive = (no, basis, own) => (own && basis && no.startsWith(basis) && /^(\.|[a-z]?$)/.test(no.slice(basis.length)) ? own + no.slice(basis.length) : null);
let cached = null;
// { topics: Map(src → { src, dir, lf, name, files }), root: [Dateien außerhalb der Tabelle],
//   uploads: Map(src → hochgeladene Datei, siehe upload.js), verdeckt: davon die, an deren Platz auch eine Datei aus dem Repo liegt,
//   repo: Anzahl der Dateien aus dem Repo, exams: [Prüfungen eines Fachs, <Bereich>/<Fach>/00_Prüfungen/…], dirs: oberste Ordner mit Dateien,
//   subjects: Map(<Bereich>/<Fach> → { dir, lf }), auch ohne Themen }
function catalog(fresh = false) {
  if (cached && !fresh) return cached;
  const topics = new Map();
  const root = [];
  const exams = [];
  const used = new Set();
  const isStaff = (d) => staff.isStaffName(d.name) || isTeacherPart(d.name);
  let all = [];
  try {
    all = verweis.listDir(cfg.MATERIAL_DIR).filter((d) => d.isDirectory() && !d.name.startsWith('_'));
  } catch {
    /* Material fehlt noch */
  }
  const { wantFile, isSheetFile } = require('./sync');
  const subjects = new Map();
  const staffFiles = [];
  const containers = new Set(); // Lernfeld-Ordner in einem Fach: nur eine Ebene über den Themen
  // Im Browser hochgeladen: zählt, als läge die Datei im Repo. Liegt dort schon eine am selben Platz, gilt die aus dem Repo.
  const upload = require('./upload');
  const uploads = new Map(upload.all().map((u) => [u.src, u]));
  const verdeckt = new Set();
  let repo = 0;
  const bereiche = all.filter((x) => !isStaff(x));
  // Ordner heißen wie im Repo, auch wenn Umlaute dort anders gespeichert sind
  for (const src of uploads.keys()) if (!bereiche.some((d) => nfc(d.name) === src.split('/')[0])) bereiche.push({ name: src.split('/')[0], nurUpload: true });
  for (const d of bereiche) {
    for (const s of d.nurUpload ? [] : verweis.listDir(path.join(cfg.MATERIAL_DIR, d.name)))
      if (s.isDirectory() && !s.name.startsWith('_') && !isTeacherPart(s.name) && !isExamFolder(s.name)) subjects.set(`${d.name}/${s.name}`, { dir: d.name, lf: s.name });
    const own = d.nurUpload ? [] : verweis.ownFiles(cfg.MATERIAL_DIR, d.name, wantFile);
    repo += own.length;
    const da = new Set(own.map((f) => nfc([d.name, f.folder, f.file].filter(Boolean).join('/'))));
    const folders = new Map([...subjects.values()].filter((s) => s.dir === d.name).map((s) => [nfc(s.lf), s.lf]));
    for (const f of own) f.folder.split('/').forEach((_, i, a) => folders.set(nfc(a.slice(0, i + 1).join('/')), a.slice(0, i + 1).join('/')));
    const extra = [];
    for (const u of uploads.values()) {
      const parts = u.src.split('/');
      if (parts[0] !== nfc(d.name)) continue;
      if (da.has(u.src)) { verdeckt.add(u.src); continue; }
      const rel = parts.slice(1, -1);
      let n = rel.length;
      while (n && !folders.has(rel.slice(0, n).join('/'))) n--;
      const folder = [...(n ? [folders.get(rel.slice(0, n).join('/'))] : []), ...rel.slice(n)].join('/');
      const lf = folder.split('/')[0];
      if (!subjects.has(`${d.name}/${lf}`)) subjects.set(`${d.name}/${lf}`, { dir: d.name, lf });
      extra.push({ folder, file: parts.at(-1), full: upload.ort(u), upload: u });
    }
    for (const f of [...own, ...extra]) {
      used.add(d.name);
      const parts = f.folder ? f.folder.split('/') : [];
      const file = { dir: d.name, folder: f.folder, file: f.file, full: f.full, upload: f.upload || null, src: nfc([d.name, f.folder, f.file].filter(Boolean).join('/')) };
      // Prüfungen, Lehrerbereich und lose Dateien der Klasse stehen nicht in der Tabelle
      if (!parts.length || isTeacherPart(parts[0]) || isExamFolder(parts[0])) {
        root.push(file);
        continue;
      }
      const lf = parts[0];
      const under = parts[1] && lfNumber(parts[1]) && !lfNumber(lf) ? parts[1] : '';
      const depth = under ? 2 : 1;
      const second = parts[depth];
      const home = [d.name, lf, under].filter(Boolean).join('/');
      if (under) containers.add(nfc(home));
      if (second && isExamFolder(second)) {
        exams.push({ ...file, group: `${d.name}/${lf}`, rest: nfc(parts.slice(depth).join('/')) });
        continue;
      }
      if (second && verweis.isStaffDir(second)) {
        staffFiles.push(file); // „00_Lehrer“ im Fach: nur Lehrerklasse
        continue;
      }
      const loose = !second || isTeacherPart(second);
      const src = nfc(`${home}/${loose ? '.' : second}`);
      if (!topics.has(src)) topics.set(src, { src, dir: d.name, lf, under, name: loose ? '' : second, files: [] });
      file.rest = parts.slice(depth).join('/');
      file.topic = src;
      file.exam = isExamFolder(f.folder);
      file.sheet = !file.exam && !f.folder.split('/').some(isTeacherPart) && isSheetFile(f.file);
      file.number = verweis.numberOf(f.file);
      // „Testboy-2200.pdf“: Gerätename, keine Kapitelnummer
      if (file.sheet && /^\p{L}+[\s_-]+\d+(?![\d.])/u.test(nfc(f.file).replace(/\.[^.]+$/, ''))) file.number = null;
      topics.get(src).files.push(file);
    }
  }
  for (const t of topics.values()) t.folders = foldersIn(t);
  const sources = new Set([...root, ...exams, ...staffFiles, ...[...topics.values()].flatMap((t) => t.files)].map((f) => f.src));
  // Blätter der Lehrerklasse: nicht in der Tabelle, können aber auch umziehen
  for (const d of all.filter(isStaff)) for (const f of verweis.ownFiles(cfg.MATERIAL_DIR, d.name, wantFile)) {
    sources.add(nfc([d.name, f.folder, f.file].filter(Boolean).join('/')));
    repo++;
  }
  cached = { uploads, verdeckt, repo, topics, containers, root, exams, sources, subjects, dirs: used };
  return cached;
}

// Thema zu einer Datei
function topicOf(cat, src) {
  const dir = src.split('/').slice(0, -1).filter((p, i, a) => !(i === a.length - 1 && isTeacherPart(p))).join('/');
  return cat.topics.get(dir) || cat.topics.get(`${dir}/.`) || null;
}

// Klassenordner, die zur Klasse gehören: „IT10“ gilt auch für IT10A, IT10B … (ein Buchstabe dahinter)
const fits = (dir, className) => norm(className) === norm(dir) || (norm(className).startsWith(norm(dir)) && /^[a-z]$/.test(norm(className).slice(norm(dir).length)));
function ownDirs(cls) {
  let names = [];
  try {
    names = verweis.listDir(cfg.MATERIAL_DIR).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => d.name);
  } catch {
    /* Material fehlt noch */
  }
  return names.filter((d) => fits(d, cls.name)).sort((a, b) => (norm(b) === norm(cls.name)) - (norm(a) === norm(cls.name)));
}

// ---------- Kreuze ----------
const columnsOf = (classId) => db.prepare('SELECT * FROM topic_columns WHERE class_id = ? ORDER BY sort, id').all(classId);
// Lernfelder mit ihrem Fach: Überschrift in Notizbuch, Präsentationen, Lernkarten …
const subjectsOf = (classId) => columnsOf(classId).filter((c) => c.fach).map((c) => ({ folder: c.folder, title: c.title, fach: c.fach }));
const picksOf = (classId) => new Map(db.prepare('SELECT src, column_id FROM topic_picks WHERE class_id = ?').all(classId).map((r) => [r.src, r.column_id]));

// Spalte (id) oder null je Datei eines Themas
function resolveTopic(topic, picks) {
  const base = picks.get(topic.src) ?? null;
  const out = new Map();
  const byNumber = new Map();
  const sheets = topic.files.filter((f) => f.sheet);
  for (const f of sheets) {
    const col = picks.has(f.src) ? picks.get(f.src) : base;
    out.set(f, col);
    if (f.number) byNumber.set(f.number, byNumber.get(f.number) ?? col);
  }
  // Lernkarten, Vokabeln, Aufträge und Präsentationen gehen mit dem Blatt gleicher Nummer, sonst mit dem Thema
  for (const f of topic.files) if (!f.sheet) out.set(f, f.number && byNumber.has(f.number) ? byNumber.get(f.number) : base);
  return out;
}

// ---------- Nummern je Klasse ----------
// Die Nummer im Namen der Datei bleibt und verbindet Blatt, Lernkarten, Wortspeicher, Auftrag und Präsentation.
// Angezeigt wird die Nummer der Klasse: vom Blatt, sonst vom Thema (2.4 → 4.3 macht aus 2.4.2 die 4.3.2), sonst die im Namen.
const NUMBER_OK = /^\d{1,3}(\.\d{1,3})+[a-z]?$/;
const numbersOf = (classId) => new Map(db.prepare('SELECT src, number FROM topic_numbers WHERE class_id = ?').all(classId).map((r) => [r.src, r.number]));
function labeler(topic, numbers) {
  const byNumber = new Map();
  for (const f of topic.files) if (f.sheet && f.number && numbers.has(f.src) && !byNumber.has(f.number)) byNumber.set(f.number, numbers.get(f.src));
  // Der innerste Ordner mit eigener Nummer zählt
  const via = (chain) => (no) => chain.reduceRight((hit, d) => hit || derive(no, d.basis, numbers.get(d.src)), null);
  return (f) => {
    const own = (f.sheet && numbers.get(f.src)) || null;
    const chain = topic.folders.filter((d) => inside(f.rest, d.rel));
    const at = (no) => own || byNumber.get(no) || via(chain)(no);
    const folderName = (name, i) => {
      const d = chain[i];
      const no = d && numbers.get(d.src);
      if (no) return d.no ? verweis.renumber(name, () => no) : `${no} ${name}`;
      return verweis.renumber(name, via(chain.slice(0, i)));
    };
    return {
      file: own && !f.number ? `${own} ${f.file}` : verweis.renumber(f.file, at),
      folder: f.rest.split('/').map((p, i) => (topic.name ? folderName(p, i) : p)).join('/'),
      renumber: (text) => verweis.renumber(text, at),
    };
  };
}
// changes: { src: Nummer | null (wie im Material) }
function withNumbers(cls, cat, changes) {
  const numbers = numbersOf(cls.id);
  const all = new Set([...cat.topics.values()].flatMap((t) => [...t.folders, ...t.files.filter((f) => f.sheet)].map((x) => x.src)));
  for (const [raw, v] of Object.entries(changes && typeof changes === 'object' ? changes : {})) {
    const src = nfc(raw);
    if (!all.has(src)) throw new Error('Das Material hat sich geändert. Bitte die Seite neu laden.');
    const no = String(v ?? '').replace(/\s+/g, '').toLowerCase();
    if (!no) numbers.delete(src);
    else if (NUMBER_OK.test(no)) numbers.set(src, no);
    else throw new Error(`„${no.slice(0, 20)}“ geht nicht als Nummer. Erlaubt ist zum Beispiel 4.3, 4.3.2 oder 4.3a.`);
  }
  return numbers;
}

// Alles, was die Klasse nach den Kreuzen bekommt; off: Quellen, die da sind, aber nicht angekreuzt
function plan(cls, cat = catalog(), picks = picksOf(cls.id)) {
  const own = ownDirs(cls);
  const cols = new Map(columnsOf(cls.id).map((c) => [c.id, c]));
  const main = own[0] || cls.name.replace(/\//g, '-');
  const entries = [];
  const off = new Set();
  const numbers = numbersOf(cls.id);
  // col: Spalte der Klasse; name: Beschriftung der Datei (Nummern dieser Klasse)
  const add = (f, folder, col = null, name = null) => {
    const dir = own.includes(f.dir) ? f.dir : main;
    const suffix = norm(dir) === norm(cls.name.replace(/\//g, '-')) ? '' : ` → ${cls.name}`;
    entries.push({ folder, file: f.file, full: f.full, src: f.src, relPath: [dir, folder, f.file].filter(Boolean).join('/') + suffix,
      label: { file: name?.file || f.file, folder: name ? [col.folder, name.folder].filter(Boolean).join('/') : folder, head: col?.title || null, renumber: name?.renumber } });
  };
  for (const f of cat.root) if (own.includes(f.dir)) add(f, f.folder);
  for (const t of cat.topics.values()) {
    const name = labeler(t, numbers);
    for (const [f, id] of resolveTopic(t, picks)) {
      // Prüfungen der eigenen Klasse kommen immer; die Lehrkraft startet sie selbst
      if (f.exam && own.includes(f.dir)) add(f, f.folder);
      else if (cols.has(id)) add(f, [cols.get(id).folder, f.rest].filter(Boolean).join('/'), cols.get(id), name(f));
      else off.add(f.src);
    }
  }
  // Prüfungen eines Fachs: für Klassen mit einem Kreuz im Fach, in der Spalte mit den meisten Themen daraus.
  // Schüler sehen sie erst, wenn die Lehrkraft sie startet.
  const spots = new Map(); // Fach → Spalte → Anzahl
  for (const t of cat.topics.values()) {
    const n = spots.get(`${t.dir}/${t.lf}`) || spots.set(`${t.dir}/${t.lf}`, new Map()).get(`${t.dir}/${t.lf}`);
    for (const id of new Set(resolveTopic(t, picks).values())) if (cols.has(id)) n.set(id, (n.get(id) || 0) + 1);
  }
  for (const f of cat.exams) {
    let id = [...(spots.get(f.group) || [])].sort((a, b) => b[1] - a[1] || cols.get(a[0]).sort - cols.get(b[0]).sort)[0]?.[0];
    // Allgemeinbildendes Fach: auch ohne Kreuz, wenn die Klasse die Spalte hat
    if (!id && isGeneral(f.dir)) id = [...cols.values()].find((c) => fachKey(c.title) === fachKey(f.group.split('/')[1]))?.id;
    if (own.includes(f.dir)) add(f, f.folder);
    else if (id) add(f, `${cols.get(id).folder}/${f.rest}`, cols.get(id));
    else off.add(f.src);
  }
  // Eigene Dateien zuerst: sie behalten bei gleichem Namen den Pfad
  entries.sort((a, b) => own.includes(b.src.split('/')[0]) - own.includes(a.src.split('/')[0]));
  return { entries, off };
}

// ---------- Spalten ----------
const GENERAL_SORT = 1000; // allgemeinbildende Fächer stehen hinter den Lernfeldern
function addColumn(classId, { fach = '', title, folder, custom = 0, sort: from = 0 }) {
  const base = from >= GENERAL_SORT ? GENERAL_SORT : 0;
  const sort = db.prepare('SELECT COALESCE(MAX(sort), ?) + 1 n FROM topic_columns WHERE class_id = ? AND (sort >= ?) = ?').get(base, classId, GENERAL_SORT, base ? 1 : 0).n;
  const id = db.prepare('INSERT INTO topic_columns (class_id, fach, title, folder, custom, sort) VALUES (?, ?, ?, ?, ?, ?)').run(classId, fach, title, folder, custom, sort).lastInsertRowid;
  return db.prepare('SELECT * FROM topic_columns WHERE id = ?').get(id);
}
const folderFor = (title) => title.replace(/[/\\]+/g, '-').replace(/\s+/g, ' ').trim();

// Spalten anlegen, die es noch nicht gibt: Standard der Klasse und eigene Lernfeld-Ordner im Material
function ensureColumns(cls, folders) {
  if (!columnsOf(cls.id).length) {
    for (const [fach, title] of planFor(cls.name)?.spalten || []) addColumn(cls.id, { fach, title, folder: folderFor(title), custom: 1 });
  }
  const { displayTitle } = require('./sync');
  const present = new Set(folders.map(nfc));
  for (const folder of [...new Set(folders)].sort(collator.compare)) {
    const cols = columnsOf(cls.id);
    if (cols.some((c) => nfc(c.folder) === nfc(folder))) continue;
    // Gleiche Lernfeld-Nummer (Standardspalte oder umbenannter Ordner): dieselbe Spalte
    const lf = lfNumber(folder);
    const same = lf && cols.find((c) => lfNumber(c.folder) === lf && !present.has(nfc(c.folder)));
    if (same) {
      db.prepare('UPDATE topic_columns SET folder = ?, custom = 0 WHERE id = ?').run(folder, same.id);
      rollen.renameLernfeld(cls.id, same.folder, folder);
    } else addColumn(cls.id, { title: displayTitle(folder), folder });
  }
}
// Allgemeinbildende Fächer: Bereich im Material, der für alle Klassen gilt
const isGeneral = (dir) => /^(\d+[\s._-]*)?allgemeinbildende/i.test(nfc(dir));
// „Religion/Ethik“, „Religion-Ethik“ und „Religion und Ethik“ sind dasselbe Fach
const fachKey = (s) => nfc(s).toLowerCase().replace(/(^|[^\p{L}])und(?=[^\p{L}]|$)/gu, ' ').replace(/[^\p{L}\d]/gu, '');
// Jede Klasse bekommt dafür einmal eine Spalte. Gelöschte kommen nicht wieder.
function ensureGeneral(cls, cat) {
  const offered = new Set(db.prepare('SELECT fach FROM topic_offered WHERE class_id = ?').all(cls.id).map((r) => r.fach));
  const { displayTitle } = require('./sync');
  for (const { dir, lf } of cat.subjects.values()) {
    const title = displayTitle(nfc(lf));
    const key = fachKey(title);
    if (!isGeneral(dir) || offered.has(key)) continue;
    db.prepare('INSERT OR IGNORE INTO topic_offered (class_id, fach) VALUES (?, ?)').run(cls.id, key);
    if (columnsOf(cls.id).some((c) => [c.title, c.folder, c.fach].some((x) => fachKey(x) === key))) continue;
    addColumn(cls.id, { title, folder: folderFor(title), custom: 1, sort: GENERAL_SORT });
  }
}
// Unterrichtsverteilungsplan (plaene.js): einmal je Klasse Lernfelder und Nummern eintragen. Eigene Angaben bleiben.
const PLAN = 'plan-2026';
function ensurePlan(cls, cat) {
  const p = planFor(cls.name);
  if (!p || db.prepare('SELECT 1 FROM topic_offered WHERE class_id = ? AND fach = ?').get(cls.id, PLAN)) return;
  const groups = Object.entries(p.nummern || {});
  const topics = [...cat.topics.values()].filter((t) => t.name);
  if (groups.length && !topics.some((t) => p.nummern[`${t.dir}/${t.lf}`])) return; // Material (noch) nicht da
  const { displayTitle } = require('./sync');
  const lfOf = (c) => lfNumber(c.title) || lfNumber(c.folder);
  if (p.ergaenzen) {
    const order = [];
    for (const [fach, title] of p.spalten) {
      const c = columnsOf(cls.id).find((x) => lfOf(x) === lfNumber(title));
      if (!c) order.push(addColumn(cls.id, { fach, title, folder: folderFor(title), custom: 1 }).id);
      else {
        order.push(c.id);
        // Nur Namen, die noch vom Ordner im Material stammen
        if (c.custom || c.fach || c.title !== displayTitle(c.folder)) continue;
        db.prepare('UPDATE topic_columns SET title = ?, fach = ? WHERE id = ?').run(title, fach, c.id);
        rollen.renameFach(cls.id, c.title, fach);
      }
    }
    const rest = columnsOf(cls.id).filter((c) => c.sort < GENERAL_SORT && !order.includes(c.id)).map((c) => c.id);
    [...order, ...rest].forEach((id, i) => db.prepare('UPDATE topic_columns SET sort = ? WHERE id = ?').run(i + 1, id));
  }
  const ins = db.prepare('INSERT OR IGNORE INTO topic_numbers (class_id, src, number) VALUES (?, ?, ?)');
  const picks = picksOf(cls.id);
  const cols = columnsOf(cls.id);
  for (const t of topics) {
    const list = p.nummern?.[`${t.dir}/${t.lf}`];
    if (!list) continue;
    const own = list[verweis.numberOf(t.name)];
    if (own) ins.run(cls.id, t.src, own);
    for (const f of t.files) if (f.sheet && f.number && f.number !== verweis.numberOf(t.name) && list[f.number]) ins.run(cls.id, f.src, list[f.number]);
    const now = own && p.ziehtUm && cols.find((c) => c.id === picks.get(t.src));
    const to = now && lfOf(now) && cols.find((c) => lfOf(c) === own.split('.')[0]);
    if (!to || to.id === now.id) continue;
    db.prepare('UPDATE topic_picks SET column_id = ? WHERE class_id = ? AND src = ?').run(to.id, cls.id, t.src);
    // Eigene Vokabeln und laufende Aufträge ziehen mit
    const [x, y] = [`${now.folder}/${t.name}`, `${to.folder}/${t.name}`];
    for (const table of ['vocab', 'jobs'])
      db.prepare(`UPDATE ${table} SET folder = ? || substr(folder, ?) WHERE class_id = ? AND (folder = ? OR substr(folder, 1, ?) = ?)`).run(y, x.length + 1, cls.id, x, x.length + 1, `${x}/`);
  }
  db.prepare('INSERT INTO topic_offered (class_id, fach) VALUES (?, ?)').run(cls.id, PLAN);
}
const ensureAll = (cls, cat) => {
  ensureColumns(cls, ownLfFolders(cls, cat));
  ensureGeneral(cls, cat);
  ensurePlan(cls, cat);
};
const ownLfFolders = (cls, cat) => {
  const own = ownDirs(cls);
  return [...cat.topics.values()].filter((t) => own.includes(t.dir)).map((t) => t.lf);
};

const markKnown = (classId, cat, only) => {
  const ins = db.prepare('INSERT OR IGNORE INTO topic_known (class_id, src) VALUES (?, ?)');
  for (const t of cat.topics.values()) if (!only || only(t)) ins.run(classId, t.src);
};

// ---------- Erster Stand ----------
// Vorhandene Klasse: genau das, was sie heute hat (eigener Ordner und Verweis-Dateien), wird zu Kreuzen.
function fromLegacy(cls, cat, legacy) {
  ensureColumns(cls, legacy.map((e) => e.folder.split('/')[0]).filter((p) => p && !isTeacherPart(p) && !isExamFolder(p)));
  const cols = new Map(columnsOf(cls.id).map((c) => [nfc(c.folder), c.id]));
  const at = new Map(legacy.map((e) => [e.src, cols.get(nfc(e.folder.split('/')[0])) ?? null]));
  const ins = db.prepare('INSERT OR REPLACE INTO topic_picks (class_id, src, column_id) VALUES (?, ?, ?)');
  for (const t of cat.topics.values()) {
    const sheets = t.files.filter((f) => f.sheet);
    const list = sheets.length ? sheets : t.files.filter((f) => !f.exam);
    const count = new Map();
    for (const f of list) count.set(at.get(f.src) ?? null, (count.get(at.get(f.src) ?? null) || 0) + 1);
    const base = [...count].sort((a, b) => b[1] - a[1] || (a[0] === null) - (b[0] === null))[0]?.[0] ?? null;
    if (base) ins.run(cls.id, t.src, base);
    for (const f of sheets) if ((at.get(f.src) ?? null) !== base) ins.run(cls.id, f.src, at.get(f.src) ?? null);
  }
  const bind = db.prepare('UPDATE sheets SET src = ? WHERE path = ? AND class_id = ? AND src IS NULL');
  for (const e of legacy) bind.run(e.src, e.relPath, cls.id);
}

// Kreuze einer anderen Klasse übernehmen (Vorjahr oder Parallelklasse)
function copyFrom(cls, from) {
  db.prepare('DELETE FROM topic_picks WHERE class_id = ?').run(cls.id);
  db.prepare('DELETE FROM topic_columns WHERE class_id = ?').run(cls.id);
  const map = new Map(columnsOf(from.id).map((c) => [c.id, addColumn(cls.id, c).id]));
  const ins = db.prepare('INSERT INTO topic_picks (class_id, src, column_id) VALUES (?, ?, ?)');
  for (const [src, col] of picksOf(from.id)) ins.run(cls.id, src, col === null ? null : map.get(col));
  db.prepare('DELETE FROM topic_numbers WHERE class_id = ?').run(cls.id);
  db.prepare('INSERT INTO topic_numbers (class_id, src, number) SELECT ?, src, number FROM topic_numbers WHERE class_id = ?').run(cls.id, from.id);
  db.prepare('INSERT OR IGNORE INTO topic_known (class_id, src) SELECT ?, src FROM topic_known WHERE class_id = ?').run(cls.id, from.id);
  db.prepare('INSERT OR IGNORE INTO topic_offered (class_id, fach) SELECT ?, fach FROM topic_offered WHERE class_id = ?').run(cls.id, from.id);
}

// Standard für eine neue Klasse: letzte Klasse gleichen Namens, sonst eine Parallelklasse
function standardFor(cls) {
  const all = db.prepare('SELECT * FROM classes WHERE themen = 1 AND id != ? ORDER BY archived, COALESCE(archived_at, created_at) DESC, id DESC').all(cls.id);
  const name = (c) => norm(c.archived_name || c.name);
  const stem = (n) => /^(.*\d)[a-z]?$/.exec(n)?.[1] || n;
  return all.find((c) => c.archived && name(c) === norm(cls.name)) || all.find((c) => stem(name(c)) === stem(norm(cls.name))) || null;
}

// Vor jedem Abgleich: Klasse einrichten bzw. umbenannte Ordner nachziehen. false = noch kein Stand, Kreuze gelten nicht.
function prepare(cls, cat, legacyFor, log) {
  if (!cls.themen) {
    const fresh = !db.prepare("SELECT 1 FROM sheets WHERE class_id = ? AND kind != 'blank'").get(cls.id);
    const std = fresh ? standardFor(cls) : null;
    const legacy = std ? null : legacyFor(cls);
    if (!std && (legacy.missing.length || !legacy.entries.length)) return false;
    db.transaction(() => {
      if (std) copyFrom(cls, std);
      else {
        fromLegacy(cls, cat, legacy.entries);
        markKnown(cls.id, cat);
      }
      db.prepare('UPDATE classes SET themen = 1 WHERE id = ?').run(cls.id);
    })();
    cls.themen = 1;
    for (const w of legacy?.warnings || []) log('warn', w);
    log('info', std ? `Themen für ${cls.name}: Kreuze von ${std.name} übernommen.` : `Themen für ${cls.name}: bisheriger Stand als Kreuze übernommen.`);
  }
  db.transaction(() => {
    followRenames(cls, cat, log);
    ensureAll(cls, cat);
  })();
  return true;
}

// ---------- Umzug ----------
// Quelle in Kreuzen und Blättern ändern: der Ordner oder das Blatt selbst und alles darunter
function moveSrc(classId, from, to) {
  for (const table of ['topic_picks', 'topic_known', 'topic_numbers', 'sheets']) {
    // Gibt es das Ziel schon als Kreuz, gilt das vorhandene
    db.prepare(`UPDATE OR IGNORE ${table} SET src = ? || substr(src, ?) WHERE class_id = ? AND (src = ? OR substr(src, 1, ?) = ?)`).run(to, from.length + 1, classId, from, from.length + 1, `${from}/`);
    if (table !== 'sheets') db.prepare(`DELETE FROM ${table} WHERE class_id = ? AND (src = ? OR substr(src, 1, ?) = ?)`).run(classId, from, from.length + 1, `${from}/`);
  }
}

// Kapitel heißt anders: Abschnitte, eigene Vokabeln und laufende Aufträge der Klasse behalten ihr Kapitel
function moveFolder(classId, from, to) {
  if (from === to) return;
  for (const { folder } of columnsOf(classId)) {
    const [a, b] = [`${folder}/${from}`, `${folder}/${to}`];
    for (const table of ['sections', 'vocab', 'jobs'])
      db.prepare(`UPDATE OR IGNORE ${table} SET folder = ? || substr(folder, ?) WHERE class_id = ? AND (folder = ? OR substr(folder, 1, ?) = ?)`).run(b, a.length + 1, classId, a, a.length + 1, `${a}/`);
    db.prepare("UPDATE sections SET sort = folder WHERE class_id = ? AND area != 'eigene' AND (folder = ? OR substr(folder, 1, ?) = ?)").run(classId, b, b.length + 1, `${b}/`);
  }
}

// Früher war ein Lernfeld-Ordner im Fach (Computersysteme/LF4 …) selbst das Thema. Sein Kreuz gilt jetzt für die Themen darin.
function splitContainers(cls, cat) {
  for (const src of cat.containers) {
    const pick = db.prepare('SELECT column_id FROM topic_picks WHERE class_id = ? AND src = ?').get(cls.id, src);
    const known = db.prepare('SELECT 1 FROM topic_known WHERE class_id = ? AND src = ?').get(cls.id, src);
    if (!pick && !known) continue;
    for (const t of cat.topics.values()) {
      if (!t.src.startsWith(`${src}/`)) continue;
      if (pick) db.prepare('INSERT OR IGNORE INTO topic_picks (class_id, src, column_id) VALUES (?, ?, ?)').run(cls.id, t.src, pick.column_id);
      if (known) db.prepare('INSERT OR IGNORE INTO topic_known (class_id, src) VALUES (?, ?)').run(cls.id, t.src);
      if (t.name && !cls.archived) moveFolder(cls.id, `${t.under}/${t.name}`, t.name);
    }
    for (const table of ['topic_picks', 'topic_known', 'topic_numbers']) db.prepare(`DELETE FROM ${table} WHERE class_id = ? AND src = ?`).run(cls.id, src);
  }
}

// „_Umzug.txt“ ganz oben im Material: je Zeile „alter Pfad -> neuer Pfad“ (Ordner oder Datei).
// Die Datei bleibt liegen: Sie gilt auch für Klassen, die Kreuze aus dem Vorjahr übernehmen.
function readMoves(log) {
  let text;
  try {
    text = fs.readFileSync(path.join(cfg.MATERIAL_DIR, '_Umzug.txt'), 'utf8');
  } catch {
    return [];
  }
  const clean = (s) => verweis.withoutExtra(nfc(s).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''));
  const out = [];
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s*(?:->|→)\s*/).map(clean);
    if (parts.length !== 2 || !parts[0] || !parts[1]) log('warn', `_Umzug.txt: Zeile nicht verstanden: „${line}“ (erlaubt: alter Pfad -> neuer Pfad)`);
    else if (parts[0] !== parts[1]) out.push(parts);
  }
  return out;
}

// Vor jedem Abgleich, auch für archivierte Klassen. Eine Quelle zieht nur um, wenn es sie am alten Ort nicht mehr
// und am neuen Ort wirklich gibt. Mehrere Umzüge nacheinander: die Zeilen gelten von oben nach unten.
// Ergebnis: der Katalog, neu gelesen, wenn hochgeladene Dateien ihrem Ordner gefolgt sind.
function applyMoves(cat, log) {
  const moves = readMoves(log);
  const target = (src) => moves.reduce((s, [a, b]) => (s === a ? b : s.startsWith(`${a}/`) ? b + s.slice(a.length) : s), src);
  if (require('./upload').nachziehen(cat, target, log)) cat = catalog(true);
  for (const cls of db.prepare('SELECT * FROM classes').all()) db.transaction(() => splitContainers(cls, cat))();
  if (!moves.length) return cat;
  const exists = (src) => cat.topics.has(src) || cat.sources.has(src);
  const used = db.prepare('SELECT src FROM topic_picks WHERE class_id = ? UNION SELECT src FROM topic_known WHERE class_id = ? UNION SELECT src FROM topic_numbers WHERE class_id = ? UNION SELECT src FROM sheets WHERE class_id = ? AND src IS NOT NULL');
  for (const cls of db.prepare('SELECT * FROM classes').all()) {
    let n = 0;
    db.transaction(() => {
      for (const { src } of used.all(cls.id, cls.id, cls.id, cls.id)) {
        const to = target(src);
        if (to === src || exists(src) || !exists(to)) continue;
        // Nur diese Quelle, nicht alles darunter: einzelne Dateien können woanders liegen
        for (const table of ['topic_picks', 'topic_known', 'topic_numbers', 'sheets']) {
          db.prepare(`UPDATE OR IGNORE ${table} SET src = ? WHERE class_id = ? AND src = ?`).run(to, cls.id, src);
          if (table !== 'sheets') db.prepare(`DELETE FROM ${table} WHERE class_id = ? AND src = ?`).run(cls.id, src);
        }
        const [a, b] = [src, to].map((s) => s.split('/').pop());
        if (!cls.archived && cat.topics.has(to) && a !== '.' && b !== '.') moveFolder(cls.id, a, b);
        n++;
      }
    })();
    if (n) log('info', `Umzug für ${cls.name}: ${n} Einträge auf die neuen Ordner umgestellt.`);
  }
  return cat;
}

// Ordner im Material umbenannt: Kreuz und Blätter mitnehmen, wenn genau ein neues Thema passt
function followRenames(cls, cat, log) {
  const picks = picksOf(cls.id);
  const known = new Set(db.prepare('SELECT src FROM topic_known WHERE class_id = ?').all(cls.id).map((r) => r.src));
  const gone = [...known].filter((src) => !cat.topics.has(src));
  const fresh = [...cat.topics.values()].filter((t) => !known.has(t.src) && !picks.has(t.src) && t.name && t.files.some((f) => !f.upload)); // im Browser angelegte Themen sind keine umbenannten Ordner
  const taken = new Set();
  for (const src of gone) {
    const parts = src.split('/');
    const [name, dir, group] = [parts.pop(), parts[0], parts.slice(1).join('/')];
    if (name === '.') continue;
    const no = verweis.numberOf(name);
    const hits = fresh.filter((t) => !taken.has(t.src) && nfc(t.dir) === dir && (nfc(t.name) === name || (nfc([t.lf, t.under].filter(Boolean).join('/')) === group && no && verweis.numberOf(t.name) === no)));
    if (hits.length !== 1) continue;
    const to = hits[0].src;
    taken.add(to);
    moveSrc(cls.id, src, to);
    moveFolder(cls.id, name, to.split('/').pop());
    log('info', `Themen für ${cls.name}: „${src}“ heißt jetzt „${to}“.`);
  }
}

// Blatt zur Quelle finden und seinen Pfad anpassen (anderes Lernfeld). Ergebnis: der gültige Pfad.
function bindPath(cls, src, relPath) {
  const byPath = db.prepare('SELECT id, class_id, src, removed FROM sheets WHERE path = ?');
  const mine = db.prepare('SELECT id, path FROM sheets WHERE class_id = ? AND src = ? ORDER BY removed = 1, id').get(cls.id, src);
  const holder = byPath.get(relPath);
  if (!mine) {
    if (!holder) return relPath;
    // Blatt von früher (ohne Quelle), oder seine Datei gibt es nicht mehr und diese tritt an ihre Stelle
    if (holder.class_id === cls.id && (!holder.src || !catalog().sources.has(holder.src))) {
      db.prepare('UPDATE sheets SET src = ? WHERE id = ?').run(src, holder.id);
      return relPath;
    }
  } else {
    if (mine.path === relPath) return relPath;
    if (holder && mine.path.startsWith(`${relPath} → `)) return mine.path;
  }
  let target = relPath;
  for (let i = 2; byPath.get(target); i++) target = `${relPath} → ${i}`;
  if (mine) db.prepare('UPDATE sheets SET path = ? WHERE id = ?').run(target, mine.id);
  return target;
}

// ---------- Änderungen ----------
// changes: { src: Spalten-id | null (weglassen) | 'erben' (wie das Thema) }
function withChanges(cls, cat, changes) {
  const picks = picksOf(cls.id);
  const cols = new Set(columnsOf(cls.id).map((c) => c.id));
  const files = new Set([...cat.topics.values()].flatMap((t) => t.files.filter((f) => f.sheet).map((f) => f.src)));
  for (const [raw, v] of Object.entries(changes && typeof changes === 'object' ? changes : {})) {
    const src = nfc(raw);
    if (!cat.topics.has(src) && !files.has(src)) throw new Error('Das Material hat sich geändert. Bitte die Seite neu laden.');
    if (v === 'erben') picks.delete(src);
    else if (v === null) picks.set(src, null);
    else if (cols.has(v)) picks.set(src, v);
    else throw new Error('Diese Spalte gibt es nicht mehr. Bitte die Seite neu laden.');
  }
  return picks;
}

function diff(cls, cat, picks, numbers = numbersOf(cls.id)) {
  const before = picksOf(cls.id);
  const was = numbersOf(cls.id);
  const students = db.prepare("SELECT COUNT(*) n FROM memberships WHERE class_id = ? AND role = 'student'").get(cls.id).n;
  const worked = db.prepare(`SELECT DISTINCT c.student_id id FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ? AND s.src = ? AND ${workedSql('c')}`);
  const { displayTitle } = require('./sync');
  const titles = new Map(columnsOf(cls.id).map((c) => [c.id, c.title]));
  const out = [];
  for (const t of cat.topics.values()) {
    const a = resolveTopic(t, before);
    const b = resolveTopic(t, picks);
    const hit = { dazu: [], weg: [], wechsel: [] };
    for (const f of t.files) {
      const x = a.get(f) ?? null;
      const y = b.get(f) ?? null;
      if (x !== y) hit[x === null ? 'dazu' : y === null ? 'weg' : 'wechsel'].push([f, y]);
    }
    for (const [art, list] of Object.entries(hit)) {
      if (!list.length) continue;
      const ids = new Set(list.flatMap(([f]) => worked.all(cls.id, f.src).map((r) => r.id)));
      out.push({ art, thema: t.name ? displayTitle(t.name) : `${displayTitle(t.lf)}, ohne Kapitel`, blaetter: list.filter(([f]) => f.sheet).length, nach: art === 'weg' ? null : titles.get(list[0][1]), bearbeitet: ids.size });
    }
  }
  // Nummern: geänderte Einträge, und Themen im selben Lernfeld mit gleicher Nummer
  const clean = (name) => displayTitle(verweis.renumber(name, () => ' ')).trim();
  const taken = new Map();
  for (const t of cat.topics.values()) {
    const [vorher, jetzt] = [labeler(t, was), labeler(t, numbers)];
    for (const [src, no, name, f] of [...t.folders.map((d) => [d.src, d.no, d.name]), ...t.files.filter((f) => f.sheet).map((f) => [f.src, f.number, f.file.replace(/\.[^.]+$/, ''), f])])
      if (was.get(src) !== numbers.get(src)) out.push({ art: 'nummer', thema: clean(name), von: f ? verweis.numberOf(vorher(f).file) : was.get(src) || no, nach: numbers.get(src) || (f ? verweis.numberOf(jetzt(f).file) : no) });
    const no = t.name && (numbers.get(t.src) || verweis.numberOf(t.name));
    if (no && titles.has(picks.get(t.src))) (taken.get(`${picks.get(t.src)}|${no}`) || taken.set(`${picks.get(t.src)}|${no}`, []).get(`${picks.get(t.src)}|${no}`)).push(clean(t.name));
  }
  const doppelt = [...taken].filter(([, l]) => l.length > 1).map(([k, l]) => ({ nummer: k.split('|')[1], themen: l }));
  return { students, aenderungen: out, doppelt };
}

// Fächer im Material, die zur Klasse gehören: eigener Klassenordner oder schon ein Kreuz darin
function ownGroups(cls, cat, picks = picksOf(cls.id)) {
  const own = ownDirs(cls);
  const out = new Set();
  for (const t of cat.topics.values()) if (own.includes(t.dir) || picks.get(t.src) || t.files.some((f) => f.sheet && picks.get(f.src))) out.add(`${t.dir}/${t.lf}`);
  return out;
}

// … davon die, um die sich der Benutzer kümmert: Leitungen alle, Lehrkräfte die mit einem Kreuz im eigenen Fach
function groupsFor(user, cls, cat, picks = picksOf(cls.id)) {
  const mine = rollen.ownColumns(user, cls.id);
  if (!mine) return ownGroups(cls, cat, picks);
  const out = new Set();
  for (const t of cat.topics.values()) if (mine.has(picks.get(t.src)) || t.files.some((f) => f.sheet && mine.has(picks.get(f.src)))) out.add(`${t.dir}/${t.lf}`);
  return out;
}

// Lehrkräfte ändern nur Kreuze in ihrem Fach: Vorher und nachher darf kein fremdes Fach betroffen sein
function foreignChange(cat, before, after, mine) {
  const ok = (id) => id === null || mine.has(id);
  for (const t of cat.topics.values()) {
    const x = before.get(t.src) ?? null;
    const y = after.get(t.src) ?? null;
    if (x !== y && !(ok(x) && ok(y))) return true;
    const a = resolveTopic(t, before);
    const b = resolveTopic(t, after);
    for (const f of t.files) if ((a.get(f) ?? null) !== (b.get(f) ?? null) && !(ok(a.get(f) ?? null) && ok(b.get(f) ?? null))) return true;
  }
  return false;
}

// Eine Nummer am Thema oder Ordner gilt für alle seine Blätter: Dann müssen auch alle angekreuzten zum eigenen Fach gehören
function foreignNumber(cat, picks, before, after, mine) {
  for (const t of cat.topics.values()) {
    const cols = resolveTopic(t, picks);
    const ok = (id) => id != null && mine.has(id);
    for (const d of t.folders) {
      const in$ = [...cols].filter(([f]) => inside(f.rest, d.rel)).map(([, id]) => id);
      if (before.get(d.src) !== after.get(d.src) && !(in$.some(ok) && in$.every((id) => id == null || mine.has(id)))) return true;
    }
    for (const f of t.files) if (f.sheet && before.get(f.src) !== after.get(f.src) && !ok(cols.get(f))) return true;
  }
  return false;
}

// Neue Themen in den Fächern der Klasse, die noch auf ein Kreuz warten
function waiting(cls, user) {
  if (!inUse(cls) || !cls.themen) return 0;
  const cat = catalog();
  const own = groupsFor(user, cls, cat);
  const known = new Set(db.prepare('SELECT src FROM topic_known WHERE class_id = ?').all(cls.id).map((r) => r.src));
  return [...cat.topics.values()].filter((t) => own.has(`${t.dir}/${t.lf}`) && !known.has(t.src)).length;
}

// Welche Bereiche stehen in der Tabelle? Der Fachbereich der Klasse, die allgemeinbildenden Fächer und ihr eigener
// Klassenordner. Ohne Fachbereich, oder wenn kein Ordner so heißt wie er: alles.
// Vorgegebene Fachbereiche gelten auch, solange ihr Ordner noch leer ist (Pflege sieht dann nur Allgemeinbildendes).
function shownDirs(cls, cat) {
  const dep = db.prepare('SELECT name FROM departments WHERE id = ?').get(cls.department_id ?? -1)?.name;
  const inUse = (names) => [...cat.subjects.values()].some((s) => names.some((n) => fachKey(s.dir) === fachKey(n)));
  const fixed = rollen.FACHBEREICHE;
  if (!dep || !(inUse([dep]) || (fixed.includes(dep) && inUse(fixed)))) return () => true;
  const own = ownDirs(cls);
  return (dir) => fachKey(dir) === fachKey(dep) || isGeneral(dir) || own.includes(dir);
}

// ---------- Hochladen (upload.js) ----------
// Fächer im Material, in die der Benutzer über diese Klasse hochladen darf: Leitungen alle aus der Tabelle, Lehrkräfte die
// mit einem eigenen Kreuz und die, die wie ihr Fach heißen (dann auch ohne Kreuz)
function uploadGroups(user, cls, cat) {
  const mine = rollen.ownColumns(user, cls.id);
  const shown = shownDirs(cls, cat);
  const alle = [...cat.subjects.values()].filter((s) => shown(s.dir));
  const out = new Set(mine ? groupsFor(user, cls, cat) : ownGroups(cls, cat));
  const { displayTitle } = require('./sync');
  const names = mine && new Set(columnsOf(cls.id).filter((c) => mine.has(c.id)).flatMap((c) => [c.fach, c.title]).filter(Boolean).map(fachKey));
  for (const s of alle) if (!mine || names.has(fachKey(displayTitle(nfc(s.lf))))) out.add(`${s.dir}/${s.lf}`);
  return out;
}
// Welche laufenden Klassen bekommen das Thema oder die Datei, und in welcher Spalte? → [{ cls, col }]
function receivers(cat, src, classes = db.prepare('SELECT * FROM classes WHERE themen = 1 AND archived = 0 ORDER BY name COLLATE NOCASE').all().map((cls) => ({ cls, picks: picksOf(cls.id) }))) {
  const t = cat.topics.get(src) || topicOf(cat, src);
  const out = [];
  for (const { cls, picks } of t ? classes : []) {
    const f = t.src === src ? null : t.files.find((x) => x.src === src);
    const col = f ? resolveTopic(t, picks).get(f) : t.src === src ? picks.get(src) : null;
    if (col != null && inUse(cls)) out.push({ cls, col });
  }
  return out;
}

function view(cls, user) {
  const cat = catalog();
  db.transaction(() => {
    splitContainers(cls, cat);
    if (!cls.archived) ensureAll(cls, cat);
  })();
  const { displayTitle, isDownload } = require('./sync');
  const picks = picksOf(cls.id);
  const own = groupsFor(user, cls, cat, picks);
  const numbers = numbersOf(cls.id);
  const mine = rollen.ownColumns(user, cls.id);
  const known = new Set(db.prepare('SELECT src FROM topic_known WHERE class_id = ?').all(cls.id).map((r) => r.src));
  const shown = shownDirs(cls, cat);
  const upload = require('./upload');
  const hoch = cls.archived ? new Set() : uploadGroups(user, cls, cat);
  const classes = hoch.size ? db.prepare('SELECT * FROM classes WHERE themen = 1 AND archived = 0 ORDER BY name COLLATE NOCASE').all().map((c) => ({ cls: c, picks: picksOf(c.id) })) : [];
  const worked = db.prepare(`SELECT COUNT(DISTINCT c.student_id) FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.src = ? AND s.removed = 0 AND ${workedSql('c')}`).pluck();
  const uploadInfo = (t, u) => hoch.has(`${t.dir}/${t.lf}`) && u ? { id: u.id, name: u.src.split('/').pop(), von: u.von, am: u.at, bytes: u.bytes, lehrer: u.src.split('/').some(isTeacherPart), verdeckt: cat.verdeckt.has(u.src), fehlt: !fs.existsSync(upload.ort(u)), darf: upload.darfAendern(user, u, receivers(cat, u.src, classes)), bearbeitet: worked.get(u.src) } : null;
  const pakete = new Set(db.prepare("SELECT DISTINCT src FROM sheets WHERE kind = 'webapp' AND src LIKE '%.zip'").pluck().all()); // SCORM-Pakete aus LearningApps sind Seiten
  const weitere = new Map(); // Lösungen, Dateien für Lehrkräfte und verdeckte Dateien haben keine eigene Zeile mit Kreuz
  for (const u of cat.uploads.values()) {
    const t = topicOf(cat, u.src);
    if (t && !t.files.some((f) => f.sheet && f.src === u.src && f.upload)) weitere.set(t.src, [...(weitere.get(t.src) || []), u]);
  }
  const groups = new Map();
  const group1 = ({ dir, lf }) => {
    const key = `${dir}/${lf}`;
    if (!groups.has(key)) groups.set(key, { key, dir, own: own.has(key), hoch: hoch.has(key), allgemein: isGeneral(dir), title: displayTitle(lf), sort: lf, topics: [] });
    return groups.get(key);
  };
  for (const s of cat.subjects.values()) if (isGeneral(s.dir) || (hoch.has(`${s.dir}/${s.lf}`) && shown(s.dir))) group1(s); // auch ohne Themen
  for (const t of cat.topics.values()) {
    // Anderer Fachbereich: nur, was schon angekreuzt ist (damit es sich abwählen lässt)
    if (!shown(t.dir) && !picks.get(t.src) && !t.files.some((f) => f.sheet && picks.get(f.src))) continue;
    group1(t).topics.push({
      src: t.src,
      title: t.name ? displayTitle(t.name) : 'Ohne Kapitel',
      sort: [t.under, t.name].filter(Boolean).join('/'),
      unter: t.under ? displayTitle(t.under) : '',
      benannt: !!t.name,
      neu: !!cls.themen && !known.has(t.src),
      pick: picks.get(t.src) ?? null,
      // Hochladen: wer ein neues Blatt sofort bekommt (eigene Klassen) und wer erst nach einem Kreuz
      hoch: hoch.has(`${t.dir}/${t.lf}`) ? receivers(cat, t.src, classes).reduce((o, r) => { o[upload.meineSpalte(user, r.cls.id, r.col) ? 'sofort' : 'spaeter'].push(r.cls.name); return o; }, { sofort: [], spaeter: [] }) : null,
      weitere: (weitere.get(t.src) || []).map((u) => uploadInfo(t, u)).filter(Boolean),
      no: verweis.numberOf(t.name),
      basis: t.folders[0]?.basis || null,
      nummer: numbers.get(t.src) || null,
      ordner: t.folders.slice(1).filter((d) => t.files.some((f) => f.sheet && inside(f.rest, d.rel))).map((d) => ({ src: d.src, title: displayTitle(d.name), no: d.no, basis: d.basis, nummer: numbers.get(d.src) || null, in: t.folders.filter((x) => x !== d && inside(d.rel, x.rel)).map((x) => x.src) })),
      files: t.files
        .filter((f) => f.sheet)
        .sort((a, b) => collator.compare(a.file, b.file))
        .map((f) => ({ src: f.src, title: displayTitle(f.file.replace(/\.[^.]+$/, '')), download: isDownload(f.folder, f.file) && !pakete.has(f.src), upload: uploadInfo(t, f.upload), no: f.number, nummer: numbers.get(f.src) || null, in: t.folders.filter((d) => inside(f.rest, d.rel)).map((d) => d.src), pick: picks.has(f.src) ? picks.get(f.src) : 'erben' })),
    });
  }
  const list = [...groups.values()].sort((a, b) => a.allgemein - b.allgemein || b.own - a.own || collator.compare(a.dir, b.dir) || collator.compare(a.sort, b.sort));
  for (const g of list) g.topics.sort((a, b) => collator.compare(a.sort, b.sort));
  const used = new Set([...picks.values()]);
  const cols0 = columnsOf(cls.id);
  const cols = [...cols0];
  const group = (c) => (c.fach ? `f:${c.fach}` : `i:${c.id}`);
  return {
    // Lernfelder mit gleicher Überschrift stehen nebeneinander
    columns: cols.sort((a, b) => cols0.findIndex((c) => group(c) === group(a)) - cols0.findIndex((c) => group(c) === group(b)) || a.sort - b.sort).map((c) => ({ id: c.id, fach: c.fach, title: c.title, folder: c.folder, custom: !!c.custom, used: used.has(c.id), eigen: !mine || mine.has(c.id) })),
    groups: list,
  };
}

function register(api) {
  const load = (req, res, { write = true, lead = false } = {}) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    if (!cls || !auth.teachesClass(req.user, cls.id)) return void bad(res, 404, 'Klasse nicht gefunden.');
    if (staff.isStaffName(cls.name)) return void bad(res, 400, 'Die Lehrerklasse hat keine Themen-Tabelle.');
    if (write && cls.archived) return void bad(res, 409, 'Die Klasse ist im Archiv – nur lesen.');
    if (lead && !auth.leadsClass(req.user, cls.id)) return void bad(res, 403, 'Fächer und Lernfelder legt die Klassenleitung an.');
    return cls;
  };
  const columnInput = (req, cls, self = null) => {
    const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const title = clean(req.body?.title);
    const folder = folderFor(title);
    if (!title) throw new Error('Bitte einen Namen angeben.');
    if (/^[._]/.test(folder) || isTeacherPart(folder) || isExamFolder(folder) || /^(downloads?|dateien)$/i.test(folder)) throw new Error('Dieser Name ist im Material schon anders belegt. Bitte einen anderen wählen.');
    if (columnsOf(cls.id).some((c) => c.id !== self && (norm(c.folder) === norm(folder) || norm(c.title) === norm(title)))) throw new Error('Diese Spalte gibt es schon.');
    return { title, folder, fach: clean(req.body?.fach) };
  };

  api.get('/classes/:id/themen', auth.requireTeacher, (req, res) => {
    const cls = load(req, res, { write: false });
    if (!cls) return;
    const others = db
      .prepare('SELECT * FROM classes WHERE themen = 1 AND id != ? ORDER BY archived, name COLLATE NOCASE')
      .all(cls.id)
      .filter((c) => auth.leadsClass(req.user, cls.id) && auth.leadsClass(req.user, c.id))
      .map((c) => ({ id: c.id, name: c.name }));
    res.json({ ...view(cls, req.user), others, readOnly: !!cls.archived, leitung: auth.leadsClass(req.user, cls.id) });
  });

  api.post('/classes/:id/themen/vorschau', auth.requireTeacher, (req, res) => {
    const cls = load(req, res);
    if (!cls) return;
    try {
      res.json(diff(cls, catalog(), withChanges(cls, catalog(), req.body?.changes), withNumbers(cls, catalog(), req.body?.nummern)));
    } catch (e) {
      bad(res, 409, e.message);
    }
  });

  api.put('/classes/:id/themen', auth.requireTeacher, async (req, res) => {
    const cls = load(req, res);
    if (!cls) return;
    try {
      const picks = withChanges(cls, catalog(), req.body?.changes);
      const mine = rollen.ownColumns(req.user, cls.id);
      if (mine && foreignChange(catalog(), picksOf(cls.id), picks, mine)) return bad(res, 403, 'Du kannst nur Themen in deinem Fach ankreuzen.');
      const numbers = withNumbers(cls, catalog(), req.body?.nummern);
      if (mine && foreignNumber(catalog(), picks, numbersOf(cls.id), numbers, mine)) return bad(res, 403, 'Du kannst nur Nummern in deinem Fach ändern.');
      const groups = mine && groupsFor(req.user, cls, catalog());
      db.transaction(() => {
        db.prepare('DELETE FROM topic_picks WHERE class_id = ?').run(cls.id);
        const ins = db.prepare('INSERT INTO topic_picks (class_id, src, column_id) VALUES (?, ?, ?)');
        for (const [src, col] of picks) ins.run(cls.id, src, col);
        db.prepare('DELETE FROM topic_numbers WHERE class_id = ?').run(cls.id);
        for (const [src, no] of numbers) db.prepare('INSERT INTO topic_numbers (class_id, src, number) VALUES (?, ?, ?)').run(cls.id, src, no);
        // Lehrkräfte haben nur die Themen ihrer Fächer gesehen und die, die sie geändert haben
        markKnown(cls.id, catalog(), mine && ((t) => groups.has(`${t.dir}/${t.lf}`) || t.src in (req.body?.changes || {})));
        db.prepare('UPDATE classes SET themen = 1 WHERE id = ?').run(cls.id);
      })();
    } catch (e) {
      return bad(res, 409, e.message);
    }
    // Verteilen kann dauern (neue PowerPoint-Dateien werden umgewandelt): nach 20 s antworten, der Abgleich läuft weiter
    const run = require('./sync').syncAgain().then((r) => ({ fertig: true, fehler: r.fehler }), () => ({ fertig: true, fehler: 1 }));
    let timer;
    const r = await Promise.race([run, new Promise((ok) => (timer = setTimeout(ok, 20e3, { fertig: false, fehler: 0 })))]);
    clearTimeout(timer);
    res.json({ ok: true, ...r });
  });

  api.post('/classes/:id/themen/spalten', auth.requireTeacher, (req, res) => {
    const cls = load(req, res, { lead: true });
    if (!cls) return;
    try {
      ensureAll(cls, catalog());
      res.json({ id: addColumn(cls.id, { ...columnInput(req, cls), custom: 1 }).id });
    } catch (e) {
      bad(res, 400, e.message);
    }
  });

  api.put('/classes/:id/themen/spalten/:col', auth.requireTeacher, (req, res) => {
    const cls = load(req, res, { lead: true });
    if (!cls) return;
    const col = db.prepare('SELECT * FROM topic_columns WHERE id = ? AND class_id = ?').get(Number(req.params.col), cls.id);
    if (!col) return bad(res, 404, 'Spalte nicht gefunden.');
    try {
      const v = columnInput(req, cls, col.id);
      // Spalten aus dem Material behalten ihren Ordner, sonst stimmt er nicht mehr mit dem Repo überein
      db.prepare('UPDATE topic_columns SET title = ?, fach = ?, folder = ? WHERE id = ?').run(v.title, v.fach, col.custom ? v.folder : col.folder, col.id);
      rollen.renameFach(cls.id, col.fach || col.title, v.fach || v.title);
      if (col.custom) rollen.renameLernfeld(cls.id, col.folder, v.folder);
      if (v.title !== col.title || (col.custom && v.folder !== col.folder)) require('./sync').syncAgain().catch(() => {});
      res.json({ ok: true });
    } catch (e) {
      bad(res, 400, e.message);
    }
  });

  api.delete('/classes/:id/themen/spalten/:col', auth.requireTeacher, (req, res) => {
    const cls = load(req, res, { lead: true });
    if (!cls) return;
    const col = db.prepare('SELECT * FROM topic_columns WHERE id = ? AND class_id = ?').get(Number(req.params.col), cls.id);
    if (!col) return bad(res, 404, 'Spalte nicht gefunden.');
    if (!col.custom) return bad(res, 409, 'Diese Spalte kommt aus einem Ordner im Material.');
    if (db.prepare('SELECT 1 FROM topic_picks WHERE column_id = ?').get(col.id)) return bad(res, 409, 'In dieser Spalte sind noch Themen angekreuzt.');
    db.prepare('DELETE FROM topic_columns WHERE id = ?').run(col.id);
    res.json({ ok: true });
  });
}

// Spalten der Klasse anlegen, falls noch keine da sind (für die Auswahl der Fächer)
function ensureFor(cls) {
  if (inUse(cls)) db.transaction(() => ensureAll(cls, catalog()))();
}

module.exports = { register, view, subjectsOf, ensureFor, catalog, plan, prepare, applyMoves, bindPath, inUse, waiting, fits, workedSql, countsSql, topicOf, uploadGroups, receivers };
