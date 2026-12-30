// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

const root = new URL(self.registration.scope).pathname
const prefix = 'onf-energy-patrol-v1:' + encodeURIComponent(root) + ':'
const cacheName = prefix + build
const assets = files.map(file => root + file)
self.addEventListener('install', event => {
  // 只有带内容哈希的资源可直接复用 HTTP 缓存。
  const requests = assets.map(path => new Request(path, {
    cache: path.startsWith(root + 'assets/') ? 'force-cache' : 'no-cache',
    redirect: 'error'
  }))
  event.waitUntil(caches.open(cacheName).then(store => store.addAll(requests)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(k => k.startsWith(prefix) && k !== cacheName).map(k => caches.delete(k))
  )).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || req.headers.has('Authorization') || url.origin !== location.origin || (url.search && !(url.pathname === root && url.search === '?duty=5'))) return
  const path = url.pathname === root ? root + 'index.html' : url.pathname
  if (assets.includes(path)) {
    event.respondWith(caches.open(cacheName).then(store => store.match(path)).then(hit => hit || fetch(req)))
  }
})
