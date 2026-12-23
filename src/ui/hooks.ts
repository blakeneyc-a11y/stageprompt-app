import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { LineProgress, Play } from '../core/types'
import { relearn, reworded } from '../core/practice'
import { getPlay, getProgress, listPlays, savePlay, saveProgress, audioKeys, getAudio, putAudio } from '../store/db'
import { getKeys, getSettings, settingsFor, subscribe } from '../store/settings'
import { createClient, VoiceError } from '../voice/elevenlabs'
import { createLineAudio, once, type LineAudio } from '../voice/lineaudio'

export const useSettings = () => useSyncExternalStore(subscribe, getSettings)
export const useSettingsFor = (play: Pick<Play, 'madeWith'>) => { const s = useSettings(), m = play.madeWith; return useMemo(() => settingsFor({ madeWith: m }, s), [s, m]) }
export const useKeys = () => useSyncExternalStore(subscribe, getKeys)

let spent = () => {}
/** Told each time something that costs credits has been asked for. */
export const whenSpent = (f: () => void) => { spent = f }

/** One client per key, shared by every page, so clips under way are never asked for twice. */
let shared: { key: string; client: ReturnType<typeof createClient>; audio: ReturnType<typeof createLineAudio> } | undefined
/** Calls out that cost credits. Loading the page afresh would lose what they bring back. */
let out = 0
export const paying = () => out > 0
const paid = <T,>(call: Promise<T>) => { out++; return call.finally(() => { out--; spent() }) }
export function voiceKit() {
  const key = getKeys().elevenlabs
  if (!key) return undefined
  if (shared?.key !== key) {
    const made = createClient(key)
    const client = { ...made, tts: (r: Parameters<typeof made.tts>[0]) => paid(made.tts(r)), transcribe: (...a: Parameters<typeof made.transcribe>) => paid(made.transcribe(...a)) }
    shared = { key, client, audio: createLineAudio(client, { getAudio, putAudio, audioKeys }) }
  }
  return shared
}
/** Without a key, lines saved here earlier (or brought over from another device) still play in their own voices. */
const savedAudio: Pick<LineAudio, 'ensure' | 'prefetch' | 'saved'> = {
  saved: async p => { const have = await getAudio(p.key); return have && once(p, have) },
  prefetch: async () => {},
  async ensure(p) {
    const have = await getAudio(p.key).catch(() => undefined)
    if (have) return once(p, have)
    throw new VoiceError('bad-key', 'Not every line is saved on this device, and making new ones needs your ElevenLabs key.')
  },
}
export const lineAudio = () => voiceKit()?.audio ?? savedAudio

/** Pages showing a play, so a change made by one (or by casting in the background) reaches the others. */
const open = new Set<(p: Play) => void>()
/** One change at a time: two that overlapped would each save over the other. */
let saving: Promise<unknown> = Promise.resolve()

export type Loaded = { play: Play; progress: Map<string, LineProgress> }
export function usePlay(id: string) {
  const [data, setData] = useState<Loaded | null | undefined>()
  const load = useCallback(async () => {
    // The play last, so a change saved while this was loading isn't missed.
    const progress = await getProgress(id), play = await getPlay(id)
    setData(play ? { play, progress } : null)
  }, [id])
  useEffect(() => { load().catch(() => setData(null)) }, [load])
  useEffect(() => {
    const f = (play: Play) => { if (play.id === id) setData(d => (d ? { ...d, play } : d)) }
    open.add(f)
    return () => { open.delete(f) }
  }, [id])
  const update = useCallback((change: (p: Play) => Play) => {
    const job = saving.catch(() => {}).then(async () => {
      const fresh = await getPlay(id)
      if (!fresh) return
      const next = { ...change(fresh), updatedAt: Date.now() }
      await savePlay(next)
      for (const f of [...open]) f(next)
      const changed = reworded(fresh, next)
      if (!changed.size) return
      const progress = await getProgress(id), again = [...changed].flatMap(l => { const p = progress.get(l); return p ? [relearn(p)] : [] })
      if (!again.length) return
      await saveProgress(id, again)
      for (const p of again) progress.set(p.lineId, p)
      setData(d => (d ? { ...d, progress } : d))
    })
    saving = job
    return job
  }, [id])
  return { data, update }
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
/** Choosing how the voices sound goes for every play, the ones that came with their voices included. Without a key those are the only voices there are, so they stay. */
export async function forgetMadeWith() {
  if (!getKeys().elevenlabs) return
  for (const p of await listPlays()) if (p.madeWith) await savePlay({ ...p, madeWith: undefined })
}
/** Fetched the first time it's needed, which fails offline, or when a new version has gone out since the app was opened. */
export const importer = () => import('../importer').catch(() => { throw new Error('Part of the app didn’t load. Check your connection, then close OffBook completely and open it again.') })
export const go = (path: string, replace = false) => { if (replace) location.replace(`#/${path}`); else location.hash = `/${path}` }
/** Back to wherever they came from, or home when this page was the first one opened. */
let moved = false
if (typeof addEventListener !== 'undefined') addEventListener('hashchange', () => { moved = true })
export const goBack = () => { if (moved) history.back(); else go('') }

export function useRoute(): Route {
  const hash = useSyncExternalStore(f => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, () => location.hash)
  return useMemo(() => readRoute(hash), [hash])
}
/** Where a list had been scrolled to when a run was started from it, for when they come back. */
const scrolled = new Map<string, number>()
export function useKeepScroll(key: string) {
  useLayoutEffect(() => {
    const y = scrolled.get(key)
    scrolled.delete(key)
    if (y) scrollTo(0, y)
    return () => { if (readRoute(location.hash).page === 'stage') scrolled.set(key, scrollY) }
  }, [key])
}
export const playPath = (id: string, rest = '') => `play/${encodeURIComponent(id)}${rest ? `/${rest}` : ''}`

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
export function ago(t: number): string {
  const d = (Date.now() - t) / 60000
  return d < 2 ? 'just now' : d < 60 ? `${Math.round(d)} minutes ago` : d < 36 * 60 ? plural(Math.round(d / 60), 'hour') + ' ago' : plural(Math.round(d / 1440), 'day') + ' ago'
}

/** Keeps the screen on, so a phone doesn't lock in the middle of something. */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | undefined, gone = false
    const get = () => navigator.wakeLock.request('screen').then(l => { if (gone) void l.release(); else lock = l }, () => {})
    void get()
    const again = () => { if (!document.hidden) void get() }
    document.addEventListener('visibilitychange', again)
    return () => { gone = true; document.removeEventListener('visibilitychange', again); void lock?.release() }
  }, [on])
}
