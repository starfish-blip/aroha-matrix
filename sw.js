/* StarMaps13 service worker — GitHub Pages root scope (/) */
const CACHE='starmaps13-v5';
const ASSETS=['/','/index.html','/toolkit.html','/checkin.html','/daily13.html','/tonight13.html','/soundlab.html','/journey.html','/about.html','/terms.html','/site.css','/favicon.svg','/manifest.webmanifest','/matrix.html','/chords.html','/density.html','/mineral.html','/maramataka.html','/handshake.html','/workstation.html','/onboarding.html','/icon-192.png','/icon-512.png',
  '/phonetic_emergent_wheels.html',
  '/chladni_emergent_stage.html',
  '/js/aroha-emergent-engine.js',
  '/js/aroha-mic-fft.js',
  '/js/aroha-midi-oxygen61.js',
  '/js/aroha-snapshot-store.js'
];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET')return;
 e.respondWith(caches.match(e.request).then(hit=>{
  const net=fetch(e.request).then(res=>{const copy=res.clone();caches.open(CACHE).then(c=>c.put(e.request,copy));return res;}).catch(()=>hit||caches.match('/toolkit.html'));
  return hit||net;
 }));
});
