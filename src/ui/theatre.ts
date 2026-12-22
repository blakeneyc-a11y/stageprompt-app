/** The one speaker and one microphone the whole app shares, and the rehearsal waiting to start. */
import type { Config } from '../stage/session'
import { getKeys, getSettings } from '../store/settings'
import { createListener, pickEngine, type Listener } from '../voice/listen'
import { createPlayer } from '../voice/player'
import { readRoute, voiceKit } from './hooks'

let interrupted: (() => void) | undefined
export const player = createPlayer({ onInterrupted: () => interrupted?.() })
export const whenInterrupted = (f?: () => void) => { interrupted = f }

export type Booking = Config & { from: number; listener?: Listener; title: string; /** The page it was started from, to go back to. */ home?: string }
export type Request = Omit<Booking, 'listener' | 'from' | 'home'> & { from?: number }
let booking: Booking | undefined
const watchers = new Set<() => void>()
const closed = new WeakSet<Listener>()
/** Once only: closing also hands the phone's sound back to playback, which would deafen a newer microphone. */
const shut = (l?: Listener) => { if (l && !closed.has(l)) { closed.add(l); l.close() } }
const put = (b?: Booking) => { const old = booking; booking = b; shut(old?.listener); for (const f of [...watchers]) f() }
export const getBooking = () => booking
export const watchBooking = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f) } }
export const clearBooking = () => put()

/**
 * Must be called straight from a tap: phones only allow sound and the microphone to start there.
 * False when `still` says they had moved on by the time the microphone was allowed.
 */
export async function book(b: Request, typeInstead = false, still = () => true): Promise<boolean> {
  player.unlock()
  const engine = b.mode === 'listen' || typeInstead ? 'type' : pickEngine(getSettings(), !!getKeys().elevenlabs)
  let listener: Listener | undefined
  if (engine !== 'type') {
    // iPhones mute the first microphone when a second one opens. The run that had it is over by now.
    shut(booking?.listener)
    listener = createListener({ engine, client: voiceKit()?.client, patience: getSettings().patience })
    try { await listener.warmUp() } catch (e) { shut(listener); throw e }
  }
  if (!still()) { shut(listener); return false }
  const here = readRoute(location.hash).page === 'stage' ? booking?.home : location.hash.replace(/^#\/?/, '')
  put({ from: 0, ...b, listener, home: here })
  return true
}
