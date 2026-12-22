/** The one speaker and one microphone the whole app shares, and the rehearsal waiting to start. */
import type { Config } from '../stage/session'
import { getKeys, getSettings } from '../store/settings'
import { createListener, pickEngine, type Listener } from '../voice/listen'
import { createPlayer } from '../voice/player'
import { voiceKit } from './hooks'

let interrupted: (() => void) | undefined
export const player = createPlayer({ onInterrupted: () => interrupted?.() })
export const whenInterrupted = (f?: () => void) => { interrupted = f }

export type Booking = Config & { /** Where the stage goes back to. */ from: number; listener?: Listener; title: string }
let booking: Booking | undefined
const watchers = new Set<() => void>()
const put = (b?: Booking) => { const old = booking; booking = b; old?.listener?.close(); for (const f of [...watchers]) f() }
export const getBooking = () => booking
export const watchBooking = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f) } }
export const clearBooking = () => put()

/** Must be called straight from a tap: phones only allow sound and the microphone to start there. */
export async function book(b: Omit<Booking, 'listener' | 'from'> & { from?: number }, typeInstead = false): Promise<void> {
  player.unlock()
  const engine = b.mode === 'listen' || typeInstead ? 'type' : pickEngine(getSettings(), !!getKeys().elevenlabs)
  let listener: Listener | undefined
  if (engine !== 'type') {
    listener = createListener({ engine, client: voiceKit()?.client, patience: getSettings().patience })
    try { await listener.warmUp() } catch (e) { listener.close(); throw e }
  }
  // Only now does the old one go: if the microphone was refused, the page they were on is still there.
  put({ from: 0, ...b, listener })
}
