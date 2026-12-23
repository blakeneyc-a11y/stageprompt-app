import { describe, expect, it } from 'vitest'
import source from '../public/sw.js?raw'

/** Runs the real worker file against a pretend browser. */
function worker(net: Record<string, string>) {
  const on: Record<string, (e: any) => void> = {}, store = new Map<string, string>()
  const path = (r: any) => new URL(typeof r === 'string' ? r : r.url, 'https://app.test').pathname
  const cache = {
    put: async (r: any, res: Response) => { store.set(path(r), await res.text()) },
    match: async (r: any) => (store.has(path(r)) ? new Response(store.get(path(r))) : undefined),
    addAll: async (all: string[]) => { for (const a of all) store.set(a, net[a]) },
  }
  let online = true
  const fetch = async (r: any) => { if (!online || !(path(r) in net)) throw new TypeError('offline'); return new Response(net[path(r)]) }
  new Function('addEventListener', 'caches', 'fetch', 'skipWaiting', 'clients', 'location', source)(
    (k: string, f: any) => { on[k] = f }, { open: async () => cache, keys: async () => [], delete: async () => true }, fetch, () => {}, { claim: async () => {} }, new URL('https://app.test/'))
  const ask = async (url: string, mode = 'cors') => { let out: Promise<Response> | undefined; on.fetch({ request: { url: `https://app.test${url}`, method: 'GET', mode }, respondWith: (p: Promise<Response>) => { out = p } }); return out ? (await out).text() : undefined }
  return { on, ask, install: () => new Promise<void>(ok => on.install({ waitUntil: (p: Promise<void>) => void p.then(ok) })), offline: () => { online = false } }
}
const PAGE = '<script type="module" src="/assets/index-Ab_1.js"></script><link href="/assets/index-x2.css">'

describe('without signal', () => {
  it('opens after a single visit', async () => {
    const w = worker({ '/': PAGE, '/assets/index-Ab_1.js': 'app', '/assets/index-x2.css': 'look' })
    await w.install()
    w.offline()
    expect(await w.ask('/', 'navigate')).toBe(PAGE)
    expect(await w.ask('/assets/index-Ab_1.js')).toBe('app')
    expect(await w.ask('/assets/index-x2.css')).toBe('look')
  })
  it('asks for the newest page first when there is signal, and keeps out of the voices’ way', async () => {
    const net: Record<string, string> = { '/': PAGE, '/assets/index-Ab_1.js': 'app', '/assets/index-x2.css': 'look' }, w = worker(net)
    await w.install()
    net['/'] = 'newer'
    expect(await w.ask('/', 'navigate')).toBe('newer')
    expect(await w.ask('/el/v1/voices')).toBeUndefined()
  })
})
