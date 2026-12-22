// HTML-Arbeitsblätter (A4-Seiten als <section class="page">) einlesen.
// Lösungen stecken in den Feldern selbst: data-k="<Base64>" bei Eingabefeldern/Schreibzeilen,
// data-solcb="1|0" bei Ankreuzfeldern. Gotenberg (Chromium) druckt die leeren Seiten,
// unsichtbare Marken im PDF verraten die genaue Lage jedes Feldes.
const { parseField } = require('./pptx');

const MARK_RE = /QQ(f\d+)_(\d+)_(-?[\d.]+)_(-?[\d.]+)_([\d.]+)_([\d.]+)QQ/g;

function decodeSolution(b64) {
  try {
    return Buffer.from(b64, 'base64').toString('utf8').replace(/\\n/g, '\n').replace(/\r/g, '');
  } catch {
    return '';
  }
}

// Formeln (π, ², ·, η …) lassen sich auf dem iPad kaum gleich eintippen: Lösung nur aufdecken, nicht prüfen
const FORMULA = /[π²³√·×÷η→←≈<>≤≥Δ]/;

function fieldFromText(text, multiline) {
  const t = text.trim();
  if (!t) return null;
  if (multiline || t.includes('\n')) return { type: 'frei', solution: t, points: 0 };
  // Typografisches Minus und Tausender-Leerzeichen ("−0,6 bar", "600 000") wie normale Zahlen behandeln
  const plain = t.replace(/−/g, '-').replace(/(\d)[  ](?=\d{3}(?!\d))/g, '$1');
  const parsed = { ...parseField(plain), ...(plain !== t ? { solution: t } : {}) };
  if (parsed.type === 'text' && FORMULA.test(t)) return { type: 'frei', solution: t, points: 0 };
  // Mehrere Angaben ("Geg.: pe = 3 bar; pamb = 1 bar") nicht als Rechnung werten
  if (parsed.type === 'rechnung' && /[;:]/.test(t)) return { type: 'frei', solution: t, points: 0 };
  // "Überdruck (excedens = überschreitend)": der Klammerzusatz ist nur Erklärung – geprüft wird das Wort davor
  const short = t.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  if (parsed.type === 'frei' && short && short !== t) {
    const p2 = parseField(short);
    if (p2.type === 'text' && !FORMULA.test(short)) return { ...p2, alternatives: [...p2.alternatives, t], solution: t };
    if (p2.type === 'zahl') return { ...p2, solution: t };
  }
  return parsed;
}

function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[2] ?? m[3]) : null;
}

/**
 * @returns {{ html: Buffer, fields: Array, warnings: string[] }}
 * fields haben noch keine Lage – die kommt aus placeHtmlFields(pdf).
 */
function extractHtmlSheet(buf) {
  let src = buf.toString('utf8');
  const warnings = [];
  if (!/class\s*=\s*["'][^"']*\bpage\b/.test(src)) {
    warnings.push('Keine A4-Seiten (<section class="page">) gefunden – die Datei wird so gedruckt, wie der Browser sie setzt.');
  }
  const fields = [];
  src = src.replace(/<(input|textarea)\b[^>]*>/gi, (tag, name) => {
    const k = attr(tag, 'data-k');
    const cb = attr(tag, 'data-solcb');
    let f = null;
    if (k != null) {
      const cls = attr(tag, 'class') || '';
      f = fieldFromText(decodeSolution(k), name.toLowerCase() === 'textarea');
      if (f && name.toLowerCase() === 'textarea' && /\bln\b/.test(cls)) f.lines = true;
    } else if (cb != null && /type\s*=\s*["']?checkbox/i.test(tag)) {
      const expected = cb === '1';
      f = { type: 'check', expected, solution: expected ? 'angekreuzt' : 'nicht angekreuzt', points: 1 };
    }
    if (!f) return tag;
    const id = `f${fields.length + 1}`;
    fields.push({ id, ...f });
    return tag.replace(/^<(input|textarea)/i, `<$1 data-hf="${id}"`);
  });

  // Druckansicht: leer, ohne Lösungsmodus; jede Feldlage als weiße Mini-Schrift auf die Seite schreiben
  const inject = `
<style>
  .hf-m{position:absolute!important;color:#fff!important;font:2px/1 Arial,sans-serif!important;white-space:nowrap!important;
    pointer-events:none;z-index:9999;background:none!important;margin:0!important;padding:0!important}
  input.b, textarea.ln, .kopf input{color:transparent!important}
  /* Messen im selben Satz wie beim Drucken: keine Bildschirm-Skalierung */
  #pages, .page{zoom:1!important}
</style>
<script>
(function(){
  try{
    document.body.classList.remove('solmode');
    var pages=[].slice.call(document.querySelectorAll('.page'));
    var els=[].slice.call(document.querySelectorAll('[data-hf]'));
    els.forEach(function(el){
      var pg=el.closest('.page'); if(!pg) return;
      var pr=pg.getBoundingClientRect(), r=el.getBoundingClientRect();
      if(!r.width) return;
      var s=(pr.width/pg.offsetWidth)||1, pt=0.75;
      var x=(r.left-pr.left)/s, y=(r.top-pr.top)/s, w=r.width/s, h=r.height/s;
      var m=document.createElement('span'); m.className='hf-m';
      m.textContent='QQ'+el.getAttribute('data-hf')+'_'+pages.indexOf(pg)+'_'+(x*pt).toFixed(1)+'_'+(y*pt).toFixed(1)+'_'+(w*pt).toFixed(1)+'_'+(h*pt).toFixed(1)+'QQ';
      m.style.left=Math.max(0,x)+'px'; m.style.top=Math.max(0,y)+'px';
      pg.appendChild(m);
    });
  }catch(e){}
})();
</script>
`;
  const at = src.toLowerCase().lastIndexOf('</body>');
  src = at >= 0 ? src.slice(0, at) + inject + src.slice(at) : src + inject;
  if (!fields.length) warnings.push('Keine Lösungen (data-k / data-solcb) gefunden – Blatt ohne Selbstkontrolle.');
  return { html: Buffer.from(src, 'utf8'), fields, warnings };
}

// Lage der Felder aus den Marken im fertigen PDF lesen (Punkte, Ursprung oben links)
async function placeHtmlFields(pdfBuf, fields) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBuf), isEvalSupported: false, useSystemFonts: false });
  const doc = await task.promise;
  const found = new Map();
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const all = content.items.map((it) => it.str || '').join('');
    for (const m of all.replace(/\s+/g, '').matchAll(MARK_RE)) {
      // Seitennummer aus der Marke (Seite im HTML) – sollte mit der PDF-Seite übereinstimmen
      found.set(m[1], { page: i - 1, x: +m[3], y: +m[4], w: +m[5], h: +m[6] });
    }
  }
  await task.destroy();
  const placed = [];
  for (const f of fields) {
    const p = found.get(f.id);
    if (!p) continue;
    let { x, y, w, h } = p;
    if (f.type === 'check') {
      // kleine Kästchen etwas größer machen, damit man sie auf dem iPad trifft
      const s = Math.max(w, h, 12);
      x -= (s - w) / 2;
      y -= (s - h) / 2;
      w = h = s;
    }
    const out = { ...f, page: p.page, x, y, w, h };
    if (f.lines) out.lh = 22.68; // Schreiblinien im Abstand von 8 mm
    delete out.lines;
    placed.push(out);
  }
  return { fields: placed, missing: fields.length - placed.length };
}

module.exports = { extractHtmlSheet, placeHtmlFields, decodeSolution };
