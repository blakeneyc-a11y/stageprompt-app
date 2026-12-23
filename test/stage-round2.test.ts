import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS, spoken, type LineItem, type Play, type Scene } from '../src/core/types'
import { createSession } from '../src/stage/session'
import { createPlayer } from '../src/voice/player'

let n = 0
const L = (who: string, t: string): LineItem => ({ id: `x${++n}`, kind: 'line', who: [who], segs: [{ k: 'say', t }] })
const brief = { gender: 'neutral' as const, age: 'middle' as const, traits: [] }
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms))
const voice = (id: string) => ({ provider: 'elevenlabs' as const, voiceId: id, name: id })
const playOf = (scenes: Scene[]): Play => ({ id: 'p', title: 'P', me: ['ned'], characters: [{ id: 'ned', name: 'Ned', brief, colour: 0, voice: voice('n') }, { id: 'ada', name: 'Ada', brief, colour: 1, voice: voice('a') }], scenes, narrator: { brief }, createdAt: 0, updatedAt: 0 })
type Session = ReturnType<typeof createSession>

class FakeAudio extends EventTarget {
  static last: FakeAudio
  src = ''; preload = ''; paused = true; ended = false; defaultPlaybackRate = 1; playbackRate = 1; preservesPitch = true
  constructor() { super(); FakeAudio.last = this }
  async play() { this.paused = false; this.ended = false; this.dispatchEvent(new Event('play')) }
  pause() { if (!this.paused) { this.paused = true; setTimeout(() => this.dispatchEvent(new Event('pause')), 0) } }
  end() { this.paused = true; this.ended = true; this.dispatchEvent(new Event('ended')) }
  load() {} removeAttribute() {}
}

it('play pressed on the headphones carries on with the scene, not just the one clip', async () => {
  Object.assign(globalThis, { Audio: FakeAudio }); URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {}
  const scene: Scene = { id: 's', title: 'T', items: [L('ada', 'One.'), L('ada', 'Two.'), L('ada', 'Three.')] }, asked: string[] = []
  let s: Session
  const player = createPlayer({ onInterrupted: () => s.pause(), onResumed: () => s.resume() })
  s = createSession({ play: playOf([scene]), scene, mode: 'listen', help: 'full', settings: DEFAULT_SETTINGS }, { player, audio: { ensure: async (p: { plain: string }) => { asked.push(p.plain); return new Blob(['x']) }, prefetch: async () => {} } as never })
  s.start(); await tick(20)
  FakeAudio.last.pause(); await tick(20)
  expect(s.view().phase).toBe('paused')
  await FakeAudio.last.play(); await tick(20)
  expect(s.view().phase).toBe('playing')
  FakeAudio.last.end(); await tick(50)
  expect(asked).toEqual(['One.', 'Two.'])
  s.stop()
})

/** Says every line of mine just as written, in one breath where they follow on. */
function perfect(scene: Scene, mode: 'run' | 'cues', extra: Scene[] = [], heard: string[] = [], bought: string[] = []) {
  const marks = new Map<string, number>()
  const s = createSession({ play: playOf([...extra, scene]), scene, mode, help: 'hidden', lines: scene.items.flatMap(i => (i.kind === 'line' && i.who[0] === 'ned' ? [{ scene, line: i }] : [])), settings: DEFAULT_SETTINGS, onAttempt: (l: LineItem, a: { score: number }) => { marks.set(l.id, a.score) } }, {
    sleep: async () => {}, player: { play: async () => 'ended', speak: async (t: string) => { heard.push(t); return 'ended' }, stop() {}, pause() {}, resume() {} },
    audio: { ensure: async (p: { plain: string }) => { bought.push(p.plain); return new Blob(['x']) }, prefetch: async (p: { plain: string }[]) => { bought.push(...p.map(x => x.plain)) } },
    listener: { start: async (o: { onSpoken?: (n: number) => void }) => { o.onSpoken?.(1); const v = s.view(); return { said: (v.target ?? spoken(v.item as LineItem)).replace(/[—–]/g, ', '), ms: 1 } }, finish() {}, cancel() {} },
  } as never)
  return { s, marks, run: async () => { s.start(); for (let i = 0; i < 600 && s.view().phase !== 'finished'; i++) { if (s.view().phase === 'feedback') s.next(); await tick(0) } s.stop() } }
}

it('Cues doesn’t pay for the line being said', async () => {
  const mine = [L('ned', 'It was never locked in all the years we lived here.'), L('ned', 'You had the key.')]
  const scene: Scene = { id: 's', title: 'T', items: [L('ada', 'Who left the shed open all night in this weather?'), mine[0], L('ada', 'Oh.'), mine[1], L('ada', 'Goodnight then.')] }, bought: string[] = []
  const { run, marks } = perfect(scene, 'cues', [], [], bought)
  await run()
  expect(marks.size).toBe(2)
  expect(bought).not.toContain(spoken(mine[0]))
})

it('two speeches of mine in one breath each keep their own words, dashes and all', async () => {
  const a = L('ned', 'Yes, that is so.'), b = L('ned', 'Even she—how can I put this—even she said the house was far too quiet for a family of five.')
  const scene: Scene = { id: 's', title: 'T', items: [L('ada', 'Is that so?'), a, { id: 'd1', kind: 'dir', text: 'He sits.' }, b, L('ada', 'Well.')] }
  const { run, marks } = perfect(scene, 'run')
  await run()
  expect([marks.get(a.id), marks.get(b.id)]).toEqual([100, 100])
})

it('Back on a line that opens the section gives its cue again', async () => {
  const before: Scene = { id: 'r', title: 'R', items: [L('ada', 'And that was the last we saw of him.')] }, scene: Scene = { id: 's', title: 'T', items: [L('ned', 'Not quite the last.'), L('ada', 'Oh?')] }, log: string[] = []
  const s = createSession({ play: playOf([before, scene]), scene, mode: 'run', help: 'hidden', settings: DEFAULT_SETTINGS }, {
    player: { play: async () => 'ended', speak: async (t: string) => { log.push(t); return 'ended' }, stop() {}, pause() {}, resume() {} }, listener: { start: () => new Promise(() => {}), finish() {}, cancel() {} },
  } as never)
  s.start(); await tick(1500)
  expect(log).toEqual(['And that was the last we saw of him.'])
  s.back(); await tick(1500)
  expect(log).toHaveLength(2)
  s.stop()
})

it.each(['line?', 'Line, please.', 'Sorry, line?'])('half a line, then “%s”, then the rest of it, is the whole line in Cues too', async call => {
  const line = L('ned', 'I took the boat out past the point, and when the wind dropped I sat there under the blanket.')
  const scene: Scene = { id: 's', title: 'T', items: [L('ada', 'Where did you go?'), line, L('ada', 'I see.')] }, got: [number, boolean][] = [], goes = [`I took the boat out past the point ${call}`, 'and when the wind dropped I sat there under the blanket']
  for (const mode of ['run', 'cues'] as const) {
    let n = 0; got.length = 0
    const s = createSession({ play: playOf([scene]), scene, mode, help: 'hidden', ...(mode === 'cues' && { lines: [{ scene, line }] }), settings: DEFAULT_SETTINGS, onAttempt: (_: LineItem, a: { score: number; prompted?: boolean }) => { got.push([a.score, !!a.prompted]) } }, {
      sleep: () => tick(15), player: { play: async () => 'ended', speak: async () => { await tick(5); return 'ended' }, stop() {}, pause() {}, resume() {} },
      listener: { start: async (o: { onSpoken?: (n: number) => void }) => { o.onSpoken?.(1); return n < 2 ? { said: goes[n++], ms: 1 } : new Promise(() => {}) }, finish() {}, cancel() {} },
    } as never)
    s.start(); for (let i = 0; i < 400 && !got.length; i++) await tick(5)
    s.stop()
    expect([mode, got[0]]).toEqual([mode, [100, true]])
  }
})
