import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VoiceError } from '../src/voice/elevenlabs'
import { createListener, EndOfLine, EndOfWords, hardCap, joinPieces, micProblem, pickEngine, type EndState } from '../src/voice/listen'

const amp = (db: number) => 10 ** (db / 20)
/** Repeatable noise. */
const dice = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
type Part = { say?: number; quiet?: number; knock?: true }
/** Plays a made-up room: syllables at 4 to 5 a second with dips between them, over steady noise. */
function trace(parts: Part[], { room = -58, voice = -20, step = 40 } = {}) {
  const r = dice()
  const out: number[] = []
  for (const p of parts) {
    const ms = p.say ?? p.quiet ?? 40
    for (let t = 0; t < ms; t += step) {
      const noise = room + (r() - 0.5) * 5
      const db = p.knock ? -12 : p.say ? voice - 16 * (0.5 - 0.5 * Math.cos((t / 220) * Math.PI * 2 + Math.PI)) + (r() - 0.5) * 6 : noise
      out.push(Math.max(amp(noise), amp(db)))
    }
  }
  return out
}
function run(ear: EndOfLine, levels: number[], step = 40): { state: EndState; at: number } {
  let state: EndState = 'waiting'
  for (let i = 0; i < levels.length; i++) {
    state = ear.feed(levels[i], i * step)
    if (state !== 'waiting' && state !== 'speaking') return { state, at: i * step }
  }
  return { state, at: levels.length * step }
}

describe('EndOfLine', () => {
  it('ends soon after a finished line', () => {
    const { state, at } = run(new EndOfLine(10, 1200), trace([{ quiet: 800 }, { say: 3800 }, { quiet: 5000 }]))
    expect(state).toBe('done')
    expect(at).toBeGreaterThan(4600 + 1000)
    expect(at).toBeLessThan(4600 + 1600)
  })
  it('waits through a pause early in the line', () => {
    const { state, at } = run(new EndOfLine(20, 1200), trace([{ quiet: 500 }, { say: 1500 }, { quiet: 2200 }, { say: 6000 }, { quiet: 4000 }]))
    expect(state).toBe('done')
    expect(at).toBeGreaterThan(10_200)
  })
  it('gives up on an early pause after about twice the patience', () => {
    const { state, at } = run(new EndOfLine(20, 1200), trace([{ quiet: 500 }, { say: 1500 }, { quiet: 9000 }]))
    expect(state).toBe('done')
    expect(at).toBeGreaterThan(2000 + 2400)
    expect(at).toBeLessThan(2000 + 3100)
  })
  it.each([[-58], [-40], [-34]])('copes with one word in a room at %i dB', room => {
    const { state, at } = run(new EndOfLine(1, 1200), trace([{ quiet: 1500 }, { say: 280 }, { quiet: 6000 }], { room, voice: -14 }))
    expect(state).toBe('done')
    expect(at).toBeGreaterThan(2500)
    expect(at).toBeLessThan(3500)
  })
  it('catches a word said the instant it starts listening', () => {
    const { state, at } = run(new EndOfLine(1, 1200), trace([{ say: 320 }, { quiet: 14_000 }]))
    expect(state).toBe('done')
    expect(at).toBeLessThan(2200)
  })
  it.each([[-58], [-38], [-30]])('hears no speech in a steady room at %i dB', room => {
    const ear = new EndOfLine(10, 1200)
    expect(run(ear, trace([{ quiet: 15_000 }], { room }))).toMatchObject({ state: 'silent', at: 12_000 })
    expect(ear.peak).toBeGreaterThan(0)
  })
  it('works in a noisy room', () => {
    const { state, at } = run(new EndOfLine(12, 1200), trace([{ quiet: 1000 }, { say: 4500 }, { quiet: 6000 }], { room: -38, voice: -14 }))
    expect(state).toBe('done')
    expect(at).toBeGreaterThan(6500)
    expect(at).toBeLessThan(7300)
  })
  it('is not started, or kept going, by a knock', () => {
    expect(run(new EndOfLine(5, 1200), trace([{ quiet: 3000 }, { knock: true }, { quiet: 10_000 }])).state).toBe('silent')
    const { at } = run(new EndOfLine(4, 1200), trace([{ quiet: 600 }, { say: 2000 }, { quiet: 800 }, { knock: true }, { quiet: 5000 }]))
    expect(at).toBeLessThan(4200)
  })
  it('stays with a 200-word speech full of breaths and pauses', () => {
    const speech = Array.from({ length: 16 }, (_, i): Part[] => [{ say: 4500 }, { quiet: i % 4 === 3 ? 1100 : 450 }]).flat()
    const total = speech.reduce((n, p) => n + (p.say ?? p.quiet!), 0)
    const { state, at } = run(new EndOfLine(200, 1200), trace([{ quiet: 1000 }, ...speech, { quiet: 8000 }]))
    expect(state).toBe('done')
    expect(at).toBeGreaterThan(1000 + total - 1200)
    expect(at).toBeLessThan(1000 + total + 1500)
  })
  it('does not cut off a slow speaker who stops to think', () => {
    const { at } = run(new EndOfLine(30, 1400), trace([{ quiet: 500 }, { say: 8400 }, { quiet: 1300 }, { say: 8300 }, { quiet: 5000 }]))
    expect(at).toBeGreaterThan(18_500)
  })
  it('gives a written pause the longer wait however late it comes', () => {
    const parts = trace([{ quiet: 500 }, { say: 7000 }, { quiet: 2000 }, { say: 900 }, { quiet: 5000 }])
    expect(run(new EndOfLine(20, 1200), parts).at).toBeLessThan(9500)
    expect(run(new EndOfLine(20, 1200, undefined, true), parts).at).toBeGreaterThan(10_400)
  })
  it('allows the whole of a long line when the meter is dead, and no more than usual when it works', () => {
    expect(run(new EndOfLine(60, 1200), Array(1000).fill(0)).at).toBeGreaterThan(30_000)
    expect(run(new EndOfLine(4, 1200), Array(1000).fill(0)).at).toBeLessThan(12_500)
    expect(run(new EndOfLine(60, 1200), trace([{ quiet: 40_000 }])).at).toBeLessThan(12_500)
  })
  it('is not thrown by a microphone that starts with, or drops to, exactly nothing', () => {
    const none = (ms: number) => Array(ms / 40).fill(0) as number[]
    const waiting = run(new EndOfLine(10, 1200), [...none(400), ...trace([{ quiet: 9000 }])])
    expect(waiting.state).toBe('waiting')
    const { state, at } = run(new EndOfLine(10, 1200), [...none(400), ...trace([{ quiet: 1000 }, { say: 3800 }, { quiet: 5000 }])])
    expect(state).toBe('done'); expect(at).toBeGreaterThan(6200); expect(at).toBeLessThan(6900)
    expect(run(new EndOfLine(10, 1200), [...trace([{ quiet: 800 }, { say: 3800 }]), ...none(4000)]).state).toBe('done')
  })
  it('hears a quiet voice that starts at once in a room known to be quiet', () => {
    for (const voice of [-24, -30, -34]) expect(run(new EndOfLine(1, 1200, -60), trace([{ say: 600 }, { quiet: 5000 }], { room: -60, voice })).state).toBe('done')
  })
  it('hears one short word from a microphone that goes to nothing between words', () => {
    expect(run(new EndOfLine(1, 1200), [...trace([{ say: 350 }]), ...Array(200).fill(0)])).toMatchObject({ state: 'done' })
  })
  it('is not fooled when the room is noisier than it was for the line before', () => {
    expect(run(new EndOfLine(6, 1200, -62), trace([{ quiet: 9000 }], { room: -40 })).state).toBe('waiting')
  })
  it('hears a quiet speaker', () => {
    expect(run(new EndOfLine(8, 1200), trace([{ quiet: 800 }, { say: 3000 }, { quiet: 4000 }], { room: -65, voice: -40 })).state).toBe('done')
  })
  it('stops eventually if the noise never does', () => {
    const { state, at } = run(new EndOfLine(5, 1200), trace([{ say: 60_000 }]))
    expect(state).toBe('cap')
    expect(at).toBe(hardCap(5))
  })
})

describe('EndOfWords', () => {
  it('is patient until most of the words are in', () => {
    const e = new EndOfWords(10, 1000)
    e.heard('one two three', 1000)
    expect(e.tick(3000)).toBe('speaking')
    expect(e.tick(3700)).toBe('done')
    const f = new EndOfWords(10, 1000)
    f.heard('one two three four five six seven eight', 1000)
    f.heard('one two three four five six seven eight', 2000)
    expect(f.tick(2300)).toBe('speaking')
    expect(f.tick(2500)).toBe('done')
  })
  it('notices silence', () => { const e = new EndOfWords(3, 1000); e.tick(0); expect(e.tick(12_000)).toBe('silent') })
})

describe('joinPieces', () => {
  it('drops repeats that are the machine, keeps ones that are the actor', () => {
    expect(joinPieces(['I never said that', 'I never said that'])).toBe('I never said that')
    expect(joinPieces(['I never said', 'I never said that to you'])).toBe('I never said that to you')
    expect(joinPieces(['No.', 'No.', 'No I will not'])).toBe('No. No. No I will not')
    expect(joinPieces(['no', 'no I', 'no I will not'], true)).toBe('no I will not')
  })
})

// ---------------------------------------------------------------- with pretend devices

let level = 0
let mic: ReturnType<typeof vi.fn>
const track = { readyState: 'live', stop: vi.fn(() => { track.readyState = 'ended' }), addEventListener: vi.fn(), removeEventListener: vi.fn() }
class FakeRecorder {
  static isTypeSupported = (t: string) => t.startsWith('audio/webm')
  state = 'inactive'; mimeType: string
  ondataavailable?: (e: { data: Blob }) => void; onstop?: () => void; onerror?: () => void
  constructor(_: unknown, o: { mimeType: string }) { this.mimeType = o.mimeType }
  start() { this.state = 'recording' }
  stop() { this.state = 'inactive'; queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(['sound'], { type: this.mimeType }) }); this.onstop?.() }) }
}
class FakeContext {
  state = 'running'
  createAnalyser() { return { fftSize: 0, getFloatTimeDomainData: (a: Float32Array) => a.fill(level) } }
  createMediaStreamSource() { return { connect() {} } }
  async resume() {} async close() {}
}
let recs: FakeRec[] = []
class FakeRec {
  lang = ''; continuous = false; interimResults = false; maxAlternatives = 1
  onresult: any; onerror: any; onend: any
  constructor() { recs.push(this) }
  start() {} abort() {}
  stop() { this.onend?.() }
  hear(...t: string[]) { this.onresult?.({ results: t.map(x => Object.assign([{ transcript: x }], { isFinal: false })) }) }
}
const setNav = (ua = 'Chrome') => vi.stubGlobal('navigator', { userAgent: ua, language: 'en-CA', maxTouchPoints: 0, mediaDevices: { getUserMedia: mic } })

beforeEach(() => {
  vi.useFakeTimers()
  level = amp(-60); recs = []; track.readyState = 'live'
  mic = vi.fn(async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }))
  setNav()
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('SpeechRecognition', FakeRec)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('recording listener', () => {
  const transcribe = vi.fn(async (_a: Blob, _o?: object) => 'only me')
  const make = (t = transcribe) => createListener({ engine: 'elevenlabs', client: { transcribe: t }, patience: 1000 })
  beforeEach(() => { transcribe.mockClear() })

  const speakFor = async (ms: number) => {
    for (let t = 0; t < ms; t += 40) { level = amp(t % 240 < 160 ? -18 : -34); await vi.advanceTimersByTimeAsync(40) }
    level = amp(-60)
  }

  it('records a line, stops by itself, and asks for the microphone once', async () => {
    const l = make(), levels: number[] = []
    await l.warmUp()
    for (let i = 0; i < 2; i++) {
      const heard = l.start({ expectedWords: 4, names: ['Ned'], onLevel: x => levels.push(x) })
      await vi.advanceTimersByTimeAsync(600)
      await speakFor(1500)
      await vi.advanceTimersByTimeAsync(1500)
      const h = await heard
      expect(h.said).toBe('only me')
      expect(h.audio?.type).toBe('audio/webm;codecs=opus')
      expect(h.ms).toBeGreaterThan(2500)
    }
    expect(mic).toHaveBeenCalledTimes(1)
    expect(transcribe.mock.calls[0][1]).toMatchObject({ names: ['Ned'] })
    expect(Math.max(...levels)).toBeGreaterThan(0.7)
    l.close()
    expect(track.stop).toHaveBeenCalled()
  })
  it('says so when a call takes the microphone in the middle of a line, and not for a blip', async () => {
    let onMute = () => {}
    const phone = Object.assign(track, { muted: false, addEventListener: (on: string, f: () => void) => { if (on === 'mute') onMute = f } }) as unknown as { muted: boolean }
    const taken = vi.fn(), l = createListener({ engine: 'elevenlabs', client: { transcribe }, patience: 1000, onTaken: taken })
    await l.warmUp()
    phone.muted = true; onMute(); await vi.advanceTimersByTimeAsync(400); expect(taken).not.toHaveBeenCalled(); phone.muted = false
    void l.start({ expectedWords: 9 }).catch(() => {}); await vi.advanceTimersByTimeAsync(300); await speakFor(400)
    phone.muted = true; onMute(); phone.muted = false; await vi.advanceTimersByTimeAsync(400); expect(taken).not.toHaveBeenCalled()
    phone.muted = true; onMute(); await vi.advanceTimersByTimeAsync(400); expect(taken).toHaveBeenCalledTimes(1)
    phone.muted = false; l.close()
  })
  it('does not pay to transcribe silence', async () => {
    const heard = make().start({ expectedWords: 4 })
    await vi.advanceTimersByTimeAsync(13_000)
    expect((await heard).said).toBe('')
    expect(transcribe).not.toHaveBeenCalled()
  })
  it('checks the recording anyway when the meter is dead', async () => {
    level = 0
    const heard = make().start({ expectedWords: 4 })
    await vi.advanceTimersByTimeAsync(13_000)
    expect((await heard).said).toBe('only me')
  })
  it('finishes and cancels on demand', async () => {
    const l = make()
    let heard = l.start({ expectedWords: 40 })
    await vi.advanceTimersByTimeAsync(500)
    l.finish()
    await vi.advanceTimersByTimeAsync(10)
    expect((await heard).said).toBe('only me')
    heard = l.start({ expectedWords: 40 })
    await vi.advanceTimersByTimeAsync(500)
    l.cancel()
    await vi.advanceTimersByTimeAsync(10)
    expect(await heard).toMatchObject({ said: '', cancelled: true })
    heard = l.start({ expectedWords: 40 })
    l.cancel() // before the microphone has even opened
    await vi.advanceTimersByTimeAsync(10)
    expect(await heard).toMatchObject({ cancelled: true })
    expect(transcribe).toHaveBeenCalledTimes(1)
  })
  it('hands back the recording when checking it fails', async () => {
    const l = make(vi.fn(async () => { throw new VoiceError('out-of-credits', 'Gone.') }))
    const heard = l.start({ expectedWords: 4 }).catch(e => e)
    await vi.advanceTimersByTimeAsync(500)
    l.finish()
    await vi.advanceTimersByTimeAsync(10)
    expect(await heard).toMatchObject({ kind: 'out-of-credits', message: 'Gone.', audio: expect.any(Blob) })
  })
  it('explains a blocked microphone, and can try again', async () => {
    mic.mockRejectedValueOnce(Object.assign(new Error(), { name: 'NotAllowedError' }))
    const l = make()
    await expect(l.warmUp()).rejects.toMatchObject({ kind: 'no-permission', message: expect.stringContaining('blocked') })
    await expect(l.warmUp()).resolves.toBeUndefined()
  })
})

describe('browser listener', () => {
  const make = () => createListener({ engine: 'browser', patience: 1000 })
  it('gathers words across restarts and ends after a pause', async () => {
    const partial: string[] = []
    const heard = make().start({ expectedWords: 6, onPartial: t => partial.push(t) })
    expect(recs[0]).toMatchObject({ lang: 'en-CA', continuous: true, interimResults: true })
    await vi.advanceTimersByTimeAsync(500)
    recs[0].hear('I never')
    recs[0].onend() // Chrome quits mid-line
    await vi.advanceTimersByTimeAsync(200)
    expect(recs).toHaveLength(2)
    recs[1].hear('said', ' said that')
    recs[1].hear('said that to you')
    await vi.advanceTimersByTimeAsync(3000)
    expect((await heard).said).toBe('I never said that to you')
    expect(partial.at(-1)).toBe('I never said that to you')
  })
  it('does not wait for an end that never comes', async () => {
    const heard = make().start({ expectedWords: 1 })
    recs[0].stop = () => {}
    recs[0].hear('no')
    await vi.advanceTimersByTimeAsync(2500)
    expect((await heard).said).toBe('no')
  })
  it('avoids continuous on iPhone and leaves its microphone alone', async () => {
    setNav('Mozilla/5.0 (iPhone) Safari')
    const l = make()
    await l.warmUp()
    expect(mic).not.toHaveBeenCalled()
    const heard = l.start({ expectedWords: 1 })
    expect(recs[0].continuous).toBe(false)
    l.cancel()
    expect((await heard).cancelled).toBe(true)
  })
  it('reports refusals, ignores mere silence, and gives up on one that keeps quitting', async () => {
    let heard = make().start({ expectedWords: 3 }).catch(e => e)
    recs[0].onerror({ error: 'no-speech' })
    recs[0].onerror({ error: 'not-allowed' })
    expect(await heard).toMatchObject({ kind: 'no-permission' })
    recs = []
    heard = make().start({ expectedWords: 3 }).catch(e => e)
    const start = vi.spyOn(FakeRec.prototype, 'start').mockImplementation(function (this: FakeRec) { queueMicrotask(() => this.onend?.()) })
    recs[0].onend()
    await vi.advanceTimersByTimeAsync(6000)
    start.mockRestore()
    expect((await heard).message).toContain('type your lines')
  })
})

describe('choosing how to listen', () => {
  it('follows the setting, the key and the device', () => {
    expect(pickEngine({ listenWith: 'auto' }, true)).toBe('elevenlabs')
    expect(pickEngine({ listenWith: 'auto' }, false)).toBe('browser')
    expect(pickEngine({ listenWith: 'elevenlabs' }, false)).toBe('browser')
    expect(pickEngine({ listenWith: 'type' }, true)).toBe('type')
    vi.stubGlobal('SpeechRecognition', undefined)
    expect(pickEngine({ listenWith: 'browser' }, true)).toBe('elevenlabs')
    expect(pickEngine({ listenWith: 'auto' }, false)).toBe('type')
  })
  it('speaks plainly', () => {
    expect(micProblem({ name: 'service-not-allowed' }).message).toContain('speech recognition')
    expect(micProblem({ name: 'not-allowed' }).message).toContain('blocked')
    for (const n of ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'service-not-allowed', '??']) expect(micProblem({ name: n }).message).toMatch(/^[A-Z].*\.$/)
  })
})
