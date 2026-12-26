// Papier scannen: Foto aufnehmen, Blattrand automatisch erkennen (Ecken verschiebbar), perspektivisch gerade rücken,
// als Dokument (schwarz-weiß), Graustufen oder Farbe. Ergebnis: JPEG-Bilder, eins je Seite.

const MAX_SRC = 2400; // längste Seite des Fotos für die Verarbeitung
const OUT_LONG = 1754; // A4 bei 150 dpi

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => resolve({ im, url });
    im.onerror = () => reject(new Error('Foto kann nicht gelesen werden.'));
    im.src = url;
  });
}

function toCanvas(im, maxSide) {
  const f = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * f);
  c.height = Math.round(im.naturalHeight * f);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return c;
}

function rotateCanvas(src, dir) {
  const c = document.createElement('canvas');
  c.width = src.height;
  c.height = src.width;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((dir * Math.PI) / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

// ---------- Blattrand erkennen ----------
// Papier ist meist heller als der Untergrund: verkleinern, glätten, Schwelle nach Otsu, größte helle Fläche,
// Ecken = äußerste Punkte in den vier Diagonalrichtungen.
export function detectPaper(canvas) {
  const S = 420;
  const f = Math.min(1, S / Math.max(canvas.width, canvas.height));
  const w = Math.max(8, Math.round(canvas.width * f)), h = Math.max(8, Math.round(canvas.height * f));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(canvas, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  // zweimal Kastenfilter 5×5
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += g[yy * w + xx]; n++; }
      }
      o[y * w + x] = s / n;
    }
    g = o;
  }
  // Otsu
  const hist = new Array(256).fill(0);
  for (const v of g) hist[Math.min(255, Math.round(v))]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = w * h - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  // größte zusammenhängende helle Fläche
  const lab = new Int32Array(w * h).fill(-1);
  let bestLab = -1, bestSize = 0;
  const stack = [];
  let cur = 0;
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== -1 || g[i] <= thr) continue;
    let size = 0;
    stack.push(i);
    lab[i] = cur;
    while (stack.length) {
      const j = stack.pop();
      size++;
      const x = j % w, y = (j / w) | 0;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1]) {
        if (k >= 0 && lab[k] === -1 && g[k] > thr) { lab[k] = cur; stack.push(k); }
      }
    }
    if (size > bestSize) { bestSize = size; bestLab = cur; }
    cur++;
  }
  const inset = (r) => [[w * r, h * r], [w * (1 - r), h * r], [w * (1 - r), h * (1 - r)], [w * r, h * (1 - r)]].map(([x, y]) => [x / f, y / f]);
  if (bestSize < w * h * 0.12 || bestSize > w * h * 0.985) return { quad: inset(0.04), found: false };
  let tl = null, tr = null, br = null, bl = null;
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== bestLab) continue;
    const x = i % w, y = (i / w) | 0;
    if (!tl || x + y < tl[0] + tl[1]) tl = [x, y];
    if (!br || x + y > br[0] + br[1]) br = [x, y];
    if (!tr || x - y > tr[0] - tr[1]) tr = [x, y];
    if (!bl || x - y < bl[0] - bl[1]) bl = [x, y];
  }
  return { quad: [tl, tr, br, bl].map(([x, y]) => [(x + 0.5) / f, (y + 0.5) / f]), found: true };
}

// ---------- Perspektive ----------
// Homographie, die das Rechteck (0,0)-(W,H) auf das Viereck q abbildet
function homography(W, H, q) {
  const src = [[0, 0], [W, 0], [W, H], [0, H]];
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = q[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // Gauß-Elimination
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const m = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= m * A[c][k];
      b[r] -= m * b[c];
    }
  }
  return b.map((v, i) => v / A[i][i]);
}

export function warp(srcCanvas, q, mode = 'dokument') {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
  let H = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  const f = Math.min(OUT_LONG / Math.max(W, H), 1.6);
  W = Math.round(W * f);
  H = Math.round(H * f);
  const m = homography(W, H, q);
  const sctx = srcCanvas.getContext('2d');
  const sw = srcCanvas.width, sh = srcCanvas.height;
  const sd = sctx.getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const octx = out.getContext('2d');
  const od = octx.createImageData(W, H);
  const o = od.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const den = m[6] * x + m[7] * y + 1;
      const u = (m[0] * x + m[1] * y + m[2]) / den;
      const v = (m[3] * x + m[4] * y + m[5]) / den;
      const x0 = Math.max(0, Math.min(sw - 2, Math.floor(u))), y0 = Math.max(0, Math.min(sh - 2, Math.floor(v)));
      const fx = Math.max(0, Math.min(1, u - x0)), fy = Math.max(0, Math.min(1, v - y0));
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const oi = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) {
        o[oi + k] = (sd[i00 + k] * (1 - fx) + sd[i10 + k] * fx) * (1 - fy) + (sd[i01 + k] * (1 - fx) + sd[i11 + k] * fx) * fy;
      }
      o[oi + 3] = 255;
    }
  }
  if (mode !== 'farbe') filter(o, W, H, mode);
  octx.putImageData(od, 0, 0);
  return out;
}

// Dokument: Hintergrund weiß, Schrift dunkel (örtliche Helligkeit als Maßstab, gegen Schatten auf dem Blatt)
function filter(o, W, H, mode) {
  const g = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = 0.299 * o[i * 4] + 0.587 * o[i * 4 + 1] + 0.114 * o[i * 4 + 2];
  if (mode === 'grau') {
    for (let i = 0; i < W * H; i++) o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = g[i];
    return;
  }
  const I = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += g[y * W + x];
      I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row;
    }
  }
  const r = Math.max(8, Math.round(Math.max(W, H) / 40));
  for (let y = 0; y < H; y++) {
    const y1 = Math.max(0, y - r), y2 = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const x1 = Math.max(0, x - r), x2 = Math.min(W, x + r + 1);
      const mean = (I[y2 * (W + 1) + x2] - I[y1 * (W + 1) + x2] - I[y2 * (W + 1) + x1] + I[y1 * (W + 1) + x1]) / ((x2 - x1) * (y2 - y1));
      const v = g[y * W + x];
      // weiche Schwelle: was deutlich dunkler als die Umgebung ist, wird Schrift
      const t = (v - mean * 0.78) / (mean * 0.17 + 1);
      const out = t >= 1 ? 255 : t <= 0 ? Math.max(0, v * 0.5) : 255 * t;
      const i = (y * W + x) * 4;
      o[i] = o[i + 1] = o[i + 2] = out;
    }
  }
}

// ---------- Dialog ----------
export function openScanner({ h, toast }) {
  return new Promise((resolve) => {
    const pages = []; // { blob, w, h, url }
    const back = h('div', { class: 'modal-back scanner' });
    const box = h('div', { class: 'modal scanbox' });
    back.append(box);
    document.body.append(back);
    const finish = (result) => {
      back.remove();
      resolve(result);
    };
    const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: 'display:none' });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      try {
        const { im, url } = await loadImage(f);
        const c = toCanvas(im, MAX_SRC);
        URL.revokeObjectURL(url);
        edit(c);
      } catch (x) {
        toast(x.message, true);
      }
    });
    box.append(file);

    function start() {
      box.replaceChildren(file,
        h('h2', { style: 'margin-top:0' }, '📷 Papier scannen'),
        h('p', { class: 'muted' }, 'Blatt auf einen dunklen Untergrund legen, von oben fotografieren. Der Rand wird erkannt und das Blatt gerade gerückt. Gedruckter Text wird erkannt und ist danach in der Suche zu finden.'),
        pages.length ? h('div', { class: 'scanpages' }, pages.map((p, i) => h('div', { class: 'sp' }, h('img', { src: p.url, alt: `Seite ${i + 1}` }), h('span', {}, `Seite ${i + 1}`),
          h('button', { class: 'x', title: 'Seite entfernen', onclick: () => { URL.revokeObjectURL(p.url); pages.splice(i, 1); start(); } }, '×')))) : null,
        h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:1rem' },
          h('button', { onclick: () => { pages.forEach((p) => URL.revokeObjectURL(p.url)); finish([]); } }, 'Abbrechen'),
          h('button', { class: pages.length ? '' : 'primary', onclick: () => file.click() }, pages.length ? '📷 Weitere Seite' : '📷 Foto aufnehmen oder wählen'),
          pages.length ? h('button', { class: 'primary', onclick: () => finish(pages) }, `Fertig (${pages.length} ${pages.length === 1 ? 'Seite' : 'Seiten'})`) : null));
    }

    function edit(srcIn) {
      let src = srcIn;
      let { quad, found } = detectPaper(src);
      let mode = 'dokument';
      const view = h('canvas', { class: 'scanview' });
      const wrap = h('div', { class: 'scanwrap' }, view);
      const handles = [0, 1, 2, 3].map((k) => h('div', { class: 'qh', 'data-k': k }));
      wrap.append(...handles);
      let vs = 1;
      const draw = () => {
        const maxW = Math.min(window.innerWidth * 0.86, 760), maxH = window.innerHeight * 0.55;
        vs = Math.min(maxW / src.width, maxH / src.height);
        view.width = Math.round(src.width * vs);
        view.height = Math.round(src.height * vs);
        const ctx = view.getContext('2d');
        ctx.drawImage(src, 0, 0, view.width, view.height);
        ctx.fillStyle = 'rgba(0,30,80,.35)';
        ctx.beginPath();
        ctx.rect(0, 0, view.width, view.height);
        ctx.moveTo(quad[0][0] * vs, quad[0][1] * vs);
        for (const k of [3, 2, 1]) ctx.lineTo(quad[k][0] * vs, quad[k][1] * vs);
        ctx.closePath();
        ctx.fill('evenodd');
        ctx.strokeStyle = '#2f8cff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        quad.forEach(([x, y], k) => ctx[k ? 'lineTo' : 'moveTo'](x * vs, y * vs));
        ctx.closePath();
        ctx.stroke();
        handles.forEach((el, k) => { el.style.left = `${quad[k][0] * vs}px`; el.style.top = `${quad[k][1] * vs}px`; });
      };
      handles.forEach((el, k) => {
        el.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          el.setPointerCapture(e.pointerId);
          const move = (ev) => {
            const r = view.getBoundingClientRect();
            quad[k] = [Math.max(0, Math.min(src.width, (ev.clientX - r.left) / vs)), Math.max(0, Math.min(src.height, (ev.clientY - r.top) / vs))];
            draw();
          };
          const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
          el.addEventListener('pointermove', move);
          el.addEventListener('pointerup', up);
        });
      });
      const rot = (dir) => {
        const W = src.width, H = src.height;
        src = rotateCanvas(src, dir);
        quad = quad.map(([x, y]) => (dir > 0 ? [H - y, x] : [y, W - x]));
        // Reihenfolge oben links, oben rechts, unten rechts, unten links beibehalten
        quad = dir > 0 ? [quad[3], quad[0], quad[1], quad[2]] : [quad[1], quad[2], quad[3], quad[0]];
        draw();
      };
      const modeSel = h('select', { onchange: (e) => (mode = e.target.value) },
        h('option', { value: 'dokument' }, 'Dokument (schwarz-weiß)'), h('option', { value: 'grau' }, 'Graustufen'), h('option', { value: 'farbe' }, 'Farbe'));
      box.replaceChildren(file,
        h('h2', { style: 'margin-top:0' }, `Seite ${pages.length + 1}: Ecken prüfen`),
        h('p', { class: 'muted small', style: 'margin-top:0' }, found ? 'Der Blattrand wurde erkannt. Die blauen Punkte lassen sich an die Ecken ziehen.' : 'Der Rand war nicht eindeutig – bitte die blauen Punkte an die Ecken des Blatts ziehen.'),
        wrap,
        h('div', { class: 'row', style: 'margin-top:.6rem' },
          h('button', { title: 'Nach links drehen', onclick: () => rot(-1) }, '⟲'),
          h('button', { title: 'Nach rechts drehen', onclick: () => rot(1) }, '⟳'),
          h('button', { title: 'Ganzes Foto verwenden', onclick: () => { quad = [[0, 0], [src.width, 0], [src.width, src.height], [0, src.height]]; draw(); } }, 'Ganzes Foto'),
          modeSel,
          h('span', { style: 'flex:1' }),
          h('button', { onclick: start }, 'Verwerfen'),
          h('button', { class: 'primary', onclick: async (e) => {
            e.target.disabled = true;
            e.target.textContent = 'Wird gerade gerückt …';
            await new Promise((r) => setTimeout(r, 30));
            const out = warp(src, quad, mode);
            const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', mode === 'farbe' ? 0.85 : 0.8));
            pages.push({ blob, w: out.width, h: out.height, url: URL.createObjectURL(blob) });
            start();
          } }, 'Übernehmen')));
      requestAnimationFrame(draw);
    }

    start();
    file.click();
  });
}

// Gescannte Seite hochladen; der Server erkennt den Text im Hintergrund
export async function uploadScan(blob) {
  const res = await fetch('/api/images?ocr=1', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob, credentials: 'same-origin' });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(r.error || 'Scan nicht gespeichert.');
  return r.id;
}

// Bild so auf eine A4-Seite legen, dass es sie ausfüllt (Seitenverhältnis bleibt)
export function fitOnPage(w, h, pw = 595.28, ph = 841.89) {
  const f = Math.min(pw / w, ph / h);
  const iw = Math.round(w * f * 10) / 10, ih = Math.round(h * f * 10) / 10;
  return { x: Math.round(((pw - iw) / 2) * 10) / 10, y: Math.round(((ph - ih) / 2) * 10) / 10, w: iw, h: ih };
}
