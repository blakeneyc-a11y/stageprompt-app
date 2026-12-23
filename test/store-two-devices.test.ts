import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type CastVoice, type Play } from '../src/core/types'
import { removeNote, saveNote, setCut } from '../src/core/director'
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
beforeEach(() => fresh())

it('Z1 own devices: laptop cast again and recorded everything, phone had the first cast unrecorded', async () => {
  for (const key of ['', 'k']) {
    await fresh('k'); await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const f0 = await own()
    await update(p => ({ ...p, characters: p.characters.map((c, i) => ({ ...c, voice: v('new' + i) })) }), 5000)
    await record((await getPlay('p1'))!); expect((await missing()).toBuy).toBe(0)
    const f = await own(true)
    await fresh(key); await importFile(f0); await update(p => ({ ...p, me: ['c1'] }), 1500); await importFile(f)
    expect.soft({ key, voices: (await getPlay('p1'))!.characters.map(c => c.voice!.voiceId), clips: (await audioKeys()).size, toBuy: (await missing()).toBuy }).toEqual({ key, voices: ['new0', 'new1'], clips: expect.anything(), toBuy: 0 })
  }
})
it('Z2 another take on the phone, then only a mouth changed on the laptop, phone → laptop → phone', async () => {
  setKeys({ elevenlabs: 'k' })
  const p0 = base({ me: ['c1'], updatedAt: 1000 }); await savePlay(p0); const f0 = await own()
  await update(p => ({ ...p, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => i.id === 'l1' ? { ...i, take: 2 } as typeof i : i) })) }), 2000); await record((await getPlay('p1'))!)
  const phone = await own(true)
  await fresh('k'); await importFile(f0); await update(p => ({ ...p, characters: p.characters.map(c => ({ ...c, look: { hair: 'beard' as const } })) }), 3000)
  await importFile(phone)
  const t1 = ((await getPlay('p1'))!.scenes[0].items[1] as any).take, toBuy = (await missing()).toBuy
  const back = await own(true)
  await fresh('k'); await importFile(phone); await importFile(back)
  expect([t1, toBuy, ((await getPlay('p1'))!.scenes[0].items[1] as any).take]).toEqual([2, 0, 2])
})
it('Z3 notes ticked and reworded on the phone, then a line cut on the laptop', async () => {
  const n = (id: string, text: string, more = {}) => ({ id, kind: 'acting' as const, text, at: 1, item: 'l1', ...more })
  await savePlay(base({ view: 'director', notes: [n('a', 'Slower'), n('b', 'Louder')], updatedAt: 1000 })); const f = await own()
  await update(p => saveNote(p, n('a', 'Slower', { done: true })), 2000); await update(p => saveNote(p, n('b', 'Louder, and to the back row')), 2100)
  const phone = await own()
  await fresh(); await importFile(f); await update(p => setCut(p, 'l3', true), 3000)
  await importFile(phone); const lap = (await getPlay('p1'))!.notes!.map(x => [x.text, !!x.done]); const back = await own()
  await fresh(); await importFile(phone); await importFile(back)
  const ph = (await getPlay('p1'))!.notes!.map(x => [x.text, !!x.done])
  expect({ lap, ph }).toEqual({ lap: [['Slower', true], ['Louder, and to the back row', false]], ph: [['Slower', true], ['Louder, and to the back row', false]] })
})
it('Z4 assistant director who also acts: own notes when the next cast copy is opened while acting', async () => {
  await savePlay(base({ notes: [{ id: 'd', kind: 'acting', text: 'From the director', at: 900 }], updatedAt: 1000 })); const v1 = await castFile()
  await update(p => setCut(p, 'l3', true), 5000); const v2 = await castFile()
  await fresh(); await importFile(v1); await update(p => ({ ...p, view: 'director' }), 2000)
  await update(p => saveNote(p, { id: 'x', kind: 'blocking', text: 'Mine', at: 2500 }), 2500)
  await update(p => ({ ...p, me: ['c1'], view: undefined }), 2600)
  await importFile(v2)
  expect((await getPlay('p1'))!.notes!.map(x => x.text)).toEqual(['From the director', 'Mine'])
})
it('Z5 copy passed on by a cast member, then the director’s own newer one', async () => {
  await savePlay(base({ updatedAt: 1000 })); const v1 = await castFile()
  await update(p => setCut(p, 'l3', true), 2000); const v2 = await castFile()
  await fresh(); await importFile(v1); await update(p => ({ ...p, me: ['c1'] }), 3000); const viaA = await castFile()
  await fresh(); await importFile(viaA); const warn: string[] = []; await importFile(v2, { onWarning: w => warn.push(w) })
  expect([(await getPlay('p1'))!.scenes[0].items[3].cut, warn.filter(w => w.includes('newer'))]).toEqual([true, []])
})
it('Z6 speeds set on the phone, then a mouth changed on the laptop', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const f = await own()
  await update(p => ({ ...p, characters: p.characters.map(c => ({ ...c, pace: 1.2 })) }), 2000); const phone = await own()
  await fresh(); await importFile(f); await update(p => ({ ...p, characters: p.characters.map(c => ({ ...c, look: { hair: 'beard' as const } })) }), 3000)
  await importFile(phone)
  expect((await getPlay('p1'))!.characters.map(c => c.pace)).toEqual([1.2, 1.2])
})
it('Z7 acting notes changed by hand on the phone, then a mouth changed on the laptop', async () => {
  const p0 = base({ me: ['c1'], updatedAt: 1000 }); (p0.scenes[0].items[1] as any).acting = '[flat] Dear sir.'
  await savePlay(p0); const f = await own()
  await update(p => ({ ...p, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => i.id === 'l1' ? { ...i, acting: '[gleeful] Dear sir.', take: 1 } as typeof i : i) })) }), 2000); const phone = await own()
  await fresh(); await importFile(f); await update(p => ({ ...p, characters: p.characters.map(c => ({ ...c, look: { hair: 'beard' as const } })) }), 3000)
  await importFile(phone)
  expect((await getPlay('p1'))!.scenes[0].items[1]).toMatchObject({ acting: '[gleeful] Dear sir.', take: 1 })
})

it('Z2b a line put right on the laptop, another take on the phone after it (no acting notes in the script)', async () => {
  setKeys({ elevenlabs: 'k' }); await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const f0 = await own()
  await update(says('l3', 'Oh dear.'), 2000); const laptop = await snapPlay()
  await fresh('k'); await importFile(f0)
  await update(p => ({ ...p, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => i.id === 'l1' ? { ...i, take: 2 } as typeof i : i) })) }), 3000)
  const phone = await own(); await fresh('k'); await savePlay(laptop); await importFile(phone)
  expect(((await getPlay('p1'))!.scenes[0].items[1] as any).take).toBe(2)
})
const snapPlay = async () => (await getPlay('p1'))!
it('M1 the actor who made the play opens the director’s copies: notes reworded, ticked off and deleted by the director', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const made = await castFile(), actor = await snapPlay()
  await fresh(); await importFile(made); await update(p => ({ ...p, view: 'director' }), 2000)
  const n = (id: string, text: string, more = {}) => ({ id, kind: 'acting' as const, text, at: 2100, ...more })
  for (const [i, t] of [['a', 'Slower'], ['b', 'Louder'], ['c', 'Cross left']]) await update(p => saveNote(p, n(i, t)), 2100)
  const d1 = await castFile()
  await update(p => saveNote(p, n('a', 'Slower, and quieter')), 3000); await update(p => saveNote(p, n('b', 'Louder', { done: true })), 3001); await update(p => removeNote(p, 'c'), 3002)
  const d2 = await castFile()
  const res: any = {}
  for (const who of ['maker', 'castmate']) {
    await fresh(); if (who === 'maker') await savePlay(actor); else { await importFile(made); await update(p => ({ ...p, me: ['c1'] }), 1500) }
    await importFile(d1); await importFile(d2); res[who] = (await getPlay('p1'))!.notes?.map(x => x.text)
  }
  expect(res).toEqual({ maker: ['Slower, and quieter'], castmate: ['Slower, and quieter'] })
})
it('M2 the actor who made the play puts one line right after the director has made cuts, then opens the director’s copy', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const made = await castFile(), actor = await snapPlay()
  await fresh(); await importFile(made); await update(p => ({ ...p, view: 'director' }), 2000); await update(p => setCut(p, 'l3', true), 3000); const d1 = await castFile()
  await fresh(); await savePlay(actor); await update(says('l1', 'Dear Sir,'), 4000)
  const warn: string[] = []; await importFile(d1, { onWarning: w => warn.push(w) })
  expect(warn[0]).toMatch(/yours stays as it is/)
})
it('M2v the same with recorded voices: is anything said?', async () => {
  setKeys({ elevenlabs: 'k' }); await savePlay(base({ me: ['c1'], updatedAt: 1000 })); await record(base()); const made = await castFile(), actor = await snapPlay()
  await fresh(); await importFile(made); await update(p => ({ ...p, view: 'director' }), 2000); await update(p => setCut(p, 'l3', true), 3000); const d1 = await castFile()
  await fresh('k'); await savePlay(actor); await record(base()); await update(says('l1', 'Dear Sir, yes.'), 4000)
  const warn: string[] = []; await importFile(d1, { onWarning: w => warn.push(w) })
  expect(warn[0]).toMatch(/yours stays as it is/)
})
