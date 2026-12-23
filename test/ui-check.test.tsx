// @vitest-environment jsdom
/** Bugs found in the December check, on the screens. */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isLine } from '../src/core/types'
import { withoutNotes } from '../src/importer/direct'
import { listPlays, savePlay } from '../src/store/db'
import { getKeys, setKeys } from '../src/store/settings'
import { keepCurrent } from '../src/ui/current'
import { addPlay, clips, fakeEleven, maybe, open, page, pause, press, see, until, wipe } from './ui-helpers'

beforeEach(wipe)
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const only = async () => (await listPlays())[0]
const first = async () => (await only()).scenes[0].items.find(isLine)!

it('two quick choices for a mouth are both kept', async () => {
  await addPlay()
  await press('Cast'); await press(/^Change the mouth for Mara/i)
  const pick = (n: string) => [...document.querySelectorAll<HTMLElement>('dialog [role=radio]')].find(e => e.textContent === n)!
  await act(async () => { pick('Beard').click(); pick('Fangs').click() })
  await vi.waitFor(async () => expect((await only()).characters.find(c => /mara/i.test(c.name))?.look).toEqual({ hair: 'beard', teeth: 'fangs' }))
  await press('Back to how it was')
  await vi.waitFor(async () => expect((await only()).characters.find(c => /mara/i.test(c.name))?.look).toBeUndefined())
})

it('saving a line as it was doesn’t count as giving it acting notes', async () => {
  await addPlay()
  const before = withoutNotes(await only())
  await press(/^Script/); await press(/Did you bring the lantern/); await press('Save')
  await until(() => !document.querySelector('dialog'))
  expect(withoutNotes(await only())).toBe(before)
  expect((await first()).acting).toBeUndefined()
})

it('“Hear it” after another take plays the new take', async () => {
  let n = 0
  fakeEleven(path => (path.startsWith('/v1/text-to-speech') ? new Response(new Uint8Array([7, ++n])) : undefined))
  await addPlay()
  setKeys({ ...getKeys(), elevenlabs: 'k-123456' })
  const p = await only(), voice = { provider: 'elevenlabs' as const, voiceId: 'v', name: 'V' }
  await savePlay({ ...p, characters: p.characters.map(c => ({ ...c, voice })), narrator: { ...p.narrator, voice } })
  await open(`#/play/${p.id}/script`)
  await press(/Did you bring the lantern/)
  const last = async () => new Uint8Array(await clips.at(-1)!.arrayBuffer())[1]
  await press('Hear it'); await vi.waitFor(async () => expect(await last()).toBe(1))
  await until(() => maybe('Another take') && !(maybe('Another take') as HTMLButtonElement).disabled)
  await press('Another take'); await vi.waitFor(async () => expect(await last()).toBe(2))
  const count = clips.length
  await press('Hear it'); await vi.waitFor(() => expect(clips.length).toBe(count + 1))
  expect(await last()).toBe(2)
  expect(n).toBe(2)
})

it('the script shows everything again after switching from a part to directing', async () => {
  await addPlay()
  await press(/^Script/)
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role=radio]')].find(e => e.textContent === 'My lines')!.click() })
  await press(/You’re playing/); await press(/I’m directing/)
  await see('Did you bring the lantern')
  expect(page()).not.toContain('Nothing to show')
})

it('asks about credits again when they come back from changing the key', async () => {
  let shy = true
  fakeEleven(path => (path.startsWith('/v1/user/subscription') && shy ? new Response(JSON.stringify({ detail: { status: 'missing_permissions', message: 'missing the permission user_read' } }), { status: 401 }) : undefined))
  await addPlay()
  setKeys({ ...getKeys(), elevenlabs: 'k-654321' })
  await press('Cast')
  await see('allow User (read)')
  shy = false
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  await see('1,000 of 1,100')
})

it('leaving a run goes back to the page before it, not to a second copy', async () => {
  await addPlay()
  const p = await only()
  await press(/Scene One/i)
  await until(() => location.hash.includes('/scene/'))
  const at = location.hash, back = vi.spyOn(history, 'back')
  await press('Start the scene')
  await until(() => document.querySelector('.stage'))
  await press('Leave the scene')
  await until(() => location.hash === at)
  expect(back).toHaveBeenCalledOnce()
  expect(p.id).toBeTruthy()
})

it('counts lines without the cut ones when choosing a part', async () => {
  await addPlay()
  const p = await only(), n = p.scenes.flatMap(s => s.items).filter(i => isLine(i) && i.who[0] === 'mara').length
  let cut = 0
  await savePlay({ ...p, me: undefined, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => (isLine(i) && i.who[0] === 'mara' && cut < 2 ? (cut++, { ...i, cut: true }) : i)) })) })
  await open(`#/play/${p.id}`)
  await see('Who are you playing?')
  expect(maybe(/^Mara/i)!.textContent).toContain(`${n - 2} lines`)
})

it('moves on to a new version between pages, and never out of a run', async () => {
  document.body.innerHTML = '<script type="text/plain" src="/assets/index-old.js"></script>'
  vi.stubGlobal('fetch', async () => new Response('<script src="/assets/index-new.js"></script>'))
  vi.stubEnv('DEV', false)
  location.hash = '#/play/x/stage'
  await pause(5)
  const reload = vi.fn()
  keepCurrent(reload)
  document.dispatchEvent(new Event('visibilitychange'))
  await pause(20)
  expect(reload).not.toHaveBeenCalled()
  location.hash = '#/play/x'; await pause(20)
  expect(reload).not.toHaveBeenCalled()
  location.hash = '#/'; await pause(20)
  expect(reload).toHaveBeenCalledOnce()
  vi.unstubAllEnvs()
})
