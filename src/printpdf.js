// Gemeinsame Bausteine für Druck-PDFs (Lernkarten, Vokabelbuch): Schrift DejaVu (auch Kyrillisch und Türkisch),
// Zeilenumbruch, Kopf mit Logo und Fußzeile.
const fs = require('fs');
const path = require('path');
const { PDFDocument, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const cfg = require('./config');

const FONT_DIR = path.dirname(require.resolve('dejavu-fonts-ttf/package.json'));
const FONT = fs.readFileSync(path.join(FONT_DIR, 'ttf', 'DejaVuSans.ttf'));
const FONT_BOLD = fs.readFileSync(path.join(FONT_DIR, 'ttf', 'DejaVuSans-Bold.ttf'));
const LOGO = path.join(__dirname, 'assets', 'jbs-logo.png');

const A4 = { w: 595.28, h: 841.89 };
const C = {
  ink: rgb(0.1, 0.12, 0.16),
  quiet: rgb(0.42, 0.45, 0.5),
  line: rgb(0.78, 0.8, 0.84),
  light: rgb(0.93, 0.95, 0.98),
  blue: rgb(0, 0.267, 0.58),
  red: rgb(1, 0, 0),
};

async function newDoc(title) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(title);
  doc.setAuthor('JBS Memmingen');
  doc.setCreator('JBS – digitales Lernportfolio');
  const fonts = { regular: await doc.embedFont(FONT, { subset: true }), bold: await doc.embedFont(FONT_BOLD, { subset: true }) };
  let logo = null;
  try { logo = await doc.embedPng(fs.readFileSync(LOGO)); } catch {}
  return { doc, fonts, logo };
}

// Zeichen, die DejaVu nicht kennt (z. B. Emoji), durch ? ersetzen, damit pdf-lib nicht abbricht
function safe(font, text) {
  let out = '';
  for (const ch of String(text ?? '')) {
    if (ch === '\t') { out += ' '; continue; }
    try { font.encodeText(ch); out += ch; } catch { out += '?'; }
  }
  return out;
}

// Text in Zeilen umbrechen (Absätze bleiben erhalten, überlange Wörter werden getrennt)
function wrap(text, font, size, width) {
  const lines = [];
  for (const para of safe(font, text).replace(/\r/g, '').split('\n')) {
    const words = para.split(/ +/);
    let cur = '';
    for (let w of words) {
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let n = w.length - 1;
        while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
        if (cur) { lines.push(cur); cur = ''; }
        lines.push(w.slice(0, n));
        w = w.slice(n);
      }
      const t = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) <= width) cur = t;
      else { lines.push(cur); cur = w; }
    }
    lines.push(cur);
  }
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// Kopfzeile einer Druckseite: kleines Logo, Titel, Untertitel
function header(page, { fonts, logo }, title, sub, w = page.getWidth()) {
  const h = page.getHeight();
  page.drawRectangle({ x: 0, y: h - 8, width: w, height: 8, color: C.blue });
  let x = 36;
  if (logo) {
    const lw = 74, lh = (logo.height / logo.width) * lw;
    page.drawImage(logo, { x: w - 36 - lw, y: h - 26 - lh, width: lw, height: lh });
  }
  page.drawText(safe(fonts.bold, title), { x, y: h - 46, size: 17, font: fonts.bold, color: C.blue });
  if (sub) page.drawText(safe(fonts.regular, sub), { x, y: h - 62, size: 9.5, font: fonts.regular, color: C.quiet });
  return h - 82;
}

function footer(doc, fonts, left) {
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const txt = `${i + 1} / ${pages.length}`;
    p.drawText(txt, { x: p.getWidth() - 36 - fonts.regular.widthOfTextAtSize(txt, 8), y: 20, size: 8, font: fonts.regular, color: C.quiet });
    if (left) p.drawText(safe(fonts.regular, left), { x: 36, y: 20, size: 8, font: fonts.regular, color: C.quiet });
  });
}

// Bild aus dem Bilderordner einbetten (zwischengespeichert je Dokument)
async function image(doc, cache, id) {
  if (!/^[a-f0-9]{32}\.(jpg|png)$/.test(id || '')) return null;
  if (cache.has(id)) return cache.get(id);
  let im = null;
  try {
    const buf = fs.readFileSync(path.join(cfg.IMG_DIR, id));
    im = id.endsWith('.png') ? await doc.embedPng(buf) : await doc.embedJpg(buf);
  } catch {}
  cache.set(id, im);
  return im;
}

function dashed(page, x1, y1, x2, y2) {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.5, color: C.line, dashArray: [4, 3] });
}

const stamp = () => new Date().toLocaleDateString('de-DE');

module.exports = { A4, C, newDoc, safe, wrap, header, footer, image, dashed, stamp };
