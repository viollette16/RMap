// Service worker : l'appli s'ouvre hors connexion, et les tuiles déjà vues restent disponibles sur le terrain.
const SHELL = 'sigmap-shell-v6';
const TILES = 'sigmap-tiles-v1';
const MAX_TILES = 3000;
const SHELL_FILES = [
  './', 'index.html', 'style.css', 'app.js', 'festif.js', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest',
  'https://unpkg.com/maplibre-gl@6.22.0/dist/maplibre-gl.mjs',
  'https://unpkg.com/maplibre-gl@6.22.0/dist/maplibre-gl.css',
  'https://unpkg.com/pdfjs-dist@6.5.438/build/pdf.min.mjs',
  'https://unpkg.com/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== TILES).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function trimTiles() {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await c.delete(k);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Tuiles Rennes Métropole : cache d'abord, réseau sinon.
  if (url.hostname === 'public.sig.rennesmetropole.fr' && url.pathname.includes('/geowebcache/')) {
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { c.put(req, res.clone()); if (Math.random() < 0.02) trimTiles(); }
      return res;
    }));
    return;
  }

  // Fichiers de l'appli : réseau d'abord (pour avoir la dernière version), cache hors connexion.
  if (url.origin === location.origin || url.hostname === 'unpkg.com') {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('index.html'))));
  }
  // Le reste (API open data, fiches PDF) passe directement : l'appli gère son propre cache des données.
});
