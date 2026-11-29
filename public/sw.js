// Skelly's service worker (#258): a return visit, or one on a weak connection, still draws.
// - The page and the data files: the network first, but if it hasn't answered in 3 s (or is
//   offline), the last copy. Every good answer replaces the copy.
// - Built scripts and styles (assets/, named by their content): the kept copy, else the network.
// - The map library (vendor/): the kept copy at once, refreshed in the background.
// - /api/*: never touched.
// Nothing is kept about the person; the caches hold only what any visitor downloads.
const VERSION = 'skelly-v1';
const WAIT_MS = 3000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
  await self.clients.claim();
})()));

const keep = async (req, res) => { if (res && res.ok && res.type !== 'opaque') (await caches.open(VERSION)).put(req, res.clone()); return res; };
const kept = async (req) => (await caches.open(VERSION)).match(req, { ignoreSearch: false });

async function networkFirst(req) {
  const net = fetch(req).then((res) => keep(req, res));
  const timer = new Promise((r) => setTimeout(r, WAIT_MS, null));
  try {
    const first = await Promise.race([net, timer]);
    if (first) return first;
    return (await kept(req)) ?? (await net); // slow: the copy if there is one, else keep waiting
  } catch {
    const copy = await kept(req);
    if (copy) return copy;
    throw new Error('offline and no copy');
  }
}
async function cacheFirst(req) { return (await kept(req)) ?? keep(req, await fetch(req)); }
async function staleWhileRevalidate(req, e) {
  const copy = await kept(req);
  const net = fetch(req).then((res) => keep(req, res)).catch(() => null);
  if (copy) { e.waitUntil(net); return copy; }
  return (await net) ?? Response.error();
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  const ours = url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
  const data = /\/data\/[^?]+\.json$/.test(url.pathname) && (ours || /\.github\.io$/.test(url.hostname));
  if (url.pathname.includes('/api/')) return;
  if (req.mode === 'navigate' && ours) e.respondWith(networkFirst(req));
  else if (data) e.respondWith(networkFirst(req));
  else if (ours && url.pathname.includes('/assets/')) e.respondWith(cacheFirst(req));
  else if (ours && url.pathname.includes('/vendor/')) e.respondWith(staleWhileRevalidate(req, e));
});
