// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addPlay, fakeEleven, maybe, open, page, pause, press, see, until, wipe } from './ui-helpers'
import { audioKeys, getPlay, listPlays, savePlay } from '../src/store/db'
import { setKeys, setSettings, settingsFor } from '../src/store/settings'
import { planScene } from '../src/voice/lineaudio'
import { isLine, type Play } from '../src/core/types'

vi.mock('../src/importer', async o => ({ ...(await o() as object), directPlay: () => new Promise(() => {}) }))
beforeEach(wipe)
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const setup = async (over?: Parameters<typeof fakeEleven>[0], anthropic = '') => {
  await addPlay()
  fakeEleven(over)
  setKeys({ elevenlabs: 'sk_test_' + Math.random().toString(36).slice(2, 8), anthropic })
  await press('Cast')
  await until(() => document.querySelectorAll('.cast .voice b').length > 2)
  return (await listPlays())[0].id
}
const missing = async (id: string) => { const p = (await getPlay(id))!, have = await audioKeys(); return planScene(p.scenes[0].items, p, settingsFor(p)).filter(x => !have.has(x.key)).length }
const record = async () => { await press('Record them now'); await until(() => !maybe('Stop') && !maybe('Record them now')) }
const line = (p: Play) => p.scenes[0].items.filter(isLine)[0]

it('another take that can’t be made leaves the recording they had', async () => {
  let broke = false
  const id = await setup(p => (broke && p.startsWith('/v1/text-to-speech') ? new Response(JSON.stringify({ detail: { status: 'quota_exceeded', message: 'x' } }), { status: 401 }) : undefined))
  await record()
  broke = true
  await press('Script'); await press(/Did you bring the lantern/); await press('How the voice plays it'); await press('Another take')
  await see(/credits have run out/)
  expect([await missing(id), line((await getPlay(id))!).take]).toEqual([0, undefined])
})

it('without a key there is no other take to be had', async () => {
  await setup()
  await record()
  setKeys({ elevenlabs: '' })
  await press('Script'); await press(/Did you bring the lantern/); await press('How the voice plays it')
  await see('Hear it')
  expect(maybe('Another take')).toBeFalsy()
})

it('the take they approve is in the pieces the scene uses', async () => {
  const id = await setup(), p = (await getPlay(id))!
  line(p).segs = [{ k: 'say', t: 'Did you bring the lantern' }, { k: 'dir', t: '(Turning.)' }, { k: 'say', t: 'up from the boat?' }]
  await savePlay(p); setSettings({ readDirections: true })
  await open(`#/play/${id}/script`)
  await press(/Did you bring the lantern/); await press('How the voice plays it'); await press('Another take')
  for (let i = 0; i < 100 && !line((await getPlay(id))!).take; i++) await pause(10)
  const q = (await getPlay(id))!, have = await audioKeys()
  expect(planScene([line(q)], q, settingsFor(q)).filter(x => x.kind === 'line').map(x => have.has(x.key))).toEqual([true, true])
})

it('nothing is recorded while Claude is still writing the notes', async () => {
  await setup(undefined, 'sk-ant-x')
  await press('Direct the cast')
  await see(/Stay on this page/)
  expect((maybe('Record them now') as HTMLButtonElement).disabled).toBe(true)
})

it('the Cast page knows what the share sheet recorded, and the sheet what was never recorded', async () => {
  const id = await setup(), p = (await getPlay(id))!
  // Something said twice is one recording.
  p.scenes[0].items.push({ ...line(p), id: 'again' }); await savePlay(p)
  await open('#/'); await open(`#/play/${id}/cast`)
  await press('Share with the cast')
  await until(() => maybe('Record them now'))
  expect(page()).not.toMatch(/the script, the voices/)
  await press('Record them now'); await see(/Every line is recorded/); await press(/^Close/)
  await until(() => !/still to be recorded/.test(page()))
})
