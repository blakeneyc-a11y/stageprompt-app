/** The one speaker and one microphone the whole app shares, and the rehearsal waiting to start. */
import type { Config } from '../stage/session'
import { getKeys, getSettings } from '../store/settings'
import { createListener, pickEngine, type Listener } from '../voice/listen'
import { createPlayer } from '../voice/player'
import { readRoute, voiceKit } from './hooks'

let interrupted: (() => void) | undefined, resumed: (() => void) | undefined
export const player = createPlayer({ onInterrupted: () => interrupted?.(), onResumed: () => resumed?.() })
export const whenInterrupted = (f?: () => void, back?: () => void) => { interrupted = f; resumed = back }

export type Booking = Config & { from: number; /** Started by a director: notes can be made along the way. */ directing?: boolean; /** Build only: the step to start on, for the session. */ step?: number; listener?: Listener; title: string; /** The page it was started from, to go back to. */ home?: string; /** Where to remember how far they got: see resume.ts. Left out for drills made up on the spot. */ place?: string }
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

/** They chose to type when the microphone wouldn't work. It holds until the page is closed, or they pick something in Settings. */
const TYPING = 'offbook.typing'
export const typingNow = () => { try { return !!sessionStorage.getItem(TYPING) } catch { return false } }
export const setTypingNow = (on: boolean) => { try { if (on) sessionStorage.setItem(TYPING, '1'); else sessionStorage.removeItem(TYPING) } catch { /* they'll be asked again */ } }

/** A key that may speak but not listen, by its last few characters. Found out when it was checked in Settings. */
const DEAF = 'offbook.deaf', tail = () => getKeys().elevenlabs.slice(-6)
export const deaf = () => { try { return !!tail() && localStorage.getItem(DEAF) === tail() } catch { return false } }
export const setDeaf = (on: boolean) => { try { if (on) localStorage.setItem(DEAF, tail()); else localStorage.removeItem(DEAF) } catch { /* it will show as trouble in the scene */ } }

/**
 * Must be called straight from a tap: phones only allow sound and the microphone to start there.
 * False when `still` says they had moved on by the time the microphone was allowed.
 */
export async function book(b: Request, typeInstead = false, still = () => true): Promise<boolean> {
  player.unlock()
  const engine = b.mode === 'listen' || typeInstead || typingNow() ? 'type' : pickEngine(getSettings(), !!getKeys().elevenlabs && !deaf())
  let listener: Listener | undefined
  if (engine !== 'type') {
    // iPhones mute the first microphone when a second one opens. The run that had it is over by now.
    shut(booking?.listener)
    listener = createListener({ engine, client: voiceKit()?.client, patience: getSettings().patience, onTaken: () => interrupted?.() })
    try { await listener.warmUp() } catch (e) { shut(listener); throw e }
  }
  if (!still()) { shut(listener); return false }
  const here = readRoute(location.hash).page === 'stage' ? booking?.home : location.hash.replace(/^#\/?/, '')
  put({ from: 0, ...b, listener, home: here })
  return true
}
