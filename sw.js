/* WebCast V1.0 — 离线缓存
   仅缓存静态外壳；配置接口与媒体流一律走网络。
   视频的 Range 请求必须原样透传：iOS Safari 只接受 206 分段响应，
   若被 Service Worker 拦成 200 全量响应，页面里的 <video> 会直接播放失败。 */
const CACHE = 'webcast-shell-v3';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/styles.css',
  './js/defaults.js', './js/store.js', './js/config.js', './js/sniffer.js',
  './js/player.js', './js/app.js',
  './assets/icon-192.png', './assets/icon-180.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE)
    .then(function (c) { return c.addAll(SHELL); })
    .then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys()
    .then(function (keys) { return Promise.all(keys.filter(function (k) { return k !== CACHE; })
      .map(function (k) { return caches.delete(k); })); })
    .then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  let u;
  try { u = new URL(req.url); } catch (err) { return; }
  if (u.origin !== self.location.origin) return;
  if (u.pathname.indexOf('/v1/') === 0 || u.pathname === '/healthz') return;
  if (req.headers.has('range') || /\.(mp4|webm|m3u8|mpd)$/i.test(u.pathname)) return;

  // 静态资源走「网络优先 + 缓存兜底」：改完代码刷新即生效，离线时仍可用缓存
  e.respondWith(fetch(req).then(function (res) {
    if (res && res.status === 200 && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copy); });
    }
    return res;
  }).catch(function () {
    return caches.match(req).then(function (hit) {
      if (hit) return hit;
      if (req.mode === 'navigate') return caches.match('./index.html');
      return Response.error();
    });
  }));
});
