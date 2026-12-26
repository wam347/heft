// Service Worker: Heft auch ohne Verbindung öffnen.
// App-Dateien: erst Netz, sonst Gerät. Daten (Hefte, Blätter, PDFs): erst Netz, sonst der zuletzt gespeicherte Stand.
// PDFs von Versionen und Bilder ändern sich nie: vom Gerät, falls vorhanden.
const VERSION = 'v1';
const SHELL = `heft-shell-${VERSION}`;
const DATA = 'heft-data-v1';
const SHELL_FILES = [
  '/', '/index.html', '/app.js', '/viewer.js', '/merge.js', '/offline.js', '/style.css', '/manifest.webmanifest',
  '/icons/jbs-mm.svg', '/icons/jbs-mm-kopf.svg', '/icons/icon-192.png', '/icons/favicon-64.png',
  '/vendor/pdfjs/pdf.min.mjs', '/vendor/pdfjs/pdf.worker.min.mjs',
];
// Diese Daten dürfen auf dem Gerät bleiben
const DATA_PATTERNS = [
  /^\/api\/me$/, /^\/api\/classes$/, /^\/api\/home$/, /^\/api\/classes\/\d+\/notebook$/,
  /^\/api\/copies\/\d+$/, /^\/api\/copies\/\d+\/sheet\.html$/, /^\/api\/versions\/\d+\/file\.pdf$/, /^\/api\/images\/[\w.]+$/,
];
const IMMUTABLE = /^\/api\/(versions\/\d+\/file\.pdf|images\/[\w.]+)$/;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(SHELL).then((c) => Promise.all(SHELL_FILES.map((f) => c.add(f).catch(() => null)))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('heft-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function store(cacheName, req, res) {
  if (!res || !res.ok || res.headers.get('X-Heft-No-Cache')) return;
  const headers = new Headers(res.headers);
  headers.set('x-heft-saved', String(Date.now()));
  const body = await res.clone().blob();
  const cache = await caches.open(cacheName);
  await cache.put(req, new Response(body, { status: res.status, statusText: res.statusText, headers }));
}

function offlineCopy(res) {
  const headers = new Headers(res.headers);
  headers.set('X-Heft-Offline', '1');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;

  if (path.startsWith('/api/')) {
    if (!DATA_PATTERNS.some((p) => p.test(path))) return; // alles andere nur online
    if (IMMUTABLE.test(path)) {
      e.respondWith((async () => {
        const hit = await caches.match(req, { cacheName: DATA });
        if (hit) return hit;
        const res = await fetch(req);
        e.waitUntil(store(DATA, req, res.clone()));
        return res;
      })());
      return;
    }
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) e.waitUntil(store(DATA, req, res.clone()));
        else if (res.status === 401 || res.status === 404) caches.open(DATA).then((c) => c.delete(req));
        return res;
      } catch {
        const hit = await caches.match(req, { cacheName: DATA });
        if (hit) return offlineCopy(hit);
        return new Response(JSON.stringify({ error: 'Offline – das ist nicht auf diesem Gerät gespeichert. Bitte mit Verbindung öffnen.', offline: true }), {
          status: 503,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Heft-Offline': '1' },
        });
      }
    })());
    return;
  }

  // App-Dateien
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) e.waitUntil(store(SHELL, req.mode === 'navigate' ? '/index.html' : req, res.clone()));
      return res;
    } catch {
      const hit = (await caches.match(req, { cacheName: SHELL })) || (req.mode === 'navigate' ? await caches.match('/index.html', { cacheName: SHELL }) : null);
      if (hit) return hit;
      throw new Error('offline');
    }
  })());
});
