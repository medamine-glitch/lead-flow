/* LeadFlow service worker: offline app copy, web push, notification clicks.
 * API responses are never cached here (they go through the server cache and TanStack Query). */
const SHELL = 'lf-shell-v4';
const ASSETS = 'lf-assets-v4';

// Saves the current page and every file it loads, so the app can open with no internet.
async function cacheShell(res) {
  const html = await res.clone().text();
  const shell = await caches.open(SHELL);
  await shell.put('/', res.clone());
  const urls = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  const assets = await caches.open(ASSETS);
  await Promise.all(
    urls.map(async (u) => {
      if (await assets.match(u, { ignoreVary: true })) return;
      try {
        const r = await fetch(u);
        if (r.ok) await assets.put(u, r);
      } catch (e) {
        /* offline: try again next time */
      }
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const res = await fetch('/', { cache: 'no-store' });
        if (res.ok) await cacheShell(res);
        const shell = await caches.open(SHELL);
        await shell.addAll(['/manifest.webmanifest', '/icons/icon.svg']);
      } catch (e) {
        /* offline install: the next online visit fills the cache */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Pages: network first (and keep the fresh copy), cached copy when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) event.waitUntil(cacheShell(res.clone()));
          return res;
        })
        .catch(() => caches.match('/', { cacheName: SHELL, ignoreVary: true }).then((hit) => hit || new Response('Hors ligne', { status: 503 }))),
    );
    return;
  }
  // App files (names change on every deploy): cache first.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req, { ignoreVary: true }).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(ASSETS).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }
  // Other files (icons, logo...): network first, cached copy when offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreVary: true }).then((hit) => hit || Response.error())),
  );
});

// The page sends the files it already loaded (before this worker was in control) so they are saved too.
self.addEventListener('message', (event) => {
  const d = event.data;
  if (!d || d.type !== 'cache-assets' || !Array.isArray(d.urls)) return;
  event.waitUntil(
    caches.open(ASSETS).then((assets) =>
      Promise.all(
        d.urls
          .filter((u) => typeof u === 'string' && u.startsWith('/assets/'))
          .map(async (u) => {
            if (await assets.match(u, { ignoreVary: true })) return;
            try {
              const r = await fetch(u);
              if (r.ok) await assets.put(u, r);
            } catch (e) {
              /* offline */
            }
          }),
      ),
    ),
  );
});

self.addEventListener('push', (event) => {
  let data = { title: 'LeadFlow', body: '', url: '/today', tag: undefined };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch (e) {
    if (event.data) data.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/today';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
