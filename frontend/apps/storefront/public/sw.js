const CACHE_VERSION = "selfx-storefront-v2";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const PAGE_CACHE = `${CACHE_VERSION}-pages`;

/**
 * HIGH-07: Never cache personalized, transactional, or token-bearing HTML navigations
 * (account, cart/checkout, order tracking) in the Service Worker cache.
 */
function isSensitiveNavigation(url) {
  const path = url.pathname.toLowerCase();
  if (
    /(?:^|\/)(?:account|cart|checkout|track|orders)(?:\/|$)/.test(path)
  ) {
    return true;
  }
  const params = url.searchParams;
  return (
    params.has("token") ||
    params.has("tracking_token") ||
    params.has("payment_order_id") ||
    params.has("order_id")
  );
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(STATIC_CACHE));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("selfx-storefront-") && !key.startsWith(CACHE_VERSION))
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API responses or auth/checkout endpoints
  if (url.pathname.startsWith("/api/")) return;

  // Cache-first for immutable hashed Next.js static chunks
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/store/_next/static/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          cache.put(req, fresh.clone());
        }
        return fresh;
      })(),
    );
    return;
  }

  // Network-first for HTML navigations with clean offline fallback (excluding sensitive routes)
  if (req.mode === "navigate") {
    const sensitive = isSensitiveNavigation(url);
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok && !sensitive) {
            const cc = (fresh.headers.get("Cache-Control") || "").toLowerCase();
            if (!cc.includes("no-store") && !cc.includes("private")) {
              const cache = await caches.open(PAGE_CACHE);
              cache.put(req, fresh.clone());
            }
          }
          return fresh;
        } catch {
          if (!sensitive) {
            const cached = await caches.match(req);
            if (cached) return cached;
          }
          return new Response(
            "<!doctype html><html lang='en'><head><meta charset='utf-8'/><meta name='viewport' content='width=device-width,initial-scale=1'/><title>Offline — SelfX Store</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center;background:#f8fafc;color:#0f172a}main{max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:24px;padding:32px}button{margin-top:16px;padding:10px 20px;border-radius:12px;border:0;background:#c84a0a;color:#fff;font-weight:600;cursor:pointer}</style></head><body><main><h1>You appear to be offline</h1><p>Reconnect to the internet to browse live store stock and place orders.</p><button onclick='location.reload()'>Retry</button></main></body></html>",
            { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
          );
        }
      })(),
    );
  }
});
