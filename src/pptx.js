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

// Lösungsfarbe mit etwas Toleranz (z. B. FF00FF, F0F, E600E6 …)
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

function parseField(text) {
  const t = String(text).trim().replace(/\s+/g, ' ');
  if (t.startsWith('?')) return { type: 'frei', solution: t.slice(1).trim(), points: 0 };
  const box = /^\[\s*([xX✓✔]?)\s*\]/.exec(t);
  if (box) return { type: 'check', expected: !!box[1], solution: box[1] ? 'angekreuzt' : 'nicht angekreuzt', points: 1 };
  const num = /^#\s*(-?\d+(?:[.,]\d+)?)\s*(?:(?:±|\+-|\+\/-)\s*(\d+(?:[.,]\d+)?))?\s*(.*)$/.exec(t);
  if (num) {
    const value = Number(num[1].replace(',', '.'));
    const tol = num[2] ? Number(num[2].replace(',', '.')) : 0;
    const unit = num[3].trim();
    return { type: 'zahl', value, tol, unit, solution: `${num[1]}${num[2] ? ' ±' + num[2] : ''}${unit ? ' ' + unit : ''}`, points: 1 };
  }
  // Reine Zahl mit Einheit, z. B. "4,5 GHz", "12 MB", "16"
  const plain = /^(-?\d+(?:[.,]\d+)?)\s*([A-Za-zÄÖÜäöüµ%°/]{0,6})$/.exec(t);
  if (plain) {
    return { type: 'zahl', value: Number(plain[1].replace(',', '.')), tol: 0, unit: plain[2], solution: t, points: 1 };
  }
  // Längere Antworten, Beispiele oder Rechenwege: keine automatische Prüfung, Lösung aufdeckbar
  const core = t.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const words = core.split(' ').filter(Boolean).length;
  if (/z\.\s?B\./i.test(t) || /[=:;„“"»«]/.test(t) || /[.!?]$/.test(t) || core.length > 30 || words > 3) {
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
async function extractSolutions(buf, colorHex = 'FF00FF') {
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
          } else toRemove.push(n);
        }
      }
    };
    if (tree) walk(tree, []);
    if (toRemove.length || slideChanged) {
      for (const n of toRemove) n.parentNode.removeChild(n);
      zip.file(path, new XMLSerializer().serializeToString(doc));
      changed = true;
    }
    page++;
  }
  const cleaned = changed ? await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) : buf;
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
        ' Tipp: Text markieren → Schriftfarbe → Weitere Farben → Hex FF00FF (bzw. RGB 255, 0, 255).'
    );
  }
  return { cleaned, fields, slideSize, warnings };
}

// ---------- Auswertung ----------
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '');

function checkField(field, answer) {
  switch (field.type) {
    case 'text':
      return field.alternatives.some((alt) => norm(alt) === norm(answer));
    case 'zahl': {
      const m = /-?\d+(?:[.,]\d+)?/.exec(String(answer ?? '').replace(/\s/g, ''));
      if (!m) return false;
      return Math.abs(Number(m[0].replace(',', '.')) - field.value) <= field.tol + 1e-9;
    }
    case 'check':
      return !!answer === field.expected;
    default:
      return null; // Freitext: keine Prüfung
  }
}

function evaluate(fields, answers = {}) {
  let score = 0;
  let max = 0;
  const results = {};
  for (const f of fields) {
    const ok = checkField(f, answers[f.id]);
    if (ok === null) continue;
    max += f.points;
    if (ok) score += f.points;
    results[f.id] = ok;
  }
  return { score, max, results };
}

// Lösungen für Schüler vor der Abgabe entfernen.
function publicFields(fields) {
  return fields.map(({ id, page, x, y, w, h, type, points, unit }) => ({ id, page, x, y, w, h, type, points, unit }));
}

module.exports = { extractSolutions, parseField, evaluate, checkField, publicFields };
