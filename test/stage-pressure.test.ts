/** The awkward moments: pauses, second thoughts, slow answers and silence. */
import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type LineItem, type Play, type Scene } from '../src/core/types'
import { createSession, type Config, type Deps } from '../src/stage/session'
import type { Heard, ListenOptions } from '../src/voice/listen'

let n = 0
const L = (who: string, t: string): LineItem => ({ id: `x${++n}`, kind: 'line', who: [who], segs: [{ k: 'say', t }] })
const D = (text: string) => ({ id: `y${++n}`, kind: 'dir' as const, text })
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

it('stays paused through a gap, and while a voice is still being fetched', async () => {
  const gap = hands([L('ned', 'One two three four five six.'), L('ada', 'Now me.')], { mode: 'listen', gap: true })
  gap.s.start(); await tick()
  gap.s.pause(); await gap.nap(30)
  expect(gap.phase()).toBe('paused')
  expect(gap.spokenAloud).toEqual([])
  gap.s.resume(); await tick(); await gap.nap(30)
  expect(gap.spokenAloud).toEqual(['Now me.'])
  let give!: (b: Blob) => void
  const played: Blob[] = []
  const slow = hands([L('ada', 'Hello there.')], {}, { audio: { ensure: () => new Promise(ok => { give = ok }), prefetch: async () => {} }, player: { play: async b => { played.push(b); return 'ended' }, speak: async () => 'ended', stop() {}, pause() {}, resume() {} } })
  slow.s.start(); await tick()
  slow.s.pause(); give(new Blob(['x'])); await tick()
  expect(played).toHaveLength(0)
  slow.s.resume(); await tick()
  expect(played).toHaveLength(1)
})
it('gives the whole line the second time I call for it by voice', async () => {
  const text = 'I left the gate open and the goats went down to the sea.'
  const h = hands([L('ned', text), L('ada', 'All of them?')])
  h.s.start(); await tick()
  await h.say('line')
  expect(h.s.view()).toMatchObject({ reveal: 1 })
  await h.end(); await h.say('line')
  expect(h.s.view().reveal).toBe(2)
  expect(h.spokenAloud.at(-1)).toBe(text)
})
it('picks up from where I dried, and accepts the whole line or just the rest', async () => {
  const text = 'I walked the whole way home with the lamp unlit and the dog behind me.'
  for (const reply of ['with the lamp unlit and the dog behind me', text]) {
    const h = hands([L('ned', text)])
    h.s.start(); await tick()
    await h.say('I walked the whole way home line')
    expect(h.spokenAloud[0]).toMatch(/^with the lamp/)
    expect(h.s.view().given).toMatchObject({ mid: true })
    await h.end(); await h.say(reply)
    expect(h.attempts).toEqual([{ score: 100, prompted: true }])
  }
})
it('keeps the marks for a line even if I press something before they arrive', async () => {
  const h = hands([L('ned', 'The boat is ready.'), L('ada', 'Then go.'), L('ned', 'I will.')])
  h.s.start(); await tick()
  const late = await h.stopTalking()
  h.s.next(); await late.marks('The boat is ready')
  expect(h.attempts).toEqual([{ score: 100, prompted: false }])
  h.s.stop()
})
it('doesn’t sit “checking” a last line that was skipped', async () => {
  const h = hands([L('ada', 'Well?'), L('ned', 'No.')])
  h.s.start(); await tick(); await h.end()
  h.s.next(); await tick()
  expect(h.phase()).toBe('finished')
})
it('forgives a silence once they have spoken again', async () => {
  const h = hands([L('ned', 'Bring the rope up here.'), L('ned', 'And mind the step.'), L('ada', 'Yes.'), L('ned', 'Good.')])
  h.s.start(); await tick()
  await h.silence()
  expect(h.s.view().notice).toContain('didn’t hear')
  await h.say('Bring the rope up here and mind the step')
  expect(h.s.view().notice).toBeUndefined()
  await h.end(); await h.silence()
  expect(h.phase()).toBe('yours')
  await h.silence()
  expect(h.phase()).toBe('paused')
})
it('stops drilling an empty room', async () => {
  const line = L('ned', 'Nobody told me about the well.')
  for (const mode of ['cues', 'build'] as const) {
    const h = hands([line], { mode, help: 'hidden', lines: [{ scene: { id: 's', title: 'T', items: [line] }, line }] })
    h.s.start(); await tick()
    for (let i = 0; i < 3; i++) { await h.silence(); await h.end() }
    expect(h.phase()).toBe('paused')
    expect(h.listening()).toBe(false)
  }
})
it('gives no credit in Build for a last go that was prompted, and shows it all the second time', async () => {
  const line = L('ned', 'Fetch the long ladder.')
  const h = hands([line], { mode: 'build', lines: [{ scene: { id: 's', title: 'T', items: [line] }, line }] })
  h.s.start(); await tick()
  h.s.next(); await tick(); h.s.next(); await tick()
  expect(h.s.view().step!.label).toContain('From memory')
  h.s.prompt(); await tick(); await h.end()
  h.s.prompt(); await tick(); await h.end()
  expect(h.s.view().reveal).toBe(2)
  await h.say('Fetch the long ladder')
  expect(h.attempts).toEqual([{ score: 100, prompted: true }])
})
it('silences the replay before the microphone opens for another go', async () => {
  const h = hands([L('ned', 'The key is under the blue pot.')], { stopOnSlip: true })
  h.s.start(); await tick()
  await h.say('the money is in the red box')
  expect(h.phase()).toBe('feedback')
  h.s.hear(); await tick()
  h.s.again(); await tick()
  expect(h.listening()).toBe(true)
  await h.end()
  expect(h.phase()).toBe('yours')
})
it('waits when I ask to hear a line it was about to move on from', async () => {
  const line = L('ned', 'Fetch the ladder.')
  const h = hands([line], { mode: 'cues', lines: [{ scene: { id: 's', title: 'T', items: [line] }, line }] })
  h.s.start(); await tick(); await h.say('Fetch the ladder')
  h.s.hear(); await tick(); await h.nap()
  expect(h.phase()).toBe('feedback')
  h.s.next(); await tick()
  expect(h.phase()).toBe('finished')
})
it('treats two speeches with a beat between as one when skipping and going back', async () => {
  const a = L('ned', 'I have thought about it.'), b = L('ned', 'No.')
  const h = hands([a, D('Beat.'), b, L('ada', 'Oh.')])
  h.s.start(); await tick()
  h.s.next(); await tick()
  expect(h.spokenAloud).toEqual(['Oh.'])
  h.s.back(); await tick()
  expect(h.s.view().target).toBe('I have thought about it. No.')
})
it('forgets the trouble once it is running again, and still plays saved voices when offline', async () => {
  const played: string[] = []
  const h = hands([L('ada', 'First.'), L('ada', 'Second.'), L('ada', 'Third.')], { mode: 'listen' }, {
    audio: { ensure: async () => { throw Object.assign(new Error('Offline.'), { kind: 'network' }) }, prefetch: async () => {}, saved: async p => (p.text === 'Third.' ? new Blob(['x']) : undefined) },
    player: { play: async () => { played.push('clip'); return 'ended' }, speak: async t => { played.push(t); return 'ended' }, stop() {}, pause() {}, resume() {} },
  })
  h.s.start(); await tick(20)
  expect(played).toEqual(['First.', 'Second.', 'clip'])
  let fail = true
  const t = hands([L('ada', 'First.')], {}, { player: { play: async () => 'ended', speak: async () => { if (fail) throw new Error('No sound.'); return 'ended' }, stop() {}, pause() {}, resume() {} } })
  t.s.start(); await tick()
  expect(t.s.view()).toMatchObject({ phase: 'trouble', trouble: 'No sound.' })
  fail = false; t.s.resume(); await tick()
  expect(t.s.view().trouble).toBeUndefined()
})
it('says which line is only the cue, even when it’s mine', async () => {
  const mine = L('ned', 'I saw the light go out.'), line = L('ned', 'Then nothing at all for an hour.')
  const scene = { id: 's', title: 'T', items: [L('ada', 'And?'), mine, line] }
  const h = hands(scene.items, { mode: 'cues', lines: [{ scene, line }] })
  h.s.start(); await tick(); await h.end()
  expect(h.s.view()).toMatchObject({ item: mine, cue: true })
  await h.end()
  expect(h.s.view()).toMatchObject({ item: line, cue: false, phase: 'yours' })
})

it('doesn’t mark the half they had when they say nothing after the rest is given', async () => {
  const h = hands([L('ned', 'I walked the whole way home with the lamp unlit and the dog behind me.'), L('ada', 'And?')])
  h.s.start(); await tick()
  await h.say('I walked the whole way home line'); await h.end()
  await h.silence()
  expect(h.attempts).toEqual([])
  expect(h.s.view()).toMatchObject({ phase: 'yours', given: { mid: true } })
  await h.say('with the lamp unlit and the dog behind me')
  expect(h.attempts).toEqual([{ score: 100, prompted: true }])
})
it('never lets the marks for an earlier go replace a later one', async () => {
  const h = hands([L('ned', 'The boat is ready.'), L('ada', 'Then go.'), L('ned', 'I will.')])
  h.s.start(); await tick()
  const early = await h.stopTalking()
  h.s.back(); await tick()
  const later = await h.stopTalking()
  await later.marks('The boat is ready')
  await early.marks('The boat is')
  expect(h.attempts.map(a => a.score === 100)).toEqual([true, false])
  expect(h.s.view().results.map(r => r.grade.score)).toEqual([100])
  h.s.stop()
})
it('allows for a silence that is written in', async () => {
  const split: LineItem = { ...L('ned', ''), segs: [{ k: 'say', t: 'I have thought about it.' }, { k: 'dir', t: 'He sits.' }, { k: 'say', t: 'No.' }] }
  const asked = async (items: Scene['items']) => { const h = hands(items); h.s.start(); await tick(); const o = h.asked(); h.s.stop(); return o?.pauses }
  expect(await asked([split])).toBe(true)
  expect(await asked([L('ned', 'I have thought about it.'), D('Beat.'), L('ned', 'No.')])).toBe(true)
  expect(await asked([L('ned', 'I have thought about it.')])).toBe(false)
})
it('uses the recording of a line for “Line!” and “Hear it”, directions inside it or not', async () => {
  const split: LineItem = { ...L('ned', ''), segs: [{ k: 'say', t: 'I have thought about it.' }, { k: 'dir', t: 'He sits.' }, { k: 'say', t: 'No.' }] }
  const run = async (cfg: Partial<Config>, act: (h: ReturnType<typeof hands>) => Promise<void>) => {
    const keys: string[] = [], h = hands([split], cfg, { audio: { ensure: async p => { keys.push(p.key); return new Blob(['x']) }, prefetch: async () => {} } })
    h.s.start(); await tick(); await act(h); h.s.stop()
    return keys
  }
  const saved = await run({ mode: 'listen' }, async () => {})
  expect(saved).toHaveLength(1)
  expect((await run({}, async h => { h.s.prompt(); await tick(); h.s.prompt(); await tick() })).at(-1)).toBe(saved[0])
  expect(await run({ stopOnSlip: true }, async h => { await h.say('I haven’t'); h.s.hear(); await tick() })).toEqual(saved)
})
it('marks a line in a drill when Next is pressed before the marks are in', async () => {
  const items = [L('ned', 'The boat is ready.'), L('ned', 'Then we should go.')], scene = { id: 's', title: 'T', items }
  const h = hands(items, { mode: 'cues', help: 'hidden', lines: items.map(line => ({ scene, line })) })
  h.s.start(); await tick()
  const late = await h.stopTalking()
  expect(h.phase()).toBe('checking')
  h.s.next(); await late.marks('The boat is late')
  expect(h.attempts).toHaveLength(1)
  expect(h.phase()).not.toBe('feedback')
  h.s.stop()
})
it('gives the last line when asked, even while what was said is being checked', async () => {
  const h = hands([L('ned', 'The boat is ready.')])
  h.s.start(); await tick()
  await h.stopTalking()
  expect(h.phase()).toBe('checking')
  h.s.prompt(); await tick()
  expect(h.spokenAloud).toEqual([expect.stringMatching(/^The boat/)])
  h.s.stop()
})

it('goes by the words that were showing when a typed line was finished', async () => {
  const line = L('ned', 'The boat is ready.'), helps: string[] = []
  const h = hands([line], { help: 'hidden', onAttempt: (_, a) => { helps.push(a.help) } }, { listener: undefined })
  h.s.start(); await tick()
  h.s.setHelp('full'); h.s.typed('The boat is ready'); await tick()
  expect(helps).toEqual(['full'])
})
it('goes on past a line when Next was pressed and the check then fails, or they had asked for it', async () => {
  const items = [L('ned', 'The boat is ready.'), L('ned', 'Then we should go.')], scene = { id: 's', title: 'T', items }
  let no!: (e: Error) => void, starts = 0
  const h = hands(items, { mode: 'cues', help: 'hidden', lines: items.map(line => ({ scene, line })) }, { listener: { start: o => new Promise((_, bad) => { starts++; no = bad; if (starts === 1) o.onSpoken?.(1) }), finish() {}, cancel() {} } })
  h.s.start(); await tick()
  h.s.next(); no(new Error('offline')); await tick(); await h.end()
  expect([h.s.view().at, h.phase()]).toEqual([1, 'yours'])
  h.s.stop()
  const g = hands(items, { mode: 'cues', help: 'hidden', lines: items.map(line => ({ scene, line })) })
  g.s.start(); await tick()
  const late = await g.stopTalking(); g.s.next(); await late.marks('line'); await g.end()
  expect(g.s.view()).toMatchObject({ at: 1, reveal: 0 })
  g.s.stop()
})

// ---- found by playing scenes at random ----

it('Back from a line that follows a silent one', async () => {
  const h = hands([L('ada', 'Where were you all night?'), L('ned', 'Out by the pier.'), L('ada', '—'), L('ned', 'Do not look at me like that.')], { from: 3 })
  h.s.start(); await tick()
  expect(h.s.view()).toMatchObject({ at: 3, phase: 'yours' })
  const seen: number[] = []
  for (let i = 0; i < 4; i++) { h.s.back(); await tick(); seen.push(h.s.view().at) }
  expect({ seen, heard: h.spokenAloud }).toEqual({ seen: [1, 0, 0, 0], heard: expect.anything() })
})

const s1 = (items: any[]) => ({ id: 's', title: 'T', items })
it('Build: Next while the from-memory go is being checked', async () => {
  const line = L('ned', 'Fetch the long ladder.')
  const h = hands([line], { mode: 'build', lines: [{ scene: s1([line]), line }] })
  h.s.start(); await tick()
  await h.say('Fetch the long ladder'); await h.nap(); await h.say('Fetch the long ladder'); await h.nap()
  expect(h.s.view().step!.label).toContain('From memory')
  const late = await h.stopTalking(); expect(h.phase()).toBe('checking')
  h.s.next(); await late.marks('Fetch the long ladder')
  expect(h.attempts).toHaveLength(1)
})
for (const mode of ['cues', 'build'] as const) for (const how of ['stop', 'pause'] as const) it(`${mode}: ${how} while being checked`, async () => {
  const line = L('ned', 'Go now.')
  const h = hands([line], { mode, step: 9, lines: [{ scene: s1([line]), line }] })
  h.s.start(); await tick()
  const late = await h.stopTalking(); expect(h.phase()).toBe('checking')
  h.s[how](); await late.marks('Go now')
  expect(h.attempts).toHaveLength(1)
})
it('run with stopOnSlip: stop while being checked', async () => {
  const h = hands([L('ned', 'Go now.')], { stopOnSlip: true })
  h.s.start(); await tick()
  const late = await h.stopTalking(); h.s.stop(); await late.marks('Go now')
  expect(h.attempts).toHaveLength(1)
})

const clip = (t: string) => Object.assign(new Blob([t]), { t })
/** Clips arrive when told; what plays goes on until stopped. */
function slow(items: Scene['items'], cfg: Partial<Config> = {}) {
  const wanted: { text: string; give: () => void }[] = [], log: string[] = []
  let now: string | undefined, end: (() => void) | undefined
  const h = hands(items, cfg, {
    audio: { ensure: p => new Promise(ok => { wanted.push({ text: p.plain, give: () => ok(clip(p.plain)) }) }), prefetch: async () => {} },
    player: { play: b => { end?.(); now = (b as any).t; log.push(`play ${now}`); return new Promise(ok => { end = () => { end = undefined; now = undefined; ok('ended') } }) }, speak: async () => 'ended', stop() { end?.() }, pause() {}, resume() {} },
  })
  return { ...h, wanted, log, playing: () => now }
}
it('resume after a pause during fetching, once the words came back as nothing', async () => {
  const h = slow([L('ned', 'Out by the pier all night.'), L('ada', 'And who was there with you?'), L('ned', 'Nobody at all.')])
  h.s.start(); await tick()
  const late = await h.stopTalking()          // said it; Ada's clip is being fetched
  h.s.pause(); await tick()
  await late.marks(''); h.wanted[0].give(); await tick()    // no words could be made out; then the clip arrives
  expect(h.phase()).toBe('paused')
  h.s.resume(); await tick()
  expect({ phase: h.phase(), mic: h.listening(), playing: h.playing(), item: (h.s.view().item as any).segs[0].t }).toEqual({ phase: 'yours', mic: true, playing: undefined, item: 'Out by the pier all night.' })
})
it('the same, paused in a beat', async () => {
  const h = slow([L('ned', 'Out by the pier all night.'), D('Beat.'), L('ada', 'And who was there with you?'), L('ned', 'Nobody at all.')])
  h.s.start(); await tick()
  const late = await h.stopTalking()
  await h.nap(2); h.s.pause(); await tick()
  await h.nap(1); await late.marks('')
  h.s.resume(); await tick(); await h.nap(5)
  const v = h.s.view()
  expect({ phase: h.phase(), mic: h.listening(), at: v.at, item: (v.item as any).segs?.[0].t }).toEqual({ phase: 'yours', mic: true, at: 0, item: 'Out by the pier all night.' })
})
it('goes back a line from the end of a section', async () => {
  const h = hands([L('ada', 'Well?'), L('ned', 'The boat is ready.')])
  h.s.start(); await tick(); await h.end(); await h.stopTalking()
  expect(h.phase()).toBe('checking')
  h.s.next(); await tick(); expect(h.phase()).toBe('checking')
  h.s.back(); await tick()
  expect(h.s.view().at).toBe(1)
})
