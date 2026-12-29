// Garde l'appli entière sur l'appareil pour qu'elle marche sans Internet. Aucun document ne passe par ici.
const NAME = 'docuscan-8a799a458524', FILES = ["./", "app.js", "backup.js", "export.js", "live.js", "ocr-core.js", "ocr-worker.js", "ocr.js", "pdf-read-worker.js", "pdf-read.js", "qr.js", "read.js", "scan.js", "store.js", "text.js", "ocr-fra.json", "font.woff2", "icon-180.png", "icon-192.png", "icon-512.png", "icon-mask.png", "manifest.webmanifest"];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('docuscan-') && n !== NAME).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(NAME).then(async c => await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true }) || fetch(e.request)));
});
