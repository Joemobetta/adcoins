// AdCoins service worker. Caches the app shell so the PWA opens fast on phones.
// API calls (Supabase) always go to the network; nothing private is cached.
const CACHE = "adcoins-shell-v2";
const CDN_SUPABASE = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/dist/umd/supabase.js";
const SHELL = [
  "/",
  "/index.html",
  "/login.html",
  "/app.html",
  "/wallet.html",
  "/upgrade.html",
  "/payout.html",
  "/rules.html",
  "/terms.html",
  "/privacy.html",
  "/css/styles.css",
  "/js/config.js",
  "/js/app.js",
  "/js/ads.js",
  "/js/watch.js",
  "/js/wallet.js",
  "/js/upgrade.js",
  "/js/payout.js",
  "/js/auth.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/favicon-32.png",
  CDN_SUPABASE,
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Only the pinned Supabase library is handled cross-origin; API calls go straight to the network.
  if (url.origin !== self.location.origin) {
    if (req.url === CDN_SUPABASE) {
      event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
    }
    return;
  }
  // Never cache the admin panel.
  if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) return;

  // Pages: network first, fall back to the cached shell when offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match("/app") || caches.match("/app.html"))),
    );
    return;
  }

  // Static assets: cache first, refresh in the background.
  event.respondWith(
    caches.match(req).then((hit) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || network;
    }),
  );
});
