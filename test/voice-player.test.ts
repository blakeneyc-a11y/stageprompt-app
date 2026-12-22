// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceBrief } from '../src/core/types'
import { chunk, createPlayer, pickDeviceVoice, readingTime, speakDevice, stopDevice } from '../src/voice/player'

const brief = (gender: VoiceBrief['gender'], age: VoiceBrief['age'] = 'middle', accent = ''): VoiceBrief => ({ gender, age, accent, traits: [] })

class FakeAudio extends EventTarget {
  static all: FakeAudio[] = []
  static refuse?: string
  src = ''; paused = true; ended = false; playbackRate = 1; defaultPlaybackRate = 1; preservesPitch = false; preload = ''
  constructor() { super(); FakeAudio.all.push(this) }
  async play() {
    if (FakeAudio.refuse && !this.src.startsWith('data:')) throw Object.assign(new Error(), { name: FakeAudio.refuse })
    this.paused = false; this.ended = false
  }
  pause() { if (!this.paused) { this.paused = true; setTimeout(() => this.dispatchEvent(new Event('pause'))) } }
  end() { this.paused = true; this.ended = true; this.dispatchEvent(new Event('pause')); this.dispatchEvent(new Event('ended')) }
  removeAttribute() { this.src = '' } load() {}
}
let revoke: ReturnType<typeof vi.fn<(url: string) => void>>
beforeEach(() => {
  FakeAudio.all = []; FakeAudio.refuse = undefined
  vi.stubGlobal('Audio', FakeAudio)
  let n = 0
  revoke = vi.fn()
  URL.createObjectURL = () => `blob:${++n}`
  URL.revokeObjectURL = revoke
})
afterEach(() => { stopDevice(); vi.useRealTimers(); vi.unstubAllGlobals() })
const tick = () => new Promise(ok => setTimeout(ok, 5))

describe('player', () => {
  it('uses one element, keeps pitch, and cleans up', async () => {
    const p = createPlayer()
    p.unlock()
    expect(FakeAudio.all[0].src).toMatch(/^data:audio\/wav;base64,UklGR/)
    const first = p.play(new Blob(['a']), { rate: 1.25 })
    const a = FakeAudio.all[0]
    expect([a.playbackRate, a.preservesPitch, p.playing]).toEqual([1.25, true, true])
    a.end()
    expect(await first).toBe('ended')
    expect(p.playing).toBe(false)
    const second = p.play(new Blob(['b']))
    p.stop()
    expect(await second).toBe('stopped')
    expect(FakeAudio.all).toHaveLength(1)
    expect(revoke.mock.calls.flat()).toEqual(['blob:1', 'blob:2'])
  })
  it('lets a new clip replace the old without calling it an interruption', async () => {
    const onInterrupted = vi.fn()
    const p = createPlayer({ onInterrupted })
    const first = p.play(new Blob(['a']))
    await tick()
    const second = p.play(new Blob(['b']))
    expect(await first).toBe('stopped')
    await tick()
    expect(onInterrupted).not.toHaveBeenCalled()
    p.pause(); await tick()
    expect(onInterrupted).not.toHaveBeenCalled()
    p.resume(); await tick()
    FakeAudio.all[0].pause(); await tick() // a phone call
    expect(onInterrupted).toHaveBeenCalledTimes(1)
    p.resume(); FakeAudio.all[0].end()
    expect(await second).toBe('ended')
  })
  it('explains blocked or broken sound', async () => {
    const p = createPlayer()
    FakeAudio.refuse = 'NotAllowedError'
    await expect(p.play(new Blob(['a']))).rejects.toThrow('Tap play')
    FakeAudio.refuse = undefined
    const bad = p.play(new Blob(['a']))
    FakeAudio.all[0].dispatchEvent(new Event('error'))
    await expect(bad).rejects.toThrow("wouldn't play")
  })
})

const v = (name: string, lang = 'en-US') => ({ name, lang, localService: true, default: false, voiceURI: name }) as SpeechSynthesisVoice
const VOICES = [v('Samantha'), v('Daniel', 'en-GB'), v('Alex'), v('Zarvox'), v('Moira', 'en-IE'), v('Thomas', 'fr-FR')]

describe('device voices', () => {
  it('matches gender, skips novelty and foreign ones, and keeps people apart', () => {
    const men = [0, 1, 2, 3].map(i => pickDeviceVoice(VOICES, brief('male'), i))
    expect(new Set(men.map(m => m.voice!.name))).toEqual(new Set(['Alex', 'Daniel']))
    expect(new Set(men.map(m => `${m.voice!.name}${m.pitch}`)).size).toBe(4)
    expect(pickDeviceVoice(VOICES, brief('female', 'middle', 'Irish'), 0).voice!.name).toBe('Moira')
    expect(pickDeviceVoice(VOICES, brief('male', 'middle', 'British'), 0).voice!.name).toBe('Daniel')
    expect(pickDeviceVoice(VOICES, brief('female', 'child'), 0).pitch).toBe(1.5)
    expect(pickDeviceVoice([v('Voice 1')], brief('male'), 0).pitch).toBeLessThan(1)
  })
  it('cuts long speeches at sentences without losing a word', () => {
    const text = 'The tide was out. ' .repeat(30) + 'and '.repeat(100) + 'then?'
    const parts = chunk(text)
    expect(parts.every(p => p.length <= 180)).toBe(true)
    expect(parts.join(' ').split(/\s+/)).toEqual(text.split(/\s+/))
    expect(chunk('…')).toEqual(['…'])
  })
  it('speaks each piece, moving on even if the browser forgets to say it finished', async () => {
    vi.useFakeTimers()
    const said: string[] = []
    let silent = false
    let late = 0
    vi.stubGlobal('SpeechSynthesisUtterance', class { onend?: () => void; constructor(public text: string) {} })
    vi.stubGlobal('speechSynthesis', {
      speaking: false, cancel() {}, getVoices: () => (late++ < 3 ? [] : VOICES),
      speak(u: { text: string; onend?: () => void }) { said.push(u.text); if (!silent) setTimeout(() => u.onend?.(), 50) },
    })
    const long = 'The tide was out that night. '.repeat(12)
    let done = speakDevice(long, brief('male'), 0)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await done).toBe('ended')
    expect(said.length).toBe(chunk(long).length)
    silent = true
    done = speakDevice('Hello there.', brief('male'), 0)
    await vi.advanceTimersByTimeAsync(6000)
    expect(await done).toBe('ended')
  })
  it('with no voices, lasts as long as the line would, and can be paused or stopped', async () => {
    vi.useFakeTimers()
    const text = 'one two three four five six seven eight nine ten eleven twelve thirteen'
    expect(readingTime(text)).toBe(5000)
    const p = createPlayer()
    let done: string | undefined
    void p.speak(text, brief('male'), 0).then(x => { done = x })
    await vi.advanceTimersByTimeAsync(3000)
    p.pause()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(done).toBeUndefined()
    p.resume()
    await vi.advanceTimersByTimeAsync(3000)
    expect(done).toBe('ended')
    const again = p.speak(text, brief('male'), 0)
    p.stop()
    expect(await again).toBe('stopped')
  })
})
