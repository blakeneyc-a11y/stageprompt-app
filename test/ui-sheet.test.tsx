// @vitest-environment jsdom
import { act } from 'react'
import { beforeEach, expect, it } from 'vitest'
import { addPlay, fill, open, page, pause, press, until, wipe } from './ui-helpers'
import { listPlays, savePlay } from '../src/store/db'
beforeEach(wipe)
const outside = async () => { const d = document.querySelector('dialog')!; await act(async () => { d.dispatchEvent(new Event('pointerdown', { bubbles: true })); d.dispatchEvent(new MouseEvent('click', { bubbles: true })) }); await pause(20) }
it('a tap outside keeps a half-written note', async () => {
  await addPlay()
  const [p] = await listPlays(); await savePlay({ ...p, view: 'director' })
  await open(`#/play/${encodeURIComponent(p.id)}/notes`)
  await press('Add a note on the whole play')
  await fill('The note', 'Slower through the whole of the kitchen, and nobody sits before Mara does.')
  document.querySelector('textarea')!.focus(); await outside()
  const gone = !document.querySelector('dialog')
  if (gone) await press('Add a note on the whole play')
  expect({ gone, text: document.querySelector('textarea')!.value }).toEqual({ gone: false, text: 'Slower through the whole of the kitchen, and nobody sits before Mara does.' })
})
it('a tap outside keeps a half-made correction to a line', async () => {
  await addPlay()
  await press('Script')
  await until(() => document.querySelector('.it.line'))
  await act(async () => { document.querySelector<HTMLElement>('.it.line')!.click() })
  await fill(/^The words/, 'Did you bring both of the lanterns up from the boat?')
  document.querySelector('textarea')!.focus(); await outside()
  expect({ open: !!document.querySelector('dialog'), kept: page().includes('both of the lanterns') }).toEqual({ open: true, kept: true })
})
