import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type LineItem, type Play, type Scene } from '../src/core/types'
import { buildSteps, createSession, namesIn, opening, saidOnce, type Config, type Deps } from '../src/stage/session'

let n = 0
const L = (who: string, t: string): LineItem => ({ id: `l${++n}`, kind: 'line', who: [who], segs: [{ k: 'say', t }] })
const D = (text: string) => ({ id: `d${++n}`, kind: 'dir' as const, text })
const brief = { gender: 'neutral' as const, age: 'middle' as const, traits: [] }
function make(items: Scene['items']) {
  const scene: Scene = { id: 's', title: 'Test', items }
  const play: Play = { id: 'p', title: 'P', me: ['ned'], characters: [{ id: 'ned', name: 'Ned', brief, colour: 0 }, { id: 'ada', name: 'Ada', brief, colour: 1 }], scenes: [scene], narrator: { brief }, createdAt: 0, updatedAt: 0 }
  return { scene, play }
}
/** A stage where the actor's replies come from a script. */
function rig(items: Scene['items'], replies: string[], cfg: Partial<Config> = {}, opts: { background?: boolean; lag?: number; spoke?: boolean } = {}) {
  const { scene, play } = make(items)
  const log: string[] = []
  const attempts: { id: string; score: number; prompted: boolean }[] = []
  let cancel: (() => void) | undefined
  const deps: Deps = {
    sleep: async () => { await new Promise(r => setTimeout(r, 0)) },
    player: { play: async () => 'ended', speak: async t => { log.push(t); await new Promise(r => setTimeout(r, 2)); return 'ended' }, stop() {}, pause() {}, resume() {} },
    listener: {
      start: o => new Promise(ok => {
        cancel = () => ok({ said: '', ms: 0, cancelled: true })
        if (!replies.length) return // actor has walked off
        const said = replies.shift()!
        log.push(`<${said}>`)
        setTimeout(() => {
          if (said && opts.background !== false) { cancel = undefined; o.onSpoken?.(1000) }
          setTimeout(() => ok({ said: said === '~' ? '' : said, ms: 1000, spoke: opts.spoke }), opts.lag ?? 1)
        }, 1)
      }),
      finish() {}, cancel: () => cancel?.(),
    },
  }
  const s = createSession({ play, scene, mode: 'run', help: 'full', settings: DEFAULT_SETTINGS, onAttempt: (l, a) => attempts.push({ id: l.id, score: a.score, prompted: a.prompted }), ...cfg }, deps)
  const until = (f: () => boolean) => new Promise<void>((ok, no) => {
    const t0 = Date.now(), t = setInterval(() => { if (f()) { clearInterval(t); ok() } else if (Date.now() - t0 > 2500) { clearInterval(t); no(new Error(`stuck in ${s.view().phase}: ${log.join(' | ')}`)) } }, 2)
  })
  return { s, log, attempts, until }
}
const done = (r: ReturnType<typeof rig>) => r.until(() => r.s.view().phase === 'finished')

describe('running a scene', () => {
  it('plays the others, hears me, and marks every line of mine', async () => {
    const r = rig([L('ada', 'Where were you?'), L('ned', 'Out by the pier.'), L('ada', 'Again?'), L('ned', 'The boats came in early.')], ['Out by the pier', 'The boats came in late'])
    r.s.start(); await done(r)
    expect(r.log).toEqual(['Where were you?', '<Out by the pier>', 'Again?', '<The boats came in late>'])
    expect(r.attempts.map(a => a.score === 100)).toEqual([true, false])
    expect(r.s.view().results).toHaveLength(2)
  })
  it('comes back and gives the line when I call for it, even if the scene had moved on', async () => {
    const r = rig([L('ned', 'I never sold the horse.'), L('ada', 'You did, and cheaply too.')], ['line', 'I never sold the horse'], {}, { lag: 1 })
    r.s.start(); await done(r)
    expect(r.log.filter(x => x.startsWith('<'))).toEqual(['<line>', '<I never sold the horse>'])
    expect(r.attempts).toEqual([{ id: expect.any(String), score: 100, prompted: true }])
    expect(r.log.at(-1)).toBe('You did, and cheaply too.')
  })
  it('keeps the half I had when I dry in the middle', async () => {
    const r = rig([L('ned', 'I walked the whole way home with the lamp unlit.')], ['I walked the whole way home line', 'with the lamp unlit'])
    r.s.start(); await done(r)
    expect(r.attempts).toHaveLength(1)
    expect(r.attempts[0].score).toBeGreaterThanOrEqual(97)
    expect(r.attempts[0].prompted).toBe(true)
  })
  it('hears two speeches of mine split by a beat as one breath, and marks them apart', async () => {
    const a = L('ned', 'I have thought about it.'), b = L('ned', 'The answer is still no.')
    const r = rig([L('ada', 'Well?'), a, D('Beat.'), b, L('ada', 'Fine.')], ['I have thought about it the answer is still no'])
    r.s.start(); await done(r)
    expect(r.attempts).toEqual([{ id: a.id, score: 100, prompted: false }, { id: b.id, score: 100, prompted: false }])
    expect(r.log.at(-1)).toBe('Fine.')
  })
  it('shows how the line starts after a silence, then stops after a second one', async () => {
    const r = rig([L('ned', 'Hand me the rope and stand well back.'), L('ada', 'Here.')], ['', ''], {}, { background: false })
    r.s.start(); await r.until(() => r.s.view().phase === 'paused')
    expect(r.s.view().reveal).toBe(1)
    expect(r.attempts).toHaveLength(0)
  })
  it('waits for me to fix a slip when asked to', async () => {
    const r = rig([L('ned', 'The key is under the blue pot.'), L('ada', 'Thanks.')], ['the money is in the red box', 'The key is under the blue pot'], { stopOnSlip: true })
    r.s.start(); await r.until(() => r.s.view().phase === 'feedback')
    expect(r.log).not.toContain('Thanks.')
    r.s.again(); await done(r)
    expect(r.attempts.map(a => a.score)).toEqual([expect.any(Number), 100])
  })
  it('can be paused, moved and stopped at any point', async () => {
    const r = rig([L('ada', 'One.'), L('ada', 'Two.'), L('ned', 'Three.')], [])
    r.s.start(); r.s.pause()
    expect(r.s.view().phase).toBe('paused')
    r.s.resume(); r.s.next(); r.s.next()
    await r.until(() => r.s.view().phase === 'yours')
    r.s.back(); await r.until(() => r.s.view().phase === 'yours')
    r.s.stop()
  })
  it('goes on with device voices when a clip cannot be made', async () => {
    const { scene, play } = make([L('ada', 'Hello there.')])
    play.characters[1].voice = { provider: 'elevenlabs', voiceId: 'v', name: 'V' }
    const said: string[] = []
    const s = createSession({ play, scene, mode: 'listen', help: 'full', settings: DEFAULT_SETTINGS }, {
      player: { play: async () => 'ended', speak: async t => { said.push(t); return 'ended' }, stop() {}, pause() {}, resume() {} },
      audio: { ensure: async () => { throw Object.assign(new Error('You’re out of credits.'), { kind: 'out-of-credits' }) }, prefetch: async () => {} },
    })
    s.start()
    await new Promise(r => setTimeout(r, 30))
    expect(said).toEqual(['Hello there.'])
    expect(s.view().notice).toContain('out of credits')
  })
})

describe('drills', () => {
  it('gives the cue, marks me, and brings missed lines back round', async () => {
    const a = L('ned', 'Not on a Sunday, no.'), b = L('ned', 'He drowned in March.')
    const items = [L('ada', 'Would you sell it?'), a, L('ada', 'And your brother, what of him?'), b]
    const { scene } = make(items)
    const r = rig(items, ['maybe on Tuesday then', 'He drowned in March', 'Not on a Sunday no'], { mode: 'cues', help: 'hidden', lines: [{ scene, line: a }, { scene, line: b }] })
    r.s.start(); await r.until(() => r.s.view().phase === 'feedback' && r.s.view().last!.grade.score < 90)
    r.s.next(); await done(r)
    expect(r.attempts.map(x => x.score >= 95)).toEqual([false, true, true])
    expect(r.log.filter(x => x === 'Would you sell it?')).toHaveLength(2)
  })
  it('builds a speech up phrase by phrase and only counts the last go', async () => {
    const line = L('ned', 'When the tide turned we were still out past the point, and nobody had thought to bring a light. We rowed by the sound of the bell.')
    const steps = buildSteps(line.segs[0].t)
    expect(steps.at(-1)).toMatchObject({ fade: 1, whole: true, text: line.segs[0].t })
    const { scene } = make([line])
    const r = rig([line], steps.map(s => s.text), { mode: 'build', lines: [{ scene, line }] })
    r.s.start(); await done(r)
    expect(r.attempts).toEqual([{ id: line.id, score: 100, prompted: false }])
  })
})

it('finds names worth spelling out, and leaves sentence openings alone', () => {
  const { play } = make([])
  expect(namesIn('He went to Lake Superior with Ada. Then home.', play)).toEqual(['Lake Superior', 'Ada'])
})
it('prompts with a few words, never the lot', () => {
  expect(opening('What?')).toBe('What?')
  expect(opening('I never sold the horse.').split(' ').length).toBeLessThan(5)
})

describe('cues, parts and places', () => {
  it('does not say back a line they have only just said', async () => {
    const items = [L('ada', 'Did you lock the door?'), L('ned', 'Why?'), L('ada', 'Well?'), L('ned', 'Yes, I did.')]
    const scene = make(items).scene, mine = [items[1], items[3]].map(line => ({ scene, line: line as LineItem }))
    const r = rig(items, ['Why', 'Yes I did'], { mode: 'cues', lines: mine })
    r.s.start(); await done(r)
    expect(r.log).toEqual(['Did you lock the door?', '<Why>', 'Well?', '<Yes I did>'])
    // Out of order, the short cue still needs it.
    const back = rig(items, ['Yes I did', 'Why'], { mode: 'cues', lines: [...mine].reverse() })
    back.s.start(); await done(back)
    expect(back.log.slice(0, 2)).toEqual(['Why?', 'Well?'])
  })
  it('counts a short line once when the recogniser writes it twice', async () => {
    const r = rig([L('ada', 'He’s gone.'), L('ned', 'Why?')], ['Why? Why?'])
    r.s.start(); await done(r)
    expect(r.attempts.map(a => a.score)).toEqual([100])
    expect(saidOnce('No no no', 'No.')).toBe('No')
    expect(saidOnce('No, no.', 'No. No.')).toBe('No, no.')
    expect(saidOnce('Why not', 'Why?')).toBe('Why not')
  })
  it('moves on from a word it heard but couldn’t make out, instead of giving it', async () => {
    const items = [L('ada', 'He’s gone.'), L('ned', 'Why?'), L('ada', 'Nobody knows the reason.'), L('ned', 'Then ask him.')], scene = make(items).scene
    const r = rig(items, ['', 'Then ask him'], { mode: 'cues', lines: [items[1], items[3]].map(line => ({ scene, line: line as LineItem })) }, { spoke: true })
    r.s.start(); await done(r)
    expect(r.log).toEqual(["He's gone.", '<>', 'Nobody knows the reason.', '<Then ask him>'])
    expect(r.attempts).toHaveLength(1)
  })
  it('plays each character at their own speed', async () => {
    const { play } = make([]), rates: (number | undefined)[] = []
    const items = [L('ada', 'One.'), L('ned', 'Two.')], scene = { id: 's', title: 'T', items }
    const s = createSession({ play: { ...play, me: undefined, characters: play.characters.map(c => (c.id === 'ada' ? { ...c, pace: 1.2 } : c)) }, scene, mode: 'listen', help: 'full', settings: { ...DEFAULT_SETTINGS, speed: 1.1 } },
      { sleep: async () => {}, player: { play: async () => 'ended', speak: async (_t, _b, _i, rate) => { rates.push(rate); return 'ended' }, stop() {}, pause() {}, resume() {} } })
    s.start(); await new Promise(r => setTimeout(r, 30))
    expect(rates.map(r => +r!.toFixed(2))).toEqual([1.32, 1.1])
  })
  const two = (first: Scene['items'], second: Scene['items'], replies: string[], cfg: Partial<Config> = {}, act = 'One') => {
    const r = make(second), before: Scene = { id: 'before', act: 'One', title: 'Before', items: first }
    r.scene.act = act
    return rig(second, replies, { play: { ...r.play, scenes: [before, r.scene] }, scene: r.scene, ...cfg })
  }
  it('leads into a scene that opens on me with the end of the one before', async () => {
    const r = two([L('ada', 'Here he comes.')], [L('ned', 'Morning, all.')], ['Morning all'])
    r.s.start(); await done(r)
    expect(r.log).toEqual(['Here he comes.', '<Morning all>'])
  })
  it('does the same in cues, but not across an interval', async () => {
    const mine = L('ned', 'Morning, all.'), run = (act: string) => {
      const items = [mine], r = make(items); r.scene.act = act
      return rig(items, ['Morning all'], { play: { ...r.play, scenes: [{ id: 'before', act: 'One', title: 'B', items: [L('ada', 'Here he comes.')] }, r.scene] }, scene: r.scene, mode: 'cues', lines: [{ scene: r.scene, line: mine }] })
    }
    const same = run('One'); same.s.start(); await done(same)
    expect(same.log[0]).toBe('Here he comes.')
    const later = run('Two'); later.s.start(); await done(later)
    expect(later.log).toEqual(['<Morning all>'])
  })
  it('keeps two parts of mine apart when they talk to each other', async () => {
    const items = [L('ned', 'Who goes there?'), L('ada', 'Only me, sir.')], { play } = make(items)
    const r = rig(items, ['Who goes there', 'Only me sir'], { play: { ...play, me: ['ned', 'ada'] } })
    r.s.start(); await done(r)
    expect(r.attempts.map(a => a.score)).toEqual([100, 100])
  })
  it('waits for a tap on lines said in the room, and marks nothing', async () => {
    const r = rig([L('ned', 'Who goes there?'), L('ada', 'Only me.')], [], { live: true })
    r.s.start(); await r.until(() => r.s.view().phase === 'yours')
    expect(r.log).toEqual([])
    r.s.done(); await done(r)
    expect(r.log).toEqual(['Only me.'])
    expect(r.s.view().results).toEqual([])
  })
  it('skips to the cue for my next line, and can stop early', async () => {
    const r = rig([L('ada', 'One.'), L('ada', 'Two.'), L('ada', 'Three.'), L('ned', 'Four, I think.'), L('ada', 'Five.')], ['Four I think'])
    r.s.start(); r.s.skipToMine()
    await r.until(() => r.attempts.length > 0)
    expect(r.log).toContain('Three.'); expect(r.log).not.toContain('Two.')
    expect(r.s.view().moreOfMine).toBe(false)
    r.s.finish(); await done(r)
    expect(r.s.view().results).toHaveLength(1)
  })
  it('picks a speech up at the step they left', async () => {
    const line = L('ned', 'The boats came in early, and nobody was there to meet them but the dog and me.'), { scene } = make([line])
    const r = rig([line], [], { mode: 'build', lines: [{ scene, line }], step: 2 })
    r.s.start(); await r.until(() => r.s.view().phase === 'yours')
    expect(r.s.view().step?.at).toBe(2)
  })
})

describe('bugs found in the December check', () => {
  const eight = 'I left the boat tied up by the wall.'
  it('comes back to a whole line when all it heard was a noise', async () => {
    const r = rig([L('ada', 'Well?'), L('ned', eight), L('ada', 'Good.')], ['~', eight])
    const start = r.log.length
    // "~" is a cough: sound, but no words.
    r.s.start(); await done(r)
    expect(r.log.slice(start).filter(x => x.startsWith('<'))).toEqual(['<~>', `<${eight}>`])
    expect(r.attempts).toEqual([{ id: expect.any(String), score: 100, prompted: false }])
  })
  it('goes on, and says so, when it still can’t make the line out', async () => {
    const r = rig([L('ned', eight), L('ada', 'Good.'), L('ada', 'Bye.')], ['~', '~']), notices: (string | undefined)[] = []
    r.s.subscribe(() => notices.push(r.s.view().notice))
    r.s.start(); await done(r)
    expect(r.attempts).toEqual([])
    expect(notices.some(n => /Take that line again/.test(n ?? ''))).toBe(true)
    expect(notices.some(n => /isn’t marked/.test(n ?? ''))).toBe(true)
  })
  it('plays on after a clip fails during a pause', async () => {
    const { scene, play } = make([L('ada', 'One two three.'), L('ada', 'Four.')])
    let fail: ((e: Error) => void) | undefined, plays = 0
    const s = createSession({ play, scene, mode: 'run', help: 'full', settings: DEFAULT_SETTINGS }, {
      sleep: async () => {}, player: { play: async () => 'ended', speak: () => (plays++ ? Promise.resolve('ended' as const) : new Promise((_, no) => { fail = no })), stop() {}, pause() {}, resume() {} },
    })
    s.start()
    const wait = async (f: () => boolean) => { for (let i = 0; i < 400 && !f(); i++) await new Promise(r => setTimeout(r, 2)); expect(f()).toBe(true) }
    await wait(() => !!fail)
    s.pause(); fail!(new Error('lost'))
    await wait(() => s.view().phase === 'trouble')
    s.resume()
    await wait(() => s.view().phase === 'finished')
  })
  it('asks for the line being waited for before the ones after it', async () => {
    const { scene, play } = make([L('ada', 'First.'), L('ada', 'Second.'), L('ada', 'Third.')])
    for (const c of play.characters) c.voice = { provider: 'elevenlabs', voiceId: c.id, name: c.id }
    const asked: string[] = []
    const s = createSession({ play, scene, mode: 'run', help: 'full', settings: DEFAULT_SETTINGS }, {
      sleep: async () => {}, player: { play: async () => 'ended', speak: async () => 'ended', stop() {}, pause() {}, resume() {} },
      audio: { ensure: async p => { asked.push(p.plain); return new Blob(['x']) }, prefetch: async ps => { asked.push(...ps.map(p => p.plain)) } },
    })
    s.start()
    await new Promise(r => setTimeout(r, 30))
    expect(asked[0]).toBe('First.')
  })
})

it('asks for a line of a few words once in Build, not three times', async () => {
  const line = L('ned', 'Right here.'), cue = L('ada', 'Where did you find him?')
  expect(buildSteps('Right here.')).toEqual([{ text: 'Right here.', fade: 1, label: 'From memory, on your cue', whole: true }])
  const { scene } = make([cue, line])
  const r = rig([cue, line], ['Right here'], { mode: 'build', lines: [{ scene, line }] })
  r.s.start(); await done(r)
  expect(r.log).toEqual(['Where did you find him?', '<Right here>'])
  expect(r.attempts).toEqual([{ id: line.id, score: 100, prompted: false }])
})
