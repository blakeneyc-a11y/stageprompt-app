// Keeps the app itself on the device so rehearsals work without signal. Never touches scripts, keys or voice traffic.
const CACHE = 'offbook-app-3'
// The page and what it needs to open are fetched now, so it works without signal from the first visit on.
const stock = async () => {
  const cache = await caches.open(CACHE), page = await fetch('/', { cache: 'no-cache' })
  if (!page.ok) return
  const html = await page.clone().text()
  await cache.put('/', page)
  await cache.addAll([...new Set(html.match(/\/assets\/[\w.-]+/g) || [])])
}
addEventListener('install', e => { skipWaiting(); e.waitUntil(stock().catch(() => {})) })
addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k); await clients.claim() })()))
addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/el/')) return
  // Built files have their contents in their names, so a copy never goes stale. The page itself is always asked for first.
  const fixed = u.pathname.startsWith('/assets/')
  e.respondWith((async () => {
    const cache = await caches.open(CACHE)
    if (fixed) { const hit = await cache.match(e.request); if (hit) return hit }
    try {
      const r = await fetch(e.request)
      if (r.ok) await cache.put(e.request.mode === 'navigate' ? '/' : e.request, r.clone()).catch(() => {})
      return r
    } catch (err) {
      const hit = await cache.match(e.request.mode === 'navigate' ? '/' : e.request)
      if (hit) return hit
      throw err
    }
  })())
})
