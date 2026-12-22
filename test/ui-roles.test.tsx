// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { addPlay, fill, heard, maybe, open, page, press, see, until, wipe } from './ui-helpers'
import { getPlay, listPlays, savePlay } from '../src/store/db'

beforeEach(wipe)
/** The sample play with its characters written up. */
async function studied() {
  await addPlay()
  const [p] = await listPlays(), play = (await getPlay(p.id))!
  const [mara, tobin] = ['Mara', 'Tobin'].map(n => play.characters.find(c => c.name.toLowerCase() === n.toLowerCase())!)
  tobin.bio = { background: 'Tobin runs the ferry.', wants: 'He wants to be let off.', others: [{ id: mara.id, t: 'He thinks she misses nothing.' }], open: ['Did he lose the lantern on purpose?'] }
  mara.bio = { background: 'Mara keeps the house.', wants: 'She wants the lantern back.', others: [] }
  play.scenes[0].summary = 'They argue about a lantern.'
  play.scenes[0].views = { [tobin.id]: { t: 'You come in wet, without the lantern.', want: 'to change the subject' }, [mara.id]: { t: 'He comes in wet, and you count what he’s carrying.', want: 'to hear him admit it' } }
  await savePlay(play)
  await open(`play/${p.id}`)
  return { id: p.id, mara, tobin }
}
const saved = async (id: string) => (await getPlay(id))!

describe('whoever is using it', () => {
  it('tells the play from my side, and turns round when I change parts', async () => {
    await studied()
    await see('You come in wet, without the lantern.')
    expect(page()).not.toContain('They argue about a lantern.')
    await press(/^tobin$/i)
    await see('Tobin runs the ferry.')
    await see('Did he lose the lantern on purpose?')
    await see('To change the subject')
    await press(/You’re playing/)
    await press(/^Mara\d/i)
    await see('Mara keeps the house.')
    await press('Sections')
    await see('you count what he’s carrying')
    await press(/Scene One/i)
    await see(/What you want To hear him admit it/)
  })
  it('gives someone with two parts both views', async () => {
    const { id, mara, tobin } = await studied(), p = await saved(id)
    await savePlay({ ...p, me: [mara.id, tobin.id] })
    await open(`play/${id}`)
    await press('My parts')
    await see('Tobin runs the ferry.'); await see('Mara keeps the house.')
    await press('Sections'); await press(/Scene One/i)
    await see('To hear him admit it'); await see('To change the subject')
  })
  it('changes a mouth for good', async () => {
    const { id, mara } = await studied()
    await press('Cast')
    await press(/^Change the mouth for Mara/i)
    await act(async () => { [...document.querySelectorAll<HTMLElement>('dialog [role=radio]')].find(e => e.textContent === 'Fangs')!.click() })
    await press('Done')
    await until(async () => (await saved(id)).characters.find(c => c.id === mara.id)?.look?.teeth === 'fangs')
    expect((await saved(id)).characters.find(c => c.id === mara.id)?.look?.teeth).toBe('fangs')
  })
})

describe('directing', () => {
  it('swaps the whole play over, and back again to the same part', async () => {
    const { id } = await studied()
    await press(/You’re playing/)
    await press(/^I’m directing/)
    await see('You’re directing')
    await see('They argue about a lantern.')
    expect(page()).not.toMatch(/lines solid/)
    expect(maybe('Speeches')).toBeUndefined()
    await open()
    await see('You’re directing')
    await open(`play/${id}`)
    await press('You’re directing')
    await press(/^Tobin\d/i)
    await see(/You’re playing Tobin/i)
  })
  it('reads for whoever is away, takes a note on the way, and shows it to the actor', async () => {
    const { id } = await studied()
    await press(/You’re playing/); await press(/^I’m directing/)
    await press('Who’s here')
    await press(/^Mara$/i)
    await press(/^Run it: Scene One/i)
    await until(() => maybe('They’ve said it'))
    expect(heard.at(-1)).toContain('lantern')
    expect(document.querySelector('.typing')).toBeNull()
    await press('Add a note')
    await fill('The note', 'Drip on her floor.')
    await press('Save the note')
    await until(() => maybe('Noted. Add another'))
    await press('They’ve said it')
    await until(() => heard.some(h => h.includes('harbour')))
    await press('Leave the scene')
    await open(`play/${id}`)
    await press('Notes')
    await see('Drip on her floor.')
    await press('You’re directing'); await press(/^Tobin\d/i)
    await until(() => document.querySelector('.tabs [aria-current=page]')?.textContent === 'Sections')
    await press(/^tobin$/i)
    await see('From your director'); await see('Drip on her floor.')
  })
  it('does not send an actor back to a section they are not in', async () => {
    const { id, tobin } = await studied()
    await press(/Scene One/i)
    await open(`play/${id}`)
    await see(/Back to “Scene One”|Back to “/)
    const p = await saved(id)
    await savePlay({ ...p, scenes: p.scenes.map((s, i) => i ? s : { ...s, items: s.items.map(x => x.kind === 'line' && x.who.includes(tobin.id) ? { ...x, cut: true } : x) }) })
    await open(); await open(`play/${id}`)
    await see(/You’re playing Tobin/i)
    expect(page()).not.toMatch(/Back to “/)
  })
})
