// Service Worker: App offline verfügbar machen und Push-Erinnerungen anzeigen.
//
// Gecacht werden die App selbst, ihre verschlüsselten Inhalte und die Schriften.
// Bilder und Videos von S3 laufen am Service Worker vorbei: Safari lädt Videos
// mit Range-Anfragen, und die vertragen sich nicht mit dem Cache-API.

const BUILD = '__BUILD__'; // wird beim Deployment ersetzt
const SHELL_CACHE = `shell-${BUILD}`;
const FONT_CACHE = 'fonts-v1';
// Verschlüsselte Inhalte (app/k/) überdauern App-Updates in einem eigenen Cache.
const CONTENT_CACHE = 'inhalte-v1';
const NETWORK_TIMEOUT = 4000;

const SHELL = [
  './',
  'index.html',
  'styles.css',
  'env.js',
  'js/app.js',
  'js/config.js',
  'js/calendar.js',
  'js/storage.js',
  'js/push.js',
  'js/crypto.js',
  'js/link.js',
  'js/media.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('shell-') && key !== SHELL_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    const isContent = url.pathname.includes('/k/');
    if (isContent && !url.pathname.endsWith('/kalender.bin')) {
      // Medien heißen nach ihrem Inhalt und ändern sich nie: einmal geladen, immer da.
      event.respondWith(cacheFirst(request, CONTENT_CACHE));
    } else {
      event.respondWith(networkFirst(event, request, url, isContent ? CONTENT_CACHE : SHELL_CACHE));
    }
  } else if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(request, FONT_CACHE));
  }
});

// Netz zuerst, damit neue Versionen sofort ankommen. Ohne Netz, oder wenn es
// länger als NETWORK_TIMEOUT dauert, kommt die gespeicherte Fassung.
async function networkFirst(event, request, url, cacheName) {
  const cache = await caches.open(cacheName);
  const key = request.mode === 'navigate' ? self.registration.scope : url.origin + url.pathname;

  const network = fetch(request).then((response) => {
    if (response.ok && response.type === 'basic') {
      event.waitUntil(cache.put(key, response.clone()));
    }
    return response;
  });

  try {
    const timeout = new Promise((resolve) => {
      setTimeout(async () => resolve((await cache.match(key)) ?? network), NETWORK_TIMEOUT);
    });
    return await Promise.race([network, timeout]);
  } catch (error) {
    const cached = await cache.match(key);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

// ------------------------------------------------------------ Push

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data?.text() };
  }
  const title = data.title || 'Adventskalender';
  const options = {
    body: data.body || 'Ein neues Türchen wartet auf dich.',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: data.day ? `tuerchen-${data.day}` : 'adventskalender',
    data: { url: data.url || './', day: data.day ?? null },
  };
  // iOS verlangt zu jedem Push eine sichtbare Mitteilung, sonst endet das Abo.
  const work = [self.registration.showNotification(title, options)];
  if (self.navigator.setAppBadge) work.push(self.navigator.setAppBadge(1).catch(() => {}));
  event.waitUntil(Promise.all(work));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url, day } = event.notification.data ?? {};
  const target = new URL(url || './', self.registration.scope).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((client) => client.url.startsWith(self.registration.scope));
    if (open) {
      await open.focus();
      if (day) open.postMessage({ type: 'open-day', day });
      return;
    }
    await self.clients.openWindow(target);
  })());
});
