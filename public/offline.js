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
export async function flush() {
  if (flushing || !userId) return;
  flushing = true;
  try {
    for (const e of await allPending()) {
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
  const state = { offline: isOffline(), cache: servedFromCache, pending: pending.length, submits: pending.filter((e) => e.submit).length };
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
  for (const url of list) {
    if (isOffline()) return;
    try {
      // Unveränderliche PDFs und Bilder nur einmal laden
      if (/\/api\/(versions|images)\//.test(url) && (await cache.match(url))) continue;
      await fetch(url, { credentials: 'same-origin' }); // der Service Worker legt die Antwort ab
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  await prune(cache, new Set(list));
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
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  flushSoon();
  setTimeout(() => prefetch().catch(() => {}), 4000);
}
export async function clearOnLogout() {
  localStorage.removeItem('heft-user');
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
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service Worker', e)));
}
