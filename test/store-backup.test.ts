import 'fake-indexeddb/auto'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { beforeEach, describe, expect, it } from 'vitest'
import { recordAttempt } from '../src/core/practice'
import type { Attempt, CastVoice, LineProgress, Play } from '../src/core/types'
import { exportPlay, importFile } from '../src/store/backup'
import { audioKeys, clearAudio, deletePlay, getStoredAudio, getPlay, getProgress, listPlays, putAudio, savePlay, saveProgress } from '../src/store/db'
import { samplePlay as play } from './store-sample'

const go = (at: number, score = 100): Attempt => ({ at, mode: 'cues', score, said: 'x', help: 'hidden', prompted: false })
const prog = (lineId: string, ...as: Attempt[]) => as.reduce<LineProgress | undefined>((p, a) => recordAttempt(p, lineId, a), undefined)!
const file = (v: unknown) => new Blob([typeof v === 'string' ? v : JSON.stringify(v)])
const wrap = (p: unknown, more = {}) => ({ format: 'offbook-play', version: 1, play: p, progress: [], ...more })
const voice = (voiceId: string, chosen?: boolean): CastVoice => ({ provider: 'elevenlabs', voiceId, name: voiceId, ...(chosen && { chosen }) })
const wipe = async () => { for (const p of await listPlays()) await deletePlay(p.id); await clearAudio() }
beforeEach(wipe)

describe('a round trip', () => {
  it('as plain JSON', async () => {
    await savePlay(play()); await saveProgress('p1', prog('l2', go(1), go(2, 50)))
    const out = await exportPlay('p1', { withAudio: false })
    expect(out.name).toBe('The Lamp A Play.play.json')
    await wipe()
    expect(await importFile(out.blob)).toEqual(play())
    expect(await getPlay('p1')).toEqual(play())
    expect((await getProgress('p1')).get('l2')).toEqual(prog('l2', go(1), go(2, 50)))
  })
  it('as a zip with the voices', async () => {
    await savePlay(play()); await putAudio('v1|hello', new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' }), { chars: 5, playId: 'p1', at: 9 })
    await putAudio('other', new Blob(['no']), { chars: 1, playId: 'p2' })
    const out = await exportPlay('p1', { withAudio: true })
    expect(out.name).toMatch(/\.play\.zip$/)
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
  it('keeps voices chosen by hand, whichever script is newer', async () => {
    const cast = (a?: CastVoice, b?: CastVoice) => play().characters.map((c, i) => ({ ...c, voice: [a, b][i] }))
    for (const updatedAt of [1, 999]) {
      await wipe()
      await savePlay(play({ characters: cast(voice('mine', true), voice('auto')), me: 'c2' }))
      const p = await importFile(file(wrap(play({ updatedAt, title: 'Other', characters: cast(voice('theirs', true), voice('picked', true)) }))))
      expect(p.characters.map(c => c.voice?.voiceId)).toEqual(['mine', 'picked'])
      expect(p.title).toBe(updatedAt === 999 ? 'Other' : 'The Lamp: A Play')
      expect(p.me).toBe('c2')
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
    ['nobody speaking', change(p => { p.scenes[0].items[1].who = [] }), /no speaker/],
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
