/* golfcoach_sw_v1.0.5.js — Golf Coach v1.0.5 offline cache (same-origin GET only, versioned cache name) */
'use strict';
const CACHE = 'golfcoach-v1.0.5';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './favicon.ico',
  './assets/golfcoach_v1.0.5.css', './assets/golfcoach_engine_v1.0.5.js', './assets/golfcoach_contentkit_v1.0.5.js',
  './assets/golfcoach_content_v1.0.5.json', './assets/golfcoach_render_worker_v1.0.5.js',
  './assets/golfcoach_app_v1.0.5.js', './assets/golfcoach_icon_v1.0.5.svg'
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  // drop caches from older versions so stale assets are never served
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('golfcoach-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // network-first for the page so new versions appear promptly; cache fallback offline
    e.respondWith(fetch(req).then((r) => {
      if (r && r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('./index.html', copy)); }
      return r;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  // versioned assets: cache-first
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => {
    if (r && r.ok && r.type === 'basic') { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return r;
  })));
});
