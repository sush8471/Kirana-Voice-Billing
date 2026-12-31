const APP_CACHE = "kirana-app-v2";
const PRECACHE_URLS = [
  "/",
  "/products",
  "/history",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/workers/asr-worker.js",
  "/workers/asr-helper.js",
];

function withIsolationHeaders(response) {
  const headers = new Headers(response.headers);
  if (!headers.has("Cross-Origin-Opener-Policy")) {
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
  }
  if (!headers.has("Cross-Origin-Embedder-Policy")) {
    headers.set("Cross-Origin-Embedder-Policy", "require-corp");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== APP_CACHE && k !== "tinyasr-assets-v1")
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Model & WASM binaries are cached explicitly by modelCache.ts ("tinyasr-assets-v1")
  if (url.pathname.startsWith("/models/") || url.pathname.startsWith("/wasm/")) {
    return;
  }

  // Navigation requests: network-first, fallback to cache
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(APP_CACHE).then((c) => c.put(req, copy));
          return withIsolationHeaders(res);
        })
        .catch(async () => {
          const cached =
            (await caches.match(req)) || (await caches.match("/"));
          return cached
            ? withIsolationHeaders(cached)
            : new Response("Offline", { status: 503 });
        }),
    );
    return;
  }

  // Static Next.js & worker assets: cache-first, update in background
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(APP_CACHE).then((c) => c.put(req, copy));
          }
          return withIsolationHeaders(res);
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(fetchPromise);
        return withIsolationHeaders(cached);
      }
      return fetchPromise.then(
        (res) => res || new Response("Offline", { status: 503 }),
      );
    }),
  );
});
