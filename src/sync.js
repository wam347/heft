// Abgleich mit dem Material-Repo: git pull, Dateien umwandeln, an Schüler verteilen.
//
// Ordnerkonvention im Repo:
//   <Klasse>/<Abschnitt>/<Datei>       z. B. TAI11/01_LF2 Betriebssysteme/03_Dateisysteme.pptx
//   <Klasse>/_Lehrer/<Datei>           nur für Lehrkräfte sichtbar
//   <Klasse>/<Abschnitt>/_Zusatz/       Lernkarten, Vokabeln, Aufträge; zählt wie <Klasse>/<Abschnitt>
//   <Bereich>/<Fach>/<Thema>/<Datei>   gleich aufgebaut, für alle Klassen (Kreuze, siehe themen.js); _Umzug.txt: verschobene Ordner
//   <Bereich>/<Fach>/00_Prüfungen/     Prüfungen des Fachs, für Klassen mit einem Kreuz im Fach
//   00_Lehrer/, <Bereich>/00_Lehrer/, <Bereich>/<Fach>/00_Lehrer/   Lehrerklasse
//   <Klasse>/<Abschnitt>/_Verweis.txt  holt die Dateien eines anderen Ordners dazu (siehe verweis.js)
// Führende Nummern ("01_", "03 - ") bestimmen die Reihenfolge und werden im Titel ausgeblendet.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { PDFDocument } = require('pdf-lib');
const jobs = require('./auftrag');
const verweis = require('./verweis');
const { listDir } = verweis;
const db = require('./db');
const themen = require('./themen');
const { extractSolutions, placeFieldsFromPdf } = require('./pptx');
const { extractHtmlSheet, placeHtmlFields } = require('./html');
const uebung = require('./uebung');
const cfg = require('./config');

const PDF_EXT = ['.pdf'];
const OFFICE_EXT = ['.pptx', '.ppt', '.docx', '.doc', '.odt', '.odp', '.xlsx', '.ods'];
const WEBAPP_EXT = ['.webapp'];
const H5P_EXT = ['.h5p'];
const HTML_EXT = ['.html', '.htm'];
// "…_Lösung.pdf", "Lösungen.docx" usw.: nur für Lehrkräfte (kommt automatisch in den Lehrerbereich)
const isSolutionFile = (file) => /(^|[\s_.-])l(ö|oe|o)sung(en)?$/i.test(path.basename(file.normalize('NFC'), path.extname(file)).trim());
// Alle anderen Dateien (z. B. .pkt, .zip, .py) werden zum Download angeboten, ebenso alles in einem Ordner „Downloads“.
const IGNORE_FILES = /^(\.|~\$|thumbs\.db$|desktop\.ini$|readme(\.md|\.txt)?$)/i;
const MAX_DOWNLOAD = 200 * 1024 * 1024;
const isDownloadFolder = (folder) => folder.split('/').some((p) => /^(downloads?|dateien)$/i.test(stripNumber(p).trim()));

// Zugangsdaten in Adressen (https://TOKEN@github.com/…) nie anzeigen oder speichern
const hideSecrets = (s) => String(s).replace(/(https?:\/\/)[^@\s/]+@/gi, '$1***@').replace(/github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9]{20,}/g, '***');

function log(level, message) {
  message = hideSecrets(message);
  console.log(`[sync] ${level}: ${message}`);
  db.prepare('INSERT INTO sync_log (level, message) VALUES (?, ?)').run(level, message);
  db.prepare('DELETE FROM sync_log WHERE id NOT IN (SELECT id FROM sync_log ORDER BY id DESC LIMIT 300)').run();
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    // GIT_TERMINAL_PROMPT=0: nie nach einem Passwort fragen, sondern sofort mit Fehler abbrechen
    execFile(cmd, args, { timeout: 120e3, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, ...opts }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout.trim());
    });
  });
}

function stripNumber(name) {
  // "01_", "2.4.3_", "03 - " vorne weg; "_LSG"/"_Lösung" hinten weg; Unterstriche zu Leerzeichen
  return (
    name
      .replace(/^\d+(?:\.\d+)*\s*[_\-.]?\s*/, '')
      .replace(/[_\s-]+(LSG|L(ö|oe)sung(en)?)$/i, '')
      .replace(/_/g, ' ')
      .trim() || name
  );
}

// Unterordner beliebig tief ("LF2 IT-Technik/01 Hardware"); Lehrerbereich, wenn ein Teil mit _Lehrer beginnt
function isTeacherFolder(folder) {
  return folder.split('/').some(verweis.isTeacherPart);
}

// Anzeigename: reine Ordnungsnummern ("01_", "02 ") weg, Kapitelnummern wie "2.4" oder "2.4.3_" bleiben stehen
function displayTitle(name) {
  // „_“ vorne (nicht in der Übersicht) und „TAI11_LF3_“ (gilt nicht für jede Klasse) gehören nicht zum Titel
  name = String(name).replace(/^_+/, '').replace(/^[A-Z]{2,4}\d{2}[a-z]?_LF\d+_(?:\d+M_)?(?=.)/i, '');
  const m = /^(\d+(?:\.\d+)+(?:[a-z](?![\p{L}\d]))?)[\s_.-]*(.*)$/u.exec(name);
  if (m) return `${m[1]} ${stripNumber(m[2] || '') || ''}`.trim();
  return stripNumber(name);
}
const folderTitle = displayTitle;

// head: Name des Lernfelds in dieser Klasse (Spalte im Reiter „Themen“), sonst der oberste Ordner
function sectionTitle(folder, head = null) {
  if (folder === '') return 'Allgemein';
  if (isTeacherFolder(folder)) {
    const own = head && !verweis.isTeacherPart(folder.split('/')[0]);
    const rest = folder.split('/').filter((p) => !verweis.isTeacherPart(p)).map((p, i) => (own && i === 0 ? head : folderTitle(p)));
    return ['Lehrerbereich', ...rest].join(' › ');
  }
  return folder.split('/').map((p, i) => (head && i === 0 ? head : folderTitle(p))).join(' › ');
}

// Token ohne Benutzernamen (https://TOKEN@github.com/…) → https://x-access-token:TOKEN@github.com/…
function repoUrl() {
  return cfg.MATERIAL_REPO_URL.replace(/^(https?:\/\/)([^:@/]+)@/i, (m, proto, user) =>
    /^(github_pat_|gh[pousr]_)/.test(user) ? `${proto}x-access-token:${user}@` : m
  );
}

async function updateRepo() {
  if (!cfg.MATERIAL_REPO_URL) return null;
  const url = repoUrl();
  const gitDir = path.join(cfg.MATERIAL_DIR, '.git');
  if (!fs.existsSync(gitDir)) {
    fs.mkdirSync(path.dirname(cfg.MATERIAL_DIR), { recursive: true });
    if (fs.existsSync(cfg.MATERIAL_DIR) && fs.readdirSync(cfg.MATERIAL_DIR).length) {
      throw new Error(`Ordner ${cfg.MATERIAL_DIR} ist nicht leer und kein git-Repo.`);
    }
    await run('git', ['clone', '--depth', '1', '-b', cfg.MATERIAL_BRANCH, url, cfg.MATERIAL_DIR]);
  } else {
    // Adresse jedes Mal setzen: ein neuer Token in MATERIAL_REPO_URL gilt damit sofort
    await run('git', ['-C', cfg.MATERIAL_DIR, 'remote', 'set-url', 'origin', url]);
    await run('git', ['-C', cfg.MATERIAL_DIR, 'fetch', '--depth', '1', 'origin', cfg.MATERIAL_BRANCH]);
    await run('git', ['-C', cfg.MATERIAL_DIR, 'reset', '--hard', `origin/${cfg.MATERIAL_BRANCH}`]);
  }
  return run('git', ['-C', cfg.MATERIAL_DIR, 'rev-parse', '--short', 'HEAD']);
}

async function currentCommit() {
  if (!fs.existsSync(path.join(cfg.MATERIAL_DIR, '.git'))) return null;
  try {
    return await run('git', ['-C', cfg.MATERIAL_DIR, 'rev-parse', '--short', 'HEAD']);
  } catch {
    return null;
  }
}

// „_“ vorne = nicht ins Lernportfolio (Ordner und Dateien), außer dem Lehrerbereich „_Lehrer“ und dem Ordner „_Zusatz“.
// Ausnahme „_Lernkarten …“: der Stapel kommt in den Reiter Lernkarten, steht aber nicht in der Übersicht.
const isExtraFile = (name) => jobs.isJobFile(name) || require('./cards').isCardFile(name) || require('./vocab').isVocabFile(name);
const wantFile = (d) => !d.name.startsWith('_') || (d.isDirectory() ? /^_lehrer/i.test(d.name) || verweis.isExtraDir(d.name) : isExtraFile(d.name));
// Steht die Datei als eigenes Blatt (oder Download) in der Übersicht?
const isSheetFile = (file) => !file.startsWith('_') && !IGNORE_FILES.test(file) && !isSolutionFile(file) && !isExtraFile(file);
function isDownload(folder, file) {
  const ext = path.extname(file).toLowerCase();
  if (require('./cards').isCardFile(file) || require('./vocab').isVocabFile(file)) return false;
  return (isDownloadFolder(folder) && !WEBAPP_EXT.includes(ext)) || ![...PDF_EXT, ...OFFICE_EXT, ...WEBAPP_EXT, ...H5P_EXT, ...HTML_EXT].includes(ext);
}

async function convertToPdf(file, buf) {
  const ext = path.extname(file).toLowerCase();
  if (PDF_EXT.includes(ext)) return buf;
  if (!cfg.GOTENBERG_URL) throw new Error('GOTENBERG_URL fehlt – Office-Dateien können nicht umgewandelt werden.');
  const form = new FormData();
  form.append('files', new Blob([buf]), path.basename(file));
  let url = `${cfg.GOTENBERG_URL}/forms/libreoffice/convert`;
  if (HTML_EXT.includes(ext)) {
    // HTML über Chromium: Datei muss index.html heißen; A4 ohne Ränder, Hintergründe (Schreiblinien) mitdrucken
    form.delete('files');
    form.append('files', new Blob([buf], { type: 'text/html' }), 'index.html');
    for (const [k, v] of Object.entries({ paperWidth: '8.27', paperHeight: '11.69', marginTop: '0', marginBottom: '0', marginLeft: '0', marginRight: '0', printBackground: 'true', preferCssPageSize: 'true', emulatedMediaType: 'print', waitDelay: '1s' })) form.append(k, v);
    url = `${cfg.GOTENBERG_URL}/forms/chromium/convert/html`;
  }
  const res = await fetch(url, { method: 'POST', body: form });
  if (res.status === 404 && HTML_EXT.includes(ext)) throw new Error('Gotenberg kann kein HTML umwandeln (Chromium fehlt). Bitte das Image gotenberg/gotenberg:8 verwenden, nicht die -libreoffice-Variante.');
  if (!res.ok) throw new Error(`Umwandlung fehlgeschlagen (${res.status}): ${await res.text()}`);
  return Buffer.from(await res.arrayBuffer());
}

async function pageSizes(pdfBuf) {
  const doc = await PDFDocument.load(pdfBuf, { ignoreEncryption: true });
  return doc.getPages().map((p) => {
    const { width, height } = p.getSize();
    const rot = ((p.getRotation().angle % 360) + 360) % 360;
    return rot === 90 || rot === 270 ? { w: height, h: width } : { w: width, h: height };
  });
}

// label: derselbe Ordner mit den Nummern dieser Klasse, bestimmt Titel und Reihenfolge
function ensureSection(classId, folder, label = folder, head = null) {
  let sec = db.prepare('SELECT * FROM sections WHERE class_id = ? AND folder = ?').get(classId, folder);
  const area = isTeacherFolder(folder) ? 'lehrer' : require('./exams').isExamFolder(folder) ? 'pruefung' : 'bibliothek';
  const title = sectionTitle(label, head);
  if (sec && sec.area !== area && sec.area !== 'eigene') {
    db.prepare('UPDATE sections SET area = ? WHERE id = ?').run(area, sec.id);
    sec.area = area;
  }
  if (sec && sec.title !== title && sec.area !== 'eigene') {
    db.prepare('UPDATE sections SET title = ? WHERE id = ?').run(title, sec.id);
    sec.title = title;
  }
  if (sec && sec.sort !== label && sec.area !== 'eigene') {
    db.prepare('UPDATE sections SET sort = ? WHERE id = ?').run(label, sec.id);
    sec.sort = label;
  }
  if (!sec) {
    const id = db
      .prepare('INSERT INTO sections (class_id, folder, title, area, sort) VALUES (?, ?, ?, ?, ?)')
      .run(classId, folder, title, area, label).lastInsertRowid;
    sec = db.prepare('SELECT * FROM sections WHERE id = ?').get(id);
  }
  return sec;
}

// Alle Schüler einer Klasse bekommen eine Kopie des Blatts.
function distributeSheet(sheetId) {
  const sheet = db.prepare('SELECT s.*, sec.area FROM sheets s JOIN sections sec ON sec.id = s.section_id WHERE s.id = ?').get(sheetId);
  if (!sheet || sheet.kind === 'blank' || sheet.removed) return 0;
  // Prüfungen bekommen die Schüler erst, wenn die Lehrkraft sie startet
  const ok = sheet.area === 'bibliothek' || (sheet.area === 'pruefung' && require('./exams').examState(sheet.id) === 'laeuft');
  if (!ok) return 0;
  const students = db
    .prepare("SELECT user_id FROM memberships WHERE class_id = ? AND role = 'student'")
    .all(sheet.class_id);
  let created = 0;
  for (const { user_id } of students) {
    const copy = db.prepare('SELECT * FROM copies WHERE sheet_id = ? AND student_id = ?').get(sheetId, user_id);
    if (!copy && require('./wechsel').mitbringen(user_id, sheet)) created++;
    else if (!copy) {
      const id = db
        .prepare('INSERT INTO copies (sheet_id, student_id, version_id) VALUES (?, ?, ?)')
        .run(sheetId, user_id, sheet.current_version_id).lastInsertRowid;
      db.prepare("INSERT INTO events (copy_id, to_status) VALUES (?, 'offen')").run(id);
      created++;
    } else if (copy.version_id !== sheet.current_version_id) {
      if (healCopyVersion(copy, sheet)) continue;
      const hasInk = db.prepare("SELECT 1 FROM layers WHERE copy_id = ? AND kind = 'student'").get(copy.id);
      if (copy.status === 'offen' && !hasInk) {
        // Noch nicht angefangen: neue Version automatisch übernehmen.
        db.prepare('UPDATE copies SET version_id = ?, update_available = 0 WHERE id = ?').run(sheet.current_version_id, copy.id);
      } else {
        db.prepare('UPDATE copies SET update_available = 1 WHERE id = ?').run(copy.id);
      }
    }
  }
  return created;
}

// Hängt eine Kopie noch an einer Version anderer Art (z. B. war die Datei vorher ein Download und ist jetzt ein
// Arbeitsblatt), wird sie sofort umgestellt – auf der alten Version gibt es nichts, was verloren gehen könnte.
function healCopyVersion(copy, sheet) {
  if (!copy || !sheet || !copy.version_id || copy.version_id === sheet.current_version_id || !sheet.current_version_id) return false;
  // H5P und LearningApps: Auf der Seite selbst steht nichts vom Schüler, die Punkte hängen an der Kopie
  if (sheet.kind === 'webapp' && uebung.art(JSON.parse(db.prepare('SELECT meta_json FROM versions WHERE id = ?').pluck().get(sheet.current_version_id) || '{}'))) {
    db.prepare('UPDATE copies SET version_id = ?, update_available = 0 WHERE id = ?').run(sheet.current_version_id, copy.id);
    copy.version_id = sheet.current_version_id;
    return true;
  }
  const old = db.prepare('SELECT pages_json, pdf_file FROM versions WHERE id = ?').get(copy.version_id);
  const wasDownload = !old || old.pages_json === '[]' || !old.pdf_file || !String(old.pdf_file).toLowerCase().endsWith('.pdf');
  if (sheet.kind === 'pdf' && wasDownload) {
    db.prepare('UPDATE copies SET version_id = ?, update_available = 0 WHERE id = ?').run(sheet.current_version_id, copy.id);
    copy.version_id = sheet.current_version_id;
    return true;
  }
  return false;
}

// Neuer Schüler in einer Klasse: alle vorhandenen Blätter verteilen.
function distributeToClass(classId) {
  const sheets = db.prepare("SELECT id FROM sheets WHERE class_id = ? AND kind != 'blank' AND removed = 0").all(classId);
  let n = 0;
  for (const s of sheets) n += distributeSheet(s.id);
  return n;
}

// Inhalt einer .webapp-Datei: Zeilen "schluessel: wert" (oder JSON).
//   name: Netzwerk-Rallye
//   app: netzwerk-rally
//   url: https://rallye.example.de/klasse
//   anmeldung: nein        (nur für Apps ohne Anbindung: keine Registrierung, kein Token, keine Punkte)
function parseWebapp(text) {
  const t = text.replace(/^\uFEFF/, '').trim();
  if (t.startsWith('{')) return JSON.parse(t);
  const meta = {};
  for (const line of t.split(/\r?\n/)) {
    const m = /^\s*([a-zA-Z_]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (m) meta[m[1].toLowerCase()] = m[2];
  }
  return meta;
}

// Titel und Reihenfolge eines vorhandenen Blatts nachziehen (Nummer dieser Klasse), ohne neue Version
function setLabel(sheet, title, sort) {
  if (sheet.title !== title || sheet.sort !== sort) db.prepare('UPDATE sheets SET title = ?, sort = ? WHERE id = ?').run(title, sort, sheet.id);
}

// PDF eines unveränderten Blatts fehlt (z. B. nur die Datenbank auf einem neuen Server eingespielt): neu erzeugen
async function ensurePdf(version, fullPath, buf, ext, relPath) {
  const target = path.join(cfg.PDF_DIR, version.pdf_file);
  const html = HTML_EXT.includes(ext) ? extractHtmlSheet(buf).html : null;
  if (html != null) {
    const original = path.join(cfg.FILE_DIR, `${version.hash.slice(0, 40)}.html`);
    if (!fs.existsSync(original)) fs.writeFileSync(original, buf);
  }
  const source = ext === '.pptx' ? (await extractSolutions(buf, cfg.LOESUNGSFARBE)).cleaned : html ?? buf;
  fs.writeFileSync(target, await convertToPdf(fullPath, source));
  log('info', `PDF neu erzeugt: ${relPath}`);
}

// label: Dateiname mit der Nummer dieser Klasse; die Datei selbst heißt weiter wie im Material
async function importFile(cls, section, fullPath, relPath, commit, asDownload = false, label = path.basename(fullPath)) {
  const buf = fs.readFileSync(fullPath);
  const name = path.basename(fullPath);
  const ext = path.extname(name).toLowerCase();
  // SCORM-Paket aus LearningApps: eine Seite statt eines Downloads (nicht im Ordner „Downloads“)
  const paket = asDownload && ext === '.zip' && !isDownloadFolder(section.folder) ? await uebung.scorm(buf) : null;
  if (asDownload && !paket) return importDownload(cls, section, buf, name, ext, relPath, commit, label);
  const h5p = H5P_EXT.includes(ext);
  if ((h5p || paket) && section.area === 'pruefung') throw new Error('Übungen aus H5P und LearningApps gehen nicht als Prüfung. Die Punkte sind nicht fälschungssicher.');
  // Bei PowerPoint zählt auch die Version der Lösungserkennung: wird sie verbessert, werden die Blätter neu eingelesen.
  const EXTRACTOR = ext === '.pptx' ? `${cfg.LOESUNGSFARBE}:5` : HTML_EXT.includes(ext) ? 'html:2' : h5p || paket ? 'uebung:1' : '';
  const hash = crypto.createHash('sha256').update(buf).update(EXTRACTOR).digest('hex');
  const base = label.slice(0, label.length - ext.length);
  const cards = require('./cards');
  const vocab = require('./vocab');
  const kind = ext === '.webapp' || h5p || paket ? 'webapp' : cards.isCardFile(name) ? 'karten' : vocab.isVocabFile(name) ? 'vokabeln' : 'pdf';

  let sheet = db.prepare('SELECT * FROM sheets WHERE path = ?').get(relPath);
  const unlisted = name.startsWith('_') ? 1 : 0;
  if (sheet && sheet.unlisted !== unlisted) db.prepare('UPDATE sheets SET unlisted = ? WHERE id = ?').run(unlisted, sheet.id);
  if (!sheet) {
    // neue Arbeitsblätter: Zieldatum zunächst Ende des Schuljahres (die Lehrkraft passt es an)
    const due = section.area === 'bibliothek' && (kind === 'pdf' || kind === 'webapp') ? db.schoolYearEnd() : null;
    const id = db
      .prepare('INSERT INTO sheets (class_id, section_id, kind, path, title, sort, unlisted, due_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cls.id, section.id, kind, relPath, displayTitle(base), label, unlisted, due).lastInsertRowid;
    sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(id);
  } else if (sheet.removed) {
    db.prepare('UPDATE sheets SET removed = 0 WHERE id = ?').run(sheet.id);
  }

  const current = sheet.current_version_id
    ? db.prepare('SELECT * FROM versions WHERE id = ?').get(sheet.current_version_id)
    : null;
  if (current && current.hash === hash) {
    const alt = kind === 'webapp' ? JSON.parse(current.meta_json || '{}') : {};
    setLabel(sheet, alt.name ? sheet.title : displayTitle(base), label);
    if (alt.h5p) uebung.sichern(buf, alt.h5p);
    // Abschnitt kann sich ändern, ohne dass die Datei sich ändert (z. B. Lösungsdatei → Lehrerbereich)
    if (sheet.section_id !== section.id) db.prepare('UPDATE sheets SET section_id = ? WHERE id = ?').run(section.id, sheet.id);
    if (kind === 'pdf' && current.pdf_file && !fs.existsSync(path.join(cfg.PDF_DIR, current.pdf_file))) await ensurePdf(current, fullPath, buf, ext, relPath);
    return { changed: false, sheetId: sheet.id };
  }

  let title = displayTitle(base);
  let pdfFile = '';
  let pages = [];
  let fields = [];
  let meta = {};
  let info = '';

  if (h5p) {
    meta = { h5p: await uebung.ablegen(buf, hash) };
    info = 'H5P';
  } else if (paket) {
    meta = { url: uebung.learningappsUrl(paket.id), ...(uebung.ohneNamen(name) && paket.title ? { name: paket.title } : {}) };
    if (meta.name) title = meta.name;
    info = 'LearningApps';
  } else if (kind === 'webapp') {
    meta = parseWebapp(buf.toString('utf8'));
    if (!meta.url) throw new Error('In der .webapp-Datei fehlt "url:".');
    if (section.area === 'pruefung' && uebung.art(meta)) throw new Error('Übungen aus LearningApps gehen nicht als Prüfung. Die Punkte sind nicht fälschungssicher.');
    const offen = require('./webapp').ohneAnmeldung(meta);
    if (offen && !/^https?:\/\/\S+$/i.test(meta.url)) throw new Error('In der .webapp-Datei muss "url:" eine vollständige Adresse sein (https://…).');
    if (!offen && !meta.app) throw new Error('In der .webapp-Datei fehlt "app:" (Kennung der registrierten Webapp).');
    if (!offen && !db.prepare('SELECT 1 FROM webapps WHERE key = ?').get(meta.app)) {
      log('warn', `${relPath}: Webapp "${meta.app}" ist noch nicht registriert (Startseite → Webapps).`);
    }
    if (meta.name) title = meta.name;
    info = offen ? 'Webapp ohne Anmeldung' : `Webapp ${meta.app}`;
  } else if (kind === 'vokabeln') {
    const entries = await vocab.readVocabFile(buf, ext);
    if (!entries.length) throw new Error('Keine Vokabeln gefunden – Spalten: Begriff; Bedeutung; Englisch; Ukrainisch; Türkisch; Sonstiges.');
    meta = { entries };
    info = `${entries.length} Vokabeln`;
  } else if (kind === 'karten') {
    const list = await cards.readDeckFile(buf, ext);
    if (!list.length) throw new Error('Keine Lernkarten gefunden – Spalten: Vorderseite; Rückseite (optional: Hinweis).');
    meta = { cards: list };
    info = `${list.length} Lernkarten`;
  } else {
    let source = buf;
    let slideSize = null;
    if (ext === '.ppt') {
      log('warn', `${relPath}: Altes .ppt-Format – Selbstkontrolle geht nur mit .pptx (in PowerPoint „Speichern unter“ → .pptx).`);
    }
    if (ext === '.pptx') {
      const r = await extractSolutions(buf, cfg.LOESUNGSFARBE);
      source = r.cleaned;
      fields = r.fields;
      slideSize = r.slideSize;
      for (const w of r.warnings) log(r.fields.length ? 'warn' : 'info', `${relPath}: ${w}`);
    }
    let htmlFields = null;
    if (HTML_EXT.includes(ext)) {
      const r = extractHtmlSheet(buf);
      source = r.html;
      htmlFields = r.fields;
      // Original für das Bearbeiten im eigenen Browserfenster aufheben
      const htmlFile = `${hash.slice(0, 40)}.html`;
      if (!fs.existsSync(path.join(cfg.FILE_DIR, htmlFile))) fs.writeFileSync(path.join(cfg.FILE_DIR, htmlFile), buf);
      meta = { html: htmlFile };
      for (const w of r.warnings) log('warn', `${relPath}: ${w}`);
    }
    pdfFile = `${hash}.pdf`;
    const target = path.join(cfg.PDF_DIR, pdfFile);
    let pdfBuf;
    if (fs.existsSync(target)) pdfBuf = fs.readFileSync(target);
    else {
      pdfBuf = await convertToPdf(fullPath, source);
      fs.writeFileSync(target, pdfBuf);
    }
    pages = await pageSizes(pdfBuf);
    if (htmlFields && htmlFields.length) {
      const placed = await placeHtmlFields(pdfBuf, htmlFields);
      fields = placed.fields.filter((f) => f.page < pages.length);
      if (placed.missing) log('warn', `${relPath}: ${placed.missing} Feld(er) im PDF nicht gefunden.`);
    }
    if (slideSize && fields.length) {
      // Felder genau dort platzieren, wo LibreOffice die (unsichtbaren) Marken gesetzt hat
      try {
        const placed = await placeFieldsFromPdf(pdfBuf, fields.filter((f) => f.page < pages.length), slideSize);
        fields = placed.fields;
        if (placed.markers === 0) log('warn', `${relPath}: Lage der Lösungsfelder nur aus PowerPoint berechnet (keine Marken im PDF gefunden).`);
      } catch (e) {
        log('warn', `${relPath}: Lage der Lösungsfelder nicht aus dem PDF bestimmbar (${e.message}).`);
        const sx = pages[0].w / slideSize.w;
        const sy = pages[0].h / slideSize.h;
        fields = fields.filter((f) => f.page < pages.length).map((f) => ({ ...f, x: f.x * sx, y: f.y * sy, w: f.w * sx, h: f.h * sy }));
      }
    }
    info = `${pages.length} Seite${pages.length === 1 ? '' : 'n'}${fields.length ? `, ${fields.length} Lösungsfelder` : ''}`;
  }

  const versionId = db
    .prepare('INSERT INTO versions (sheet_id, hash, git_commit, pdf_file, pages_json, fields_json, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sheet.id, hash, commit, pdfFile, JSON.stringify(pages), JSON.stringify(fields), JSON.stringify(meta)).lastInsertRowid;
  db.prepare('UPDATE sheets SET current_version_id = ?, title = ?, sort = ?, section_id = ?, kind = ? WHERE id = ?').run(
    versionId,
    title,
    label,
    section.id,
    kind,
    sheet.id
  );
  log('info', `${current ? 'Neue Version' : 'Neu'}: ${relPath} (${info})`);
  return { changed: true, sheetId: sheet.id };
}

// Datei zum Herunterladen (Packet-Tracer-Übung, ZIP, Vorlage …)
function importDownload(cls, section, buf, name, ext, relPath, commit, label = name) {
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const base = name.slice(0, name.length - ext.length);
  const title = displayTitle(label.slice(0, label.length - ext.length));
  let sheet = db.prepare('SELECT * FROM sheets WHERE path = ?').get(relPath);
  if (!sheet) {
    const id = db
      .prepare("INSERT INTO sheets (class_id, section_id, kind, path, title, sort) VALUES (?, ?, 'file', ?, ?, ?)")
      .run(cls.id, section.id, relPath, title, label).lastInsertRowid;
    sheet = db.prepare('SELECT * FROM sheets WHERE id = ?').get(id);
  } else if (sheet.removed) {
    db.prepare('UPDATE sheets SET removed = 0 WHERE id = ?').run(sheet.id);
  }
  const current = sheet.current_version_id ? db.prepare('SELECT * FROM versions WHERE id = ?').get(sheet.current_version_id) : null;
  const dlName = `${displayTitle(base).trim() || base}${ext}`;
  if (current && current.hash === hash && sheet.kind === 'file' && JSON.parse(current.meta_json || '{}').name === dlName) {
    setLabel(sheet, title, label);
    if (sheet.section_id !== section.id) db.prepare('UPDATE sheets SET section_id = ? WHERE id = ?').run(section.id, sheet.id);
    if (current.pdf_file && !fs.existsSync(path.join(cfg.FILE_DIR, current.pdf_file))) fs.writeFileSync(path.join(cfg.FILE_DIR, current.pdf_file), buf);
    return { changed: false, sheetId: sheet.id };
  }
  const stored = `${hash.slice(0, 40)}${ext.replace(/[^.\w-]/g, '')}`;
  const target = path.join(cfg.FILE_DIR, stored);
  if (!fs.existsSync(target)) fs.writeFileSync(target, buf);
  // Nummer vorne gehört nur zur Reihenfolge, nicht in den Dateinamen
  const meta = { name: dlName, size: buf.length };
  const versionId = db
    .prepare("INSERT INTO versions (sheet_id, hash, git_commit, pdf_file, pages_json, fields_json, meta_json) VALUES (?, ?, ?, ?, '[]', '[]', ?)")
    .run(sheet.id, hash, commit, stored, JSON.stringify(meta)).lastInsertRowid;
  db.prepare("UPDATE sheets SET current_version_id = ?, title = ?, sort = ?, section_id = ?, kind = 'file' WHERE id = ?").run(versionId, title, label, section.id, sheet.id);
  log('info', `${current ? 'Neue Version' : 'Neu'}: ${relPath} (Download, ${Math.max(1, Math.round(buf.length / 1024))} KB)`);
  return { changed: true, sheetId: sheet.id };
}

let running = null;
const gemeldet = new Set(); // fehlende hochgeladene Dateien: nur einmal ins Protokoll

// Schutz: Ist das Material leer oder fehlt plötzlich mehr als die Hälfte der Blätter (ab 20), ist eher das Repo kaputt
// als alles gelöscht. Dann bleibt alles sichtbar, bis das Material wieder da ist oder der Admin es bestätigt.
const SCHUTZ_AB = 20;
let zurueckgehalten = null; // { fehlen, von }

async function syncAll({ ausblenden = false } = {}) {
  if (running) return running;
  running = (async () => {
    const summary = { commit: null, neu: 0, aktualisiert: 0, verteilt: 0, fehler: 0 };
    try {
      summary.commit = (await updateRepo()) || (await currentCommit());
    } catch (e) {
      log('error', `git: ${e.message}`);
      summary.fehler++;
    }
    if (!fs.existsSync(cfg.MATERIAL_DIR)) {
      log('warn', `Material-Ordner ${cfg.MATERIAL_DIR} fehlt.`);
      return summary;
    }
    // Archivierte Klassen bekommen kein Material mehr
    const classes = db.prepare('SELECT * FROM classes WHERE archived = 0').all();
    const seen = new Set();
    const off = new Set(); // „Klasse|Quelle“: im Material vorhanden, aber nicht angekreuzt
    const fresh = new Map(); // Klasse → neue Blätter (für Benachrichtigungen)
    const usedDirs = new Set();
    const classDirs = listDir(cfg.MATERIAL_DIR).filter((d) => d.isDirectory() && !d.name.startsWith('_'));
    const cat = themen.applyMoves(themen.catalog(true), log);

    for (const cls of classes) {
      if (themen.inUse(cls) && themen.prepare(cls, cat, legacyEntries, log)) {
        const p = themen.plan(cls, cat);
        for (const src of p.off) off.add(`${cls.id}|${src}`);
        await importEntries(cls, p.entries);
      } else {
        const { entries, missing, warnings } = legacyEntries(cls);
        for (const w of warnings) log('warn', w);
        // Quelle eines Verweises fehlt (z. B. umbenannt): vorhandene Blätter nicht ausblenden
        for (const prefix of missing) {
          for (const table of ['sheets', 'job_templates'])
            for (const r of db.prepare(`SELECT path FROM ${table} WHERE class_id = ? AND path IS NOT NULL`).all(cls.id)) if (r.path.startsWith(prefix)) seen.add(r.path);
        }
        await importEntries(cls, entries);
      }
    }
    for (const d of classDirs)
      if (!usedDirs.has(d.name) && !verweis.isTeacherPart(d.name) && cat.dirs.has(d.name) && !classes.some((c) => themen.fits(d.name, c.name)))
        log('warn', `Ordner "${d.name}" wird von keiner Klasse verwendet – Klasse mit diesem Namen anlegen (oder z. B. ${d.name}A, ${d.name}B) oder Themen daraus im Reiter „Themen“ ankreuzen.`);

    // Stand nach Klassenordner und Verweis-Dateien: für die Lehrerklasse und als erster Stand der Kreuze
    function legacyEntries(cls) {
      const out = { entries: [], missing: [], warnings: [] };
      const staffClass = require('./staff').isStaffName(cls.name);
      const dirs = classDirs.filter((x) => themen.fits(x.name, cls.name) || (staffClass && verweis.isStaffDir(x.name))).map((d) => ({ name: d.name, at: '' }));
      // Lehrerklasse: dazu „00_Lehrer“ in jedem Bereich und Fach, im Heft unter dessen Namen
      if (staffClass)
        for (const at of classDirs.filter((x) => !verweis.isTeacherPart(x.name)).map((d) => d.name).concat([...cat.subjects.keys()]))
          for (const s of listDir(path.join(cfg.MATERIAL_DIR, at))) if (s.isDirectory() && verweis.isStaffDir(s.name)) dirs.push({ name: `${at}/${s.name}`, at });
      for (const d of dirs) {
        const exact = staffClass || d.name.toLowerCase().replace(/\s+/g, '') === cls.name.toLowerCase().replace(/\s+/g, '');
        const { files, warnings, missing } = verweis.collect(cfg.MATERIAL_DIR, d.name, wantFile);
        out.warnings.push(...warnings);
        for (const rel of missing) out.missing.push(`${[d.name, rel].filter(Boolean).join('/')}/`);
        // Eigene Blätter je Klasse: bei Parallelklassen wird die Klasse an den Pfad gehängt
        for (const { folder: inner, file, full } of files) {
          const folder = [d.at, inner].filter(Boolean).join('/');
          out.entries.push({ folder, file, full, src: verweis.withoutExtra(path.relative(cfg.MATERIAL_DIR, full).split(path.sep).join('/').normalize('NFC')), relPath: [d.name, inner, file].filter(Boolean).join('/') + (exact ? '' : ` → ${cls.name}`) });
        }
      }
      return out;
    }

    async function importEntries(cls, entries) {
      for (const { folder, file, full, src, relPath: wanted, label } of entries) {
        if (IGNORE_FILES.test(file)) continue;
        usedDirs.add(src.split('/')[0]);
        const asDownload = isDownload(folder, file);
        // Hochgeladene Datei fehlt auf der Platte (nur die Datenbank eingespielt): Das Blatt bleibt, wie es ist
        const fehlt = cat.uploads.has(src) && !cat.verdeckt.has(src) && !fs.existsSync(full);
        if (fehlt) {
          for (const r of db.prepare('SELECT path FROM sheets WHERE class_id = ? AND src = ?').all(cls.id, src)) seen.add(r.path);
          if (!gemeldet.has(src)) log('warn', `${src}: Die hochgeladene Datei fehlt auf dem Server. Bitte aus der Sicherung holen oder im Reiter „Themen“ ersetzen.`);
          gemeldet.add(src);
          continue;
        }
        gemeldet.delete(src);
        if (asDownload && fs.statSync(full).size > MAX_DOWNLOAD) {
          log('warn', `${src}: größer als 200 MB, wird nicht angeboten.`);
          continue;
        }
        // Dasselbe Blatt bleibt dasselbe, auch wenn es das Lernfeld wechselt (Abgaben und Punkte wandern mit)
        const relPath = jobs.isJobFile(file) ? (seen.has(wanted) ? `${wanted} → 2` : wanted) : themen.bindPath(cls, src, wanted);
        seen.add(relPath);
        // Aufträge („_Auftrag ….txt“): Tickets für den Reiter Unterricht, kein Blatt
        if (jobs.isJobFile(file)) {
          try {
            const r = jobs.importTemplate(cls, folder, relPath, file, fs.readFileSync(full), label?.renumber);
            if (r.changed) {
              r.isNew ? summary.neu++ : summary.aktualisiert++;
              log('info', `${r.isNew ? 'Neu' : 'Neue Version'}: ${relPath} (Auftrag, ${r.tickets} ${r.tickets === 1 ? 'Ticket' : 'Tickets'})`);
              for (const w of r.warnings) log('warn', `${relPath}: ${w}`);
            }
          } catch (e) {
            summary.fehler++;
            log('error', `${relPath}: ${e.message}`);
          }
          continue;
        }
        try {
          // Lösungsdateien landen automatisch im Lehrerbereich desselben Ordners
          const secFolder = isSolutionFile(file) && !isTeacherFolder(folder) ? [folder, '_Lehrer'].filter(Boolean).join('/') : folder;
          const secLabel = label && (secFolder === folder ? label.folder : [label.folder, '_Lehrer'].filter(Boolean).join('/'));
          const section = ensureSection(cls.id, secFolder, secLabel || secFolder, label?.head);
          const existed = db.prepare('SELECT 1 FROM sheets WHERE path = ? AND current_version_id IS NOT NULL').get(relPath);
          const r = await importFile(cls, section, full, relPath, cat.uploads.has(src) && !cat.verdeckt.has(src) ? null : summary.commit, asDownload, label?.file);
          db.prepare('UPDATE sheets SET src = ? WHERE id = ? AND src IS NOT ?').run(src, r.sheetId, src);
          if (r.changed) existed ? summary.aktualisiert++ : summary.neu++;
          const created = distributeSheet(r.sheetId);
          summary.verteilt += created;
          if (!existed && r.changed && created > 0) {
            const s = db.prepare('SELECT title, kind FROM sheets WHERE id = ?').get(r.sheetId);
            if (s && ['pdf', 'webapp', 'karten'].includes(s.kind)) (fresh.get(cls.id) || fresh.set(cls.id, []).get(cls.id)).push(s.title);
          }
        } catch (e) {
          summary.fehler++;
          log('error', `${relPath}: ${e.message}`);
        }
      }
    }

    for (const [classId, titles] of fresh) require('./push').newSheets(classId, titles);
    // Text neuer Blätter für die Suche erfassen (im Hintergrund)
    require('./search').indexPending().catch(() => {});

    // Aus dem Repo entfernte Blätter ausblenden (Schülerkopien bleiben erhalten).
    const stale = db.prepare("SELECT id, path, class_id, src FROM sheets WHERE kind != 'blank' AND removed = 0 AND path IS NOT NULL AND class_id NOT IN (SELECT id FROM classes WHERE archived = 1)").all();
    const abgewaehlt = (s) => !!(s.src && off.has(`${s.class_id}|${s.src}`));
    // Der Schutz gilt dem Repo: Hochgeladene Dateien zählen nicht mit, sonst verdecken sie ein leeres Repo
    const pflicht = stale.filter((s) => !abgewaehlt(s) && !(cat.uploads.has(s.src) && !cat.verdeckt.has(s.src)));
    const fehlen = pflicht.filter((s) => !seen.has(s.path)).length;
    const verdacht = fehlen > 0 && !ausblenden && (!cat.repo || (fehlen >= SCHUTZ_AB && fehlen > pflicht.length / 2));
    if (verdacht && zurueckgehalten?.fehlen !== fehlen) log('warn', `Im Material fehlen plötzlich ${fehlen} von ${pflicht.length} Blättern. Zur Sicherheit bleiben sie sichtbar. Bitte das Material-Repo prüfen.`);
    zurueckgehalten = verdacht ? { fehlen, von: pflicht.length } : null;
    if (!verdacht) jobs.hideMissing(seen);
    for (const s of stale) {
      if (!seen.has(s.path)) {
        const unticked = abgewaehlt(s);
        if (verdacht && !unticked) continue;
        db.prepare('UPDATE sheets SET removed = ? WHERE id = ?').run(unticked ? 2 : 1, s.id);
        log('info', `${unticked ? 'Nicht mehr angekreuzt' : 'Entfernt'}: ${s.path}`);
      }
    }
    log(
      'info',
      `Abgleich fertig${summary.commit ? ` (Commit ${summary.commit})` : ''}: ${summary.neu} neu, ${summary.aktualisiert} aktualisiert, ${summary.verteilt} Kopien verteilt, ${summary.fehler} Fehler`
    );
    return summary;
  })();
  try {
    return await running;
  } finally {
    running = null;
  }
}

// Nach einer Änderung in Heft: läuft schon ein Abgleich, danach noch einmal (der laufende kennt die Änderung nicht)
async function syncAgain(opts) {
  while (running) await running.catch(() => {});
  return syncAll(opts);
}

function startTimer() {
  if (cfg.SYNC_INTERVAL_MIN > 0) {
    setInterval(() => syncAll().catch((e) => log('error', e.message)), cfg.SYNC_INTERVAL_MIN * 60e3).unref();
  }
}

// GitHub/Gitea-Webhook: Signatur X-Hub-Signature-256 prüfen.
function verifyWebhook(rawBody, signature) {
  if (!cfg.WEBHOOK_SECRET) return false;
  if (!signature) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', cfg.WEBHOOK_SECRET).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Datei im Material zu einem Blatt
function materialFile(src) {
  if (!src) return null;
  return repoFile(src) || require('./upload').fileOf(src);
}
function repoFile(src) {
  const dir = verweis.findDir(cfg.MATERIAL_DIR, path.posix.dirname(src));
  if (!dir) return null;
  for (const at of [dir, ...listDir(dir).filter((d) => d.isDirectory() && verweis.isExtraDir(d.name)).map((d) => path.join(dir, d.name))]) {
    const hit = listDir(at).find((d) => d.isFile() && d.name.normalize('NFC') === path.posix.basename(src));
    if (hit) return path.join(at, hit.name);
  }
  return null;
}

// Lösungsblatt zum Drucken (nur Lehrkräfte): PowerPoint/Word im Original mit roten Lösungen,
// HTML mit eingeschaltetem Lösungsmodus, sonst Lösungen rot auf das leere Blatt geschrieben.
async function solutionPdf(sheetId) {
  const row = db
    .prepare('SELECT s.path, s.src, s.kind, v.hash, v.pdf_file, v.fields_json, v.meta_json FROM sheets s JOIN versions v ON v.id = s.current_version_id WHERE s.id = ?')
    .get(sheetId);
  if (!row || row.kind !== 'pdf') return null;
  const target = path.join(cfg.PDF_DIR, `${row.hash}-loesung.pdf`);
  if (fs.existsSync(target)) return fs.readFileSync(target);
  const fields = JSON.parse(row.fields_json || '[]');
  const meta = JSON.parse(row.meta_json || '{}');
  const rel = String(row.path || '').replace(/ → [^/]+$/, '');
  const ext = path.extname(rel).toLowerCase();
  let pdf = null;
  try {
    if (meta.html) {
      const src = fs.readFileSync(path.join(cfg.FILE_DIR, meta.html));
      // Blätter mit eigenem Lösungsmodus (Strg+Alt+L) drucken ihn selbst
      if (/solmode/.test(src.toString('utf8'))) pdf = await convertToPdf('loesung.html', extractHtmlSheet(src, { withSolutions: true }).html);
    } else if (['.pptx', '.docx', '.odt', '.odp'].includes(ext) && fields.length) {
      const file = materialFile(row.src);
      if (file) pdf = await convertToPdf(file, fs.readFileSync(file));
    }
  } catch (e) {
    log('warn', `${rel}: Lösungsblatt nicht aus dem Original erzeugt (${e.message}), Lösungen werden eingetragen.`);
  }
  if (!pdf) {
    if (!fields.length) return null;
    pdf = await require('./export').exportSolution(fs.readFileSync(path.join(cfg.PDF_DIR, row.pdf_file)), fields);
  }
  fs.writeFileSync(target, pdf);
  return pdf;
}

module.exports = { materialFile, fehlend: () => zurueckgehalten, displayTitle, wantFile, isSheetFile, isDownload, syncAgain, hideSecrets, syncAll, startTimer, distributeSheet, distributeToClass, verifyWebhook, log, solutionPdf, healCopyVersion };
