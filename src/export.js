// PDF-Export: Schreibebenen werden ins Blatt "eingebrannt", die Notizfläche verbreitert die Seite.
const fs = require('fs');
const path = require('path');
const { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, PDFDict, PDFArray, PDFRef, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const db = require('./db');
const cfg = require('./config');
const auth = require('./auth');

const FONT_DIR = path.dirname(require.resolve('dejavu-fonts-ttf/package.json'));
const FONT = fs.readFileSync(path.join(FONT_DIR, 'ttf', 'DejaVuSans.ttf'));
const FONT_BOLD = fs.readFileSync(path.join(FONT_DIR, 'ttf', 'DejaVuSans-Bold.ttf'));

const A4 = { w: 595.28, h: 841.89 };
const LINE = 1.25; // Zeilenhöhe der Textfelder (wie im Browser)

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return rgb(0, 0, 0);
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function strokeToSvgPath(pts, poly = false) {
  if (!pts || pts.length < 2) return null;
  const p = [];
  for (let i = 0; i < pts.length; i += 2) p.push([pts[i], pts[i + 1]]);
  if (p.length === 1) return `M ${p[0][0]} ${p[0][1]} L ${p[0][0] + 0.1} ${p[0][1] + 0.1}`;
  let d = `M ${p[0][0]} ${p[0][1]}`;
  // erkannte Formen: gerade Kanten
  if (poly) return d + p.slice(1).map(([x, y]) => ` L ${x} ${y}`).join('');
  for (let i = 1; i < p.length - 1; i++) {
    const mx = (p[i][0] + p[i + 1][0]) / 2;
    const my = (p[i][1] + p[i + 1][1]) / 2;
    d += ` Q ${p[i][0]} ${p[i][1]} ${mx} ${my}`;
  }
  const last = p[p.length - 1];
  d += ` L ${last[0]} ${last[1]}`;
  return d;
}

function layerData(copyId, kind) {
  const row = db.prepare('SELECT data FROM layers WHERE copy_id = ? AND kind = ?').get(copyId, kind);
  if (!row) return { pages: [] };
  try {
    return JSON.parse(row.data);
  } catch {
    return { pages: [] };
  }
}

// Wie weit reicht der Inhalt rechts über die Seite hinaus?
function usedNotesWidth(pageW, ...pageLayers) {
  let maxX = pageW;
  for (const pl of pageLayers) {
    if (!pl) continue;
    for (const s of pl.strokes || []) {
      for (let i = 0; i < (s.pts || []).length; i += 2) maxX = Math.max(maxX, s.pts[i] + (s.w || 2));
    }
    for (const im of pl.images || []) maxX = Math.max(maxX, (im.x || 0) + (im.w || 0));
    for (const t of pl.texts || []) {
      const lines = String(t.t || '').split('\n');
      const longest = Math.max(...lines.map((l) => l.length));
      maxX = Math.max(maxX, t.x + longest * (t.s || 12) * 0.6);
    }
  }
  return maxX > pageW + 1 ? Math.ceil(maxX - pageW + 24) : 0;
}

function drawTemplate(page, template, x0, w, h) {
  const grey = rgb(0.82, 0.85, 0.9);
  if (template === 'kariert') {
    for (let x = x0 + 14.17; x < x0 + w; x += 14.17) page.drawLine({ start: { x, y: 0 }, end: { x, y: h }, thickness: 0.4, color: grey });
    for (let y = 14.17; y < h; y += 14.17) page.drawLine({ start: { x: x0, y }, end: { x: x0 + w, y }, thickness: 0.4, color: grey });
  } else if (template === 'liniert') {
    for (let y = h - 70; y > 40; y -= 24) page.drawLine({ start: { x: x0 + 40, y }, end: { x: x0 + w - 40, y }, thickness: 0.5, color: grey });
  } else if (template === 'punktiert') {
    const dot = rgb(0.66, 0.7, 0.78);
    for (let x = x0 + 14.17; x < x0 + w; x += 14.17) for (let y = h - 14.17; y > 0; y -= 14.17) page.drawCircle({ x, y, size: 0.6, color: dot });
  } else if (template === 'millimeter') {
    const mm = 72 / 25.4;
    for (let k = 1; k * mm < w; k++) {
      const x = x0 + k * mm;
      page.drawLine({ start: { x, y: 0 }, end: { x, y: h }, thickness: k % 10 ? 0.15 : 0.5, color: rgb(0.88, 0.66, 0.63), opacity: k % 10 ? (k % 5 ? 0.35 : 0.6) : 1 });
    }
    for (let k = 1; k * mm < h; k++) {
      const y = h - k * mm;
      page.drawLine({ start: { x: x0, y }, end: { x: x0 + w, y }, thickness: k % 10 ? 0.15 : 0.5, color: rgb(0.88, 0.66, 0.63), opacity: k % 10 ? (k % 5 ? 0.35 : 0.6) : 1 });
    }
  } else if (template === 'cornell') {
    const red = rgb(0.89, 0.63, 0.66);
    const sum = h * 0.18;
    for (let y = h - 24; y > sum; y -= 24) page.drawLine({ start: { x: x0, y }, end: { x: x0 + w, y }, thickness: 0.5, color: grey });
    page.drawLine({ start: { x: x0 + w * 0.27, y: h }, end: { x: x0 + w * 0.27, y: sum }, thickness: 1.5, color: red });
    page.drawLine({ start: { x: x0, y: sum }, end: { x: x0 + w, y: sum }, thickness: 1.5, color: red });
  } else if (template === 'isometrisch') {
    const g = 14.17 * 0.866;
    const t = Math.tan(Math.PI / 6);
    for (let x = x0 + g; x < x0 + w; x += g) page.drawLine({ start: { x, y: 0 }, end: { x, y: h }, thickness: 0.4, color: grey });
    const step = g / Math.cos(Math.PI / 6);
    for (let c = -w * t; c < h + w * t; c += step) {
      page.drawLine({ start: { x: x0, y: c }, end: { x: x0 + w, y: c + w * t }, thickness: 0.4, color: grey });
      page.drawLine({ start: { x: x0, y: c }, end: { x: x0 + w, y: c - w * t }, thickness: 0.4, color: grey });
    }
  }
}

// Bilder einer Ebene einbetten (vor dem Zeichnen, weil pdf-lib dafür async ist)
async function embedImages(out, ...layers) {
  const map = new Map();
  for (const l of layers) {
    for (const p of l?.pages || []) {
      for (const im of p?.images || []) {
        if (map.has(im.src) || !/^[a-f0-9]{32}\.(jpg|png)$/.test(im.src || '')) continue;
        const file = path.join(cfg.IMG_DIR, im.src);
        if (!fs.existsSync(file)) continue;
        try {
          const bytes = fs.readFileSync(file);
          map.set(im.src, im.src.endsWith('.png') ? await out.embedPng(bytes) : await out.embedJpg(bytes));
        } catch {
          /* defektes Bild überspringen */
        }
      }
    }
  }
  return map;
}

function drawLayer(page, pl, pageH, font, imgs) {
  if (!pl) return;
  for (const im of pl.images || []) {
    const e = imgs?.get(im.src);
    if (e) page.drawImage(e, { x: im.x, y: pageH - im.y - im.h, width: im.w, height: im.h });
  }
  for (const s of pl.strokes || []) {
    const d = strokeToSvgPath(s.pts, s.k === 'poly');
    if (!d) continue;
    page.drawSvgPath(d, {
      x: 0,
      y: pageH,
      borderColor: hexToRgb(s.c),
      borderWidth: s.w || 2,
      borderOpacity: s.a ?? 1,
      borderLineCap: 1,
    });
  }
  for (const t of pl.texts || []) {
    const size = t.s || 12;
    String(t.t || '')
      .split('\n')
      .forEach((line, i) => {
        if (!line) return;
        page.drawText(line, {
          x: t.x + 2,
          y: pageH - (t.y + 2 + size * 0.95 + i * size * LINE),
          size,
          font,
          color: hexToRgb(t.c),
        });
      });
  }
}

// Hängt die Seiten einer Kopie an das Zieldokument an. Gibt die Anzahl Seiten zurück.
async function appendCopy(out, copyId, fonts) {
  const copy = db
    .prepare(
      `SELECT c.*, s.kind, s.title, s.template, v.pdf_file, v.pages_json, v.fields_json, v.meta_json FROM copies c
       JOIN sheets s ON s.id = c.sheet_id LEFT JOIN versions v ON v.id = c.version_id WHERE c.id = ?`
    )
    .get(copyId);
  if (!copy) return 0;
  if (copy.kind === 'webapp') return appendWebapp(out, copy, fonts);
  const student = layerData(copyId, 'student');
  const teacher = layerData(copyId, 'teacher');

  const fields = JSON.parse(copy.fields_json || '[]');
  const evaluated = ['abgegeben', 'korrigiert'].includes(copy.status) && copy.results_json;
  const results = evaluated ? JSON.parse(copy.results_json) : null;
  let srcPages = [];
  let srcLinks = [];
  let sizes;
  if (copy.kind === 'pdf' && copy.pdf_file) {
    const src = await PDFDocument.load(fs.readFileSync(path.join(cfg.PDF_DIR, copy.pdf_file)), { ignoreEncryption: true });
    // Seite für Seite einbetten: leere Seiten ohne Inhalt würden sonst den ganzen Export abbrechen
    srcPages = [];
    for (const k of src.getPageIndices()) {
      const pg = src.getPage(k);
      srcLinks[k] = readLinks(src, pg);
      if (!pg.node.Contents()) {
        srcPages.push(null);
        continue;
      }
      try {
        srcPages.push(await out.embedPage(pg));
      } catch {
        srcPages.push(null);
      }
    }
    sizes = JSON.parse(copy.pages_json);
  } else {
    const n = Math.max(1, student.pages?.length || 1, teacher.pages?.length || 1);
    sizes = Array.from({ length: n }, () => A4);
  }

  const imgs = await embedImages(out, student, teacher);
  const head = (await require('./kopf').view(copyId)).items;
  const firstPage = out.getPageCount();
  sizes.forEach((size, i) => {
    const sp = student.pages?.[i];
    const tp = teacher.pages?.[i];
    const notesW = usedNotesWidth(size.w, sp, tp);
    const page = out.addPage([size.w + notesW, size.h]);
    if (srcPages[i]) page.drawPage(srcPages[i], { x: 0, y: 0, width: size.w, height: size.h });
    else if (copy.kind !== 'pdf') drawTemplate(page, sp?.tpl || copy.template, 0, size.w, size.h);
    if (notesW) {
      page.drawLine({
        start: { x: size.w, y: 0 },
        end: { x: size.w, y: size.h },
        thickness: 0.75,
        color: rgb(0.75, 0.78, 0.84),
      });
    }
    for (const t of head) if (t.page === i) page.drawText(t.t, { x: t.x, y: size.h - t.y, size: t.s, font: fonts.regular, color: hexToRgb('1f5fd1') });
    drawLayer(page, sp, size.h, fonts.regular, imgs);
    drawFields(page, i, fields, student.answers || {}, results, size.h, fonts.regular);
    drawLayer(page, tp, size.h, fonts.regular, imgs);
  });
  // Links des Originals bleiben anklickbar (auch Sprünge innerhalb des Blatts)
  srcLinks.forEach((links, i) => {
    if (!links || !links.length || i >= sizes.length) return;
    addLinks(out, out.getPage(firstPage + i), links, (k) => (k < sizes.length ? out.getPage(firstPage + k).ref : null));
  });
  return sizes.length;
}


// Links eines Original-PDFs lesen: [{rect:[x1,y1,x2,y2] (relativ zur Seite), uri} | {rect, page}]
function readLinks(src, pg) {
  const out = [];
  try {
    const annots = pg.node.Annots();
    if (!annots) return out;
    const mb = pg.getMediaBox();
    const pageRefs = src.getPages().map((p) => p.ref);
    for (let k = 0; k < annots.size(); k++) {
      const a = annots.lookup(k);
      if (!(a instanceof PDFDict) || String(a.get(PDFName.of('Subtype'))) !== '/Link') continue;
      const r = a.lookup(PDFName.of('Rect'));
      if (!(r instanceof PDFArray)) continue;
      const nums = r.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : Number(n.toString())));
      const rect = [nums[0] - mb.x, nums[1] - mb.y, nums[2] - mb.x, nums[3] - mb.y];
      const act = a.lookup(PDFName.of('A'));
      let dest = a.get(PDFName.of('Dest'));
      if (act instanceof PDFDict) {
        const type = String(act.get(PDFName.of('S')));
        if (type === '/URI') {
          const u = act.lookup(PDFName.of('URI'));
          const uri = u && (u.decodeText ? u.decodeText() : String(u));
          if (uri && /^(https?:|mailto:)/i.test(uri)) out.push({ rect, uri });
          continue;
        }
        if (type === '/GoTo') dest = act.get(PDFName.of('D'));
      }
      const d = dest instanceof PDFRef ? src.context.lookup(dest) : dest;
      if (d instanceof PDFArray && d.get(0) instanceof PDFRef) {
        const idx = pageRefs.findIndex((ref) => ref === d.get(0) || String(ref) === String(d.get(0)));
        if (idx >= 0) out.push({ rect, page: idx });
      }
    }
  } catch {
    /* Links sind nur eine Zugabe */
  }
  return out;
}

// Links auf die Ausgabeseite setzen (page: Index innerhalb derselben Kopie → Seite im Export)
function addLinks(out, page, links, pageRefOf) {
  for (const l of links) {
    let action;
    if (l.uri) action = out.context.obj({ Type: 'Action', S: 'URI', URI: PDFString.of(l.uri) });
    else {
      const ref = pageRefOf(l.page);
      if (!ref) continue;
      action = out.context.obj({ S: 'GoTo', D: [ref, 'Fit'] });
    }
    const annot = out.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: l.rect, Border: [0, 0, 0], A: action });
    page.node.addAnnot(out.context.register(annot));
  }
}

// Antworten der Selbstkontrolle; nach der Auswertung mit Haken bzw. Kreuz.
function drawFields(page, pageIndex, fields, answers, results, pageH, font) {
  const green = rgb(0.1, 0.55, 0.23);
  const red = rgb(0.83, 0.18, 0.18);
  const blue = rgb(0.12, 0.37, 0.82);
  for (const f of fields.filter((x) => x.page === pageIndex)) {
    const a = answers[f.id];
    const ok = results ? results[f.id] : undefined;
    const size = f.lh ? Math.min(13, f.lh * 0.55) : Math.max(8, Math.min(13, f.h * 0.6));
    if (f.type === 'check') {
      const cx = f.x + f.w / 2;
      const cy = pageH - (f.y + f.h / 2);
      if (a) page.drawText('✕', { x: cx - size * 0.35, y: cy - size * 0.35, size, font, color: blue });
    } else if (a) {
      const lines = String(a).split('\n');
      lines.forEach((line, k) => {
        if (!line) return;
        // Schreiblinien: jede Zeile knapp über ihre Linie
        const y = f.lh ? f.y + (k + 1) * f.lh - f.lh * 0.28 : f.y + 3 + size * 0.95 + k * size * LINE;
        page.drawText(line, { x: f.x + 3, y: pageH - y, size, font, color: blue, maxWidth: f.w });
      });
    }
    if (ok === true || ok === false) {
      const mx = f.type === 'check' ? f.x - 12 : f.x + f.w + 3;
      page.drawText(ok ? '✓' : '✗', { x: mx, y: pageH - (f.y + f.h / 2) - 5, size: 12, font, color: ok ? green : red });
    }
  }
}

// Text auf eine Breite umbrechen
function wrap(text, font, size, width) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(test, size) <= width || !line) line = test;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

// Webapp-Seite(n): Titel, Ergebnis und die Auswertung des letzten Versuchs
function appendWebapp(out, copy, fonts) {
  const ink = rgb(0.1, 0.12, 0.16);
  const quiet = rgb(0.4, 0.43, 0.48);
  const green = rgb(0.1, 0.55, 0.23);
  const red = rgb(0.83, 0.18, 0.18);
  const grid = rgb(0.85, 0.87, 0.9);
  const meta = JSON.parse(copy.meta_json || '{}');
  let page = out.addPage([A4.w, A4.h]);
  let count = 1;
  page.drawText('Webapp', { x: 56, y: A4.h - 80, size: 11, font: fonts.regular, color: quiet });
  page.drawText(copy.title, { x: 56, y: A4.h - 108, size: 20, font: fonts.bold, color: ink });
  let y = A4.h - 150;
  const line = (label, value) => {
    page.drawText(label, { x: 56, y, size: 11, font: fonts.regular, color: quiet });
    page.drawText(String(value), { x: 170, y, size: 11, font: fonts.regular, color: ink });
    y -= 20;
  };
  line('Status', copy.status);
  line('Bestes Ergebnis', copy.score != null ? `${fmtNum(copy.score)}${copy.max_score != null ? ' von ' + fmtNum(copy.max_score) : ''} Punkte` : 'noch keines');
  if (copy.result_at) line('Zuletzt gespielt', new Date(copy.result_at.replace(' ', 'T') + 'Z').toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }));
  if (meta.url && /^https?:/.test(meta.url)) line('Adresse', meta.url.slice(0, 70));

  let rows = null;
  try {
    rows = JSON.parse(copy.results_json || 'null');
  } catch {
    rows = null;
  }
  if (!Array.isArray(rows) || !rows.length) return count;
  rows = rows.filter((r) => r && typeof r === 'object');
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const label = { nr: 'Nr.', frage: 'Frage', antwort: 'Antwort', loesung: 'Lösung', richtig: '', punkte: 'Punkte' };
  // Spaltenbreiten: Nr. und Haken schmal, Frage breit, Rest gleich
  const left = 56;
  const total = A4.w - 112;
  const fixed = { nr: 28, richtig: 22, punkte: 46 };
  const flexKeys = keys.filter((k) => !(k in fixed));
  const fixedSum = keys.filter((k) => k in fixed).reduce((a, k) => a + fixed[k], 0);
  const weights = Object.fromEntries(flexKeys.map((k) => [k, k === 'frage' ? 2 : 1]));
  const wsum = flexKeys.reduce((a, k) => a + weights[k], 0) || 1;
  const widths = keys.map((k) => (k in fixed ? fixed[k] : ((total - fixedSum) * weights[k]) / wsum));
  const size = 9.5;
  const lh = size * 1.3;
  const cell = (v) => (v === true ? '✓' : v === false ? '✗' : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

  const header = () => {
    let x = left;
    keys.forEach((k, idx) => {
      page.drawText(label[k] ?? k, { x: x + 3, y, size: 9, font: fonts.bold, color: quiet });
      x += widths[idx];
    });
    y -= 6;
    page.drawLine({ start: { x: left, y }, end: { x: left + total, y }, thickness: 0.8, color: grid });
    y -= size + 5;
  };

  y -= 16;
  page.drawText('Auswertung des letzten Versuchs', { x: left, y, size: 13, font: fonts.bold, color: ink });
  y -= 24;
  header();
  for (const r of rows) {
    const cols = keys.map((k, idx) => wrap(cell(r[k]), fonts.regular, size, widths[idx] - 6));
    const n = Math.max(...cols.map((c) => c.length));
    if (y - (n - 1) * lh - 12 < 50) {
      page = out.addPage([A4.w, A4.h]);
      count++;
      y = A4.h - 70;
      header();
    }
    let x = left;
    cols.forEach((c, idx) => {
      const k = keys[idx];
      const color = k === 'richtig' ? (r[k] ? green : red) : ink;
      c.forEach((text, n) => page.drawText(text, { x: x + 3, y: y - n * lh, size: k === 'richtig' ? 11 : size, font: fonts.regular, color }));
      x += widths[idx];
    });
    const bottom = y - (n - 1) * lh - 6;
    page.drawLine({ start: { x: left, y: bottom }, end: { x: left + total, y: bottom }, thickness: 0.5, color: grid });
    y = bottom - size - 5;
  }
  return count;
}

// Lesezeichen (Inhaltsverzeichnis in der Seitenleiste des PDF-Programms): Abschnitt → Blätter
// front: Lesezeichen ganz oben (Deckblatt, Inhalt); eine Überschrift mit page springt auf diese Seite
// (Inhaltsseite des Lernfelds), sonst auf das erste Blatt darunter
function addOutline(out, tocEntries, startOf, front = []) {
  const pages = out.getPages();
  const ctx = out.context;
  const groups = [];
  for (const e of tocEntries) {
    if (e.heading) groups.push({ title: e.heading, page: e.page, items: [] });
    else if (e.copy && groups.length) groups[groups.length - 1].items.push(e.copy);
  }
  if (!groups.length && !front.length) return;
  const rootRef = ctx.nextRef();
  const dest = (idx) => ctx.obj([pages[idx].ref, 'XYZ', null, null, null]);
  const linkSiblings = (nodes) => {
    nodes.forEach((n, i) => {
      if (i > 0) n.dict.set(PDFName.of('Prev'), nodes[i - 1].ref);
      if (i < nodes.length - 1) n.dict.set(PDFName.of('Next'), nodes[i + 1].ref);
    });
  };
  const top = groups.map((g) => {
    const ref = ctx.nextRef();
    const first = g.items.find((c) => startOf.has(c.id));
    const dict = ctx.obj({ Title: PDFHexString.fromText(g.title), Parent: rootRef });
    if (g.page != null && pages[g.page]) dict.set(PDFName.of('Dest'), dest(g.page));
    else if (first) dict.set(PDFName.of('Dest'), dest(startOf.get(first.id)));
    const kids = g.items
      .filter((c) => startOf.has(c.id))
      .map((c) => ({
        ref: ctx.nextRef(),
        dict: ctx.obj({ Title: PDFHexString.fromText(c.title), Parent: ref, Dest: dest(startOf.get(c.id)) }),
      }));
    linkSiblings(kids);
    if (kids.length) {
      dict.set(PDFName.of('First'), kids[0].ref);
      dict.set(PDFName.of('Last'), kids[kids.length - 1].ref);
      dict.set(PDFName.of('Count'), PDFNumber.of(kids.length));
    }
    for (const k of kids) ctx.assign(k.ref, k.dict);
    return { ref, dict };
  });
  const head = front.filter((f) => pages[f.page]).map((f) => ({ ref: ctx.nextRef(), dict: ctx.obj({ Title: PDFHexString.fromText(f.title), Parent: rootRef, Dest: dest(f.page) }) }));
  top.unshift(...head);
  linkSiblings(top);
  for (const t of top) ctx.assign(t.ref, t.dict);
  ctx.assign(
    rootRef,
    ctx.obj({ Type: 'Outlines', First: top[0].ref, Last: top[top.length - 1].ref, Count: top.length })
  );
  out.catalog.set(PDFName.of('Outlines'), rootRef);
  out.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

function fmtNum(n) {
  return Number.isInteger(n) ? String(n) : Number(n).toLocaleString('de-DE', { maximumFractionDigits: 1 });
}

// Gemeinsame Seite: Hintergrund (Arbeitsblatt oder Vorlage) und die gemeinsame Ebene
async function appendBoard(out, boardId, fonts) {
  const { layerOf, pagesOf } = require('./boards');
  const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId);
  if (!board) return 0;
  const sizes = pagesOf(board);
  const layer = layerOf(board);
  let srcPages = [];
  if (board.version_id) {
    const v = db.prepare('SELECT pdf_file FROM versions WHERE id = ?').get(board.version_id);
    if (v) {
      const src = await PDFDocument.load(fs.readFileSync(path.join(cfg.PDF_DIR, v.pdf_file)), { ignoreEncryption: true });
      for (const k of src.getPageIndices()) {
        const pg = src.getPage(k);
        srcPages.push(pg.node.Contents() ? await out.embedPage(pg) : null);
      }
    }
  }
  const imgs = await embedImages(out, layer);
  const fields = board.version_id ? JSON.parse(db.prepare('SELECT fields_json FROM versions WHERE id = ?').get(board.version_id)?.fields_json || '[]') : [];
  sizes.forEach((size, i) => {
    const lp = layer.pages[i];
    const notesW = usedNotesWidth(size.w, lp);
    const page = out.addPage([size.w + notesW, size.h]);
    if (srcPages[i]) page.drawPage(srcPages[i], { x: 0, y: 0, width: size.w, height: size.h });
    else if (!board.version_id) drawTemplate(page, lp?.tpl || board.template, 0, size.w, size.h);
    if (notesW) page.drawLine({ start: { x: size.w, y: 0 }, end: { x: size.w, y: size.h }, thickness: 0.75, color: rgb(0.75, 0.78, 0.84) });
    drawLayer(page, lp, size.h, fonts.regular, imgs);
    if (fields.length) drawFields(page, i, fields, layer.answers || {}, null, size.h, fonts.regular);
  });
  return sizes.length;
}

async function exportBoard(boardId) {
  const { out, fonts } = await newDoc();
  await appendBoard(out, boardId, fonts);
  return Buffer.from(await out.save());
}

// ---------- Dokumentation eines Auftrags ----------
const DOC = { x: 56, top: 70, bottom: 60, w: 595.28 - 112 };
// Text umbrechen und auf A4-Seiten verteilen; liefert je Seite eine Liste von Zeilen
function layoutJobDoc(groupId, fonts) {
  const STYLE = {
    title: { f: 'bold', s: 20, c: 'blue', before: 0 }, meta: { f: 'regular', s: 9.5, c: 'quiet', before: 4 },
    h: { f: 'bold', s: 14, c: 'blue', before: 16 }, label: { f: 'bold', s: 10.5, c: 'ink', before: 8 },
    p: { f: 'regular', s: 11, c: 'ink', before: 2 }, choice: { f: 'regular', s: 11, c: 'ink', before: 5 },
  };
  const wrap = (text, font, size, width) => {
    const out = [];
    for (const para of String(text).replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000b-\u001f]/g, '').split('\n')) {
      let line = '';
      for (let word of para.split(/ +/)) {
        const fits = (t) => font.widthOfTextAtSize(t, size) <= width;
        if (fits(line ? `${line} ${word}` : word)) { line = line ? `${line} ${word}` : word; continue; }
        if (line) out.push(line);
        while (!fits(word)) { // sehr lange Wörter, z. B. Pfade
          let n = 1;
          while (n < word.length && fits(word.slice(0, n + 1))) n++;
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        line = word;
      }
      out.push(line);
    }
    return out;
  };
  const pages = [[]];
  let y = A4.h - DOC.top;
  const blocks = require('./auftrag').docBlocks(groupId);
  blocks.forEach((b, i) => {
    const st = STYLE[b.k], lh = st.s * 1.35;
    const lines = wrap(b.k === 'choice' ? `${b.t}  →  ${b.v}` : b.t, fonts[st.f], st.s, DOC.w);
    y -= st.before;
    // Überschriften nicht allein am Seitenende stehen lassen
    const keep = b.k === 'h' ? 70 : b.k === 'label' ? 36 : lh;
    if (y - keep < DOC.bottom && i) { pages.push([]); y = A4.h - DOC.top; }
    for (const t of lines) {
      if (y - lh < DOC.bottom) { pages.push([]); y = A4.h - DOC.top; }
      y -= lh;
      pages[pages.length - 1].push({ t, y, ...st });
    }
  });
  return pages;
}
function appendJobDoc(out, groupId, fonts) {
  const colors = { ink: rgb(0.1, 0.12, 0.16), quiet: rgb(0.4, 0.43, 0.48), blue: rgb(0, 0.267, 0.58) };
  for (const lines of layoutJobDoc(groupId, fonts)) {
    const page = out.addPage([A4.w, A4.h]);
    page.drawRectangle({ x: 0, y: A4.h - 14, width: A4.w, height: 14, color: colors.blue });
    for (const l of lines) if (l.t) page.drawText(l.t, { x: DOC.x, y: l.y, size: l.s, font: fonts[l.f], color: colors[l.c] });
  }
}
async function exportJobDoc(groupId) {
  const { out, fonts } = await newDoc();
  appendJobDoc(out, groupId, fonts);
  const g = db.prepare('SELECT board_id FROM job_groups WHERE id = ?').get(groupId);
  if (g?.board_id && db.prepare('SELECT 1 FROM board_items WHERE board_id = ? AND deleted = 0 LIMIT 1').get(g.board_id)) await appendBoard(out, g.board_id, fonts);
  return Buffer.from(await out.save());
}

async function newDoc() {
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const fonts = {
    regular: await out.embedFont(FONT, { subset: true }),
    bold: await out.embedFont(FONT_BOLD, { subset: true }),
  };
  return { out, fonts };
}

async function exportCopy(copyId) {
  const { out, fonts } = await newDoc();
  await appendCopy(out, copyId, fonts);
  return Buffer.from(await out.save());
}

// Übersicht einer Prüfung: Punkte und schriftliche Rückmeldungen, die nicht auf den Blättern selbst stehen
async function exportExamOverview(sheetId) {
  const { out, fonts } = await newDoc();
  const s = db.prepare('SELECT s.title, c.name AS klasse, e.started_at, e.collected_at FROM sheets s JOIN classes c ON c.id = s.class_id LEFT JOIN exams e ON e.sheet_id = s.id WHERE s.id = ?').get(sheetId);
  const M = 56, W = A4.w - 2 * M;
  let page, y;
  const neu = () => { page = out.addPage([A4.w, A4.h]); y = A4.h - 60; };
  const zeile = (text, { font = fonts.regular, size = 11, x = 0, vor = 4 } = {}) => {
    const lines = [];
    for (const para of String(text).replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').split('\n')) {
      let line = '';
      for (const ch of para.split(/(?<= )/).flatMap((w) => (font.widthOfTextAtSize(w, size) > W - x ? [...w] : [w]))) {
        if (line && font.widthOfTextAtSize((line + ch).trimEnd(), size) > W - x) { lines.push(line); line = ''; }
        line += ch;
      }
      lines.push(line);
    }
    y -= vor;
    for (const l of lines) {
      if (y < 60) neu();
      page.drawText(l.trimEnd(), { x: M + x, y, size, font, color: rgb(0.1, 0.1, 0.1) });
      y -= size * 1.35;
    }
  };
  const tag = (t) => (t ? new Date(`${t.replace(' ', 'T')}Z`).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' }) : '–');
  neu();
  zeile(`Ergebnisse: ${s.title}`, { font: fonts.bold, size: 16 });
  zeile(`Klasse ${s.klasse} · gestartet ${tag(s.started_at)} · eingesammelt ${tag(s.collected_at)}`, { size: 9.5 });
  for (const c of db.prepare('SELECT c.*, u.display_name AS name FROM copies c JOIN users u ON u.id = c.student_id WHERE c.sheet_id = ? ORDER BY u.display_name').all(sheetId)) {
    zeile(c.name, { font: fonts.bold, vor: 12 });
    zeile(`${c.score != null ? `${fmtNum(c.score)}${c.max_score != null ? ` von ${fmtNum(c.max_score)}` : ''} Punkte` : 'keine Punkte eingetragen'} · ${c.status} · abgegeben ${tag(c.submitted_at)}`, { x: 12, vor: 0 });
    for (const f of db.prepare('SELECT f.kind, f.text, u.display_name AS von FROM feedback f LEFT JOIN users u ON u.id = f.author_id WHERE f.copy_id = ? ORDER BY f.id').all(c.id)) {
      zeile(`${f.kind === 'audio' ? 'Sprachnachricht (eigene Datei)' : f.kind === 'stamp' ? `Stempel: ${f.text}` : `Kommentar: ${f.text}`}${f.von ? ` (${f.von})` : ''}`, { x: 12, vor: 0 });
    }
  }
  return Buffer.from(await out.save());
}

const STATUS = { offen: 'offen', begonnen: 'begonnen', abgegeben: 'abgegeben', korrigiert: 'korrigiert' };

// Das ganze Heft eines Schülers in einer Klasse: Deckblatt mit Inhaltsverzeichnis, dann alle Blätter.
// Ausbildungsberuf aus dem Klassennamen raten, falls bei der Klasse nichts eingetragen ist
function guessBeruf(name) {
  const n = String(name || '').toUpperCase();
  if (/^TAI/.test(n)) return 'Staatlich geprüfte/r Technische/r Assistent/in für Informatik';
  if (/^IT|^FISI/.test(n)) return 'Fachinformatiker/in für Systemintegration';
  if (/^ZM/.test(n)) return 'Zerspanungsmechaniker/in';
  if (/^IM/.test(n)) return 'Industriemechaniker/in';
  return '';
}

// viewer: Lehrkraft, die das PDF lädt. Ohne Leitung stehen nur ihre Fächer und die geteilten Seiten darin.
async function exportHeft(studentId, classId, { forStudent = false, viewer = null } = {}) {
  const rollen = require('./rollen');
  const limited = viewer && !rollen.leadsClass(viewer, classId);
  const student = db.prepare('SELECT * FROM users WHERE id = ?').get(studentId);
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(classId);
  const copies = db
    .prepare(
      `SELECT c.id, c.status, c.score, c.max_score, s.title, sec.title AS section, sec.sort AS ssort, s.sort, s.kind, s.id AS sheetId, sec.area,
              v.pages_json
       FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id
       LEFT JOIN versions v ON v.id = c.version_id
       WHERE c.student_id = ? AND s.class_id = ? AND s.kind NOT IN ('file', 'karten', 'vokabeln')
         AND ${limited ? `sec.area != 'eigene' AND ${rollen.sichtSql(viewer)}` : '1'}
       ORDER BY CASE sec.area WHEN 'eigene' THEN 1 ELSE 0 END, sec.sort, s.sort, s.id`
    )
    .all(studentId, classId)
    // Prüfungen erst, wenn sie freigegeben sind
    // Prüfungen kommen nie ins Heft-PDF (Lehrkräfte speichern sie über den ZIP-Download)
    .filter((c) => c.area !== 'pruefung');

  // Gemeinsame Seiten: eigene, Zusammenarbeitsbereich, mit mir geteilt
  const { pagesOf } = require('./boards');
  const boardRows = db
    .prepare(
      `SELECT b.*, CASE WHEN b.in_area = 1 THEN 'Zusammenarbeitsbereich'
                        WHEN b.owner_id = ? THEN 'Eigene Seiten'
                        ELSE 'Mit mir geteilt' END AS section
       FROM boards b WHERE b.class_id = ? AND (
         b.in_area = 1 OR b.owner_id = ? OR b.share_class = 1
         OR EXISTS (SELECT 1 FROM board_shares s WHERE s.board_id = b.id AND s.user_id = ?))
       ORDER BY CASE WHEN b.owner_id = ? AND b.in_area = 0 THEN 0 WHEN b.in_area = 1 THEN 1 ELSE 2 END, b.title`
    )
    .all(studentId, classId, studentId, studentId, studentId);
  // Aufträge: Dokumentation der eigenen Gruppe, danach ihre Skizzen und Fotos (falls vorhanden)
  const jobBoards = new Set(db.prepare('SELECT board_id FROM job_groups WHERE board_id IS NOT NULL').all().map((r) => r.board_id));
  for (const d of require('./auftrag').docsFor(studentId, classId)) {
    if (limited && !rollen.mayFolder(viewer, classId, d.folder)) continue;
    copies.push({ id: `a${d.groupId}`, groupId: d.groupId, status: '', title: `${d.title} (${d.day.split('-').reverse().join('.')})`, section: 'Aufträge', kind: 'auftrag' });
    if (d.boardUsed) copies.push({ id: `b${d.boardId}`, boardId: d.boardId, status: '', title: `${d.title} – Skizzen und Fotos`, section: 'Aufträge', kind: 'board', pages_json: JSON.stringify(pagesOf(db.prepare('SELECT * FROM boards WHERE id = ?').get(d.boardId))) });
  }
  for (const b of boardRows) {
    if (jobBoards.has(b.id)) continue;
    if (limited && !require('./boards').access(viewer, b.id).can) continue;
    if (auth.warInKlasse(student, classId) && !require('./boards').access(student, b.id).can) continue;
    // Präsentation, für die die Lehrkraft das PDF nicht erlaubt hat
    if (forStudent && !require('./present').rightsOf(b).mayPdf) continue;
    copies.push({ id: `b${b.id}`, boardId: b.id, status: '', title: b.title, section: b.section, kind: 'board', pages_json: JSON.stringify(pagesOf(b)) });
  }

  const { out, fonts } = await newDoc();
  const pageCount = (c) => {
    if (c.kind === 'auftrag') return layoutJobDoc(c.groupId, fonts).length;
    if (c.kind === 'webapp') {
      const rows = (() => {
        try {
          return JSON.parse(db.prepare('SELECT results_json FROM copies WHERE id = ?').get(c.id).results_json || 'null');
        } catch {
          return null;
        }
      })();
      return Array.isArray(rows) && rows.length > 18 ? 1 + Math.ceil((rows.length - 18) / 30) : 1;
    }
    if (c.pages_json) return JSON.parse(c.pages_json).length;
    const sp = layerData(c.id, 'student').pages || [];
    return Math.max(1, sp.length);
  };

  // ---------- Gliederung: Deckblatt, Gesamtinhalt, je Lernfeld/Fach eine Inhaltsseite ----------
  // Lernfeld = oberste Ordnerebene; Unterordner erscheinen als Zwischenüberschrift
  const groups = [];
  for (const c of copies) {
    const parts = String(c.section || 'Allgemein').split(' › ');
    const key = parts[0].trim() || 'Allgemein';
    let g = groups.find((x) => x.title === key);
    if (!g) groups.push((g = { title: key, entries: [] }));
    const sub = parts.slice(1).join(' › ');
    if (sub && g.lastSub !== sub) {
      g.entries.push({ heading: sub });
      g.lastSub = sub;
    }
    g.entries.push({ copy: c });
  }
  const PER = 30; // Zeilen je Inhaltsseite
  const overallPer = 28;
  const overallPages = Math.max(1, Math.ceil(groups.length / overallPer));
  let pageNo = 1 + overallPages; // Deckblatt + Gesamtinhalt (0-basiert gezählt unten)
  for (const g of groups) {
    g.tocPages = Math.max(1, Math.ceil(g.entries.length / PER));
    g.tocStart = pageNo;
    pageNo += g.tocPages;
    for (const e of g.entries) {
      if (!e.copy) continue;
      e.page = pageNo;
      pageNo += pageCount(e.copy);
    }
  }

  const ink = rgb(0.1, 0.12, 0.16);
  const quiet = rgb(0.4, 0.43, 0.48);
  const blue = rgb(0, 0.267, 0.58);
  const red = rgb(0.82, 0, 0.1);
  const center = (page, text, y, size, font, color = ink) =>
    page.drawText(text, { x: (A4.w - font.widthOfTextAtSize(text, size)) / 2, y, size, font, color });
  const fit = (text, font, size, width) => {
    let t = String(text);
    while (t.length > 3 && font.widthOfTextAtSize(t, size) > width) t = t.slice(0, -2);
    return t === String(text) ? t : t.trimEnd() + '…';
  };
  const links = []; // { page, rect, target: () => pageIndex }

  // Deckblatt
  {
    const page = out.addPage([A4.w, A4.h]);
    page.drawRectangle({ x: 0, y: A4.h - 14, width: A4.w, height: 14, color: blue });
    try {
      const logo = await out.embedPng(fs.readFileSync(path.join(__dirname, 'assets', 'jbs-logo.png')));
      const w = 250, h = (logo.height / logo.width) * w;
      page.drawImage(logo, { x: (A4.w - w) / 2, y: A4.h - 120 - h, width: w, height: h });
    } catch {}
    center(page, 'Johann-Bierwirth-Schule', A4.h - 430, 26, fonts.bold, blue);
    center(page, 'Memmingen', A4.h - 456, 14, fonts.regular, quiet);
    page.drawLine({ start: { x: 140, y: A4.h - 490 }, end: { x: A4.w - 140, y: A4.h - 490 }, thickness: 1.2, color: red });
    center(page, 'Lernportfolio', A4.h - 545, 34, fonts.bold, ink);
    center(page, fit(student.display_name, fonts.regular, 20, A4.w - 120), A4.h - 585, 20, fonts.regular, ink);
    const beruf = cls.beruf || guessBeruf(cls.archived_name || cls.name);
    const clsLine = `Klasse ${cls.archived_name || cls.name}${cls.school_year ? ` · Schuljahr ${cls.school_year}` : ''}`;
    center(page, clsLine, A4.h - 640, 14, fonts.bold, blue);
    if (beruf) {
      center(page, 'Ausbildungsberuf', A4.h - 672, 10, fonts.regular, quiet);
      center(page, fit(beruf, fonts.bold, 13, A4.w - 80), A4.h - 690, 13, fonts.bold, ink);
    }
    center(page, `Stand ${new Date().toLocaleDateString('de-DE')}`, 70, 10, fonts.regular, quiet);
  }

  // Gesamtinhalt: Lernfelder/Fächer
  for (let p = 0; p < overallPages; p++) {
    const page = out.addPage([A4.w, A4.h]);
    let y = A4.h - 80;
    page.drawText('Inhalt', { x: 56, y, size: 24, font: fonts.bold, color: blue });
    y -= 22;
    page.drawText(`${student.display_name} · ${cls.archived_name || cls.name}`, { x: 56, y, size: 11, font: fonts.regular, color: quiet });
    y -= 34;
    for (const g of groups.slice(p * overallPer, (p + 1) * overallPer)) {
      const n = g.entries.filter((e) => e.copy).length;
      page.drawText(fit(g.title, fonts.bold, 12.5, 360), { x: 56, y, size: 12.5, font: fonts.bold, color: ink });
      page.drawText(`${n} ${n === 1 ? 'Blatt' : 'Blätter'}`, { x: 420, y, size: 9.5, font: fonts.regular, color: quiet });
      const num = String(g.tocStart + 1);
      page.drawText(num, { x: A4.w - 56 - fonts.regular.widthOfTextAtSize(num, 12), y, size: 12, font: fonts.regular, color: ink });
      links.push({ page: 1 + p, rect: [50, y - 5, A4.w - 50, y + 14], target: () => g.tocStart });
      y -= 24;
    }
  }

  // je Lernfeld: Inhaltsseite(n), dann die Blätter
  const startOf = new Map();
  for (const g of groups) {
    for (let p = 0; p < g.tocPages; p++) {
      const page = out.addPage([A4.w, A4.h]);
      const pageIdx = out.getPageCount() - 1;
      let y = A4.h - 80;
      page.drawRectangle({ x: 0, y: A4.h - 14, width: A4.w, height: 14, color: blue });
      page.drawText(fit(g.title, fonts.bold, 22, A4.w - 112), { x: 56, y, size: 22, font: fonts.bold, color: blue });
      y -= 20;
      page.drawText(p ? 'Inhalt (Fortsetzung)' : 'Inhalt', { x: 56, y, size: 11, font: fonts.regular, color: quiet });
      y -= 30;
      for (const e of g.entries.slice(p * PER, (p + 1) * PER)) {
        if (e.heading) {
          y -= 4;
          page.drawText(fit(e.heading, fonts.bold, 11, A4.w - 112), { x: 56, y, size: 11, font: fonts.bold, color: ink });
          y -= 18;
          continue;
        }
        page.drawText(fit(e.copy.title, fonts.regular, 10.5, 300), { x: 70, y, size: 10.5, font: fonts.regular, color: ink });
        const pts = e.copy.max_score != null && e.copy.score != null ? ` · ${fmtNum(e.copy.score)}/${fmtNum(e.copy.max_score)} P.` : '';
        page.drawText((STATUS[e.copy.status] || '') + pts, { x: 385, y, size: 9, font: fonts.regular, color: quiet });
        const num = String(e.page + 1);
        page.drawText(num, { x: A4.w - 56 - fonts.regular.widthOfTextAtSize(num, 10.5), y, size: 10.5, font: fonts.regular, color: ink });
        e.linkAt = { page: pageIdx, rect: [64, y - 4, A4.w - 52, y + 12] };
        y -= 18;
      }
    }
    for (const e of g.entries) {
      if (!e.copy) continue;
      startOf.set(e.copy.id, out.getPageCount());
      if (e.copy.kind === 'auftrag') appendJobDoc(out, e.copy.groupId, fonts);
      else if (e.copy.kind === 'board') await appendBoard(out, e.copy.boardId, fonts);
      else await appendCopy(out, e.copy.id, fonts);
      if (e.linkAt) links.push({ page: e.linkAt.page, rect: e.linkAt.rect, target: ((id) => () => startOf.get(id))(e.copy.id) });
    }
  }

  // Inhaltsverzeichnisse anklickbar machen, Lesezeichen anlegen
  const pages = out.getPages();
  for (const l of links) {
    const target = pages[l.target()];
    if (!target || !pages[l.page]) continue;
    const annot = out.context.register(out.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: l.rect, Border: [0, 0, 0], Dest: [target.ref, 'XYZ', null, null, null] }));
    pages[l.page].node.addAnnot(annot);
  }
  const tocEntries = [];
  for (const g of groups) {
    tocEntries.push({ heading: g.title, page: g.tocStart });
    for (const e of g.entries) if (e.copy) tocEntries.push({ copy: e.copy });
  }
  addOutline(out, tocEntries, startOf, [{ title: 'Deckblatt', page: 0 }, { title: 'Inhalt', page: 1 }]);

  // Seitenzahlen unten rechts; unten links „↑ Inhalt“ (zurück zum Inhaltsverzeichnis)
  const total = out.getPageCount();
  const tocLink = (page, rect) => page.node.addAnnot(out.context.register(out.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], Dest: [pages[1].ref, 'XYZ', null, null, null] })));
  out.getPages().forEach((page, i) => {
    const t = `${i + 1} / ${total}`;
    page.drawText(t, { x: page.getWidth() - 40 - fonts.regular.widthOfTextAtSize(t, 8), y: 16, size: 8, font: fonts.regular, color: quiet });
    if (i >= 2) {
      page.drawText('↑ Inhalt', { x: 40, y: 16, size: 8, font: fonts.regular, color: blue });
      tocLink(page, [36, 12, 40 + fonts.regular.widthOfTextAtSize('↑ Inhalt', 8) + 4, 26]);
    }
  });
  // auf den Inhaltsseiten der Lernfelder zusätzlich oben rechts
  for (const g of groups) {
    for (let p = 0; p < g.tocPages; p++) {
      const page = pages[g.tocStart + p];
      if (!page) continue;
      const label = '↑ Gesamtinhalt';
      const w = fonts.regular.widthOfTextAtSize(label, 9.5);
      page.drawText(label, { x: A4.w - 56 - w, y: A4.h - 44, size: 9.5, font: fonts.regular, color: blue });
      tocLink(page, [A4.w - 60 - w, A4.h - 48, A4.w - 52, A4.h - 32]);
    }
  }
  out.setTitle(`Lernportfolio ${student.display_name} – ${cls.name}`);
  out.setAuthor(student.display_name);
  return Buffer.from(await out.save());
}

// Blatt mit eingetragenen Lösungen (rot) – für Lehrkräfte zum Drucken
// Original-PDF mit ausfüllbaren Formularfeldern (Maschinenschrift, Ankreuzfelder) an den Stellen der Selbstkontrolle.
// Ohne Lösungen – zum Herunterladen und Ausfüllen in jedem PDF-Programm.
async function exportFillable(pdfBuf, fields) {
  const doc = await PDFDocument.load(pdfBuf, { ignoreEncryption: true });
  const form = doc.getForm();
  const pages = doc.getPages();
  const used = new Set();
  fields.forEach((f, n) => {
    const page = pages[f.page];
    if (!page || !(f.w > 2) || !(f.h > 2)) return;
    const H = page.getSize().height;
    let name = `Feld ${n + 1}`;
    while (used.has(name)) name += '_';
    used.add(name);
    const box = { x: f.x, y: H - f.y - f.h, width: f.w, height: f.h, borderWidth: 0, backgroundColor: rgb(0.93, 0.96, 1) };
    if (f.type === 'check') {
      const s = Math.min(f.w, f.h);
      const cb = form.createCheckBox(name);
      cb.addToPage(page, { ...box, x: f.x + (f.w - s) / 2, y: H - f.y - (f.h + s) / 2, width: s, height: s, borderWidth: 1, borderColor: rgb(0.45, 0.5, 0.6), textColor: rgb(0.12, 0.37, 0.82) });
      return;
    }
    const tf = form.createTextField(name);
    const multi = f.type === 'frei' || f.lh || f.h > 30;
    if (multi) tf.enableMultiline();
    tf.disableSpellChecking();
    tf.addToPage(page, { ...box, textColor: rgb(0.12, 0.37, 0.82) });
    const size = f.lh ? Math.min(13, f.lh * 0.55) : Math.max(8, Math.min(12, f.h * 0.6));
    tf.setFontSize(multi ? Math.min(size, 11) : size);
  });
  // PDF-Programme zeichnen die Eingaben selbst (auch Umlaute, Kyrillisch, Türkisch)
  form.acroForm.dict.set(PDFName.of('NeedAppearances'), doc.context.obj(true));
  return Buffer.from(await doc.save());
}

async function exportSolution(pdfBuf, fields) {
  const doc = await PDFDocument.load(pdfBuf, { ignoreEncryption: true });
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(FONT, { subset: true });
  const red = rgb(1, 0, 0);
  const pages = doc.getPages();
  for (const f of fields) {
    const page = pages[f.page];
    if (!page) continue;
    const H = page.getSize().height;
    if (f.type === 'check') {
      if (f.expected) {
        const size = Math.max(8, Math.min(14, f.h * 0.8));
        page.drawText('✕', { x: f.x + f.w / 2 - size * 0.35, y: H - (f.y + f.h / 2) - size * 0.35, size, font, color: red });
      }
      continue;
    }
    const text = String(f.solution ?? '');
    if (!text) continue;
    let size = f.lh ? Math.min(12, f.lh * 0.5) : Math.max(6, Math.min(12, f.h * 0.6));
    const lineH = (sz) => (f.lh ? f.lh : sz * 1.2);
    let lines;
    // so lange verkleinern, bis der Text ins Feld passt
    for (;;) {
      lines = text.split('\n').flatMap((l) => wrap(l, font, size, Math.max(10, f.w - 4)));
      if (lines.length * lineH(size) <= f.h + 1 || size <= 6) break;
      size -= 0.5;
    }
    lines.forEach((line, k) => {
      const y = f.lh ? f.y + (k + 1) * f.lh - f.lh * 0.28 : f.y + (f.h - lines.length * lineH(size)) / 2 + size * 0.95 + k * lineH(size);
      page.drawText(line, { x: f.x + 2, y: H - y, size, font, color: red });
    });
  }
  return Buffer.from(await doc.save());
}

module.exports = {
  guessBeruf, exportExamOverview, exportCopy, exportHeft, exportBoard, exportJobDoc, exportSolution, exportFillable };
