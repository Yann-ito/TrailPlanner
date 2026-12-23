/* Le site s'ouvre sans réseau : la dernière page reçue est gardée. Les cartes, elles, sont gérées par l'application. */
const SHELL = "trailplanner-1";
const FILES = ["./", "manifest.webmanifest", "icons/180.png", "icons/192.png", "icons/512.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((l) => Promise.all(l.filter((k) => k.startsWith("trailplanner-") && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  const page = e.request.mode === "navigate";
  if (page && !/\/(index\.html)?$/.test(url.pathname)) return;
  const key = page ? "./" : e.request;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const old = await cache.match(key);
    const net = fetch(e.request).then((r) => { if (r.ok) cache.put(key, r.clone()); return r; });
    if (!old) return net;
    net.catch(() => {});
    // réseau lent en montagne : au bout de 2,5 s on ouvre la page gardée, la nouvelle servira la fois suivante
    return Promise.race([net.catch(() => old), new Promise((ok) => setTimeout(() => ok(old), page ? 2500 : 0))]);
  })());
});
