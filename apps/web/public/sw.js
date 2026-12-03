/*
 * Team Expenses service worker: an offline app shell, nothing more.
 * - /api/* always goes to the network: entries, totals and files are never cached here.
 * - /_next/static/* files have hashed names, so they're cached the first time they load.
 * - Pages: network first; offline, the last copy of that page, or the offline page.
 * Bump VERSION to drop old caches.
 */
const VERSION = "v1";
const STATIC_CACHE = `tem-static-${VERSION}`;
const PAGE_CACHE = `tem-pages-${VERSION}`;
const OFFLINE_URL = "/offline";
const PRECACHE = [OFFLINE_URL, "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      await cache.addAll(PRECACHE);
      // Also keep the offline page's own CSS and scripts, so it renders styled with no connection.
      const res = await cache.match(OFFLINE_URL);
      const html = res ? await res.text() : "";
      const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s)]+/g) ?? [])];
      await Promise.all(assets.map((url) => cache.add(url).catch(() => undefined)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGE_CACHE]);
      for (const name of await caches.keys()) if (name.startsWith("tem-") && !keep.has(name)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // receipt files on R2, etc.
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(req));
    return;
  }
  if (req.mode === "navigate") {
    event.respondWith(pageNetworkFirst(req));
  }
});

async function cacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function pageNetworkFirst(req) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const res = await fetch(req);
    // Pages are the client app shell; data comes from /api, which is never stored.
    if (res.ok && res.type === "basic") cache.put(stripQuery(req.url), res.clone());
    return res;
  } catch {
    return (
      (await cache.match(stripQuery(req.url))) ??
      (await caches.match(OFFLINE_URL)) ??
      new Response("You're offline", { status: 503, headers: { "content-type": "text/plain" } })
    );
  }
}

function stripQuery(href) {
  const u = new URL(href);
  u.search = "";
  return u.toString();
}
