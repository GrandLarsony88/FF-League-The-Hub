// FH Collector: keeps the app on the phone so it opens with no signal. Only touches its own folder and its own saved copies.
// The page and hub.enc come fresh when there's signal (4 seconds, then the saved copy). Reader and font files are saved once per version.
const HOME = new URL('./', self.location).href, TAG = 'cardhub-' + (HOME.includes('/preview/') ? 'preview' : 'live') + '-', PAGE = TAG + 'page3', FILES = TAG + '0e7e7f9d3a';
const SHELL = ['./', 'hub.enc', 'manifest.json', 'icon-192.png'], FONTS = ['fonts/barlow-condensed-800.woff2', 'fonts/inter.woff2'];
self.addEventListener('install', e => e.waitUntil((async () => { await (await caches.open(PAGE)).addAll(SHELL.map(u => new Request(u, { cache:'reload' }))); await (await caches.open(FILES)).addAll(FONTS); await self.skipWaiting(); })()));
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith(TAG) && k !== PAGE && k !== FILES) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', e => { const u = new URL(e.request.url), path = u.href.split(/[?#]/)[0];
  if (e.request.method !== 'GET' || !path.startsWith(HOME) || (path.slice(HOME.length).startsWith('preview/'))) return;
  const rel = path.slice(HOME.length), fixed = /^(ocr|fonts)\//.test(rel);
  if (fixed) return e.respondWith((async () => { const c = await caches.open(FILES), hit = await c.match(path); if (hit) return hit; const r = await fetch(e.request); if (r.status === 200) e.waitUntil(c.put(path, r.clone()).catch(() => {})); return r; })());
  const key = rel === 'index.html' ? HOME : path, fresh = (async () => { const r = await fetch(e.request); if (r.status === 200) await (await caches.open(PAGE)).put(key, r.clone()).catch(() => {}); return r; })();
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith((async () => { const slow = new Promise(r => setTimeout(r, 4000)); const got = await Promise.race([fresh.catch(() => null), slow]); if (got) return got; return await (await caches.open(PAGE)).match(key) || fresh; })()); });
