// Blattansicht: PDF anzeigen, darüber schreiben (Stift, Marker, Text), Notizfläche rechts, Korrektur-Ebene.
// Koordinaten aller Einträge sind PDF-Punkte, Ursprung oben links auf der Seite.
// Die Notizfläche liegt rechts der Seite (x > Seitenbreite) und wächst nach rechts mit.

const DEFAULT_NOTES = 240; // Startbreite der Notizfläche in Punkten
const GROW_STEP = 300;
const GRID = 14.17; // 5 mm
const COLORS = {
  student: ['#1d2430', '#1f5fd1', '#1b8a3a', '#d32f2f'],
  teacher: ['#d32f2f', '#1b8a3a', '#1f5fd1', '#1d2430'],
};
const MARKER = { c: '#ffd400', w: 12, a: 0.35 };

let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('/vendor/pdfjs/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
      return m;
    });
  }
  return pdfjsPromise;
}

function emptyPage() {
  return { strokes: [], texts: [], nw: 0 };
}

function normalizeLayer(layer, n) {
  const l = layer && Array.isArray(layer.pages) ? layer : { pages: [] };
  for (let i = 0; i < n; i++) {
    const p = l.pages[i] || emptyPage();
    p.strokes = Array.isArray(p.strokes) ? p.strokes : [];
    p.texts = Array.isArray(p.texts) ? p.texts : [];
    p.nw = Number(p.nw) || 0;
    l.pages[i] = p;
  }
  return l;
}

function tracePath(ctx, pts, scale) {
  const n = pts.length / 2;
  ctx.beginPath();
  if (n === 1) {
    ctx.moveTo(pts[0] * scale, pts[1] * scale);
    ctx.lineTo(pts[0] * scale + 0.1, pts[1] * scale + 0.1);
    return;
  }
  ctx.moveTo(pts[0] * scale, pts[1] * scale);
  for (let i = 1; i < n - 1; i++) {
    const x = pts[i * 2], y = pts[i * 2 + 1];
    const mx = (x + pts[i * 2 + 2]) / 2, my = (y + pts[i * 2 + 3]) / 2;
    ctx.quadraticCurveTo(x * scale, y * scale, mx * scale, my * scale);
  }
  ctx.lineTo(pts[(n - 1) * 2] * scale, pts[(n - 1) * 2 + 1] * scale);
}

function drawStroke(ctx, s, scale) {
  ctx.save();
  ctx.globalAlpha = s.a ?? 1;
  ctx.strokeStyle = s.c;
  ctx.lineWidth = Math.max(0.5, s.w * scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  tracePath(ctx, s.pts, scale);
  ctx.stroke();
  ctx.restore();
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx, y = ay + t * dy;
  return Math.hypot(px - x, py - y);
}

function strokeHit(s, x, y, r) {
  const p = s.pts;
  if (p.length === 2) return Math.hypot(p[0] - x, p[1] - y) < r + s.w / 2;
  for (let i = 0; i < p.length - 2; i += 2) {
    if (distToSegment(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) < r + s.w / 2) return true;
  }
  return false;
}

export async function openViewer(root, copyId, { me, api, h, toast, crumbs, fmt }) {
  let data = await api(`/copies/${copyId}`);
  const role = data.role;
  const active = role; // 'student' oder 'teacher'
  const other = role === 'student' ? 'teacher' : 'student';
  const isBlank = data.sheet.kind === 'blank';

  const layers = {
    student: normalizeLayer(data.layers.student.data, data.pages.length),
    teacher: normalizeLayer(data.layers.teacher.data, data.pages.length),
  };
  let pages = data.pages.slice();
  if (isBlank) {
    const n = Math.max(pages.length, layers.student.pages.length);
    while (pages.length < n) pages.push({ w: 595.28, h: 841.89 });
    normalizeLayer(layers.student, n);
    normalizeLayer(layers.teacher, n);
  }

  let status = data.status;
  const editable = () => role === 'teacher' || ['offen', 'begonnen'].includes(status);

  let tool = 'pen';
  let color = COLORS[active][0];
  let penWidth = 1.6;
  let scale = 1;
  let penSeen = false;
  let pendingFocus = null;
  const undoStack = [];

  // ---------- Speichern ----------
  let dirty = false;
  let saving = false;
  let saveTimer = null;
  let retryTimer = null;
  const $save = h('span', { class: 'savestate' }, '');

  function setSaveState(text, err = false) {
    $save.textContent = text;
    $save.className = 'savestate' + (err ? ' err' : '');
  }

  function scheduleSave() {
    dirty = true;
    setSaveState('Ungespeichert …');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 1000);
  }

  async function save() {
    clearTimeout(saveTimer);
    if (!dirty || saving) return;
    saving = true;
    dirty = false;
    setSaveState('Speichert …');
    try {
      const r = await api(`/copies/${copyId}/layer/${active}`, { method: 'PUT', body: { data: layers[active] } });
      if (r.status && r.status !== status) {
        status = r.status;
        renderToolbar();
      }
      setSaveState(`Gespeichert ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`);
    } catch (e) {
      dirty = true;
      setSaveState('Nicht gespeichert – neuer Versuch …', true);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(save, 5000);
      if (/gesperrt/.test(e.message)) toast(e.message, true);
    } finally {
      saving = false;
      if (dirty && !retryTimer) scheduleSave();
    }
  }

  function pushUndo() {
    undoStack.push(JSON.stringify(layers[active]));
    if (undoStack.length > 60) undoStack.shift();
  }

  function undo() {
    if (!undoStack.length || !editable()) return;
    layers[active] = normalizeLayer(JSON.parse(undoStack.pop()), pages.length);
    buildPages();
    scheduleSave();
  }

  const beforeUnload = (e) => {
    if (dirty || saving) {
      save();
      e.preventDefault();
      e.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', beforeUnload);

  // ---------- Grundgerüst ----------
  const $toolbar = h('div', { class: 'toolbar' });
  const $banners = h('div');
  const $pages = h('div', { class: 'pages' });
  root.replaceChildren(h('div', { class: 'viewer' }, $toolbar, $banners, $pages));

  crumbs(
    { label: 'Heft', href: `#/klasse/${data.classId}` },
    { label: role === 'teacher' ? `${data.sheet.title} – ${data.studentName}` : data.sheet.title }
  );

  // Für Lehrkräfte: Blätter der anderen Schüler zum Durchblättern
  let siblings = [];
  if (role === 'teacher' && !isBlank) {
    try {
      siblings = (await api(`/sheets/${data.sheet.id}`)).copies;
    } catch {
      siblings = [];
    }
  }

  function toolButton(id, label, title) {
    return h('button', {
      class: tool === id ? 'on' : '',
      title,
      onclick: () => {
        tool = id;
        $pages.classList.toggle('tool-text', tool === 'text');
        renderToolbar();
        updateTextboxes();
      },
    }, label);
  }

  function renderToolbar() {
    const badge = h('span', { class: `badge ${status}` }, isBlank ? 'eigene Seite' : status);
    const groups = [
      h('div', { class: 'group' },
        h('a', { href: `#/klasse/${data.classId}`, title: 'Zurück zum Heft' }, '←'),
        h('span', { class: 'title', title: data.sheet.title }, data.sheet.title),
        role === 'teacher' ? h('span', { class: 'muted small' }, data.studentName) : null,
        badge),
    ];
    if (editable()) {
      groups.push(h('div', { class: 'group' },
        toolButton('pen', '✎', 'Stift'),
        toolButton('marker', '▮', 'Textmarker'),
        toolButton('eraser', '⌫', 'Radierer (ganze Striche)'),
        toolButton('text', 'T', 'Textfeld (Tastatur)'),
        toolButton('hand', '✋', 'Verschieben')));
      groups.push(h('div', { class: 'group' },
        COLORS[active].map((c) => h('button', {
          class: 'swatch' + (c === color ? ' on' : ''), style: `background:${c}`, title: 'Farbe',
          onclick: () => { color = c; if (tool === 'eraser' || tool === 'hand') tool = 'pen'; renderToolbar(); },
        })),
        h('select', { title: 'Strichstärke', onchange: (e) => (penWidth = Number(e.target.value)) },
          [[1, 'dünn'], [1.6, 'normal'], [3, 'dick']].map(([v, l]) => h('option', { value: v, selected: v === penWidth }, l))),
        h('button', { title: 'Rückgängig (Strg+Z)', onclick: undo }, '↶')));
    }
    groups.push(h('div', { class: 'group' },
      h('button', { title: 'Kleiner', onclick: () => zoom(1 / 1.2) }, '−'),
      h('span', { class: 'small muted' }, `${Math.round(scale * 100)} %`),
      h('button', { title: 'Größer', onclick: () => zoom(1.2) }, '+')));

    const actions = [];
    if (role === 'student' && !isBlank && editable()) {
      actions.push(h('button', { class: 'primary', onclick: submit }, 'Abgeben'));
    }
    if (role === 'teacher') {
      if (status === 'abgegeben' || status === 'korrigiert') {
        actions.push(h('button', { onclick: () => changeStatus('return', 'Zurückgegeben – der Schüler kann wieder bearbeiten.') }, 'Zurückgeben'));
      }
      if (status !== 'korrigiert') {
        actions.push(h('button', { class: 'primary', onclick: () => changeStatus('corrected', 'Als korrigiert markiert.') }, '✓ Korrigiert'));
      }
      const idx = siblings.findIndex((c) => c.id === copyId);
      if (siblings.length > 1) {
        actions.push(
          h('button', { title: 'Vorheriger Schüler', disabled: idx <= 0, onclick: () => (location.hash = `#/blatt/${siblings[idx - 1].id}`) }, '‹'),
          h('span', { class: 'small muted' }, `${idx + 1}/${siblings.length}`),
          h('button', { title: 'Nächster Schüler', disabled: idx >= siblings.length - 1, onclick: () => (location.hash = `#/blatt/${siblings[idx + 1].id}`) }, '›'));
      }
    }
    actions.push(h('a', { class: 'btn', href: `/api/copies/${copyId}/export.pdf`, title: 'Als PDF herunterladen' }, '⤓ PDF'));
    groups.push(h('div', { class: 'group' }, actions));
    groups.push($save);
    $toolbar.replaceChildren(...groups);
    renderBanners();
  }

  function renderBanners() {
    const out = [];
    if (role === 'student' && data.updateAvailable) {
      out.push(h('div', { class: 'banner' },
        h('span', {}, 'Für dieses Blatt gibt es eine neue Version.'),
        h('button', { onclick: acceptUpdate }, 'Neue Version übernehmen'),
        h('span', { class: 'muted small' }, 'Deine Einträge bleiben erhalten.')));
    }
    if (role === 'student' && !editable()) {
      out.push(h('div', { class: 'banner info' },
        status === 'korrigiert'
          ? `Korrigiert am ${fmt(data.correctedAt) || ''}. Die Korrektur steht in Rot auf deinem Blatt.`
          : `Abgegeben am ${fmt(data.submittedAt) || ''}. Zum Weiterarbeiten muss die Lehrkraft das Blatt zurückgeben.`));
    }
    if (role === 'teacher') {
      out.push(h('div', { class: 'banner info' }, 'Du schreibst in die Korrektur-Ebene. Die Einträge des Schülers bleiben unverändert.'));
    }
    $banners.replaceChildren(...out);
  }

  async function submit() {
    if (!confirm('Blatt abgeben? Danach kannst du nichts mehr ändern, bis die Lehrkraft es zurückgibt.')) return;
    await save();
    try {
      await api(`/copies/${copyId}/submit`, { body: {} });
      status = 'abgegeben';
      data.submittedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
      toast('Abgegeben.');
      renderToolbar();
      buildPages();
    } catch (e) {
      toast(e.message, true);
    }
  }

  async function changeStatus(action, msg) {
    await save();
    try {
      const r = await api(`/copies/${copyId}/${action}`, { body: {} });
      status = r.status;
      toast(msg);
      renderToolbar();
    } catch (e) {
      toast(e.message, true);
    }
  }

  async function acceptUpdate() {
    await save();
    await api(`/copies/${copyId}/accept-update`, { body: {} });
    const old = teardown;
    await old();
    root.replaceChildren();
    teardown = await openViewer(root, copyId, { me, api, h, toast, crumbs, fmt });
  }

  // ---------- Seiten ----------
  let pdfDoc = null;
  const rendered = new Map(); // Seite -> {scale, canvas}
  const pageEls = []; // {wrap, ink, live, texts}

  function notesWidth(i) {
    return Math.max(DEFAULT_NOTES, layers.student.pages[i]?.nw || 0, layers.teacher.pages[i]?.nw || 0);
  }

  async function pdfCanvas(i) {
    const cached = rendered.get(i);
    if (cached && cached.scale === scale) return cached.canvas;
    const page = await pdfDoc.getPage(i + 1);
    const dpr = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: scale * dpr });
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf';
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    canvas.style.width = `${pages[i].w * scale}px`;
    canvas.style.height = `${pages[i].h * scale}px`;
    rendered.set(i, { scale, canvas });
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    return canvas;
  }

  function sizeCanvas(canvas, w, h) {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function redrawInk(i) {
    const el = pageEls[i];
    if (!el) return;
    const { w, h: ph } = pages[i];
    const ctx = sizeCanvas(el.ink, (w + notesWidth(i)) * scale, ph * scale);
    for (const kind of ['student', 'teacher']) {
      for (const s of layers[kind].pages[i].strokes) drawStroke(ctx, s, scale);
    }
  }

  function layoutPage(i) {
    const el = pageEls[i];
    const { w, h: ph } = pages[i];
    const nw = notesWidth(i);
    el.wrap.style.width = `${(w + nw) * scale}px`;
    el.wrap.style.height = `${ph * scale}px`;
    el.notes.style.width = `${nw * scale}px`;
    el.notes.style.backgroundSize = `${GRID * scale}px ${GRID * scale}px`;
    el.notesLabel.style.left = `${w * scale + 8}px`;
    sizeCanvas(el.live, (w + nw) * scale, ph * scale);
    redrawInk(i);
  }

  async function buildPages() {
    const keepScroll = { top: $pages.scrollTop, left: $pages.scrollLeft };
    $pages.replaceChildren();
    pageEls.length = 0;
    for (let i = 0; i < pages.length; i++) {
      const { w, h: ph } = pages[i];
      const wrap = h('div', { class: 'page-wrap' });
      wrap.append(h('span', { class: 'pageno' }, String(i + 1)));
      if (pdfDoc) {
        wrap.append(h('div', { class: 'pdf', style: `width:${w * scale}px;height:${ph * scale}px` }));
        pdfCanvas(i).then((c) => wrap.querySelector('div.pdf')?.replaceWith(c));
      } else {
        const tpl = data.sheet.template || 'blanko';
        const size = tpl === 'liniert' ? `100% ${24 * scale}px` : `${GRID * scale}px ${GRID * scale}px`;
        wrap.append(h('div', { class: `tpl ${tpl}`, style: `width:${w * scale}px;height:${ph * scale}px;background-size:${size}` }));
      }
      const notes = h('div', { class: 'notes', title: 'Notizfläche' });
      const notesLabel = h('span', { class: 'notes-label' }, 'Notizen');
      const ink = h('canvas', { class: 'ink' });
      const live = h('canvas', { class: 'ink', style: 'pointer-events:none' });
      const texts = h('div', { class: 'texts' });
      wrap.append(notes, notesLabel, ink, live, texts);
      pageEls[i] = { wrap, notes, notesLabel, ink, live, texts };
      attachPointer(i, ink);
      layoutPage(i);
      renderTexts(i);
      $pages.append(wrap);
    }
    if (isBlank && editable() && role === 'student') {
      $pages.append(h('div', { class: 'add-page' }, h('button', {
        onclick: () => {
          pushUndo();
          pages.push({ w: 595.28, h: 841.89 });
          normalizeLayer(layers.student, pages.length);
          normalizeLayer(layers.teacher, pages.length);
          buildPages();
          scheduleSave();
        },
      }, '+ Seite hinzufügen')));
    }
    $pages.classList.toggle('tool-text', tool === 'text');
    $pages.scrollTop = keepScroll.top;
    $pages.scrollLeft = keepScroll.left;
  }

  function zoom(f) {
    scale = Math.min(3, Math.max(0.4, scale * f));
    renderToolbar();
    buildPages();
  }

  // Notizfläche verbreitern, wenn jemand nah am rechten Rand schreibt.
  function maybeGrow(i, x) {
    const nw = notesWidth(i);
    if (x > pages[i].w + nw - 70) {
      layers[active].pages[i].nw = nw + GROW_STEP;
      layoutPage(i);
    }
  }

  // ---------- Textfelder ----------
  function autosize(ta) {
    ta.style.width = '0px';
    ta.style.height = '0px';
    ta.style.width = `${Math.max(40, ta.scrollWidth + 6)}px`;
    ta.style.height = `${ta.scrollHeight + 2}px`;
  }

  function renderTexts(i) {
    pageEls[i].texts.replaceChildren();
    for (const kind of ['student', 'teacher']) {
      for (const t of layers[kind].pages[i].texts) addTextbox(i, kind, t);
    }
    updateTextboxes();
  }

  function addTextbox(i, kind, t) {
    const list = layers[kind].pages[i].texts;
    const mine = kind === active && editable();
    const ta = h('textarea', {
      class: 'textbox',
      spellcheck: 'false',
      readonly: !mine,
      style: `left:${t.x * scale}px;top:${t.y * scale}px;font-size:${(t.s || 12) * scale}px;color:${t.c}`,
    });
    ta.value = t.t || '';
    ta.dataset.mine = mine ? '1' : '';
    ta.style.pointerEvents = tool === 'text' && mine ? 'auto' : 'none';
    if (mine) {
      let first = true;
      ta.addEventListener('focus', () => (first = true));
      ta.addEventListener('input', () => {
        if (first) {
          pushUndo();
          first = false;
        }
        t.t = ta.value;
        autosize(ta);
        maybeGrow(i, t.x + ta.offsetWidth / scale);
        scheduleSave();
      });
      ta.addEventListener('blur', () => {
        if (!ta.value.trim()) {
          const idx = list.indexOf(t);
          if (idx >= 0) list.splice(idx, 1);
          ta.remove();
          scheduleSave();
        }
      });
    }
    pageEls[i].texts.append(ta);
    if (ta.isConnected) autosize(ta);
    else requestAnimationFrame(() => autosize(ta));
    return ta;
  }

  function updateTextboxes() {
    for (const el of pageEls) {
      for (const ta of el.texts.children) {
        ta.style.pointerEvents = tool === 'text' && ta.dataset.mine ? 'auto' : 'none';
      }
    }
  }

  // ---------- Eingabe (Stift, Maus, Finger) ----------
  function attachPointer(i, canvas) {
    let mode = null; // 'draw' | 'erase' | 'scroll'
    let stroke = null;
    let last = null;
    let scrollStart = null;

    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale];
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'pen') penSeen = true;
      const fingerWhilePen = e.pointerType === 'touch' && penSeen;
      if (tool === 'hand' || !editable() || fingerWhilePen) {
        mode = 'scroll';
        scrollStart = { x: e.clientX, y: e.clientY, top: $pages.scrollTop, left: $pages.scrollLeft };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== undefined && e.button > 0) return;
      const [x, y] = pos(e);
      if (tool === 'text') {
        e.preventDefault();
        pushUndo();
        const t = { x: Math.round(x * 10) / 10, y: Math.round((y - 8) * 10) / 10, s: 12, c: color, t: '' };
        layers[active].pages[i].texts.push(t);
        const ta = addTextbox(i, active, t);
        ta.focus({ preventScroll: true });
        pendingFocus = ta;
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      pushUndo();
      if (tool === 'eraser') {
        mode = 'erase';
        erase(x, y);
        return;
      }
      mode = 'draw';
      const style = tool === 'marker' ? MARKER : { c: color, w: penWidth, a: 1 };
      stroke = { c: style.c, w: style.w, a: style.a, pts: [Math.round(x * 10) / 10, Math.round(y * 10) / 10] };
      last = [x, y];
      drawLive();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!mode) return;
      if (mode === 'scroll') {
        $pages.scrollTop = scrollStart.top - (e.clientY - scrollStart.y);
        $pages.scrollLeft = scrollStart.left - (e.clientX - scrollStart.x);
        return;
      }
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of events.length ? events : [e]) {
        const [x, y] = pos(ev);
        if (mode === 'erase') {
          erase(x, y);
          continue;
        }
        if (Math.hypot(x - last[0], y - last[1]) < 0.6) continue;
        stroke.pts.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
        last = [x, y];
      }
      if (mode === 'draw') drawLive();
    });

    const end = () => {
      if (pendingFocus) {
        const ta = pendingFocus;
        pendingFocus = null;
        if (document.activeElement !== ta) ta.focus({ preventScroll: true });
      }
      if (mode === 'draw' && stroke) {
        layers[active].pages[i].strokes.push(stroke);
        let maxX = 0;
        for (let k = 0; k < stroke.pts.length; k += 2) maxX = Math.max(maxX, stroke.pts[k]);
        stroke = null;
        pageEls[i].live.getContext('2d').clearRect(0, 0, 1e5, 1e5);
        redrawInk(i);
        maybeGrow(i, maxX);
        scheduleSave();
      } else if (mode === 'erase') {
        scheduleSave();
      }
      mode = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    function drawLive() {
      const ctx = pageEls[i].live.getContext('2d');
      ctx.clearRect(0, 0, 1e5, 1e5);
      drawStroke(ctx, stroke, scale);
    }

    function erase(x, y) {
      const list = layers[active].pages[i].strokes;
      const r = 6 / scale + 2;
      let changed = false;
      for (let k = list.length - 1; k >= 0; k--) {
        if (strokeHit(list[k], x, y, r)) {
          list.splice(k, 1);
          changed = true;
        }
      }
      if (changed) redrawInk(i);
    }
  }

  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLTextAreaElement)) {
      e.preventDefault();
      undo();
    }
  };
  window.addEventListener('keydown', onKey);

  // ---------- Start ----------
  if (data.pdfUrl) {
    const pdfjs = await loadPdfjs();
    pdfDoc = await pdfjs.getDocument({ url: data.pdfUrl, withCredentials: true }).promise;
  }
  const avail = Math.max(320, $pages.clientWidth - 70);
  scale = Math.min(1.8, Math.max(0.5, avail / (pages[0].w + DEFAULT_NOTES)));
  renderToolbar();
  await buildPages();

  let teardown = async () => {
    window.removeEventListener('beforeunload', beforeUnload);
    window.removeEventListener('keydown', onKey);
    clearTimeout(retryTimer);
    if (dirty) await save();
    if (pdfDoc) pdfDoc.destroy();
    return true;
  };
  return () => teardown();
}
