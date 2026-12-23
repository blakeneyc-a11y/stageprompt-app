import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, spoken, type CastVoice, type Play } from '../src/core/types'
import { saveNote, setCut } from '../src/core/director'
import { exportPlay, importFile } from '../src/store/backup'
import { audioKeys, clearAudio, deletePlay, getPlay, listPlays, putAudio, savePlay } from '../src/store/db'
import { setKeys, setSettings, settingsFor } from '../src/store/settings'
import { estimate, keysFor, planScene } from '../src/voice/lineaudio'
import { asStaged, sameScript } from '../src/core/practice'
import { samplePlay } from './store-sample'
const v = (id: string): CastVoice => ({ provider: 'elevenlabs', voiceId: id, name: id })
const base = (more: Partial<Play> = {}): Play => { const p = samplePlay({ me: undefined, ...more }); return { ...p, characters: p.characters.map((c, i) => ({ ...c, voice: v('v' + i) })), narrator: { ...p.narrator, voice: v('nar') } } }
const says = (id: string, t: string) => (p: Play): Play => ({ ...p, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => i.id === id ? { ...i, segs: [{ k: 'say' as const, t }] } as typeof i : i) })) })
const wipe = async () => { for (const p of await listPlays()) await deletePlay(p.id); await clearAudio() }
const fresh = async (key = '') => { await wipe(); setSettings(DEFAULT_SETTINGS); setKeys({ elevenlabs: key, anthropic: '' }) }
/** exactly what usePlay.update does */
const update = async (f: (p: Play) => Play, now: number) => { const was = (await getPlay('p1'))!, e = f(was); await savePlay({ ...e, updatedAt: now, ...(!sameScript(was, e) && { scriptAt: now }) }) }
const record = async (p: Play) => { for (const k of keysFor(p, settingsFor(p))) await putAudio(k, new Blob([k], { type: 'audio/mpeg' }), { chars: 1, playId: p.id }) }
const missing = async () => { const p = asStaged((await getPlay('p1'))!); return estimate(planScene(p.scenes.flatMap(s => s.items), p, settingsFor(p), { includeMe: true }), await audioKeys()) }
const castFile = async () => { const p = (await getPlay('p1'))!; return (await exportPlay('p1', { forCast: true, keys: keysFor(p, settingsFor(p)) })).blob }
const own = async (withAudio = false) => { const p = (await getPlay('p1'))!; return (await exportPlay('p1', { withAudio, ...(withAudio && { keys: keysFor(p, settingsFor(p)) }) })).blob }
const words = async (id: string) => spoken((await getPlay('p1'))!.scenes[0].items.find(i => i.id === id) as any)
beforeEach(() => fresh())

for (const key of ['', 'k']) it(`A director re-records at another quality and sends again, actor key "${key}"`, async () => {
  setKeys({ elevenlabs: 'k' }); await savePlay(base())
  const f1 = await castFile() // nothing recorded yet
  setSettings({ voiceModel: 'eleven_v4_turbo' }); await record((await getPlay('p1'))!)
  expect((await missing()).toBuy).toBe(0)
  const f2 = await castFile()
  await fresh(key); await importFile(f1); await update(p => ({ ...p, me: ['c1'] }), 9000)
  const warn: string[] = []
  await importFile(f2, { onWarning: w => warn.push(w) })
  expect({ clips: (await audioKeys()).size, toBuy: (await missing()).toBuy, warn }).toMatchObject({ toBuy: 0 })
})

for (const key of ['', 'k']) it(`B own phone: play first without voices, then with, laptop on half price, key "${key}"`, async () => {
  setKeys({ elevenlabs: 'k' }); setSettings({ voiceModel: 'eleven_v4_turbo' }); await savePlay(base({ me: ['c1'] })); await record(base())
  const f1 = await own(false), f2 = await own(true)
  await fresh(key); await importFile(f1); await importFile(f2)
  expect({ clips: (await audioKeys()).size, toBuy: (await missing()).toBuy }).toMatchObject({ toBuy: 0 })
})
for (const key of ['', 'k']) it(`B2 own phone: with voices at best, then laptop re-records at half price incl a new line, key "${key}"`, async () => {
  setKeys({ elevenlabs: 'k' }); await savePlay(base({ me: ['c1'] })); await record(base())
  const f1 = await own(true)
  setSettings({ voiceModel: 'eleven_v4_turbo' }); await update(says('l1', 'Quite another letter.'), 5000); await record((await getPlay('p1'))!)
  expect((await missing()).toBuy).toBe(0)
  const f3 = await exportPlay('p1', { withAudio: true, keys: keysFor((await getPlay('p1'))!, settingsFor((await getPlay('p1'))!)) })
  await fresh(key); await importFile(f1); await importFile(f3.blob)
  expect({ clips: (await audioKeys()).size, toBuy: (await missing()).toBuy }).toMatchObject({ toBuy: 0 })
})

it('C actor with two devices: laptop still on the director’s old copy sends progress to phone that has the new one', async () => {
  await savePlay(base({ updatedAt: 1000 })); const v1 = await castFile()
  await update(says('l1', 'The brand new words of it.'), 2000); const v2 = await castFile()
  await fresh(); await importFile(v1); await update(p => ({ ...p, me: ['c1'] }), 3000)   // laptop, part picked after the director's edit
  const fromLaptop = await own()
  await fresh(); await importFile(v1); await update(p => ({ ...p, me: ['c1'] }), 1500); await importFile(v2)
  expect(await words('l1')).toBe('The brand new words of it.')
  await importFile(fromLaptop)
  const after = await words('l1')
  await importFile(v2)
  expect([after, await words('l1')]).toEqual(['The brand new words of it.', 'The brand new words of it.'])
})

it('D corrections brought over from the laptop survive opening the director’s same file for its voices', async () => {
  await savePlay(base({ updatedAt: 1000 })); const v1 = await castFile()
  await update(says('l1', 'The brand new words of it.'), 2000); const v2 = await castFile()
  await fresh(); await importFile(v1); await importFile(v2); await update(p => ({ ...setCut(p, 'l3', true), me: ['c1'] }), 3000)
  const fromLaptop = await own()
  await fresh(); await importFile(v1); await update(p => ({ ...p, me: ['c1'] }), 1500); await importFile(fromLaptop)
  expect((await getPlay('p1'))!.scenes[0].items[3].cut).toBe(true)
  await importFile(v2)
  expect((await getPlay('p1'))!.scenes[0].items[3].cut).toBe(true)
})

it('E ticks and new wording of notes on the phone outlive a cut made on the laptop before them', async () => {
  const n = (id: string, text: string, more = {}) => ({ id, kind: 'acting' as const, text, at: 1, item: 'l1', ...more })
  await savePlay(base({ view: 'director', notes: [n('a', 'Slower'), n('b', 'Louder')], updatedAt: 1000 })); const f = await own()
  await update(p => setCut(p, 'l3', true), 2000); const laptop = await own()
  await fresh(); await importFile(f)
  await update(p => saveNote(p, n('a', 'Slower', { done: true })), 3000); await update(p => saveNote(p, n('b', 'Louder, and to the back row')), 3100)
  await importFile(laptop)
  expect((await getPlay('p1'))!.notes!.map(x => [x.text, !!x.done])).toEqual([['Slower', true], ['Louder, and to the back row', false]])
})

it('F director brings cuts from the phone to the laptop and shares again', async () => {
  await savePlay(base({ view: 'director', updatedAt: 1000 })); const f = await own()
  await update(p => setCut(p, 'l3', true), 2000); const phone = await own()
  await fresh(); await importFile(f); await update(p => ({ ...p, characters: p.characters.map(c => ({ ...c, pace: 1.2 })) }), 3000)
  const c1 = await castFile()
  await importFile(phone); expect((await getPlay('p1'))!.scenes[0].items[3].cut).toBe(true)
  const c2 = await castFile()
  await fresh(); const warn: string[] = []; await importFile(c1); await importFile(c2, { onWarning: w => warn.push(w) })
  expect([(await getPlay('p1'))!.scenes[0].items[3].cut, warn]).toEqual([true, expect.anything()])
})

it('G the maker opens the cast file on their own second device, after correcting the script', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); await update(says('l3', 'Ah.'), 1100); const f = await own()
  await update(says('l1', 'The corrected words.'), 5000); const c = await castFile()
  await fresh(); await importFile(f); await importFile(c)
  expect(await words('l1')).toBe('The corrected words.')
})
