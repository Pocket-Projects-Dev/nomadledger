/* NomadLedger service worker — makes the app open and work with no network. */
const VERSION = "nl-v3";
// Friends' pages saved for no-signal moments. Kept across app updates; each page is replaced on every visit.
const GUEST = "nl-guest";
const SHELL = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];
const MAX_ENTRIES = 300;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => undefined)))).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== GUEST).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_ENTRIES) await Promise.all(keys.slice(0, keys.length - MAX_ENTRIES).map((k) => cache.delete(k)));
}

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Data and auth always go to the network; the app's own outbox handles offline writes.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;

  // A friend's trip page: always fresh when there's signal, the last copy they opened when there isn't.
  if (url.pathname.startsWith("/g/")) {
    if (req.mode !== "navigate") return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(GUEST);
        try {
          const res = await Promise.race([fetch(req), timeout(8000)]);
          if (res && res.ok) { await cache.put(req.url, res.clone()); void trim(cache); }
          return res;
        } catch {
          return (await cache.match(req.url, { ignoreVary: true }))
            || (await cache.match(req.url, { ignoreSearch: true, ignoreVary: true }))
            || new Response("<h1>No signal</h1><p>Open this link once with a connection to keep a copy on your phone.</p>", { status: 503, headers: { "content-type": "text/html" } });
        }
      })(),
    );
    return;
  }

  // Page loads: network first (fresh app after a deploy), cached shell when offline or slow.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(VERSION);
        try {
          const res = await Promise.race([fetch(req), timeout(4000)]);
          if (res && res.ok && url.pathname === "/") await cache.put("/", res.clone());
          return res;
        } catch {
          return (await cache.match("/")) || new Response("<h1>Offline</h1><p>Open NomadLedger once with a connection to use it offline.</p>", { headers: { "content-type": "text/html" } });
        }
      })(),
    );
    return;
  }

  // Build assets have content hashes in their names: cache forever.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(VERSION);
        const hit = (await cache.match(req)) || (await caches.match(req));
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) { await cache.put(req, res.clone()); void trim(cache); }
        return res;
      })(),
    );
    return;
  }

  // Everything else (icons, manifest): serve cached, refresh in the background.
  event.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(req);
      const network = fetch(req).then((res) => { if (res.ok) void cache.put(req, res.clone()); return res; }).catch(() => undefined);
      return hit || (await network) || new Response("", { status: 504 });
    })(),
  );
});
