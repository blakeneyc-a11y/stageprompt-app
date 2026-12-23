import { describe, expect, it } from 'vitest'
import source from '../public/sw.js?raw'

/** Runs the real worker file against a pretend browser. */
function worker(net: Record<string, string>) {
  const on: Record<string, (e: any) => void> = {}, store = new Map<string, string>()
  const path = (r: any) => new URL(typeof r === 'string' ? r : r.url, 'https://app.test').pathname
  let online = true, skipped = false, stalled = false
  const fetch = async (r: any) => { if (stalled) await new Promise(() => {}); if (!online || !(path(r) in net)) throw new TypeError('offline'); return new Response(net[path(r)]) }
  const cache = {
    put: async (r: any, res: Response) => { store.set(path(r), await res.text()) },
    match: async (r: any) => (store.has(path(r)) ? new Response(store.get(path(r))) : undefined),
    addAll: async (all: string[]) => { const got = await Promise.all(all.map(a => fetch(a))); for (const [i, r] of got.entries()) store.set(all[i], await r.text()) },
    keys: async () => [...store.keys()].map(k => ({ url: `https://app.test${k}` })),
    delete: async (r: any) => store.delete(path(r)),
  }
  new Function('addEventListener', 'caches', 'fetch', 'skipWaiting', 'clients', 'location', source)(
    (k: string, f: any) => { on[k] = f }, { open: async () => cache, keys: async () => [], delete: async () => true }, fetch, async () => { skipped = true }, { claim: async () => {} }, new URL('https://app.test/'))
  const ask = async (url: string, mode = 'cors') => {
    let out: Promise<Response> | undefined, after: Promise<unknown> | undefined
    on.fetch({ request: { url: `https://app.test${url}`, method: 'GET', mode }, respondWith: (p: Promise<Response>) => { out = p }, waitUntil: (p: Promise<unknown>) => { after = p } })
    const text = out && await (await out).text()
    if (!stalled) await after
    return text
  }
  return { on, ask, store, skipped: () => skipped, install: () => new Promise<void>((ok, no) => on.install({ waitUntil: (p: Promise<void>) => void p.then(ok, no) })), signal: (yes: boolean) => { online = yes }, stall: () => { stalled = true } }
}
const page = (n: string) => `<script type="module" src="/assets/index-${n}.js"></script><link href="/assets/index-${n}.css">`
const build = (n: string) => ({ '/': page(n), [`/assets/index-${n}.js`]: `app ${n}`, [`/assets/index-${n}.css`]: `look ${n}` })

describe('without signal', () => {
  it('opens after a single visit', async () => {
    const w = worker(build('Ab_1'))
    await w.install()
    w.signal(false)
    expect(await w.ask('/', 'navigate')).toBe(page('Ab_1'))
    expect(await w.ask('/assets/index-Ab_1.js')).toBe('app Ab_1')
    expect(await w.ask('/assets/index-Ab_1.css')).toBe('look Ab_1')
  })
  it('opens the copy it has when the signal is there but nothing gets through', async () => {
    const w = worker(build('1')); await w.install(); w.stall()
    expect(await w.ask('/', 'navigate')).toBe(page('1'))
  }, 6000)
  it('asks for the newest page first when there is signal, and keeps out of the voices’ way', async () => {
    const net: Record<string, string> = build('1'), w = worker(net)
    await w.install()
    Object.assign(net, build('2'))
    expect(await w.ask('/', 'navigate')).toBe(page('2'))
    expect(await w.ask('/el/v1/voices')).toBeUndefined()
  })
  it('has the whole of a new version before it lets go of the old one, however it hears of it', async () => {
    for (const mode of ['navigate', 'cors']) {
      const net: Record<string, string> = build('1'), w = worker(net)
      await w.install()
      net['/'] = page('2') // its files aren't reachable yet
      expect(await w.ask('/', mode)).toBe(page('2'))
      w.signal(false)
      expect(await w.ask('/', 'navigate')).toBe(page('1'))
      expect(await w.ask('/assets/index-1.js')).toBe('app 1')
      w.signal(true); Object.assign(net, build('2'))
      await w.ask('/', mode); w.signal(false)
      expect(await w.ask('/', 'navigate')).toBe(page('2'))
      expect(await w.ask('/assets/index-2.js')).toBe('app 2')
    }
  })
  it('doesn’t pile up old versions', async () => {
    const net: Record<string, string> = build('1'), w = worker(net)
    await w.install()
    await w.ask('/assets/font-a.woff2').catch(() => {}); w.store.set('/assets/pdf-x.mjs', 'reader')
    for (const n of ['2', '3']) { Object.assign(net, build(n)); await w.ask('/', 'navigate') }
    expect([...w.store.keys()].filter(k => k.endsWith('.js'))).toEqual(['/assets/index-2.js', '/assets/index-3.js'])
    expect(w.store.has('/assets/pdf-x.mjs')).toBe(true)
  })
  it('leaves the worker before in charge when it can’t fetch everything', async () => {
    const w = worker({ '/': page('9') })
    await expect(w.install()).rejects.toThrow()
    expect(w.skipped()).toBe(false)
    expect(w.store.size).toBe(0)
  })
})
