/* Maildock Safe PWA Service Worker
 * Security Red Line:
 *   - ONLY caches static unauthenticated shell icons (/icon.svg, /manifest.webmanifest).
 *   - NEVER caches /api/* requests, HTML pages/documents, or any credentialed/cookie requests.
 *   - All non-allowlisted requests go strictly network-only without touching CacheStorage.
 */

const CACHE_NAME = "maildock-shell-v1";
const ALLOWED_SHELL_ASSETS = new Set(["/icon.svg", "/manifest.webmanifest"]);

async function cacheStaticShellAsset(cache, assetPath) {
  if (!ALLOWED_SHELL_ASSETS.has(assetPath)) return;
  try {
    const req = new Request(assetPath, { credentials: "omit" });
    const res = await fetch(req);
    if (res && res.ok && res.type === "basic" && !res.headers.has("set-cookie")) {
      await cache.put(assetPath, res.clone());
    }
  } catch {
    // Ignore transient install-time fetch failures
  }
}

function isCacheableShellRequest(request) {
  if (!request || request.method !== "GET") return false;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (url.origin !== self.location.origin) return false;
  if (url.search !== "") return false;
  if (url.pathname.startsWith("/api/")) return false;
  if (request.mode === "navigate" || request.destination === "document") return false;
  if (request.headers && (request.headers.has("cookie") || request.headers.has("authorization"))) {
    return false;
  }
  return ALLOWED_SHELL_ASSETS.has(url.pathname);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(Array.from(ALLOWED_SHELL_ASSETS).map((p) => cacheStaticShellAsset(cache, p)))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (!isCacheableShellRequest(event.request)) {
    // Strictly network-only: do not intercept or write anything to CacheStorage
    return;
  }

  const pathname = new URL(event.request.url).pathname;
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(pathname);
      if (cached) {
        return cached;
      }
      const networkRes = await fetch(new Request(pathname, { credentials: "omit" }));
      if (
        networkRes &&
        networkRes.ok &&
        networkRes.type === "basic" &&
        !networkRes.headers.has("set-cookie")
      ) {
        await cache.put(pathname, networkRes.clone());
      }
      return networkRes;
    })
  );
});
