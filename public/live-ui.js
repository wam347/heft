// Live-Blick der Lehrkraft: alle Schülerblätter eines Arbeitsblatts als Miniaturen, live aktualisiert
const SCALE = 0.32; // Miniatur: Punkte → Pixel
let pdfjsP = null;
export const loadPdfjs = () => (pdfjsP ||= import('/vendor/pdfjs/pdf.min.mjs').then((m) => {
  m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  return m;
}));

function drawInk(ctx, layer, page, sc) {
  const p = layer?.pages?.[page];
  if (!p) return;
  for (const s of p.strokes || []) {
    const pts = s.pts || [];
    if (pts.length < 2) continue;
    ctx.save();
    ctx.globalAlpha = s.a ?? 1;
    ctx.strokeStyle = s.c;
    ctx.lineWidth = Math.max(0.6, s.w * sc);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0] * sc, pts[1] * sc);
    for (let k = 2; k < pts.length; k += 2) ctx.lineTo(pts[k] * sc, pts[k + 1] * sc);
    ctx.stroke();
    ctx.restore();
  }
  for (const t of p.texts || []) {
    ctx.fillStyle = t.c || '#1d2430';
    ctx.font = `${Math.max(3, (t.s || 12) * sc)}px sans-serif`;
    String(t.t || '').split('\n').forEach((line, k) => ctx.fillText(line, t.x * sc, (t.y + (t.s || 12) * (1 + k * 1.25)) * sc));
  }
}

export async function viewLive(sheetId, { api, h, toast, crumbs, $app }) {
  let info = await api(`/sheets/${sheetId}/live`);
  crumbs({ label: info.sheet.className, href: `#/klasse/${info.sheet.classId}` }, { label: `Live: ${info.sheet.title}` });
  const cache = new Map(); // copyId -> { rev, data }
  const pdfDocs = new Map(); // versionId -> Promise<pdfDoc>
  const pageImgs = new Map(); // `${versionId}:${page}` -> Promise<canvas>
  let pageMode = 'aktuell';
  const grid = h('div', { class: 'livegrid' });
  const summary = h('div', { class: 'muted small' });
  const pageSel = h('select', { onchange: (e) => { pageMode = e.target.value; render(true); } },
    h('option', { value: 'aktuell' }, 'Seite, auf der der Schüler gerade ist'),
    Array.from({ length: Math.max(1, info.sheet.pages) }, (_, i) => h('option', { value: String(i) }, `Seite ${i + 1}`)));

  async function pageImage(versionId, page) {
    const key = `${versionId}:${page}`;
    if (!pageImgs.has(key)) {
      pageImgs.set(key, (async () => {
        if (!pdfDocs.has(versionId)) pdfDocs.set(versionId, loadPdfjs().then((m) => m.getDocument({ url: `/api/versions/${versionId}/file.pdf`, withCredentials: true }).promise));
        const doc = await pdfDocs.get(versionId);
        const pg = await doc.getPage(page + 1);
        const vp = pg.getViewport({ scale: SCALE * 2 });
        const c = document.createElement('canvas');
        c.width = vp.width;
        c.height = vp.height;
        await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        return { canvas: c, w: vp.width / 2, h: vp.height / 2 };
      })());
    }
    return pageImgs.get(key);
  }

  async function tile(st) {
    const page = pageMode === 'aktuell' ? st.page : Number(pageMode);
    let c = cache.get(st.copyId);
    if (!c || c.rev !== st.rev || c.kopf !== st.kopf) {
      try {
        const d = await api(`/copies/${st.copyId}`);
        c = { rev: st.rev, kopf: st.kopf, data: d };
        cache.set(st.copyId, c);
      } catch {
        c = c || { rev: -1, data: null };
      }
    }
    const canvas = h('canvas', {});
    let w = 595 * SCALE, hh = 842 * SCALE;
    if (st.versionId) {
      try {
        const im = await pageImage(st.versionId, Math.min(page, (c.data?.pages?.length || 1) - 1));
        w = im.w;
        hh = im.h;
        canvas.width = w * 2;
        canvas.height = hh * 2;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${hh}px`;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(im.canvas, 0, 0);
        ctx.scale(2, 2);
        for (const t of c.data?.kopf?.items || []) {
          if (t.page !== page) continue;
          ctx.fillStyle = '#1f5fd1';
          ctx.font = `${t.s * SCALE}px sans-serif`;
          ctx.fillText(t.t, t.x * SCALE, t.y * SCALE);
        }
        drawInk(ctx, c.data?.layers?.student?.data, page, SCALE);
        drawInk(ctx, c.data?.layers?.teacher?.data, page, SCALE);
        // Antworten der Selbstkontrolle
        const ans = c.data?.layers?.student?.data?.answers || {};
        for (const f of c.data?.fields || []) {
          if (f.page !== page || ans[f.id] == null || ans[f.id] === '') continue;
          ctx.fillStyle = '#1d4ed8';
          ctx.font = `${Math.max(4, Math.min(f.h, 14) * SCALE)}px sans-serif`;
          ctx.fillText(ans[f.id] === true ? '✕' : String(ans[f.id]).slice(0, 40), (f.x + 2) * SCALE, (f.y + Math.min(f.h, 14)) * SCALE);
        }
      } catch {}
    }
    const q = st.question;
    return h('div', { class: 'ltile' + (q ? ' ask' : '') + (st.online ? ' on' : '') },
      h('div', { class: 'lhead' },
        h('span', { class: 'dot', title: st.online ? 'gerade im Blatt' : 'nicht im Blatt' }),
        h('b', {}, st.name),
        h('span', { class: `badge ${st.status}` }, st.status),
        st.online ? h('span', { class: 'muted small' }, `S. ${st.page + 1}`) : null),
      h('a', { class: 'lthumb', href: `#/blatt/${st.copyId}`, title: 'Blatt öffnen (Korrektur-Ebene)', style: `width:${w}px;height:${hh}px` }, canvas),
      q ? h('div', { class: 'lq' }, h('span', {}, `✋ ${q.page != null ? `S. ${q.page + 1}: ` : ''}${q.text || 'hat eine Frage'}`),
        h('button', { onclick: async () => { await api(`/questions/${q.id}/resolve`, { body: {} }).catch((x) => toast(x.message, true)); refresh(); } }, 'erledigt')) : null);
  }

  let rendering = false;
  async function render() {
    if (rendering) return;
    rendering = true;
    try {
      const students = [...info.students].sort((a, b) => (!!b.question - !!a.question) || (b.online - a.online));
      const tiles = await Promise.all(students.map(tile));
      grid.replaceChildren(...tiles);
      const on = info.students.filter((s) => s.online).length;
      const qn = info.students.filter((s) => s.question).length;
      summary.textContent = `${on} von ${info.students.length} gerade im Blatt · ${info.students.filter((s) => ['abgegeben', 'korrigiert'].includes(s.status)).length} abgegeben${qn ? ` · ✋ ${qn} ${qn === 1 ? 'Frage' : 'Fragen'}` : ''} · aktualisiert sich von selbst`;
    } finally {
      rendering = false;
    }
  }
  async function refresh() {
    try {
      info = await api(`/sheets/${sheetId}/live`);
      render();
    } catch {}
  }
  $app.replaceChildren(h('div', { class: 'liveview' },
    h('div', { class: 'row', style: 'align-items:center;gap:1rem;flex-wrap:wrap' },
      h('h1', { style: 'margin:0' }, '👁 ', info.sheet.title), pageSel, summary),
    grid));
  await render();
  const timer = setInterval(() => {
    if (!document.body.contains(grid)) return clearInterval(timer);
    if (!document.hidden) refresh();
  }, 3000);
  return () => clearInterval(timer);
}
