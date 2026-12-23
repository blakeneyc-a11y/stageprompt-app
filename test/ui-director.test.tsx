// @vitest-environment jsdom
import { fill, maybe, page, press, see, until, wipe } from './ui-helpers'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Character, DirectorNote, LineItem, Play } from '../src/core/types'
import { getPlay, savePlay } from '../src/store/db'
import { ActorNotes, DirectorScene, Notes, RunSheet, WhosHere, type Update } from '../src/ui/director'
import { usePlay } from '../src/ui/hooks'
import { clearBooking, getBooking } from '../src/ui/theatre'

const who = (id: string, name: string, colour: number, track?: string): Character => ({ id, name, brief: { gender: 'neutral', age: 'middle', traits: [] }, colour, ...(track && { track }) })
const say = (id: string, by: string, t: string, more: Partial<LineItem> = {}): LineItem => ({ id, kind: 'line', who: [by], segs: [{ k: 'say', t }], ...more })
const PLAY: Play = {
  id: 'p', title: 'The Ferry Light', me: ['tobin'], view: 'director', createdAt: 0, updatedAt: 0, narrator: { brief: { gender: 'neutral', age: 'middle', traits: [] } },
  characters: [who('mara', 'Mara', 0), who('tobin', 'Tobin', 1), who('post', 'The Postman', 2, 'Actor Four'), who('vicar', 'The Vicar', 3, 'Actor Four')],
  scenes: [
    { id: 's1', act: 'Act One', title: 'Supper', summary: 'Tobin comes home without the lantern.', views: { mara: { t: 'You wait.', want: 'to hear where he has been' } }, items: [
      { id: 'd1', kind: 'dir', text: 'A kitchen by the water.' }, say('l1', 'mara', 'Did you bring the lantern up from the boat?', { page: 3 }), say('l2', 'tobin', 'It went over the side.'), say('l3', 'mara', 'Then swim.')] },
    { id: 's2', act: 'Act One', title: 'The post', items: [say('l4', 'post', 'Letter for you.'), say('l5', 'mara', 'Thank you.')] },
    { id: 's3', act: 'Act Two', title: 'The funeral', items: [say('l6', 'vicar', 'We are gathered here.'), say('l7', 'tobin', 'Amen.')] },
  ],
}
const note = (id: string, more: Partial<DirectorNote>): DirectorNote => ({ id, kind: 'acting', text: id, at: 1, ...more })

let root: Root | undefined
function Load({ children }: { children: (play: Play, update: Update) => ReactNode }) {
  const { data, update } = usePlay('p')
  return data ? <>{children(data.play, update)}</> : null
}
async function show(children: (play: Play, update: Update) => ReactNode, notes?: DirectorNote[]) {
  await savePlay({ ...PLAY, ...(notes && { notes }) })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
  await act(async () => root!.render(<Load>{children}</Load>))
  await until(() => document.querySelector('section, .page'))
}
const saved = async () => (await getPlay('p'))!
const scene = (n: number) => (play: Play, update: Update) => <DirectorScene play={play} scene={play.scenes[n]} update={update} />
const cards = () => [...document.querySelectorAll('.dr-cards li')].map(li => li.textContent)
const shareWith = (share?: unknown, writeText?: unknown) => { Object.defineProperty(navigator, 'share', { value: share, configurable: true }); Object.defineProperty(navigator, 'clipboard', { value: writeText && { writeText }, configurable: true }) }

beforeEach(async () => { await wipe(); location.hash = '#/play/p' })
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; clearBooking(); shareWith() })

describe('running order', () => {
  it('shows acts, sections, open notes and parts', async () => {
    await show(play => <RunSheet play={play} />, [note('a', { scene: 's1', item: 'l1' }), note('b', { scene: 's1', done: true })])
    expect([...document.querySelectorAll('.act')].map(h => h.textContent)).toEqual(['Act One under a minute', 'Act Two under a minute', 'Parts'])
    const first = document.querySelector<HTMLAnchorElement>('.sections a')!
    expect(first.getAttribute('href')).toBe('#/play/p/scene/s1')
    expect(first.textContent).toMatch(/Tobin comes home without the lantern\..*With Mara and Tobin\..*1 note/)
    expect(page()).toMatch(/Actor FourThe Postman and The Vicar2 lines, 7 words, under a minute of talking\. In 2 sections/)
  })
})

describe('who’s here', () => {
  it('reorders the sections as people are marked away, and remembers it', async () => {
    await show(play => <WhosHere play={play} />)
    expect(cards()).toHaveLength(3)
    expect(page()).not.toContain('One or two away')
    await press('Actor Four')
    expect(cards().map(c => c!.match(/^(Supper|The post|The funeral)/)![0])).toEqual(['Supper', 'The post', 'The funeral'])
    expect(cards()[1]).toContain('The Postman is away. The app reads 1 line.')
    await press('Mara')
    expect(cards().find(c => c!.startsWith('The post'))).toContain('Nobody in it is here.')
    expect(maybe('Run it: The post')).toBeUndefined()
    await act(async () => root!.unmount())
    await show(play => <WhosHere play={play} />)
    expect(maybe('Mara')!.getAttribute('aria-pressed')).toBe('false')
    await press('Mark everyone here')
    expect(maybe('Mara')!.getAttribute('aria-pressed')).toBe('true')
  })
  it('runs a section live, with only the people who are here as the ones speaking', async () => {
    await show(play => <WhosHere play={play} />)
    await press('Tobin')
    await press('Run it: Supper')
    await until(() => location.hash === '#/play/p/stage')
    const b = getBooking()!
    expect(b).toMatchObject({ mode: 'run', help: 'full', live: true, title: 'Supper', scene: { id: 's1' }, home: 'play/p' })
    expect(b.play.me).toEqual(['mara'])
    expect(b.play.view).toBeUndefined()
    expect(b.listener).toBeUndefined()
  })
})

describe('a section', () => {
  it('takes a note on a line, for whoever says it, and shows it in the margin', async () => {
    await show(scene(0))
    await press(/^MaraDid you bring/)
    await press('Add a note')
    expect(document.activeElement).toBe(document.querySelector('textarea'))
    expect(maybe('Mara')!.getAttribute('aria-pressed')).toBe('true')
    expect((maybe('Save the note') as HTMLButtonElement).disabled).toBe(true)
    await fill('The note', '  Slower, you know the answer.  ')
    await press('Save the note')
    await press('Acting note for Mara: Slower, you know the answer.')
    expect((await saved()).notes).toMatchObject([{ text: 'Slower, you know the answer.', kind: 'acting', who: ['mara'], scene: 's1', item: 'l1' }])
    await press('Delete it')
    await see('Note deleted.')
    expect((await saved()).notes).toEqual([])
    await press('Undo')
    await until(() => maybe(/^Acting note for Mara/))
    expect((await saved()).notes).toHaveLength(1)
  })
  it('doesn’t send a lighting note to the actor whose line it’s on', async () => {
    await show(scene(0))
    await press(/^MaraDid you bring/)
    await press('Add a note')
    await press('Lights & sound')
    await see('for whoever runs the lights and sound')
    await fill('The note', 'Fade on “boat”.')
    await press(/^Keep it to myself/)
    await press('Save the note')
    await until(() => maybe('Lights & sound note: Fade on “boat”.'))
    const [n] = (await saved()).notes!
    expect(n).toMatchObject({ kind: 'tech', private: true })
    expect(n.who).toBeUndefined()
  })
  it('cuts a line, leaves it on the page, and puts it back', async () => {
    await show(scene(0))
    await press(/^MaraThen swim/)
    await press('Cut it')
    await see('Line cut.')
    expect((await saved()).scenes[0].items[3].cut).toBe(true)
    await press(/^MaraThen swim.*Cut$/)
    await press('Put it back')
    await see('Put back.')
    expect((await saved()).scenes[0].items[3].cut).toBeFalsy()
  })
  it('says what each of them wants, and reads the whole thing aloud without cuts or a part of mine', async () => {
    await show((play, update) => <DirectorScene play={{ ...play, scenes: play.scenes.map(s => ({ ...s, items: s.items.map(i => (i.id === 'l2' ? { ...i, cut: true } : i)) })) }} scene={play.scenes[0]} update={update} />)
    expect(document.querySelector('.dr-wants')!.textContent).toBe('Marato hear where he has been')
    await press('Hear it read')
    await until(() => location.hash === '#/play/p/stage')
    const b = getBooking()!
    expect(b.mode).toBe('listen')
    expect(b.play.me).toBeUndefined()
    expect(b.scene.items.map(i => i.id)).toEqual(['d1', 'l1', 'l3'])
  })
  it('says who the app will read for, and won’t run with nobody', async () => {
    await show(scene(1))
    await press('The Postman')
    await see('The Postman is away. The app reads 1 line.')
    await press('Mara')
    expect((maybe('Run it with who’s here') as HTMLButtonElement).disabled).toBe(true)
  })
  it('moves on to the next section', async () => {
    await show(scene(0))
    expect((maybe('Previous section') as HTMLButtonElement).disabled).toBe(true)
    await press('Go on to “The post”')
    expect(location.hash).toBe('#/play/p/scene/s2')
  })
})

describe('notes', () => {
  const NOTES = [
    note('Slower', { scene: 's1', item: 'l1', who: ['mara'] }), note('Worried about her', { who: ['mara'], private: true }),
    note('Cross left', { kind: 'blocking', scene: 's2', item: 'l4', who: ['post'] }), note('Louder', {}), note('Dim it', { kind: 'tech', scene: 's1', item: 'd1' }),
  ]
  const listed = () => [...document.querySelectorAll('.dr-note > span')].map(x => x.textContent)
  it('says how to add one', async () => {
    await show((play, update) => <Notes play={play} update={update} />)
    expect(page()).toContain('tap a line, then tap “Add a note”')
  })
  it('groups them, filters them, and ticks them off', async () => {
    await show((play, update) => <Notes play={play} update={update} />, NOTES)
    expect(listed()).toEqual(['Worried about her', 'Louder', 'Dim it', 'Slower', 'Cross left'])
    expect([...document.querySelectorAll('.dr-notes h2')].map(h => h.textContent)).toEqual(['The whole play', 'Supper', 'The post'])
    await press('Blocking')
    expect(listed()).toEqual(['Cross left'])
    await press('Done: Cross left')
    await see('No notes like that.')
    expect((await saved()).notes!.find(n => n.id === 'Cross left')!.done).toBe(true)
    await press('Undo')
    await until(() => listed().length === 1)
    await press('Done: Cross left')
    await press('Show 1 done')
    expect(maybe('Done: Cross left')!.getAttribute('aria-checked')).toBe('true')
  })
  it('sends one actor theirs, without the private ones', async () => {
    const copied = vi.fn(async (_: string) => {})
    shareWith(undefined, copied)
    await show((play, update) => <Notes play={play} update={update} />, NOTES)
    await press('Mara (3)')
    expect(page()).toContain('One note you’re keeping to yourself is left out')
    await press('Send Mara’s 2 notes')
    await see('Copied.')
    expect(copied.mock.calls[0][0]).toBe('Notes for Mara, The Ferry Light\n\nThe whole play\n• Louder (for everyone)\n\nSupper\n• Page 3, “Did you bring the lantern up…”: Slower')
  })
  it('uses the phone’s own sharing, stays quiet if they back out, and shows the text if it fails', async () => {
    const share = vi.fn<(d: { text: string }) => Promise<void>>(async () => { throw new DOMException('no', 'AbortError') })
    shareWith(share)
    await show((play, update) => <Notes play={play} update={update} />, NOTES)
    await press('Lights & sound')
    await press('Send the lights and sound notes')
    expect(share.mock.calls[0][0].text).toContain('Dim it')
    expect(document.querySelector('textarea')).toBeNull()
    share.mockRejectedValue(new Error('blocked'))
    await press('Send the lights and sound notes')
    await until(() => document.querySelector('textarea')?.value.includes('Dim it'))
  })
  it('edits one in place and deletes with one tap', async () => {
    await show((play, update) => <Notes play={play} update={update} />, NOTES)
    await press('Change: Slower')
    await fill('The note', 'Much slower')
    await press('Save the note')
    await until(() => listed().includes('Much slower'))
    expect((await saved()).notes!.find(n => n.id === 'Slower')).toEqual({ ...NOTES[0], text: 'Much slower', changedAt: expect.any(Number) })
    await press('Delete: Louder')
    await see('Note deleted.')
    expect(listed()).not.toContain('Louder')
  })
  it('says so when a change can’t be saved', async () => {
    await show(play => <Notes play={play} update={async () => { throw new Error('full') }} />, NOTES)
    await press('Delete: Louder')
    await see('That couldn’t be saved.')
    expect(listed()).toContain('Louder')
  })
  it('shows an actor only what’s meant for them', async () => {
    await show(play => <section><ActorNotes play={play} ids={['mara']} /></section>, NOTES)
    expect(page()).toMatch(/Louder.*Slower.*Supper/)
    expect(page()).not.toMatch(/Worried|Dim it|Cross left/)
    await act(async () => root!.unmount())
    await show(play => <section><ActorNotes play={play} ids={['tobin']} sceneId="s1" /></section>, NOTES)
    expect(document.querySelector('.dr-for-me')).toBeNull()
  })
})
