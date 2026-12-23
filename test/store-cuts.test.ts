import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, isLine, spoken, type CastVoice, type LineProgress, type Play } from '../src/core/types'
import { removeNote, saveNote, setCut } from '../src/core/director'
import { exportPlay, importFile } from '../src/store/backup'
import { audioKeys, clearAudio, deletePlay, getPlay, getProgress, listPlays, putAudio, savePlay, saveProgress } from '../src/store/db'
import { setKeys, setSettings, settingsFor } from '../src/store/settings'
import { estimate, keysFor, planScene } from '../src/voice/lineaudio'
import { asStaged, recordAttempt, sameScript } from '../src/core/practice'
import { samplePlay } from './store-sample'
const v = (id: string): CastVoice => ({ provider: 'elevenlabs', voiceId: id, name: id })
const base = (more: Partial<Play> = {}): Play => { const p = samplePlay({ me: undefined, ...more }); return { ...p, characters: p.characters.map((c, i) => ({ ...c, voice: v('v' + i) })), narrator: { ...p.narrator, voice: v('nar') } } }
const wipe = async () => { for (const p of await listPlays()) await deletePlay(p.id); await clearAudio() }
const fresh = async (key = '') => { await wipe(); setSettings(DEFAULT_SETTINGS); setKeys({ elevenlabs: key, anthropic: '' }) }
const update = async (f: (p: Play) => Play, now: number) => { const was = (await getPlay('p1'))!, e = f(was); await savePlay({ ...e, updatedAt: now, ...(!sameScript(was, e) && { scriptAt: now }) }) }
const record = async () => { const p = (await getPlay('p1'))!; for (const k of keysFor(p, settingsFor(p))) await putAudio(k, new Blob([k], { type: 'audio/mpeg' }), { chars: 1, playId: p.id }) }
const missing = async () => { const p = asStaged((await getPlay('p1'))!); return estimate(planScene(p.scenes.flatMap(s => s.items), p, settingsFor(p), { includeMe: true }), await audioKeys()).toBuy }
const castFile = async () => { const p = (await getPlay('p1'))!; return (await exportPlay('p1', { forCast: true, keys: keysFor(p, settingsFor(p)) })).blob }
const own = async (withAudio = false) => { const p = (await getPlay('p1'))!; return (await exportPlay('p1', { withAudio, ...(withAudio && { keys: keysFor(p, settingsFor(p)) }) })).blob }
const cuts = async () => (await getPlay('p1'))!.scenes[0].items.filter(i => i.cut).map(i => i.id)
beforeEach(() => fresh())
/** The director got the play from an actor, and has cut two lines. */
const directorCuts = async (key = '') => {
  await fresh('k'); await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const first = await castFile(); await record(); const voiced = await castFile()
  await fresh(key); await importFile(first); await update(p => ({ ...p, view: 'director' }), 2000); return { first, voiced }
}
for (const key of ['', 'k']) it(`1 the actor sends the same script again, now with voices; director key "${key}"`, async () => {
  const { first } = await directorCuts(key); await update(p => setCut(p, 'l3', true), 3000); await update(p => setCut(p, 'l1', true), 3100); const director = (await getPlay('p1'))!
  // The actor picks another voice, records everybody, and shares again.
  await fresh('k'); await savePlay(base({ me: ['c1'], updatedAt: 1000 })); await update(p => ({ ...p, characters: p.characters.map(c => ({ ...c, voice: v('new' + c.id) })) }), 5000); await record(); const again = await castFile()
  await fresh(key); await importFile(first); await savePlay(director)
  const warn: string[] = []; await importFile(again, { onWarning: w => warn.push(w) })
  expect({ cuts: await cuts(), toBuy: await missing(), warn }).toMatchObject({ cuts: ['l1', 'l3'], toBuy: 0 })
})
it('2 the director opens the cast file they made themselves, after cutting more', async () => {
  await directorCuts(); await update(p => setCut(p, 'l3', true), 3000); const mine = await castFile(); await update(p => setCut(p, 'l1', true), 4000)
  const warn: string[] = []; await importFile(mine, { onWarning: w => warn.push(w) })
  expect({ cuts: await cuts(), warn }).toMatchObject({ cuts: ['l1', 'l3'] })
})
it('3 the same by whoever made the play', async () => {
  await savePlay(base({ view: 'director', updatedAt: 1000 })); await update(p => setCut(p, 'l3', true), 3000); const mine = await castFile(); await update(p => setCut(p, 'l1', true), 4000); await importFile(mine)
  expect(await cuts()).toEqual(['l1', 'l3'])
})
it('4 the director’s second device, set up from the cast file, then their own copies', async () => {
  await directorCuts(); const f = await castFile(); await update(p => setCut(p, 'l3', true), 3000); const phone = await own()
  await fresh(); await importFile(f); await update(p => ({ ...p, view: 'director' }), 3500); await importFile(phone)
  expect(await cuts()).toEqual(['l3'])
})
it('5 castmate with every voice, director changes the sound and records a few', async () => {
  setKeys({ elevenlabs: 'k' }); await savePlay(base({ updatedAt: 1000 })); await record(); const f1 = await castFile()
  setSettings({ acting: 'big' }); await update(p => setCut(p, 'l3', true), 3000)
  const p = (await getPlay('p1'))!; const [one] = keysFor(p, settingsFor(p)); await putAudio(one, new Blob(['x'], { type: 'audio/mpeg' }), { chars: 1, playId: 'p1' }); const f2 = await castFile()
  await fresh(); await importFile(f1); expect(await missing()).toBe(0); const warn: string[] = []; await importFile(f2, { onWarning: w => warn.push(w) })
  expect({ toBuy: await missing(), warn }).toEqual({ toBuy: 0, warn: [] })
})
const note = { id: 'n1', kind: 'acting' as const, text: 'Slower', at: 1500, item: 'l1' }
const says = (id: string, t: string) => (p: Play): Play => ({ ...p, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => i.id === id ? { ...i, segs: [{ k: 'say' as const, t }] } as typeof i : i) })) })
for (const key of ['', 'k']) it(`6 a note ticked off, shared, put back on the list, shared again; castmate key "${key}"`, async () => {
  await savePlay(base({ view: 'director', updatedAt: 1000 })); await update(p => saveNote(p, note), 1500); const v1 = await castFile()
  await update(p => saveNote(p, { ...note, done: true }), 2000); const v2 = await castFile(); await update(p => saveNote(p, note), 3000); const v3 = await castFile()
  await fresh(key); const seen: any[] = []
  await importFile(v1); await update(p => ({ ...p, me: ['c2'] }), 1600); seen.push((await getPlay('p1'))!.notes?.length ?? 0)
  await importFile(v2); seen.push((await getPlay('p1'))!.notes?.length ?? 0); await importFile(v3); seen.push((await getPlay('p1'))!.notes?.length ?? 0)
  expect(seen).toEqual([1, 0, 1])
})
it('7 director’s own two devices: finished notes after opening their cast file twice', async () => {
  await savePlay(base({ view: 'director', updatedAt: 1000 })); await update(p => saveNote(p, { ...note, done: true }), 1500); const f = await castFile()
  await importFile(f); await importFile(f); expect((await getPlay('p1'))!.notes?.length ?? 0).toBe(1)
})
it('8 the actor corrects a line after sharing; the director then cuts another and sends theirs back', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const f = await castFile(); await update(says('l1', 'Dear Madam, I regret this.'), 2000); const actor = (await getPlay('p1'))!
  await fresh(); await importFile(f); await update(p => ({ ...p, view: 'director' }), 1500); await update(p => setCut(p, 'l3', true), 3000); const back = await castFile()
  await fresh(); await savePlay(actor); const warn: string[] = []; await importFile(back, { onWarning: w => warn.push(w) })
  const line = JSON.stringify((await getPlay('p1'))!.scenes[0].items[1])
  expect({ kept: line.includes('Madam'), told: warn.some(w => /correct|chang/.test(w)), warn }).toMatchObject({ kept: false, told: true })
})
it('9 own second device, set up from the cast file, then own copy, then the old cast file again for its voices', async () => {
  await savePlay(base({ view: 'director', updatedAt: 1000 })); const f = await castFile(); await update(p => setCut(p, 'l3', true), 3000); await update(p => saveNote(p, note), 3100); const o = await own()
  await fresh(); await importFile(f); await update(p => ({ ...p, view: 'director' }), 1100); await importFile(o); await importFile(f)
  expect({ cuts: await cuts(), notes: (await getPlay('p1'))!.notes?.length ?? 0 }).toEqual({ cuts: ['l3'], notes: 1 })
})

const opened = async (b: Blob) => { const warn: string[] = []; await importFile(b, { onWarning: w => warn.push(w) }); return warn.filter(w => !/without the recorded/.test(w)) }
const words = async (id: string) => (await getPlay('p1'))!.scenes[0].items.filter(isLine).filter(i => i.id === id).map(spoken)[0]
const cutOf = async (id: string) => !!(await getPlay('p1'))!.scenes[0].items.find(i => i.id === id)!.cut
it('maker never touches the script; director cuts, sends, cuts more, sends again', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const made = await castFile(), maker = (await getPlay('p1'))!
  await fresh(); await importFile(made); await update(p => ({ ...p, view: 'director' }), 1500)
  await update(p => setCut(p, 'l3', true), 3000); const d1 = await castFile()
  await update(p => setCut(p, 'l1', true), 5000); const d2 = await castFile()
  await fresh(); await savePlay(maker)
  const w1 = await opened(d1), w2 = await opened(d2)
  expect({ w1, w2, cuts: [await cutOf('l1'), await cutOf('l3')] }).toEqual({ w1: [], w2: [], cuts: [true, true] })
})
for (const key of ['', 'k']) it(`cast member corrects their own misread line; director sends only a new note (key "${key}")`, async () => {
  await savePlay(base({ view: 'director', updatedAt: 1000 })); const c1 = await castFile()
  await update(p => saveNote(p, { id: 'n1', kind: 'acting', text: 'Slower', at: 1, item: 'l1' }), 9000); const c2 = await castFile()
  await fresh(key); await importFile(c1); await update(p => ({ ...p, me: ['c1'], view: undefined }), 1500)
  await update(says('l2', 'Is that everything he wrote to us?'), 2000)
  let pr: LineProgress | undefined; for (const at of [3000, 9e6, 9e8]) pr = recordAttempt(pr, 'l2', { at, mode: 'cues', score: 100, said: 'x', help: 'hidden', prompted: false }); await saveProgress('p1', pr!)
  const box0 = pr!.box, w = await opened(c2)
  expect({ words: await words('l2'), box: (await getProgress('p1')).get('l2')!.box, w }).toEqual({ words: 'Is that everything he wrote to us?', box: box0, w: [] })
})
it('director has made cuts, not yet sent; the actor corrects one line and shares again', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const m1 = await castFile()
  await update(says('l2', 'Is that everything he wrote to us?'), 5000); const m2 = await castFile()
  await fresh(); await importFile(m1); await update(p => ({ ...p, view: 'director' }), 1500)
  await update(p => setCut(p, 'l1', true), 3000); await update(p => setCut(p, 'l3', true), 3100)
  const w = await opened(m2)
  expect({ cuts: [await cutOf('l1'), await cutOf('l3')], told: w.length > 0 }).toEqual({ cuts: [false, false], told: true })
})

it('the maker corrects a line while the director cuts one: the director keeps their cut, and the maker is told', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const first = await castFile()
  await update(says('l2', 'Is that everything he wrote to us?'), 2000); const second = await castFile(), maker = (await getPlay('p1'))!
  await fresh(); await importFile(first); await update(p => ({ ...p, view: 'director' }), 1500); await update(p => setCut(p, 'l1', true), 3000)
  expect(await opened(second)).toHaveLength(1); expect(await cutOf('l1')).toBe(true)
  await update(p => saveNote(p, { id: 'n', kind: 'acting', text: 'Slower', at: 1, item: 'l1' }), 4000); const back = await castFile()
  await fresh(); await savePlay(maker); expect(await opened(back)).toHaveLength(1)
})

for (const key of ['', 'k']) it(`the maker takes the director's cut, corrects a line and shares: nobody is told anything was lost (key "${key}")`, async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const m1 = await castFile(); let maker = (await getPlay('p1'))!
  await fresh(key); await importFile(m1); await update(p => ({ ...p, view: 'director' }), 1500); await update(p => setCut(p, 'l3', true), 3000); const d1 = await castFile(); const dir = (await getPlay('p1'))!
  await fresh('k'); await savePlay(maker); expect(await opened(d1)).toEqual([]); await update(says('l2', 'Is that everything he wrote to us?'), 5000); const m2 = await castFile(); maker = (await getPlay('p1'))!
  await fresh(key); await savePlay(dir); expect(await opened(m2)).toEqual([]); expect([await cutOf('l3'), await words('l2')]).toEqual([true, 'Is that everything he wrote to us?'])
  // The director, not having opened that yet, sends only a note: the maker keeps the correction, and there is nothing to say.
  await fresh(key); await savePlay(dir); await update(p => saveNote(p, note), 6000); const d2 = await castFile()
  await fresh('k'); await savePlay(maker); expect(await opened(d2)).toEqual([]); expect(await words('l2')).toBe('Is that everything he wrote to us?')
})
for (const how of ['ticked off', 'deleted']) it(`the maker has two devices: a note the director ${how} stays gone on both`, async () => {
  await savePlay(base({ updatedAt: 1000 })); const made = await castFile(), first = (await getPlay('p1'))!
  await fresh(); await importFile(made); await update(p => ({ ...p, view: 'director' }), 1500); await update(p => saveNote(saveNote(p, note), { ...note, id: 'n2' }), 2000); const d1 = await castFile()
  await update(p => (how === 'deleted' ? removeNote(p, 'n1') : saveNote(p, { ...note, done: true })), 5000); const d2 = await castFile()
  await fresh(); await savePlay(first); await importFile(d1); const phone1 = await own(); await importFile(d2); const phone2 = await own(), phone = (await getPlay('p1'))!
  await fresh(); await importFile(phone1); await update(p => ({ ...p, me: ['c1'] }), 3000); await importFile(phone2); const ids = async () => (await getPlay('p1'))!.notes?.map(n => n.id)
  expect(await ids()).toEqual(['n2']); const laptop = await own()
  await fresh(); await savePlay(phone); await importFile(laptop); expect(await ids()).toEqual(['n2'])
})

for (const touched of [false, true]) it(`a note ticked off, sent, put back and sent again reaches the actor who made the play${touched ? ', who changed something in between' : ''}`, async () => {
  const now = (n: number) => vi.spyOn(Date, 'now').mockImplementation(() => n), step = async (f: (p: Play) => Play, t: number) => { const m = now(t); await update(f, t); m.mockRestore() }
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const first = await castFile(); let actor = (await getPlay('p1'))!
  await fresh(); await importFile(first); await step(p => ({ ...p, view: 'director' }), 1500); let director = (await getPlay('p1'))!
  const send = async (f: (p: Play) => Play, t: number) => { await fresh(); await savePlay(director); await step(f, t); director = (await getPlay('p1'))!; const b = await castFile(); await fresh('k'); await savePlay(actor); await importFile(b); actor = (await getPlay('p1'))!; return actor.notes?.length ?? 0 }
  expect(await send(p => saveNote(p, note), 3000)).toBe(1)
  expect(await send(p => saveNote(p, { ...note, done: true }), 4000)).toBe(0)
  if (touched) { await step(p => ({ ...p, characters: p.characters.map(c => ({ ...c, pace: 1.2 })) }), 6000); actor = (await getPlay('p1'))! }
  expect(await send(p => saveNote(p, note), 5000)).toBe(1)
})

it('a note sent and then kept private goes from the actor who made the play', async () => {
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const first = await castFile(), actor = (await getPlay('p1'))!
  await fresh(); await importFile(first); await update(p => ({ ...p, view: 'director' }), 1500); await update(p => saveNote(p, note), 3000); const one = await castFile(); await update(p => saveNote(p, { ...note, private: true }), 4000); const two = await castFile()
  await fresh(); await savePlay(actor); await importFile(one); expect((await getPlay('p1'))!.notes).toHaveLength(1); await importFile(two); expect((await getPlay('p1'))!.notes ?? []).toHaveLength(0)
})

it('a director who goes back to acting keeps the notes nobody else was sent', async () => {
  await savePlay(base({ me: ['c2'], updatedAt: 1000 })); const first = await castFile(), other = (await getPlay('p1'))!
  await fresh(); await importFile(first); await update(p => ({ ...p, view: 'director' }), 1500); await update(p => saveNote(p, { ...note, private: true }), 2000); const sent = await castFile(); await update(p => ({ ...p, view: undefined, me: ['c1'] }), 2500); const director = (await getPlay('p1'))!
  await fresh(); await savePlay(other); await importFile(sent); await update(p => setCut(p, 'l3', true), 4000); const back = await castFile()
  await fresh(); await savePlay(director); await importFile(back); expect((await getPlay('p1'))!.notes).toHaveLength(1)
})

for (const how of ['done', 'private'] as const) it(`a note marked ${how}, sent, and opened up again outlasts the actor's older copy`, async () => {
  const step = async (f: (p: Play) => Play, t: number) => { const m = vi.spyOn(Date, 'now').mockImplementation(() => t); await update(f, t); m.mockRestore() }
  await savePlay(base({ me: ['c1'], updatedAt: 1000 })); const first = await castFile(); let actor = (await getPlay('p1'))!
  await fresh(); await importFile(first); await step(p => ({ ...p, view: 'director' }), 1500); await step(p => saveNote(p, note), 2000); await step(p => saveNote(p, { ...note, [how]: true }), 3000); const sent = await castFile(); let director = (await getPlay('p1'))!
  await fresh('k'); await savePlay(actor); await importFile(sent); await step(says('l1', 'Dear Sirs.'), 4000); const back = await castFile()
  await fresh(); await savePlay(director); await step(p => saveNote(p, note), 5000); await importFile(back)
  expect((await getPlay('p1'))!.notes?.map(n => n.text)).toEqual([note.text])
})
