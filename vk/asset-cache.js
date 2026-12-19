"use strict";

const scope = new URL(self.registration.scope);
const buildDirectory = new URL("Build/", scope);
const cacheName = "coin-time-build-assets:" + scope.pathname;
const lifetimeMs = 7 * 24 * 60 * 60 * 1000;
const expiresHeader = "x-coin-time-cache-expires";
let buildCache;

self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

function isFresh(response) {
  return response && Number(response.headers.get(expiresHeader)) > Date.now();
}

async function openBuildCache() {
  const cache = await caches.open(cacheName);
  for (const request of await cache.keys()) {
    if (!isFresh(await cache.match(request))) await cache.delete(request);
  }
  return cache;
}

async function loadAsset(request) {
  buildCache ??= openBuildCache().catch(() => undefined);
  let cache = await buildCache;
  if (cache) {
    try {
      const cached = await cache.match(request);
      if (isFresh(cached)) return { response: cached };
    } catch {
      cache = undefined;
    }
  }

  const response = await fetch(request);
  if (!cache || response.status !== 200) return { response };

  const copy = response.clone();
  const headers = new Headers(copy.headers);
  headers.set(expiresHeader, String(Date.now() + lifetimeMs));
  const write = cache.put(request, new Response(copy.body, { headers }));
  return { response, write };
}

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("Range") || !request.url.startsWith(buildDirectory.href)) return;
  if (!/^[a-f0-9]{32}\.[a-z.]+$/i.test(new URL(request.url).pathname.split("/").at(-1))) return;

  const asset = loadAsset(request);
  event.respondWith(asset.then(({ response }) => response));
  event.waitUntil(asset.then(({ write }) => write).catch(() => {}));
});
