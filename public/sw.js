// Keeps the app itself on the device so rehearsals work without signal. Never touches scripts, keys or voice traffic.
const CACHE = 'offbook-app-4'
const parts = html => new Set(html.match(/\/assets\/[\w.-]+/g) || [])
// The page is only kept once everything it needs to open is here too. Until then the last complete version stays put,
// so a lost connection in the middle of an update can't leave a page that won't open.
const keep = async page => {
  const cache = await caches.open(CACHE), html = await page.clone().text(), was = await (await cache.match('/'))?.text()
  if (html === was) return
  const need = parts(html), old = parts(was || ''), missing = []
  if (!need.size) return
  for (const a of need) if (!(await cache.match(a))) missing.push(a)
  await cache.addAll(missing)
  await cache.put('/', page)
  // The version before is left for a tab that still has it open. The one before that goes. Fonts and the like are shared, so they stay.
  const older = parts(await (await cache.match('/before'))?.text() || '')
  for (const a of older) if (!need.has(a) && !old.has(a)) await cache.delete(a)
  if (was) await cache.put('/before', new Response(was))
}
// The first visit is enough to work without signal. If this fails the browser tries again another time, and the worker before carries on.
addEventListener('install', e => e.waitUntil((async () => {
  const page = await fetch('/', { cache: 'no-cache' })
  if (!page.ok) throw new Error('No page')
  await keep(page)
  await skipWaiting()
})()))
addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k); await clients.claim() })()))
addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/el/')) return
  // Built files have their contents in their names, so a copy never goes stale. The page itself is always asked for first.
  const fixed = u.pathname.startsWith('/assets/'), page = e.request.mode === 'navigate' || u.pathname === '/'
  const answer = (async () => {
    const cache = await caches.open(CACHE)
    if (fixed) { const hit = await cache.match(e.request); if (hit) return { r: hit } }
    const net = fetch(e.request).then(r => ({ r, copy: r.ok ? r.clone() : undefined }))
    try {
      // A signal that is there but lets nothing through never fails, it just hangs. After a moment the kept page will do; the new one is still put away if it comes.
      const slow = page && await cache.match('/')
      if (slow) return await Promise.race([net, new Promise(ok => setTimeout(() => ok({ r: slow, late: net }), 3000))])
      return await net
    } catch (err) {
      const hit = await cache.match(page ? '/' : e.request)
      if (hit) return { r: hit }
      throw err
    }
  })()
  e.respondWith(answer.then(a => a.r))
  e.waitUntil(answer.then(async a => { if (a.late) a = await a.late; if (a.copy) await (page ? keep(a.copy) : (await caches.open(CACHE)).put(e.request, a.copy)) }).catch(() => {}))
})
