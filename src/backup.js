// Automatische Sicherung in einen Ordner (BACKUP_DIR), täglich zur eingestellten Uhrzeit.
//   db/heft-JJJJ-MM-TT.sqlite.gz   Datenbank (Aufbewahrung: 7 täglich, 4 wöchentlich, 6 monatlich)
//   db/heft-JJJJ-MM-TT_HHMMSS-von-hand.sqlite.gz bzw. …-vor-einspielen.sqlite.gz: eigene Dateien, damit die
//                                  Nachtsicherung vom selben Tag bleibt (je die 5 neuesten, höchstens 30 Tage)
//   dateien/…                      Spiegel aller Dateien (PDFs, Bilder, Downloads, Sprachnachrichten);
//                                  die Dateien ändern sich nie, deshalb wird nur Neues kopiert.
// Wiederherstellen: siehe README (Abschnitt Sicherung).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { spawn } = require('child_process');
const cfg = require('./config');
const db = require('./db');
const protokoll = require('./protokoll');

const DIR = cfg.BACKUP_DIR;
const NAME = /^heft-(\d{4})-(\d{2})-(\d{2})(?:_\d{6}-(von-hand|vor-einspielen))?\.sqlite\.gz$/;
const ZUSATZ = { 'von Hand': 'von-hand', 'vor dem Einspielen': 'vor-einspielen' };
const ZUSATZ_ANZAHL = 5;
const ZUSATZ_TAGE = 30;
const SKIP = new Set(['material', 'backup', 'tmp']);
let running = null;
let lastRun = null;

const pad = (n) => String(n).padStart(2, '0');
const dayStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function log(...a) {
  console.log('[sicherung]', ...a);
}

// Datenbank kopieren, ohne Gruppen-Chats und Protokoll (die werden nach 30 und 90 Tagen gelöscht, Sicherungen bleiben Monate)
async function snapshot(file) {
  await db.backup(file);
  require('./chat').stripFile(file);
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
function keepSet(files, now = new Date()) {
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
  // von Hand und vor dem Einspielen: je die neuesten, der Name sortiert nach Zeit
  const ab = new Date(now);
  ab.setDate(ab.getDate() - ZUSATZ_TAGE);
  for (const art of Object.values(ZUSATZ)) {
    const eigene = files.filter((f) => NAME.exec(f)?.[4] === art).sort().reverse();
    for (const f of eigene.slice(0, ZUSATZ_ANZAHL)) if (f.slice(5, 15) >= dayStr(ab)) keep.add(f);
  }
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
      const now = new Date();
      const zusatz = ZUSATZ[reason] ? `_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${ZUSATZ[reason]}` : '';
      const name = `heft-${dayStr(now)}${zusatz}.sqlite`;
      const tmp = path.join(dbDir, `.${name}`);
      await snapshot(tmp); // konsistenter Schnappschuss, auch während das Heft läuft
      const target = path.join(dbDir, `${name}.gz`);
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
      .map((f) => ({ file: f, bytes: fs.statSync(path.join(DIR, 'db', f)).size, art: NAME.exec(f)?.[4] || null }));
  } catch {}
  return { dir: DIR, time: cfg.BACKUP_TIME, last: lastRun, running: !!running, list };
}

// Täglich um BACKUP_TIME (HH:MM, Serverzeit); verpasste Sicherung (z. B. Server war aus) wird nachgeholt
function schedule() {
  if (!DIR || /^(aus|off|none)$/i.test(cfg.BACKUP_TIME)) return;
  const [hh, mm] = cfg.BACKUP_TIME.split(':').map(Number);
  const tick = () => {
    const now = new Date();
    const due = now.getHours() > hh || (now.getHours() === hh && now.getMinutes() >= mm);
    // Sicherungen von Hand zählen nicht: die tägliche kommt trotzdem
    if (due && !fs.existsSync(path.join(DIR, 'db', `heft-${dayStr(now)}.sqlite.gz`))) run().catch(() => {});
  };
  setTimeout(tick, 60e3);
  setInterval(tick, 5 * 60e3).unref();
}

// ---------- Herunterladen und Einspielen (wie bei Mainboard 3D) ----------
const RESTORE_FILE = `${cfg.DB_FILE}.restore`;
const tarRun = (args, opts = {}) =>
  new Promise((resolve, reject) => {
    const p = spawn('tar', args, { stdio: ['ignore', opts.stdout || 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `tar: Fehler ${code}`))));
    if (opts.onSpawn) opts.onSpawn(p);
  });

// Prüfen, ob eine Datei eine Datenbank des Lernportfolios ist
function checkDb(file) {
  const Database = require('better-sqlite3');
  let t;
  try {
    t = new Database(file, { readonly: true, fileMustExist: true });
    const tables = new Set(t.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    for (const need of ['users', 'classes', 'sheets', 'copies']) if (!tables.has(need)) throw new Error(`Tabelle ${need} fehlt`);
    return t.prepare('SELECT COUNT(*) n FROM users').get().n;
  } catch (e) {
    throw new Error(`Das ist keine Sicherung des Lernportfolios (${e.message}).`);
  } finally {
    try { t?.close(); } catch {}
  }
}

// Dateien (PDFs, Bilder, Downloads, Sprachnachrichten) aus einem Ordner zurückkopieren; vorhandene bleiben stehen
function copyBack(src, dst) {
  if (!fs.existsSync(src)) return 0;
  let n = 0;
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(ent.name) || ent.name.startsWith('heft.sqlite') || ent.name === 'geloescht.json') continue; // Merkliste: siehe loeschen.js
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) n += copyBack(s, d);
    else if (ent.isFile()) {
      fs.copyFileSync(s, d);
      n++;
    }
  }
  return n;
}

// Neustart, damit die eingespielte Datenbank geladen wird (Docker startet den Container wieder: restart: unless-stopped)
function restartSoon() {
  if (process.env.HEFT_NO_RESTART === '1') return;
  setTimeout(() => {
    log('Neustart nach dem Einspielen');
    process.exit(0);
  }, 800);
}

async function restoreFrom(file, filesDir, zurueck, user, name) {
  const users = checkDb(file);
  await run('vor dem Einspielen'); // Sicherheitskopie des jetzigen Stands
  require('./loeschen').vorEinspielen(file, filesDir, zurueck);
  const files = filesDir ? copyBack(filesDir, cfg.DATA_DIR) : 0;
  fs.copyFileSync(file, `${RESTORE_FILE}.part`);
  fs.renameSync(`${RESTORE_FILE}.part`, RESTORE_FILE);
  protokoll.merken(user, 'sicherung', `Sicherung eingespielt: ${name}${zurueck ? ', mit gelöschten Konten' : ''}`);
  protokoll.mitnehmen(); // die eingespielte Datenbank bringt kein Protokoll mit
  log(`Sicherung eingespielt (${users} Benutzer, ${files} Dateien) – Neustart`);
  return { users, files };
}

// Hochgeladene Sicherung ablegen und auspacken: komplett (.tar.gz), Datenbank (.sqlite.gz oder .sqlite)
async function auspacken(stream, tmp) {
  const kopf = (file) => {
    const head = Buffer.alloc(512);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, head, 0, 512, 0); } finally { fs.closeSync(fd); }
    return head;
  };
  const up = path.join(tmp, 'upload');
  await pipeline(stream, fs.createWriteStream(up));
  const head = kopf(up);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return { dbFile: up, filesDir: null };
  const plain = path.join(tmp, 'plain');
  await pipeline(fs.createReadStream(up), zlib.createGunzip(), fs.createWriteStream(plain));
  fs.rmSync(up);
  if (kopf(plain).toString('latin1', 257, 262) !== 'ustar') return { dbFile: plain, filesDir: null };
  const out = path.join(tmp, 'x');
  fs.mkdirSync(out);
  await tarRun(['-xf', plain, '-C', out, '--no-same-owner', '--no-same-permissions']);
  fs.rmSync(plain);
  const dbFile = path.join(out, 'heft.sqlite');
  if (!fs.existsSync(dbFile)) throw new Error('In der Datei fehlt heft.sqlite.');
  return { dbFile, filesDir: out };
}

// Zum Auswählen geöffnete Sicherung (Konto oder Klasse einzeln): höchstens eine, nach 30 Minuten wieder weg
const OFFEN = path.join(require('os').tmpdir(), `heft-auswahl-${cfg.PORT}`);
let offen = null;
function schliessen() {
  clearTimeout(offen?.timer);
  offen = null;
  fs.rmSync(OFFEN, { recursive: true, force: true });
}
async function oeffnen(stream, name, filesDir = null) {
  schliessen();
  const tmp = path.join(OFFEN, require('crypto').randomBytes(12).toString('hex'));
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  try {
    const x = await auspacken(stream, tmp);
    checkDb(x.dbFile);
    const teil = require('./teilsicherung');
    teil.vorbereiten(x.dbFile);
    const inhalt = teil.inhalt(x.dbFile);
    offen = { token: path.basename(tmp), file: x.dbFile, filesDir: x.filesDir || filesDir, timer: setTimeout(schliessen, 30 * 60e3).unref() };
    return { token: offen.token, name, mitDateien: !!offen.filesDir, ...inhalt };
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

function register(api, auth) {
  schliessen(); // Reste nach einem Neustart
  const bad = (res, code, msg) => res.status(code).json({ error: msg });

  // Komplette Sicherung jetzt herunterladen: Datenbank + alle Dateien als .tar.gz
  api.get('/backup/komplett.tar.gz', auth.requireAdmin, async (req, res) => {
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'heft-sicherung-'));
    try {
      await snapshot(path.join(tmp, 'heft.sqlite'));
      const entries = fs.readdirSync(cfg.DATA_DIR).filter((n) => !SKIP.has(n) && !n.startsWith('heft.sqlite') && !n.startsWith('.'));
      protokoll.merken(req.user, 'sicherung', 'Sicherung des gesamten Lernportfolios heruntergeladen');
      res.set('Content-Type', 'application/gzip');
      res.set('Content-Disposition', `attachment; filename="lernportfolio-sicherung-${dayStr(new Date())}.tar.gz"`);
      await tarRun(['-czf', '-', '-C', tmp, 'heft.sqlite', '-C', cfg.DATA_DIR, ...entries], {
        stdout: 'pipe',
        onSpawn: (p) => {
          p.stdout.pipe(res);
          req.on('close', () => p.kill());
        },
      });
    } catch (e) {
      log('Herunterladen fehlgeschlagen:', e.message);
      if (!res.headersSent) bad(res, 500, e.message);
      else res.destroy();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // Sicherung einspielen: hochgeladene Datei (komplett .tar.gz, Datenbank .sqlite.gz oder .sqlite)
  api.post('/backup/einspielen', auth.requireAdmin, async (req, res) => {
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'heft-einspielen-'));
    try {
      const { dbFile, filesDir } = await auspacken(req, tmp);
      const r = await restoreFrom(dbFile, filesDir, req.query.geloeschte === 'zurueck', req.user, 'hochgeladene Datei');
      res.json({ ok: true, ...r, restart: true });
      restartSoon();
    } catch (e) {
      bad(res, 400, e.message);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // eine automatische Sicherung aus der Liste zurückholen (Dateien aus dem Sicherungsordner werden ergänzt)
  api.post('/backup/einspielen/:file', auth.requireAdmin, async (req, res) => {
    const f = String(req.params.file);
    const p = path.join(DIR, 'db', f);
    if (!NAME.test(f) || !fs.existsSync(p)) return bad(res, 404, 'Nicht gefunden.');
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'heft-einspielen-'));
    try {
      const plain = path.join(tmp, 'heft.sqlite');
      await pipeline(fs.createReadStream(p), zlib.createGunzip(), fs.createWriteStream(plain));
      const r = await restoreFrom(plain, path.join(DIR, 'dateien'), req.query.geloeschte === 'zurueck', req.user, f);
      res.json({ ok: true, ...r, restart: true });
      restartSoon();
    } catch (e) {
      bad(res, 400, e.message);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // Ein Konto oder eine Klasse einzeln: Sicherung öffnen (Liste oder hochgeladen), auswählen, zurückholen
  api.post('/backup/auswahl', auth.requireAdmin, async (req, res) => {
    try { res.json(await oeffnen(req, 'Hochgeladene Sicherung')); } catch (e) { bad(res, 400, e.message); }
  });
  api.post('/backup/auswahl/:file', auth.requireAdmin, async (req, res) => {
    const f = String(req.params.file);
    const p = path.join(DIR, 'db', f);
    if (!NAME.test(f) || !fs.existsSync(p)) return bad(res, 404, 'Nicht gefunden.');
    try { res.json(await oeffnen(fs.createReadStream(p), f, path.join(DIR, 'dateien'))); } catch (e) { bad(res, 400, e.message); }
  });
  api.delete('/backup/auswahl', auth.requireAdmin, (_req, res) => {
    schliessen();
    res.json({ ok: true });
  });
  api.post('/backup/teil', auth.requireAdmin, async (req, res) => {
    const { token, art, id, konten } = req.body || {};
    if (!offen || token !== offen.token) return bad(res, 409, 'Die Sicherung ist nicht mehr geöffnet. Bitte noch einmal auswählen.');
    if (!['konto', 'klasse'].includes(art) || !Number.isInteger(id)) return bad(res, 400, 'Bitte ein Konto oder eine Klasse auswählen.');
    const { file, filesDir } = offen;
    const vorher = await run('vor dem Einspielen');
    if (!vorher.ok) return bad(res, 500, `Der jetzige Stand ließ sich nicht sichern, deshalb wurde nichts geändert: ${vorher.error}`);
    if (!fs.existsSync(file)) return bad(res, 409, 'Die Sicherung ist nicht mehr geöffnet. Bitte noch einmal auswählen.');
    const { zurueckholen, inhalt, Hinweis } = require('./teilsicherung');
    try {
      const r = zurueckholen({ file, filesDir, art, id, konten: konten === true, admin: req.user.id });
      log(`einzeln zurückgeholt: ${art}, ${r.blaetter} Blätter, ${r.dateien} Dateien`);
      protokoll.merken(req.user, 'sicherung', art === 'konto' ? 'Ein Konto aus einer Sicherung zurückgeholt' : 'Eine Klasse aus einer Sicherung zurückgeholt');
      if (art === 'klasse') require('./sync').syncAll().catch(() => {});
      res.json({ ok: true, ...r, inhalt: inhalt(file) });
    } catch (e) {
      if (!(e instanceof Hinweis)) console.error('[sicherung]', e);
      bad(res, e instanceof Hinweis ? 409 : 500, e instanceof Hinweis ? e.message : `Zurückholen fehlgeschlagen, es wurde nichts geändert: ${e.message}`);
    }
  });

  api.get('/backup', auth.requireAdmin, (req, res) => res.json(status()));
  api.post('/backup/run', auth.requireAdmin, async (req, res) => {
    const r = await run('von Hand');
    res.status(r.ok ? 200 : 500).json(r);
  });
  api.get('/backup/download/:file', auth.requireAdmin, (req, res) => {
    const f = String(req.params.file);
    if (!NAME.test(f)) return bad(res, 404, 'Nicht gefunden.');
    const p = path.join(DIR, 'db', f);
    if (!fs.existsSync(p)) return bad(res, 404, 'Nicht gefunden.');
    protokoll.merken(req.user, 'sicherung', `Sicherung der Datenbank heruntergeladen: ${f}`);
    res.download(p, f);
  });
}

module.exports = { run, status, schedule, register, keepSet };
