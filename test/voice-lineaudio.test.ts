import { describe, expect, it, vi } from 'vitest'
import type { Character, DirItem, LineItem, Play, Seg } from '../src/core/types'
import { VoiceError, type TtsRequest } from '../src/voice/elevenlabs'
import { audioKey, createLineAudio, estimate, keysFor, lineParts, planScene, tagFor, tidy, ttsText, type AudioStore, type PlanItem } from '../src/voice/lineaudio'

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
  id: 'p1', title: '', characters: [person('ned', 'V1'), person('nell', 'V2'), person('tom')], scenes: [], me: ['ned'], createdAt: 0, updatedAt: 0,
  narrator: { brief: { gender: 'neutral', age: 'middle', traits: [] }, voice: { provider: 'elevenlabs', voiceId: 'N', name: 'N' } },
}
const items = [dir('(Night. A lamp.)'), line('nell', 'Who is there?'), line('ned', 'Only me.'), line('nell', '(whispers) Hush. (She lifts the lamp.) Look.'), line('ned+nell', 'Oh!')]
const v4 = { voiceModel: 'eleven_v4' as const, readDirections: false }

describe('planScene', () => {
  it('leaves out my lines and directions, and passes the cue as context to longer ones', () => {
    const p = planScene(items, play, v4)
    expect(p.map(x => x.text)).toEqual(['Who is there?', '[whispers] Hush. Look.'])
    expect(p[1]).toMatchObject({ characterId: 'nell', plain: 'Hush. Look.', kind: 'line', voiceIndex: 1 })
    // A few words with text around them is what the voices say twice, so only longer lines get any.
    expect(p[1].previousText).toBeUndefined()
    expect(planScene([line('ned', 'Only me.'), line('nell', 'Then come in out of the rain.')], play, v4, { includeMe: true })[1].previousText).toBe('Only me.')
  })
  it('includes mine when listening', () => {
    expect(planScene(items, play, v4, { includeMe: true }).map(x => x.voice?.voiceId)).toEqual(['V2', 'V1', 'V2', 'V1'])
  })
  it('gives directions to the narrator', () => {
    const p = planScene(items, play, { ...v4, readDirections: true })
    expect(p.map(x => [x.voice?.voiceId, x.text])).toEqual([
      ['N', 'Night. A lamp.'], ['V2', 'Who is there?'], ['N', 'whispers.'], ['V2', '[whispers] Hush.'], ['N', 'She lifts the lamp.'], ['V2', 'Look.'],
    ])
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

const acted = (text: string, acting: string, take?: number): LineItem => ({ ...line('nell', text), acting, ...(take !== undefined && { take }) })
const parts = (text: string, acting: string, read = false) => lineParts(acted(text, acting), read).map(p => (p.by === 'narrator' ? `N: ${p.text}` : p.text))

describe('overlap marks', () => {
  it.each([
    ['I never / said that.', 'I never said that.'], ['I never /said that.', 'I never said that.'], ['I never/ said that.', 'I never said that.'],
    ['Well,/you did.', 'Well, you did.'], ['You did./', 'You did.'], ['/Stop', 'Stop'], ['It is either/or, 24/7.', 'It is either/or, 24/7.'],
  ])('%s → %s', (from, to) => expect(tidy(from)).toBe(to))
})

describe('acting notes', () => {
  it.each([
    ['Fine. Why wouldn’t I be?', '[brightly, covering] Fine. [short pause] Why WOULDN\'T I be?', "[brightly, covering] Fine. [short pause] Why WOULDN'T I be?"],
    ['Come here -- now', '[low]Come here… now!', '[low] Come here… now!'],
    ['Fine (laughs).', 'Fine [a small laugh].', 'Fine [a small laugh].'],
    ['I never / said that.', '[sharp] I never / said that.', '[sharp] I never said that.'],
    ['Go.', '<break time="2s"/>[flat {x} <i>] Go. {aside}', '[flat] Go.'],
    ['Go.', '[…] Go. [quietly]', 'Go.'],
    ['Go. (sighs)', '[flat] Go. [sighs]', '[flat] Go. [sighs]'],
    ['(sighs)', '[a long sigh]', '[a long sigh]'],
  ])('%s', (text, acting, out) => expect(parts(text, acting)).toEqual([out]))
  it('falls back to the script when the words differ or a bracket is broken', () => {
    expect(parts('(whispers) Come here.', '[boldly] Come over here.')).toEqual(['[whispers] Come here.'])
    expect(parts('(whispers) Come here.', '[boldly Come here.')).toEqual(['[whispers] Come here.'])
    expect(parts('(whispers) Come here.', '')).toEqual(['[whispers] Come here.'])
    expect(parts('...', '[short pause]')).toEqual([])
  })
  it('keeps a note short, cut between words', () => {
    const [t] = parts('Go.', `[${'slow and '.repeat(20)}sad] Go.`)
    expect(t).toMatch(/^\[slow and .*(slow|and)\] Go\.$/)
    expect(t.length).toBeLessThanOrEqual(86)
  })
  it('puts each note in the right part when the narrator cuts in', () => {
    expect(parts('Sit down. (She points.) There. (He sits.) Good.', '[brisk] Sit down. There. [softening] Good.', true))
      .toEqual(['[brisk] Sit down.', 'N: She points.', '[brisk] There.', 'N: He sits.', '[softening] Good.'])
    expect(parts('Well — (beat) “no”.', '[wry] Well — [short pause] “no”.', true)).toEqual(['[wry] Well —', 'N: beat.', '[wry] [short pause] "no".'])
    expect(parts('Oh. (She laughs.) You.', '[warm] Oh. [laughs] You.', true)).toEqual(['[warm] Oh.', 'N: She laughs.', '[warm] [laughs] You.'])
    expect(parts('(Rising) (To Tom) Go. (sighs)', '[cold] Go. [sighs]', true)).toEqual(['N: Rising.', 'N: To Tom.', '[cold] Go.', 'N: sighs.', '[sighs]'])
    expect(parts('Hm. (Sits.) Fine.', 'Hm. [under his breath] Fine.', true)).toEqual(['Hm.', 'N: Sits.', '[under his breath] Fine.'])
    expect(parts('One. (Sits.) Two. (Stands.) Three.', '[holding back a sob] One. Two. [sighs] Three.', true).at(-1)).toBe('[holding back a sob] [sighs] Three.')
  })
  it('sets the level, leaves the narrator alone, and gives the device plain words', () => {
    const it1 = acted('Fine. (She sits.) Go on.', '[flat] FINE. Go on.')
    const at = (acting?: 'plain' | 'acted' | 'big') => planScene([it1], play, { voiceModel: 'eleven_v4', readDirections: true, ...(acting && { acting }) })
    expect(at('acted').map(p => [p.text, p.plain, p.speech.stability])).toEqual([['[flat] FINE.', 'Fine.', 0.4], ['She sits.', 'She sits.', 0.6], ['[flat] Go on.', 'Go on.', 0.4]])
    expect(at('plain').map(p => [p.text, p.speech.stability])).toEqual([['Fine.', 0.6], ['She sits.', 0.6], ['Go on.', 0.6]])
    expect(at('big').map(p => p.speech.stability)).toEqual([0.25, 0.6, 0.25])
    expect(at()).toEqual(at('acted'))
    expect(at('acted')[1].key).toBe(at('big')[1].key)
    expect(at('acted')[0].key).not.toBe(at('big')[0].key)
    expect(planScene([acted('Fine by me. (She sits.) Go on with the story.', '[flat] Fine by me. Go on with the story.')], play, { voiceModel: 'eleven_v4', readDirections: true })[0].nextText).toBe('Go on with the story.')
    expect(planScene([line('nell', '(whispers) Hush.')], play, { ...v4, acting: 'plain' })[0].text).toBe('Hush.')
  })
  it('another take is another clip with another seed; none and 0 are the first', async () => {
    const [none, zero, one] = [undefined, 0, 1].map(take => planScene([{ ...acted('Go.', '[flat] Go.', take), id: 'x' }], play, v4)[0])
    expect(zero.key).toBe(none.key)
    expect(one.key).not.toBe(none.key)
    const { audio, spy } = setup()
    await audio.ensure(none); await audio.ensure(one)
    const [a, b] = spy.mock.calls.map(c => c[0])
    expect(a.seed).not.toBe(b.seed)
    expect(a).toMatchObject({ text: '[flat] Go.', settings: { stability: 0.4, similarity_boost: 0.75 } })
  })
  it('lists every clip the cast could need, whoever they play', () => {
    const cut = { ...line('nell', 'Gone.'), cut: true }, split = line('nell', 'One. (She sits.) Two.')
    const p = { ...play, scenes: [{ id: 's', title: '', items: [...items, cut, split] }] }
    const all = (readDirections: boolean) => planScene([...items, split], p, { ...v4, readDirections }, { includeMe: true }).map(x => x.key)
    expect(keysFor(p, v4)).toEqual(new Set(all(false)))
    expect(keysFor(p, { ...v4, readDirections: true })).toEqual(new Set([...all(true), ...all(false)]))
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

describe('when the scene moves on', () => {
  const item = (n: number) => ({ key: `k${n}`, text: `Line ${n}.`, plain: `Line ${n}.`, speech: { stability: .4 }, voice: { provider: 'elevenlabs', voiceId: 'v', name: 'V' }, chars: 7, kind: 'line', itemId: `i${n}`, who: ['a'], brief: { gender: 'neutral', age: 'middle', traits: [] }, voiceIndex: 0, model: 'eleven_v4', playId: 'p' }) as unknown as PlanItem
  const nothing = { getAudio: async () => undefined, audioKeys: async () => new Set<string>() }
  it('gives up what was not sent, but not what is being recorded for later', async () => {
    const signals = new Map<string, AbortSignal>()
    const audio = createLineAudio({ tts: r => new Promise<Blob>((_, no) => { signals.set(r.text, r.waiting!); r.waiting!.addEventListener('abort', () => no(new Error('gone'))) }) }, { ...nothing, putAudio: async () => true })
    const played = audio.ensure(item(1)).catch(() => 'gone')
    void audio.buyAll([item(2)])
    await new Promise(r => setTimeout(r, 5))
    audio.abandon()
    expect(await played).toBe('gone')
    expect(signals.get('Line 2.')!.aborted).toBe(false)
    void audio.ensure(item(1)).catch(() => {})
    await new Promise(r => setTimeout(r, 5))
    expect(signals.get('Line 1.')!.aborted).toBe(false)
  })
  it('keeps a clip in hand when the device is full, and says so when recording everything', async () => {
    let made = 0
    const audio = createLineAudio({ tts: async () => { made++; return new Blob(['x']) } }, { ...nothing, putAudio: async () => false })
    await audio.ensure(item(1)); await audio.ensure(item(1))
    expect(made).toBe(1)
    const r = await audio.buyAll([item(1), item(2), item(3), item(4)])
    expect(r.stopped?.message).toContain('out of room')
    expect(made).toBeLessThan(4)
  })
  it('puts away what it had in hand once there is room, without paying again', async () => {
    let made = 0, room = false
    const kept = new Set<string>()
    const audio = createLineAudio({ tts: async () => { made++; return new Blob(['x']) } }, { ...nothing, audioKeys: async () => kept, putAudio: async (k: string) => { if (room) kept.add(k); return room } })
    await audio.ensure(item(1)); room = true
    await audio.buyAll([item(1), item(2)])
    expect([made, kept.size]).toEqual([2, 2])
  })
})
