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

// Felder in fester Reihenfolge markieren (data-hf="fN"); gleiche Nummern beim Einlesen und beim Anzeigen
function markFields(src) {
  const fields = [];
  let extra = 0;
  const out = src.replace(/<(input|textarea)\b[^>]*>/gi, (tag, name) => {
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
    if (!f) {
      // übrige Felder (Name, Datum, Selbstcheck …) bekommen eine eigene Nummer, damit ihr Inhalt gespeichert wird
      if (/type\s*=\s*["']?(range|button|submit|reset|file|hidden|image)/i.test(tag)) return tag;
      return tag.replace(/^<(input|textarea)/i, `<$1 data-hx="x${++extra}"`);
    }
    const id = `f${fields.length + 1}`;
    fields.push({ id, ...f });
    return tag.replace(/^<(input|textarea)/i, `<$1 data-hf="${id}"`);
  });
  return { src: out, fields };
}

/**
 * @returns {{ html: Buffer, fields: Array, warnings: string[] }}
 * fields haben noch keine Lage – die kommt aus placeHtmlFields(pdf).
 */
function extractHtmlSheet(buf, { withSolutions = false } = {}) {
  const warnings = [];
  const raw = buf.toString('utf8');
  if (!/class\s*=\s*["'][^"']*\bpage\b/.test(raw)) {
    warnings.push('Keine A4-Seiten (<section class="page">) gefunden – die Datei wird so gedruckt, wie der Browser sie setzt.');
  }
  let { src, fields } = markFields(raw);

  // Druckansicht: leer, ohne Lösungsmodus; jede Feldlage als weiße Mini-Schrift auf die Seite schreiben
  const inject = `
<style>
  .hf-m{position:absolute!important;color:#fff!important;font:2px/1 Arial,sans-serif!important;white-space:nowrap!important;
    pointer-events:none;z-index:9999;background:none!important;margin:0!important;padding:0!important}
  ${withSolutions ? '' : 'input.b, textarea.ln, .kopf input{color:transparent!important}'}
  /* Messen im selben Satz wie beim Drucken: keine Bildschirm-Skalierung */
  #pages, .page{zoom:1!important}
</style>
<script>
(function(){
  try{
    document.body.classList.remove('solmode');
    if (${withSolutions ? 'true' : 'false'}) document.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,altKey:true,key:'l',code:'KeyL',bubbles:true}));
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

const escAttr = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escText = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');

/**
 * Arbeitsblatt zum Bearbeiten im eigenen Browserfenster.
 * opts: { solutions, editable, save (URL oder null), answers, extra, ink, results, score, maxScore, status, title }
 * Ohne solutions werden die Lösungen (data-k, data-solcb) aus der Datei entfernt.
 */
function renderHtmlSheet(buf, opts = {}) {
  const raw = buf.toString('utf8');
  const { src: marked } = markFields(raw);
  const answers = opts.answers || {};
  const extra = opts.extra || {};
  let src = marked.replace(/<textarea\b[^>]*>[\s\S]*?<\/textarea>|<input\b[^>]*>/gi, (whole) => {
    const name = /^<textarea/i.test(whole) ? 'textarea' : 'input';
    const tagEnd = whole.indexOf('>') + 1;
    let tag = whole.slice(0, tagEnd);
    const inner = name === 'textarea' ? whole.slice(tagEnd, whole.length - '</textarea>'.length) : null;
    const id = attr(tag, 'data-hf') || attr(tag, 'data-hx');
    if (!opts.solutions) tag = tag.replace(/\sdata-k\s*=\s*("[^"]*"|'[^']*')/i, '').replace(/\sdata-solcb\s*=\s*("[^"]*"|'[^']*')/i, '');
    if (!id) return name.toLowerCase() === 'textarea' ? tag + (inner ?? '') + '</textarea>' : tag;
    const val = id.startsWith('f') ? answers[id] : extra[id];
    const isBox = /type\s*=\s*["']?(checkbox|radio)/i.test(tag);
    if (name.toLowerCase() === 'textarea') {
      return tag + escText(val != null ? val : inner ?? '') + '</textarea>';
    }
    tag = tag.replace(/\s(value|checked)(\s*=\s*("[^"]*"|'[^']*'|[^\s>]*))?(?=[\s/>])/gi, '');
    if (isBox) return val ? tag.replace(/\s*\/?>$/, ' checked>') : tag;
    return val != null && val !== '' ? tag.replace(/\s*\/?>$/, ` value="${escAttr(val)}">`) : tag;
  });
  // gespeicherte Stiftstriche
  if (opts.ink && Object.keys(opts.ink).length) {
    const json = JSON.stringify(opts.ink).replace(/</g, '\\u003c');
    src = src.replace(/(<script[^>]*id=["']inkdata["'][^>]*>)[\s\S]*?(<\/script>)/i, `$1${json}$2`);
  }
  const cfgJson = JSON.stringify({
    editable: !!opts.editable,
    save: opts.save || null,
    submit: opts.submit || null,
    check: opts.check || null,
    reveal: opts.reveal || null,
    optional: !!opts.optional,
    back: opts.back || null,
    solutions: !!opts.solutions,
    results: opts.results || null,
    score: opts.score ?? null,
    maxScore: opts.maxScore ?? null,
    status: opts.status || null,
    note: opts.note || '',
  }).replace(/</g, '\\u003c');
  // Ganz vorne: Rückfrage „Seite verlassen?“ der Datei abschalten – gespeichert wird im Heft
  const head = `<script>(function(){var a=window.addEventListener;window.addEventListener=function(t,f,o){if(t==='beforeunload')return;return a.call(this,t,f,o);};})();</script>`;
  src = /<head[^>]*>/i.test(src) ? src.replace(/<head[^>]*>/i, (m) => m + head) : head + src;
  const bridge = `
<style>
  #heftbar{position:fixed;right:12px;bottom:12px;z-index:200;display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;
    background:#13263d;color:#fff;border-radius:10px;padding:8px 10px;box-shadow:0 4px 16px rgba(0,0,0,.35);font:600 12pt Calibri,Arial,sans-serif}
  #heftbar button{font:inherit;border:0;border-radius:6px;padding:8px 14px;min-height:40px;cursor:pointer;background:#fff;color:#13263d}
  #heftbar button.pri{background:#F2A900;color:#1a1a1a}
  #heftbar .st{opacity:.85;font-weight:400}
  [data-hf].hf-ok{box-shadow:0 0 0 2px #2E7D32!important;background-color:rgba(46,125,50,.08)!important}
  [data-hf].hf-bad{box-shadow:0 0 0 2px #C00000!important;background-color:rgba(192,0,0,.07)!important}
  #bSave,#bClear{display:none!important}
  @media print{#heftbar{display:none!important}}
  ${opts.noPrint ? '#bPrint,#bBlank,#bSave{display:none!important} @media print{body>*{display:none!important}}' : ''}
</style>
<div id="heftbar"><span class="st" id="heftst"></span></div>
<script>
(function(){
  var C=${cfgJson};
  var bar=document.getElementById('heftbar'), st=document.getElementById('heftst');
  function btn(t,cls,fn){var b=document.createElement('button');b.textContent=t;if(cls)b.className=cls;b.onclick=fn;bar.appendChild(b);return b;}
  var label={offen:'offen',begonnen:'begonnen',abgegeben:'abgegeben',korrigiert:'korrigiert'};
  st.textContent=(C.note?C.note+' · ':'')+(C.status?'Status: '+(label[C.status]||C.status):'');
  if(C.score!=null&&C.maxScore) st.textContent+=' · '+String(C.score).replace('.',',')+'/'+C.maxScore+' Punkte';
  var fields=[].slice.call(document.querySelectorAll('[data-hf],[data-hx]'));
  if(!C.editable) fields.forEach(function(el){ if(el.type==='checkbox'||el.type==='radio') el.disabled=true; else el.readOnly=true; });
  if(C.results) Object.keys(C.results).forEach(function(id){ var el=document.querySelector('[data-hf="'+id+'"]'); if(el) el.classList.add(C.results[id]?'hf-ok':'hf-bad'); });
  function state(){
    var answers={}, extra={};
    fields.forEach(function(el){
      var id=el.getAttribute('data-hf'), v=el.hasAttribute('data-was')?el.getAttribute('data-was')==='1':(el.type==='checkbox'||el.type==='radio')?el.checked:el.value;
      if(id) answers[id]=v; else extra[el.getAttribute('data-hx')]=v;
    });
    var ink=null; try{ if(window.__inkSave){ window.__inkSave(); var s=document.getElementById('inkdata'); ink=s&&s.textContent.trim()?JSON.parse(s.textContent):{}; } }catch(e){}
    return {answers:answers, extra:extra, ink:ink};
  }
  var timer=null, saving=false, pending=false;
  var LS='heft-html:'+C.save;
  function save(keep){
    if(!C.save||!C.editable) return Promise.resolve();
    if(saving){pending=true;return Promise.resolve();}
    saving=true; st.textContent='speichert …';
    var body=JSON.stringify(state());
    return fetch(C.save,{method:'PUT',credentials:'same-origin',keepalive:!!keep,headers:{'content-type':'application/json'},body:body})
      .then(function(r){ return r.json().then(function(j){ if(!r.ok) throw new Error(j.error||r.status); try{localStorage.removeItem(LS);}catch(e){} st.textContent='✓ im Lernportfolio gespeichert'; var d=document.getElementById('dirty'); if(d) d.textContent=''; }); },
        function(){ try{localStorage.setItem(LS,body);}catch(e){} st.textContent='✓ auf dem Gerät gespeichert – wird übertragen, sobald Verbindung besteht'; })
      .catch(function(e){ st.textContent='⚠ nicht gespeichert: '+e.message; })
      .then(function(){ saving=false; if(pending){pending=false;save();} });
  }
  // Offline gespeicherten Stand wiederherstellen und übertragen
  if(C.editable&&C.save){
    try{
      var old=JSON.parse(localStorage.getItem(LS)||'null');
      if(old){
        fields.forEach(function(el){
          var id=el.getAttribute('data-hf'), v=id?(old.answers||{})[id]:(old.extra||{})[el.getAttribute('data-hx')];
          if(v===undefined) return;
          if(el.type==='checkbox'||el.type==='radio') el.checked=!!v; else el.value=v;
        });
        setTimeout(function(){ save(); },500);
      }
    }catch(e){}
    window.addEventListener('online',function(){ save(); });
    setInterval(function(){ try{ if(localStorage.getItem(LS)) save(); }catch(e){} },30000);
  }
  function later(){ if(!C.editable) return; clearTimeout(timer); timer=setTimeout(save,800); }
  if(C.editable){
    document.addEventListener('input',later); document.addEventListener('change',later);
    document.addEventListener('pointerup',function(e){ if(e.pointerType==='pen') later(); },true);
    var bu=document.getElementById('bUndo'), be=document.getElementById('bClear'); if(bu) bu.addEventListener('click',later);
    document.addEventListener('visibilitychange',function(){ if(document.visibilityState==='hidden') save(true); });
  }
  if(C.solutions) btn('Lösung zeigen','',function(){
    document.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,altKey:true,key:'l',code:'KeyL',bubbles:true}));
    this.textContent=document.body.classList.contains('solmode')?'Lösung ausblenden':'Lösung zeigen';
  });
  // geänderte Felder: altes Häkchen weg, bis wieder kontrolliert wird
  if(C.editable) ['input','change'].forEach(function(t){ document.addEventListener(t,function(e){ if(e.target.classList) e.target.classList.remove('hf-ok','hf-bad'); }); });
  function post(url,what){
    clearTimeout(timer);
    return save().then(function(){ return fetch(url,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:'{}'}); })
      .then(function(r){ return r.json().then(function(j){ if(!r.ok) throw new Error(j.error||r.status); return j; }); })
      .catch(function(e){ alert(/fetch|network|load failed/i.test(e.message)?'Keine Verbindung – '+what+' geht nur online. Deine Eingaben sind auf dem Gerät gespeichert.':what+' ging nicht: '+e.message); throw e; });
  }
  if(C.editable&&C.check) btn('✓ Kontrollieren','pri',function(){
    if(document.body.classList.contains('solmode')) return alert('Bitte erst die Lösung ausblenden.');
    var f=fields.filter(function(el){ return el.hasAttribute('data-hf')&&el.tagName!=='TEXTAREA'&&el.type!=='checkbox'&&el.type!=='radio'; }), n=f.filter(function(el){ return !el.value.trim(); }).length;
    if(n&&!confirm('Noch '+n+' von '+f.length+' Feldern leer. Trotzdem kontrollieren? Jeder Durchgang wird mit Punkten gespeichert.')) return;
    post(C.check,'Kontrollieren').then(function(j){ if(j.maxScore) alert(String(j.score).replace('.',',')+' von '+j.maxScore+' Punkten ('+j.runs.length+'. Durchgang).'); location.reload(); },function(){});
  });
  if(C.editable&&C.reveal) btn('Lösung ansehen','',function(){
    if(!confirm('Lösung ansehen? Weitere Durchgänge werden danach als „nach Lösung“ gekennzeichnet.')) return;
    post(C.reveal,'Lösung ansehen').then(function(){ location.reload(); },function(){});
  });
  if(C.editable&&C.submit) btn(C.optional?'Freiwillig abgeben':'Abgeben',C.check?'':'pri',function(){
    if(!confirm('Blatt abgeben? Danach kannst du nichts mehr ändern.')) return;
    clearTimeout(timer);
    save().then(function(){ return fetch(C.submit,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:'{}'}); })
      .then(function(r){ return r.json().then(function(j){ if(!r.ok) throw new Error(j.error||r.status); return j; }); })
      .then(function(j){ if(j.score!=null&&j.maxScore) alert('Abgegeben: '+String(j.score).replace('.',',')+' von '+j.maxScore+' Punkten.'); else alert('Abgegeben.'); location.reload(); })
      .catch(function(e){ alert(/fetch|network|load failed/i.test(e.message)?'Keine Verbindung – Abgeben geht im Browserfenster nur online. Deine Eingaben sind auf dem Gerät gespeichert.':'Abgeben ging nicht: '+e.message); });
  });
  if(C.back) btn('Zum Lernportfolio','',function(){ if(window.opener){ try{window.opener.focus();}catch(e){} window.close(); setTimeout(function(){ location.href=C.back; },400); } else location.href=C.back; });
})();
</script>
`;
  const at = src.toLowerCase().lastIndexOf('</body>');
  src = at >= 0 ? src.slice(0, at) + bridge + src.slice(at) : src + bridge;
  return src;
}

module.exports = { extractHtmlSheet, placeHtmlFields, decodeSolution, renderHtmlSheet };
