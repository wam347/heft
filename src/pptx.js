// Selbstkontrolle: Lösungsfelder aus PowerPoint lesen.
//
// Ein Textfeld, dessen Text (oder ein Teil davon) in der Lösungsfarbe geschrieben ist, wird zum Eingabefeld.
// Es wird vor der Umwandlung in PDF aus der Folie entfernt, damit die Schüler die Lösung nicht sehen.
//
// Schreibweise im Lösungsfeld:
//   NTFS            Wort/Lückentext (Groß-/Kleinschreibung und Leerzeichen egal, Alternativen mit | trennen)
//   #24 ±1          Zahl mit Toleranz (auch "#24 +-1", Komma oder Punkt, Einheit dahinter erlaubt)
//   [x]  /  [ ]     Ankreuzfeld: richtig angekreuzt / richtig leer
//   ?Musterlösung   Freitext ohne Prüfung, Lösung nur aufdeckbar
const JSZip = require('jszip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');

const NS = {
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
};
const EMU_PER_PT = 12700;

function children(el, ns, name) {
  const out = [];
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && n.namespaceURI === ns && n.localName === name) out.push(n);
  }
  return out;
}
const child = (el, ns, name) => (el ? children(el, ns, name)[0] || null : null);

function xfrmOf(el, ns) {
  const pr = child(el, NS.p, ns === 'grp' ? 'grpSpPr' : 'spPr');
  const x = child(pr, NS.a, 'xfrm');
  if (!x) return null;
  const off = child(x, NS.a, 'off');
  const ext = child(x, NS.a, 'ext');
  const chOff = child(x, NS.a, 'chOff');
  const chExt = child(x, NS.a, 'chExt');
  const num = (e, a) => (e ? Number(e.getAttribute(a)) || 0 : 0);
  return {
    x: num(off, 'x'), y: num(off, 'y'), cx: num(ext, 'cx'), cy: num(ext, 'cy'),
    chx: num(chOff, 'x'), chy: num(chOff, 'y'), chcx: num(chExt, 'cx'), chcy: num(chExt, 'cy'),
  };
}

// Wandelt Gruppen-Koordinaten in Folienkoordinaten um.
function applyGroups(rect, groups) {
  let r = { ...rect };
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    const sx = g.chcx ? g.cx / g.chcx : 1;
    const sy = g.chcy ? g.cy / g.chcy : 1;
    r = { x: g.x + (r.x - g.chx) * sx, y: g.y + (r.y - g.chy) * sy, cx: r.cx * sx, cy: r.cy * sy };
  }
  return r;
}

// Farbe aus einem Element mit <a:solidFill><a:srgbClr val="..."/></a:solidFill> (direkt oder als Kind)
function fillColor(el) {
  const fill = child(el, NS.a, 'solidFill');
  const clr = child(fill, NS.a, 'srgbClr');
  return clr ? String(clr.getAttribute('val') || '').toUpperCase() : null;
}

// Textfarbe eines Abschnitts: direkt am Text, sonst Absatz-, Textfeld- oder Formvorgabe
function runColor(run, p, tx, sp) {
  const direct = fillColor(child(run, NS.a, 'rPr'));
  if (direct) return direct;
  const pPr = child(p, NS.a, 'pPr');
  const lvl = Number(pPr?.getAttribute('lvl') || 0) + 1;
  const fromPara = fillColor(child(pPr, NS.a, 'defRPr'));
  if (fromPara) return fromPara;
  const fromList = fillColor(child(child(child(tx, NS.a, 'lstStyle'), NS.a, `lvl${lvl}pPr`), NS.a, 'defRPr'));
  if (fromList) return fromList;
  const fontRef = child(child(sp, NS.p, 'style'), NS.a, 'fontRef');
  const clr = child(fontRef, NS.a, 'srgbClr');
  return clr ? String(clr.getAttribute('val') || '').toUpperCase() : null;
}

// Lösungsfarbe mit etwas Toleranz (bei FF0000 z. B. auch C00000 oder E00000)
function isSolutionColor(hex, color) {
  if (!hex) return false;
  if (hex === color) return true;
  const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b] = rgb(hex);
  const [R, G, B] = rgb(color);
  return Math.abs(r - R) + Math.abs(g - G) + Math.abs(b - B) <= 90;
}

function solutionText(sp, color, seenColors, txBody) {
  const tx = txBody || child(sp, NS.p, 'txBody');
  if (!tx) return null;
  const parts = [];
  let found = false;
  for (const p of children(tx, NS.a, 'p')) {
    let line = '';
    for (const r of children(p, NS.a, 'r')) {
      const c = runColor(r, p, tx, sp);
      if (c && seenColors) seenColors.add(c);
      if (isSolutionColor(c, color)) {
        found = true;
        const t = child(r, NS.a, 't');
        line += t ? t.textContent : '';
      }
    }
    if (line.trim()) parts.push(line.trim());
  }
  return found ? parts.join(' ').trim() : null;
}

const MARK = (id) => `QQ${id}QQ`;

// Textfeld leeren: keine Füllung, kein Rahmen, nur die Marke in 1 pt, weiß, oben links
function setMarker(sp, id) {
  const doc = sp.ownerDocument;
  const el = (name) => doc.createElementNS(NS.a, `a:${name}`);
  const spPr = child(sp, NS.p, 'spPr');
  if (spPr) {
    for (const tag of ['solidFill', 'gradFill', 'pattFill', 'blipFill', 'noFill', 'ln', 'effectLst']) {
      for (const c of children(spPr, NS.a, tag)) spPr.removeChild(c);
    }
    spPr.appendChild(el('noFill'));
    const ln = el('ln');
    ln.appendChild(el('noFill'));
    spPr.appendChild(ln);
  }
  const style = child(sp, NS.p, 'style');
  if (style) sp.removeChild(style);
  const tx = child(sp, NS.p, 'txBody');
  const bodyPr = el('bodyPr');
  for (const [k, v] of Object.entries({ wrap: 'none', lIns: '0', tIns: '0', rIns: '0', bIns: '0', anchor: 't' })) bodyPr.setAttribute(k, v);
  bodyPr.appendChild(el('noAutofit'));
  while (tx.firstChild) tx.removeChild(tx.firstChild);
  tx.appendChild(bodyPr);
  tx.appendChild(el('lstStyle'));
  const p = el('p');
  const r = el('r');
  const rPr = el('rPr');
  rPr.setAttribute('lang', 'de-DE');
  rPr.setAttribute('sz', '100');
  const fill = el('solidFill');
  const clr = el('srgbClr');
  clr.setAttribute('val', 'FFFFFF');
  fill.appendChild(clr);
  rPr.appendChild(fill);
  const latin = el('latin');
  latin.setAttribute('typeface', 'Arial');
  rPr.appendChild(latin);
  const t = el('t');
  t.appendChild(doc.createTextNode(MARK(id)));
  r.appendChild(rPr);
  r.appendChild(t);
  p.appendChild(r);
  tx.appendChild(p);
}

/**
 * Lage der Felder aus dem fertigen PDF übernehmen (Marken suchen).
 * Felder ohne Marke (Tabellenzellen, gemischte Textfelder) werden mit der Verschiebung der übrigen Felder
 * auf derselben Seite korrigiert.
 */
async function placeFieldsFromPdf(pdfBuf, fields, slideSize) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBuf), isEvalSupported: false, useSystemFonts: false });
  const doc = await task.promise;
  const found = new Map();
  const pageSizes = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    pageSizes.push({ w: vp.width, h: vp.height });
    const content = await page.getTextContent();
    for (const item of content.items) {
      for (const m of String(item.str || '').matchAll(/QQ(f\d+)QQ/g)) {
        // Grundlinie in Ansichtskoordinaten (Ursprung oben links)
        const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5]);
        const size = Math.hypot(item.transform[2], item.transform[3]) || 1;
        found.set(m[1], { page: i - 1, x, y: y - size * 0.9 });
      }
    }
  }
  await task.destroy();
  const out = fields.map((f) => ({ ...f }));
  const shifts = new Map(); // Seite -> [dx, dy]
  for (const f of out) {
    const ps = pageSizes[f.page];
    if (!ps) continue;
    const sx = ps.w / slideSize.w;
    const sy = ps.h / slideSize.h;
    const m = found.get(f.id);
    const ex = f.x * sx;
    const ey = f.y * sy;
    f.w *= sx;
    f.h *= sy;
    if (m && m.page === f.page) {
      // Verschiebung der Marke gegenüber der PowerPoint-Lage auf das (ggf. an die Zelle angepasste) Feld übertragen
      const dx = m.x - (f.ox ?? f.x) * sx;
      const dy = m.y - (f.oy ?? f.y) * sy;
      const list = shifts.get(f.page) || [];
      list.push([dx, dy]);
      shifts.set(f.page, list);
      f.x = ex + dx;
      f.y = ey + dy;
    } else {
      f.x = ex;
      f.y = ey;
      f.unplaced = true;
    }
  }
  // Mittlere Verschiebung der gefundenen Marken auf die übrigen Felder der Seite anwenden
  for (const f of out) {
    if (!f.unplaced) continue;
    const list = shifts.get(f.page);
    if (list && list.length) {
      const med = (k) => list.map((d) => d[k]).sort((a, b) => a - b)[Math.floor(list.length / 2)];
      f.x += med(0);
      f.y += med(1);
    }
    delete f.unplaced;
  }
  for (const f of out) {
    delete f.marker;
    delete f.ox;
    delete f.oy;
  }
  return { fields: out, markers: found.size };
}

function allText(sp) {
  const tx = child(sp, NS.p, 'txBody');
  if (!tx) return null;
  return children(tx, NS.a, 'p')
    .map((p) => children(p, NS.a, 'r').map((r) => child(r, NS.a, 't')?.textContent || '').join(''))
    .filter((l) => l.trim())
    .join(' ')
    .trim();
}

// Entfernt Lösungs-Abschnitte aus einem Textkörper; true, wenn danach noch anderer Text übrig ist
function stripSolutionRuns(tx, color, sp) {
  let rest = false;
  for (const p of children(tx, NS.a, 'p')) {
    for (const r of children(p, NS.a, 'r')) {
      if (isSolutionColor(runColor(r, p, tx, sp), color)) p.removeChild(r);
      else if ((child(r, NS.a, 't')?.textContent || '').trim()) rest = true;
    }
  }
  return rest;
}

// ---------- Zahlen in deutscher Schreibweise ----------
// Tausenderpunkt nur bei sauberen Dreiergruppen ("3.939,30", "1.234.567") und höchstens zwei
// Punkten, sonst wäre 192.168.178.100 eine Zahl. IP-Adressen, Versionen
// und "0.125" passen nicht und werden weiter wie bisher gelesen (Punkt oder Komma = Nachkommastellen).
const TAUSENDER = String.raw`[1-9]\d{0,2}(?:\.\d{3}){1,2}(?:,\d+)?(?!\d|\.\d)`;
const ZAHL = String.raw`(?:${TAUSENDER}|\d+(?:[.,]\d+)?)`;
const MIT_TAUSENDER = new RegExp(`^-?${TAUSENDER}$`);
const RE_FELD = new RegExp(String.raw`^#\s*(-?${ZAHL})\s*(?:(?:±|\+-|\+\/-)\s*(${ZAHL}))?\s*(.*)$`);
const RE_EINHEIT = new RegExp(String.raw`^(-?${ZAHL})\s*([A-Za-zÄÖÜäöüßµ%°/]{0,15})$`);
const RE_ERGEBNIS = new RegExp(String.raw`^\s*(-?${ZAHL})\s*([A-Za-zÄÖÜäöüµ%°/]{0,6})\s*\.?\s*$`);
const RE_ENDERGEBNIS = new RegExp(String.raw`=\s*(-?${ZAHL})\s*([A-Za-zÄÖÜäöüµ%°/]{0,6})\s*\.?\s*$`);
const RE_ANTWORT = new RegExp(`-?${ZAHL}`, 'g');
const RE_BETRAG = new RegExp(`^(-?${ZAHL})(€|euro|eur)?$`);

const toNumber = (s) => Number((MIT_TAUSENDER.test(s) ? s.replace(/\./g, '') : s).replace(',', '.'));

// "1.500" ist in einer Antwort mehrdeutig (1500 oder 1,5): beide Lesarten zählen.
function readings(s) {
  return /^-?\d+\.\d+$/.test(s) ? [toNumber(s), Number(s)] : [toNumber(s)];
}

function parseField(text) {
  const t = String(text).trim().replace(/\s+/g, ' ');
  if (t.startsWith('?')) return { type: 'frei', solution: t.slice(1).trim(), points: 0 };
  const box = /^\[\s*([xX✓✔]?)\s*\]/.exec(t);
  if (box) return { type: 'check', expected: !!box[1], solution: box[1] ? 'angekreuzt' : 'nicht angekreuzt', points: 1 };
  // Einzelnes Kreuz/Häkchen im Kästchen = ankreuzen; ✗, – oder ☐ = nicht ankreuzen (z. B. richtig/falsch, ja/nein-Tabellen)
  if (/^[xX✓✔☑☒]$/.test(t)) return { type: 'check', expected: true, solution: 'angekreuzt', points: 1 };
  if (/^[✗✘☐–-]$/.test(t)) return { type: 'check', expected: false, solution: 'nicht angekreuzt', points: 1 };
  const num = RE_FELD.exec(t);
  if (num) {
    const value = toNumber(num[1]);
    const tol = num[2] ? toNumber(num[2]) : 0;
    const unit = num[3].trim();
    return { type: 'zahl', value, tol, unit, solution: `${num[1]}${num[2] ? ' ±' + num[2] : ''}${unit ? ' ' + unit : ''}`, points: 1 };
  }
  // Reine Zahl mit Einheit, z. B. "4,5 GHz", "12 MB", "16"
  // (Klammerzusatz zählt nicht: "256 GB (höchstens 64 GB pro Modul)"; Einheit auch als Wort: "4 Steckplätze")
  const plain = RE_EINHEIT.exec(t.replace(/\s*\([^)]*\)\s*/g, ' ').trim());
  if (plain) {
    return { type: 'zahl', value: toNumber(plain[1]), tol: 0, unit: plain[2], solution: t, points: 1 };
  }
  // Rechenweg mit Ergebnis ("2 × 4 + 0 = 8", "100 MHz × 46 = 4600 MHz = 4,6 GHz"): geprüft wird das Ergebnis
  if (t.includes('=') && !/z\.\s?B\./i.test(t)) {
    const results = t
      .split('=')
      .slice(1)
      .map((part) => RE_ERGEBNIS.exec(part))
      .filter(Boolean)
      .map((m) => toNumber(m[1]));
    const last = RE_ENDERGEBNIS.exec(t);
    if (last && results.length) return { type: 'rechnung', values: results, solution: t, points: 1 };
  }
  // Längere Antworten, Beispiele oder Rechenwege: keine automatische Prüfung, Lösung aufdeckbar
  // Bei Alternativen ("Git oder GitHub", "DNS | Domain Name System") zählt die Länge jeder einzelnen
  const parts = t.split(/\s*\|\s*|\s+oder\s+/).map((x) => x.replace(/\s*\([^)]*\)\s*/g, ' ').trim()).filter(Boolean);
  const tooLong = parts.some((x) => x.length > 30 || x.split(' ').length > 3);
  if (/z\.\s?B\./i.test(t) || /[=:;„“"»«]/.test(t) || /[.!?]$/.test(t) || tooLong) {
    return { type: 'frei', solution: t, points: 0 };
  }
  // Wort/kurze Antwort: Alternativen mit | oder " oder "; Klammerzusatz ist optional
  const alternatives = [];
  for (const alt of t.split(/\s*\|\s*|\s+oder\s+/)) {
    if (!alt) continue;
    alternatives.push(alt);
    const short = alt.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    if (short && short !== alt) alternatives.push(short);
  }
  return { type: 'text', alternatives, solution: t, points: 1 };
}

async function readRels(zip, path) {
  const xml = await zip.file(path)?.async('string');
  const map = new Map();
  if (!xml) return map;
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const rels = doc.getElementsByTagNameNS(NS.rel, 'Relationship');
  for (let i = 0; i < rels.length; i++) map.set(rels[i].getAttribute('Id'), rels[i].getAttribute('Target'));
  return map;
}

/**
 * Liest die Lösungsfelder und gibt eine bereinigte PPTX zurück.
 * @returns {{ cleaned: Buffer, fields: Array, slideSize: {w:number,h:number}, warnings: string[] }}
 */
async function extractSolutions(buf, colorHex = 'FF0000') {
  const color = colorHex.replace('#', '').toUpperCase();
  const zip = await JSZip.loadAsync(buf);
  const presXml = await zip.file('ppt/presentation.xml').async('string');
  const pres = new DOMParser().parseFromString(presXml, 'text/xml');
  const sz = pres.getElementsByTagNameNS(NS.p, 'sldSz')[0];
  const slideSize = { w: Number(sz.getAttribute('cx')) / EMU_PER_PT, h: Number(sz.getAttribute('cy')) / EMU_PER_PT };
  const rels = await readRels(zip, 'ppt/_rels/presentation.xml.rels');
  const ids = pres.getElementsByTagNameNS(NS.p, 'sldId');

  const fields = [];
  const warnings = [];
  const seenColors = new Set();
  const rects = [];
  let page = 0;
  let changed = false;
  for (let i = 0; i < ids.length; i++) {
    const target = rels.get(ids[i].getAttributeNS(NS.r, 'id') || ids[i].getAttribute('r:id'));
    if (!target) continue;
    const path = 'ppt/' + target.replace(/^\/?ppt\//, '').replace(/^\.\//, '');
    const file = zip.file(path);
    if (!file) continue;
    const doc = new DOMParser().parseFromString(await file.async('string'), 'text/xml');
    const sld = doc.documentElement;
    if (sld.getAttribute('show') === '0') continue; // ausgeblendete Folie kommt nicht ins PDF
    const tree = child(child(sld, NS.p, 'cSld'), NS.p, 'spTree');
    const toRemove = [];
    let slideChanged = false;

    const walk = (parent, groups) => {
      for (let n = parent.firstChild; n; n = n.nextSibling) {
        if (n.nodeType !== 1 || n.namespaceURI !== NS.p) continue;
        if (n.localName === 'grpSp') {
          const g = xfrmOf(n, 'grp');
          walk(n, g ? [...groups, g] : groups);
        } else if (n.localName === 'graphicFrame') {
          // Tabelle: Lösungstext in einer Zelle → Eingabefeld in der Größe der Zelle
          const tbl = n.getElementsByTagNameNS(NS.a, 'tbl')[0];
          const xf = child(n, NS.p, 'xfrm');
          if (!tbl || !xf) continue;
          const off = child(xf, NS.a, 'off');
          const base = applyGroups(
            { x: Number(off?.getAttribute('x') || 0), y: Number(off?.getAttribute('y') || 0), cx: 0, cy: 0 },
            groups
          );
          const cols = children(child(tbl, NS.a, 'tblGrid'), NS.a, 'gridCol').map((c) => Number(c.getAttribute('w') || 0));
          let rowY = 0;
          let tableChanged = false;
          for (const tr of children(tbl, NS.a, 'tr')) {
            const rh = Number(tr.getAttribute('h') || 0);
            let col = 0;
            for (const tc of children(tr, NS.a, 'tc')) {
              const span = Number(tc.getAttribute('gridSpan') || 1);
              const colX = cols.slice(0, col).reduce((a, b) => a + b, 0);
              const cw = cols.slice(col, col + span).reduce((a, b) => a + b, 0);
              col += span;
              if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') continue;
              const tx = child(tc, NS.a, 'txBody');
              if (!tx) continue;
              const text = solutionText(tc, color, seenColors, tx);
              if (text == null) continue;
              stripSolutionRuns(tx, color, tc);
              tableChanged = true;
              fields.push({
                id: `f${fields.length + 1}`,
                page,
                x: (base.x + colX) / EMU_PER_PT,
                y: (base.y + rowY) / EMU_PER_PT,
                w: cw / EMU_PER_PT,
                h: rh / EMU_PER_PT,
                ...parseField(text),
              });
            }
            rowY += rh;
          }
          if (tableChanged) slideChanged = true;
        } else if (n.localName === 'sp') {
          // Rechtecke merken (Tabellen aus Einzelformen), um Felder später an die Zelle anzupassen
          const geom = child(child(n, NS.p, 'spPr'), NS.a, 'prstGeom');
          const gx = xfrmOf(n, 'sp');
          const isTextBox = child(child(n, NS.p, 'nvSpPr'), NS.p, 'cNvSpPr')?.getAttribute('txBox') === '1';
          if (gx && geom && !isTextBox && !(allText(n) || '').trim() && /^(rect|roundRect)$/.test(geom.getAttribute('prst') || '')) {
            const r = applyGroups(gx, groups);
            rects.push({ page, x: r.x / EMU_PER_PT, y: r.y / EMU_PER_PT, w: r.cx / EMU_PER_PT, h: r.cy / EMU_PER_PT });
          }
          // Textfeld mit dem Namen "Lösung…" (Auswahlbereich in PowerPoint) ist immer ein Lösungsfeld
          const nv = child(child(n, NS.p, 'nvSpPr'), NS.p, 'cNvPr');
          const byName = /^l(ö|oe|o)sung/i.test(String(nv?.getAttribute('name') || '').trim());
          let text = solutionText(n, color, seenColors);
          if (byName) text = allText(n);
          if (text == null || (byName && !text.trim())) continue;
          const x = xfrmOf(n, 'sp');
          if (!x) {
            warnings.push(`Folie ${page + 1}: Lösungsfeld "${text}" ohne eigene Position (Platzhalter) – bitte als normales Textfeld anlegen.`);
            continue;
          }
          const r = applyGroups(x, groups);
          fields.push({
            id: `f${fields.length + 1}`,
            page,
            x: r.x / EMU_PER_PT,
            y: r.y / EMU_PER_PT,
            w: r.cx / EMU_PER_PT,
            h: r.cy / EMU_PER_PT,
            ...parseField(text),
          });
          // Nur Lösung im Textfeld → ganzes Feld entfernen, sonst nur den Lösungstext
          const tx = child(n, NS.p, 'txBody');
          const probe = tx.cloneNode(true);
          if (!byName && stripSolutionRuns(probe, color, n)) {
            stripSolutionRuns(tx, color, n);
            slideChanged = true;
          } else {
            // Ganzes Lösungsfeld: Inhalt durch eine unsichtbare Marke ersetzen. Ihre Lage im fertigen PDF
            // zeigt später genau, wo das Feld sitzt – egal wie LibreOffice/Gotenberg die Folie setzt.
            setMarker(n, fields[fields.length - 1].id);
            fields[fields.length - 1].marker = true;
            slideChanged = true;
          }
        }
      }
    };
    if (tree) walk(tree, []);
    if (slideChanged) {
      for (const n of toRemove) n.parentNode.removeChild(n);
      zip.file(path, new XMLSerializer().serializeToString(doc));
      changed = true;
    }
    page++;
  }
  // SVG-Grafiken (z. B. Schullogo in der Vorlage) auf ihr PNG-Ersatzbild umstellen: LibreOffice/Gotenberg
  // lässt manche SVGs beim PDF-Export weg, das PNG kommt zuverlässig an.
  const svgExt = /<a:ext uri="\{96DAC541-7B7A-43D3-8B79-37D633B846F1\}">[\s\S]*?<\/a:ext>/g;
  for (const name of Object.keys(zip.files)) {
    if (!/^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(name)) continue;
    const xml = await zip.file(name).async('string');
    if (!xml.includes('96DAC541-7B7A-43D3-8B79-37D633B846F1')) continue;
    zip.file(name, xml.replace(svgExt, '').replace(/<a:extLst>\s*<\/a:extLst>/g, ''));
    changed = true;
  }
  const cleaned = changed ? await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) : buf;
  // Ursprüngliche Lage merken (für den Abgleich mit den Marken im PDF)
  for (const f of fields) {
    f.ox = f.x;
    f.oy = f.y;
  }
  // Feld an die Tabellenzelle (Rechteck) anpassen, in der seine Mitte liegt
  for (const f of fields) {
    const cx = f.x + Math.min(f.w, 40) / 2;
    const cy = f.y + f.h / 2;
    const cell = rects
      .filter((r) => r.page === f.page && cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h)
      .filter((r) => r.w * r.h < f.w * f.h * 6 && r.h < 200)
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];
    if (!cell) continue;
    const pad = 2;
    // Feld füllt die ganze Zelle
    const x1 = cell.x + pad;
    const y1 = cell.y + pad;
    const x2 = cell.x + cell.w - pad;
    const y2 = cell.y + cell.h - pad;
    if (x2 - x1 > 10 && y2 - y1 > 8) {
      f.x = x1;
      f.y = y1;
      f.w = x2 - x1;
      f.h = y2 - y1;
    }
  }
  // Felder, die in das nächste Feld darunter hineinragen (automatisch vergrößerte Textfelder), kürzen
  for (const f of fields) {
    for (const g of fields) {
      if (g === f || g.page !== f.page || g.y <= f.y + 4) continue;
      const overlapX = Math.min(f.x + f.w, g.x + g.w) - Math.max(f.x, g.x);
      if (overlapX > 10 && g.y < f.y + f.h) f.h = Math.max(14, g.y - f.y - 2);
    }
  }
  if (!fields.length) {
    const others = [...seenColors].filter((c) => c !== '000000');
    warnings.push(
      `Keine Lösungsfelder gefunden (Lösungsfarbe ${color}, oder Textfelder mit dem Namen „Lösung …“).` +
        (others.length ? ` Gefundene Textfarben: ${others.map((c) => '#' + c).join(', ')}.` : ' Im Text ist keine eigene Farbe eingestellt.') +
        ` Tipp: Text markieren → Schriftfarbe → Weitere Farben → Hex ${color}.`
    );
  }
  return { cleaned, fields, slideSize, warnings };
}

// ---------- Auswertung ----------
// Leerzeichen egal; Minus-/Malzeichen in jeder Schreibweise (− – - bzw. · × *)
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '').replace(/[−–—]/g, '-').replace(/[·×⋅]/g, '*');

// Lösung ist ein Betrag mit Tausenderpunkt ("1.450 €"): auch "1450", "1450 €" und "1.450,00 €" sind richtig.
function sameAmount(alt, answer) {
  const soll = RE_BETRAG.exec(norm(alt));
  if (!soll || !soll[2] || !MIT_TAUSENDER.test(soll[1])) return false;
  const ist = RE_BETRAG.exec(norm(answer));
  return !!ist && readings(ist[1]).some((v) => Math.abs(v - toNumber(soll[1])) <= 1e-9);
}

function checkField(field, answer) {
  switch (field.type) {
    case 'text':
      return field.alternatives.some((alt) => norm(alt) === norm(answer) || sameAmount(alt, answer));
    case 'zahl': {
      const m = String(answer ?? '').replace(/\s/g, '').match(RE_ANTWORT);
      if (!m) return false;
      return readings(m[0]).some((v) => Math.abs(v - field.value) <= field.tol + 1e-9);
    }
    case 'check':
      return !!answer === field.expected;
    case 'rechnung': {
      // Letzte Zahl der Antwort zählt; jedes Zwischen-/Endergebnis nach "=" ist richtig (z. B. 4600 MHz oder 4,6 GHz)
      const nums = String(answer ?? '').replace(/(\d)\s+(?=\d{3}\b)/g, '$1').match(RE_ANTWORT);
      if (!nums) return false;
      const last = readings(nums[nums.length - 1]);
      return field.values.some((x) => last.some((v) => Math.abs(v - x) <= Math.max(0.001, Math.abs(x) * 0.001)));
    }
    default:
      return null; // Freitext: keine Prüfung
  }
}

// Ankreuzaufgaben: Kästchen, die zusammen eine Frage bilden – eine Tabellenzeile oder eine Liste untereinander.
// Jede Gruppe enthält mindestens ein richtiges Kreuz; „nichts ankreuzen“ kann also nie die richtige Antwort sein.
function checkGroups(fields) {
  const hasX = (g) => g.some((f) => f.expected);
  const out = [];
  // Folge an großen Lücken teilen, aber nur, wenn danach jeder Teil ein richtiges Kreuz enthält
  const split = (list, pos, factor) => {
    const gaps = list.slice(1).map((f, i) => pos(f) - pos(list[i]));
    const min = Math.min(...gaps);
    const parts = [[list[0]]];
    gaps.forEach((g, i) => (g > min * factor ? parts.push([list[i + 1]]) : parts.at(-1).push(list[i + 1])));
    return parts.every(hasX) ? parts : [list];
  };
  for (const page of new Set(fields.map((f) => f.page))) {
    const mid = (f) => f.y + f.h / 2;
    const rows = [];
    for (const f of fields.filter((x) => x.page === page && x.type === 'check').sort((a, b) => mid(a) - mid(b))) {
      const last = rows.at(-1);
      if (last && mid(f) - mid(last[0]) < 8) last.push(f);
      else rows.push([f]);
    }
    const groups = [];
    let column = [];
    const flush = () => {
      if (column.length) groups.push(...split(column, mid, 1.6));
      column = [];
    };
    for (const row of rows) {
      if (row.length > 1) {
        flush();
        groups.push(...split(row.sort((a, b) => a.x - b.x), (f) => f.x, 2.5));
      } else {
        if (column.length && Math.abs(column.at(-1).x - row[0].x) > 12) flush();
        column.push(row[0]);
      }
    }
    flush();
    // Zeile ohne richtiges Kreuz: gehört zur Aufgabe daneben (sonst wäre leer lassen richtig, aber ohne Punkte)
    for (let i = 0; i < groups.length; i++) {
      if (hasX(groups[i]) || groups.length < 2) continue;
      const to = i > 0 ? i - 1 : 1;
      groups[to].push(...groups[i]);
      groups.splice(i--, 1);
    }
    out.push(...groups.filter(hasX));
  }
  return out;
}

function evaluate(fields, answers = {}) {
  // Ankreuzaufgabe ohne ein einziges Kreuz: nicht bearbeitet, 0 Punkte
  const untouched = new Set(checkGroups(fields).filter((g) => !g.some((f) => answers[f.id])).flat().map((f) => f.id));
  let score = 0;
  let max = 0;
  const results = {};
  for (const f of fields) {
    let ok = checkField(f, answers[f.id]);
    if (untouched.has(f.id)) ok = false;
    if (ok === null) continue;
    max += f.points;
    if (ok) score += f.points;
    results[f.id] = ok;
  }
  return { score, max, results };
}

// Lösungen für Schüler vor der Abgabe entfernen.
function publicFields(fields) {
  return fields.map(({ id, page, x, y, w, h, type, points, unit, lh }) => ({ id, page, x, y, w, h, type, points, unit, lh }));
}

module.exports = { extractSolutions, placeFieldsFromPdf, parseField, evaluate, checkGroups, checkField, publicFields };
