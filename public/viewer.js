// Blattansicht: PDF anzeigen, darüber schreiben (Stift, Marker, Text), Notizfläche rechts, Korrektur-Ebene.
// Koordinaten aller Einträge sind PDF-Punkte, Ursprung oben links auf der Seite.
// Die Notizfläche liegt rechts der Seite (x > Seitenbreite) und wächst nach rechts mit.

import * as offline from './offline.js';
import { feedbackPanel } from './feedback-ui.js';
import { mergeLayer } from './merge.js';
import { recognizeShape, snapLine } from './shapes.js';
import { STICKERS, MODELS } from './stickers.js';
import { openScanner, uploadScan, fitOnPage } from './scan.js';

const DEFAULT_NOTES = 240; // Startbreite der Notizfläche in Punkten
const GROW_STEP = 300;
const GRID = 14.17; // 5 mm
const COLORS = {
  student: ['#1d2430', '#1f5fd1', '#1b8a3a', '#d32f2f'],
  teacher: ['#d32f2f', '#1b8a3a', '#1f5fd1', '#1d2430'],
};
// Vorschläge für eigene Stifte; jede andere Farbe geht über die Farbauswahl des Geräts
const STIFTFARBEN = ['#000000', '#6b6c70', '#8d5524', '#7b1fa2', '#c2185b', '#ff5ca8', '#ef6c00', '#ffb300', '#9e9d24', '#00695c', '#00acc1', '#0d2a5c'];
const MAX_STIFTE = 12;
const MARKER = { c: '#ffd400', w: 12, a: 0.35 };
const MM = 72 / 25.4; // 1 mm in PDF-Punkten – Geodreieck, Lineal und Zirkel rechnen im Maßstab des Blatts
const SVGNS = 'http://www.w3.org/2000/svg';
const cm = (pt) => (pt / MM / 10).toFixed(1).replace('.', ',');

// Werkzeuge in mm, Ursprung = Nullpunkt der Skala
function instrumentSvg(type) {
  const t = [];
  const tick = (x1, y1, x2, y2, w = 0.18) => t.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#003070" stroke-width="${w}"/>`);
  const label = (x, y, txt, size = 2.6, anchor = 'middle', fill = '#003070') => t.push(`<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" fill="${fill}" font-family="Calibri,Arial,sans-serif">${txt}</text>`);
  if (type === 'geo') {
    t.push('<polygon points="-80,0 80,0 0,-80" fill="rgba(0,68,148,.07)" stroke="#004494" stroke-width=".35"/>');
    for (let k = -75; k <= 75; k++) {
      const len = k % 10 === 0 ? 4 : k % 5 === 0 ? 2.6 : 1.5;
      tick(k, 0, k, -len);
      if (k % 10 === 0 && k !== 0) label(k, -6, Math.abs(k / 10));
    }
    t.push('<polygon points="0,-0.2 -1.4,-4.5 1.4,-4.5" fill="#D10019"/>');
    // Winkelskala
    for (let d = 0; d <= 180; d++) {
      const r1 = d % 10 === 0 ? 46.5 : d % 5 === 0 ? 48.5 : 50;
      const a = (d * Math.PI) / 180;
      tick((r1 * Math.cos(a)).toFixed(2), (-r1 * Math.sin(a)).toFixed(2), (52 * Math.cos(a)).toFixed(2), (-52 * Math.sin(a)).toFixed(2), d % 10 ? 0.15 : 0.22);
      if (d % 10 === 0) {
        label((43 * Math.cos(a)).toFixed(2), (-43 * Math.sin(a) + 0.9).toFixed(2), d);
        if (d > 0 && d < 180) label((38.5 * Math.cos(a)).toFixed(2), (-38.5 * Math.sin(a) + 0.8).toFixed(2), 180 - d, 2, 'middle', '#6f86c2');
      }
    }
    t.push('<path d="M -52 0 A 52 52 0 0 1 52 0" fill="none" stroke="#004494" stroke-width=".15"/>');
    t.push('<line x1="0" y1="0" x2="0" y2="-80" stroke="#004494" stroke-width=".12" stroke-dasharray="1 1"/>');
    for (const y of [-10, -20, -30]) t.push(`<line x1="${-80 - y}" y1="${y}" x2="${80 + y}" y2="${y}" stroke="#004494" stroke-width=".1" stroke-dasharray=".6 1.2"/>`);
    label(0, -66, 'jbs.mm', 3.2, 'middle', '#004494');
  } else if (type === 'lineal') {
    t.push('<rect x="-6" y="0" width="312" height="40" rx="1.5" fill="rgba(0,68,148,.07)" stroke="#004494" stroke-width=".35"/>');
    for (let k = 0; k <= 300; k++) {
      const len = k % 10 === 0 ? 6 : k % 5 === 0 ? 4 : 2.5;
      tick(k, 0, k, len);
      if (k % 10 === 0) label(k, 9.5, k / 10);
    }
    for (let k = 0; k <= 300; k++) {
      const len = k % 10 === 0 ? 4 : 2;
      if (k % 5 === 0) tick(k, 40, k, 40 - len, 0.14);
    }
    label(303, 20, 'cm', 2.6, 'end');
  }
  return t.join('');
}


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

function fmtNum(n) {
  return Number.isInteger(n) ? String(n) : Number(n).toLocaleString('de-DE', { maximumFractionDigits: 1 });
}

function emptyPage() {
  return { strokes: [], texts: [], images: [], tapes: [], nw: 0 };
}

function normalizeLayer(layer, n) {
  const l = layer && Array.isArray(layer.pages) ? layer : { pages: [] };
  for (let i = 0; i < n; i++) {
    const p = l.pages[i] || emptyPage();
    p.strokes = Array.isArray(p.strokes) ? p.strokes : [];
    p.texts = Array.isArray(p.texts) ? p.texts : [];
    p.images = Array.isArray(p.images) ? p.images : [];
    p.tapes = Array.isArray(p.tapes) ? p.tapes : [];
    p.nw = Number(p.nw) || 0;
    l.pages[i] = p;
  }
  return l;
}

function tracePath(ctx, pts, scale, poly = false) {
  const n = pts.length / 2;
  ctx.beginPath();
  if (n === 1) {
    ctx.moveTo(pts[0] * scale, pts[1] * scale);
    ctx.lineTo(pts[0] * scale + 0.1, pts[1] * scale + 0.1);
    return;
  }
  ctx.moveTo(pts[0] * scale, pts[1] * scale);
  if (poly) {
    // erkannte Form: gerade Kanten, spitze Ecken
    for (let i = 1; i < n; i++) ctx.lineTo(pts[i * 2] * scale, pts[i * 2 + 1] * scale);
    return;
  }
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
  tracePath(ctx, s.pts, scale, s.k === 'poly');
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

// Bild verkleinern (max. 1600 px) und als JPEG bzw. PNG (bei Transparenz klein genug) liefern
async function prepareImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Bild kann nicht gelesen werden (Format?).'));
      im.src = url;
    });
    const max = 1600;
    const f = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * f));
    const hgt = Math.max(1, Math.round(img.naturalHeight * f));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hgt;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, hgt);
    ctx.drawImage(img, 0, 0, w, hgt);
    const out = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.86));
    return { blob: out, w, h: hgt };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

// Blattkopf (Name, Datum, Klasse): trägt der Server beim ersten Öffnen ein. Ohne Verbindung merkt sich das Gerät den Tag.
async function firstOpenOffline(data, waiting) {
  if (data.role !== 'student' || !data.kopf?.neu) return;
  const now = new Date();
  let datum = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (waiting) datum = waiting.body.datum || datum;
  else await offline.queueAction({ path: `/copies/${data.id}/kopf`, body: data.kopf.fest ? {} : { datum } });
  if (!data.kopf.fest) for (const t of data.kopf.items) if (t.k === 'datum') t.t = datum.split('-').reverse().join('.');
}

export async function openViewer(root, copyId, ctx) {
  // Vorher schon ohne Verbindung geöffnet? Dann zählt dieser Tag
  const waiting = (await offline.pendingActions()).find((a) => a.path === `/copies/${copyId}/kopf`);
  const data = await ctx.api(`/copies/${copyId}`, { headers: { 'X-Heft-Oeffnen': waiting?.body.datum || '1' } });
  await firstOpenOffline(data, waiting).catch(() => {});
  if (data.sheet.kind === 'webapp') return openWebapp(root, data, ctx);
  if (data.sheet.kind === 'file') {
    // Datei zum Herunterladen: kein Blatt zum Beschreiben
    const { h } = ctx;
    ctx.crumbs({ label: 'Lernportfolio', href: `#/klasse/${data.classId}` }, { label: data.sheet.title });
    root.replaceChildren(h('div', { class: 'card', style: 'max-width:520px;margin:2rem auto' },
      h('h2', { style: 'margin-top:0' }, data.sheet.title),
      h('p', { class: 'muted' }, `${data.download?.name || ''} · ${Math.max(1, Math.round((data.download?.size || 0) / 1024))} KB`),
      h('a', { class: 'btn primary', href: data.download?.url }, '⤓ Herunterladen'),
      h('p', {}, h('a', { href: `#/klasse/${data.classId}` }, '← zurück zum Lernportfolio'))));
    return () => true;
  }
  return runViewer(root, data, ctx);
}

// Gemeinsame Seite: eine Ebene für alle, Änderungen werden live abgeglichen
export async function openBoard(root, boardId, ctx) {
  const b = await ctx.api(`/boards/${boardId}`);
  return runViewer(root, {
    id: b.id,
    board: b,
    classId: b.classId,
    role: b.role === 'teacher' ? 'teacher' : 'student',
    status: 'board',
    sheet: { id: null, title: b.title, kind: 'board', template: b.template },
    studentName: b.ownerName || '',
    pages: b.pages,
    pdfUrl: b.pdfUrl,
    layers: { student: { data: b.layer }, teacher: { data: { pages: [] } } },
    fields: b.fields || [],
    results: null,
  }, ctx);
}

async function runViewer(root, data, { me, api, h, toast, crumbs, fmt, startPage = 0 }) {
  // Prüfungen: Schüler dürfen nicht drucken (Druckansicht bleibt leer)
  document.body.classList.toggle('no-print', !!(data.role === 'student' && (data.exam || data.board?.mayPdf === false)));
  const copyId = data.id;
  const board = data.board || null;
  const role = data.role;
  // Auf gemeinsamen Seiten schreiben alle (auch Lehrkräfte) in dieselbe Ebene
  const active = board ? 'student' : role;
  const palette = board && role === 'teacher' ? COLORS.teacher : COLORS[active];
  const isBlank = data.sheet.kind === 'blank' || (board && !data.pdfUrl);

  const layers = {
    student: normalizeLayer(data.layers.student.data, data.pages.length),
    teacher: normalizeLayer(data.layers.teacher.data, data.pages.length),
  };
  let pages = data.pages.slice();
  const headOn = (i) => (data.kopf?.items || []).filter((t) => t.page === i);
  const drawHead = (ctx, i, sc) => {
    for (const t of headOn(i)) {
      ctx.fillStyle = '#1f5fd1';
      ctx.font = `${t.s * sc}px Calibri, Arial, sans-serif`;
      ctx.fillText(t.t, t.x * sc, t.y * sc);
    }
  };
  if (isBlank) {
    const n = Math.max(pages.length, layers.student.pages.length);
    while (pages.length < n) pages.push({ w: 595.28, h: 841.89 });
    normalizeLayer(layers.student, n);
    normalizeLayer(layers.teacher, n);
  }

  let status = data.status;
  // Abgleich (offline / mehrere Geräte): Stand des Servers, von dem dieses Gerät ausgeht
  const clone = (o) => JSON.parse(JSON.stringify(o));
  let base = board ? null : clone(data.layers[active].data || { pages: [] });
  let baseRev = board ? null : data.layers[active].rev ?? null;
  let submitWaiting = false;
  let pendingOnOpen = false;
  if (!board) {
    const pend = await offline.getPending(copyId, active);
    if (pend) {
      pendingOnOpen = true;
      // Auf diesem Gerät liegt ein neuerer, noch nicht übertragener Stand
      layers[active] = normalizeLayer(mergeLayer(pend.base, pend.data, data.layers[active].data), Math.max(data.pages.length, pend.data.pages?.length || 0));
      base = pend.base;
      baseRev = pend.baseRev;
      if (pend.submit) {
        submitWaiting = true;
        status = 'abgegeben';
      }
    }
  }
  const releaseOffline = board ? () => {} : offline.viewerOpened(copyId, active);
  const editable = () => !submitWaiting && !(data.archived && role === 'student') && ((!!board && board.can !== 'view') || (!board && (role === 'teacher' || ['offen', 'begonnen'].includes(status))));
  // Präsentieren (Lehrkraft) bzw. Folgen (Schüler)
  let question = null; // offene Frage des Schülers (Frage-Knopf)
  async function toggleQuestion() {
    try {
      if (question) {
        await api(`/copies/${copyId}/question`, { method: 'DELETE' });
        question = null;
        toast('Frage zurückgezogen.');
      } else {
        const text = prompt('Worum geht es? (kannst du auch leer lassen)', '');
        if (text === null) return;
        const page = viewPos().page;
        await api(`/copies/${copyId}/question`, { body: { page, text } });
        question = { page, text };
        toast('Deine Lehrkraft sieht jetzt, dass du eine Frage hast.');
      }
    } catch (x) {
      toast(x.offline ? 'Fragen gehen nur mit Verbindung.' : x.message, true);
    }
    renderToolbar();
  }
  let presenting = board?.presenting && board.can === 'edit' && board.presenting.teacherId === me.id ? board.presenting : null;
  const followingState = board?.presenting && board.can === 'view' ? board.presenting : null;
  let follow = !!followingState;

  // Selbstkontrolle
  const fields = data.fields || [];
  let results = data.results || null;
  const kiErgebnis = {}; // Feld → Ergebnis der KI (nur beim Schüler)
  // Selbstkorrektur: Lösungen liegen erst nach „Lösung ansehen“ (oder der Abgabe) auf dem Gerät
  const hasSolutions = () => fields.some((f) => f.solution !== undefined || f.expected !== undefined);
  const canCheck = () => role === 'student' && !board && !!data.selfCheck && editable();
  // Folgen: Hat die Lehrkraft die Lösungen schon eingeblendet?
  let showSolutions = !!(board?.presenting && board.can === 'view' && board.presenting.solutions);
  if (!layers.student.answers || typeof layers.student.answers !== 'object') layers.student.answers = {};
  const answersRef = () => {
    if (!layers.student.answers || typeof layers.student.answers !== 'object') layers.student.answers = {};
    return layers.student.answers;
  };

  let tool = 'pen';
  // Formerkennung an/aus (gemerkt je Gerät)
  let shapesOn = true;
  try {
    shapesOn = localStorage.getItem('heft.formen') !== '0';
  } catch {}
  let color = palette[0];
  // Eigene Stifte: je Konto auf diesem Gerät gemerkt
  const STIFTE_KEY = `heft.stifte:${me.id}`;
  let eigeneStifte = [];
  try {
    const l = JSON.parse(localStorage.getItem(STIFTE_KEY) || '[]');
    if (Array.isArray(l)) eigeneStifte = l.filter((c) => /^#[0-9a-f]{6}$/.test(c) && !palette.includes(c)).slice(0, MAX_STIFTE);
  } catch {}
  // Menü ausgeblendet (nur auf kleinen Bildschirmen wirksam): gilt, bis die App geschlossen wird
  let menuAus = false;
  try {
    menuAus = sessionStorage.getItem('heft.menuAus') === '1';
  } catch {}
  let penWidth = 1.6;
  let scale = 1;
  let penSeen = false;
  // Touch-Geräte: Finger scrollt (nativ, flüssig), Stift schreibt. Ohne Stift kann man "Finger schreibt" einschalten.
  const isTouch = navigator.maxTouchPoints > 0;
  let fingerDraws = false;
  try {
    fingerDraws = localStorage.getItem('heft.fingerDraws') === '1';
  } catch {
    /* kein localStorage */
  }
  // iPad/iPhone-Safari meldet touchType 'stylus' für den Apple Pencil – dort darf der Finger nativ scrollen
  let stylusAware = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let pendingFocus = null;
  // Lasso-Auswahl: { page, strokes: [...], texts: [...] } (Objekte der aktiven Ebene)
  let selection = null;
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
    saveTimer = setTimeout(save, board ? 350 : 1000);
  }

  const uploadOfflineImages = (layer) => offline.uploadImages(layer);

  async function save() {
    clearTimeout(saveTimer);
    if (!dirty || saving) return;
    saving = true;
    dirty = false;
    setSaveState('Speichert …');
    try {
      if (board) {
        await saveBoard();
        setSaveState(`Gespeichert ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`);
        return;
      }
      const sent = clone(layers[active]);
      let r;
      let uploaded = new Map();
      try {
        uploaded = await uploadOfflineImages(sent);
        r = await offline.pushLayer(copyId, active, sent, base, baseRev);
      } catch (e) {
        if (!offline.isNetworkError(e)) throw e;
        // Keine Verbindung: auf dem Gerät ablegen, später übertragen
        await offline.putPending({ copyId, kind: active, data: layers[active], base, baseRev });
        dirty = true;
        setSaveState('Auf dem Gerät gespeichert – wird übertragen, sobald Verbindung besteht');
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => { retryTimer = null; save(); }, 15000);
        return;
      }
      // Offline eingefügte Bilder sind jetzt hochgeladen: Verweise übernehmen
      if (uploaded.size) {
        for (const p of layers[active].pages) for (const im of p.images || []) if (uploaded.has(im.src)) im.src = uploaded.get(im.src);
      }
      base = clone(r.data);
      baseRev = r.rev;
      if (r.merged) {
        // Ein anderes Gerät hat inzwischen gespeichert: zusammenführen und neu zeichnen
        const before = JSON.stringify(layers[active]);
        layers[active] = normalizeLayer(mergeLayer(sent, layers[active], r.data), Math.max(pages.length, r.data.pages?.length || 0));
        if (isBlank && layers[active].pages.length > pages.length) {
          while (pages.length < layers[active].pages.length) pages.push({ w: 595.28, h: 841.89 });
          normalizeLayer(layers.student, pages.length);
          normalizeLayer(layers.teacher, pages.length);
          await buildPages();
        } else {
          pageEls.forEach((_, k) => { redrawInk(k); renderTexts(k); renderImages(k); renderFields(k); });
        }
        if (JSON.stringify(sent) !== before) dirty = true;
        toast('Mit dem Stand eines anderen Geräts zusammengeführt.');
      } else if (uploaded.size) {
        pageEls.forEach((_, k) => renderImages(k));
      }
      await offline.dropPending(copyId, active).catch(() => {});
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
      // Prüfung gestartet oder eingesammelt: zurück ins Heft
      if (/Prüfung|eingesammelt/.test(e.message)) {
        dirty = false;
        clearTimeout(retryTimer);
        toast(e.message, true);
        location.hash = `#/klasse/${data.classId}`;
      }
    } finally {
      saving = false;
      if (dirty && !retryTimer) scheduleSave();
    }
  }

  // ---------- Gemeinsame Seite: Abgleich ----------
  // Alle Elemente der Ebene mit Kennung; "synced" ist der Stand, den der Server kennt.
  function itemsOf(layer) {
    const m = new Map();
    layer.pages.forEach((p, i) => {
      for (const st of p.strokes) {
        if (!st.id) st.id = rid();
        m.set(st.id, { page: i, kind: 's', json: JSON.stringify(st) });
      }
      for (const t of p.texts) {
        if (!t.id) t.id = rid();
        m.set(t.id, { page: i, kind: 't', json: JSON.stringify(t) });
      }
      for (const im of p.images || []) {
        if (!im.id) im.id = rid();
        m.set(im.id, { page: i, kind: 'i', json: JSON.stringify(im) });
      }
      for (const tp of p.tapes || []) {
        if (!tp.id) tp.id = rid();
        m.set(tp.id, { page: i, kind: 'b', json: JSON.stringify(tp) });
      }
      if (p.nw || p.tpl || p.bm) {
        const md = { nw: p.nw || 0 };
        if (p.tpl) md.tpl = p.tpl;
        if (p.bm) md.bm = 1;
        m.set(`nw:${i}`, { page: i, kind: 'm', json: JSON.stringify(md) });
      }
    });
    // Einträge in den Feldern des Arbeitsblatts (Maschinenschrift, Ankreuzfelder)
    for (const [fid, v] of Object.entries(layer.answers || {})) {
      if (v === '' || v === false || v == null) continue;
      const f = fields.find((x) => x.id === fid);
      m.set(`a:${fid}`, { page: f ? f.page : 0, kind: 'a', json: JSON.stringify({ v }) });
    }
    return m;
  }
  let synced = board ? itemsOf(layers.student) : null;
  let seenRev = board ? board.rev : 0;
  let syncedPages = board ? pages.length : 0;

  async function saveBoard() {
    const cur = itemsOf(layers.student);
    const ops = [];
    for (const [id, it] of cur) {
      const was = synced.get(id);
      if (was?.json !== it.json || was?.page !== it.page) ops.push({ id, page: it.page, kind: it.kind, data: JSON.parse(it.json) });
    }
    for (const [id, it] of synced) if (!cur.has(id)) ops.push({ id, page: it.page, kind: it.kind, deleted: true });
    if (!ops.length && syncedPages === pages.length) return;
    await api(`/boards/${board.id}/ops`, { body: { ops, pageCount: pages.length } });
    synced = cur;
    syncedPages = pages.length;
  }

  // Änderungen der anderen holen und einarbeiten (eigene, noch nicht gesendete bleiben unangetastet)
  let pulling = false;
  async function pullBoard() {
    if (!board || pulling) return;
    pulling = true;
    try {
      const r = await api(`/boards/${board.id}/changes?since=${seenRev}`);
      const cur = itemsOf(layers.student);
      const touched = new Set();
      const answerPages = new Set();
      let relayout = false;
      if (r.pageCount > pages.length && isBlank) {
        while (pages.length < r.pageCount) pages.push({ w: 595.28, h: 841.89 });
        normalizeLayer(layers.student, pages.length);
        normalizeLayer(layers.teacher, pages.length);
        syncedPages = pages.length;
        relayout = 'all';
      }
      for (const it of r.items) {
        const local = cur.get(it.id);
        const pending = (local && synced.get(it.id)?.json !== local.json) || (!local && synced.has(it.id));
        if (pending) continue;
        if (it.kind === 'a') {
          const fid = it.id.slice(2);
          if (it.deleted) {
            delete answersRef()[fid];
            synced.delete(it.id);
          } else {
            answersRef()[fid] = it.data.v;
            synced.set(it.id, { page: it.page, kind: 'a', json: JSON.stringify({ v: it.data.v }) });
          }
          answerPages.add(it.page);
          continue;
        }
        const pg = layers.student.pages[it.page];
        if (!pg) continue;
        if (it.kind === 'm') {
          if (!it.deleted) {
            pg.nw = Number(it.data.nw) || 0;
            if (it.data.tpl) pg.tpl = it.data.tpl;
            else delete pg.tpl;
            if (it.data.bm) pg.bm = 1;
            else delete pg.bm;
            const md = { nw: pg.nw };
            if (pg.tpl) md.tpl = pg.tpl;
            if (pg.bm) md.bm = 1;
            synced.set(it.id, { page: it.page, kind: 'm', json: JSON.stringify(md) });
            relayout = 'all';
          } else {
            delete pg.tpl;
            delete pg.bm;
          }
          relayout = relayout || new Set();
          if (relayout !== 'all') relayout.add(it.page);
          continue;
        }
        layers.student.pages.forEach((p, k) => {
          const n = p.strokes.length + p.texts.length + p.images.length + p.tapes.length;
          p.strokes = p.strokes.filter((x) => x.id !== it.id);
          p.texts = p.texts.filter((x) => x.id !== it.id);
          p.images = p.images.filter((x) => x.id !== it.id);
          p.tapes = p.tapes.filter((x) => x.id !== it.id);
          if (p.strokes.length + p.texts.length + p.images.length + p.tapes.length !== n) touched.add(k);
        });
        if (it.deleted) synced.delete(it.id);
        else {
          const obj = { ...it.data, id: it.id };
          (it.kind === 's' ? pg.strokes : it.kind === 'i' ? pg.images : it.kind === 'b' ? pg.tapes : pg.texts).push(obj);
          synced.set(it.id, { page: it.page, kind: it.kind, json: JSON.stringify(obj) });
        }
        touched.add(it.page);
      }
      seenRev = r.rev;
      // Felder neu zeichnen – nicht in dem Feld, in dem gerade geschrieben wird
      for (const i of answerPages) {
        const box = pageEls[i]?.fieldBox;
        if (box && !box.contains(document.activeElement)) renderFields(i);
        else if (box) for (const inp of box.querySelectorAll('[data-fid]')) {
          if (inp === document.activeElement) continue;
          const v = answersRef()[inp.dataset.fid];
          if (inp.type === 'checkbox') inp.checked = !!v;
          else inp.value = v ?? '';
        }
      }
      if (relayout === 'all') return buildPages();
      if (relayout instanceof Set) for (const i of relayout) layoutPage(i);
      for (const i of touched) {
        redrawInk(i);
        renderImages(i);
        renderTapes(i);
        const el = pageEls[i];
        if (el && !el.texts.contains(document.activeElement)) renderTexts(i);
      }
    } catch (e) {
      if (/gesperrt|Kein Zugriff/.test(e.message)) {
        toast(e.message, true);
        location.hash = `#/klasse/${data.classId}`;
      }
    } finally {
      pulling = false;
    }
  }

  let events = null;
  let pollTimer = null;
  if (board) {
    try {
      events = new EventSource(`/api/boards/${board.id}/events`);
      events.onmessage = (e) => {
        const msg = JSON.parse(e.data || '{}');
        if (msg.rev > seenRev) pullBoard();
      };
    } catch {
      events = null;
    }
    pollTimer = setInterval(pullBoard, 15000);
  }

  async function shareDialog() {
    const fresh = await api(`/boards/${board.id}`);
    const box = h('div', { class: 'modal-back', onclick: (e) => e.target === box && box.remove() });
    const all = h('input', { type: 'checkbox', checked: fresh.shareClass });
    const list = fresh.classmates.map((m) => ({ m, cb: h('input', { type: 'checkbox', checked: fresh.shares.some((x) => x.id === m.id) }) }));
    box.append(h('div', { class: 'modal' },
      h('h2', { style: 'margin-top:0' }, 'Seite teilen'),
      h('p', { class: 'muted small' }, 'Alle, mit denen du teilst, können die Seite gleichzeitig mit dir bearbeiten.'),
      h('label', { class: 'check' }, all, ' Ganze Klasse'),
      h('div', { class: 'share-list' }, list.map(({ m, cb }) => h('label', { class: 'check' }, cb, ' ', m.name))),
      h('div', { class: 'row', style: 'margin-top:1rem;justify-content:flex-end' },
        h('button', { onclick: () => box.remove() }, 'Abbrechen'),
        h('button', { class: 'primary', onclick: async () => {
          try {
            await api(`/boards/${board.id}/shares`, { method: 'PUT', body: { shareClass: all.checked, userIds: list.filter((x) => x.cb.checked).map((x) => x.m.id) } });
            board.shareClass = all.checked;
            board.shares = list.filter((x) => x.cb.checked).map((x) => x.m);
            toast(all.checked ? 'Mit der ganzen Klasse geteilt.' : board.shares.length ? `Mit ${board.shares.length} Mitschüler(n) geteilt.` : 'Seite ist privat.');
            box.remove();
            renderToolbar();
          } catch (e) {
            toast(e.message, true);
          }
        } }, 'Speichern'))));
    document.body.append(box);
  }

  function shareLabel() {
    if (board.inArea) return 'Zusammenarbeitsbereich';
    if (board.shareClass) return 'mit der Klasse geteilt';
    if (board.shares?.length) return `geteilt mit ${board.shares.map((x) => x.name.split(' ')[0]).join(', ')}`;
    return 'privat';
  }

  function pushUndo() {
    undoStack.push(JSON.stringify(layers[active]));
    if (undoStack.length > 60) undoStack.shift();
  }

  function undo() {
    if (!undoStack.length || !editable()) return;
    selection = null;
    renderSelMenu();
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
  // Rückmeldung (Kommentar, Stempel, Sprachnachricht) – nicht bei leeren Seiten und gemeinsamen Seiten
  const $feedback = !board && !isBlank && !data.offline ? feedbackPanel({ copyId, role, api, h, toast, fmt }) : h('div');
  $banners.classList.add('banners');
  $feedback.classList.add('rueckmeldung');
  const $viewer = h('div', { class: 'viewer' + (menuAus ? ' menu-aus' : '') }, $toolbar, $banners, $feedback, $pages);
  root.replaceChildren($viewer);
  function setMenu(aus) {
    menuAus = aus;
    try { sessionStorage.setItem('heft.menuAus', aus ? '1' : '0'); } catch {}
    if (aus && stickerPop) closeStickers();
    $viewer.classList.toggle('menu-aus', aus);
    renderToolbar();
  }

  crumbs(
    { label: 'Lernportfolio', href: `#/klasse/${data.classId}` },
    { label: role === 'teacher' && !board ? `${data.sheet.title} – ${data.studentName}` : data.sheet.title }
  );

  // Für Lehrkräfte: Blätter der anderen Schüler zum Durchblättern
  let siblings = [];
  if (role === 'teacher' && !isBlank && !board) {
    try {
      siblings = (await api(`/sheets/${data.sheet.id}`)).copies;
    } catch {
      siblings = [];
    }
  }

  function toolButton(id, label, title, platz = '') {
    return h('button', {
      class: platz + (tool === id ? ' on' : ''),
      title,
      onclick: () => {
        tool = id;
        clearSelection();
        applyTouchAction();
        $pages.classList.toggle('tool-text', tool === 'text');
        renderToolbar();
        updateTextboxes();
      },
    }, label);
  }

  function waehleFarbe(c) {
    color = c;
    if (selection) {
      // Auswahl umfärben
      pushUndo();
      for (const st of selection.strokes) if ((st.a ?? 1) >= 1) st.c = c;
      for (const t of selection.texts) t.c = c;
      redrawInk(selection.page);
      renderTexts(selection.page);
      drawSelection();
      scheduleSave();
      return renderToolbar();
    }
    if (tool === 'eraser' || tool === 'hand') tool = 'pen';
    renderToolbar();
  }

  // ---------- Eigene Stifte ----------
  let stiftBox = null;
  function stiftDialog() {
    let neu = STIFTFARBEN.find((c) => !eigeneStifte.includes(c)) || STIFTFARBEN[0];
    const merken = () => { try { localStorage.setItem(STIFTE_KEY, JSON.stringify(eigeneStifte)); } catch {} };
    const zu = () => { stiftBox?.remove(); stiftBox = null; };
    const probe = h('div', { class: 'stiftprobe' });
    const wahl = h('input', { type: 'color', value: neu, 'aria-label': 'Andere Farbe', oninput: (e) => zeige(e.target.value.toLowerCase()) });
    const punkte = STIFTFARBEN.map((c) => h('button', { class: 'swatch', style: `background:${c}`, title: c, onclick: () => zeige(c) }));
    const meine = h('div');
    function zeige(c) {
      neu = c;
      wahl.value = c;
      probe.style.background = c;
      punkte.forEach((p, i) => p.classList.toggle('on', STIFTFARBEN[i] === c));
    }
    function zeigeMeine() {
      meine.replaceChildren(...(eigeneStifte.length ? [
        h('h3', {}, 'Meine Stifte'),
        h('div', { class: 'stiftliste' }, eigeneStifte.map((c) => h('span', { class: 'meinstift' },
          h('span', { class: 'swatch', style: `background:${c}` }),
          h('button', { title: 'Stift löschen', 'aria-label': `Stift ${c} löschen`, onclick: () => {
            eigeneStifte = eigeneStifte.filter((x) => x !== c);
            merken();
            if (color === c) color = palette[0];
            zeigeMeine();
            renderToolbar();
          } }, '×')))),
      ] : []));
    }
    const anlegen = () => {
      if (!palette.includes(neu) && !eigeneStifte.includes(neu)) {
        if (eigeneStifte.length >= MAX_STIFTE) return toast(`Mehr als ${MAX_STIFTE} eigene Stifte gehen nicht. Lösche zuerst einen.`, true);
        eigeneStifte.push(neu);
        merken();
      }
      zu();
      // Der neue Stift ist gleich in der Hand; beim Text und beim Lasso bleibt das Werkzeug
      if (!selection && tool !== 'text' && tool !== 'pen') {
        tool = 'pen';
        applyTouchAction();
      }
      waehleFarbe(neu);
    };
    stiftBox = h('div', { class: 'modal-back', onclick: (e) => e.target === stiftBox && zu() },
      h('div', { class: 'modal stiftwahl', role: 'dialog', 'aria-label': 'Neuer Stift' },
        h('h2', { style: 'margin-top:0' }, 'Neuer Stift'),
        h('div', { class: 'stiftliste' }, punkte),
        h('label', { class: 'andere' }, wahl, h('span', {}, 'Andere Farbe wählen')),
        probe,
        meine,
        h('div', { class: 'row', style: 'margin-top:1rem;justify-content:flex-end' },
          h('button', { onclick: zu }, 'Schließen'),
          h('button', { class: 'primary', onclick: anlegen }, 'Stift anlegen'))));
    zeige(neu);
    zeigeMeine();
    document.body.append(stiftBox);
  }

  // Umschalter „Finger scrollt/schreibt“: auf kleinen Bildschirmen in der obersten Zeile (bleibt beim Ausblenden), sonst bei den Werkzeugen
  function fingerKnopf(platz) {
    if (!isTouch || !editable()) return null;
    return h('button', {
      class: platz + (fingerDraws ? ' on' : ''),
      title: fingerDraws ? 'Finger schreibt – tippen zum Umschalten auf Scrollen' : 'Finger scrollt – tippen, um mit dem Finger zu schreiben',
      onclick: () => {
        fingerDraws = !fingerDraws;
        try {
          localStorage.setItem('heft.fingerDraws', fingerDraws ? '1' : '0');
        } catch {
          /* egal */
        }
        applyTouchAction();
        renderToolbar();
        toast(fingerDraws ? menuAus ? 'Finger schreibt. Zum Scrollen wieder hier tippen.' : 'Finger schreibt. Scrollen mit dem ✋-Werkzeug.' : 'Finger scrollt, Stift schreibt.');
      },
    }, fingerDraws ? '☝ schreibt' : '☝ scrollt');
  }

  function renderToolbar() {
    const badge = board
      ? h('span', { class: 'badge points' }, board.can === 'view' ? 'nur ansehen' : shareLabel())
      : h('span', { class: `badge ${status}` }, isBlank ? 'eigene Seite' : status);
    const groups = [
      h('div', { class: 'group' },
        h('a', { href: `#/klasse/${data.classId}`, title: 'Zurück zum Lernportfolio' }, '←'),
        h('span', { class: 'title', title: data.sheet.title }, data.sheet.title),
        role === 'teacher' && !board ? h('span', { class: 'muted small' }, data.studentName) : null,
        board && !board.mine && board.ownerName ? h('span', { class: 'muted small' }, `von ${board.ownerName}`) : null,
        badge,
        fingerKnopf('nur-klein finger-oben'),
        // Stift und Radierer bleiben auf kleinen Bildschirmen auch ohne Werkzeuge erreichbar
        editable() ? toolButton('pen', '✏️', 'Stift', 'nur-klein') : null,
        editable() ? toolButton('eraser', '🧽', 'Radierer (ganze Striche)', 'nur-klein') : null,
        h('button', { class: 'menu-zu', 'aria-label': menuAus ? 'Werkzeuge einblenden' : 'Werkzeuge ausblenden', title: menuAus ? 'Werkzeuge einblenden' : 'Werkzeuge ausblenden, um mehr vom Blatt zu sehen', onclick: () => setMenu(!menuAus) }, menuAus ? '▾' : '▴', h('span', { class: 'wort' }, menuAus ? 'Einblenden' : 'Ausblenden'))),
    ];
    if (editable()) {
      groups.push(h('div', { class: 'group' },
        toolButton('pen', '✏️', 'Stift', 'nur-gross'),
        toolButton('marker', '🖍️', 'Textmarker'),
        toolButton('eraser', '🧽', 'Radierer (ganze Striche)', 'nur-gross'),
        toolButton('text', '⌨️', 'Textfeld (Tastatur)'),
        toolButton('lasso', '➰', 'Lasso: markieren, verschieben, vergrößern, drehen, umfärben, kopieren'),
        presenting ? toolButton('laser', '🔴', 'Laserpointer: Die Schüler sehen den roten Punkt') : null,
        toolButton('tape', '▭', 'Abdeckband: Rechteck ziehen deckt ab, antippen deckt auf und wieder zu. Mit dem Abdeckband-Werkzeug antippen entfernt es.'),
        h('button', { class: stickerPop ? 'on' : '', title: 'Sticker: Netzwerksymbole, OSI-Modell und eigene Sticker', onclick: toggleStickers }, '★'),
        canEditPages() ? h('button', { title: 'Papier scannen: Foto → Rand erkennen, gerade rücken, Text erkennen → neue Seite(n)', onclick: scanPages }, '📷') : null,
        h('button', { title: 'Bild einfügen: Foto, Kamera oder Datei (Bilder aus der Zwischenablage mit Strg+V bzw. Einsetzen)', onclick: () => $imgInput.click() }, '🖼️'),
        $imgInput,
        toolButton('hand', '✋', 'Verschieben'),
        fingerKnopf('nur-gross finger-leiste')));
      groups.push(h('div', { class: 'group' },
        [...palette, ...eigeneStifte].map((c) => h('button', {
          class: 'swatch' + (c === color ? ' on' : ''), style: `background:${c}`, title: palette.includes(c) ? 'Farbe' : 'Eigener Stift',
          onclick: () => waehleFarbe(c),
        })),
        h('button', { class: 'swatch neu', title: 'Neuer Stift mit eigener Farbe', 'aria-label': 'Neuer Stift mit eigener Farbe', onclick: stiftDialog }, '+'),
        h('select', { title: 'Strichstärke', onchange: (e) => (penWidth = Number(e.target.value)) },
          [[1, 'dünn'], [1.6, 'normal'], [3, 'dick']].map(([v, l]) => h('option', { value: v, selected: v === penWidth }, l))),
        h('button', { class: shapesOn ? 'on' : '', title: shapesOn ? 'Formerkennung an: nach dem Zeichnen kurz halten → gerade Linie, Kreis, Rechteck … (tippen zum Ausschalten)' : 'Formerkennung aus (tippen zum Einschalten)',
          onclick: () => {
            shapesOn = !shapesOn;
            try { localStorage.setItem('heft.formen', shapesOn ? '1' : '0'); } catch {}
            toast(shapesOn ? 'Formerkennung an: nach dem Zeichnen kurz halten.' : 'Formerkennung aus.');
            renderToolbar();
          } }, '◯△'),
        h('button', { title: 'Rückgängig (Strg+Z)', onclick: undo }, '↶'),
        readClip() ? h('button', { title: 'Kopiertes einfügen (Strg+V)', onclick: pasteClip }, '⎀ Einfügen') : null));
    }
    if (hasTapes()) {
      groups.push(h('div', { class: 'group' },
        h('button', { title: 'Alle Abdeckbänder aufdecken bzw. wieder zudecken', onclick: toggleAllTapes }, revealed.size ? '▭ alle zudecken' : '▭ alle aufdecken')));
    }
    if (editable()) {
      const instrBtn = (type, label, title) => h('button', { class: instr?.type === type ? 'on' : '', title, onclick: () => placeInstrument(type) }, label);
      groups.push(h('div', { class: 'group' },
        instrBtn('geo', '📐', 'Geodreieck – Finger oder Maus: verschieben, zwei Finger oder Mausrad: drehen. Mit dem Stift an der Kante entlang wird der Strich gerade.'),
        instrBtn('lineal', '📏', 'Lineal (30 cm) – verschieben wie das Geodreieck'),
        instrBtn('zirkel', '🧭', 'Zirkel – roten Punkt (Mittelpunkt) und blauen Punkt (Radius) mit dem Finger ziehen, dann mit dem Stift den Kreis ziehen'),
        instr?.type === 'zirkel'
          ? h('label', { class: 'small', style: 'display:flex;align-items:center;gap:.25rem;margin:0;color:inherit' }, 'r',
            h('input', { type: 'number', min: '0.5', max: '25', step: '0.1', value: String(instr.r / 10), style: 'width:4.2rem;padding:.25rem .35rem', 'aria-label': 'Radius in cm',
              onchange: (e) => {
                const v = Math.round(Number(String(e.target.value).replace(',', '.')) * 10);
                if (v >= 5 && v <= 250) { instr.r = v; renderInstrument(); }
              } }), 'cm')
          : null));
      if (isTouch && navigator.clipboard?.read) {
        groups[groups.length - 1].append(h('button', { title: 'Bild aus der Zwischenablage einsetzen', onclick: pasteFromClipboard }, '📋'));
      }
    }
    groups.push(h('div', { class: 'group' },
      h('button', { class: panel ? 'on' : '', title: 'Seitenübersicht: alle Seiten, Lesezeichen' + (canEditPages() ? ', umsortieren, Vorlage je Seite' : ''), onclick: () => (panel ? closeOverview() : openOverview()) }, '▦ Seiten'),
      h('button', { title: 'Kleiner', onclick: () => zoom(1 / 1.2) }, '−'),
      h('span', { class: 'small muted' }, `${Math.round(scale * 100)} %`),
      h('button', { title: 'Größer', onclick: () => zoom(1.2) }, '+')));

    const actions = [];
    if (fields.some((f) => f.type !== 'frei' || f.solution)) {
      if (data.score != null && data.maxScore) {
        actions.push(h('span', { class: 'badge points', title: editable() ? 'Punkte beim letzten Kontrollieren' : 'Selbstkontrolle' }, `${fmtNum(data.score)}/${fmtNum(data.maxScore)} Punkte`));
      }
      if (role === 'teacher' || (!board && results && hasSolutions())) {
        actions.push(h('button', {
          class: showSolutions ? 'on' : '',
          title: presenting ? 'Lösungen in den Feldern zeigen – auch bei allen, die folgen' : null,
          onclick: async () => {
            showSolutions = !showSolutions;
            renderToolbar();
            pageEls.forEach((_, i) => renderFields(i));
            if (presenting) {
              try {
                await api(`/present/${data.classId}/loesung`, { body: { on: showSolutions } });
              } catch (x) { toast(x.message, true); }
            }
          },
        }, showSolutions ? '🙈 Lösungen ausblenden' : '💡 Lösungen einblenden'));
      }
    }
    if (board && presenting) {
      actions.push(h('span', { class: 'badge live' }, '📺 Präsentation läuft'),
        h('button', { class: 'danger', onclick: stopPresenting }, '■ Beenden'));
    } else if (board && board.role === 'teacher' && board.can === 'edit') {
      actions.push(h('button', { title: 'Diese Seite der Klasse zeigen: Die Schüler folgen live auf ihrem Gerät', onclick: startPresenting }, '▶ Präsentieren'));
    }
    if (followingState) {
      actions.push(h('span', { class: 'badge live' }, `📺 ${followingState.teacherName || 'Lehrkraft'} präsentiert`),
        h('button', { class: follow ? 'on' : 'primary', title: follow ? 'Du folgst der Lehrkraft' : 'Wieder zur Stelle der Lehrkraft springen', onclick: () => { follow = true; renderToolbar(); if (lastPos) followTo(lastPos); } }, follow ? '● folgt' : '▶ Wieder folgen'),
        followingState.mayTake !== false ? h('button', { title: 'Das Tafelbild in dein Lernportfolio übernehmen', onclick: takeOver }, '⤓ In mein Lernportfolio') : null);
    }
    if (board && board.can === 'edit') {
      if (!board.inArea && (board.role === 'owner' || board.role === 'teacher')) {
        actions.push(h('button', { class: 'primary', onclick: shareDialog }, '👥 Teilen'));
      }
      if (board.role === 'owner' || board.role === 'teacher' || board.inArea) {
        actions.push(h('button', { title: 'Umbenennen', onclick: async () => {
          const t = prompt('Neuer Titel:', data.sheet.title);
          if (!t) return;
          try {
            await api(`/boards/${board.id}/title`, { method: 'PUT', body: { title: t } });
            data.sheet.title = t;
            renderToolbar();
          } catch (e) {
            toast(e.message, true);
          }
        } }, '✎ Titel'));
      }
      if (board.mine || board.role === 'teacher') {
        actions.push(h('button', { class: 'danger', title: 'Seite löschen', onclick: async () => {
          if (!confirm('Diese Seite für alle löschen?')) return;
          await api(`/boards/${board.id}`, { method: 'DELETE' });
          dirty = false;
          location.hash = `#/klasse/${data.classId}`;
        } }, '🗑️'));
      }
    }
    if (data.htmlUrl && !board) {
      actions.push(h('a', { class: 'btn', href: data.htmlUrl, target: '_blank', title: 'Das Arbeitsblatt im eigenen Browserfenster bearbeiten – Eingaben landen hier im Lernportfolio' }, '🌐 Im Browser öffnen'));
    }
    if (role === 'student' && !board && data.sheet.kind === 'pdf') {
      actions.push(h('button', { class: question ? 'ask on' : 'ask', title: question ? 'Frage zurückziehen' : 'Ich habe eine Frage – die Lehrkraft sieht es sofort', onclick: toggleQuestion }, question ? '✋ Frage gestellt' : '✋ Frage'));
    }
    if (role === 'student' && !isBlank && !board && editable()) {
      if (canCheck()) {
        if (data.runs?.length && !hasSolutions()) actions.push(h('button', { title: 'Zeigt die Lösungen. Weitere Durchgänge werden danach als „nach Lösung“ gekennzeichnet.', onclick: reveal }, '💡 Lösung ansehen'));
        actions.push(h('button', { class: 'primary', title: 'Zeigt, was richtig ist. Du kannst danach weiterarbeiten und wieder kontrollieren.', onclick: checkSelf }, '✓ Kontrollieren'));
      }
      actions.push(data.mustSubmit
        ? h('button', { class: 'primary', onclick: submit }, 'Abgeben')
        : h('button', { title: 'Freiwillig: Deine Lehrkraft schaut sich das Blatt an.', onclick: submit }, 'Freiwillig abgeben'));
    }
    if (data.runs?.length) actions.push(runsMenu());
    if (!board && !data.exam && data.sheet.kind === 'pdf' && fields.some((f) => f.type === 'frei') && (role === 'teacher' ? ['abgegeben', 'korrigiert'].includes(status) : data.ki && (data.runs?.length || !editable()))) {
      actions.push(h('button', { title: role === 'teacher' ? 'Alle Freitexte dieses Blatts neben der Musterlösung durchsehen' : 'So gut passen deine Freitexte zur Lösung', onclick: async () => {
        try {
          const { freitexte } = await import('/ki-ui.js');
          if (role === 'student') await save();
          await freitexte({ h, api, toast, copyId, role, name: data.studentName, onChange: (u) => { data.freitext = u; pageEls.forEach((_, i) => renderFields(i)); } });
        } catch (e) { toast(e.message, true); }
      } }, '💬 Freitexte'));
    }
    if (role === 'teacher' && !board) {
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
    if (!(role === 'student' && (data.exam || board?.mayPdf === false))) {
      const exportUrl = board ? `/api/boards/${copyId}/export.pdf` : `/api/copies/${copyId}/export.pdf`;
      if (!board && data.sheet.kind === 'pdf' && fields.length) {
        actions.push(h('details', { class: 'printmenu' }, h('summary', { class: 'btn', title: 'Als PDF herunterladen' }, '⤓ PDF'),
          h('div', { class: 'menu' },
            h('a', { href: exportUrl, target: '_blank', rel: 'noopener' }, '📝 Mit meinen Einträgen'),
            h('a', { href: `/api/copies/${copyId}/file.pdf?felder=1`, title: 'Das leere Original mit Feldern zum Eintippen – lässt sich in jedem PDF-Programm ausfüllen' }, '⌨ Original zum Ausfüllen'))));
      } else actions.push(h('a', { class: 'btn', href: exportUrl, target: '_blank', rel: 'noopener', title: 'Als PDF herunterladen' }, '⤓ PDF'));
    }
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
    if (submitWaiting) {
      out.push(h('div', { class: 'banner' }, 'Abgegeben – die Abgabe wird gesendet, sobald das Gerät wieder Verbindung hat. Danach kommt die Auswertung.'));
    } else if (board && board.can === 'view') {
      out.push(h('div', { class: 'banner info' }, `Du siehst die Präsentation der Lehrkraft. ${followingState?.mayTake === false ? 'Übernehmen ist dieses Mal nicht vorgesehen.' : 'Mit „⤓ In mein Lernportfolio“ übernimmst du das Tafelbild in dein eigenes Blatt.'}`));
    } else if (role === 'student' && !editable() && !board) {
      out.push(h('div', { class: 'banner info' },
        status === 'korrigiert'
          ? `Korrigiert am ${fmt(data.correctedAt) || ''}. Die Korrektur steht in Rot auf deinem Blatt.`
          : `Abgegeben am ${fmt(data.submittedAt) || ''}. Zum Weiterarbeiten muss die Lehrkraft das Blatt zurückgeben.`));
    }
    if (role === 'teacher' && !board) {
      out.push(h('div', { class: 'banner info' }, 'Du schreibst in die Korrektur-Ebene. Die Einträge des Schülers bleiben unverändert.'));
    }
    if (board && (board.inArea || board.shareClass || board.shares?.length)) {
      out.push(h('div', { class: 'banner info' }, 'Gemeinsame Seite: Was du schreibst, sehen die anderen nach einem Moment.'));
    }
    $banners.replaceChildren(...out);
  }

  // Alle Durchgänge mit Punkten; hervorgehoben ist der, der zählt
  function runsMenu() {
    const runs = data.runs;
    const best = runs.filter((r) => !r.afterSolution).pop();
    return h('details', { class: 'printmenu runs' }, h('summary', { class: 'btn', title: 'Alle Durchgänge mit Punkten' }, `↻ ${runs.length} ${runs.length === 1 ? 'Durchgang' : 'Durchgänge'}`),
      h('div', { class: 'menu' },
        runs.map((r, k) => h('div', { class: 'run' + (r === best ? ' counts' : '') },
          h('b', {}, `${k + 1}.`), h('span', {}, fmt(r.at)), h('b', {}, `${fmtNum(r.score)}/${fmtNum(r.max)} P.`),
          h('span', { class: 'muted small' }, [r.total > 1 ? `${r.filled} von ${r.total} ausgefüllt` : null, r.kind === 'abgabe' ? 'Abgabe' : null, r.afterSolution ? '💡 nach Lösung' : null, r === best ? 'zählt' : null].filter(Boolean).join(' · ')))),
        h('p', { class: 'muted small' }, 'Es zählt der letzte Durchgang, bevor die Lösung angesehen wurde.')));
  }
  async function checkSelf() {
    const typed = fields.filter((f) => !['check', 'frei'].includes(f.type));
    const empty = typed.filter((f) => !String(answersRef()[f.id] ?? '').trim()).length;
    if (empty && !confirm(`Noch ${empty} von ${typed.length} Feldern leer. Trotzdem kontrollieren? Jeder Durchgang wird mit Punkten gespeichert.`)) return;
    await save();
    if (await offline.getPending(copyId, active)) return toast('Kontrollieren geht nur mit Verbindung. Deine Einträge sind auf dem Gerät gespeichert.', true);
    try {
      const r = await api(`/copies/${copyId}/kontrolle`, { body: {} });
      results = r.results;
      data.score = r.score;
      data.maxScore = r.maxScore;
      data.runs = r.runs;
      if (status === 'offen') status = 'begonnen';
      renderToolbar();
      pageEls.forEach((_, i) => renderFields(i));
      kiHolen(!!r.ki);
      toast(!r.maxScore ? 'Kontrolliert – vergleiche deine Antworten mit der Lösung.' : r.fresh ? `${fmtNum(r.score)} von ${fmtNum(r.maxScore)} Punkten – Durchgang ${r.runs.length} gespeichert.` : `${fmtNum(r.score)} von ${fmtNum(r.maxScore)} Punkten – seit dem letzten Durchgang nichts geändert.`);
    } catch (x) {
      toast(x.offline ? 'Kontrollieren geht nur mit Verbindung.' : x.message, true);
    }
  }
  // Ergebnis der KI zu den Freitexten abholen; sie vergleicht nach dem Kontrollieren im Hintergrund
  let kiTimer = null;
  let zu = false; // Blatt geschlossen
  async function kiHolen(melden) {
    clearTimeout(kiTimer);
    if (role !== 'student' || board || !data.ki || zu) return;
    let d;
    try { d = await api(`/copies/${copyId}/ki`); } catch { return; }
    for (const k of Object.keys(kiErgebnis)) delete kiErgebnis[k];
    for (const f of d.felder) if (['r', 't', 'f'].includes(f.vorschlag) && f.antwort === String(answersRef()[f.id] ?? '').trim()) kiErgebnis[f.id] = f;
    if (d.laeuft) { kiTimer = setTimeout(() => kiHolen(melden), 1500); return; }
    // Nicht neu zeichnen, während jemand gerade in ein Feld schreibt
    const zeichnen = () => pageEls.forEach((_, i) => renderFields(i));
    if (document.activeElement?.dataset?.fid) document.activeElement.addEventListener('blur', () => setTimeout(zeichnen), { once: true });
    else zeichnen();
    if (melden) toast(d.fehler || '🤖 Die KI hat deine Freitexte verglichen. Tippe auf „💬 Freitexte“.', !!d.fehler);
  }
  async function reveal() {
    if (!confirm('Lösung ansehen? Weitere Durchgänge werden danach als „nach Lösung“ gekennzeichnet und zählen nicht mehr.')) return;
    try {
      const r = await api(`/copies/${copyId}/loesung`, { body: {} });
      fields.splice(0, fields.length, ...r.fields);
      results ||= {};
      showSolutions = true;
      renderToolbar();
      pageEls.forEach((_, i) => renderFields(i));
    } catch (x) {
      toast(x.offline ? 'Die Lösung gibt es nur mit Verbindung.' : x.message, true);
    }
  }

  async function submit() {
    if (!confirm(data.exam ? 'Prüfung abgeben? Danach kannst du nichts mehr ändern.' : 'Blatt abgeben? Danach kannst du nichts mehr ändern, bis die Lehrkraft es zurückgibt.')) return;
    await save();
    if (await offline.getPending(copyId, active)) {
      // Noch nicht übertragen (offline): Abgabe merken und mit dem nächsten Abgleich senden
      await offline.putPending({ copyId, kind: active, data: layers[active], base, baseRev, submit: true });
      submitWaiting = true;
      status = 'abgegeben';
      dirty = false;
      clearTimeout(retryTimer);
      renderToolbar();
      renderBanners();
      pageEls.forEach((_, k) => renderFields(k));
      toast('Abgabe gespeichert – sie wird gesendet, sobald Verbindung besteht. Die Auswertung kommt danach.');
      return;
    }
    try {
      const r = await api(`/copies/${copyId}/submit`, { body: {} });
      if (r.exam) {
        toast('Prüfung abgegeben. Die Bewertung siehst du, wenn die Lehrkraft sie freigibt.');
        return await reopen();
      }
      toast(r.maxScore ? `Abgegeben – ${fmtNum(r.score)} von ${fmtNum(r.maxScore)} Punkten richtig.` : 'Abgegeben.');
      await reopen();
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
    await reopen();
  }

  async function reopen() {
    const old = teardown;
    await old();
    root.replaceChildren();
    const ctx = { me, api, h, toast, crumbs, fmt };
    teardown = board ? await openBoard(root, board.id, ctx) : await openViewer(root, copyId, ctx);
  }

  // ---------- Seiten ----------
  let pdfDoc = null;
  let loadingTask = null;
  const rendered = new Map(); // Seite -> {scale, canvas}
  const pageEls = []; // {wrap, ink, live, texts}

  // ---------- Abdeckband ----------
  const revealed = new Set(); // aufgedeckte Bänder (nur auf diesem Gerät, nicht gespeichert)
  const hasTapes = () => ['student', 'teacher'].some((k) => layers[k].pages.some((p) => p.tapes?.length));
  function renderTapes(i) {
    const el = pageEls[i];
    if (!el) return;
    el.tapeBox.replaceChildren();
    for (const kind of ['student', 'teacher']) {
      for (const tp of layers[kind].pages[i]?.tapes || []) {
        const d = h('div', {
          class: 'tape' + (revealed.has(tp.id) ? ' open' : '') + (kind === 'teacher' ? ' teacher' : ''),
          style: `left:${tp.x * scale}px;top:${tp.y * scale}px;width:${tp.w * scale}px;height:${tp.h * scale}px`,
          title: revealed.has(tp.id) ? 'Antippen: wieder zudecken' : 'Antippen: aufdecken',
        });
        d.addEventListener('pointerdown', (e) => e.stopPropagation());
        d.addEventListener('click', (e) => {
          e.stopPropagation();
          const mine = kind === active && editable();
          if (mine && (tool === 'tape' || tool === 'eraser')) {
            pushUndo();
            layers[active].pages[i].tapes = layers[active].pages[i].tapes.filter((x) => x !== tp);
            revealed.delete(tp.id);
            renderTapes(i);
            scheduleSave();
            renderToolbar();
            return;
          }
          if (revealed.has(tp.id)) revealed.delete(tp.id);
          else revealed.add(tp.id);
          renderTapes(i);
          renderToolbar();
        });
        el.tapeBox.append(d);
      }
    }
  }
  function toggleAllTapes() {
    const any = revealed.size > 0;
    revealed.clear();
    if (!any) for (const k of ['student', 'teacher']) for (const p of layers[k].pages) for (const tp of p.tapes || []) revealed.add(tp.id);
    pageEls.forEach((_, i) => renderTapes(i));
    renderToolbar();
  }

  // ---------- Sticker ----------
  let stickerPop = null;
  let ownStickers = null;
  function stickerPreview(st, size = 54) {
    const items = { strokes: st.strokes || [], texts: st.texts || [], images: [] };
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const s2 of items.strokes) for (let k = 0; k < s2.pts.length; k += 2) { x1 = Math.min(x1, s2.pts[k]); x2 = Math.max(x2, s2.pts[k]); y1 = Math.min(y1, s2.pts[k + 1]); y2 = Math.max(y2, s2.pts[k + 1]); }
    for (const t of items.texts) { x1 = Math.min(x1, t.x); y1 = Math.min(y1, t.y); x2 = Math.max(x2, t.x + String(t.t).length * (t.s || 12) * 0.55); y2 = Math.max(y2, t.y + (t.s || 12) * 1.3); }
    for (const im of st.images || []) { x1 = Math.min(x1, im.x); y1 = Math.min(y1, im.y); x2 = Math.max(x2, im.x + im.w); y2 = Math.max(y2, im.y + im.h); }
    if (!isFinite(x1)) { x1 = y1 = 0; x2 = y2 = 10; }
    const sc = Math.min(size / (x2 - x1 || 1), size / (y2 - y1 || 1)) * 0.9;
    const c = h('canvas', {});
    const ctx = sizeCanvas(c, size, size);
    ctx.translate((size - (x2 - x1) * sc) / 2 - x1 * sc, (size - (y2 - y1) * sc) / 2 - y1 * sc);
    for (const s2 of items.strokes) drawStroke(ctx, { c: s2.c || '#004494', w: s2.w || 1.4, a: s2.a ?? 1, k: s2.k, pts: s2.pts }, sc);
    for (const t of items.texts) {
      ctx.fillStyle = t.c || '#004494';
      ctx.font = `${Math.max(3, (t.s || 12) * sc)}px sans-serif`;
      ctx.fillText(t.t, t.x * sc, (t.y + (t.s || 12)) * sc);
    }
    if ((st.images || []).length) {
      ctx.fillStyle = '#9C9E9F';
      ctx.font = `${size / 3}px sans-serif`;
      ctx.fillText('🖼', size / 3, size / 1.6);
    }
    return c;
  }
  function insertSticker(st, builtIn) {
    if (!editable()) return;
    const spot = visibleSpot();
    const f = builtIn ? 0.9 : 1;
    const items = {
      strokes: (st.strokes || []).map((s2) => ({ c: builtIn ? color : s2.c || color, w: builtIn ? 1.4 : s2.w || 1.4, a: builtIn ? 1 : s2.a ?? 1, ...(s2.k ? { k: s2.k } : {}), pts: s2.pts.map((v) => Math.round(v * f * 10) / 10) })),
      texts: (st.texts || []).map((t) => ({ ...t, c: builtIn ? color : t.c || color, x: Math.round(t.x * f * 10) / 10, y: Math.round(t.y * f * 10) / 10, s: Math.round((t.s || 12) * f * 10) / 10 })),
      images: clone(st.images || []),
    };
    const tmp = selection;
    selection = { page: spot.page, ...items };
    const b = selectionBox();
    selection = tmp;
    placeItems(items, spot.page, spot.cx - (b.x1 + b.x2) / 2, spot.cy - (b.y1 + b.y2) / 2);
    closeStickers();
  }
  function closeStickers() {
    stickerPop?.remove();
    stickerPop = null;
    renderToolbar();
  }
  async function toggleStickers() {
    if (stickerPop) return closeStickers();
    stickerPop = h('div', { class: 'stickerpop' });
    root.append(stickerPop);
    renderToolbar();
    let tab = 'netz';
    try { tab = localStorage.getItem('heft.stickertab') || 'netz'; } catch {}
    const render = async () => {
      try { localStorage.setItem('heft.stickertab', tab); } catch {}
      const tabs = h('div', { class: 'tabs' }, [['netz', 'Netzwerk'], ['modelle', 'Schichtenmodelle'], ['eigene', 'Meine Sticker']].map(([k, l]) =>
        h('button', { class: k === tab ? 'on' : '', onclick: () => { tab = k; render(); } }, l)),
      h('span', { style: 'flex:1' }), h('button', { title: 'Schließen', onclick: closeStickers }, '×'));
      const grid = h('div', { class: 'sgrid' });
      if (tab === 'netz' || tab === 'modelle') {
        for (const st of tab === 'netz' ? STICKERS : MODELS) {
          grid.append(h('button', { class: 'sticker' + (st.wide ? ' wide' : ''), title: `${st.name} einfügen`, onclick: () => insertSticker(st, true) }, stickerPreview(st, st.wide ? 80 : 54), h('span', {}, st.name)));
        }
      } else {
        if (!ownStickers) {
          try { ownStickers = await api('/stickers'); } catch (x) { ownStickers = []; toast(x.offline ? 'Eigene Sticker gibt es nur mit Verbindung.' : x.message, true); }
        }
        for (const st of ownStickers) {
          grid.append(h('div', { class: 'sticker own' },
            h('button', { class: 'ins', title: `${st.name} einfügen`, onclick: () => insertSticker(st, false) }, stickerPreview(st), h('span', {}, st.name)),
            h('button', { class: 'x', title: 'Sticker löschen', onclick: async () => {
              if (!confirm(`Sticker „${st.name}“ löschen?`)) return;
              await api(`/stickers/${st.id}`, { method: 'DELETE' }).catch((x) => toast(x.message, true));
              ownStickers = ownStickers.filter((x) => x !== st);
              render();
            } }, '×')));
        }
        if (!ownStickers.length) grid.append(h('p', { class: 'muted small', style: 'grid-column:1/-1' }, 'Noch keine eigenen Sticker. Mit dem Lasso etwas markieren und im Menü „★ Sticker“ wählen – dann steht es hier in jedem Blatt bereit.'));
      }
      stickerPop.replaceChildren(tabs, grid, h('p', { class: 'muted small', style: 'margin:.4rem 0 0' }, 'Netzwerksymbole kommen in der gewählten Stiftfarbe und lassen sich mit dem Lasso verschieben, vergrößern und umfärben.'));
    };
    render();
  }
  async function saveSticker() {
    if (!selection) return;
    const name = prompt('Name des Stickers:', 'Mein Sticker');
    if (name === null) return;
    const b = selectionBox();
    const ox = b.x1 + 6, oy = b.y1 + 6;
    const mv = (v, d) => Math.round((v - d) * 10) / 10;
    const data = {
      strokes: selection.strokes.map((st) => ({ c: st.c, w: st.w, a: st.a, ...(st.k ? { k: st.k } : {}), pts: st.pts.map((v, j) => mv(v, j % 2 ? oy : ox)) })),
      texts: selection.texts.map((t) => ({ x: mv(t.x, ox), y: mv(t.y, oy), s: t.s, c: t.c, t: t.t })),
      images: (selection.images || []).map((im) => ({ src: im.src, x: mv(im.x, ox), y: mv(im.y, oy), w: im.w, h: im.h })),
    };
    try {
      await api('/stickers', { body: { name, data } });
      ownStickers = null;
      toast(`Sticker „${name}“ gespeichert – unter ★ → Meine Sticker.`);
    } catch (x) {
      toast(x.offline ? 'Sticker speichern geht nur mit Verbindung.' : x.message, true);
    }
  }

  // ---------- Papier scannen → neue Seiten ----------
  async function scanPages() {
    const scans = await openScanner({ h, toast });
    if (!scans.length) return;
    setSaveState('Scan wird hochgeladen …');
    let at = viewPos().page;
    try {
      for (const sc of scans) {
        const src = await uploadScan(sc.blob);
        URL.revokeObjectURL(sc.url);
        const np = emptyPage();
        np.tpl = 'blanko';
        np.images.push({ id: rid(), src, ...fitOnPage(sc.w, sc.h) });
        at += 1;
        pages.splice(at, 0, { w: 595.28, h: 841.89 });
        layers.student.pages.splice(at, 0, np);
        layers.teacher.pages.splice(at, 0, emptyPage());
      }
      await buildPages();
      scheduleSave();
      setTimeout(() => scrollToPage(at - scans.length + 1), 50);
      toast(`${scans.length} ${scans.length === 1 ? 'Seite' : 'Seiten'} eingescannt – der Text wird im Hintergrund erkannt und ist bald in der Suche.`);
    } catch (x) {
      setSaveState('Scan nicht gespeichert', true);
      toast(x.offline || offline.isNetworkError(x) ? 'Scannen geht nur mit Verbindung.' : x.message, true);
    }
  }
  // erkannter Text eines Bildes (gescannte Seite)
  async function showImageText() {
    const im = selection?.images?.[0];
    if (!im) return;
    let r;
    try { r = await api(`/images/${encodeURIComponent(im.src)}/text`); } catch (x) { return toast(x.message, true); }
    if (r.status === 'wartet') return toast('Der Text wird gerade noch erkannt – gleich nochmal versuchen.');
    if (r.status !== 'fertig' || !r.text) return toast('In diesem Bild wurde kein Text erkannt.', true);
    const ta = h('textarea', { rows: 14, style: 'width:100%;font-family:inherit' });
    ta.value = r.text;
    const back2 = h('div', { class: 'modal-back', onclick: (e) => e.target === back2 && back2.remove() });
    back2.append(h('div', { class: 'modal', style: 'max-width:640px' },
      h('h2', { style: 'margin-top:0' }, 'Erkannter Text'),
      h('p', { class: 'muted small' }, 'Gedrucktes wird gut erkannt, Handschrift kaum. Du kannst den Text kopieren oder als Textfeld ins Blatt setzen.'),
      ta,
      h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:.6rem' },
        h('button', { onclick: () => back2.remove() }, 'Schließen'),
        h('button', { onclick: async () => { try { await navigator.clipboard.writeText(ta.value); toast('Kopiert.'); } catch { ta.select(); document.execCommand('copy'); toast('Kopiert.'); } } }, '📋 Kopieren'),
        editable() ? h('button', { class: 'primary', onclick: () => {
          back2.remove();
          const page = selection.page;
          pushUndo();
          const t = { id: rid(), x: Math.round((im.x + im.w + 12) * 10) / 10, y: im.y, s: 11, c: color, t: ta.value };
          layers[active].pages[page].texts.push(t);
          maybeGrow(page, t.x + 300);
          renderTexts(page);
          scheduleSave();
        } }, 'Als Textfeld daneben') : null)));
    document.body.append(back2);
  }

  // ---------- Lernkarte aus der Auswahl ----------
  // Bild des markierten Bereichs (Blatt, Schrift, Bilder) als PNG
  async function selectionPicture() {
    const b = selectionBox();
    const page = selection.page;
    const k = 2;
    const W = Math.max(8, Math.round((b.x2 - b.x1) * k)), H = Math.max(8, Math.round((b.y2 - b.y1) * k));
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    const pdfC = rendered.get(page)?.canvas;
    if (pdfC) {
      const f = pdfC.width / (pages[page].w * scale) * scale; // Pixel des PDF-Bilds je Punkt
      const x1 = Math.max(0, b.x1), x2 = Math.min(pages[page].w, b.x2);
      if (x2 > x1) ctx.drawImage(pdfC, x1 * f, Math.max(0, b.y1) * f, (x2 - x1) * f, (b.y2 - Math.max(0, b.y1)) * f, (x1 - b.x1) * k, (Math.max(0, b.y1) - b.y1) * k, (x2 - x1) * k, (b.y2 - Math.max(0, b.y1)) * k);
    }
    ctx.translate(-b.x1 * k, -b.y1 * k);
    drawHead(ctx, page, k);
    const imgEls = [...(pageEls[page]?.imgs.querySelectorAll('img') || [])];
    let n = 0;
    for (const kind of ['student', 'teacher']) {
      const p = layers[kind].pages[page];
      for (const im of p.images) {
        const el = imgEls[n++];
        try { if (el?.complete) ctx.drawImage(el, im.x * k, im.y * k, im.w * k, im.h * k); } catch {}
      }
    }
    for (const kind of ['student', 'teacher']) {
      const p = layers[kind].pages[page];
      for (const st of p.strokes) drawStroke(ctx, st, k);
      for (const t of p.texts) {
        ctx.fillStyle = t.c || '#1d2430';
        ctx.font = `${(t.s || 12) * k}px Calibri, Arial, sans-serif`;
        String(t.t || '').split('\n').forEach((line, j) => ctx.fillText(line, (t.x + 2) * k, (t.y + 2 + (t.s || 12) * (0.95 + j * 1.25)) * k));
      }
    }
    return new Promise((res) => c.toBlob(res, 'image/png'));
  }
  async function makeCard() {
    if (!selection) return;
    let decks;
    try {
      decks = (await api(`/karten?classId=${data.classId}`)).decks.filter((d) => d.kind === 'own');
    } catch (x) {
      return toast(x.offline ? 'Lernkarten gehen nur mit Verbindung.' : x.message, true);
    }
    const blob = await selectionPicture();
    const url = URL.createObjectURL(blob);
    const box = h('div', { class: 'modal-back', onclick: (e) => e.target === box && close() });
    const close = () => { URL.revokeObjectURL(url); box.remove(); };
    const sel = h('select', {}, decks.map((d) => h('option', { value: d.key.slice(1) }, `${d.title} (${d.total})`)), h('option', { value: 'neu' }, '+ Neuer Stapel …'));
    const text = h('textarea', { rows: 2, placeholder: 'z. B. Was macht ein Switch?', style: 'width:100%' });
    const side = h('select', {}, h('option', { value: 'b' }, 'Bild ist die Rückseite (Antwort)'), h('option', { value: 'f' }, 'Bild ist die Vorderseite (Frage)'));
    const create = async () => {
      if (!text.value.trim()) return toast('Bitte die andere Seite ausfüllen.', true);
      try {
        let deckId = sel.value;
        if (deckId === 'neu') {
          const t = prompt('Name des neuen Stapels:', data.sheet.title || 'Lernkarten');
          if (!t) return;
          deckId = (await api('/decks', { body: { classId: data.classId, title: t } })).id;
        }
        const res = await fetch('/api/images', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: blob, credentials: 'same-origin' });
        const r = await res.json();
        if (!res.ok) throw new Error(r.error || 'Bild nicht gespeichert.');
        const card = side.value === 'b' ? { f: text.value, bi: r.id } : { b: text.value, fi: r.id };
        const out = await api(`/decks/${deckId}/karte`, { body: card });
        close();
        toast(`Lernkarte angelegt (${out.count} im Stapel) – lernen unter „Lernkarten“ in der Klasse.`);
      } catch (x) {
        toast(x.message, true);
      }
    };
    box.append(h('div', { class: 'modal', style: 'max-width:480px' },
      h('h2', { style: 'margin-top:0' }, '🃏 Lernkarte anlegen'),
      h('img', { src: url, alt: 'Markierter Bereich', style: 'max-width:100%;max-height:220px;border:1px solid var(--line);border-radius:6px;display:block;margin:0 auto .6rem' }),
      side,
      h('label', {}, 'Andere Seite (Text)'), text,
      h('label', {}, 'Stapel'), sel,
      h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:.8rem' }, h('button', { onclick: close }, 'Abbrechen'), h('button', { class: 'primary', onclick: create }, 'Anlegen'))));
    document.body.append(box);
    text.focus();
  }

  // Papiervorlage je Seite (eigene Seiten: jede Seite kann eine andere haben)
  const tplOf = (i) => layers.student.pages[i]?.tpl || data.sheet.template || 'blanko';
  const tplVars = (sc) => `--g:${GRID * sc}px;--l:${24 * sc}px;--mm:${MM * sc}px`;
  const canEditPages = () => isBlank && editable() && (role === 'student' || !!board);

  // ---------- Seitenübersicht ----------
  let panel = null;
  function closeOverview() {
    panel?.remove();
    panel = null;
    renderToolbar();
  }
  function toggleBookmark(i) {
    const p = layers[active].pages[i];
    if (p.bm) delete p.bm;
    else p.bm = 1;
    buildPages();
    scheduleSave();
    if (panel) openOverview(true);
  }
  function scrollToPage(i) {
    if (pageEls[i]) $pages.scrollTop = pageEls[i].wrap.offsetTop - 8;
  }
  function movePage(i, j) {
    if (j < 0 || j >= pages.length) return;
    clearSelection();
    for (const arr of [pages, layers.student.pages, layers.teacher.pages]) {
      const [x] = arr.splice(i, 1);
      arr.splice(j, 0, x);
    }
    buildPages();
    scheduleSave();
    openOverview(true);
  }
  function insertPage(after, tpl) {
    clearSelection();
    pages.splice(after + 1, 0, { w: 595.28, h: 841.89 });
    const np = emptyPage();
    if (tpl && tpl !== (data.sheet.template || 'blanko')) np.tpl = tpl;
    layers.student.pages.splice(after + 1, 0, np);
    layers.teacher.pages.splice(after + 1, 0, emptyPage());
    buildPages();
    scheduleSave();
    openOverview(true);
    setTimeout(() => scrollToPage(after + 1), 50);
  }
  function deletePage(i) {
    if (pages.length <= 1) return toast('Die letzte Seite bleibt.', true);
    const p = layers.student.pages[i];
    const used = p.strokes.length + p.texts.length + p.images.length + (p.tapes?.length || 0);
    if (used && !confirm(`Seite ${i + 1} mit allem darauf löschen?`)) return;
    clearSelection();
    for (const arr of [pages, layers.student.pages, layers.teacher.pages]) arr.splice(i, 1);
    buildPages();
    scheduleSave();
    openOverview(true);
  }
  function setTemplate(i, tpl) {
    const p = layers.student.pages[i];
    if (tpl === (data.sheet.template || 'blanko')) delete p.tpl;
    else p.tpl = tpl;
    buildPages();
    scheduleSave();
    openOverview(true);
  }
  const TEMPLATES = [['kariert', 'kariert'], ['liniert', 'liniert'], ['punktiert', 'Punktraster'], ['millimeter', 'Millimeterpapier'], ['cornell', 'Cornell-Notizen'], ['isometrisch', 'isometrisch'], ['blanko', 'leer']];
  const tplSelect = (value, onchange) => h('select', { title: 'Papiervorlage', onchange: (e) => onchange(e.target.value) },
    TEMPLATES.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));

  async function thumb(i) {
    const W = 120;
    const sc = W / pages[i].w;
    const H = Math.round(pages[i].h * sc);
    const tw = h('div', { class: 'tw', style: `height:${H}px`, title: `Zu Seite ${i + 1}`, onclick: () => scrollToPage(i) });
    if (pdfDoc) {
      const c = h('canvas', { width: W * 2, height: H * 2, style: `width:${W}px;height:${H}px` });
      tw.append(c);
      pdfDoc.getPage(i + 1).then((pg) => pg.render({ canvasContext: c.getContext('2d'), viewport: pg.getViewport({ scale: sc * 2 }) }).promise).catch(() => {});
    } else {
      tw.append(h('div', { class: `tpl ${tplOf(i)}`, style: `width:${W}px;height:${H}px;${tplVars(sc)}` }));
    }
    const ink = h('canvas', {});
    const ctx = sizeCanvas(ink, W, H);
    drawHead(ctx, i, sc);
    for (const kind of ['student', 'teacher']) {
      const p = layers[kind].pages[i];
      for (const st of p.strokes) drawStroke(ctx, st, sc);
      ctx.save();
      for (const t of p.texts) {
        ctx.fillStyle = t.c || '#1d2430';
        ctx.font = `${Math.max(2, (t.s || 12) * sc)}px sans-serif`;
        String(t.t || '').split('\n').forEach((line, k) => ctx.fillText(line, t.x * sc, (t.y + (t.s || 12) * (1 + k * 1.25)) * sc));
      }
      ctx.restore();
      for (const tp of p.tapes || []) {
        ctx.fillStyle = tp.c || '#8E97C7';
        ctx.fillRect(tp.x * sc, tp.y * sc, tp.w * sc, tp.h * sc);
      }
    }
    tw.append(ink);
    return tw;
  }

  async function openOverview(keep = false) {
    const scrollTop = keep && panel ? panel.querySelector('.plist').scrollTop : 0;
    panel?.remove();
    const current = (() => {
      const top = $pages.scrollTop + $pages.clientHeight * 0.3;
      let idx = 0;
      pageEls.forEach((el, k) => { if (el.wrap.offsetTop <= top) idx = k; });
      return idx;
    })();
    const onlyMarks = panel?._onlyMarks || false;
    const list = h('div', { class: 'plist' });
    panel = h('aside', { class: 'pagepanel', 'aria-label': 'Seitenübersicht' },
      h('header', {}, h('h3', {}, `Seiten (${pages.length})`),
        h('label', { class: 'chk small', style: 'margin:0' }, h('input', { type: 'checkbox', checked: onlyMarks, onchange: (e) => { panel._onlyMarks = e.target.checked; openOverview(true); } }), '★ nur Lesezeichen'),
        h('button', { title: 'Schließen', onclick: closeOverview }, '×')),
      list);
    panel._onlyMarks = onlyMarks;
    root.append(panel);
    const edit = canEditPages();
    for (let i = 0; i < pages.length; i++) {
      const bm = !!layers[active].pages[i]?.bm;
      if (onlyMarks && !bm) continue;
      const side = h('div', { class: 'side' },
        h('div', { class: 'row' }, h('span', { class: 'no' }, `Seite ${i + 1}`),
          editable() ? h('button', { class: 'star' + (bm ? ' on' : ''), title: bm ? 'Lesezeichen entfernen' : 'Lesezeichen setzen', onclick: () => toggleBookmark(i) }, '★') : (bm ? h('span', { class: 'star on' }, '★') : null)));
      if (edit) {
        side.append(
          h('div', { class: 'row' },
            h('button', { title: 'Nach oben', disabled: i === 0, onclick: () => movePage(i, i - 1) }, '↑'),
            h('button', { title: 'Nach unten', disabled: i === pages.length - 1, onclick: () => movePage(i, i + 1) }, '↓'),
            h('button', { title: 'Neue Seite danach einfügen', onclick: () => insertPage(i, tplOf(i)) }, '＋'),
            h('button', { title: 'Seite löschen', onclick: () => deletePage(i) }, '🗑')),
          tplSelect(tplOf(i), (v) => setTemplate(i, v)));
      }
      list.append(h('div', { class: 'pthumb' + (i === current ? ' current' : '') }, await thumb(i), side));
    }
    if (onlyMarks && !list.children.length) list.append(h('p', { class: 'muted small' }, 'Noch keine Lesezeichen. Tippe in der Übersicht auf ☆ neben einer Seite.'));
    list.scrollTop = scrollTop;
    renderToolbar();
  }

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
        pdfCanvas(i)
          .then((c) => wrap.querySelector('div.pdf')?.replaceWith(c))
          .catch((err) => {
            const ph = wrap.querySelector('div.pdf');
            if (ph) {
              ph.classList.add('pdf-error');
              ph.textContent = `Arbeitsblatt konnte nicht angezeigt werden: ${err.message}`;
            }
            console.error(err);
          });
      } else {
        wrap.append(h('div', { class: `tpl ${tplOf(i)}`, style: `width:${w * scale}px;height:${ph * scale}px;${tplVars(scale)}` }));
      }
      if (layers[active].pages[i]?.bm) wrap.append(h('span', { class: 'bm', title: 'Lesezeichen' }, '★'));
      const notes = h('div', { class: 'notes', title: 'Notizfläche' });
      const notesLabel = h('span', { class: 'notes-label' }, 'Notizen');
      const imgs = h('div', { class: 'imgs' });
      // Grundlinie: Zeilenhöhe 1, Schrift sitzt etwa 0,82 darüber
      const head = h('div', { class: 'kopf' }, headOn(i).map((t) => h('span', { style: `left:${t.x * scale}px;top:${(t.y - t.s * 0.82) * scale}px;font-size:${t.s * scale}px` }, t.t)));
      const ink = h('canvas', { class: 'ink' });
      const live = h('canvas', { class: 'ink', style: 'pointer-events:none' });
      const texts = h('div', { class: 'texts' });
      const fieldBox = h('div', { class: 'fields' });
      const linkBox = h('div', { class: 'pdflinks' });
      const instrSvg = document.createElementNS(SVGNS, 'svg');
      instrSvg.setAttribute('class', 'instr');
      const tapeBox = h('div', { class: 'tapes' });
      wrap.append(notes, notesLabel, head, imgs, linkBox, ink, live, texts, fieldBox, tapeBox, instrSvg);
      pageEls[i] = { wrap, notes, notesLabel, imgs, ink, live, texts, fieldBox, linkBox, instrSvg, tapeBox };
      attachPointer(i, ink);
      ink.style.touchAction = touchActionValue();
      layoutPage(i);
      renderImages(i);
      renderTexts(i);
      renderFields(i);
      renderLinks(i);
      renderTapes(i);
      $pages.append(wrap);
    }
    renderInstrument();
    if (isBlank && editable() && (role === 'student' || board)) {
      $pages.append(h('div', { class: 'add-page' }, h('button', {
        onclick: () => {
          pushUndo();
          pages.push({ w: 595.28, h: 841.89 });
          const lastTpl = layers.student.pages[pages.length - 2]?.tpl;
          normalizeLayer(layers.student, pages.length);
          normalizeLayer(layers.teacher, pages.length);
          if (lastTpl) layers.student.pages[pages.length - 1].tpl = lastTpl;
          buildPages();
          scheduleSave();
        },
      }, '+ Seite hinzufügen')));
    }
    $pages.classList.toggle('tool-text', tool === 'text');
    $pages.scrollTop = keepScroll.top;
    $pages.scrollLeft = keepScroll.left;
  }

  // ---------- Links im PDF ----------
  const pdfLinks = new Map(); // Seite -> [{x, y, w, h, url, page}]
  const linkJobs = new Map(); // Seite -> Promise (nur einmal lesen)
  function loadLinks(i) {
    if (!pdfDoc) return Promise.resolve([]);
    if (!linkJobs.has(i)) linkJobs.set(i, readLinksOf(i));
    return linkJobs.get(i);
  }
  async function readLinksOf(i) {
    try {
      const page = await pdfDoc.getPage(i + 1);
      const vp = page.getViewport({ scale: 1 });
      const k = pages[i].w / vp.width;
      const list = [];
      for (const a of await page.getAnnotations()) {
        if (a.subtype !== 'Link' || !a.rect) continue;
        const m = vp.transform;
        const tp = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
        const [x1, y1] = tp(a.rect[0], a.rect[1]);
        const [x2, y2] = tp(a.rect[2], a.rect[3]);
        const item = { x: Math.min(x1, x2) * k, y: Math.min(y1, y2) * k, w: Math.abs(x2 - x1) * k, h: Math.abs(y2 - y1) * k };
        if (a.url && /^(https?:|mailto:)/i.test(a.url)) item.url = a.url;
        else if (a.dest) {
          try {
            const dest = typeof a.dest === 'string' ? await pdfDoc.getDestination(a.dest) : a.dest;
            if (dest && dest[0]) item.page = typeof dest[0] === 'number' ? dest[0] : await pdfDoc.getPageIndex(dest[0]);
          } catch {}
        }
        if (item.url || item.page != null) list.push(item);
      }
      pdfLinks.set(i, list);
    } catch (err) {
      console.warn('Links nicht gelesen', err);
    }
    return pdfLinks.get(i) || [];
  }
  async function renderLinks(i) {
    const el = pageEls[i];
    if (!el || !pdfDoc) return;
    const list = await loadLinks(i);
    const cur = pageEls[i];
    if (!cur) return;
    const elNow = cur;
    elNow.linkBox.replaceChildren(...list.map((l) => h('div', {
      class: 'pdflink',
      title: l.url || `Seite ${l.page + 1}`,
      style: `left:${l.x * scale}px;top:${l.y * scale}px;width:${l.w * scale}px;height:${l.h * scale}px`,
    })));
  }
  function linkAt(i, x, y) {
    return (pdfLinks.get(i) || []).find((l) => x >= l.x - 2 && x <= l.x + l.w + 2 && y >= l.y - 2 && y <= l.y + l.h + 2) || null;
  }
  function openLink(l) {
    if (l.url) window.open(l.url, '_blank', 'noopener');
    else if (l.page != null && pageEls[l.page]) $pages.scrollTo({ top: pageEls[l.page].wrap.offsetTop - 8, behavior: 'smooth' });
  }

  // ---------- Geodreieck, Lineal, Zirkel ----------
  let instr = null; // {type, page, x, y, a (Grad), r (mm, Zirkel)}
  const rad = (d) => (d * Math.PI) / 180;
  function toLocal(px, py) {
    const dx = (px - instr.x) / MM, dy = (py - instr.y) / MM, a = rad(-instr.a);
    return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
  }
  function toPage(lx, ly) {
    const a = rad(instr.a);
    return [instr.x + (lx * Math.cos(a) - ly * Math.sin(a)) * MM, instr.y + (lx * Math.sin(a) + ly * Math.cos(a)) * MM];
  }
  const instrPoly = () => (instr.type === 'geo' ? [-80, 0, 80, 0, 0, -80] : [-6, 0, 306, 0, 306, 40, -6, 40]);
  // Kanten, an denen der Stift gerade wird (in mm)
  const instrEdges = () => (instr.type === 'geo'
    ? [[-80, 0, 80, 0], [-80, 0, 0, -80], [80, 0, 0, -80]]
    : [[-6, 0, 306, 0], [-6, 40, 306, 40]]);
  function zirkelTip() {
    return [instr.x + Math.cos(rad(instr.a)) * instr.r * MM, instr.y + Math.sin(rad(instr.a)) * instr.r * MM];
  }
  // Was liegt unter dem Punkt? 'body' (Geodreieck/Lineal), 'center'/'tip' (Zirkel) oder null
  function instrHit(i, x, y) {
    if (!instr || instr.page !== i) return null;
    if (instr.type === 'zirkel') {
      const tip = zirkelTip();
      const grab = 7 * MM;
      if (Math.hypot(x - tip[0], y - tip[1]) < grab) return 'tip';
      if (Math.hypot(x - instr.x, y - instr.y) < grab) return 'center';
      return null;
    }
    const [lx, ly] = toLocal(x, y);
    return pointInPolygon(lx, ly, instrPoly()) ? 'body' : null;
  }
  function nearestEdge(x, y) {
    const [lx, ly] = toLocal(x, y);
    let best = null;
    for (const e of instrEdges()) {
      const d = distToSegment(lx, ly, e[0], e[1], e[2], e[3]);
      if (d < 7 && (!best || d < best.d)) best = { d, e };
    }
    return best && best.e;
  }
  // Punkt auf die Kante legen (Seitenkoordinaten)
  function onEdge(e, x, y) {
    const [lx, ly] = toLocal(x, y);
    const vx = e[2] - e[0], vy = e[3] - e[1];
    const len2 = vx * vx + vy * vy;
    const t = Math.max(0, Math.min(1, ((lx - e[0]) * vx + (ly - e[1]) * vy) / len2));
    return toPage(e[0] + t * vx, e[1] + t * vy);
  }
  function placeInstrument(type) {
    if (instr && instr.type === type) {
      instr = null;
    } else {
      let page = 0;
      const mid = $pages.scrollTop + $pages.clientHeight / 2;
      pageEls.forEach((el, k) => { if (el.wrap.offsetTop <= mid) page = k; });
      const el = pageEls[page];
      const y = Math.max(40, Math.min(pages[page].h - 40, (mid - el.wrap.offsetTop) / scale));
      const visW = Math.min(pages[page].w, ($pages.clientWidth - 40) / scale);
      const old = instr;
      instr = type === 'zirkel'
        ? { type, page, x: visW / 2, y, a: 0, r: old?.r || 30 }
        : { type, page, x: type === 'lineal' ? Math.max(20, visW / 2 - 150 * MM) : visW / 2, y: type === 'geo' ? y + 30 * MM : y, a: 0 };
    }
    applyTouchAction();
    renderInstrument();
    renderToolbar();
  }
  function renderInstrument() {
    for (const el of pageEls) {
      if (el && (!instr || el !== pageEls[instr.page]) && el.instrSvg.firstChild) {
        el.instrSvg.replaceChildren();
        el.instrSvg._type = null;
      }
    }
    if (!instr) return;
    const el = pageEls[instr.page];
    if (!el) return;
    const svg = el.instrSvg;
    if (instr.type === 'zirkel') {
      const cx = instr.x * scale, cy = instr.y * scale, R = instr.r * MM * scale;
      const [tx, ty] = zirkelTip().map((v) => v * scale);
      const mx = (cx + tx) / 2, my = (cy + ty) / 2;
      svg.innerHTML = `
        <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#004494" stroke-opacity=".35" stroke-width="1" stroke-dasharray="4 4"/>
        <line x1="${cx}" y1="${cy}" x2="${tx}" y2="${ty}" stroke="#004494" stroke-width="2.5" stroke-linecap="round" opacity=".75"/>
        <circle cx="${cx}" cy="${cy}" r="${Math.max(6, 3 * MM * scale)}" fill="rgba(209,0,25,.15)" stroke="#D10019" stroke-width="1.5"/>
        <circle cx="${cx}" cy="${cy}" r="2" fill="#D10019"/>
        <circle cx="${tx}" cy="${ty}" r="${Math.max(7, 3.5 * MM * scale)}" fill="rgba(0,68,148,.15)" stroke="#004494" stroke-width="1.5"/>
        <circle cx="${tx}" cy="${ty}" r="2" fill="#004494"/>
        <g transform="translate(${mx} ${my - 10})"><rect x="-30" y="-11" width="60" height="18" rx="9" fill="#004494"/>
        <text x="0" y="2.5" fill="#fff" font-size="11" text-anchor="middle" font-family="Calibri,Arial,sans-serif">r = ${String(instr.r / 10).replace('.', ',')} cm</text></g>`;
      svg._type = 'zirkel';
      return;
    }
    if (!svg._type || svg._type !== instr.type) {
      svg.innerHTML = `<g class="body">${instrumentSvg(instr.type)}</g><g class="angle"><rect x="-22" y="-11" width="44" height="18" rx="9" fill="#004494"/><text x="0" y="2.5" fill="#fff" font-size="11" text-anchor="middle" font-family="Calibri,Arial,sans-serif"></text></g>`;
      svg._type = instr.type;
    }
    svg.querySelector('.body').setAttribute('transform', `translate(${instr.x * scale} ${instr.y * scale}) rotate(${instr.a}) scale(${scale * MM})`);
    const [ax, ay] = instr.type === 'geo' ? toPage(0, -28) : toPage(150, 22);
    let ang = Math.round(((-instr.a % 360) + 540) % 360 - 180);
    ang = Math.abs(ang);
    svg.querySelector('.angle').setAttribute('transform', `translate(${ax * scale} ${ay * scale})`);
    svg.querySelector('.angle text').textContent = `${ang}°`;
  }
  // Drehen rastet bei 0°, 15°, 30°, 45° … leicht ein
  function snapAngle(a) {
    const n = Math.round(a / 15) * 15;
    return Math.abs(a - n) < 2 ? n : Math.round(a * 2) / 2;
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

  // ---------- Bilder ----------
  function renderImages(i) {
    const box = pageEls[i]?.imgs;
    if (!box) return;
    box.replaceChildren();
    for (const kind of ['student', 'teacher']) {
      for (const im of layers[kind].pages[i].images) {
        box.append(h('img', {
          src: /^data:image\//.test(im.src) ? im.src : `/api/images/${im.src}`,
          alt: '',
          draggable: 'false',
          style: `left:${im.x * scale}px;top:${im.y * scale}px;width:${im.w * scale}px;height:${im.h * scale}px`,
        }));
      }
    }
  }

  // Seite, die gerade am meisten zu sehen ist, und die Mitte ihres sichtbaren Teils (in PDF-Punkten)
  function visibleSpot() {
    const view = $pages.getBoundingClientRect();
    let best = 0, bestArea = -1;
    pageEls.forEach((el, i) => {
      const r = el.wrap.getBoundingClientRect();
      const area = Math.max(0, Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top)) * Math.max(0, Math.min(r.right, view.right) - Math.max(r.left, view.left));
      if (area > bestArea) { bestArea = area; best = i; }
    });
    const r = pageEls[best].wrap.getBoundingClientRect();
    const cy = ((Math.max(r.top, view.top) + Math.min(r.bottom, view.bottom)) / 2 - r.top) / scale;
    const visL = (Math.max(r.left, view.left) - r.left) / scale;
    const visR = Math.min(pages[best].w, (Math.min(r.right, view.right) - r.left) / scale);
    return { page: best, cx: (visL + Math.max(visL + 50, visR)) / 2, cy };
  }

  async function insertImage(file) {
    if (!editable()) return;
    if (!file || !/^image\//.test(file.type || 'image/')) return toast('Das ist kein Bild.', true);
    setSaveState('Bild wird hochgeladen …');
    try {
      const { blob, w, h: ih } = await prepareImage(file);
      let r;
      try {
        const res = await fetch('/api/images', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob, credentials: 'same-origin' });
        r = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(r.error || `Fehler ${res.status}`);
      } catch (err) {
        if (!offline.isNetworkError(err)) throw err;
        // Offline: Bild vorerst im Blatt behalten, hochgeladen wird es mit dem nächsten Abgleich
        const dataUrl = await new Promise((res2) => { const fr = new FileReader(); fr.onload = () => res2(fr.result); fr.readAsDataURL(blob); });
        r = { id: dataUrl };
      }
      const { page, cx, cy } = visibleSpot();
      const pw = pages[page].w, ph = pages[page].h;
      // Startgröße: höchstens 60 % der Seitenbreite bzw. 45 % der Höhe, nie größer als das Original
      const f = Math.min(1, (pw * 0.6) / w, (ph * 0.45) / ih, 0.5 * (1600 / Math.max(w, ih)));
      const iw = Math.round(w * f), ihh = Math.round(ih * f);
      const im = {
        id: rid(),
        src: r.id,
        x: Math.round(Math.max(4, Math.min(pw - iw - 4, cx - iw / 2))),
        y: Math.round(Math.max(4, Math.min(ph - ihh - 4, cy - ihh / 2))),
        w: iw,
        h: ihh,
      };
      pushUndo();
      layers[active].pages[page].images.push(im);
      renderImages(page);
      // gleich markieren, damit man es verschieben und in der Größe ändern kann
      tool = 'lasso';
      $pages.classList.toggle('tool-text', false);
      updateTextboxes();
      applyTouchAction();
      clearSelection();
      selection = { page, strokes: [], texts: [], images: [im] };
      drawSelection();
      renderToolbar();
      scheduleSave();
      toast('Bild eingefügt – ziehen zum Verschieben, blauer Punkt ändert die Größe.');
    } catch (e) {
      setSaveState('Bild nicht gespeichert', true);
      toast(e.message, true);
    }
  }

  const $imgInput = h('input', { type: 'file', accept: 'image/*', style: 'display:none' });
  $imgInput.addEventListener('change', () => {
    const f = $imgInput.files?.[0];
    $imgInput.value = '';
    if (f) insertImage(f);
  });

  // Strg+V / Einsetzen: Bild aus der Zwischenablage (nicht, wenn gerade in ein Feld getippt wird)
  const onPaste = (e) => {
    if (!editable()) return;
    const t = e.target;
    const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
    const item = [...(e.clipboardData?.items || [])].find((it) => it.kind === 'file' && it.type.startsWith('image/'));
    if (!item) {
      // eigene Ablage (Kopieren im Heft)
      if (!typing && readClip()) {
        e.preventDefault();
        pasteClip();
      }
      return;
    }
    if (typing && e.clipboardData.getData('text')) return;
    e.preventDefault();
    insertImage(item.getAsFile());
  };
  window.addEventListener('paste', onPaste);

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

  function renderFields(i) {
    const box = pageEls[i]?.fieldBox;
    if (!box) return;
    box.replaceChildren();
    // gemeinsame Seite / Präsentation: wer die Seite bearbeiten darf, schreibt in die Felder (für alle sichtbar)
    const canAnswer = board ? editable() : role === 'student' && editable();
    for (const f of fields.filter((x) => x.page === i)) {
      const ok = results ? results[f.id] : undefined;
      // Eintrag geändert: das alte Häkchen gilt nicht mehr
      const unmark = () => {
        if (kiErgebnis[f.id]) { delete kiErgebnis[f.id]; wrap.querySelector('.mark.urteil')?.remove(); }
        if (!results || !(f.id in results)) return;
        delete results[f.id];
        wrap.classList.remove('ok', 'bad');
        wrap.querySelector('.mark')?.remove();
      };
      const wrap = h('div', {
        class: `field ${f.type}${ok === true ? ' ok' : ok === false ? ' bad' : ''}`,
        style: `left:${f.x * scale}px;top:${f.y * scale}px;width:${f.w * scale}px;height:${f.h * scale}px`,
      });
      // Schreiblinien (HTML-Blätter): Text genau auf die Linien setzen
      const fontSize = (f.lh ? Math.min(14, f.lh * 0.55) : Math.max(9, Math.min(14, f.h * 0.6))) * scale;
      const lineStyle = f.lh ? `;line-height:${f.lh * scale}px;padding-top:0;padding-bottom:0` : '';
      let input;
      if (f.type === 'check') {
        input = h('input', { type: 'checkbox', 'data-fid': f.id, disabled: !canAnswer, style: `width:${Math.min(f.w, f.h) * 0.7 * scale}px;height:${Math.min(f.w, f.h) * 0.7 * scale}px` });
        input.checked = !!answersRef()[f.id];
        input.addEventListener('change', () => {
          answersRef()[f.id] = input.checked;
          unmark();
          (layers.student.answersAt ||= {})[f.id] = Date.now();
          scheduleSave();
        });
      } else {
        input = h(f.type === 'frei' ? 'textarea' : 'input', {
          type: f.type === 'frei' ? null : 'text',
          inputmode: f.type === 'zahl' ? 'decimal' : null,
          title: f.type === 'rechnung' ? 'Rechenweg und Ergebnis eintragen, z. B. 2 × 4 + 0 = 8' : null,
          autocomplete: 'off',
          spellcheck: 'false',
          'data-fid': f.id,
          readonly: !canAnswer,
          placeholder: canAnswer && f.type === 'zahl' && f.unit ? f.unit : null,
          style: `font-size:${fontSize}px${lineStyle}`,
        });
        input.value = answersRef()[f.id] ?? '';
        input.addEventListener('input', () => {
          answersRef()[f.id] = input.value;
          unmark();
          (layers.student.answersAt ||= {})[f.id] = Date.now();
          scheduleSave();
        });
      }
      wrap.append(input);
      const urteil = f.type === 'frei' ? data.freitext?.[f.id] : null;
      const vonKi = !urteil && role === 'student' && f.type === 'frei' && kiErgebnis[f.id];
      if (urteil || vonKi) {
        const u = urteil || vonKi.vorschlag;
        wrap.append(h('span', { class: `mark urteil ${u}`, title: vonKi ? `KI: ${vonKi.hinweis || "passt gut"}` : { r: 'richtig', t: 'teilweise richtig', f: 'falsch' }[u] }, `${vonKi ? '🤖' : ''}${{ r: '✓', t: '≈', f: '✗' }[u]}`));
      }
      if (ok === true || ok === false) wrap.append(h('span', { class: 'mark' }, ok ? '✓' : '✗'));
      if (showSolutions && f.type === 'check') {
        // Ankreuzfeld: farbiger Rahmen = muss angekreuzt sein
        if (f.expected) wrap.classList.add('expected');
      } else if (showSolutions && f.solution) {
        // Lösung im Feld selbst anzeigen, damit nichts in die Nachbarzeilen ragt
        if (f.type === 'frei') {
          const sol = h('div', { class: `solution inside${f.lh ? ' lined' : ''}`, style: f.lh ? `line-height:${f.lh * scale}px` : null }, f.solution);
          wrap.append(sol);
          if (f.lh) sol.style.fontSize = `${fontSize}px`;
          else fitText(sol, Math.min(12 * scale, f.h * scale * 0.45));
        } else {
          const size = Math.max(8, Math.min(11 * scale, f.h * scale * 0.42));
          wrap.append(h('span', { class: 'solution badge', style: `font-size:${size}px` }, f.solution));
        }
      }
      box.append(wrap);
    }
    updateTextboxes();
  }

  // Schrift so weit verkleinern, bis der Text in sein Feld passt
  function fitText(el, start) {
    let size = Math.max(7, start);
    el.style.fontSize = `${size}px`;
    requestAnimationFrame(() => {
      while (size > 7 && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) {
        size -= 0.5;
        el.style.fontSize = `${size}px`;
      }
    });
  }

  function updateTextboxes() {
    for (const el of pageEls) {
      for (const ta of el.texts.children) {
        ta.style.pointerEvents = tool === 'text' && ta.dataset.mine ? 'auto' : 'none';
      }
    }
  }

  // ---------- Lasso ----------
  function pointInPolygon(x, y, poly) {
    let inside = false;
    for (let a = 0, b = poly.length - 2; a < poly.length; b = a, a += 2) {
      const xi = poly[a], yi = poly[a + 1], xj = poly[b], yj = poly[b + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function textRect(t) {
    const lines = String(t.t || '').split('\n');
    const size = t.s || 12;
    const w = Math.max(20, Math.max(...lines.map((l) => l.length)) * size * 0.6);
    return { x1: t.x, y1: t.y, x2: t.x + w, y2: t.y + lines.length * size * 1.25 + 4 };
  }

  function selectionBox() {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const st of selection.strokes) {
      for (let k = 0; k < st.pts.length; k += 2) {
        x1 = Math.min(x1, st.pts[k] - st.w / 2); x2 = Math.max(x2, st.pts[k] + st.w / 2);
        y1 = Math.min(y1, st.pts[k + 1] - st.w / 2); y2 = Math.max(y2, st.pts[k + 1] + st.w / 2);
      }
    }
    for (const t of selection.texts) {
      const r = textRect(t);
      x1 = Math.min(x1, r.x1); y1 = Math.min(y1, r.y1); x2 = Math.max(x2, r.x2); y2 = Math.max(y2, r.y2);
    }
    for (const im of selection.images || []) {
      x1 = Math.min(x1, im.x); y1 = Math.min(y1, im.y); x2 = Math.max(x2, im.x + im.w); y2 = Math.max(y2, im.y + im.h);
    }
    return { x1: x1 - 6, y1: y1 - 6, x2: x2 + 6, y2: y2 + 6 };
  }

  // Anfasser unten rechts: vergrößern/verkleinern (Seitenverhältnis bleibt)
  function resizeHandle() {
    if (!selection) return null;
    const b = selectionBox();
    const r = 9 / scale + 4;
    return { x: b.x2, y: b.y2, r };
  }
  // Anfasser oben in der Mitte: drehen (nur Striche)
  function rotateHandle() {
    if (!selection || !selection.strokes.length || selection.texts.length || (selection.images || []).length) return null;
    const b = selectionBox();
    return { x: (b.x1 + b.x2) / 2, y: b.y1 - 22 / scale, r: 9 / scale + 4 };
  }
  // Zustand bei Beginn von Vergrößern/Drehen (immer vom Ausgangszustand aus rechnen)
  function selSnapshot() {
    return {
      box: selectionBox(),
      strokes: selection.strokes.map((st) => ({ pts: st.pts.slice(), w: st.w })),
      texts: selection.texts.map((t) => ({ x: t.x, y: t.y, s: t.s || 12 })),
      images: (selection.images || []).map((im) => ({ x: im.x, y: im.y, w: im.w, h: im.h })),
    };
  }
  function applyScale(snap, f) {
    const ax = snap.box.x1 + 6, ay = snap.box.y1 + 6;
    const sc = (v, a) => Math.round((a + (v - a) * f) * 10) / 10;
    selection.strokes.forEach((st, k) => {
      const o = snap.strokes[k];
      st.pts = o.pts.map((v, j) => sc(v, j % 2 ? ay : ax));
      st.w = Math.max(0.4, Math.round(o.w * Math.sqrt(f) * 100) / 100);
    });
    selection.texts.forEach((t, k) => {
      const o = snap.texts[k];
      t.x = sc(o.x, ax);
      t.y = sc(o.y, ay);
      t.s = Math.max(6, Math.min(96, Math.round(o.s * f * 10) / 10));
    });
    (selection.images || []).forEach((im, k) => {
      const o = snap.images[k];
      im.x = sc(o.x, ax);
      im.y = sc(o.y, ay);
      im.w = Math.max(12, Math.round(o.w * f * 10) / 10);
      im.h = Math.max(12, Math.round(o.h * f * 10) / 10);
    });
  }
  function applyRotation(snap, a) {
    const cx = (snap.box.x1 + snap.box.x2) / 2, cy = (snap.box.y1 + snap.box.y2) / 2;
    const c = Math.cos(a), sn = Math.sin(a);
    selection.strokes.forEach((st, k) => {
      const o = snap.strokes[k].pts;
      const out = new Array(o.length);
      for (let j = 0; j < o.length; j += 2) {
        const dx = o[j] - cx, dy = o[j + 1] - cy;
        out[j] = Math.round((cx + dx * c - dy * sn) * 10) / 10;
        out[j + 1] = Math.round((cy + dx * sn + dy * c) * 10) / 10;
      }
      st.pts = out;
    });
  }

  // ---------- Auswahl: Kopieren, Ausschneiden, Duplizieren, Einfügen ----------
  const CLIP_KEY = 'heft-ablage';
  const clipItems = () => ({
    strokes: clone(selection.strokes),
    texts: clone(selection.texts),
    images: clone(selection.images || []),
  });
  function readClip() {
    try {
      return JSON.parse(localStorage.getItem(CLIP_KEY) || 'null');
    } catch {
      return null;
    }
  }
  function copySelection(quiet = false) {
    if (!selection) return;
    try {
      localStorage.setItem(CLIP_KEY, JSON.stringify({ ...clipItems(), page: selection.page, from: copyId }));
    } catch {
      return toast('Kopieren ging nicht (Speicher voll?).', true);
    }
    if (!quiet) toast('Kopiert – auf jeder Seite und in jedem Blatt mit „Einfügen“ einsetzen.');
    renderToolbar();
  }
  function cutSelection() {
    copySelection(true);
    deleteSelection();
    toast('Ausgeschnitten – mit „Einfügen“ wieder einsetzen.');
  }
  // Objekte als neue Kopien auf eine Seite legen und markieren
  function placeItems(items, page, dx, dy) {
    if (!editable()) return;
    pushUndo();
    clearSelection();
    const pg = layers[active].pages[page];
    const mv = (v, d) => Math.round((v + d) * 10) / 10;
    const strokes = (items.strokes || []).map((st) => ({ ...st, id: rid(), pts: st.pts.map((v, j) => mv(v, j % 2 ? dy : dx)) }));
    const texts = (items.texts || []).map((t) => ({ ...t, id: rid(), x: mv(t.x, dx), y: mv(t.y, dy) }));
    const images = (items.images || []).map((im) => ({ ...im, id: rid(), x: mv(im.x, dx), y: mv(im.y, dy) }));
    pg.strokes.push(...strokes);
    pg.texts.push(...texts);
    pg.images.push(...images);
    tool = 'lasso';
    selection = { page, strokes, texts, images };
    redrawInk(page);
    renderTexts(page);
    renderImages(page);
    maybeGrow(page, selectionBox().x2);
    drawSelection();
    renderToolbar();
    scheduleSave();
  }
  function duplicateSelection() {
    if (!selection) return;
    placeItems(clipItems(), selection.page, 14, 14);
  }
  function pasteClip() {
    const c = readClip();
    if (!c || !editable()) return false;
    const spot = visibleSpot();
    const page = spot.page;
    // gleiche Stelle wie das Original; auf derselben Seite leicht versetzt, damit man die Kopie sieht
    let dx = 0, dy = 0;
    if (c.from === copyId && c.page === page) dx = dy = 14;
    else {
      // liegt die Stelle nicht im sichtbaren Bereich: in die Mitte des Sichtbaren
      const tmpSel = selection;
      selection = { page, strokes: c.strokes || [], texts: c.texts || [], images: c.images || [] };
      const b = selectionBox();
      selection = tmpSel;
      const view = $pages.getBoundingClientRect();
      const r = pageEls[page].wrap.getBoundingClientRect();
      const top = (Math.max(r.top, view.top) - r.top) / scale, bottom = (Math.min(r.bottom, view.bottom) - r.top) / scale;
      if (b.y1 < top || b.y2 > bottom || b.x2 > pages[page].w + notesWidth(page)) {
        dx = spot.cx - (b.x1 + b.x2) / 2;
        dy = spot.cy - (b.y1 + b.y2) / 2;
      }
    }
    placeItems(c, page, dx, dy);
    return true;
  }
  // Kleines Menü über der Auswahl
  function renderSelMenu() {
    for (const el of pageEls) el?.wrap.querySelector('.selmenu')?.remove();
    if (!selection || !editable() || !pageEls[selection.page]) return;
    const b = selectionBox();
    const btn = (label, title, fn) => h('button', { title, onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); fn(); } }, label);
    // über der Auswahl (oberhalb des Dreh-Anfassers), sonst darunter
    let top = b.y1 * scale - 46 - (rotateHandle() ? 30 : 0);
    if (top < 0) top = b.y2 * scale + 14;
    const menu = h('div', { class: 'selmenu', style: `left:${Math.max(0, b.x1 * scale)}px;top:${top}px` },
      btn('Kopieren', 'Kopieren (Strg+C)', () => copySelection()),
      btn('Ausschneiden', 'Ausschneiden (Strg+X)', cutSelection),
      btn('Duplizieren', 'Duplizieren (Strg+D)', duplicateSelection),
      btn('★ Sticker', 'Als eigenen Sticker speichern', () => saveSticker()),
      board ? null : btn('🃏 Lernkarte', 'Lernkarte daraus machen (Bild des markierten Bereichs)', () => makeCard()),
      selection.images?.length === 1 && !selection.strokes.length && !selection.texts.length ? btn('Text', 'Erkannten Text des Bildes anzeigen (gescannte Seiten)', showImageText) : null,
      btn('🗑', 'Löschen (Entf)', deleteSelection));
    pageEls[selection.page].wrap.append(menu);
  }

  function drawSelection() {
    if (!selection) return;
    const ctx = pageEls[selection.page].live.getContext('2d');
    ctx.clearRect(0, 0, 1e5, 1e5);
    const b = selectionBox();
    ctx.save();
    ctx.strokeStyle = '#004494';
    ctx.fillStyle = 'rgba(47, 111, 219, 0.07)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.fillRect(b.x1 * scale, b.y1 * scale, (b.x2 - b.x1) * scale, (b.y2 - b.y1) * scale);
    ctx.strokeRect(b.x1 * scale, b.y1 * scale, (b.x2 - b.x1) * scale, (b.y2 - b.y1) * scale);
    const dot = (hd, fill) => {
      ctx.setLineDash([]);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(hd.x * scale, hd.y * scale, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    };
    const hd = resizeHandle();
    if (hd) dot(hd, '#004494');
    const rh = rotateHandle();
    if (rh) {
      ctx.setLineDash([]);
      ctx.strokeStyle = '#004494';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rh.x * scale, b.y1 * scale);
      ctx.lineTo(rh.x * scale, rh.y * scale);
      ctx.stroke();
      dot(rh, '#D10019');
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('↻', rh.x * scale, rh.y * scale + 0.5);
    }
    ctx.restore();
    if (!selMenuHidden) renderSelMenu();
  }
  let selMenuHidden = false;

  function clearSelection() {
    if (!selection) return;
    const el = pageEls[selection.page];
    if (el) el.live.getContext('2d').clearRect(0, 0, 1e5, 1e5);
    selection = null;
    renderSelMenu();
    renderToolbar();
  }

  function deleteSelection() {
    if (!selection) return;
    pushUndo();
    const pg = layers[active].pages[selection.page];
    pg.strokes = pg.strokes.filter((st) => !selection.strokes.includes(st));
    pg.texts = pg.texts.filter((t) => !selection.texts.includes(t));
    pg.images = pg.images.filter((im) => !(selection.images || []).includes(im));
    const i = selection.page;
    clearSelection();
    redrawInk(i);
    renderTexts(i);
    renderImages(i);
    scheduleSave();
  }

  // ---------- Eingabe (Stift, Maus, Finger) ----------
  // touch-action entscheidet, ob der Browser selbst scrollt (flüssig) oder wir die Berührung bekommen.
  function touchActionValue() {
    if (!isTouch) return 'none';
    // Werkzeug liegt auf dem Blatt: Finger verschiebt und dreht es, gescrollt wird von Hand
    if (instr) return 'none';
    if (tool === 'laser') return 'none';
    if (!editable() || tool === 'hand') return 'pan-x pan-y pinch-zoom';
    if (fingerDraws) return 'none';
    // Stift ohne touchType-Unterstützung (z. B. Windows-Tablet): Browser würde mit dem Stift scrollen
    if (penSeen && !stylusAware) return 'none';
    return 'pan-x pan-y pinch-zoom';
  }
  function applyTouchAction() {
    const v = touchActionValue();
    for (const el of pageEls) if (el) el.ink.style.touchAction = v;
  }

  function attachPointer(i, canvas) {
    let mode = null; // 'draw' | 'erase' | 'scroll'
    let stroke = null;
    let last = null;
    let scrollStart = null;
    let lassoPts = [];
    let xform = null; // Ausgangszustand beim Vergrößern/Drehen
    let tapeStart = null;

    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale];
    };

    // iPad: Apple-Pencil-Berührungen dürfen nicht scrollen, Finger schon.
    canvas.addEventListener(
      'touchstart',
      (e) => {
        const t = e.changedTouches[0];
        if (t && 'touchType' in t) stylusAware = true;
        if (t && t.touchType === 'stylus' && editable() && tool !== 'hand') e.preventDefault();
      },
      { passive: false }
    );
    canvas.addEventListener(
      'touchmove',
      (e) => {
        const t = e.changedTouches[0];
        if (t && t.touchType === 'stylus' && mode && mode !== 'scroll') e.preventDefault();
      },
      { passive: false }
    );

    // Werkzeug-Gesten (verschieben, mit zwei Fingern drehen) und Link-Antippen
    const gesture = new Map(); // pointerId -> [x, y]
    let gStart = null;
    let tap = null;
    let rule = null; // Kante beim geraden Strich
    let arc = null; // Zirkelbogen
    const isDrawTool = () => tool === 'pen' || tool === 'marker';
    const startGesture = () => {
      const pts = [...gesture.values()];
      gStart = { instr: { ...instr }, pts: pts.map((p) => [...p]) };
    };

    canvas.addEventListener('pointerleave', () => { if (tool === 'laser') laserOff(); });
    canvas.addEventListener('pointerdown', (e) => {
      if (tool === 'laser' && presenting) {
        laserAt(i, ...pos(e));
        return;
      }
      if (e.pointerType === 'pen' && !penSeen) {
        penSeen = true;
        applyTouchAction();
      }
      {
        const [x, y] = pos(e);
        // Link: Finger öffnet (Stift schreibt), Maus nur ohne Schreibwerkzeug
        const l = pdfLinks.size ? linkAt(i, x, y) : null;
        const fingerTap = e.pointerType === 'touch' && !fingerDraws && tool !== 'text';
        const mouseTap = e.pointerType === 'mouse' && (tool === 'hand' || !editable());
        tap = l && (fingerTap || mouseTap) && !instrHit(i, x, y) ? { id: e.pointerId, cx: e.clientX, cy: e.clientY, t: Date.now(), link: l } : null;

        if (instr) {
          const hit = instrHit(i, x, y);
          const drawer = editable() && isDrawTool() && (e.pointerType === 'pen' || ((e.pointerType === 'mouse' || (e.pointerType === 'touch' && fingerDraws)) && !hit));
          if (!drawer && (hit || gesture.size)) {
            // Werkzeug anfassen: verschieben, zweiter Finger dreht
            e.preventDefault();
            canvas.setPointerCapture(e.pointerId);
            gesture.set(e.pointerId, [x, y]);
            gStart = null;
            mode = 'instr';
            startGesture();
            gStart.part = hit || gStart.part || 'body';
            return;
          }
          if (drawer && instr.page === i) {
            if (instr.type === 'zirkel') {
              canvas.setPointerCapture(e.pointerId);
              pushUndo();
              const a0 = Math.atan2(y - instr.y, x - instr.x);
              arc = { a0, last: a0, sweep: 0 };
              mode = 'arc';
              stroke = { id: rid(), c: color, w: penWidth, a: 1, pts: [] };
              return;
            }
            const edge = nearestEdge(x, y);
            if (edge) {
              canvas.setPointerCapture(e.pointerId);
              pushUndo();
              const p0 = onEdge(edge, x, y).map((v) => Math.round(v * 10) / 10);
              rule = { edge, p0 };
              mode = 'rule';
              stroke = { id: rid(), c: tool === 'marker' ? MARKER.c : color, w: tool === 'marker' ? MARKER.w : penWidth, a: tool === 'marker' ? MARKER.a : 1, pts: [p0[0], p0[1]] };
              return;
            }
          }
        }
      }
      const nativeScroll = canvas.style.touchAction !== 'none';
      const startManualScroll = () => {
        mode = 'scroll';
        scrollStart = { x: e.clientX, y: e.clientY, top: $pages.scrollTop, left: $pages.scrollLeft };
        canvas.setPointerCapture(e.pointerId);
      };
      // Finger: scrollt (nativ, wenn erlaubt) – außer "Finger schreibt" oder Textwerkzeug
      if (e.pointerType === 'touch' && !fingerDraws && tool !== 'text') {
        if (!nativeScroll) startManualScroll();
        return;
      }
      if (tool === 'hand' || !editable()) {
        if (!(e.pointerType === 'touch' && nativeScroll)) startManualScroll();
        return;
      }
      if (e.button !== undefined && e.button > 0) return;
      const [x, y] = pos(e);
      if (tool === 'text') {
        e.preventDefault();
        pushUndo();
        const t = { id: rid(), x: Math.round(x * 10) / 10, y: Math.round((y - 8) * 10) / 10, s: 12, c: color, t: '' };
        layers[active].pages[i].texts.push(t);
        const ta = addTextbox(i, active, t);
        ta.focus({ preventScroll: true });
        pendingFocus = ta;
        return;
      }
      if (tool === 'tape') {
        canvas.setPointerCapture(e.pointerId);
        mode = 'tape';
        last = [x, y];
        tapeStart = [x, y];
        return;
      }
      if (tool === 'lasso') {
        canvas.setPointerCapture(e.pointerId);
        const rh = selection && selection.page === i ? rotateHandle() : null;
        if (rh && Math.hypot(x - rh.x, y - rh.y) <= rh.r + 6 / scale) {
          pushUndo();
          mode = 'rotate';
          xform = selSnapshot();
          const b = xform.box;
          xform.a0 = Math.atan2(y - (b.y1 + b.y2) / 2, x - (b.x1 + b.x2) / 2);
          selMenuHidden = true;
          renderSelMenu();
          return;
        }
        const hd = selection && selection.page === i ? resizeHandle() : null;
        if (hd && Math.hypot(x - hd.x, y - hd.y) <= hd.r + 6 / scale) {
          pushUndo();
          mode = 'resize';
          xform = selSnapshot();
          selMenuHidden = true;
          renderSelMenu();
          return;
        }
        if (selection && selection.page === i) {
          const b = selectionBox();
          if (x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2) {
            pushUndo();
            mode = 'move';
            last = [x, y];
            selMenuHidden = true;
            renderSelMenu();
            return;
          }
        }
        clearSelection();
        // Bild antippen = Bild markieren (oberstes zuerst)
        const imgs = layers[active].pages[i].images;
        for (let k = imgs.length - 1; k >= 0; k--) {
          const im = imgs[k];
          if (x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) {
            selection = { page: i, strokes: [], texts: [], images: [im] };
            drawSelection();
            renderToolbar();
            pushUndo();
            mode = 'move';
            last = [x, y];
            return;
          }
        }
        mode = 'lasso';
        lassoPts = [x, y];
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
      stroke = { id: rid(), c: style.c, w: style.w, a: style.a, pts: [Math.round(x * 10) / 10, Math.round(y * 10) / 10] };
      last = [x, y];
      armHold(x, y);
      drawLive();
    });

    // Formerkennung: beim Zeichnen kurz still halten
    let hold = null;
    function armHold(x, y) {
      clearTimeout(hold?.timer);
      hold = { x, y, timer: setTimeout(shapeIt, 550) };
    }
    function shapeIt() {
      if (mode !== 'draw' || !stroke || stroke.shape || !shapesOn) return;
      const r = recognizeShape(stroke.pts, { lineOnly: tool === 'marker' });
      if (!r) return;
      stroke.pts = r.pts;
      if (r.k) stroke.k = r.k;
      stroke.shape = r.type;
      drawLive();
      // kurzer Hinweis, dass die Form erkannt wurde
      const ctx = pageEls[i].live.getContext('2d');
      ctx.save();
      ctx.font = '600 12px Calibri, Arial, sans-serif';
      ctx.fillStyle = '#004494';
      const lbl = { line: 'Linie', rect: 'Rechteck', triangle: 'Dreieck', polygon: 'Vieleck', circle: 'Kreis', ellipse: 'Ellipse', polyline: 'Linienzug' }[r.type];
      ctx.fillText(`✓ ${lbl}`, r.pts[r.pts.length - 2] * scale + 10, r.pts[r.pts.length - 1] * scale - 10);
      ctx.restore();
    }

    canvas.addEventListener('pointermove', (e) => {
      if (tool === 'laser' && presenting) {
        if (e.pointerType === 'mouse' || e.buttons || e.pointerType === 'pen') laserAt(i, ...pos(e));
        return;
      }
      if (!mode && e.pointerType === 'mouse' && !e.buttons) {
        const [x, y] = pos(e);
        const hit = instrHit(i, x, y);
        canvas.style.cursor = hit ? (hit === 'body' ? 'move' : 'grab') : (tool === 'hand' || !editable()) && linkAt(i, x, y) ? 'pointer' : '';
      }
      if (tap && e.pointerId === tap.id && Math.hypot(e.clientX - tap.cx, e.clientY - tap.cy) > 10) tap = null;
      if (mode === 'instr' && gesture.has(e.pointerId)) {
        gesture.set(e.pointerId, pos(e));
        const pts = [...gesture.values()];
        const g = gStart;
        if (!g || g.pts.length !== pts.length) {
          startGesture();
          return;
        }
        if (instr.type === 'zirkel' && pts.length === 1) {
          const [x, y] = pts[0];
          if (g.part === 'tip') {
            // Radius auf ganze mm, Richtung frei
            const r = Math.max(5, Math.min(250, Math.round(Math.hypot(x - instr.x, y - instr.y) / MM)));
            instr.r = r;
            instr.a = (Math.atan2(y - instr.y, x - instr.x) * 180) / Math.PI;
          } else {
            instr.x = g.instr.x + (x - g.pts[0][0]);
            instr.y = g.instr.y + (y - g.pts[0][1]);
          }
        } else if (pts.length === 1) {
          instr.x = g.instr.x + (pts[0][0] - g.pts[0][0]);
          instr.y = g.instr.y + (pts[0][1] - g.pts[0][1]);
        } else {
          const ang = (p) => (Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]) * 180) / Math.PI;
          const mid = (p) => [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
          const da = ang(pts) - ang(g.pts);
          const m0 = mid(g.pts), m1 = mid(pts);
          // um den Mittelpunkt der Finger drehen
          const a = rad(da);
          const ox = g.instr.x - m0[0], oy = g.instr.y - m0[1];
          instr.x = m1[0] + ox * Math.cos(a) - oy * Math.sin(a);
          instr.y = m1[1] + ox * Math.sin(a) + oy * Math.cos(a);
          instr.a = instr.type === 'zirkel' ? g.instr.a + da : snapAngle(g.instr.a + da);
        }
        renderInstrument();
        return;
      }
      if (mode === 'rule') {
        const [x, y] = pos(e);
        const p1 = onEdge(rule.edge, x, y);
        stroke.pts = [rule.p0[0], rule.p0[1], Math.round(p1[0] * 10) / 10, Math.round(p1[1] * 10) / 10];
        const ctx = pageEls[i].live.getContext('2d');
        ctx.clearRect(0, 0, 1e5, 1e5);
        drawStroke(ctx, stroke, scale);
        const len = Math.hypot(p1[0] - rule.p0[0], p1[1] - rule.p0[1]);
        ctx.save();
        ctx.font = '600 13px Calibri, Arial, sans-serif';
        const txt = `${cm(len)} cm`;
        const tw = ctx.measureText(txt).width;
        const lx = p1[0] * scale + 12, ly = p1[1] * scale - 14;
        ctx.fillStyle = '#004494';
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(lx - 6, ly - 13, tw + 12, 19, 9) : ctx.rect(lx - 6, ly - 13, tw + 12, 19);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText(txt, lx, ly + 1);
        ctx.restore();
        return;
      }
      if (mode === 'arc') {
        const [x, y] = pos(e);
        const a = Math.atan2(y - instr.y, x - instr.x);
        let d = a - arc.last;
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        arc.last = a;
        arc.sweep = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, arc.sweep + d));
        const R = instr.r * MM;
        const steps = Math.max(2, Math.ceil(Math.abs(arc.sweep) / rad(1.5)));
        const pts = [];
        for (let k = 0; k <= steps; k++) {
          const t = arc.a0 + (arc.sweep * k) / steps;
          pts.push(Math.round((instr.x + Math.cos(t) * R) * 10) / 10, Math.round((instr.y + Math.sin(t) * R) * 10) / 10);
        }
        stroke.pts = pts;
        instr.a = (a * 180) / Math.PI;
        renderInstrument();
        const ctx = pageEls[i].live.getContext('2d');
        ctx.clearRect(0, 0, 1e5, 1e5);
        drawStroke(ctx, stroke, scale);
        return;
      }
      if (!mode) return;
      if (mode === 'scroll') {
        $pages.scrollTop = scrollStart.top - (e.clientY - scrollStart.y);
        $pages.scrollLeft = scrollStart.left - (e.clientX - scrollStart.x);
        return;
      }
      if (mode === 'tape') {
        const [x, y] = pos(e);
        last = [x, y];
        const ctx = pageEls[i].live.getContext('2d');
        ctx.clearRect(0, 0, 1e5, 1e5);
        ctx.fillStyle = 'rgba(142,151,199,.75)';
        ctx.fillRect(Math.min(x, tapeStart[0]) * scale, Math.min(y, tapeStart[1]) * scale, Math.abs(x - tapeStart[0]) * scale, Math.abs(y - tapeStart[1]) * scale);
        return;
      }
      if (mode === 'lasso') {
        const [x, y] = pos(e);
        lassoPts.push(x, y);
        const ctx = pageEls[i].live.getContext('2d');
        ctx.clearRect(0, 0, 1e5, 1e5);
        ctx.save();
        ctx.strokeStyle = '#004494';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        for (let k = 0; k < lassoPts.length; k += 2) ctx[k ? 'lineTo' : 'moveTo'](lassoPts[k] * scale, lassoPts[k + 1] * scale);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
        return;
      }
      if (mode === 'move') {
        const [x, y] = pos(e);
        const dx = x - last[0], dy = y - last[1];
        last = [x, y];
        for (const st of selection.strokes) {
          for (let k = 0; k < st.pts.length; k += 2) {
            st.pts[k] = Math.round((st.pts[k] + dx) * 10) / 10;
            st.pts[k + 1] = Math.round((st.pts[k + 1] + dy) * 10) / 10;
          }
        }
        for (const t of selection.texts) {
          t.x = Math.round((t.x + dx) * 10) / 10;
          t.y = Math.round((t.y + dy) * 10) / 10;
        }
        for (const im of selection.images || []) {
          im.x = Math.round((im.x + dx) * 10) / 10;
          im.y = Math.round((im.y + dy) * 10) / 10;
        }
        redrawInk(i);
        renderTexts(i);
        if ((selection.images || []).length) renderImages(i);
        drawSelection();
        return;
      }
      if (mode === 'resize') {
        const [x, y] = pos(e);
        const b = xform.box;
        const w0 = b.x2 - b.x1 - 12, h0 = b.y2 - b.y1 - 12;
        const f = Math.max(0.15, Math.min(8, Math.max((x - b.x1 - 6) / (w0 || 1), (y - b.y1 - 6) / (h0 || 1))));
        applyScale(xform, f);
        redrawInk(i);
        if (selection.texts.length) renderTexts(i);
        if ((selection.images || []).length) renderImages(i);
        drawSelection();
        return;
      }
      if (mode === 'rotate') {
        const [x, y] = pos(e);
        const b = xform.box;
        let a = Math.atan2(y - (b.y1 + b.y2) / 2, x - (b.x1 + b.x2) / 2) - xform.a0;
        // in 15°-Schritten einrasten, wenn nah dran
        const d = (a * 180) / Math.PI;
        const sn = Math.round(d / 15) * 15;
        if (Math.abs(d - sn) < 3) a = (sn * Math.PI) / 180;
        applyRotation(xform, a);
        redrawInk(i);
        drawSelection();
        return;
      }
      if (mode === 'draw' && stroke.shape) {
        // erkannte Linie: Endpunkt folgt dem Stift (rastet bei 0°, 45°, 90° ein); andere Formen bleiben stehen
        if (stroke.shape === 'line') {
          const [x, y] = pos(e);
          stroke.pts = snapLine(stroke.pts[0], stroke.pts[1], x, y);
          drawLive();
        }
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
        if (mode === 'draw' && hold && Math.hypot(x - hold.x, y - hold.y) > 2.5 / scale + 1) armHold(x, y);
      }
      if (mode === 'draw') drawLive();
    });

    const end = (e) => {
      if (tool === 'laser' && presenting) {
        if (e?.pointerType !== 'mouse') setTimeout(laserOff, 700);
        return;
      }
      if (e && tap && e.type === 'pointerup' && e.pointerId === tap.id && Date.now() - tap.t < 800) {
        const l = tap.link;
        tap = null;
        openLink(l);
      }
      if (e && e.type === 'pointercancel' && tap && e.pointerId === tap.id) tap = null;
      if (mode === 'instr') {
        gesture.delete(e?.pointerId);
        if (gesture.size) {
          startGesture();
          return;
        }
        gStart = null;
        mode = null;
        if (instr?.type === 'zirkel') renderToolbar();
        return;
      }
      if ((mode === 'rule' || mode === 'arc') && stroke) {
        if (stroke.pts.length >= 4) {
          layers[active].pages[i].strokes.push(stroke);
          let maxX = 0;
          for (let k = 0; k < stroke.pts.length; k += 2) maxX = Math.max(maxX, stroke.pts[k]);
          maybeGrow(i, maxX);
          scheduleSave();
        }
        stroke = null;
        rule = null;
        arc = null;
        pageEls[i].live.getContext('2d').clearRect(0, 0, 1e5, 1e5);
        redrawInk(i);
        mode = null;
        return;
      }
      if (pendingFocus) {
        const ta = pendingFocus;
        pendingFocus = null;
        if (document.activeElement !== ta) ta.focus({ preventScroll: true });
      }
      clearTimeout(hold?.timer);
      hold = null;
      if (mode === 'draw' && stroke) {
        delete stroke.shape;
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
      } else if (mode === 'tape') {
        pageEls[i].live.getContext('2d').clearRect(0, 0, 1e5, 1e5);
        const [x, y] = last;
        const tp = { id: rid(), x: Math.round(Math.min(x, tapeStart[0]) * 10) / 10, y: Math.round(Math.min(y, tapeStart[1]) * 10) / 10, w: Math.round(Math.abs(x - tapeStart[0]) * 10) / 10, h: Math.round(Math.abs(y - tapeStart[1]) * 10) / 10 };
        if (tp.w >= 6 && tp.h >= 4) {
          pushUndo();
          layers[active].pages[i].tapes.push(tp);
          renderTapes(i);
          maybeGrow(i, tp.x + tp.w);
          scheduleSave();
          renderToolbar();
        }
        tapeStart = null;
      } else if (mode === 'lasso') {
        const pg = layers[active].pages[i];
        const strokes = lassoPts.length >= 6
          ? pg.strokes.filter((st) => {
              let n = 0;
              for (let k = 0; k < st.pts.length; k += 2) if (pointInPolygon(st.pts[k], st.pts[k + 1], lassoPts)) n++;
              return n / (st.pts.length / 2) >= 0.6;
            })
          : [];
        const texts = lassoPts.length >= 6
          ? pg.texts.filter((t) => {
              const r = textRect(t);
              return pointInPolygon((r.x1 + r.x2) / 2, (r.y1 + r.y2) / 2, lassoPts);
            })
          : [];
        const images = lassoPts.length >= 6
          ? pg.images.filter((im) => pointInPolygon(im.x + im.w / 2, im.y + im.h / 2, lassoPts))
          : [];
        pageEls[i].live.getContext('2d').clearRect(0, 0, 1e5, 1e5);
        if (strokes.length || texts.length || images.length) {
          selection = { page: i, strokes, texts, images };
          drawSelection();
          renderToolbar();
        }
        lassoPts = [];
      } else if (mode === 'move' || mode === 'resize' || mode === 'rotate') {
        xform = null;
        selMenuHidden = false;
        maybeGrow(i, selectionBox().x2);
        drawSelection();
        scheduleSave();
      }
      mode = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => {
      if (!instr || instr.type === 'zirkel') return;
      const [x, y] = pos(e);
      if (instrHit(i, x, y) !== 'body') return;
      e.preventDefault();
      instr.a = Math.round((instr.a + Math.sign(e.deltaY) * (e.shiftKey ? 15 : 1)) * 2) / 2;
      renderInstrument();
    }, { passive: false });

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

  // iPad: Einsetzen-Knopf, weil es dort kein Strg+V gibt
  async function pasteFromClipboard() {
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const type = it.types.find((t) => t.startsWith('image/'));
        if (type) return insertImage(new File([await it.getType(type)], 'bild', { type }));
      }
      toast('In der Zwischenablage ist kein Bild.', true);
    } catch {
      toast('Zwischenablage nicht lesbar. Bitte erlauben oder das Bild über 🖼️ einfügen.', true);
    }
  }

  const onKey = (e) => {
    if (selection && (e.key === 'Delete' || e.key === 'Backspace') && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      deleteSelection();
      return;
    }
    if (e.key === 'Escape') clearSelection();
    const typing = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
    if ((e.ctrlKey || e.metaKey) && !typing && selection) {
      const k = e.key.toLowerCase();
      if (k === 'c') { e.preventDefault(); copySelection(); return; }
      if (k === 'x') { e.preventDefault(); cutSelection(); return; }
      if (k === 'd') { e.preventDefault(); duplicateSelection(); return; }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLTextAreaElement)) {
      e.preventDefault();
      undo();
    }
  };
  window.addEventListener('keydown', onKey);

  // ---------- Start ----------
  if (data.pdfUrl) {
    const pdfjs = await loadPdfjs();
    loadingTask = pdfjs.getDocument({ url: data.pdfUrl, withCredentials: true });
    pdfDoc = await loadingTask.promise;
  }
  const avail = Math.max(320, $pages.clientWidth - 70);
  scale = Math.min(1.8, Math.max(0.5, avail / (pages[0].w + DEFAULT_NOTES)));
  renderToolbar();
  await buildPages();

  // ---------- Präsentieren / Folgen ----------
  function showLaser(page, x, y) {
    hideLaser();
    const el = pageEls[page];
    if (!el) return;
    let dot = el.wrap.querySelector('.laser');
    if (!dot) el.wrap.append((dot = h('div', { class: 'laser' })));
    dot.style.left = `${x * scale}px`;
    dot.style.top = `${y * scale}px`;
    dot.hidden = false;
  }
  function hideLaser() {
    for (const el of pageEls) { const d = el?.wrap.querySelector('.laser'); if (d) d.hidden = true; }
  }
  let laserTimer = null, laserLast = 0, laserPending = null;
  function laserAt(page, x, y) {
    showLaser(page, x, y);
    laserPending = { page, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    const now = Date.now();
    clearTimeout(laserTimer);
    const send = () => {
      laserLast = Date.now();
      const body = laserPending;
      laserPending = null;
      if (body) api(`/present/${data.classId}/laser`, { body }).catch(() => {});
    };
    if (now - laserLast > 60) send();
    else laserTimer = setTimeout(send, 60);
  }
  function laserOff() {
    if (!presenting) return;
    clearTimeout(laserTimer);
    laserPending = null;
    hideLaser();
    api(`/present/${data.classId}/laser`, { body: { off: true } }).catch(() => {});
  }
  // Stelle oben im sichtbaren Bereich als Seite + Anteil
  function viewPos() {
    const top = $pages.scrollTop + 8;
    let page = 0;
    pageEls.forEach((el, k) => { if (el.wrap.offsetTop <= top) page = k; });
    const el = pageEls[page];
    return { page, frac: el ? Math.max(0, Math.min(1, (top - el.wrap.offsetTop) / el.wrap.offsetHeight)) : 0 };
  }
  let posTimer = null;
  const onPresenterScroll = () => {
    if (!presenting || posTimer) return;
    posTimer = setTimeout(() => {
      posTimer = null;
      api(`/present/${data.classId}/pos`, { body: viewPos() }).catch(() => {});
    }, 200);
  };
  $pages.addEventListener('scroll', onPresenterScroll, { passive: true });
  async function startPresenting() {
    try {
      await api('/present/start', { body: { boardId: board.id } });
      toast('Präsentation läuft – die Klasse kann jetzt folgen.');
      await reopen();
    } catch (x) { toast(x.message, true); }
  }
  async function stopPresenting() {
    try {
      await api(`/present/${data.classId}/stop`, { body: {} });
    } catch {}
    presenting = null;
    if (tool === 'laser') tool = 'pen';
    hideLaser();
    toast('Präsentation beendet.');
    renderToolbar();
  }
  // Folgen
  let followEvents = null;
  let lastPos = null;
  let autoScrolling = false;
  function followTo(p) {
    const el = pageEls[p.page];
    if (!el) return;
    autoScrolling = true;
    $pages.scrollTo({ top: el.wrap.offsetTop + p.frac * el.wrap.offsetHeight - 8, behavior: 'smooth' });
    setTimeout(() => (autoScrolling = false), 700);
  }
  const stopFollow = () => {
    if (follow && !autoScrolling) {
      follow = false;
      renderToolbar();
    }
  };
  async function takeOver() {
    try {
      const r = await api(`/present/${data.classId}/take`, { body: { boardId: board.id } });
      toast(r.copyId ? 'Übernommen – steht jetzt auf deinem eigenen Blatt.' : 'Übernommen – als eigene Seite in deinem Lernportfolio.');
    } catch (x) { toast(x.message, true); }
  }
  if (followingState) {
    $pages.addEventListener('wheel', stopFollow, { passive: true });
    $pages.addEventListener('touchstart', stopFollow, { passive: true });
    $pages.addEventListener('keydown', stopFollow);
    try {
      followEvents = new EventSource(`/api/present/${data.classId}/events`);
      followEvents.onmessage = (e) => {
        const msg = JSON.parse(e.data || '{}');
        if (msg.type === 'pos') {
          lastPos = msg;
          if (follow) followTo(msg);
        } else if (msg.type === 'solutions') {
          if (msg.on && Array.isArray(msg.fields)) fields.splice(0, fields.length, ...msg.fields);
          showSolutions = !!msg.on;
          pageEls.forEach((_, i) => renderFields(i));
          toast(msg.on ? 'Die Lehrkraft zeigt die Lösungen.' : 'Lösungen ausgeblendet.');
        } else if (msg.type === 'rights') {
          followingState.mayTake = msg.mayTake;
          board.mayPdf = msg.mayPdf;
          document.body.classList.toggle('no-print', !msg.mayPdf);
          renderToolbar();
        } else if (msg.type === 'laser') {
          if (msg.off) hideLaser();
          else showLaser(msg.page, msg.x, msg.y);
        } else if (msg.type === 'end') {
          followEvents.close();
          if (msg.next) {
            toast('Die Lehrkraft zeigt jetzt eine andere Seite.');
            location.hash = `#/seite/${msg.next}`;
          } else {
            toast('Die Präsentation ist beendet.');
            location.hash = `#/klasse/${data.classId}`;
          }
        }
      };
    } catch {}
  }
  if (presenting) setTimeout(() => api(`/present/${data.classId}/pos`, { body: viewPos() }).catch(() => {}), 300);

  // ---------- Live-Blick: Seite melden; Frage-Knopf ----------
  const liveOn = !board && role === 'student' && data.sheet.kind === 'pdf';
  let presenceTimer = null, lastSentPage = -1;
  const sendPresence = (gone = false) => {
    if (!liveOn) return;
    const page = viewPos().page;
    lastSentPage = page;
    api(`/copies/${copyId}/presence`, { body: gone ? { gone: true } : { page } })
      .then((r) => {
        if (gone || !r) return;
        // Lehrkraft hat die Frage erledigt
        if (question && !r.question) {
          question = null;
          toast('Deine Frage wurde von der Lehrkraft als erledigt markiert.');
          renderToolbar();
        }
      })
      .catch(() => {});
  };
  if (liveOn) {
    sendPresence();
    presenceTimer = setInterval(() => { if (!document.hidden) sendPresence(); }, 10000);
    $pages.addEventListener('scroll', () => { if (viewPos().page !== lastSentPage) sendPresence(); }, { passive: true });
    api(`/copies/${copyId}/question`).then((r) => { question = r.question; renderToolbar(); }).catch(() => {});
  }

  // Zuletzt gelesene Seite merken (für „Weiter, wo du warst“ auf der Startseite)
  const pageKey = board ? null : `heft-seite:${copyId}`;
  const currentPage = () => {
    const top = $pages.scrollTop + $pages.clientHeight * 0.3;
    let idx = 0;
    pageEls.forEach((el, i) => { if (el.wrap.offsetTop <= top) idx = i; });
    return idx;
  };
  if (pageKey) {
    try {
      // Aus der Suche: direkt zur Fundstelle (Seite ab 1), sonst die zuletzt gelesene Seite
      const saved = startPage > 0 ? startPage - 1 : Number(localStorage.getItem(pageKey) || 0);
      if (saved > 0 && pageEls[saved]) {
        $pages.scrollTop = pageEls[saved].wrap.offsetTop - 8;
        if (startPage > 0) {
          pageEls[saved].wrap.classList.add('flash');
          setTimeout(() => pageEls[saved]?.wrap.classList.remove('flash'), 1600);
        }
      }
    } catch {}
    let pageTimer = null;
    $pages.addEventListener('scroll', () => {
      clearTimeout(pageTimer);
      pageTimer = setTimeout(() => { try { localStorage.setItem(pageKey, String(currentPage())); } catch {} }, 400);
    }, { passive: true });
  }

  // Noch nicht übertragener Stand: sobald möglich senden; wieder online: sofort speichern
  if (pendingOnOpen && !submitWaiting) {
    setSaveState('Auf dem Gerät gespeichert – wird übertragen, sobald Verbindung besteht');
    scheduleSave();
  }
  const onOnline = () => { if (dirty) { clearTimeout(retryTimer); retryTimer = null; save(); } };
  window.addEventListener('online', onOnline);

  kiHolen(false);

  let teardown = async () => {
    zu = true;
    clearTimeout(kiTimer);
    releaseOffline();
    window.removeEventListener('online', onOnline);
    window.removeEventListener('beforeunload', beforeUnload);
    window.removeEventListener('keydown', onKey);
    panel?.remove();
    stickerPop?.remove();
    stiftBox?.remove();
    if (followEvents) followEvents.close();
    clearInterval(presenceTimer);
    if (liveOn) sendPresence(true);
    if (presenting) laserOff();
    window.removeEventListener('paste', onPaste);
    clearTimeout(retryTimer);
    if (dirty) await save();
    if (events) events.close();
    document.body.classList.remove('no-print');
    clearInterval(pollTimer);
    if (loadingTask) await loadingTask.destroy().catch(() => {});
    return true;
  };
  return () => teardown();
}

// ---------- Webapp im Notizbuch ----------
async function openWebapp(root, data, { api, h, toast, crumbs, fmt }) {
  const copyId = data.id;
  crumbs(
    { label: 'Lernportfolio', href: `#/klasse/${data.classId}` },
    { label: data.role === 'teacher' ? `${data.sheet.title} – ${data.studentName}` : data.sheet.title }
  );
  const $bar = h('div', { class: 'toolbar' });
  const $banner = h('div');
  let showDetails = false;
  const $frame = h('div', { class: 'webapp-frame' });
  root.replaceChildren(h('div', { class: 'viewer' }, $bar, $banner, $frame));

  // App ohne Anmeldung ("anmeldung: nein"): keine Punkte, der Schüler meldet selbst, dass er fertig ist
  const selbst = !!data.webapp?.selbstFertig;
  // Übung aus LearningApps oder H5P: ebenso, aber sie meldet Punkte an diese Seite (src/uebung.js)
  const art = data.webapp?.art || null;
  async function fertig(e) {
    e.currentTarget.disabled = true;
    try {
      data.status = (await api(`/copies/${copyId}/submit`, { body: {} })).status;
      toast('Als fertig gemeldet.');
    } catch (x) {
      toast(x.message, true);
    }
    renderBar();
  }

  function renderBar() {
    const scoreText = data.score != null ? `${fmtNum(data.score)}${data.maxScore != null ? '/' + fmtNum(data.maxScore) : ''} Punkte` : 'noch kein Ergebnis';
    $bar.replaceChildren(
      h('div', { class: 'group' },
        h('a', { href: `#/klasse/${data.classId}`, title: 'Zurück zum Lernportfolio' }, '←'),
        h('span', { class: 'title' }, data.sheet.title),
        data.role === 'teacher' ? h('span', { class: 'muted small' }, data.studentName) : null,
        h('span', { class: `badge ${data.status}` }, data.status),
        selbst && !art ? null : h('span', { class: 'badge points' }, scoreText)),
      h('div', { class: 'group' },
        selbst && data.role === 'student' && !data.archived && ['offen', 'begonnen'].includes(data.status)
          ? h('button', { class: 'primary', onclick: fertig, title: art ? 'Hast du alles richtig, meldet sich die Übung selbst als fertig. Sonst sag hier Bescheid.' : 'Diese App meldet nichts an JBS. Sag hier selbst Bescheid, wenn du fertig bist.' }, '✓ Ich bin fertig')
          : null,
        h('button', { onclick: launch, title: 'App neu laden' }, '↻ Neu laden'),
        Array.isArray(data.results) && data.results.length
          ? h('button', { class: showDetails ? 'on' : '', onclick: () => { showDetails = !showDetails; renderBar(); } }, showDetails ? 'Auswertung ausblenden' : 'Auswertung ansehen')
          : null,
        data.resultAt ? h('span', { class: 'small muted' }, `Ergebnis vom ${fmt(data.resultAt)}`) : null)
    );
    $banner.replaceChildren(
      data.role === 'teacher'
        ? h('div', { class: 'banner info' }, selbst && !art ? 'Diese App läuft ohne Anmeldung und meldet keine Punkte.' : 'Vorschau als Lehrkraft – deine Ergebnisse werden nicht gespeichert.')
        : '',
      showDetails ? detailsTable(data.results) : ''
    );
  }

  // Von der App gemeldete Einzelergebnisse (Liste von Objekten) als Tabelle
  function detailsTable(rows) {
    const keys = [...new Set(rows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : [])))];
    const label = { nr: 'Nr.', frage: 'Frage', antwort: 'Antwort', loesung: 'Lösung', richtig: '', punkte: 'Punkte' };
    const cell = (v) => (v === true ? '✓' : v === false ? '✗' : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    return h('div', { class: 'details' },
      h('div', { class: 'small muted', style: 'padding:.5rem .7rem 0' }, `Auswertung des letzten Versuchs${data.score != null ? ` · bestes Ergebnis: ${fmtNum(data.score)}${data.maxScore != null ? '/' + fmtNum(data.maxScore) : ''} Punkte` : ''}`),
      h('table', { class: 'list' },
        h('tr', {}, keys.map((k) => h('th', {}, label[k] ?? k))),
        rows.map((r) => h('tr', { class: r && r.richtig === false ? 'bad' : r && r.richtig === true ? 'ok' : '' },
          keys.map((k) => h('td', {}, cell(r?.[k])))))));
  }

  async function launch() {
    try {
      const r = await api(`/copies/${copyId}/launch`);
      $frame.replaceChildren(h('iframe', { ...(art === 'h5p' ? { sandbox: 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox', allow: 'fullscreen; autoplay' } : { allow: `fullscreen; clipboard-write; xr-spatial-tracking${art ? '; autoplay' : ''}` }), src: r.url, title: r.app.name, referrerpolicy: 'no-referrer' }));
      if (selbst && data.role === 'student' && !data.archived && data.status === 'offen') {
        data.status = 'begonnen';
        renderBar();
      }
    } catch (e) {
      $frame.replaceChildren(h('div', { class: 'card', style: 'margin:1.5rem' }, h('p', { class: 'error' }, e.message)));
    }
  }

  renderBar();
  await launch();
  // Ergebnis und Status aktualisieren: sofort, wenn die App {type:'heft-result'} meldet, sonst alle 10 s
  const refresh = async () => {
    try {
      const d = await api(`/copies/${copyId}`);
      if (d.score !== data.score || d.status !== data.status) {
        const won = d.score !== data.score;
        data = d;
        renderBar();
        if (won && data.role === 'student') toast('Ergebnis gespeichert.');
      }
    } catch {
      /* ignorieren */
    }
  };
  const timer = setInterval(refresh, 10000);
  // Ergebnis aus einer Nachricht der Übung, sonst null
  // LearningApps: "AppSolved|<Kennung>|<Punkte>|<Sekunden>|<Ebene>", "AppChecked|<Kennung>|<Sekunden>|<Punkte>|<Ebene>", Punkte 0 bis 100.
  // Ebene > 2 sind Übungen in einer Sammlung. Eine Liste wie "1;0;1" steht für richtig und falsch je Element: Anteil der richtigen.
  function punkteAus(e) {
    if (art === 'h5p') return e.source === $frame.querySelector('iframe')?.contentWindow && e.data?.type === 'heft-uebung' ? { score: e.data.score, max: e.data.max, fertig: !!e.data.fertig } : null;
    if (art !== 'learningapps' || e.origin !== 'https://learningapps.org' || typeof e.data !== 'string') return null;
    const a = e.data.split('|');
    const geloest = a[0] === 'AppSolved';
    if (!(geloest || a[0] === 'AppChecked') || !(Number(a.at(-1)) <= 2)) return null;
    const wert = geloest ? a[2] : a.at(-2);
    if (!geloest && /^[01](;[01])+$/.test(wert)) {
      const je = wert.split(';');
      return { score: Math.floor((je.filter((x) => x === '1').length / je.length) * 100), max: 100, fertig: false };
    }
    const score = /^\d+(\.\d+)?$/.test(wert || '') ? Number(wert) : null;
    return score == null || score > 100 || (!geloest && score <= 1) ? null : { score, max: 100, fertig: geloest };
  }
  // YouTube-Video aus einer H5P-Übung: läuft hier statt im abgeschotteten Rahmen, und erst nach einem Klick auf dieser Seite
  let ytErlaubt = false;
  let $video = null;
  function zeigeVideo(id) {
    $video?.close();
    const d = $video = h('dialog', { class: 'yt-video', onclose: () => { d.remove(); if ($video === d) $video = null; } });
    const link = h('a', { href: `https://www.youtube.com/watch?v=${id}`, target: '_blank', rel: 'noopener' }, 'Auf YouTube öffnen');
    const zu = h('button', { type: 'button', onclick: () => d.close() }, 'Schließen');
    const spielen = () => {
      ytErlaubt = true;
      d.replaceChildren(
        h('iframe', { src: `https://www.youtube-nocookie.com/embed/${id}?rel=0`, title: 'YouTube-Video', allow: 'fullscreen; autoplay; encrypted-media; picture-in-picture', allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin' }),
        h('div', { class: 'fuss' }, link, zu));
    };
    if (ytErlaubt) spielen();
    else d.append(
      h('p', {}, 'Das Video kommt von YouTube. Beim Abspielen erfährt Google die IP-Adresse deines Geräts.'),
      h('div', { class: 'fuss' }, h('button', { type: 'button', class: 'primary', onclick: spielen }, '▶ Video laden'), zu));
    document.body.append(d);
    d.showModal();
  }
  const onMessage = (e) => {
    if (art === 'h5p' && e.data?.type === 'heft-video' && e.source === $frame.querySelector('iframe')?.contentWindow && /^[\w-]{11}$/.test(e.data.id)) return zeigeVideo(e.data.id);
    if (e.data && e.data.type === 'heft-result') setTimeout(refresh, 300);
    const p = data.role === 'student' && !data.archived ? punkteAus(e) : null;
    if (p) api(`/copies/${copyId}/uebung`, { body: p }).then(refresh).catch((x) => toast(`Die Punkte wurden nicht gespeichert: ${x.message}`, true));
  };
  window.addEventListener('message', onMessage);
  return async () => {
    clearInterval(timer);
    window.removeEventListener('message', onMessage);
    $video?.close();
    return true;
  };
}
