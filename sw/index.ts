declare const self: ServiceWorkerGlobalScope;
declare const VERSION: string;

const SHELL = `shell-${VERSION}`;
const SHARED = 'shared';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.add('/'))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== SHELL && name !== SHARED) await caches.delete(name);
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (request.method === 'POST' && url.pathname === '/share') event.respondWith(receive(request));
  else if (request.method !== 'GET') return;
  else if (request.mode === 'navigate' && url.pathname === '/') event.respondWith(page(request));
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(request));
});

/** The phone's share menu posts files here; the page picks them up from the cache. */
async function receive(request: Request): Promise<Response> {
  const form = await request.formData();
  const cache = await caches.open(SHARED);
  let i = 0;
  for (const file of form.getAll('files')) {
    if (typeof file === 'string') continue;
    const headers = { 'Content-Type': file.type, 'X-Name': encodeURIComponent(file.name) };
    await cache.put(`/shared/${Date.now()}-${i++}`, new Response(file, { headers }));
  }
  return Response.redirect('/?shared', 303);
}

/** The newest page when online, the last one seen when not. */
async function page(request: Request): Promise<Response> {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put('/', res.clone());
    return res;
  } catch (error) {
    const kept = await cache.match('/');
    if (kept) return kept;
    throw error;
  }
}

/** Built files carry a hash in their name, so a kept copy is never out of date. */
async function asset(request: Request): Promise<Response> {
  const cache = await caches.open(SHELL);
  const kept = await cache.match(request);
  if (kept) return kept;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}
export {};
