const APP_CACHE = 'wb-app-v1';
const LIB_CACHE = 'wb-libs-v1';
const APP_FILES = [
  './', 'index.html', 'style.css', 'manifest.webmanifest',
  'sounds.js', 'ink.js', 'shapes.js', 'store.js', 'neaten.js', 'lines.js', 'maths.js', 'algebra.js', 'app.js',
  'maths-worker.js',
  'sounds/select.ogg', 'sounds/snap.ogg', 'sounds/typeset.ogg', 'sounds/undo.ogg', 'sounds/redo.ogg',
  'icons/app.svg', 'icons/app-192.png', 'icons/app-512.png', 'icons/app-maskable-512.png', 'icons/apple-touch-icon.png',
];
const LIB_HOST = 'cdn.jsdelivr.net';
const MATHS_LIBS = [
  'https://cdn.jsdelivr.net/npm/nerdamer@1.1.13/all.min.js',
  'https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-svg.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(APP_CACHE)
    .then((cache) => cache.addAll(APP_FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== APP_CACHE && k !== LIB_CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function isolated(response) {
  if (response.type === 'opaque' || response.status === 0) return response;
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const storable = (response) => response.ok && response.status === 200;

async function appFile(request) {
  const cache = await caches.open(APP_CACHE);
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (storable(response)) cache.put(request, response.clone());
    return isolated(response);
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true })
      || (request.mode === 'navigate' && await cache.match('index.html'));
    if (cached) return isolated(cached);
    throw err;
  }
}

async function libraryFile(request) {
  const cache = await caches.open(LIB_CACHE);
  const cached = await cache.match(request.url);
  if (cached) return cached;
  const response = await fetch(request.url, { mode: 'cors', credentials: 'omit' });
  if (storable(response)) cache.put(request.url, response.clone());
  return response;
}

async function warmLibraries() {
  const cache = await caches.open(LIB_CACHE);
  await Promise.all(MATHS_LIBS.map(async (url) => {
    if (await cache.match(url)) return;
    try {
      const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (storable(response)) await cache.put(url, response);
    } catch {}
  }));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') event.waitUntil(warmLibraries());
  if (url.origin === location.origin) event.respondWith(appFile(request));
  else if (url.hostname === LIB_HOST) event.respondWith(libraryFile(request));
});
