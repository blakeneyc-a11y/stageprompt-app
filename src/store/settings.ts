/** Settings and API keys, on this device only. Snapshots stay the same object until something changes. */
import { DEFAULT_SETTINGS, type Play, type Settings } from '../core/types'

export type Keys = { elevenlabs: string; anthropic: string }
const NO_KEYS: Keys = { elevenlabs: '', anthropic: '' }
const SETTINGS = 'offbook.settings', KEYS = 'offbook.keys'

const among = <T,>(v: unknown, ok: readonly T[], or: T) => ok.includes(v as T) ? v as T : or
const within = (v: unknown, lo: number, hi: number, or: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or

function cleanSettings(v: unknown): Settings {
  const s = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof Settings, unknown>>, d = DEFAULT_SETTINGS
  return {
    voiceModel: among(s.voiceModel, ['eleven_v4', 'eleven_v4_turbo'], d.voiceModel),
    acting: s.acting === 'plain' || s.acting === 'big' ? s.acting : d.acting,
    readDirections: typeof s.readDirections === 'boolean' ? s.readDirections : d.readDirections,
    speed: within(s.speed, .75, 1.5, d.speed),
    patience: within(s.patience, 300, 10000, d.patience),
    listenWith: among(s.listenWith, ['auto', 'elevenlabs', 'browser', 'type'], d.listenWith),
    strict: among(s.strict, ['word', 'sense'], d.strict),
  }
}
function cleanKeys(v: unknown): Keys {
  const k = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const text = (x: unknown) => typeof x === 'string' ? x.trim() : ''
  return { elevenlabs: text(k.elevenlabs), anthropic: text(k.anthropic) }
}

// Private browsing and full storage both throw; the app then simply forgets on reload.
const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null } }
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); return true } catch { return false } }

let settings: Settings | undefined, keys: Keys | undefined
const listeners = new Set<() => void>()
const tell = () => { for (const f of [...listeners]) f() }

export const getSettings = (): Settings => settings ??= cleanSettings(read(SETTINGS))
export const getKeys = (): Keys => keys ??= cleanKeys(read(KEYS))

/** Both return false when the browser would not save the change (it still applies until the page is closed). */
export function setSettings(change: Partial<Settings>): boolean {
  settings = cleanSettings({ ...getSettings(), ...change })
  const saved = write(SETTINGS, settings)
  tell()
  return saved
}
export function setKeys(change: Partial<Keys>): boolean {
  keys = cleanKeys({ ...NO_KEYS, ...getKeys(), ...change })
  const saved = write(KEYS, keys)
  tell()
  return saved
}

/** The settings for one play: one that came with its voices goes on using them, whatever the others use. */
export const settingsFor = (play: Pick<Play, 'madeWith'>, s = getSettings()): Settings => (play.madeWith ? { ...s, ...play.madeWith } : s)

/** For useSyncExternalStore(subscribe, getSettings) and (subscribe, getKeys). */
export function subscribe(f: () => void): () => void {
  if (!listeners.size && typeof window !== 'undefined') window.addEventListener('storage', onOtherTab)
  listeners.add(f)
  return () => {
    listeners.delete(f)
    if (!listeners.size && typeof window !== 'undefined') window.removeEventListener('storage', onOtherTab)
  }
}
function onOtherTab(e: StorageEvent) {
  if (e.key !== null && e.key !== SETTINGS && e.key !== KEYS) return
  if (e.key !== KEYS) settings = undefined
  if (e.key !== SETTINGS) keys = undefined
  tell()
}
