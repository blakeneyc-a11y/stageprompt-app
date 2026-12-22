// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addPlay, maybe, nameOf, open, page, pause, press, say, see, until, wipe } from './ui-helpers'
import { getBooking } from '../src/ui/theatre'

/** A browser with its own recogniser. `next` is what the actor says each time it listens. */
const next: string[] = []
const on = new Set<Rec>()
let allow = true, asked = 0
let grant: (() => void) | undefined
class Rec {
  onresult: any; onend: any; onerror: any
  start() { on.add(this); const said = next.shift(); if (said) setTimeout(() => this.onresult?.({ results: [Object.assign([{ transcript: said }], { isFinal: true })] }), 2) }
  stop() { on.delete(this); setTimeout(() => this.onend?.(), 1) }
  abort() { on.delete(this) }
}
beforeEach(async () => {
  await wipe()
  next.length = asked = 0; on.clear(); allow = true; grant = undefined
  vi.stubGlobal('SpeechRecognition', Rec)
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => {
    asked++
    if (grant === undefined && !allow) throw Object.assign(new Error('no'), { name: 'NotAllowedError' })
    return { getTracks: () => [{ stop() {} }] }
  } } })
})
afterEach(async () => { await wipe(); vi.unstubAllGlobals(); Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined }) })

it('offers typing when the microphone is refused, and the run goes on', async () => {
  allow = false
  await addPlay()
  await press(/Scene One/i)
  await press('Start the scene')
  await see('I can’t hear you yet')
  await see(/The microphone is blocked/)
  await press('Try the microphone again')
  await see('I can’t hear you yet')
  await press('Type my lines instead')
  await say('It went over the side with the oars')
  await press('Leave the scene')
  await see(/3 lines of yours/)
  expect(getBooking()).toBeUndefined()
  // It doesn't ask again, until they say otherwise in Settings.
  asked = 0
  await press(/^(Start the scene|Start over)$/)
  await until(() => document.querySelector('.typing input'))
  expect(asked).toBe(0)
  await open('#/settings')
  const listening = () => [...document.querySelectorAll('[aria-label="How your lines are heard"] [aria-checked=true]')].map(nameOf).join()
  expect(listening()).toBe('I’ll type')
  await press('Automatic')
  expect(listening()).toBe('Automatic')
})
it('listens, moves on, and lets go of the microphone on leaving', async () => {
  await addPlay()
  await press(/Scene One/i)
  next.push('It went over the side with the oars')
  await press('Start the scene')
  await until(() => maybe('I’ve finished') && !maybe('I’ve finished')!.hasAttribute('disabled') && page().includes('It went over the side with the oars'))
  await pause(30)
  await press('I’ve finished')
  await until(() => /Your last line was word perfect/.test(page()))
  await until(() => on.size > 0)
  await press('Leave the scene')
  expect(on.size).toBe(0)
  expect(getBooking()).toBeUndefined()
})
it('stays put when they left while the microphone was being asked about', async () => {
  await addPlay()
  await press(/Scene One/i)
  let ok!: () => void
  const wait = new Promise<void>(r => { ok = r })
  ;(navigator.mediaDevices as any).getUserMedia = async () => { await wait; return { getTracks: () => [{ stop() {} }] } }
  await press('Start the scene')
  await press('Back to sections')
  ok()
  await pause(20)
  expect(document.querySelector('.sections')).toBeTruthy()
  expect(getBooking()).toBeUndefined()
})
it('pauses when the phone is put away, and picks up from the same line', async () => {
  await addPlay()
  await press(/Scene One/i)
  await press('Start the scene')
  await until(() => maybe('I’ve finished') && !maybe('I’ve finished')!.hasAttribute('disabled'))
  Object.defineProperty(document, 'hidden', { configurable: true, value: true })
  document.dispatchEvent(new Event('visibilitychange'))
  await until(() => maybe('Carry on'))
  expect(on.size).toBe(0)
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  await press('Carry on')
  await until(() => on.size > 0)
  expect(document.querySelector('.said')!.textContent).toContain('It went over the side')
})
it('tests the microphone once, however often it is tapped', async () => {
  await open('#/settings')
  next.push('testing testing one two three')
  await press('Test the microphone')
  await see('I heard: “testing testing one two three”')
  expect(asked).toBe(1)
  expect(on.size).toBe(0)
})
it('hands the microphone from one run to the next without deafening the new one', async () => {
  const { book, clearBooking } = await import('../src/ui/theatre')
  const { setKeys } = await import('../src/store/settings')
  const { samplePlay } = await import('./store-sample')
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const session = { type: 'auto' }, tracks: { readyState: string; stop(): void }[] = []
  Object.defineProperty(navigator, 'audioSession', { configurable: true, value: session })
  vi.stubGlobal('MediaRecorder', class {})
  ;(navigator.mediaDevices as any).getUserMedia = async () => {
    expect(tracks.every(t => t.readyState === 'ended')).toBe(true)
    const t = { readyState: 'live', stop() { t.readyState = 'ended' } }
    tracks.push(t)
    return { getTracks: () => [t], getAudioTracks: () => [t] }
  }
  setKeys({ elevenlabs: 'sk_x' })
  const play = samplePlay(), req = { play, scene: play.scenes[0], mode: 'run' as const, help: 'full' as const, settings: DEFAULT_SETTINGS, title: 'x' }
  await book(req); await book(req)
  expect(tracks).toHaveLength(2)
  expect(tracks[1].readyState).toBe('live')
  expect(session.type).toBe('play-and-record')
  clearBooking()
  expect(tracks[1].readyState).toBe('ended')
  expect(session.type).toBe('playback')
})
