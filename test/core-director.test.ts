import { describe, expect, it } from 'vitest'
import { castGrid, clock, crewNotes, firstWords, notesFor, notesText, partSizes, people, placeNotes, rehearsable, removeNote, runningTime, saveNote, setCut, whoIsIn } from '../src/core/director'
import type { Character, DirectorNote, Item, LineItem, Play } from '../src/core/types'

const who = (id: string, name: string, track?: string): Character => ({ id, name, brief: { gender: 'neutral', age: 'middle', traits: [] }, colour: 0, ...(track && { track }) })
const say = (id: string, by: string, t: string, more: Partial<LineItem> = {}): LineItem => ({ id, kind: 'line', who: by.split('+'), segs: [{ k: 'say', t }], ...more })
const dir = (id: string, text: string): Item => ({ id, kind: 'dir', text })
const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ')
const play = (more: Partial<Play> = {}): Play => ({
  id: 'p', title: 'The Ferry Light', createdAt: 0, updatedAt: 0, narrator: { brief: { gender: 'neutral', age: 'middle', traits: [] } },
  characters: [who('mara', 'Mara'), who('tobin', 'Tobin'), who('post', 'The Postman', 'Actor Four'), who('vicar', 'The Vicar', 'Actor Four'), who('ghost', 'A Voice', 'Actor Five'), who('mute', 'A Dog')],
  scenes: [
    { id: 's1', act: 'Act One', title: 'Supper', items: [dir('d1', 'A kitchen by the water.'), say('l1', 'mara', 'Did you bring the lantern up from the boat?', { page: 3 }), say('l2', 'tobin', 'It went over the side.')] },
    { id: 's2', act: 'Act One', title: 'The post', items: [say('l3', 'post', 'Letter for you.'), say('l4', 'mara', 'Thank you.'), say('l5', 'tobin', 'Who from?', { cut: true }), say('l6', 'post', 'Ask her.')] },
    { id: 's3', act: 'Act Two', title: 'The funeral', items: [say('l7', 'vicar', words(52)), say('l8', 'ghost', 'Louder.'), say('l9', 'mara+tobin', 'Amen.')] },
    { id: 's4', act: 'Act Two', title: 'The empty jetty', items: [dir('d2', 'Nobody.')] },
  ],
  ...more,
})
const note = (id: string, more: Partial<DirectorNote> = {}): DirectorNote => ({ id, kind: 'acting', text: `Note ${id}`, at: 1, ...more })

describe('running time', () => {
  it('counts spoken words, with a beat only when the speaker changes', () => {
    expect(runningTime([say('a', 'x', words(26))])).toBeCloseTo(10)
    const same = runningTime([say('a', 'x', words(26)), say('b', 'x', words(26))])
    expect(same).toBeCloseTo(20)
    expect(runningTime([say('a', 'x', words(26)), say('b', 'y', words(26))])).toBeGreaterThan(same)
  })
  it('skips cuts, holds pauses, and never lets a long direction run away', () => {
    expect(runningTime([say('a', 'x', words(100), { cut: true })])).toBe(0)
    expect(runningTime([dir('a', '(Pause)')])).toBe(2)
    expect(runningTime([dir('a', '(A long pause.)')])).toBeGreaterThan(2)
    expect(runningTime([dir('a', words(300))])).toBe(8)
    const plain = runningTime([say('a', 'x', 'No. Never.')])
    expect(runningTime([{ ...say('a', 'x', ''), segs: [{ k: 'say', t: 'No.' }, { k: 'dir', t: '(Beat)' }, { k: 'say', t: 'Never.' }] }])).toBeCloseTo(plain + 2)
  })
  it('follows the speed of the voices when asked', () => expect(runningTime([say('a', 'x', words(26))], { speed: 2 })).toBeCloseTo(5))
  it('reads like a person would say it', () => {
    expect([0, 59, 60, 240, 3599, 3600, 6720, 7200].map(clock)).toEqual(['under a minute', 'under a minute', '1 min', '4 min', '1 h', '1 h', '1 h 52 min', '2 h'])
  })
})

describe('who is needed', () => {
  it('counts doubled parts as one person, and names single parts by the character', () => {
    expect(people(play())).toEqual([
      { key: 'mara', name: 'Mara', ids: ['mara'] }, { key: 'tobin', name: 'Tobin', ids: ['tobin'] },
      { key: 'track:Actor Four', name: 'Actor Four', ids: ['post', 'vicar'] }, { key: 'track:Actor Five', name: 'A Voice', ids: ['ghost'] },
    ])
  })
  it('leaves out anyone whose lines there are all cut', () => {
    expect(whoIsIn(play().scenes[1])).toEqual(['post', 'mara'])
    expect(castGrid(play()).map(r => r.people.map(p => p.name))).toEqual([['Mara', 'Tobin'], ['Mara', 'Actor Four'], ['Mara', 'Tobin', 'Actor Four', 'A Voice'], []])
  })
  it('sorts sections by what can be run', () => {
    const everyone = rehearsable(play(), new Set(['mara', 'tobin', 'post', 'vicar', 'ghost']))
    expect(everyone.all.map(r => r.scene.id)).toEqual(['s1', 's2', 's3'])
    expect([...everyone.some, ...everyone.not]).toEqual([])
    const t = rehearsable(play(), new Set(['mara', 'tobin']))
    expect(t.all.map(r => r.scene.id)).toEqual(['s1'])
    expect(t.some.map(r => [r.scene.id, r.missing.map(p => p.name), r.lines])).toEqual([['s2', ['Actor Four'], 2], ['s3', ['Actor Four', 'A Voice'], 2]])
    const alone = rehearsable(play(), new Set(['ghost']))
    expect(alone.all).toEqual([])
    // Three away is too many; nobody there at all is no rehearsal, however small the section.
    expect(alone.not.map(r => [r.scene.id, r.present.length])).toEqual([['s3', 1], ['s1', 0], ['s2', 0]])
  })
  it('measures parts across everything one person plays', () => {
    const sizes = partSizes(play())
    expect(sizes[0]).toMatchObject({ person: { name: 'Actor Four' }, lines: 3, words: 57, sections: 2, longest: { words: 52, line: { id: 'l7' } } })
    expect(sizes[0].seconds).toBeCloseTo(57 / 2.6)
    expect(sizes.find(s => s.person.name === 'Tobin')).toMatchObject({ lines: 2, sections: 2 }) // his cut line doesn't count, the shared one does
  })
})

describe('notes', () => {
  const noted = play({ notes: [
    note('post', { scene: 's2', item: 'l6', who: ['post'], text: ' Hold the letter back. ' }),
    note('secret', { scene: 's1', item: 'l1', who: ['mara'], private: true }),
    note('mara', { scene: 's1', item: 'l1', who: ['mara'], text: 'Slower.' }),
    note('done', { scene: 's1', who: ['mara'], done: true }),
    note('lights', { scene: 's1', item: 'd1', kind: 'tech', text: 'Bring it up slower.' }),
    note('all', { text: 'Louder.' }),
    note('lost', { scene: 's2', item: 'gone', who: ['tobin'] }),
  ] })
  it('puts them in script order, and keeps one whose line has gone', () => {
    expect(placeNotes(noted).map(p => p.note.id)).toEqual(['all', 'done', 'lights', 'secret', 'mara', 'lost', 'post'])
    expect(placeNotes(noted).find(p => p.note.id === 'lost')).toMatchObject({ scene: { id: 's2' }, item: undefined })
  })
  it('gives an actor theirs and everyone’s, never private, done or lighting ones', () => {
    expect(notesFor(noted, ['mara']).map(p => p.note.id)).toEqual(['all', 'mara'])
    expect(notesFor(noted, ['post', 'vicar']).map(p => p.note.id)).toEqual(['all', 'post'])
    expect(crewNotes(noted).map(p => p.note.id)).toEqual(['lights'])
  })
  it('writes a message ready to paste', () => {
    expect(notesText(noted, { name: 'Mara', ids: ['mara'] })).toBe('Notes for Mara, The Ferry Light\n\nThe whole play\n• Louder. (for everyone)\n\nSupper\n• Page 3, “Did you bring the lantern up…”: Slower.')
    expect(notesText(noted, 'crew')).toContain('• “A kitchen by the water.”: Bring it up slower.')
    expect(notesText(play(), { name: 'Mara', ids: ['mara'] })).toBe('')
  })
  it('saves, replaces and removes', () => {
    const a = saveNote(play(), note('n', { text: ' Hello ', who: [], private: false }))
    expect(a.notes).toEqual([{ ...note('n', { text: 'Hello' }), changedAt: expect.any(Number) }])
    const b = saveNote(a, note('n', { text: 'Bye', done: true }))
    expect(b.notes).toEqual([{ ...note('n', { text: 'Bye', done: true }), changedAt: expect.any(Number) }])
    expect(removeNote(b, 'n').notes).toEqual([])
  })
  it('quotes a line that is only a direction', () => expect(firstWords({ id: 'x', kind: 'line', who: ['mara'], segs: [{ k: 'dir', t: '(Laughs)' }] })).toBe('(Laughs)'))
  it('cuts one line and puts it back', () => {
    const cut = setCut(play(), 'l1', true)
    expect(cut.scenes[0].items[1].cut).toBe(true)
    expect(cut.scenes[1]).toEqual(play().scenes[1])
    expect(setCut(cut, 'l1', false).scenes[0].items[1].cut).toBeUndefined()
  })
})
