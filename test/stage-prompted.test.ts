/** The awkward moments: pauses, second thoughts, slow answers and silence. */
import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type LineItem, type Play, type Scene } from '../src/core/types'
import { createSession, type Config, type Deps } from '../src/stage/session'
import type { Heard, ListenOptions } from '../src/voice/listen'

let n = 0
const L = (who: string, t: string): LineItem => ({ id: `x${++n}`, kind: 'line', who: [who], segs: [{ k: 'say', t }] })
const brief = { gender: 'neutral' as const, age: 'middle' as const, traits: [] }
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms))

/** Everything waits to be told: clips play until `endClip`, the actor speaks when `said` is called. */
function hands(items: Scene['items'], cfg: Partial<Config> = {}, more: Partial<Deps> = {}) {
  const scene: Scene = { id: 's', title: 'T', items }
  const voice = (id: string) => ({ provider: 'elevenlabs' as const, voiceId: id, name: id })
  const play: Play = { id: 'p', title: 'P', me: ['ned'], characters: [{ id: 'ned', name: 'Ned', brief, colour: 0, voice: voice('n') }, { id: 'ada', name: 'Ada', brief, colour: 1, voice: voice('a') }], scenes: [scene], narrator: { brief }, createdAt: 0, updatedAt: 0 }
  const spokenAloud: string[] = [], attempts: { score: number; prompted: boolean }[] = []
  let endClip: (() => void) | undefined
  let ear: { o: ListenOptions; ok: (h: Heard) => void } | undefined
  const naps: (() => void)[] = []
  const s = createSession({ play, scene, mode: 'run', help: 'full', settings: DEFAULT_SETTINGS, onAttempt: (_, a) => attempts.push({ score: a.score, prompted: a.prompted }), ...cfg }, {
    sleep: () => new Promise(ok => { naps.push(ok) }),
    player: {
      play: async () => 'ended',
      speak: t => { endClip?.(); spokenAloud.push(t); return new Promise(ok => { endClip = () => { endClip = undefined; ok('ended') } }) },
      stop() { endClip?.() }, pause() {}, resume() {},
    },
    listener: {
      start: o => new Promise(ok => { ear = { o, ok } }), finish() {},
      cancel() { ear?.ok({ said: '', ms: 0, cancelled: true }); ear = undefined },
    },
    ...more,
  })
  return {
    s, play, scene, spokenAloud, attempts, phase: () => s.view().phase,
    async end() { endClip?.(); await tick() },
    async nap(times = 1) { for (let i = 0; i < times; i++) { naps.splice(0).forEach(f => f()); await tick(1) } },
    /** Finishes speaking; the words come back when `marks` is called. */
    async stopTalking() { const e = ear!; ear = undefined; e.o.onSpoken?.(1); await tick(); return { marks: async (t: string) => { e.ok({ said: t, ms: 1 }); await tick() } } },
    async say(t: string) { await (await this.stopTalking()).marks(t) },
    async silence() { const e = ear!; ear = undefined; e.ok({ said: '', ms: 1 }); await tick() },
    listening: () => !!ear, asked: () => ear?.o,
  }
}
it('run: Line!, pause, play, say it', async () => {
  const mine = L('ned', 'I never sold the horse to that man in the market.')
  const h = hands([L('ada', 'Where is it?'), mine, L('ada', 'Good.')], { help: 'hidden' })
  h.s.start(); await tick(); await h.end()
  expect(h.phase()).toBe('yours')
  h.s.prompt(); await tick(); await h.end(); h.s.prompt(); await tick(); await h.end()
  expect([h.phase(), h.s.view().reveal]).toEqual(['yours', 2])
  h.s.pause(); await tick(); h.s.resume(); await tick()
  const r = h.s.view().reveal
  await h.say('I never sold the horse to that man in the market')
  expect({ r, a: h.attempts }).toEqual({ r: 2, a: [{ score: 100, prompted: true }] })
})
it('run: half, line?, given the rest, pause, play, says the rest', async () => {
  const h = hands([L('ada', 'Where is it?'), L('ned', 'I never sold the horse to that man in the market.'), L('ada', 'Good.')], { mode: 'offbook' })
  h.s.start(); await tick(); await h.end()
  await h.say('I never sold the horse line'); await h.end(); await tick()
  expect(h.phase()).toBe('yours')
  h.s.pause(); await tick(); h.s.resume(); await tick()
  await h.say('to that man in the market')
  expect(h.attempts).toEqual([{ score: 100, prompted: true }])
})
it('cues: Line!, pause, play', async () => {
  const mine = L('ned', 'I never sold the horse to that man in the market.')
  const items = [L('ada', 'Where on earth is it now?'), mine]
  const h = hands(items, { mode: 'cues', help: 'hidden', lines: [{ scene: { id: 's', title: 'T', items }, line: mine }] })
  h.s.start(); await tick(); await h.end()
  h.s.prompt(); await tick(); await h.end(); h.s.prompt(); await tick(); await h.end()
  expect(h.phase()).toBe('yours')
  h.s.pause(); await tick(); h.s.resume(); await tick(); await h.end()
  await h.say('I never sold the horse to that man in the market')
  expect(h.attempts).toEqual([{ score: 100, prompted: true }])
})
it('build last step: Line!, pause, play', async () => {
  const mine = L('ned', 'I never sold the horse to that man in the market.')
  const items = [L('ada', 'Where on earth is it now?'), mine]
  const h = hands(items, { mode: 'build', help: 'hidden', step: 99, lines: [{ scene: { id: 's', title: 'T', items }, line: mine }] })
  h.s.start(); await tick(); await h.end()
  h.s.prompt(); await tick(); await h.end(); h.s.prompt(); await tick(); await h.end()
  expect(h.phase()).toBe('yours')
  h.s.pause(); await tick(); h.s.resume(); await tick(); await h.end()
  await h.say('I never sold the horse to that man in the market')
  expect(h.attempts).toEqual([{ score: 100, prompted: true }])
})
it('run: silent twice, paused, play', async () => {
  const h = hands([L('ada', 'Where is it?'), L('ned', 'I never sold the horse to that man in the market.'), L('ada', 'Good.')], { help: 'hidden' })
  h.s.start(); await tick(); await h.end()
  await h.silence(); await h.silence()
  expect(h.phase()).toBe('paused')
  h.s.resume(); await tick()
  await h.say('I never sold the horse to that man in the market')
  expect(h.attempts).toEqual([{ score: 100, prompted: true }])
})
