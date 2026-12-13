const V="v3",SHELL=["/","/index.html","/manifest.webmanifest","/icon-192.png","/icon-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
/* Network first, so students always get the newest version; the cache is only the fallback when offline */
self.addEventListener("fetch",e=>{const r=e.request;if(r.method!=="GET"||new URL(r.url).origin!==location.origin)return;
e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(V).then(c=>c.put(r,cp));return res}).catch(()=>caches.match(r).then(m=>m||caches.match("/index.html"))))});

/* ---- Web Push: shows the alert in the phone's notification bar even when the site is closed ---- */
self.addEventListener("push",e=>{
let p={};try{p=e.data?e.data.json():{}}catch(_){p={t:"CompEng Y1 Hub",b:e.data?e.data.text():""}}
e.waitUntil((async()=>{
const cs=await self.clients.matchAll({type:"window",includeUncontrolled:true});
/* If the student is looking at the hub right now, don't show a system alert; just ask the page to refresh */
if(cs.some(c=>c.visibilityState==="visible"&&c.focused)){cs.forEach(c=>c.postMessage({poll:1}));return}
await self.registration.showNotification(p.t||"CompEng Y1 Hub",{body:p.b||"",icon:"/icon-192.png",badge:"/icon-192.png",
tag:p.id||undefined,data:{g:p.g||"home",p:p.p||""},vibrate:[120,60,120]})})())});

self.addEventListener("pushsubscriptionchange",e=>{e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(cs=>cs.forEach(c=>c.postMessage({resub:1}))))});

self.addEventListener("notificationclick",e=>{e.notification.close();const d=e.notification.data||{};e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(cs=>{const c=cs[0];if(c){c.postMessage({nf:d});return c.focus()}return self.clients.openWindow("/?go="+encodeURIComponent(d.g||"home")+(d.p?"&p="+encodeURIComponent(d.p):""))}))});
