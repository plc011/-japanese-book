// Service Worker：本地缓存优先（Cache-First），确保回国无网 / 无法访问 GitHub 时 0 延迟秒开
const CACHE_NAME = "jp-vocab-offline-v1";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.json",
  "./data/cat01.js",
  "./data/cat02.js",
  "./data/cat03.js",
  "./data/cat04.js",
  "./data/vocab.js",
  "./icons/icon-180.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 严格 Cache-First：命中本地缓存立刻返回，完全不等待外网响应
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;

      if (req.mode === "navigate") {
        return caches.match("./index.html").then((indexCached) => {
          if (indexCached) return indexCached;
          return fetch(req);
        });
      }

      return fetch(req).then((networkRes) => {
        if (networkRes && networkRes.ok && networkRes.type === "basic") {
          const clone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return networkRes;
      });
    })
  );
});
