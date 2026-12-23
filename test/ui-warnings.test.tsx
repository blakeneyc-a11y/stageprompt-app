// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest'
import { act } from 'react'
import { open, page, pause, wipe } from './ui-helpers'
import { setCut } from '../src/core/director'
import { exportPlay } from '../src/store/backup'
import * as db from '../src/store/db'
import { samplePlay } from './store-sample'
beforeEach(wipe)
it('the maker corrected a line after the director’s cut; the director has no recordings', async () => {
  const mine = samplePlay({ updatedAt: 1000 })
  await db.savePlay({ ...setCut(mine, 'l3', true), view: 'director', updatedAt: 2000, scriptAt: 2000 })
  const f = await exportPlay('p1', { forCast: true, keys: new Set() })
  await db.savePlay({ ...setCut(mine, 'd1', true), updatedAt: 3000, scriptAt: 3000 })
  await open('/add'); const el = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(el, 'files', { value: [new File([f.blob], f.name)], configurable: true })
  await act(async () => { el.dispatchEvent(new Event('change', { bubbles: true })) }); await pause(60)
  expect(page()).toContain('yours stays as it is')
})
