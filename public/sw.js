/* VYOM OS PWA Service Worker — lightweight installability & offline shell fallback.
   Strictly skips /api/*, integrity manifests, and MediaPipe WASM so integrity
   checks, auth sessions, and live API latency probes are never stale-cached. */

const SHELL_CACHE = "vyom-shell-v1";
const STATIC_SHELL = ["/icon.svg", "/pwa-192x192.png", "/apple-touch-icon.png"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(STATIC_SHELL)).catch(() => undefined)
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/manifest.json" ||
    url.pathname === "/manifest.sig.json" ||
    url.pathname.startsWith("/mediapipe/")
  ) {
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match(req).then((cached) => cached || caches.match("/os")))
    );
    return;
  }

  if (STATIC_SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req))
    );
  }
});
