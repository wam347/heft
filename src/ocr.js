// Texterkennung (OCR) für gescannte Seiten mit Tesseract. Läuft nacheinander im Hintergrund;
// der erkannte Text wird zum Bild gespeichert und von der Suche gefunden. Gedrucktes klappt gut, Handschrift kaum.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const cfg = require('./config');
const db = require('./db');
const auth = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS image_text (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'wartet',   -- wartet | fertig | fehler
  text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

const LANG = process.env.OCR_LANG || 'deu+eng';
const OFF = /^(aus|off|none)$/i.test(LANG);
let available = null;
function isAvailable() {
  if (OFF) return Promise.resolve(false);
  if (available !== null) return Promise.resolve(available);
  return new Promise((resolve) => {
    execFile('tesseract', ['--version'], { timeout: 10000 }, (err) => {
      available = !err;
      if (err) console.warn('[ocr] Tesseract nicht gefunden – Texterkennung aus.');
      resolve(available);
    });
  });
}

let running = false;
async function work() {
  if (running) return;
  running = true;
  try {
    if (!(await isAvailable())) return;
    for (;;) {
      const row = db.prepare("SELECT id FROM image_text WHERE status = 'wartet' ORDER BY created_at LIMIT 1").get();
      if (!row) break;
      const file = path.join(cfg.IMG_DIR, row.id);
      const text = await new Promise((resolve) => {
        if (!fs.existsSync(file)) return resolve(null);
        execFile('tesseract', [file, 'stdout', '-l', LANG, '--psm', '3'], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? null : String(out)));
      });
      const clean = text == null ? '' : text.replace(/\f/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 100000);
      db.prepare('UPDATE image_text SET status = ?, text = ? WHERE id = ?').run(text == null ? 'fehler' : 'fertig', clean, row.id);
    }
  } finally {
    running = false;
  }
}

function queue(id) {
  if (OFF || !/^[a-f0-9]{32}\.(jpg|png)$/.test(id)) return;
  db.prepare("INSERT OR IGNORE INTO image_text (id) VALUES (?)").run(id);
  setImmediate(() => work().catch((e) => console.warn('[ocr]', e.message)));
}

const textOf = (id) => db.prepare("SELECT text FROM image_text WHERE id = ? AND status = 'fertig'").get(id)?.text || '';

function register(api) {
  api.get('/images/:id/text', auth.requireUser, (req, res) => {
    const r = db.prepare('SELECT status, text FROM image_text WHERE id = ?').get(String(req.params.id));
    res.json(r ? { status: r.status, text: r.text } : { status: 'keine' });
  });
}

// nach einem Neustart liegengebliebene Aufträge erledigen
setTimeout(() => work().catch(() => {}), 20000).unref();

module.exports = { queue, textOf, register, isAvailable };
