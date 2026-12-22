const C='fhw|ff-league-the-hub_woodworker|1797957483040';
const FILES=["./","hub.enc","manifest.json","lib/three-188.min.js","lib/fonts/barlow-condensed-latin-600-normal.woff2","lib/fonts/barlow-condensed-latin-700-normal.woff2","lib/fonts/barlow-condensed-latin-800-normal.woff2","lib/fonts/inter-latin-400-normal.woff2","lib/fonts/inter-latin-500-normal.woff2","lib/fonts/inter-latin-600-normal.woff2","lib/fonts/inter-latin-700-normal.woff2","apple-touch-icon.png","icon-192.png","icon-512.png","icon-maskable-512.png"];
// on install, keep a copy of every file the app needs, so the next open works with no signal
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>Promise.all(FILES.map(f=>{const u=new URL(f,self.registration.scope).href;return fetch(u,{cache:'no-store'}).then(r=>{if(r.ok)return c.put(u,r)}).catch(()=>{})}))))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith(C.slice(0,C.lastIndexOf('|')+1))&&k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
const mine=u=>{const s=new URL(self.registration.scope),x=new URL(u);if(x.origin!==s.origin)return /fonts\.(googleapis|gstatic)\.com$/.test(x.hostname);const r=x.pathname.slice(s.pathname.length);return x.pathname.startsWith(s.pathname)&&(!r.includes('/')||r.startsWith('lib/'))};
self.addEventListener('fetch',e=>{const q=e.request;if(q.method!=='GET'||!mine(q.url))return;
 const key=q.url.split('#')[0].split('?')[0];
 e.respondWith((async()=>{const c=await caches.open(C);
  const net=fetch(q.url,{cache:'no-store',mode:q.mode==='navigate'?'same-origin':q.mode==='no-cors'?'no-cors':'cors',credentials:'same-origin'}).then(r=>{if(r.ok||r.type==='opaque')c.put(key,r.clone());return r});
  const old=await c.match(key);
  if(!old)return net;
  return Promise.race([net,new Promise(res=>setTimeout(()=>res(old),4000))]).catch(()=>old)})())});
