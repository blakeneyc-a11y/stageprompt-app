// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Character, Look, VoiceBrief } from '../src/core/types'
import { LookEditor } from '../src/ui/looks'
import { lipsFor, lookOf, shape } from '../src/ui/mouth'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
const who = (brief: Partial<VoiceBrief> = {}, more: Partial<Character> = {}): Character =>
  ({ id: 'ann', name: 'Ann', colour: 2, brief: { gender: 'female', age: 'middle', traits: [], ...brief }, ...more })
const MOUTHS: Look['mouth'][] = ['female', 'male', 'child'], HAIR: Look['hair'][] = ['none', 'moustache', 'goatee', 'beard'], TEETH: Look['teeth'][] = ['even', 'gap', 'fangs', 'gold']

describe('how a character is drawn', () => {
  it('follows the script until something is chosen', () => {
    expect(lookOf(who())).toEqual({ mouth: 'female', hair: 'none', teeth: 'even' })
    expect(lookOf(who({ gender: 'neutral' })).mouth).toBe('female')
    expect(lookOf(who({ gender: 'male', age: 'old' }))).toEqual({ mouth: 'male', hair: 'moustache', teeth: 'even' })
    expect(lookOf(who({ gender: 'male', age: 'child' }))).toEqual({ mouth: 'child', hair: 'none', teeth: 'gap' })
    expect(lookOf(who({ gender: 'male', age: 'old' }, { description: 'A vampire' }))).toEqual({ mouth: 'male', hair: 'none', teeth: 'fangs' })
    expect(lookOf(who({}, { description: 'A vampire hunter' })).teeth).toBe('even')
  })
  it('keeps to what was chosen, and any hair goes with any mouth', () => {
    expect(lookOf(who({}, { look: { hair: 'beard' } }))).toEqual({ mouth: 'female', hair: 'beard', teeth: 'even' })
    expect(lookOf(who({ age: 'child' }, { look: { teeth: 'gold' } }))).toEqual({ mouth: 'child', hair: 'none', teeth: 'gold' })
    expect(lookOf(who({}, { description: 'A vampire', look: { teeth: 'even', hair: 'goatee' } }))).toEqual({ mouth: 'female', hair: 'goatee', teeth: 'even' })
    // A moustache nobody asked for goes with the man's mouth; one they asked for stays.
    expect(lookOf(who({ gender: 'male', age: 'old' }, { look: { mouth: 'female' } })).hair).toBe('none')
    expect(lookOf(who({ gender: 'male', age: 'old' }, { look: { mouth: 'female', hair: 'moustache' } })).hair).toBe('moustache')
  })
  it('changes nothing about the lips when only hair or teeth are chosen', () => {
    const plain = lipsFor(who())
    expect(lipsFor(who({}, { look: { hair: 'beard', teeth: 'gold' } }))).toEqual({ ...plain, hair: 'beard', teeth: 'gold' })
  })
  it('makes a man’s lips slimmer than a woman’s, and a child’s mouth narrower than either', () => {
    for (const name of ['Ann', 'Bo', 'Cass', 'Dev', 'Eli', 'Fern']) {
      const [f, m, k] = MOUTHS.map(mouth => lipsFor(who({}, { name, look: { mouth } })))
      expect(m.full).toBeLessThan(f.full - .5)
      expect(m.bow).toBeLessThan(f.bow - .5)
      const wide = (l: typeof f) => 2 * (50 - Number(/^M([\d.]+)/.exec(shape(l, 0).outer)![1]))
      expect(wide(k)).toBeLessThan(Math.min(wide(f), wide(m)) * .85)
    }
  })
  it('draws every combination, shut to wide open', () => {
    for (const mouth of MOUTHS) for (const hair of HAIR) for (const teeth of TEETH) for (const open of [0, .5, 1]) {
      const s = shape(lipsFor(who({}, { look: { mouth, hair, teeth } })), open)
      for (const v of Object.values(s)) {
        const text = typeof v === 'string' ? v : Object.values(v).join(' ')
        expect(text).not.toMatch(/NaN|undefined|Infinity/)
        for (const n of text.match(/-?[\d.]+/g)!) expect(Math.abs(Number(n))).toBeLessThan(125)
      }
    }
  })
  it('hangs chin hair from the lower lip', () => {
    const l = lipsFor(who({}, { look: { mouth: 'male' } })), first = (d: string) => Number(/^M[\d.-]+ ([\d.-]+)/.exec(d)![1])
    expect(first(shape(l, 1).goatee) - first(shape(l, 0).goatee)).toBeGreaterThan(20)
  })
})

describe('the editor', () => {
  let root: Root
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    document.body.innerHTML = '<div></div>'
    root = createRoot(document.body.firstElementChild!)
  })
  afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); vi.useRealTimers() })
  const show = (character: Character, taken?: number[]) => { const onChange = vi.fn(); act(() => root.render(<LookEditor character={character} onChange={onChange} taken={taken} />)); return onChange }
  const option = (name: string) => [...document.querySelectorAll<HTMLElement>('[role=radio]')].find(e => (e.getAttribute('aria-label') ?? e.textContent) === name)!
  const checked = () => [...document.querySelectorAll('[role=radio][aria-checked=true]')].map(e => e.getAttribute('aria-label') ?? e.textContent)

  it('shows what is drawn now, chosen or not', () => {
    show(who({ gender: 'male', age: 'old' }, { look: { teeth: 'gold' } }))
    expect(checked()).toEqual(['Male', 'Moustache', 'Gold', 'Sky'])
    expect(document.querySelectorAll('[role=radiogroup]')).toHaveLength(4)
  })
  it('adds each choice to the ones already made', () => {
    const onChange = show(who({}, { look: { hair: 'beard' } }))
    act(() => option('Fangs').click())
    expect(onChange).toHaveBeenLastCalledWith({ look: { hair: 'beard', teeth: 'fangs' }, colour: 2 })
    act(() => option('Male').click())
    expect(onChange).toHaveBeenLastCalledWith({ look: { hair: 'beard', mouth: 'male' }, colour: 2 })
  })
  it('changes the colour alone, and marks the ones others have', () => {
    const onChange = show(who(), [0, 2, 13])
    expect(document.querySelectorAll('.used')).toHaveLength(2)
    act(() => option('Tomato, used by someone else').click())
    expect(onChange).toHaveBeenLastCalledWith({ colour: 0 })
  })
  it('works from the arrow keys', () => {
    const onChange = show(who())
    option('None').focus()
    act(() => { option('None').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
    expect(onChange).toHaveBeenLastCalledWith({ look: { hair: 'beard' }, colour: 2 })
  })
  it('goes back to how it was, keeping the colour', () => {
    const back = () => document.querySelector<HTMLElement>('.looks-back')
    show(who())
    expect(back()).toBeNull()
    const onChange = show(who({}, { look: { mouth: 'child' }, colour: 7 }))
    act(() => back()!.click())
    expect(onChange).toHaveBeenLastCalledWith({ colour: 7 })
  })
  it('talks for two seconds after a change', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const frame = vi.fn(() => 1), stop = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame); vi.stubGlobal('cancelAnimationFrame', stop)
    show(who())
    expect(frame).not.toHaveBeenCalled()
    show(who({}, { look: { hair: 'goatee' } }))
    expect(frame).toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
    const goatee = () => document.querySelector('.looks-big [data-p=goatee]')!, rest = goatee().getAttribute('d')
    goatee().setAttribute('d', 'M0 0')
    act(() => { vi.advanceTimersByTime(2100) })
    expect(stop).toHaveBeenCalled()
    expect(goatee().getAttribute('d')).toBe(rest)
  })
})
