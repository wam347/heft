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

function runColor(run) {
  const rPr = child(run, NS.a, 'rPr');
  const fill = child(rPr, NS.a, 'solidFill');
  const clr = child(fill, NS.a, 'srgbClr');
  return clr ? String(clr.getAttribute('val') || '').toUpperCase() : null;
}

function solutionText(sp, color) {
  const tx = child(sp, NS.p, 'txBody');
  if (!tx) return null;
  const parts = [];
  let found = false;
  for (const p of children(tx, NS.a, 'p')) {
    let line = '';
    for (const r of children(p, NS.a, 'r')) {
      if (runColor(r) === color) {
        found = true;
        const t = child(r, NS.a, 't');
        line += t ? t.textContent : '';
      }
    }
    if (line.trim()) parts.push(line.trim());
  }
  return found ? parts.join(' ').trim() : null;
}

function parseField(text) {
  const t = String(text).trim();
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
  const alternatives = t.split('|').map((s) => s.trim()).filter(Boolean);
  return { type: 'text', alternatives, solution: alternatives.join(' oder '), points: 1 };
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

    const walk = (parent, groups) => {
      for (let n = parent.firstChild; n; n = n.nextSibling) {
        if (n.nodeType !== 1 || n.namespaceURI !== NS.p) continue;
        if (n.localName === 'grpSp') {
          const g = xfrmOf(n, 'grp');
          walk(n, g ? [...groups, g] : groups);
        } else if (n.localName === 'sp') {
          const text = solutionText(n, color);
          if (text == null) continue;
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
          toRemove.push(n);
        }
      }
    };
    if (tree) walk(tree, []);
    if (toRemove.length) {
      for (const n of toRemove) n.parentNode.removeChild(n);
      zip.file(path, new XMLSerializer().serializeToString(doc));
      changed = true;
    }
    page++;
  }
  const cleaned = changed ? await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) : buf;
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
