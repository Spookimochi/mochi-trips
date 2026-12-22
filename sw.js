/* Mochi Trips service worker: lets the installed app open fast, start with a weak connection,
   and show downloaded map areas with no internet at all.
   The page itself is always fetched fresh when online, so updates show up on the next open. */
const CACHE = 'mochitrips-v6';
const MAPS = 'wayfarer-maps'; // map areas you downloaded: kept across app updates
const SHELL = ['./', './index.html', './manifest.webmanifest', './mochi-icon-192.png', './mochi-icon-512.png', './mochi-apple-icon.png', './logo.svg'];
const LIBS = /^https:\/\/(cdnjs\.cloudflare\.com|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|www\.gstatic\.com\/firebasejs)\//;
const OFM = /^https:\/\/tiles\.openfreemap\.org\//;
// map descriptions that change every week: try the network first, use the saved copy offline
const OFM_FRESH = /^https:\/\/tiles\.openfreemap\.org\/(styles\/[^/]+|planet)$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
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
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put('./index.html', copy));
      return r;
    }).catch(() => caches.match('./index.html')));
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
    e.respondWith(caches.open(MAPS).then(c => c.match(tileKey(url))).then(hit => hit || fetch(req)));
  }
  // Everything else (other map styles, search, routes) goes straight to the network
});
