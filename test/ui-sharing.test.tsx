// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { fakeEleven, open, page, pause, press, say, see, until, wipe } from './ui-helpers'
import { exportPlay } from '../src/store/backup'
import * as db from '../src/store/db'
import { setKeys, setSettings } from '../src/store/settings'
import { samplePlay } from './store-sample'
beforeEach(wipe)
const v = (id: string) => ({ provider: 'elevenlabs' as const, voiceId: id, name: id })
const voiced = (more = {}) => { const p = samplePlay(more); return { ...p, characters: p.characters.map((c, i) => ({ ...c, voice: v('v' + i) })), narrator: { ...p.narrator, voice: v('n') } } }
async function choose(blob: Blob, name: string) {
  await open('/add')
  const el = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(el, 'files', { value: [new File([blob], name)], configurable: true })
  await act(async () => { el.dispatchEvent(new Event('change', { bubbles: true })) })
  await pause(60)
}
it('a director opening an updated copy goes to the play', async () => {
  await db.savePlay(voiced({ me: undefined, view: 'director' }))
  const f = await exportPlay('p1')
  await choose(f.blob, f.name)
  expect(page()).not.toContain('Who are you playing?')
})
it('uncast play with a key: the share sheet says the voices are missing', async () => {
  fakeEleven(); setKeys({ elevenlabs: 'k' })
  await db.savePlay({ ...samplePlay(), characters: samplePlay().characters.map(c => ({ ...c, voice: undefined })) })
  await open('')
  await press(/^More for/); await press('Share with the cast'); await pause(30)
  expect(page()).toMatch(/1\. Record every voice.{5,}2\. Send the file/)
})
it.each(['eleven_v4', 'eleven_v4_turbo'] as const)('new phone, %s, no key: hears the recordings', async model => {
  fakeEleven(); setKeys({ elevenlabs: 'k' }); setSettings({ voiceModel: model })
  await db.savePlay(voiced()); await open('/play/p1/cast'); await press('Record them now'); await see(/costs nothing more|other voices are all saved/)
  const { keysFor } = await import('../src/voice/lineaudio'), { settingsFor } = await import('../src/store/settings')
  const p = (await db.getPlay('p1'))!, f = await exportPlay('p1', { withAudio: true, keys: keysFor(p, settingsFor(p)) })
  await wipe(); setSettings({}); expect(f.blob.size).toBeGreaterThan(500)
  await choose(f.blob, f.name)
  await press(/^Mr\. Hale/); await until(() => document.querySelector('.sections'))
  await open('/play/p1/cast'); await pause(30)
  expect(page()).toContain('You’ll hear the voices that were recorded')
})
it('storage that has filled up: practising says it isn’t being kept', async () => {
  await db.savePlay(samplePlay()); await open('/play/p1/cast')
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError') } as any
  try {
    await open('/play/p1'); await press(/^You’re playing/); await press(/^Agnes/); await pause(20)
    expect(page()).toMatch(/couldn’t be saved|out of room/)
  } finally { IDBObjectStore.prototype.put = put }
})

it('no room: a run says its marks are not being kept', async () => {
  const { SCRIPT, addPlay } = await import('./ui-helpers'); void SCRIPT
  await addPlay()
  const { setTypingNow } = await import('../src/ui/theatre'); setTypingNow(true)
  await press(/SCENE ONE|Scene One/i); await press(/^Rehearse/); 
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError') } as any
  try {
    await press('Start the scene')
    await say('It went over the side with the oars.'); await say('I rowed toward the smell of your cooking.'); await say('And you always burn the onions.')
    await until(() => /Run it again|Again|Back/.test(page())); await pause(1500)
    const id = (await db.listPlays())[0].id
    expect([(await db.getProgress(id)).size, page()]).toEqual([0, expect.stringMatching(/couldn’t be saved/)])
  } finally { IDBObjectStore.prototype.put = put }
})
it('changing a voice stops the recording of the old one', async () => {
  const { calls } = fakeEleven(); setKeys({ elevenlabs: 'k' })
  const real = globalThis.fetch
  let let_go = () => {}
  const held = new Promise<void>(ok => { let_go = ok })
  vi.stubGlobal('fetch', async (u: string, init: RequestInit) => { if (String(u).includes('/v1/text-to-speech')) { calls.push(`made ${u}`); await held; return new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'audio/mpeg' } }) } return real(u, init) })
  const p = voiced(); p.scenes[0].items.push(...Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, kind: 'line' as const, who: ['c2'], segs: [{ k: 'say' as const, t: `Another thing about the lamp, number ${i}.` }] })))
  await db.savePlay(p); await open('/play/p1/cast'); await press('Record them now'); await see(/Recording 0 of/)
  await press(/^Change voice for Agnes/); await press(/^Use Voice/); await pause(60); let_go(); await pause(80)
  expect(calls.filter(c => c.startsWith('made')).length).toBeLessThan(5)
  expect(page()).not.toContain('Recording ')
})
