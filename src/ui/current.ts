/** An app opened from the Home Screen can sit in the background for days. This moves it on to the newest version. */
import { paying, readRoute } from './hooks'

const page = () => readRoute(location.hash).page
/** Pages where nothing half-done is lost by loading afresh. */
const CALM = ['home', 'play', 'scene']
const script = (html: string) => /src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1]

export function keepCurrent(reload = () => location.reload()) {
  let old = false, was = page()
  const look = async () => {
    if (document.hidden || old) return
    try {
      const now = script(await (await fetch('/', { cache: 'no-cache' })).text())
      old = !!now && !document.querySelector(`script[src="${now}"]`)
    } catch { /* no signal: next time */ }
  }
  if (import.meta.env.DEV) return
  document.addEventListener('visibilitychange', () => void look())
  // Between two pages, never under someone's hands.
  addEventListener('hashchange', () => { const from = was; was = page(); if (old && !paying() && CALM.includes(from) && CALM.includes(was)) reload() })
}
