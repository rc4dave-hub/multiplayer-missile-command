const CACHE = "mmc-offline-v1";
const SHELL = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/main.js",
  "./js/audio.js",
  "./js/lan-bridge.js",
  "./js/android-host.js",
  "./shared/constants.js",
  "./shared/uuid.js",
  "./shared/lan.js",
  "./engine/game.js",
  "./engine/bots.js",
  "./engine/room.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/ws") || url.pathname.startsWith("/api/") || url.pathname.startsWith("/health")) {
    return;
  }
  event.respondWith(
    caches.match(event.request).then((hit) => hit || fetch(event.request).catch(() => caches.match("./index.html")))
  );
});
