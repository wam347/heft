// Service Worker: Heft auch ohne Verbindung öffnen.
// App-Dateien: erst Netz, sonst Gerät. Daten (Hefte, Blätter, PDFs): erst Netz, sonst der zuletzt gespeicherte Stand.
// PDFs von Versionen und Bilder ändern sich nie: vom Gerät, falls vorhanden.
const VERSION = 'v56';
const SHELL = `heft-shell-${VERSION}`;
const DATA = 'heft-data-v1';
// Klein halten, damit der Service Worker schnell aktiv ist (wichtig auf dem iPad)
const SHELL_FILES = ['/', '/index.html', '/app.js', '/viewer.js', '/merge.js', '/offline.js', '/push.js', '/feedback-ui.js', '/shapes.js', '/stickers.js', '/cards-ui.js', '/live-ui.js', '/datei-ui.js', '/scan.js', '/weather.js', '/classroom-ui.js', '/auftrag-ui.js', '/chat-ui.js', '/quiz-ui.js', '/fehler-ui.js', '/ki-ui.js', '/woche-ui.js', '/pizza-ui.js', '/methoden-ui.js', '/verpasst-ui.js', '/kompetenz-ui.js', '/lernpfad-ui.js', '/folds.js', '/vocab-ui.js', '/themen-ui.js', '/upload-ui.js', '/rollen-ui.js', '/loeschen-ui.js', '/teil-ui.js', '/sicherung-ui.js', '/protokoll-ui.js', '/datenschutz-ui.js', '/style.css', '/manifest.webmanifest', '/icons/jbs-mm.svg', '/icons/jbs-mm-kopf.svg'];
// Groß: PDF-Anzeige – wird nach dem Aktivieren nachgeladen
const LATER_FILES = ['/vendor/pdfjs/pdf.min.mjs', '/vendor/pdfjs/pdf.worker.min.mjs', '/icons/icon-192.png', '/icons/apple-touch-icon.png', '/icons/favicon-64.png'];
// Diese Daten dürfen auf dem Gerät bleiben
const DATA_PATTERNS = [
  /^\/api\/me$/, /^\/api\/classes$/, /^\/api\/home$/, /^\/api\/classes\/\d+\/notebook$/, /^\/api\/classes\/\d+\/boards$/, /^\/api\/classes\/\d+\/lernpfad$/,
  /^\/api\/copies\/\d+$/, /^\/api\/copies\/\d+\/sheet\.html$/, /^\/api\/versions\/\d+\/file\.pdf$/, /^\/api\/images\/[\w.]+$/,
  /^\/api\/vokabeln$/, /^\/api\/karten$/, /^\/api\/karten\/[sd]\d+$/,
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
      .then(() => caches.open(SHELL))
      .then((c) => Promise.all(LATER_FILES.map((f) => c.match(f).then((hit) => hit || c.add(f)).catch(() => null))))
  );
});

// Die Seite fragt: Ist alles für offline da?
self.addEventListener('message', (e) => {
  if (e.data === 'status') {
    e.waitUntil((async () => {
      const shell = await caches.open(SHELL);
      const missing = [];
      for (const f of [...SHELL_FILES, ...LATER_FILES.slice(0, 2)]) if (!(await shell.match(f))) missing.push(f);
      if (missing.length) await Promise.all(missing.map((f) => shell.add(f).catch(() => null)));
      const still = [];
      for (const f of missing) if (!(await shell.match(f))) still.push(f);
      e.source && e.source.postMessage({ type: 'status', ready: !still.length, missing: still });
    })());
  }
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

  if (path.startsWith('/h5p')) return; // H5P-Übungen laufen abgeschottet und nur online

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
      if (res.ok && !res.redirected) e.waitUntil(store(SHELL, req.mode === 'navigate' ? '/index.html' : req, res.clone()));
      return res;
    } catch {
      let hit = await caches.match(req, { cacheName: SHELL, ignoreSearch: true });
      if (!hit && (req.mode === 'navigate' || req.destination === 'document')) {
        hit = (await caches.match('/index.html', { cacheName: SHELL })) || (await caches.match('/', { cacheName: SHELL }));
      }
      if (hit) return hit;
      return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font-family:sans-serif;padding:2rem"><h2>JBS ist offline noch nicht bereit</h2><p>Bitte JBS einmal mit Verbindung öffnen und warten, bis unten „Offline bereit“ erscheint.</p>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
  })());
});

// ---------- Benachrichtigungen ----------
self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { title: 'JBS', body: e.data ? e.data.text() : '' };
  }
  e.waitUntil(
    self.registration.showNotification(d.title || 'JBS', {
      body: d.body || '',
      tag: d.tag || undefined,
      data: { url: d.url || '/' },
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
    })
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin)) {
          c.navigate ? c.navigate(url).catch(() => null) : null;
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
