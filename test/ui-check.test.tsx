// @vitest-environment jsdom
/** Bugs found in the December check, on the screens. */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isLine } from '../src/core/types'
import { withoutNotes } from '../src/importer/direct'
import { listPlays, savePlay } from '../src/store/db'
import { getKeys, setKeys } from '../src/store/settings'
import { keepCurrent } from '../src/ui/current'
import { addPlay, clips, fakeEleven, fill, maybe, say, open, page, pause, press, see, until, wipe } from './ui-helpers'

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

const flagFirst = async () => { const p = await only(), id = (await first()).id; await savePlay({ ...p, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => (i.id === id ? { ...i, flag: 'Is this right?' } : i)) })) }) }
const words = (l: { segs: { t: string }[] }) => l.segs.map(s => s.t).join(' ')

it('a double tap on Save adds a new line once', async () => {
  await addPlay()
  const n = (await only()).scenes[0].items.length
  await press(/^Script/); await press(/Did you bring the lantern/); await press('Add a line after')
  await fill(/^The words/, 'And the oars?')
  const save = await until(() => maybe('Save'))
  await act(async () => { save.click(); save.click() })
  await until(() => !document.querySelector('dialog')); await pause(30)
  expect((await only()).scenes[0].items).toHaveLength(n + 1)
})
it('“It’s right as it is” and “Cut it” keep a correction typed first', async () => {
  await addPlay(); await flagFirst()
  await open(`#/play/${(await only()).id}/script`)
  await press(/Did you bring the lantern/); await fill(/^The words/, 'Did you bring the lamp?'); await press('It’s right as it is')
  await vi.waitFor(async () => expect([words(await first()), (await first()).flag]).toEqual(['Did you bring the lamp?', undefined]))
  await press(/Did you bring the lamp/); await fill(/^The words/, 'Where’s the lamp?'); await press('Cut it')
  await vi.waitFor(async () => expect([words(await first()), (await first()).cut]).toEqual(['Where’s the lamp?', true]))
})
it('another take leaves the query on the line, and new words wait for Save', async () => {
  fakeEleven(); await addPlay(); await flagFirst()
  setKeys({ ...getKeys(), elevenlabs: 'k-123456' })
  const p = await only(), voice = { provider: 'elevenlabs' as const, voiceId: 'v', name: 'V' }
  await savePlay({ ...p, characters: p.characters.map(c => ({ ...c, voice })), narrator: { ...p.narrator, voice } })
  await open(`#/play/${p.id}/script`)
  await press(/Did you bring the lantern/); await press('Another take')
  await vi.waitFor(async () => expect([(await first()).take, (await first()).flag]).toEqual([1, 'Is this right?']))
  await fill(/^The words/, 'Did you bring the lamp?')
  await press('Another take'); await pause(20)
  expect(words(await first())).toContain('lantern')
  await press('Save')
  await vi.waitFor(async () => expect([words(await first()), (await first()).take]).toEqual(['Did you bring the lamp?', 2]))
})
it('changing only a comma doesn’t leave the old wording behind as acting notes', async () => {
  await addPlay()
  await press(/^Script/); await press(/Did you bring the lantern/); await fill(/^The words/, 'Did you bring the lantern up, from the boat?'); await press('Save')
  await vi.waitFor(async () => expect(words(await first())).toContain('up, from'))
  expect((await first()).acting).toBeUndefined()
})
it('lines learned in Build become solid', async () => {
  await addPlay()
  const p = await only(), s = p.scenes[0]
  await open(`#/play/${p.id}/scene/${s.id}`)
  await press(/^Build it up/); await press('Start building')
  const line = s.items.filter(isLine).find(l => p.me!.includes(l.who[0]))!
  await until(() => document.querySelector('.typing input'))
  const { getProgress } = await import('../src/store/db')
  for (let i = 0; i < 8 && !(await getProgress(p.id)).get(line.id); i++) { await say(words(line)); await pause(20); if (maybe('Next')) await press('Next') }
  expect((await getProgress(p.id)).get(line.id)!.attempts.at(-1)!.help).toBe('hidden')
})
it('keeps the typing box between lines, so a phone’s keyboard stays up', async () => {
  await addPlay()
  const p = await only()
  await open(`#/play/${p.id}/scene/${p.scenes[0].id}`)
  await press(/^Rehearse/); await press('Start the scene')
  const box = await until(() => document.querySelector('.typing input'))
  await say('It went over the side with the oars.')
  expect(document.querySelector('.typing input')).toBe(box)
  await until(() => document.querySelector('.typing input[placeholder^=Type]'))
  expect(document.querySelector('.typing input')).toBe(box)
})

it('typing: Enter goes on from the marks, and the cursor comes back for the next line', async () => {
  await addPlay()
  localStorage.setItem('offbook.how', JSON.stringify({ mode: 'run', stop: true }))
  const p = await only()
  await open(`#/play/${p.id}/scene/${p.scenes[0].id}`)
  await press('Start the scene')
  await say('something else entirely')
  const go = await until(() => document.querySelector<HTMLButtonElement>('.typing button'))
  await until(() => maybe('Hear it'))
  expect([go.disabled, go.textContent]).toEqual([false, 'Go on'])
  ;(document.activeElement as HTMLElement).blur()
  await act(async () => { document.querySelector('form')!.requestSubmit() })
  await until(() => document.querySelector('.typing input[placeholder^=Type]'))
  expect(document.activeElement).toBe(document.querySelector('.typing input'))
})
