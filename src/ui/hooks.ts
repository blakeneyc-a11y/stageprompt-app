import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { LineProgress, Play } from '../core/types'
import { getPlay, getProgress, savePlay, audioKeys, getAudio, putAudio } from '../store/db'
import { getKeys, getSettings, subscribe } from '../store/settings'
import { createClient } from '../voice/elevenlabs'
import { createLineAudio } from '../voice/lineaudio'

export const useSettings = () => useSyncExternalStore(subscribe, getSettings)
export const useKeys = () => useSyncExternalStore(subscribe, getKeys)

/** One client per key, shared by every page, so clips under way are never asked for twice. */
let shared: { key: string; client: ReturnType<typeof createClient>; audio: ReturnType<typeof createLineAudio> } | undefined
export function voiceKit() {
  const key = getKeys().elevenlabs
  if (!key) return undefined
  if (shared?.key !== key) {
    const client = createClient(key)
    shared = { key, client, audio: createLineAudio(client, { getAudio, putAudio, audioKeys }) }
  }
  return shared
}

export type Loaded = { play: Play; progress: Map<string, LineProgress> }
export function usePlay(id: string) {
  const [data, setData] = useState<Loaded | null | undefined>()
  const load = useCallback(async () => {
    const play = await getPlay(id)
    setData(play ? { play, progress: await getProgress(id) } : null)
  }, [id])
  useEffect(() => { load().catch(() => setData(null)) }, [load])
  const update = useCallback(async (change: (p: Play) => Play) => {
    // Read again first: a background job (casting) may have saved since this page loaded.
    const fresh = await getPlay(id)
    if (!fresh) return
    const next = { ...change(fresh), updatedAt: Date.now() }
    await savePlay(next)
    setData(d => (d ? { ...d, play: next } : d))
  }, [id])
  return { data, update, reload: load }
}

export type Route = { page: 'home' } | { page: 'add' } | { page: 'settings' } | { page: 'play'; id: string; tab: string } | { page: 'scene'; id: string; scene: string } | { page: 'stage'; id: string }
export function readRoute(hash: string): Route {
  const [a, id, b, c] = hash.replace(/^#\/?/, '').split('/').map(s => { try { return decodeURIComponent(s) } catch { return '' } })
  if (a === 'add') return { page: 'add' }
  if (a === 'settings') return { page: 'settings' }
  if (a === 'play' && id && b === 'scene' && c) return { page: 'scene', id, scene: c }
  if (a === 'play' && id && b === 'stage') return { page: 'stage', id }
  if (a === 'play' && id) return { page: 'play', id, tab: b || 'sections' }
  return { page: 'home' }
}
export const go = (path: string, replace = false) => { if (replace) location.replace(`#/${path}`); else location.hash = `/${path}` }
export function useRoute(): Route {
  const hash = useSyncExternalStore(f => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, () => location.hash)
  return useMemo(() => readRoute(hash), [hash])
}
export const playPath = (id: string, rest = '') => `play/${encodeURIComponent(id)}${rest ? `/${rest}` : ''}`

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
export function ago(t: number): string {
  const d = (Date.now() - t) / 60000
  return d < 2 ? 'just now' : d < 60 ? `${Math.round(d)} minutes ago` : d < 36 * 60 ? plural(Math.round(d / 60), 'hour') + ' ago' : plural(Math.round(d / 1440), 'day') + ' ago'
}
