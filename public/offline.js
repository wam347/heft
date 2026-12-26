// Offline-Betrieb: Service Worker, Warteschlange für Speichern/Abgaben (IndexedDB), Vorab-Laden, Anzeige oben rechts.
import { mergeLayer } from './merge.js';

const DB_NAME = 'heft-offline';
const STORE = 'outbox';
const DATA_CACHE = 'heft-data-v1';
let userId = null;
let flushing = false;
const listeners = new Set();
const openCopies = new Set(); // im Viewer geöffnet: dort speichert der Viewer selbst

// ---------- IndexedDB (klein gehalten) ----------
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const st = t.objectStore(STORE);
    let out;
    Promise.resolve(fn(st)).then((v) => (out = v));
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
  });
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function getPending(copyId, kind) {
  try {
    const e = await tx('readonly', (st) => reqP(st.get(`${userId}:${copyId}:${kind}`)));
    return e || null;
  } catch {
    return null;
  }
}
export async function allPending() {
  try {
    const all = await tx('readonly', (st) => reqP(st.getAll()));
    return (all || []).filter((e) => e.userId === userId);
  } catch {
    return [];
  }
}
// Stand eines Blatts lokal ablegen. base/baseRev bleiben die des ersten Offline-Stands (Server-Stand).
export async function putPending({ copyId, kind, data, base, baseRev, submit }) {
  const key = `${userId}:${copyId}:${kind}`;
  const old = await getPending(copyId, kind);
  const e = {
    key, userId, copyId, kind,
    data: JSON.parse(JSON.stringify(data)),
    base: old ? old.base : JSON.parse(JSON.stringify(base || { pages: [] })),
    baseRev: old ? old.baseRev : baseRev,
    submit: !!(submit || old?.submit),
    at: Date.now(),
  };
  await tx('readwrite', (st) => st.put(e));
  notify();
  return e;
}
export async function dropPending(copyId, kind) {
  await tx('readwrite', (st) => st.delete(`${userId}:${copyId}:${kind}`));
  notify();
}

// ---------- Netz ----------
export const isOffline = () => !navigator.onLine || lastFetchFailed;
let lastFetchFailed = false;
let servedFromCache = false;
export function markNetwork(ok, fromCache = false) {
  const before = `${lastFetchFailed}${servedFromCache}`;
  lastFetchFailed = !ok;
  servedFromCache = fromCache;
  if (before !== `${lastFetchFailed}${servedFromCache}`) notify();
  if (ok && !fromCache) flushSoon();
}
export const isNetworkError = (e) => e && (e.offline || e.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed|Offline/i.test(e.message || ''));

async function send(path, body, method = 'PUT') {
  let res;
  try {
    res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
  } catch (e) {
    markNetwork(false);
    const err = new Error('Offline');
    err.offline = true;
    throw err;
  }
  markNetwork(true);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// Offline eingefügte Bilder (data:-Adresse) hochladen; ersetzt sie in der Ebene, liefert data: -> Kennung
export async function uploadImages(layer) {
  const map = new Map();
  for (const p of layer.pages || []) {
    for (const im of p.images || []) {
      if (!/^data:image\//.test(im.src || '')) continue;
      if (!map.has(im.src)) {
        const blob = await (await fetch(im.src)).blob();
        let res;
        try {
          res = await fetch('/api/images', { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob, credentials: 'same-origin' });
        } catch {
          markNetwork(false);
          const err = new Error('Offline');
          err.offline = true;
          throw err;
        }
        const r = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(r.error || 'Bild nicht hochgeladen');
        map.set(im.src, r.id);
      }
      im.src = map.get(im.src);
    }
  }
  return map;
}

// Eine Ebene auf den Server bringen, bei Konflikt zusammenführen. Gibt {data, rev, status} zurück.
export async function pushLayer(copyId, kind, data, base, baseRev) {
  let mine = data;
  let b = base;
  let rev = baseRev;
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await send(`/api/copies/${copyId}/layer/${kind}`, { data: mine, baseRev: rev });
    if (r.status === 200) return { data: mine, rev: r.data.rev, status: r.data.status, merged: attempt > 0 };
    if (r.status === 409 && r.data.conflict) {
      mine = mergeLayer(b, mine, r.data.data);
      b = r.data.data;
      rev = r.data.rev;
      continue;
    }
    const err = new Error(r.data.error || `Fehler ${r.status}`);
    err.status = r.status;
    throw err;
  }
  throw new Error('Abgleich nicht möglich, bitte später noch einmal.');
}

// Wartende Stände übertragen (außer Blätter, die gerade im Viewer offen sind)
// ---------- Aktionen der Startseite (Termine, ToDos, Links, Pinnwand) ----------
const ACTION_PATHS = /^\/(todos|termine|links|pins)(\/[\w-]+)?$|^\/todos\/clear-done$|^\/notepad$/;
export const canQueue = (path) => ACTION_PATHS.test(path);
let tmpCounter = 0;
export async function pendingActions() {
  return (await allPending()).filter((e) => e.type === 'action').sort((a, b) => a.seq - b.seq);
}
// Aktion merken. Ändern/Löschen eines offline angelegten Eintrags ändert direkt die wartende Anlage.
export async function queueAction({ method = 'POST', path, body = {} }) {
  const m = /^\/(todos|termine|links|pins)\/(tmp-[\w-]+)$/.exec(path);
  if (m) {
    const create = (await pendingActions()).find((e) => e.tempId === m[2]);
    if (create) {
      if (method === 'DELETE') await tx('readwrite', (st) => st.delete(create.key));
      else {
        create.body = { ...create.body, ...body };
        await tx('readwrite', (st) => st.put(create));
      }
      notify();
      return { id: m[2], queued: true };
    }
  }
  if (method === 'PUT') {
    // Speichern ersetzt den letzten wartenden Stand (z. B. Notizblock)
    const prev = (await pendingActions()).find((e) => e.method === 'PUT' && e.path === path);
    if (prev) {
      prev.body = body;
      prev.at = Date.now();
      await tx('readwrite', (st) => st.put(prev));
      notify();
      return { queued: true };
    }
  }
  const seq = Date.now() * 1000 + (tmpCounter++ % 1000);
  const tempId = method === 'POST' && !/clear-done$/.test(path) ? `tmp-${seq.toString(36)}` : null;
  const e = { key: `${userId}:act:${seq}`, userId, type: 'action', seq, method, path, body, tempId, at: Date.now() };
  await tx('readwrite', (st) => st.put(e));
  notify();
  return { id: tempId, queued: true };
}
async function flushActions() {
  let done = 0;
  for (const e of await pendingActions()) {
    let r;
    try {
      r = await send(`/api${e.path}`, e.body, e.method);
    } catch (err) {
      if (isNetworkError(err)) return done;
      throw err;
    }
    // Erledigt – auch wenn der Server ablehnt (z. B. Eintrag inzwischen gelöscht), damit nichts hängen bleibt
    if (r.status >= 500) return done;
    if (r.status !== 200) console.warn('Offline-Aktion abgelehnt', e.path, r.data.error);
    await tx('readwrite', (st) => st.delete(e.key));
    done++;
  }
  return done;
}

export async function flush() {
  if (flushing || !userId) return;
  flushing = true;
  try {
    const synced = await flushActions().catch(() => 0);
    if (synced) window.dispatchEvent(new CustomEvent('heft-synced', { detail: { actions: synced } }));
    for (const e of await allPending()) {
      if (e.type === 'action') continue;
      if (openCopies.has(`${e.copyId}:${e.kind}`)) continue;
      try {
        await uploadImages(e.data);
        await pushLayer(e.copyId, e.kind, e.data, e.base, e.baseRev);
        if (e.submit) {
          const r = await send(`/api/copies/${e.copyId}/submit`, {}, 'POST');
          if (r.status !== 200 && r.status !== 409) throw new Error(r.data.error || 'Abgabe nicht möglich');
        }
        await dropPending(e.copyId, e.kind);
      } catch (err) {
        if (isNetworkError(err)) break;
        // Blatt inzwischen gesperrt o. Ä.: Stand nicht endlos wiederholen, aber behalten
        console.warn('Offline-Stand nicht übertragen', e.key, err.message);
        if (err.status === 404 || err.status === 403) await dropPending(e.copyId, e.kind);
        else if (err.status === 409) await dropPending(e.copyId, e.kind);
      }
    }
  } finally {
    flushing = false;
    notify();
  }
}
let flushTimer = null;
function flushSoon() {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => flush().catch(() => {}), 800);
}

export function viewerOpened(copyId, kind) {
  openCopies.add(`${copyId}:${kind}`);
  return () => {
    openCopies.delete(`${copyId}:${kind}`);
    flushSoon();
  };
}

// ---------- Anzeige ----------
export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
async function notify() {
  const pending = await allPending();
  const state = { offline: isOffline(), cache: servedFromCache, pending: pending.length, submits: pending.filter((e) => e.submit).length, ready: getReadiness() };
  for (const fn of listeners) fn(state);
  const el = document.getElementById('netstate');
  if (!el) return;
  if (state.offline || state.cache) {
    el.textContent = state.pending ? `● offline · ${state.pending} warten` : '● offline';
    el.className = 'netstate off';
    el.title = 'Keine Verbindung: Du arbeitest mit dem Stand auf diesem Gerät. Alles wird übertragen, sobald wieder Verbindung besteht.';
  } else if (state.pending) {
    el.textContent = `⟳ ${state.pending} warten`;
    el.className = 'netstate wait';
    el.title = 'Wird gerade übertragen';
  } else {
    el.textContent = '';
    el.className = 'netstate';
  }
}

// ---------- Vorab laden ----------
let lastPrefetch = 0;
export async function prefetch(force = false) {
  if (!userId || isOffline() || !('caches' in window)) return;
  if (!force && Date.now() - lastPrefetch < 10 * 60e3) return;
  lastPrefetch = Date.now();
  let list;
  try {
    const r = await fetch('/api/offline/list', { credentials: 'same-origin' });
    if (!r.ok) return;
    list = (await r.json()).urls || [];
  } catch {
    return;
  }
  const cache = await caches.open(DATA_CACHE);
  readiness.loading = true;
  readiness.total = list.filter((u) => /^\/api\/copies\/\d+$/.test(u)).length;
  readiness.done = 0;
  notify();
  for (const url of list) {
    if (isOffline()) { readiness.loading = false; notify(); return; }
    try {
      // Unveränderliche PDFs und Bilder nur einmal laden
      if (!(/\/api\/(versions|images)\//.test(url) && (await cache.match(url)))) {
        const res = await fetch(url, { credentials: 'same-origin' });
        // Direkt ablegen – auch wenn der Service Worker die Seite noch nicht übernommen hat
        if (res.ok && !res.headers.get('X-Heft-No-Cache') && res.headers.get('X-Heft-Offline') !== '1') {
          const headers = new Headers(res.headers);
          headers.set('x-heft-saved', String(Date.now()));
          await cache.put(url, new Response(await res.blob(), { status: res.status, headers }));
        }
      }
      if (/^\/api\/copies\/\d+$/.test(url)) { readiness.done++; if (readiness.done % 5 === 0) notify(); }
    } catch {
      readiness.loading = false;
      notify();
      return;
    }
  }
  await prune(cache, new Set(list));
  readiness.loading = false;
  readiness.at = Date.now();
  try { localStorage.setItem(`heft-offline-ready:${userId}`, JSON.stringify({ at: readiness.at, total: readiness.total })); } catch {}
  await checkShell();
}

// Sind App und PDF-Anzeige im Service Worker gespeichert?
const readiness = { loading: false, total: 0, done: 0, at: 0, shell: false };
export const getReadiness = () => ({ ...readiness });
async function checkShell() {
  if (!('serviceWorker' in navigator)) return notify();
  try {
    const reg = await navigator.serviceWorker.ready;
    const sw = reg.active;
    if (!sw) return notify();
    const ready = await new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), 20000);
      const onMsg = (ev) => {
        if (ev.data?.type === 'status') {
          clearTimeout(t);
          navigator.serviceWorker.removeEventListener('message', onMsg);
          resolve(ev.data.ready);
        }
      };
      navigator.serviceWorker.addEventListener('message', onMsg);
      sw.postMessage('status');
    });
    readiness.shell = !!ready && !!navigator.serviceWorker.controller;
  } catch {
    readiness.shell = false;
  }
  notify();
}

// Alte Einträge entfernen: nicht mehr in der Liste und seit über 28 Tagen nicht geöffnet
async function prune(cache, keep) {
  const cutoff = Date.now() - 28 * 864e5;
  const keys = await cache.keys();
  const usedPdfs = new Set();
  const copyEntries = [];
  for (const req of keys) {
    const path = new URL(req.url).pathname;
    if (/^\/api\/copies\/\d+$/.test(path)) copyEntries.push(req);
  }
  for (const req of copyEntries) {
    const path = new URL(req.url).pathname;
    const res = await cache.match(req);
    const used = Number(res?.headers.get('x-heft-saved') || 0);
    if (!keep.has(path) && used < cutoff) {
      await cache.delete(req);
      continue;
    }
    try {
      const d = await res.clone().json();
      if (d.pdfUrl) usedPdfs.add(d.pdfUrl);
    } catch {}
  }
  for (const req of keys) {
    const path = new URL(req.url).pathname;
    if (/^\/api\/versions\//.test(path) && !keep.has(path) && !usedPdfs.has(path)) await cache.delete(req);
  }
}

// ---------- Start ----------
export async function init(user) {
  const prev = localStorage.getItem('heft-user');
  userId = user ? user.id : null;
  if (user && prev && prev !== String(user.id) && 'caches' in window) {
    // anderer Benutzer auf diesem Gerät: dessen gespeicherte Blätter nicht anzeigen
    await caches.delete(DATA_CACHE).catch(() => {});
  }
  if (user) localStorage.setItem('heft-user', String(user.id));
  notify();
  if (!user) return;
  try {
    const r = JSON.parse(localStorage.getItem(`heft-offline-ready:${user.id}`) || 'null');
    if (r) Object.assign(readiness, { at: r.at, total: r.total });
  } catch {}
  checkShell();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  flushSoon();
  setTimeout(() => prefetch().catch(() => {}), 1500);
}
export async function clearOnLogout() {
  localStorage.removeItem('heft-user');
  try { localStorage.removeItem(`heft-offline-ready:${userId}`); } catch {}
  Object.assign(readiness, { at: 0, total: 0, shell: false });
  if ('caches' in window) await caches.delete(DATA_CACHE).catch(() => {});
  userId = null;
  notify();
}

window.addEventListener('online', () => {
  lastFetchFailed = false;
  notify();
  flushSoon();
  setTimeout(() => prefetch().catch(() => {}), 3000);
});
window.addEventListener('offline', () => notify());
setInterval(() => {
  if (userId && navigator.onLine) flush().catch(() => {});
}, 60e3);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service Worker', e));
  // Erst wenn der Service Worker die Seite übernommen hat, geht der Start ohne Netz
  navigator.serviceWorker.addEventListener('controllerchange', () => checkShell());
}
