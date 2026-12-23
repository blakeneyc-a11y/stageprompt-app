/** What is left on the ElevenLabs account, kept fresh while anything on screen shows it. */
import { useEffect, useSyncExternalStore } from 'react'
import { getKeys } from '../store/settings'
import type { Credits } from '../voice/elevenlabs'
import { useKeys, voiceKit, whenSpent } from './hooks'
import { Bar } from './kit'

/** 'hidden': the key works but isn't allowed to say. */
type Left = { key: string; at: number; credits?: Credits | 'hidden' }
const KEEP = 'offbook.credits', FRESH = 60_000
const tail = () => getKeys().elevenlabs.slice(-6)
const read = (): Left => { try { const v = JSON.parse(localStorage.getItem(KEEP) ?? 'null'); if (typeof v?.at === 'number' && typeof v.key === 'string' && (v.credits === 'hidden' || typeof v.credits?.left === 'number')) return v } catch { /* ask again */ } return { key: '', at: 0 } }
let now: Left | undefined, asking = false, later: ReturnType<typeof setTimeout> | undefined
const watchers = new Set<() => void>()
const get = () => (now ??= read())

async function ask() {
  const kit = voiceKit(), key = tail()
  if (!kit || asking) return
  asking = true
  try {
    const credits = await kit.client.credits()
    now = { key, at: Date.now(), credits }
    try { localStorage.setItem(KEEP, JSON.stringify(now)) } catch { /* asked for again next time */ }
    for (const f of [...watchers]) f()
  } catch { /* offline, or the key is wrong: what was known stays, and Settings says why */ } finally { asking = false }
  // They changed the key while this was being asked.
  if (tail() && tail() !== key) void ask()
}
whenSpent(() => {
  get().at = 0
  clearTimeout(later)
  // Their count catches up a moment after the clip arrives. One question for a run of lines.
  if (watchers.size) later = setTimeout(() => void ask(), 4000)
})

export function useCredits(): Credits | 'hidden' | undefined {
  const { elevenlabs } = useKeys()
  const v = useSyncExternalStore(f => { watchers.add(f); return () => { watchers.delete(f) } }, get)
  useEffect(() => {
    if (!elevenlabs) return
    // 'hidden' is always asked again: they may have just been to change the key.
    const look = () => { if (!document.hidden && (get().key !== tail() || get().credits === 'hidden' || Date.now() - get().at > FRESH)) void ask() }
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [elevenlabs])
  return elevenlabs && v.key === elevenlabs.slice(-6) ? v.credits : undefined
}

export const n = (x: number) => x.toLocaleString('en')
const day = (ms: number) => new Date(ms).toLocaleDateString('en', { day: 'numeric', month: 'long' })

/** "41,200 of 75,000 ElevenLabs credits left", with a bar. Nothing at all without a key. */
export function CreditsLeft({ quiet }: { /** Leave it out when the key can't say. */ quiet?: boolean }) {
  const c = useCredits()
  if (!c) return null
  if (c === 'hidden') return quiet ? null : (
    <p className="credits small">To see how many ElevenLabs credits you have left, edit your key on <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer">elevenlabs.io</a>, allow <b>User (read)</b>, then come back.</p>
  )
  const low = c.left < c.limit * .1
  return (
    <div className={`credits ${low ? 'low' : ''}`}>
      <p><b>{n(c.left)}</b> of {n(c.limit)} ElevenLabs credits left{c.resetsAt ? <span>. Refills on {day(c.resetsAt)}</span> : ''}.</p>
      <Bar pct={100 * c.left / Math.max(1, c.limit)} label="ElevenLabs credits left" />
    </div>
  )
}
