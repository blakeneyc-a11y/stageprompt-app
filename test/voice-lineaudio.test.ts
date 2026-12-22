import { describe, expect, it, vi } from 'vitest'
import type { Character, DirItem, LineItem, Play, Seg } from '../src/core/types'
import { VoiceError, type TtsRequest } from '../src/voice/elevenlabs'
import { audioKey, createLineAudio, estimate, planScene, tagFor, tidy, ttsText, type AudioStore, type PlanItem } from '../src/voice/lineaudio'

let id = 0
/** "(…)" becomes a direction, the rest speech. */
const line = (who: string, text: string): LineItem => ({
  id: `l${++id}`, kind: 'line', who: who.split('+'),
  segs: text.split(/(\([^)]*\))/).filter(s => s.trim()).map((t): Seg => ({ k: t.startsWith('(') ? 'dir' : 'say', t })),
})
const dir = (text: string): DirItem => ({ id: `d${++id}`, kind: 'dir', text })
const say = (t: string) => ttsText(line('a', t))

describe('ttsText', () => {
  it.each([
    ['(whispering) Come here.', '[whispers] Come here.'],
    ['Come here. (She whispers.) Quick!', 'Come here. [whispers] Quick!'],
    ['Oh! (laughs) You fool.', 'Oh! [laughs] You fool.'],
    ['Fine. (sighs)', 'Fine. [sighs]'],
    ['Fine. (quietly)', 'Fine.'],
    ['(To Ned, shouting) Get out!', '[shouting] Get out!'],
    ['(crying out) Stop!', '[shouting] Stop!'],
    ['(picks up the lamp) Look.', 'Look.'],
    ['(not laughing) Funny.', 'Funny.'],
    ['(to Ned, who is crying) Hush.', 'Hush.'],
    ['(Nell sighs.) Well then.', 'Well then.'],
    ['(Suddenly laughs) Well then.', '[laughs] Well then.'],
    ['Wait. (Pause.) No.', 'Wait. … No.'],
    ['I was -- well . . . you know --', 'I was — well… you know —'],
    ['We sailed at 6–7 knots, [sic] *really*.', 'We sailed at 6–7 knots, sic really.'],
    ['. . .', ''],
    ['(exits)', ''],
  ])('%s → %s', (from, to) => expect(say(from)).toBe(to))
  it('can keep directions as words', () => {
    expect(ttsText(line('a', '(Lifting the lamp) Look.'), { withDirections: true })).toBe('Lifting the lamp. Look.')
  })
  it('keeps hyphenated words and ignores long directions', () => {
    expect(tidy('a well-worn  coat')).toBe('a well-worn coat')
    expect(tagFor('(crossing to the far window and looking out at the sea laughs)')).toBeUndefined()
  })
})

const person = (i: string, voiceId?: string): Character => ({
  id: i, name: i, colour: 0, brief: { gender: 'male', age: 'middle', traits: [] },
  ...(voiceId && { voice: { provider: 'elevenlabs' as const, voiceId, name: voiceId } }),
})
const play: Play = {
  id: 'p1', title: '', characters: [person('ned', 'V1'), person('nell', 'V2'), person('tom')], scenes: [], me: 'ned', createdAt: 0, updatedAt: 0,
  narrator: { brief: { gender: 'neutral', age: 'middle', traits: [] }, voice: { provider: 'elevenlabs', voiceId: 'N', name: 'N' } },
}
const items = [dir('(Night. A lamp.)'), line('nell', 'Who is there?'), line('ned', 'Only me.'), line('nell', '(whispers) Hush. (She lifts the lamp.) Look.'), line('ned+nell', 'Oh!')]
const v4 = { voiceModel: 'eleven_v4' as const, readDirections: false }

describe('planScene', () => {
  it('leaves out my lines and directions, and passes the cue as context', () => {
    const p = planScene(items, play, v4)
    expect(p.map(x => x.text)).toEqual(['Who is there?', '[whispers] Hush. Look.'])
    expect(p[1]).toMatchObject({ previousText: 'Only me.', characterId: 'nell', plain: 'Hush. Look.', kind: 'line', voiceIndex: 1 })
  })
  it('includes mine when listening', () => {
    expect(planScene(items, play, v4, { includeMe: true }).map(x => x.voice?.voiceId)).toEqual(['V2', 'V1', 'V2', 'V1'])
  })
  it('gives directions to the narrator', () => {
    const p = planScene(items, play, { ...v4, readDirections: true })
    expect(p.map(x => [x.voice?.voiceId, x.text])).toEqual([
      ['N', 'Night. A lamp.'], ['V2', 'Who is there?'], ['N', 'whispers.'], ['V2', '[whispers] Hush.'], ['N', 'She lifts the lamp.'], ['V2', 'Look.'],
    ])
    expect(p[3].nextText).toBe('Look.')
  })
})

describe('keys and cost', () => {
  it('is stable, and changes with anything that changes the sound', () => {
    const k = audioKey('V', 'eleven_v4', 'Hello')
    expect(audioKey('V', 'eleven_v4', 'Hello')).toBe(k)
    const others = [audioKey('W', 'eleven_v4', 'Hello'), audioKey('V', 'eleven_v4_turbo', 'Hello'), audioKey('V', 'eleven_v4', 'Hello.'), audioKey('V', 'eleven_v4', 'Hello', { stability: 0.4, similarity_boost: 0.75 })]
    expect(new Set([k, ...others]).size).toBe(5)
    expect(new Set(Array.from({ length: 5000 }, (_, i) => audioKey('V', 'eleven_v4', `line ${i}`))).size).toBe(5000)
  })
  it('counts repeats once, skips what is saved, halves Turbo', () => {
    const twice = [line('nell', 'Ten chars.'), line('nell', 'Ten chars.'), line('nell', 'Hey!')]
    const p = planScene(twice, play, v4)
    expect(estimate(p, new Set())).toEqual({ total: 2, toBuy: 2, credits: 14 })
    expect(estimate(p, new Set([p[0].key]))).toEqual({ total: 2, toBuy: 1, credits: 4 })
    expect(estimate(planScene(twice, play, { ...v4, voiceModel: 'eleven_v4_turbo' }), new Set()).credits).toBe(7)
  })
})

const setup = (tts: (r: TtsRequest) => Promise<Blob> = async r => new Blob([r.text])) => {
  const kept = new Map<string, Blob>()
  const store: AudioStore = { getAudio: async k => kept.get(k), putAudio: vi.fn(async (k: string, b: Blob) => { kept.set(k, b) }), audioKeys: async () => new Set(kept.keys()) }
  const spy = vi.fn(tts)
  return { kept, store, spy, audio: createLineAudio({ tts: spy }, store) }
}
const plan = (...texts: string[]): PlanItem[] => planScene(texts.map(t => line('nell', t)), play, v4)

describe('line audio', () => {
  it('pays once, even when asked twice at once', async () => {
    const { audio, spy, store } = setup()
    const [a] = plan('Hello')
    await Promise.all([audio.ensure(a), audio.ensure(a)])
    await audio.ensure(a)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(store.putAudio).toHaveBeenCalledWith(a.key, expect.any(Blob), { chars: 5, playId: 'p1' })
  })
  it('keeps a paid clip when the device is full', async () => {
    const { audio, spy, store } = setup()
    store.putAudio = async () => { throw new Error('QuotaExceededError') }
    const [a] = plan('Hello')
    await audio.ensure(a); await audio.ensure(a)
    expect(spy).toHaveBeenCalledTimes(1)
  })
  it('makes a waiting clip urgent once it is needed', async () => {
    let let_go = () => {}
    const { audio, spy } = setup(() => new Promise(ok => { let_go = () => ok(new Blob(['x'])) }))
    const [a] = plan('Hello')
    const early = audio.prefetch([a])
    await vi.waitFor(() => expect(spy).toHaveBeenCalled())
    expect(spy.mock.calls[0][0].urgency).toEqual({ now: false })
    const needed = audio.ensure(a)
    expect(spy.mock.calls[0][0].urgency).toEqual({ now: true })
    let_go()
    await Promise.all([early, needed])
  })
  it('prefetches only a few and swallows errors, and tries again later', async () => {
    let fail = true
    const { audio, spy } = setup(async () => { if (fail) throw new VoiceError('network', 'x'); return new Blob(['x']) })
    const p = plan('a1', 'b2', 'c3', 'd4', 'e5', 'f6')
    await audio.prefetch(p)
    expect(spy).toHaveBeenCalledTimes(4)
    fail = false
    await audio.ensure(p[0])
    expect(spy).toHaveBeenCalledTimes(5)
  })
  it('says so when nobody has been cast', async () => {
    const { audio } = setup()
    await expect(audio.ensure(planScene([line('tom', 'Hi')], play, v4)[0])).rejects.toMatchObject({ kind: 'voice-missing' })
  })
  it('buys everything missing, with progress', async () => {
    const { audio, spy } = setup()
    const p = plan('One', 'Two', 'Three', 'One')
    await audio.ensure(p[0])
    const seen: number[] = []
    const r = await audio.buyAll(p, x => seen.push(x.done))
    expect(r).toMatchObject({ bought: 2, credits: 8, failed: [] })
    expect(seen).toEqual([0, 1, 2])
    expect(spy).toHaveBeenCalledTimes(3)
  })
  it('stops at once when credits run out, carries on past one bad line', async () => {
    const broke = setup(async r => { if (r.text === 'Two') throw new VoiceError('out-of-credits', 'x'); return new Blob(['x']) })
    const r = await broke.audio.buyAll(plan('One', 'Two', 'Three', 'Four', 'Five', 'Six'))
    expect(r.stopped?.kind).toBe('out-of-credits')
    expect(broke.spy.mock.calls.length).toBeLessThan(5)
    const odd = setup(async r => { if (r.text === 'Two') throw new VoiceError('other', 'x'); return new Blob(['x']) })
    const r2 = await odd.audio.buyAll(plan('One', 'Two', 'Three'))
    expect([r2.bought, r2.failed.map(f => f.item.text), r2.stopped]).toEqual([2, ['Two'], undefined])
  })
  it('stops when asked but saves what was under way', async () => {
    const ctl = new AbortController()
    const { audio, kept } = setup(async () => { ctl.abort(); return new Blob(['x']) })
    const r = await audio.buyAll(plan('One', 'Two', 'Three', 'Four'), undefined, ctl.signal)
    expect(r.cancelled).toBe(true)
    expect(kept.size).toBe(r.bought)
    expect(r.bought).toBeLessThanOrEqual(2)
  })
})
