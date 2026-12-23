import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, spoken, type CastVoice, type Play } from '../src/core/types'
import { exportPlay, importFile } from '../src/store/backup'
import { clearAudio, deletePlay, getPlay, listPlays, putAudio, savePlay } from '../src/store/db'
import { setKeys, setSettings, settingsFor } from '../src/store/settings'
import { keysFor } from '../src/voice/lineaudio'
import { sameScript } from '../src/core/practice'
import { samplePlay } from './store-sample'
const v = (id: string): CastVoice => ({ provider: 'elevenlabs', voiceId: id, name: id })
const base = (more: Partial<Play> = {}): Play => { const p = samplePlay({ me: undefined, ...more }); return { ...p, characters: p.characters.map((c, i) => ({ ...c, voice: v('v' + i) })), narrator: { ...p.narrator, voice: v('nar') } } }
const says = (id: string, t: string) => (p: Play): Play => ({ ...p, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => i.id === id ? { ...i, segs: [{ k: 'say' as const, t }] } as typeof i : i) })) })
const wipe = async () => { for (const p of await listPlays()) await deletePlay(p.id); await clearAudio() }
const fresh = async (key = '') => { await wipe(); setSettings(DEFAULT_SETTINGS); setKeys({ elevenlabs: key, anthropic: '' }) }
const update = async (f: (p: Play) => Play, now: number) => { const was = (await getPlay('p1'))!, e = f(was); await savePlay({ ...e, updatedAt: now, ...(!sameScript(was, e) && { scriptAt: now }) }) }
const record = async (p: Play) => { for (const k of keysFor(p, settingsFor(p))) await putAudio(k, new Blob([k], { type: 'audio/mpeg' }), { chars: 1, playId: p.id }) }
const castFile = async () => { const p = (await getPlay('p1'))!; return (await exportPlay('p1', { forCast: true, keys: keysFor(p, settingsFor(p)) })).blob }
const own = async (withAudio = false) => { const p = (await getPlay('p1'))!; return (await exportPlay('p1', { withAudio, ...(withAudio && { keys: keysFor(p, settingsFor(p)) }) })).blob }
const words = async (id: string) => spoken((await getPlay('p1'))!.scenes[0].items.find(i => i.id === id) as any)
beforeEach(() => fresh())
for (const key of ['', 'k']) for (const audio of [false, true]) {
it(`M1 maker's phone opened the cast file; laptop corrected later and saved across (key "${key}" audio ${audio})`, async () => {
  setKeys({ elevenlabs: 'k' }); await savePlay(base({ me: ['c1'], updatedAt: 1000 })); await record(base())
  const cast = await castFile()
  await update(says('l2', 'The corrected words.'), 5000); await record((await getPlay('p1'))!); const laptop = await own(audio)
  await fresh(key); await importFile(cast); await update(p => ({ ...p, me: ['c1'] }), 2000)
  const warn: string[] = []
  await importFile(laptop, { onWarning: w => warn.push(w) })
  expect([await words('l2'), warn]).toEqual(['The corrected words.', []])
})
it(`M2 the phone's stale copy brought to the laptop (key "${key}" audio ${audio})`, async () => {
  setKeys({ elevenlabs: 'k' }); await savePlay(base({ me: ['c1'], updatedAt: 1000 })); await record(base())
  const cast = await castFile()
  await fresh(key); await importFile(cast); await update(p => ({ ...p, me: ['c1'] }), 2000); const phone = await own(audio)
  await fresh('k'); await savePlay(base({ me: ['c1'], updatedAt: 1000 })); await update(says('l2', 'The corrected words.'), 5000)
  await importFile(phone)
  expect(await words('l2')).toBe('The corrected words.')
})
}
it('M3 mouth colour changed by the director reaches an actor who never touched theirs', async () => {
  setKeys({ elevenlabs: 'k' }); await savePlay(base({ updatedAt: 1000 })); const c1 = await castFile()
  await update(p => ({ ...p, characters: p.characters.map(c => c.id === 'c2' ? { ...c, colour: 7, look: { hair: 'beard' } as any } : c) }), 3000); const c2 = await castFile()
  await fresh('k'); await importFile(c1); await update(p => ({ ...p, me: ['c1'] }), 1500); await importFile(c2)
  const c = (await getPlay('p1'))!.characters[1]
  expect([c.look, c.colour]).toEqual([{ hair: 'beard' }, 7])
})
