/* Mochi Trips service worker: lets the installed app open fast, start with a weak connection,
   and show downloaded map areas with no internet at all.
   The page itself is always fetched fresh when online, so updates show up on the next open. */
const CACHE = 'mochitrips-v9';
const MAPS = 'wayfarer-maps'; // map areas you downloaded: kept across app updates
const SHELL = ['./', './index.html', './manifest.webmanifest', './mochi-icon-192.png', './mochi-icon-512.png', './mochi-apple-icon.png', './logo.svg'];
// the libraries too, so the app works offline from the very first visit
const FB = 'https://www.gstatic.com/firebasejs/13.5.1/';
const CDN = [
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.js',
  'https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.0.22/leaflet-maplibre-gl.js',
  FB + 'firebase-app.js', FB + 'firebase-auth.js', FB + 'firebase-firestore.js'
];
// Mochi Routes, our small open tool for metro and bus: it lives next to the app, in its own folder
const ROUTES = new URL('../mochi-routes/mochi-routes.js', self.location).href;
CDN.push(ROUTES);
const LIBS = /^https:\/\/(cdnjs\.cloudflare\.com|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|www\.gstatic\.com\/firebasejs)\//;
const OFM = /^https:\/\/tiles\.openfreemap\.org\//;
// map descriptions that change every week: try the network first, use the saved copy offline
const OFM_FRESH = /^https:\/\/tiles\.openfreemap\.org\/(styles\/[^/]+|planet)$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    // cache: 'reload' = straight from the site, not a copy the browser kept
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))
      .then(() => Promise.allSettled(CDN.map(u => c.add(u)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== MAPS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// must match tileKey() in index.html
const tileKey = u => u.replace(/\/planet\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/, '/planet/_/$1');
const timeout =(p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(no, ms))]);

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  // The app page: network first, fall back to the saved copy when offline
  if (req.mode === 'navigate') {
    // no-cache: always ask the site if there is a newer version, instead of trusting a copy up to 10 minutes old
    const net = fetch(req, { cache: 'no-cache' }).then(async r => {
      if (r.ok) { const copy = r.clone(); await caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {}); }
      return r;
    });
    e.waitUntil(net.catch(() => {}));
    // weak signal: after 4 seconds open the saved copy; the new one is still kept for the next time
    e.respondWith(timeout(net, 4000).then(r => r.status >= 500 ? Promise.reject() : r)
      .catch(() => caches.match('./index.html').then(hit => hit || net)));
    return;
  }
  // The tool can change at the same address: the newest one, or the saved copy when offline
  if (req.url === ROUTES) {
    const net = fetch(req, { cache: 'no-cache' }).then(async r => {
      if (r.ok) { const copy = r.clone(); await caches.open(CACHE).then(c => c.put(ROUTES, copy)).catch(() => {}); }
      return r;
    });
    e.waitUntil(net.catch(() => {}));
    e.respondWith(timeout(net, 3000).then(r => r.ok ? r : Promise.reject()).catch(() => caches.match(ROUTES).then(hit => hit || net)));
    return;
  }
  // Libraries and fonts (fixed versions): cache first
  if (LIBS.test(req.url)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
      if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return r;
    })));
    return;
  }
  if (OFM.test(req.url)) {
    const url = req.url;
    if (OFM_FRESH.test(url)) {
      // Online: always the latest. Offline or very slow: the copy saved with your downloaded areas.
      e.respondWith(timeout(fetch(req), 6000)
        .catch(() => caches.open(MAPS).then(c => c.match(url)).then(hit => hit || fetch(req))));
      return;
    }
    // Map pieces, letters and icons never change at the same address: saved copy first.
    // Map pieces are saved without the weekly version in their address, so older downloads keep working.
    e.respondWith(caches.open(MAPS).then(c => c.match(tileKey(url))).then(hit => hit || fetch(req).catch(err => {
      // Letters that were not saved (e.g. Korean in italics): one missing file made the whole map piece blank.
      // Use the plain letters instead, or none at all, but always draw the map.
      const f = /\/fonts\/([^/]+)\/(\d+-\d+\.pbf)$/.exec(url);
      if (!f) throw err;
      const plain = url.replace(f[1], encodeURIComponent(decodeURIComponent(f[1]).replace(/Italic|Bold/, 'Regular')));
      return caches.open(MAPS).then(c => c.match(plain)).then(hit2 => hit2 || new Response(new Uint8Array(0)));
    })));
  }
  // Everything else (other map styles, search, routes) goes straight to the network
});
