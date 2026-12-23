import 'fake-indexeddb/auto'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { beforeEach, describe, expect, it } from 'vitest'
import { removeNote } from '../src/core/director'
import { cleanFile } from '../src/store/validate'
import { recordAttempt } from '../src/core/practice'
import { isLine, spoken, type Attempt, type CastVoice, type LineItem, type LineProgress, type Play } from '../src/core/types'
import { exportPlay, importFile, mergePlays } from '../src/store/backup'
import { audioKeys, clearAudio, deletePlay, getStoredAudio, getPlay, getProgress, listPlays, putAudio, savePlay, saveProgress } from '../src/store/db'
import { getSettings, setKeys, setSettings, settingsFor } from '../src/store/settings'
import { DEFAULT_SETTINGS } from '../src/core/types'
import { samplePlay as play } from './store-sample'

const go = (at: number, score = 100): Attempt => ({ at, mode: 'cues', score, said: 'x', help: 'hidden', prompted: false })
const prog = (lineId: string, ...as: Attempt[]) => as.reduce<LineProgress | undefined>((p, a) => recordAttempt(p, lineId, a), undefined)!
const file = (v: unknown) => new Blob([typeof v === 'string' ? v : JSON.stringify(v)])
const wrap = (p: unknown, more = {}) => ({ format: 'offbook-play', version: 1, play: p, progress: [], ...more })
const voice = (voiceId: string, chosen?: boolean): CastVoice => ({ provider: 'elevenlabs', voiceId, name: voiceId, ...(chosen && { chosen }) })
const wipe = async () => { for (const p of await listPlays()) await deletePlay(p.id); await clearAudio() }
beforeEach(async () => { await wipe(); setSettings(DEFAULT_SETTINGS); setKeys({ elevenlabs: '', anthropic: '' }) })

describe('a round trip', () => {
  it('as plain JSON', async () => {
    await savePlay(play()); await saveProgress('p1', prog('l2', go(1), go(2, 50)))
    const out = await exportPlay('p1', { withAudio: false })
    expect(out.name).toBe('The Lamp A Play.play.json')
    await wipe()
    // Whoever sent it may play another part, so the part is told and not kept.
    let part: string[] = []
    expect(await importFile(out.blob, { onPart: n => { part = n } })).toEqual(play({ me: undefined }))
    expect(part).toHaveLength(1)
    expect(await getPlay('p1')).toEqual(play({ me: undefined }))
    expect((await getProgress('p1')).get('l2')).toEqual(prog('l2', go(1), go(2, 50)))
  })
  it('as a zip with the voices', async () => {
    await savePlay(play()); await putAudio('v1|hello', new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' }), { chars: 5, playId: 'p1', at: 9 })
    await putAudio('other', new Blob(['no']), { chars: 1, playId: 'p2' })
    const out = await exportPlay('p1', { withAudio: true })
    expect(out.name).toMatch(/\.offbook$/)
    await wipe()
    await importFile(out.blob)
    expect([...await audioKeys()]).toEqual(['v1|hello'])
    const a = (await getStoredAudio('v1|hello'))!
    expect([[...new Uint8Array(await a.blob.arrayBuffer())], a.blob.type, a.chars, a.playId, a.at]).toEqual([[1, 2, 3], 'audio/mpeg', 5, 'p1', 9])
  })
  it('never carries a key or anything unlisted', async () => {
    await savePlay({ ...play(), keys: { elevenlabs: 'sk_SECRET' }, apiKey: 'sk_SECRET' } as Play)
    for (const withAudio of [false, true]) {
      const bytes = new Uint8Array(await (await exportPlay('p1', { withAudio })).blob.arrayBuffer())
      expect(strFromU8(withAudio ? unzipSync(bytes)['play.json'] : bytes)).not.toContain('SECRET')
    }
  })
  it('says so when the play is gone', async () => { await expect(exportPlay('nope', {})).rejects.toThrow('no longer on this device') })
})

describe('a copy for the cast', () => {
  const sound = (n: number, size = 3) => new Blob([new Uint8Array(size).fill(n)], { type: 'audio/mpeg' })
  const made = { voiceModel: 'eleven_v4_turbo', acting: 'big', readDirections: true } as const
  const pack = async (p = play(), keys: Set<string> | undefined = new Set(['a', 'b', 'missing'])) => {
    await savePlay(p); await saveProgress('p1', prog('l2', go(1)))
    for (const k of ['a', 'b', 'old take']) await putAudio(k, sound(k.length), { chars: 1, playId: k === 'b' ? 'another' : 'p1' })
    setSettings(made)
    const out = await exportPlay('p1', { forCast: true, keys })
    await wipe(); setSettings(DEFAULT_SETTINGS)
    return out
  }
  it('carries the wanted voices and their settings, and nothing about whoever made it', async () => {
    const out = await pack(play({ title: 'The Lamp' }))
    expect(out.name).toBe('The Lamp for the cast.offbook')
    const json = JSON.parse(strFromU8(unzipSync(new Uint8Array(await out.blob.arrayBuffer()))['play.json']))
    expect([json.play.me, json.progress, json.madeWith]).toEqual([undefined, [], made])
    const p = await importFile(out.blob)
    expect(p.me).toBeUndefined()
    expect((await getProgress('p1')).size).toBe(0)
    expect([...await audioKeys('p1')].sort()).toEqual(['a', 'b'])
    // The play remembers how its voices were made, so another play here, made differently, still finds its own.
    expect(getSettings()).toEqual({ ...DEFAULT_SETTINGS, readDirections: true })
    expect(settingsFor((await getPlay('p1'))!)).toEqual({ ...DEFAULT_SETTINGS, ...made })
  })
  it('leaves the settings of someone with their own key alone', async () => {
    const out = await pack()
    setKeys({ elevenlabs: 'k' })
    await importFile(out.blob)
    expect(getSettings()).toEqual(DEFAULT_SETTINGS)
  })
  it('replaces script and voices but keeps the part and progress of whoever opens it', async () => {
    const recast = play({ title: 'Second go', characters: play().characters.map(c => ({ ...c, voice: voice('new') })) })
    const out = await pack(recast)
    await savePlay(play({ me: ['c2'], received: true, updatedAt: 999, characters: play().characters.map(c => ({ ...c, voice: voice('old', true) })) }))
    await saveProgress('p1', prog('l3', go(7)))
    const p = await importFile(out.blob)
    expect([p.me, p.title, p.characters.map(c => c.voice?.voiceId)]).toEqual([['c2'], 'Second go', ['new', 'new']])
    expect([...(await getProgress('p1')).keys()]).toEqual(['l3'])
  })
  it('an ordinary copy changes no settings', async () => {
    await savePlay(play()); setSettings(made)
    const out = await exportPlay('p1', { withAudio: true })
    setSettings(DEFAULT_SETTINGS)
    await importFile(out.blob)
    expect(getSettings()).toEqual(DEFAULT_SETTINGS)
  })
  it('ignores settings it does not know', async () => {
    await importFile(file(wrap(play(), { madeWith: { ...made, acting: 'opera' } })))
    expect(getSettings()).toEqual(DEFAULT_SETTINGS)
  })
  it('packs and unpacks many voices, counting as it goes', async () => {
    await savePlay(play())
    for (let i = 0; i < 90; i++) await putAudio(`k${i}`, sound(i, 100_000), { chars: 1, playId: 'p1' })
    const seen: number[] = []
    const out = await exportPlay('p1', { forCast: true, onProgress: (d, t) => seen.push(d, t) })
    expect([seen.slice(0, 2), seen.slice(-2)]).toEqual([[0, 90], [90, 90]])
    await wipe(); seen.length = 0
    await importFile(out.blob, { onProgress: (d, t) => seen.push(d, t) })
    expect(seen.slice(-2)).toEqual([90, 90])
    const b = new Uint8Array(await (await getStoredAudio('k77'))!.blob.arrayBuffer())
    expect([b.length, b[0], b[99_999]]).toEqual([100_000, 77, 77])
  })
})

describe('older and newer files', () => {
  it('reads one part, or several', async () => {
    const parts: string[][] = [], onPart = (n: string[]) => { parts.push(n) }
    await importFile(file(wrap({ ...play(), me: 'c2' })), { onPart })
    await wipe()
    await importFile(file(wrap(play({ me: ['c2', 'zz', 'c1', 'c2'] }))), { onPart })
    expect(parts.map(p => p.length)).toEqual([1, 2])
  })
  it('keeps acting notes and takes', async () => {
    const p = play(), l = p.scenes[0].items[2] as LineItem
    Object.assign(l, { acting: '[flat] Is that all it says?', take: 2 })
    expect(await importFile(file(wrap(p)))).toEqual({ ...p, me: undefined })
  })
})

describe('importing a play that is already here', () => {
  it('keeps the attempts made on both devices', async () => {
    await savePlay(play()); await saveProgress('p1', [prog('l2', go(1), go(5)), prog('l3', go(1))])
    await importFile(file(wrap(play(), { progress: [prog('l2', go(1), go(3, 40)), prog('l1', go(2))] })))
    const p = await getProgress('p1')
    expect(p.get('l2')!.attempts.map(a => a.at)).toEqual([1, 3, 5])
    expect(p.get('l2')).toEqual(prog('l2', go(1), go(3, 40), go(5)))
    expect([p.has('l1'), p.has('l3')]).toEqual([true, true])
    await importFile(file(wrap(play(), { progress: [prog('l2', go(1))] })))
    expect((await getProgress('p1')).get('l2')!.attempts).toHaveLength(3)
  })
  it('keeps voices chosen by hand, the newer where both were', async () => {
    const cast = (a?: CastVoice, b?: CastVoice) => play().characters.map((c, i) => ({ ...c, voice: [a, b][i] }))
    for (const updatedAt of [1, 999]) {
      await wipe()
      await savePlay(play({ characters: cast(voice('mine', true), voice('auto')), me: ['c2'] }))
      const p = await importFile(file(wrap(play({ updatedAt, title: 'Other', characters: cast(voice('theirs', true), voice('picked', true)) }))))
      expect(p.characters.map(c => c.voice?.voiceId)).toEqual([updatedAt === 999 ? 'theirs' : 'mine', 'picked'])
      expect(p.title).toBe(updatedAt === 999 ? 'Other' : 'The Lamp: A Play')
      expect(p.me).toEqual(['c2'])
    }
  })
})

describe('files that are not right', () => {
  const change = (f: (p: any) => void) => { const p = structuredClone(play()); f(p); return wrap(p) }
  const cases: [string, unknown, RegExp][] = [
    ['empty', '', /empty/],
    ['not JSON', 'Dear diary', /not an OffBook play file/],
    ['someone else’s JSON', { hello: 1 }, /not an OffBook play file/],
    ['null', 'null', /not an OffBook play file/],
    ['a newer version', { ...wrap(play()), version: 2 }, /newer version/],
    ['no play', wrap(undefined), /damaged/],
    ['no title', change(p => { delete p.title }), /the title should be text/],
    ['scenes as text', change(p => { p.scenes = 'x' }), /scenes should be a list/],
    ['two lines with one id', change(p => { p.scenes[0].items[1].id = 'l2' }), /two lines share/],
    ['two characters with one id', change(p => { p.characters[1].id = 'c1' }), /two characters share/],
    ['a stranger speaking', change(p => { p.scenes[0].items[1].who = ['zz'] }), /not in the cast/],
    ['an odd kind', change(p => { p.scenes[0].items[0].kind = 'song' }), /not something this app knows/],
    ['a number for text', change(p => { p.scenes[0].items[0].text = 4 }), /should be text/],
    ['a huge name', change(p => { p.characters[0].name = 'x'.repeat(1e5) }), /far too long/],
    ['too many lines', change(p => { p.scenes[0].items = Array(50001).fill(p.scenes[0].items[0]) }), /too big/],
    ['another voice service', change(p => { p.characters[1].voice.provider = 'evil' }), /voice provider/],
    ['a broken zip', 'PK\u0003\u0004 nope', /could not be opened|not an OffBook/],
  ]
  it.each(cases)('%s', async (_, v, message) => {
    await expect(importFile(file(v))).rejects.toThrow(message)
    expect(await listPlays()).toEqual([])
  })
  it('gives a line with no speaker to everyone in the scene', async () => {
    const p = await importFile(file(change(p => { p.scenes[0].items[1].who = [] })))
    const line = p.scenes[0].items[1]
    expect(line.kind === 'line' && line.who.length).toBeGreaterThan(0)
    await expect(exportPlay(p.id)).resolves.toBeTruthy()
  })
  it('drops what it does not know and defuses what it does', async () => {
    const p = await importFile(file(change(p => { p.evil = 1; p.me = 'zz'; p.characters[1].voice.previewUrl = 'javascript:alert(1)'; p.scenes[0].items[1].segs[0].html = '<b>' })))
    expect(p).toEqual({ ...play(), me: undefined, characters: [play().characters[0], { ...play().characters[1], voice: { provider: 'elevenlabs', voiceId: 'v1', name: 'Ada', labels: { accent: 'british' } } }] })
  })
  it('leaves out progress that makes no sense', async () => {
    await importFile(file(wrap(play(), { progress: [null, { lineId: 'ghost', attempts: [] }, { lineId: 'l2', box: 99, due: 'x', attempts: [go(1), { at: 'now' }, go(2, 400)] }] })))
    expect([...(await getProgress('p1')).values()]).toEqual([{ lineId: 'l2', attempts: [go(1)], box: 0, due: 0 }])
  })
  it('takes only the sounds a zip is meant to hold', async () => {
    const zip = zipSync({
      'play.json': strToU8(JSON.stringify(wrap(play()))), '../x.mp3': strToU8('x'), 'audio/0.mp3': strToU8('ok'), 'audio/1.html': strToU8('<script>'),
      'audio/index.json': strToU8(JSON.stringify([{ file: 'audio/0.mp3', key: 'good', mime: 'text/html', chars: 2, at: 1 }, { file: 'audio/1.html', key: 'bad' }, { file: '../x.mp3', key: 'bad2' }, { file: 'constructor', key: 'bad3' }, 5])),
    })
    await importFile(new Blob([zip as Uint8Array<ArrayBuffer>]))
    expect([...await audioKeys()]).toEqual(['good'])
    expect((await getStoredAudio('good'))!.blob.type).toBe('audio/mpeg')
  })
})

describe('character notes', () => {
  it('fill in whatever this device hasn’t got, even if its script is newer', () => {
    const mine = play(), theirs = play(), c = theirs.characters[0]
    mine.updatedAt = theirs.updatedAt + 1000
    c.bio = { background: 'A keeper of lamps.', wants: 'Oil.', others: [] }
    theirs.scenes[0].views = { [c.id]: { t: 'You climb the stairs.' } }
    const got = mergePlays(mine, theirs)
    expect(got.characters[0].bio?.wants).toBe('Oil.')
    expect(got.scenes[0].views?.[c.id].t).toBe('You climb the stairs.')
  })
})

describe('nothing worked for or paid for is lost when two copies meet', () => {
  const note = (id: string, more = {}) => ({ id, kind: 'acting' as const, text: id, at: 1, ...more })
  it('keeps a director’s own notes when they open the copy they made for the cast', () => {
    const mine = { ...play(), view: 'director' as const, notes: [note('open'), note('secret', { private: true }), note('ticked', { done: true })] }
    const theirs = { ...play(), notes: [note('open')] }
    expect(mergePlays(mine, theirs, true).notes?.map(n => n.id)).toEqual(['open', 'secret', 'ticked'])
  })
  it('gives an actor the director’s newest list', () => {
    expect(mergePlays({ ...play(), received: true, notes: [note('old')] }, { ...play(), notes: [note('new')] }, true).notes?.map(n => n.id)).toEqual(['new'])
  })
  it('keeps notes the newer copy never had', () => {
    const mine = { ...play(), notes: [note('here')] }, theirs = { ...play(), updatedAt: play().updatedAt + 9 }
    expect(mergePlays(mine, theirs).notes?.map(n => n.id)).toEqual(['here'])
  })
  it('keeps acting notes where the words are the same, and not where they have changed', () => {
    const mine = play(), theirs = { ...play(), updatedAt: play().updatedAt + 9 }, lines = (p: Play) => p.scenes[0].items.filter(isLine)
    for (const l of lines(mine)) l.acting = `[softly] ${spoken(l)}`
    lines(theirs)[0].segs = [{ k: 'say', t: 'Something else.' }]
    expect(lines(mergePlays(mine, theirs)).map(l => !!l.acting)).toEqual(lines(mine).map((_, i) => i > 0))
  })
  it('takes the newer speed between someone’s own devices, back to normal included, but not the director’s', () => {
    const mine = play(), theirs = { ...play(), updatedAt: play().updatedAt + 9 }
    mine.characters[0].pace = 1.3; theirs.characters[0].pace = 1
    expect(mergePlays(mine, theirs).characters[0].pace).toBe(1)
    expect(mergePlays(mine, theirs, true).characters[0].pace).toBe(1.3)
  })
})

describe('changes on both sides', () => {
  const says = (t: string, id = 'l1') => { const p = play(); p.scenes[0].items = p.scenes[0].items.map(i => (i.id === id ? { ...i, segs: [{ k: 'say' as const, t }] } as typeof i : i)); return p }
  const cast = (p: Play) => ({ ...wrap(p), madeWith: { voiceModel: 'eleven_v4', acting: 'acted', readDirections: false } })
  const note = (id: string, text = id) => ({ id, kind: 'acting' as const, text, at: 1 })
  it('takes the director’s new words even when this copy was touched later, and keeps the part', async () => {
    setKeys({ elevenlabs: 'k' })
    await importFile(file(cast(play())))
    await savePlay({ ...(await getPlay('p1'))!, me: ['c2'], updatedAt: 9999 })
    const p = await importFile(file(cast({ ...says('Quite different now.'), updatedAt: play().updatedAt + 50 })))
    expect(p.me).toEqual(['c2'])
    expect(JSON.stringify(p.scenes)).toContain('Quite different now.')
  })
  it('leaves newer work alone when whoever made the cast’s copy opens it again', async () => {
    setKeys({ elevenlabs: 'k' })
    await savePlay({ ...says('Changed since.'), updatedAt: 9999 })
    const p = await importFile(file(cast({ ...play(), updatedAt: 50 })))
    expect(JSON.stringify(p.scenes)).toContain('Changed since.')
    expect(p.madeWith).toBeUndefined()
  })
  it('goes back to the voices a play came with when a changed setting is changed back', async () => {
    setKeys({ elevenlabs: 'k' })
    await importFile(file({ ...cast(play()), madeWith: { voiceModel: 'eleven_v4_turbo', acting: 'plain', readDirections: false } }))
    const now = async () => { const s = settingsFor((await getPlay('p1'))!); return [s.voiceModel, s.acting] }
    expect(await now()).toEqual(['eleven_v4_turbo', 'plain'])
    setSettings({ acting: 'big' }); expect(await now()).toEqual(['eleven_v4', 'big'])
    setSettings({ acting: 'acted' }); expect(await now()).toEqual(['eleven_v4_turbo', 'plain'])
  })
  it('doesn’t call a line solid once its words have changed', async () => {
    await savePlay({ ...says('The old words of it.'), updatedAt: 1 })
    await saveProgress('p1', { ...prog('l1', go(1)), box: 5, due: 9e12 })
    await importFile(file(wrap({ ...says('The old words of it!'), updatedAt: 2 })))
    expect((await getProgress('p1')).get('l1')!.box).toBe(5)
    await importFile(file(wrap({ ...says('Nothing like it was.'), updatedAt: 3 })))
    expect((await getProgress('p1')).get('l1')).toMatchObject({ box: 1, due: 0, attempts: [expect.anything()] })
  })
  it('leaves a deleted note deleted, and keeps one written on the other device', async () => {
    const mine = removeNote({ ...play({ notes: [note('gone'), note('kept')] }), updatedAt: 9 }, 'gone')
    const out = mergePlays(mine, { ...play({ notes: [note('gone'), note('new')] }), updatedAt: 5 })
    expect(out.notes!.map(n => n.id)).toEqual(['kept', 'new'])
    expect(mergePlays({ ...play({ notes: [note('gone')] }), updatedAt: 5 }, cleanFile(JSON.parse(JSON.stringify(wrap(mine)))).play).notes!.map(n => n.id)).toEqual(['kept'])
  })
  it('keeps bios written here when the cast’s copy has none', async () => {
    const bio = { background: 'b', wants: 'w', others: [] }
    await savePlay(play({ characters: play().characters.map(c => ({ ...c, bio })) }))
    expect((await importFile(file(cast(play())))).characters.every(c => c.bio)).toBe(true)
  })
  it('packs a clip that is filed under another reading of the same script', async () => {
    await savePlay(play())
    await putAudio('mine', new Blob(['1'], { type: 'audio/mpeg' }), { chars: 1, playId: 'p1' })
    await putAudio('shared', new Blob(['2'], { type: 'audio/mpeg' }), { chars: 1, playId: 'p2' })
    const out = await exportPlay('p1', { withAudio: true, keys: new Set(['shared']) })
    await wipe(); await importFile(out.blob)
    expect([...await audioKeys()].sort()).toEqual(['mine', 'shared'])
  })
})
