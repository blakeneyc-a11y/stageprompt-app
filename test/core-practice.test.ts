import { describe, expect, it } from 'vitest'
import { chunkSpeech, cueFor, fade, initials, myLines, pickCues, recordAttempt, sceneStats, speeches, status, WAITS } from '../src/core/practice'
import type { Attempt, Item, LineItem, LineProgress, Play, Scene } from '../src/core/types'
import { spoken } from '../src/core/types'

const line = (id: string, who: string | string[], t: string): LineItem => ({ id, kind: 'line', who: [who].flat(), segs: [{ k: 'say', t }] })
const dir = (id: string, text: string): Item => ({ id, kind: 'dir', text })
const scene = (...items: Item[]): Scene => ({ id: 's', title: 'One', items })
const count = (s: string) => s.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)?.length ?? 0

const JAQUES = 'All the world’s a stage, and all the men and women merely players: they have their exits and their entrances; and one man in his time plays many parts, his acts being seven ages. At first the infant, mewling and puking in the nurse’s arms; and then the whining school-boy, with his satchel and shining morning face, creeping like snail unwillingly to school.'
const PLAIN = 'I went down to the harbour this morning. Nobody was there. The boats had all gone out before the light came up and the gulls were making the most of the quiet, which I suppose is what gulls do. Mr. Hale waved at me. No. He waved at the sea.'

describe('chunkSpeech', () => {
  it.each([JAQUES, PLAIN, 'No.', '', 'Yes. No. Maybe.', 'word '.repeat(70).trim(), 'I— I can’t — not now… not ever, do you hear me, not ever again.', 'Two  spaces here and  there , and a trailing one '])('gives the text back: %s', t => {
    expect(chunkSpeech(t).join(' ')).toBe(t)
  })
  it('makes phrases of a learnable size', () => {
    for (const t of [JAQUES, PLAIN]) for (const c of chunkSpeech(t)) {
      expect(count(c), c).toBeLessThanOrEqual(16)
      expect(count(c), c).toBeGreaterThanOrEqual(3)
    }
    for (const c of chunkSpeech('word '.repeat(70).trim())) expect(count(c)).toBeLessThanOrEqual(18)
  })
  it('breaks where an actor would breathe', () => {
    expect(chunkSpeech(JAQUES)[0]).toMatch(/players:$/)
    expect(chunkSpeech(PLAIN)[0]).toMatch(/morning\.$|there\.$/)
    expect(chunkSpeech(PLAIN).some(c => /Mr\.$/.test(c))).toBe(false)
  })
  it('leaves a short line whole', () => { expect(chunkSpeech('You never told me that.')).toEqual(['You never told me that.']) })
})

describe('initials', () => {
  it.each([
    ["Don't say preoccupied;", 'D… s… p…;'],
    ['I have a well-known cat.', 'I h… a w…-k… c….'],
    ['Go—no, wait…', 'G…—n…, w… …'],
    ['“Élise,” she said.', '“É…,” s… s….'],
    ['He said ‘come in’ and left.', 'H… s… ‘c… i…’ a… l….'],
    ['I’m goin’ now', 'I… g… n…'],
  ])('%s', (a, b) => expect(initials(a)).toBe(b))
})

describe('fade', () => {
  const hidden = (level: number, seed: string | number = 1) => new Set(fade(PLAIN, level, seed).flatMap((p, i) => p.hidden ? [i] : []))
  it('gives the text back and hides only words', () => {
    for (const l of [0, .3, 1]) {
      expect(fade(PLAIN, l, 1).map(p => p.t).join('')).toBe(PLAIN)
      for (const p of fade(PLAIN, l, 1)) if (p.hidden) expect(p.t).toMatch(/^[\p{L}\p{N}'’]+$/u)
    }
    expect(hidden(0).size).toBe(0)
    expect(fade(PLAIN, 1, 1).filter(p => /\p{L}/u.test(p.t)).every(p => p.hidden)).toBe(true)
  })
  it('only ever hides more, and the same way each time', () => {
    let prev = new Set<number>()
    for (let l = 0; l <= 1; l += .1) { const now = hidden(l); expect([...prev].every(i => now.has(i))).toBe(true); prev = now }
    expect(hidden(.4)).toEqual(hidden(.4))
    expect(hidden(.4, 'a')).not.toEqual(hidden(.4, 'b'))
  })
  it('keeps the words that carry the sense till last', () => {
    const left = fade('the captain and the harbour', .6, 3).filter(p => !p.hidden && p.t.trim()).map(p => p.t)
    expect(left).toEqual(['captain', 'harbour'])
  })
})

const DAY = 864e5
const go = (score: number, at: number, more: Partial<Attempt> = {}): Attempt => ({ at, mode: 'cues', score, said: '', help: 'hidden', prompted: false, ...more })
const feed = (...as: Attempt[]) => as.reduce<LineProgress | undefined>((p, a) => recordAttempt(p, 'x', a), undefined)!

describe('recordAttempt and status', () => {
  it('starts new, becomes solid after unaided success', () => {
    expect(status(undefined)).toBe('new')
    const a = feed(go(100, 0))
    expect([a.box, status(a)]).toEqual([2, 'learning'])
    const b = feed(go(100, 0), go(95, 1000))
    expect([b.box, status(b), b.due]).toEqual([3, 'solid', 1000 + WAITS[3]])
  })
  it('reading or being prompted never gets past box 2', () => {
    for (const help of [{ help: 'full' as const }, { prompted: true }]) expect(feed(...Array.from({ length: 9 }, (_, i) => go(100, i, help))).box).toBe(2)
  })
  it('drops on a bad run', () => {
    const p = feed(go(100, 0), go(100, 1), go(40, 2))
    expect([p.box, status(p)]).toEqual([2, 'shaky'])
    expect(feed(go(20, 0)).box).toBe(0)
    expect(feed(go(100, 0), go(100, 1), go(100, 2, { prompted: true })).box).toBe(2)
  })
  it('cannot be crammed past solid in one sitting', () => {
    const p = feed(...Array.from({ length: 10 }, (_, i) => go(100, i * 60000)))
    expect(p.box).toBe(3)
    const q = recordAttempt(p, 'x', go(100, p.due))
    expect([q.box, q.due]).toEqual([4, p.due + 3 * DAY])
  })
  it('brings a shaky line back within minutes', () => { expect(feed(go(100, 0), go(100, 1), go(80, 2)).due).toBe(2 + 600000) })
  it('does not touch what it was given', () => {
    const p = Object.freeze({ ...feed(go(90, 0)) }); Object.freeze(p.attempts)
    expect(recordAttempt(p, 'x', go(90, 1)).attempts).toHaveLength(2)
  })
})

describe('finding lines', () => {
  const s = scene(
    dir('d0', 'Dawn.'), line('1', 'a', 'Is anyone awake in this house?'), dir('d1', 'Silence.'), line('2', 'b', 'Only me.'), line('3', 'a', 'Good.'),
    dir('d2', 'He sits.'), line('4', 'a', 'I could not sleep at all.'), line('5', 'b', 'The gulls kept me up as well.'), dir('d3', 'A gull.'), line('6', ['a', 'b'], 'There!'),
  )
  const ids = (x: Item[]) => x.map(i => i.id)
  it('picks a cue', () => {
    expect(ids(cueFor(s, '2'))).toEqual(['1'])
    expect(ids(cueFor(s, '3'))).toEqual(['1', '2']) // "Only me." is too short alone
    expect(ids(cueFor(s, '4'))).toEqual(['2', '3']) // my own line comes between
    expect(ids(cueFor(s, '6', ['a']))).toEqual(['5'])
    expect(ids(cueFor(s, '6', ['b']))).toEqual(['4', '5'])
    expect(ids(cueFor(s, '1'))).toEqual(['d0'])
    expect(cueFor(scene(line('z', 'a', 'Hi.')), 'z')).toEqual([])
    expect(cueFor(s, 'nope')).toEqual([])
  })
  it('counts a scene', () => {
    expect(ids(myLines(s, ['b']))).toEqual(['2', '5', '6'])
    expect(sceneStats(s, ['b'], new Map())).toMatchObject({ lines: 3, new: 3, pct: 0 })
    const solid = feed(go(100, 0), go(100, 1))
    expect(sceneStats(s, ['b'], new Map([['2', solid], ['5', feed(go(30, 0))]]))).toMatchObject({ solid: 1, shaky: 1, new: 1, pct: 33 })
    expect(sceneStats(s, ['b'], new Map(['2', '5', '6'].map(i => [i, solid]))).pct).toBe(100)
    expect(sceneStats(s, undefined, new Map()).lines).toBe(0)
  })
  it('chooses what to run next', () => {
    const ls = ['p', 'q', 'r', 't', 'u'].map(i => line(i, 'a', 'Something here.'))
    const m = new Map<string, LineProgress>([
      ['p', { lineId: 'p', attempts: [go(100, 0)], box: 4, due: 9e9 }], ['q', { lineId: 'q', attempts: [go(90, 0)], box: 2, due: 5 }],
      ['t', { lineId: 't', attempts: [go(10, 0)], box: 0, due: 50 }],
    ])
    expect(ids(pickCues(ls, m, 100, 9))).toEqual(['t', 'q', 'r', 'u', 'p'])
    expect(ids(pickCues(ls, m, 100, 2))).toEqual(['t', 'q'])
  })
  it('lists long speeches', () => {
    const play = { me: ['a'], scenes: [scene(line('1', 'a', JAQUES), line('2', 'b', JAQUES), line('3', 'a', 'Short.'))] } as Play
    expect(speeches(play).map(x => [x.line.id, x.words > 40])).toEqual([['1', true]])
  })
})

it('reading a solid line off the page doesn’t put off the day it is due', () => {
  const at = (n: number, help: 'full' | 'hidden') => ({ at: n, mode: 'run' as const, score: 100, said: 'x', help, prompted: false })
  const solid = { lineId: 'a', box: 4, due: 1000, attempts: [at(1, 'hidden')] }
  expect(recordAttempt(solid, 'a', at(5000, 'full'))).toMatchObject({ box: 4, due: 1000 })
  expect(recordAttempt(solid, 'a', at(5000, 'hidden')).due).toBeGreaterThan(5000)
})
it('a line that is only a dash is nothing to say', () => {
  expect(spoken({ id: 'a', kind: 'line', who: ['x'], segs: [{ k: 'say', t: '—' }] })).toBe('')
  expect(spoken({ id: 'a', kind: 'line', who: ['x'], segs: [{ k: 'say', t: '— no —' }] })).toBe('— no —')
})
