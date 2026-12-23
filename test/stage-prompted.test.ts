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

it('words showing, stopped by silence, then play: nobody gave them anything', async () => {
  const h = hands([L('ada', 'Where is it?'), L('ned', 'I never sold the horse to that man in the market.'), L('ada', 'Good.')])
  h.s.start(); await tick(); await h.end()
  await h.silence(); await h.end(); await tick()
  if (h.listening()) { await h.silence(); await h.end(); await tick() }
  expect(h.phase()).toBe('paused')
  h.s.resume(); await tick(); for (let i = 0; i < 3 && !h.listening(); i++) await h.end()
  await h.say('I never sold the horse to that man in the market')
  expect(h.attempts).toEqual([{ score: 100, prompted: false }])
})
const SPEECH = 'When I was a boy my father took me down to the harbour every Sunday to watch the boats come in, and he would tell me the name of each one and where it had been. I never knew if he was making them up. It did not matter then, and I doubt it matters now.'
for (const mode of ['cues', 'build', 'run', 'offbook'] as const) for (const [one, two] of [[5, 11], [6, 14], [8, 20], [16, 40]]) it(`${mode}: "line" after ${one} words and again after ${two}, then the rest`, async () => {
  const mine = L('ned', SPEECH), items = [L('ada', 'What did he do on Sundays?'), mine, L('ada', 'Good.')], w = SPEECH.replace(/[.,]/g, '').split(' ')
  const h = hands(items, { mode, help: 'hidden', step: 99, ...((mode === 'cues' || mode === 'build') && { lines: [{ scene: { id: 's', title: 'T', items }, line: mine }] }) } as Partial<Config>)
  const mic = async () => { for (let i = 0; i < 6 && !h.listening(); i++) await h.end() }
  h.s.start(); await tick(); await mic()
  await h.say(w.slice(0, one).join(' ') + ' line'); await mic()
  await h.say(w.slice(one, two).join(' ') + ' line'); await mic()
  await h.say(w.slice(two).join(' ')); await tick()
  expect(h.attempts[0]).toEqual({ score: 100, prompted: true })
})

const TWO = () => { const a = L('ned', 'I took the lantern down to the water before it was light.'), b = L('ned', 'The boat had gone, and so had every oar we owned.'); return [L('ada', 'Where did you go?'), a, { id: 'd1', kind: 'dir' as const, text: 'He sits.' }, b, L('ada', 'I see.')] }
it.each([
  ['the second', 'I took the lantern down to the water before it was light. The boat had gone, line', 'and so had every oar we owned.', [false, true]],
  ['the first', 'I took the lantern, line', 'down to the water before it was light. The boat had gone, and so had every oar we owned.', [true, false]],
] as [string, string, string, boolean[]][])('two speeches in one go, prompted only in %s', async (_, one, two, prompted) => {
  const h = hands(TWO(), { mode: 'offbook', help: 'hidden' } as Partial<Config>)
  h.s.start(); await tick(); await h.end()
  await h.say(one); for (let i = 0; i < 6 && !h.listening(); i++) await h.end()
  await h.say(two); await tick()
  expect(h.attempts).toEqual(prompted.map(p => ({ score: 100, prompted: p })))
})
it('two speeches in one go, prompted in both', async () => {
  const h = hands(TWO(), { mode: 'offbook', help: 'hidden' } as Partial<Config>), mic = async () => { for (let i = 0; i < 6 && !h.listening(); i++) await h.end() }
  h.s.start(); await tick(); await h.end()
  await h.say('I took the lantern, line'); await mic(); await h.say('down to the water before it was light. The boat had gone, line'); await mic(); await h.say('and so had every oar we owned.'); await tick()
  expect(h.attempts.map(a => a.prompted)).toEqual([true, true])
})

const THREE = () => [...TWO().slice(0, 4), L('ada', 'No.'), L('ned', 'It is the truth and you know it is the truth.'), L('ada', 'I see.')]
const BOTH = 'I took the lantern down to the water before it was light. The boat had gone, and so had every oar we owned.'
for (const how of ['a short cue', 'Next', 'Back']) it(`the marks come in after ${how}: still prompted`, async () => {
  const h = hands(THREE(), { mode: 'offbook', help: 'hidden' } as Partial<Config>)
  h.s.start(); await tick(); await h.end()
  h.s.prompt(); await tick(); await h.end(); h.s.prompt(); await tick(); for (let i = 0; i < 6 && !h.listening(); i++) await h.end()
  const t = await h.stopTalking()
  if (how === 'Next') h.s.next(); else if (how === 'Back') h.s.back(); else await h.end()
  await tick(); await t.marks(BOTH); await tick()
  expect(h.attempts).toEqual([{ score: 100, prompted: true }, { score: 100, prompted: true }])
})
it('a second call that comes in late keeps the first', async () => {
  const h = hands(THREE(), { mode: 'offbook', help: 'hidden' } as Partial<Config>), mic = async () => { for (let i = 0; i < 6 && !h.listening(); i++) await h.end() }
  h.s.start(); await tick(); await h.end(); await h.say('I took the lantern, line'); await mic()
  const t = await h.stopTalking(); await h.end(); await tick(); await t.marks('down to the water before it was light. The boat had gone, line'); await mic()
  await h.say('and so had every oar we owned.'); await tick()
  expect(h.attempts).toEqual([{ score: 100, prompted: true }, { score: 100, prompted: true }])
})
for (const mode of ['run', 'offbook', 'cues'] as const) for (const [name, first] of [['part-way', 'I took the lantern, line?'], ['at once', 'Line?'], ['twice in a row', 'I took the lantern, line? Line?']] as const) it(`${mode}: calls ${name}, then carries on after the words given`, async () => {
  const mine = L('ned', 'I took the lantern down to the water before it was light.'), items = [L('ada', 'Where did you go last night?'), mine, L('ada', 'I see.')]
  const h = hands(items, { mode, help: 'hidden', ...(mode === 'cues' && { lines: [{ scene: { id: 's', title: 'T', items }, line: mine }] }) } as Partial<Config>), mic = async () => { for (let i = 0; i < 6 && !h.listening(); i++) await h.end() }
  h.s.start(); await tick(); await mic(); await h.say(first); await mic()
  const bare = (t: string) => t.toLowerCase().replace(/[^a-z ]/g, '').trim(), text = 'i took the lantern down to the water before it was light', gave = bare(h.s.view().given!.text)
  await h.say(text.slice(text.indexOf(gave) + gave.length)); await tick()
  expect(h.attempts[0]).toEqual({ score: 100, prompted: true })
})

/** One line of mine, in whichever mode, with a way of waiting for the microphone. */
async function alone(mode: 'run' | 'offbook' | 'cues' | 'build', text: string) {
  const mine = L('ned', text), items = [L('ada', 'What did you do with it last night?'), mine, L('ada', 'I see.')]
  const h = hands(items, { mode, help: 'hidden', step: 99, ...((mode === 'cues' || mode === 'build') && { lines: [{ scene: { id: 's', title: 'T', items }, line: mine }] }) } as Partial<Config>)
  const mic = async () => { for (let i = 0; i < 6 && !h.listening(); i++) await h.end() }
  h.s.start(); await tick(); await mic()
  return { h, say: async (t: string) => { await h.say(t); await mic() } }
}
for (const mode of ['run', 'offbook', 'cues', 'build'] as const) {
  it.each([['I never sold the horse to that man in the market.', 'I sold the horse to that man in the market'], ['You promised me you would wait until the morning came.', 'You told me you would wait until the morning came']])(`${mode}: given the opening of "%s", then a slip in those very words`, async (text, said) => {
    const { h, say } = await alone(mode, text); await say('Line?'); await say(said)
    expect(h.attempts[0].prompted).toBe(true); expect(h.attempts[0].score).toBeLessThan(90)
  })
  it(`${mode}: joins in on the last words given`, async () => {
    const { h, say } = await alone(mode, 'I never sold the horse to that man in the market.'); await say('Line?')
    const gave = h.s.view().given!.text.replace(/[.,]/g, '').split(' '), from = Math.max(1, gave.length - 3)
    await say('I never sold the horse to that man in the market'.split(' ').slice(from).join(' '))
    expect(h.attempts[0].prompted).toBe(true); expect(h.attempts[0].score).toBeGreaterThanOrEqual(97)
  })
  it(`${mode}: calls twice, carrying on each time from the words given`, async () => {
    const text = 'I took the lantern down to the water before it was light, because nobody else would go.', bare = text.replace(/[.,]/g, '').split(' ')
    const { h, say } = await alone(mode, text); await say('Line?')
    const at = h.s.view().given!.text.split(' ').length; await say(`${bare.slice(at, at + 3).join(' ')}, line?`)
    const gave = h.s.view().given!.text.replace(/[.,]/g, ''), rest = bare.slice(at + 3).join(' ')
    await say(rest.startsWith(gave) ? rest.slice(gave.length) : rest)
    expect(h.attempts[0]).toEqual({ score: 100, prompted: true })
  })
}
