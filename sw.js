const CACHE = "rozalin-v1";

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c =>
        fetch("/")
          .then(res => { if (res.ok && !res.redirected) return c.put("/shell", res); })
          .catch(() => {})
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put("/shell", copy));
          }
          return res;
        })
        .catch(() => caches.match("/shell"))
    );
    return;
  }

  e.respondWith(fetch(req).catch(() => caches.match(req)));
});
