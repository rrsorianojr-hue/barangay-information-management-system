// Cache only deliberately public resources and explicitly provisioned field shells.
const PUBLIC = 'bims-public-v11';
const FIELD = 'bims-field-v11';
const START = '/bims-start';
const ASSETS = [
 '/css/style.css','/js/main.js','/js/offline-sync.js','/icon.svg',
 '/field-assets/bootstrap.min.css',
 '/field-assets/bootstrap.bundle.min.js',
 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css',
 '/field-assets/html5-qrcode.min.js'
].map(s=>new URL(s,self.location.origin).href);

async function refreshStart() {
 const response=await fetch(START,{credentials:'omit',cache:'no-store'});
 if(!response.ok || response.redirected || response.headers.get('X-BIMS-Start')!=='1') throw Error('Unavailable');
 await (await caches.open(PUBLIC)).put(START,response);
}
self.addEventListener('install',e=>e.waitUntil(refreshStart().then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const k of await caches.keys()) if(/^bims-offline-v\d+$/.test(k)) await caches.delete(k);
 await self.clients.claim();
})()));

async function openPage(request,field) {
 const cached=field && await (await caches.open(FIELD)).match(new URL(request.url).pathname);
 if(cached && !self.navigator.onLine) return cached;
 const live=fetch(request).then(r=>{
   if(r.headers.get('X-BIMS-Page')==='1'||r.redirected||r.status===401||r.status===403) return r;
   return null;
 }).catch(()=>null);
 const answer=await Promise.race([live,new Promise(resolve=>setTimeout(resolve,850))]);
 if(answer) return answer;
 if(cached) return cached;
 return (await (await caches.open(PUBLIC)).match(START)) || await live || Response.error();
}
self.addEventListener('fetch',e=>{
 const req=e.request, url=new URL(req.url), same=url.origin===self.location.origin;
 if(same && req.method==='POST' && ['/logout','/login'].includes(url.pathname))
   e.waitUntil(caches.delete(FIELD));
 if(req.method!=='GET') return;
 if(ASSETS.includes(url.href)){
   const update=caches.open(PUBLIC).then(async cache=>{
     const res=await fetch(req);
     if(!res.redirected && (res.type==='opaque'||(res.ok && !/text\/html/i.test(res.headers.get('content-type')))))
       await cache.put(req,res.clone());
     return res;
   });
   e.waitUntil(update.catch(()=>{}));
   e.respondWith(caches.open(PUBLIC).then(async cache=>await cache.match(req)||update));
   return;
 }
 if(!same || req.mode!=='navigate') return;
 const field=['/offline-app','/events/scan'].includes(url.pathname);
 if(!field && (!['/','/app'].includes(url.pathname) || url.search)) return;
 e.respondWith(openPage(req,field));
 if(!field) e.waitUntil(refreshStart().catch(()=>{}));
});
