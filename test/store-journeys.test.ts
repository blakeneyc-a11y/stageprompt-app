/** A play passed between people and phones over weeks: the director's copies, own devices, old files. */
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, spoken, type CastVoice, type LineProgress, type Play, type Attempt } from '../src/core/types'
import { recordAttempt } from '../src/core/practice'
import { saveNote, setCut } from '../src/core/director'
import { exportPlay, importFile, mergePlays } from '../src/store/backup'
import { audioKeys, clearAudio, deletePlay, getPlay, getProgress, listPlays, putAudio, savePlay, saveProgress } from '../src/store/db'
import { setKeys, setSettings, settingsFor } from '../src/store/settings'
import { estimate, keysFor, planScene } from '../src/voice/lineaudio'
import { asStaged } from '../src/core/practice'
import { samplePlay } from './store-sample'

const v = (id: string, chosen?: boolean): CastVoice => ({ provider: 'elevenlabs', voiceId: id, name: id, ...(chosen && { chosen }) })
const cast = (voices: [string, boolean?][], more: Partial<Play> = {}): Play => { const p = samplePlay(more); return { ...p, characters: p.characters.map((c, i) => ({ ...c, voice: v(...voices[i]) })), narrator: { ...p.narrator, voice: v('nar') } } }
const says = (p: Play, id: string, t: string, updatedAt: number): Play => ({ ...p, updatedAt, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => i.id === id ? { ...i, segs: [{ k: 'say' as const, t }] } as typeof i : i) })) })
const wipe = async () => { for (const p of await listPlays()) await deletePlay(p.id); await clearAudio() }
const fresh = async () => { await wipe(); setSettings(DEFAULT_SETTINGS); setKeys({ elevenlabs: '', anthropic: '' }) }
/** Records every clip for the play as this device would. */
const record = async (p: Play) => { for (const k of keysFor(p, settingsFor(p))) await putAudio(k, new Blob([k], { type: 'audio/mpeg' }), { chars: 1, playId: p.id }) }
const missing = async (id = 'p1') => { const p = asStaged((await getPlay(id))!); return estimate(planScene(p.scenes.flatMap(s => s.items), p, settingsFor(p), { includeMe: true }), await audioKeys()) }
beforeEach(fresh)
const go = (at: number, score = 100): Attempt => ({ at, mode: 'cues', score, said: 'x', help: 'hidden', prompted: false })
const prog = (lineId: string, ...as: Attempt[]) => as.reduce<LineProgress | undefined>((p, a) => recordAttempt(p, lineId, a), undefined)!

describe('moving to a new phone', () => {
  for (const s of [{}, { voiceModel: 'eleven_v4_turbo' }, { acting: 'big' }, { acting: 'plain' }] as const) for (const key of ['', 'k'])
    it(`Save with voices then add it on a new device, made with ${JSON.stringify(s)}, key "${key}"`, async () => {
      setKeys({ elevenlabs: 'k' }); setSettings(s)
      const p = cast([['a'], ['b']]); await savePlay(p); await record(p)
      expect((await missing()).toBuy).toBe(0)
      const f = await exportPlay('p1', { withAudio: true, keys: keysFor(p, settingsFor(p)) })
      await fresh(); setKeys({ elevenlabs: key })
      await importFile(f.blob)
      expect((await audioKeys()).size).toBeGreaterThan(0)
      expect((await missing()).toBuy).toBe(0)
    })
})

describe('the director changes a voice', () => {
  const run = (firstChosen: boolean, secondChosen: boolean, key: string, view?: 'director') => async () => {
    setKeys({ elevenlabs: 'k' })
    const one = cast([['a'], ['b1', firstChosen]]); await savePlay(one); await record(one)
    const f1 = await exportPlay('p1', { forCast: true, keys: keysFor(one, settingsFor(one)) })
    const two = says(cast([['a'], ['b2', secondChosen]]), 'l1', 'Dear madam, at last.', 5000); await wipe(); await savePlay(two); await record(two)
    const f2 = await exportPlay('p1', { forCast: true, keys: keysFor(two, settingsFor(two)) })
    await fresh(); setKeys({ elevenlabs: key })
    const got = await importFile(f1.blob); await savePlay({ ...got, me: ['c1'], ...(view && { view }), updatedAt: 900 })
    expect((await missing()).toBuy).toBe(0)
    const p = await importFile(f2.blob)
    expect([p.characters[1].voice!.voiceId, (await missing()).toBuy]).toEqual(['b2', 0])
  }
  it('no key, actor, picked by hand', run(true, true, ''))
  it('key, actor, picked by hand', run(true, true, 'k'))
  it('key, actor, cast again', run(false, false, 'k'))
  it('no key, assistant director, picked by hand', run(true, true, '', 'director'))
  it('no key, assistant director, cast again', run(false, false, '', 'director'))
})

describe('own devices', () => {
  it('a voice picked again on the laptop reaches the phone', () => {
    expect(mergePlays(cast([['a'], ['ada', true]]), cast([['a'], ['bea', true]], { updatedAt: 9000 })).characters[1].voice!.voiceId).toBe('bea')
  })
  it('a mouth changed on the laptop reaches the phone', () => {
    const m = cast([['a'], ['b']]), t = cast([['a'], ['b']], { updatedAt: 9000 })
    m.characters[0].look = { hair: 'beard' }; t.characters[0].look = { hair: 'none' }
    expect(mergePlays(m, t).characters[0].look).toEqual({ hair: 'none' })
  })
  it('corrections on the phone outlive a laptop copy that only had its mouth changed', () => {
    const p = cast([['a'], ['b']]), phone = { ...says(p, 'l2', 'Corrected words.', 5000), scriptAt: 5000 }, laptop = { ...p, updatedAt: 6000 }
    expect(JSON.stringify(mergePlays(phone, laptop).scenes)).toContain('Corrected words.')
  })
})

describe('the same cast file opened twice', () => {
  for (const key of ['', 'k']) it(`keeps cuts, corrections and progress, key "${key}"`, async () => {
    setKeys({ elevenlabs: 'k' }); const p = cast([['a'], ['b']]); await savePlay(p); await record(p)
    const f = await exportPlay('p1', { forCast: true, keys: keysFor(p, settingsFor(p)) })
    await fresh(); setKeys({ elevenlabs: key })
    const got = await importFile(f.blob)
    await savePlay({ ...setCut(says(got, 'l2', 'So is that everything he wrote?', 900), 'l1', true), me: ['c1'] })
    await saveProgress('p1', { ...prog('l2', go(1000), go(2000), go(3000)), box: 4 })
    const again = await importFile(f.blob)
    const items = again.scenes[0].items
    expect([items[1].cut, spoken(items[2] as any), (await getProgress('p1')).get('l2')!.box]).toEqual([true, 'So is that everything he wrote?', 4])
  })
  it('an older cast file does not undo a newer one', async () => {
    const p = cast([['a'], ['b']])
    await savePlay(p); const f1 = await exportPlay('p1', { forCast: true, keys: new Set() })
    await savePlay(says(p, 'l2', 'New words entirely here.', 5000)); const f2 = await exportPlay('p1', { forCast: true, keys: new Set() })
    await fresh(); await importFile(f1.blob); await importFile(f2.blob); const q = await importFile(f1.blob)
    expect(JSON.stringify(q.scenes)).toContain('New words entirely here.')
  })
})

describe('whoever made it opens their own cast file', () => {
  it('no key: keeps later corrections', async () => {
    const p = cast([['a'], ['b']]); await savePlay(p)
    const f = await exportPlay('p1', { forCast: true, keys: keysFor(p, settingsFor(p)) })
    await savePlay(says(p, 'l2', 'Corrected since then.', 5000))
    const q = await importFile(f.blob)
    expect([JSON.stringify(q.scenes).includes('Corrected since then.'), q.received]).toEqual([true, undefined])
  })
  it('directed, then went back to acting: keeps notes written since', async () => {
    setKeys({ elevenlabs: 'k' })
    const p = cast([['a'], ['b']]); await savePlay(p)
    const f = await exportPlay('p1', { forCast: true, keys: keysFor(p, settingsFor(p)) })
    await savePlay({ ...saveNote(p, { id: 'n', kind: 'acting', text: 'Slower.', at: 1, item: 'l1' }), updatedAt: 5000 })
    expect((await importFile(f.blob)).notes?.map(n => n.id)).toEqual(['n'])
  })
})

it('a long description of a voice does not stop the play being saved', async () => {
  const p = cast([['a'], ['b']]); p.characters[0].brief.traits = ['he sounds like someone who has spent forty years behind the counter of a hardware shop and is privately convinced that nobody who walks through the door knows what they came in for or how to use it once they have it home']
  await savePlay(p)
  await expect(exportPlay('p1')).resolves.toBeTruthy()
})
