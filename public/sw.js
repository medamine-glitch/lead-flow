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
  // every other file of this version too (pages, windows, charts...), so the whole app opens offline
  let previous = [];
  let complete = false;
  try {
    const old = await shell.match('/asset-list.json', { ignoreVary: true });
    if (old) previous = await old.json();
    const list = await fetch('/asset-list.json', { cache: 'no-store' });
    if (list.ok) {
      const files = await list.clone().json();
      for (const u of files) if (typeof u === 'string' && u.startsWith('/assets/') && !urls.includes(u)) urls.push(u);
      if (JSON.stringify(files) !== JSON.stringify(previous)) await shell.put('/asset-list.json', list);
      else previous = [];
      complete = true;
    }
  } catch (e) {
    /* offline: the next visit completes it */
  }
  const assets = await caches.open(ASSETS);
  // one file at a time-ish (4 in parallel) so a slow connection stays usable for the app itself
  const queue = [...urls];
  await Promise.all(
    [0, 1, 2, 3].map(async () => {
      while (queue.length) {
        const u = queue.shift();
        if (await assets.match(u, { ignoreVary: true })) continue;
        try {
          const r = await fetch(u);
          if (r.ok) await assets.put(u, r);
        } catch (e) {
          /* offline: try again next time */
        }
      }
    }),
  );
  // drop files of older versions that this version no longer uses
  // (the previous version's files stay: a page still open on it can keep loading its windows)
  if (complete) {
    const keep = new Set([...urls, ...previous]);
    for (const req of await assets.keys()) if (!keep.has(new URL(req.url).pathname)) await assets.delete(req);
  }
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
  // Pages: the fresh copy if the network answers quickly (and keep it); the saved copy when offline or when
  // the network is slow (> 1.5 s): the app opens at once and the fresh copy is still saved for next time.
  if (req.mode === 'navigate') {
    const network = fetch(req).then((res) => {
      if (res.ok) event.waitUntil(cacheShell(res.clone()));
      return res;
    });
    event.waitUntil(network.catch(() => {}));
    const saved = () => caches.match('/', { cacheName: SHELL, ignoreVary: true });
    event.respondWith(
      new Promise((resolve) => {
        let done = false;
        const finish = (r) => {
          if (!done && r) {
            done = true;
            resolve(r);
          }
        };
        const timer = setTimeout(() => saved().then(finish), 1500);
        network.then(
          (res) => {
            clearTimeout(timer);
            finish(res);
          },
          () => {
            clearTimeout(timer);
            saved().then((hit) => finish(hit || new Response('Hors ligne', { status: 503 })));
          },
        );
        // slow network and nothing saved yet: keep waiting for the network
        network.catch(() => {});
      }),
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
