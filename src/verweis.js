// Verweise im Material-Repo: gleiche Inhalte nur einmal ablegen.
//
// Eine Datei „_Verweis.txt“ in einem Ordner holt die Dateien eines anderen Ordners dazu, als lägen sie hier:
//   quelle: IT10/LF2 IT-Technik
//   ohne: 2.3.3                 (Kapitelnummer oder Name; beliebig viele Zeilen)
//   nur: 2.4                    (dann kommt nur das Genannte)
// Mehrere „quelle:“-Blöcke sind möglich. Liegt im Ordner selbst eine Datei mit gleichem Pfad, gilt diese.
// Der Pfad im Heft bleibt der Pfad des Ordners mit dem Verweis – Blätter, Abgaben und Punkte sind je Klasse getrennt.
const fs = require('fs');
const path = require('path');

const MAX_DEPTH = 6;
const nfc = (s) => String(s).normalize('NFC');
const isVerweisFile = (name) => /^_verweis\.txt$/i.test(name);

function parseVerweis(text) {
  const blocks = [];
  const warnings = [];
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(quelle|ohne|nur)\s*:\s*(.*)$/i.exec(line);
    if (!m || !m[2].trim()) {
      warnings.push(`Zeile nicht verstanden: „${line}“ (erlaubt: quelle:, ohne:, nur:)`);
      continue;
    }
    const key = m[1].toLowerCase();
    const value = nfc(m[2].trim()).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (key === 'quelle') blocks.push({ quelle: value, ohne: [], nur: [] });
    else if (!blocks.length) warnings.push(`„${line}“ steht vor der ersten Zeile „quelle:“.`);
    else blocks[blocks.length - 1][key].push(value);
  }
  if (!blocks.length) warnings.push('Zeile „quelle:“ fehlt.');
  return { blocks, warnings };
}

// Kapitelnummer vorne im Namen, auch nach „_“, „_Auftrag “, „_Lernkarten “, „_Wortspeicher “
// oder nach Klasse und Lernfeld („TAI11_LF3_3.3.4_AB …“)
const NUMBER = /^(_*(?:[a-z]{2,4}\d{2}[a-z]?_LF\d+_)?(?:[a-zäöüß]+[\s_-]+)?)(\d+(?:\.\d+)*[a-z]?)(?![\da-zäöüß])/i;
const numberOf = (name) => NUMBER.exec(nfc(name))?.[2].toLowerCase() || null;
// Nummer im Namen ersetzen; fn(Nummer) → neue Nummer oder null (bleibt)
const renumber = (name, fn) => nfc(name).replace(NUMBER, (m, before, no) => before + (fn(no.toLowerCase()) || no));

// Passt eine Angabe auf den Pfad (relativ zur Quelle)? „2.4“ trifft 2.4, 2.4.3 und 2.4.6a, nicht 2.40.
function matches(pattern, rel) {
  const p = pattern.toLowerCase();
  const parts = nfc(rel).toLowerCase().split('/');
  if (/^\d+(\.\d+)*[a-z]?$/.test(p)) {
    return parts.some((part) => {
      const no = numberOf(part);
      if (!no) return false;
      const rest = no.startsWith(p) ? no.slice(p.length) : null;
      return rest !== null && (rest === '' || rest.startsWith('.') || (/\d$/.test(p) && /^[a-z]$/.test(rest)));
    });
  }
  if (p.includes('/')) return parts.join('/') === p || parts.join('/').startsWith(`${p}/`);
  return parts.includes(p);
}

// Ordner nur für Lehrkräfte: „_Lehrer“, „Lehrer…“ und mit Nummer davor („00_Lehrer“)
const isTeacherPart = (name) => /^(_|\d+[\s._-]*)?lehrer/i.test(name);
// „00_Lehrer“ (mit Nummer) gehört zur Lehrerklasse, „_Lehrer“ zum Thema oder zur Klasse
const isStaffDir = (name) => /^\d+[\s._-]*lehrer$/i.test(name);

// „_Zusatz“ (Lernkarten, Vokabeln, Aufträge) ist nur Ordnung im Material: Die Dateien zählen, als lägen sie im Ordner darüber.
const isExtraDir = (name) => /^_zusatz$/i.test(name);
const withoutExtra = (rel) => rel.split('/').filter((p) => !isExtraDir(p)).join('/');

function listDir(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => !d.name.startsWith('.') && !d.name.startsWith('~$'))
    .sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
}

// Ordner über den Namen finden; Umlaute können in Git unterschiedlich gespeichert sein (NFC/NFD).
function findDir(root, rel) {
  let dir = root;
  for (const part of rel.split('/')) {
    if (!part || part.startsWith('.')) return null;
    let hit;
    try {
      hit = listDir(dir).find((d) => d.isDirectory() && nfc(d.name) === nfc(part));
    } catch {
      return null;
    }
    if (!hit) return null;
    dir = path.join(dir, hit.name);
  }
  return dir;
}

// Alle Dateien unter root/base: [{ folder, file, full }], folder relativ zu base.
// want(dirent) entscheidet über Namen mit „_“. missing: Zielordner, deren Quelle fehlt.
function collect(root, base, want) {
  const files = new Map();
  const refs = [];
  const warnings = [];
  const missing = [];
  const walk = (start, rel, depth, add, onRef) => {
    for (const d of listDir(path.join(start, rel))) {
      const at = rel ? `${rel}/${d.name}` : d.name;
      if (d.isFile() && isVerweisFile(d.name)) onRef(rel, path.join(start, at));
      else if (!want(d)) continue;
      else if (d.isDirectory() && depth < MAX_DEPTH) walk(start, at, depth + 1, add, onRef);
      else if (d.isFile()) add(rel, d.name, path.join(start, at));
    }
  };
  const put = (dir, file, full) => {
    const folder = withoutExtra(dir);
    const key = nfc(folder ? `${folder}/${file}` : file);
    if (!files.has(key)) files.set(key, { folder, file, full });
  };
  walk(path.join(root, base), '', 0, put, (rel, full) => refs.push({ rel, full }));
  // Gleiche Ordner treffen, auch wenn der Name anders gespeichert ist (sonst entstehen zwei Abschnitte)
  const folders = new Map([...files.values()].map((f) => [nfc(f.folder), f.folder]));

  for (const { rel, full } of refs) {
    const label = [base, rel, path.basename(full)].filter(Boolean).join('/');
    const { blocks, warnings: w } = parseVerweis(fs.readFileSync(full, 'utf8'));
    warnings.push(...w.map((x) => `${label}: ${x}`));
    if (!blocks.length) missing.push(rel);
    for (const b of blocks) {
      const src = findDir(root, b.quelle);
      if (!src) {
        warnings.push(`${label}: Quelle „${b.quelle}“ gibt es nicht. Die bisherigen Blätter bleiben stehen.`);
        missing.push(rel);
        continue;
      }
      const used = new Set();
      const hit = (list, p) => {
        const found = list.filter((x) => matches(x, p));
        found.forEach((x) => used.add(x));
        return found.length > 0;
      };
      // Verweise in der Quelle werden nicht weiterverfolgt: es kommen nur Dateien, die dort wirklich liegen
      walk(src, '', 0, (folder, file, f) => {
        const p = folder ? `${folder}/${file}` : file;
        const skip = hit(b.ohne, p);
        if ((b.nur.length && !hit(b.nur, p)) || skip) return;
        const target = [rel, folder].filter(Boolean).join('/');
        put(folders.get(nfc(target)) ?? target, file, f);
      }, () => {});
      for (const x of [...b.ohne, ...b.nur]) if (!used.has(x)) warnings.push(`${label}: „${x}“ passt zu keiner Datei in „${b.quelle}“.`);
    }
  }
  return { files: [...files.values()], warnings, missing };
}

// Nur die Dateien, die wirklich in root/base liegen (ohne Verweise)
function ownFiles(root, base, want) {
  const out = new Map(); // gleicher Name im Ordner und in „_Zusatz“: der Ordner geht vor
  const walk = (rel, depth) => {
    for (const d of listDir(path.join(root, base, rel))) {
      const at = rel ? `${rel}/${d.name}` : d.name;
      if (isVerweisFile(d.name) || !want(d)) continue;
      if (d.isDirectory() && depth < MAX_DEPTH) walk(at, depth + 1);
      else if (d.isFile()) {
        const folder = withoutExtra(rel);
        const key = nfc(`${folder}/${d.name}`);
        if (!out.has(key) || rel === folder) out.set(key, { folder, file: d.name, full: path.join(root, base, at) });
      }
    }
  };
  walk('', 0);
  return [...out.values()];
}

module.exports = { ownFiles, isTeacherPart, isStaffDir, isExtraDir, withoutExtra, numberOf, renumber, findDir, collect, parseVerweis, matches, isVerweisFile, listDir };
