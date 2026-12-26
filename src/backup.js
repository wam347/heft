// Automatische Sicherung in einen Ordner (BACKUP_DIR), täglich zur eingestellten Uhrzeit.
//   db/heft-JJJJ-MM-TT.sqlite.gz   Datenbank (Aufbewahrung: 7 täglich, 4 wöchentlich, 6 monatlich)
//   dateien/…                      Spiegel aller Dateien (PDFs, Bilder, Downloads, Sprachnachrichten);
//                                  die Dateien ändern sich nie, deshalb wird nur Neues kopiert.
// Wiederherstellen: siehe README (Abschnitt Sicherung).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const cfg = require('./config');
const db = require('./db');

const DIR = cfg.BACKUP_DIR;
const SKIP = new Set(['material', 'backup', 'tmp']);
let running = null;
let lastRun = null;

const pad = (n) => String(n).padStart(2, '0');
const dayStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function log(...a) {
  console.log('[sicherung]', ...a);
}

// Dateien spiegeln (nur neue oder geänderte)
function mirror(src, dst, stats) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (src === cfg.DATA_DIR && (SKIP.has(ent.name) || ent.name.startsWith('heft.sqlite'))) continue;
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) mirror(s, d, stats);
    else if (ent.isFile()) {
      const st = fs.statSync(s);
      let copy = true;
      try {
        const dt = fs.statSync(d);
        copy = dt.size !== st.size || dt.mtimeMs + 1000 < st.mtimeMs;
      } catch {}
      if (copy) {
        fs.copyFileSync(s, d);
        fs.utimesSync(d, st.atime, st.mtime);
        stats.copied++;
        stats.bytes += st.size;
      }
      stats.files++;
    }
  }
}

// Welche Datenbank-Sicherungen bleiben? 7 täglich, 4 wöchentlich (Sonntag), 6 monatlich (Monatserster bzw. erste im Monat)
function keepSet(files) {
  const dated = files
    .map((f) => ({ f, m: /^heft-(\d{4})-(\d{2})-(\d{2})\.sqlite\.gz$/.exec(f) }))
    .filter((x) => x.m)
    .map((x) => ({ f: x.f, d: new Date(`${x.m[1]}-${x.m[2]}-${x.m[3]}T12:00:00`) }))
    .sort((a, b) => b.d - a.d);
  const keep = new Set(dated.slice(0, 7).map((x) => x.f));
  const weeks = new Set();
  for (const x of dated) {
    if (weeks.size >= 4) break;
    const monday = new Date(x.d);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const k = dayStr(monday);
    if (!weeks.has(k)) {
      weeks.add(k);
      keep.add(x.f);
    }
  }
  const months = new Set();
  for (const x of [...dated].reverse()) {
    // älteste Sicherung des Monats
    const k = `${x.d.getFullYear()}-${x.d.getMonth()}`;
    if (!months.has(k)) months.add(k) && (x.first = true);
  }
  const monthly = dated.filter((x) => x.first).slice(0, 6);
  for (const x of monthly) keep.add(x.f);
  return keep;
}

async function run(reason = 'zeitgesteuert') {
  if (running) return running;
  running = (async () => {
    const t0 = Date.now();
    const result = { at: new Date().toISOString(), reason, ok: false };
    try {
      if (!DIR) throw new Error('Kein Sicherungsordner eingestellt (BACKUP_DIR).');
      const dbDir = path.join(DIR, 'db');
      fs.mkdirSync(dbDir, { recursive: true });
      const day = dayStr(new Date());
      const tmp = path.join(dbDir, `.heft-${day}.sqlite`);
      await db.backup(tmp); // konsistenter Schnappschuss, auch während das Heft läuft
      const target = path.join(dbDir, `heft-${day}.sqlite.gz`);
      await pipeline(fs.createReadStream(tmp), zlib.createGzip({ level: 6 }), fs.createWriteStream(`${target}.part`));
      fs.renameSync(`${target}.part`, target);
      fs.rmSync(tmp, { force: true });
      const stats = { files: 0, copied: 0, bytes: 0 };
      mirror(cfg.DATA_DIR, path.join(DIR, 'dateien'), stats);
      const files = fs.readdirSync(dbDir);
      const keep = keepSet(files);
      let removed = 0;
      for (const f of files) {
        if (/^heft-.*\.sqlite\.gz$/.test(f) && !keep.has(f)) {
          fs.rmSync(path.join(dbDir, f), { force: true });
          removed++;
        }
      }
      Object.assign(result, {
        ok: true,
        file: path.basename(target),
        dbBytes: fs.statSync(target).size,
        files: stats.files,
        copied: stats.copied,
        copiedBytes: stats.bytes,
        removed,
        seconds: Math.round((Date.now() - t0) / 100) / 10,
      });
      log(`fertig: ${result.file}, ${stats.copied} neue Dateien, ${removed} alte Sicherungen entfernt (${result.seconds} s)`);
    } catch (e) {
      result.error = e.message;
      log('FEHLER:', e.message);
    }
    lastRun = result;
    try {
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(path.join(DIR, 'letzte-sicherung.json'), JSON.stringify(result, null, 2));
    } catch {}
    return result;
  })().finally(() => {
    running = null;
  });
  return running;
}

function status() {
  if (!lastRun && DIR) {
    try {
      lastRun = JSON.parse(fs.readFileSync(path.join(DIR, 'letzte-sicherung.json'), 'utf8'));
    } catch {}
  }
  let list = [];
  try {
    list = fs
      .readdirSync(path.join(DIR, 'db'))
      .filter((f) => /^heft-.*\.sqlite\.gz$/.test(f))
      .sort()
      .reverse()
      .map((f) => ({ file: f, bytes: fs.statSync(path.join(DIR, 'db', f)).size }));
  } catch {}
  return { dir: DIR, time: cfg.BACKUP_TIME, last: lastRun, running: !!running, list };
}

// Täglich um BACKUP_TIME (HH:MM, Serverzeit); verpasste Sicherung (z. B. Server war aus) wird nachgeholt
function schedule() {
  if (!DIR || /^(aus|off|none)$/i.test(cfg.BACKUP_TIME)) return;
  const [hh, mm] = cfg.BACKUP_TIME.split(':').map(Number);
  const tick = () => {
    const now = new Date();
    const st = status();
    const lastDay = st.last?.ok ? dayStr(new Date(st.last.at)) : null;
    const due = now.getHours() > hh || (now.getHours() === hh && now.getMinutes() >= mm);
    if (due && lastDay !== dayStr(now)) run().catch(() => {});
  };
  setTimeout(tick, 60e3);
  setInterval(tick, 5 * 60e3).unref();
}

function register(api, auth) {
  const bad = (res, code, msg) => res.status(code).json({ error: msg });
  api.get('/backup', auth.requireAdmin, (req, res) => res.json(status()));
  api.post('/backup/run', auth.requireAdmin, async (req, res) => {
    const r = await run('von Hand');
    res.status(r.ok ? 200 : 500).json(r);
  });
  api.get('/backup/download/:file', auth.requireAdmin, (req, res) => {
    const f = String(req.params.file);
    if (!/^heft-\d{4}-\d{2}-\d{2}\.sqlite\.gz$/.test(f)) return bad(res, 404, 'Nicht gefunden.');
    const p = path.join(DIR, 'db', f);
    if (!fs.existsSync(p)) return bad(res, 404, 'Nicht gefunden.');
    res.download(p, f);
  });
}

module.exports = { run, status, schedule, register, keepSet };
