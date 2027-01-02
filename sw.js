// Keeps the app working without internet. Data goes to Supabase directly (never cached here).
const VERSION = 'cgpos2-v38';
const SHELL = ['./', 'index.html', 'css/app.css', 'manifest.json', 'vendor/supabase.js', 'vendor/qrcode.js', 'join.html', 'feedback.html', 'order.html', 'book.html', 'rooms.html', 'demo.html', 'vendor/jspdf.umd.min.js',
  'img/logo.jpg', 'img/logo-print.jpg', 'img/bailey.jpg', 'img/logo-hd.jpg', 'img/bailey-hd.jpg', 'img/icon-192.png', 'img/icon-512.png',
  'js/app.js', 'js/config.js', 'js/util.js', 'js/db.js', 'js/store.js', 'js/sync.js', 'js/model.js', 'js/seed.js', 'js/ui.js', 'js/print.js', 'js/send.js', 'js/pdfkit.js', 'js/season.js', 'js/face.js', 'js/views/checks.js', 'js/views/portions.js', 'js/views/cscreen.js', 'js/views/deposits.js', 'js/demo.js',
  'js/views/setup.js', 'js/views/login.js', 'js/views/tables.js', 'js/views/order.js', 'js/views/pay.js', 'js/views/orders.js', 'js/views/kitchen.js', 'js/views/settings.js', 'js/views/rooms.js', 'js/views/docs.js', 'js/views/money.js', 'js/views/dash.js', 'js/views/stock.js', 'js/views/customers.js', 'js/views/importer.js', 'js/views/idcard.js', 'js/views/events.js', 'js/views/club.js', 'js/views/online.js', 'js/views/shifts.js', 'js/views/purchases.js', 'js/views/team.js', 'js/views/insights.js', 'js/views/backup.js', 'js/views/checklist.js'];

self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.hostname.endsWith('supabase.co')) return;
  if (u.origin !== location.origin && !u.hostname.includes('fonts.g')) return;
  // network first (so updates arrive quickly), cache when offline
  // same-site files skip the browser's 10-minute cache (a quick check with the server), so a new version shows at once
  const req = u.origin === location.origin ? new Request(r, { cache: 'no-cache' }) : r;
  e.respondWith(fetch(req).then(res => { if (res.ok) { const c = res.clone(); caches.open(VERSION).then(x => x.put(r, c)); } return res; })
    .catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || caches.match('index.html'))));
});
