/* JLPT Daily v2 - Service Worker (http/https 에서만 등록, GitHub Pages 서브경로 대응: 모든 경로 상대)
 * 캐시 이름 = jlptd-<데이터 버전>  → build.py 를 다시 돌리면 버전이 바뀌어 자동 갱신(skipWaiting + clients.claim)
 * 앱 셸: network-first + 오프라인 시 캐시 / 레벨 샤드(data/n1~n5 의 .js?v=버전): cache-first(버전이 URL에 포함)
 */
var VERSION = 'dev';
try { importScripts('./data/index.js'); VERSION = (self.JLPT_INDEX && self.JLPT_INDEX.version) || VERSION; } catch (e) { /* noop */ }
var CACHE = 'jlptd-v2-' + VERSION;
var SHELL = ['./', './index.html', './assets/css/main.css', './assets/js/engine.js', './assets/js/tts.js', './assets/js/main.js',
  './data/index.js', './manifest.webmanifest', './assets/icon.svg', './assets/icons/icon-192.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.indexOf('/__') >= 0) return;
  if (/\/data\/n[1-5]\/[^/]+\.js$/.test(url.pathname)) {
    e.respondWith(caches.open(CACHE).then(function (c) {
      return c.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (r) { if (r.ok) c.put(req, r.clone()); return r; });
      });
    }));
    return;
  }
  e.respondWith(fetch(req).then(function (r) {
    if (r.ok) { var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(req, cp); }); }
    return r;
  }).catch(function () { return caches.match(req, { ignoreSearch: true }); }));
});
