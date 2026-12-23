import { describe, expect, test } from 'vitest'
import { type CastEntry, type RawItem, type RawLine, NEUTRAL, assemble, mergeChunks } from '../src/importer/assemble'
import { check } from '../src/importer/check'
import { textLines } from '../src/importer/files'
import { headingOf } from '../src/importer/headings'
import { displayName, sameButForTitle } from '../src/importer/names'
import { char, lines, outline, who } from './import-helpers'

const line = (speaker: string | string[], t: string, page = 1, more: Partial<RawLine> = {}): RawLine =>
  ({ kind: 'line', speakers: [speaker].flat(), segs: [{ k: 'say', t }], page, ...more })
const dir = (text: string, page = 1): RawItem => ({ kind: 'dir', text, page })
const cast = (name: string, ...aliases: string[]): CastEntry => ({ name, aliases, brief: { ...NEUTRAL } })
const make = (items: RawItem[], entries: CastEntry[] = [], sections?: Parameters<typeof assemble>[0]['sections']) => assemble({ title: 'Test', cast: entries, items, sections, now: 1 })

describe('joining parts', () => {
  test('a speech that runs over the join becomes one line', () => {
    const items = mergeChunks([
      { from: 1, to: 2, items: [line('ADA', 'I went down to the har-', 2)] },
      { from: 3, to: 4, items: [line('ADA', 'bour and it was gone.', 3, { continues: true }), line('BEN', 'Gone?', 3)] },
    ])
    expect(outline(make(items).play)).toEqual(['ada: I went down to the harbour and it was gone.', 'ben: Gone?'])
  })
  test('keeps the rest of a speech numbered with the page it began on', () => {
    const out = mergeChunks([
      { from: 1, to: 2, items: [line('ADA', 'I went down to the har', 2)] },
      { from: 3, to: 4, items: [line('ADA', 'bour and it was gone.', 2, { continues: true }), line('BEN', 'Gone?', 3)] },
    ])
    expect(out).toHaveLength(2); expect(JSON.stringify(out[0])).toContain('it was gone')
    // Two items from the page before are a page typed twice, and go.
    expect(mergeChunks([{ from: 1, to: 2, items: [line('ADA', 'One.', 2)] }, { from: 3, to: 4, items: [line('CAL', 'Old.', 2, { continues: true }), line('CAL', 'Older.', 2), line('BEN', 'Gone?', 3)] }])).toHaveLength(2)
  })
  test('the parts may arrive in any order', () => {
    const items = mergeChunks([{ from: 3, to: 4, items: [line('BEN', 'Second.', 3)] }, { from: 1, to: 2, items: [line('ADA', 'First.', 1)] }])
    expect(outline(make(items).play)).toEqual(['ada: First.', 'ben: Second.'])
  })
  test('strays from the context page and repeats at the join are dropped', () => {
    const items = mergeChunks([
      { from: 1, to: 2, items: [line('ADA', 'One.', 1), line('BEN', 'You left the kettle on the boat again.', 2)] },
      { from: 3, to: 4, items: [line('BEN', 'You left the kettle on the boat again.', 2), line('ADA', 'Did I?', 3)] },
    ])
    expect(items).toHaveLength(3)
    const repeated = mergeChunks([
      { from: 1, to: 2, items: [line('BEN', 'You left the kettle on the boat again.', 2)] },
      { from: 3, to: 4, items: [line('BEN', 'You left the kettle on the boat again.', 3), line('ADA', 'Did I?', 3)] },
    ])
    expect(repeated).toHaveLength(2)
  })
  test('a short line that really is said twice survives', () => {
    expect(mergeChunks([{ from: 1, to: 1, items: [line('ADA', 'No.', 1)] }, { from: 2, to: 2, items: [line('ADA', 'No.', 2)] }])).toHaveLength(2)
  })
  test('a speech does not join across a direction, or onto somebody else’s', () => {
    const items = mergeChunks([
      { from: 1, to: 1, items: [line('ADA', 'Wait.'), dir('She listens.')] },
      { from: 2, to: 2, items: [line('ADA', 'Nothing.', 2, { continues: true })] },
      { from: 3, to: 3, items: [line('BEN', 'Told you.', 3, { continues: true })] },
    ])
    expect(outline(make(items).play)).toEqual(['ada: Wait.', '[She listens.]', 'ada: Nothing.', 'ben: Told you.'])
  })
})

describe('who is who', () => {
  test('printed forms lead back to one person, and titles keep couples apart', () => {
    const { play } = make([line('FINCH', 'a'), line('MISS FINCH', 'b'), line('MR. DALE', 'c'), line('MRS. DALE', 'd'), line('MR DALE', 'e')],
      [cast('Miss Finch', 'FINCH'), cast('Mr. Dale'), cast('Mrs. Dale')])
    expect(who(play).sort()).toEqual(['Miss Finch', 'Mr. Dale', 'Mrs. Dale'])
    expect(lines(play).map(l => l.who[0])).toEqual(['miss-finch', 'miss-finch', 'mr-dale', 'mrs-dale', 'mr-dale'])
  })
  test('someone who isn’t on the list is added', () => {
    const { play } = make([line('ADA', 'Who is it?'), line('A VOICE', 'The gas.')], [cast('Ada')])
    expect(who(play)).toEqual(['Ada', 'A Voice'])
  })
  test('people who never speak are left out, twice-listed ones merged', () => {
    const { play } = make([line('ADA', 'Hm.')], [cast('Ada'), cast('ADA'), cast('The Dog')])
    expect(who(play)).toEqual(['Ada'])
  })
  test('speaking together', () => {
    const { play } = make([
      line('ADA', '1'), line('BEN', '2'), line('CY', '3'), line('BOTH', '4'), line('ALL', '5'), line('ADA & CY', '6'), line(['ADA', 'BEN'], '7'), line('ALL BUT ADA', '8'),
      { kind: 'scene', text: 'SCENE 2' }, line('DEE', '9'), line('ALL', '10'),
    ])
    const by = Object.fromEntries(lines(play).map(l => [l.segs[0].t, l.who.join(' ')]))
    expect(by).toMatchObject({ 4: 'ben cy', 5: 'ada ben cy', 6: 'ada cy', 7: 'ada ben', 8: 'ben cy', 10: 'dee' })
    expect(who(play)).not.toContain('All')
  })
  test('an odd spelling is matched but flagged', () => {
    const { play } = make([line('OSWALD', 'a'), line('0SWALD', 'b')], [cast('Oswald')])
    expect(who(play)).toEqual(['Oswald'])
    expect(lines(play)[1].flag).toContain('0SWALD')
  })
  test('numbered parts stay separate', () => {
    expect(who(make([line('GUARD 1', 'a'), line('GUARD 2', 'b')], [cast('Guard 1'), cast('Guard 2')]).play)).toHaveLength(2)
    expect(who(make([line('GUARD 1', 'a'), line('GUARD 2', 'b')], [cast('Guard 1')]).play)).toHaveLength(2)
  })
  test('names', () => {
    expect(['MR. O\'BRIEN', 'LADY OF THE LAKE', '1ST GUARD', 'McCRAE'.toUpperCase(), 'HENRY IV', 'Jean-Luc'].map(displayName))
      .toEqual(["Mr. O'Brien", 'Lady of the Lake', '1st Guard', 'McCrae', 'Henry IV', 'Jean-Luc'])
    expect(sameButForTitle('JACK', 'JACK WORTHING')).toBe(true)
    expect(sameButForTitle('TESS', 'YOUNG TESS')).toBe(false)
  })
  test('ids are stable and colours are given out by size of part', () => {
    const items = [line('ADA', 'a'), line('BEN', 'b'), line('BEN', 'c')]
    const [a, b] = [make(items).play, make(items).play]
    expect(a).toEqual(b)
    expect(char(a, 'ben').colour).toBe(0)
    expect(char(a, 'ada').colour).toBe(1)
    const crowd = make(Array.from({ length: 14 }, (_, i) => line(`PERSON ${String.fromCharCode(65 + i)}${i}X`, 'x'))).play
    expect(Math.max(...crowd.characters.map(c => c.colour))).toBeLessThan(12)
  })
})

describe('scenes', () => {
  test('sections follow the script’s own headings', () => {
    const items: RawItem[] = [
      { kind: 'act', text: 'ACT ONE' }, { kind: 'scene', text: 'SCENE 1' }, line('ADA', 'a'), line('BEN', 'b'), line('ADA', 'c'), { kind: 'scene', text: 'SCENE 2' }, line('BEN', 'd'),
      { kind: 'act', text: 'ACT TWO' }, line('ADA', 'e'), line('BEN', 'f'),
    ]
    const { play } = make(items, [], [{ start: 2, title: 'The row', summary: 'They row.' }, { start: 4, title: 'The truce' }, { start: 6, title: 'Later' }, { start: 8, title: 'Morning' }, { start: 9, title: 'Goodbye' }])
    expect(play.scenes.map(s => [s.act, s.title, !!s.proposed, s.items.length])).toEqual([
      ['Act One', 'Scene 1: The row', false, 2], ['Act One', 'Scene 1: The truce', true, 1], ['Act One', 'Scene 2', false, 1],
      ['Act Two', 'Morning', false, 1], ['Act Two', 'Goodbye', true, 1],
    ])
    expect(play.scenes[0].summary).toBe('They row.')
  })
  test.each([
    ['ACT ONE', { act: 'ACT ONE' }], ['Act II, Scene 3', { act: 'Act II', scene: 'Scene 3' }], ['SCENE TWO 14', { scene: 'SCENE TWO' }], ['Act Two ........ 41', { act: 'Act Two' }],
    ['SCENE I. Elsinore. A platform before the castle.', { scene: 'SCENE I. Elsinore. A platform before the castle.' }], ['INT. KITCHEN - DAY', { scene: 'INT. KITCHEN - DAY' }], ['Prologue', { scene: 'Prologue' }],
    ['Act one of these days, will you?', undefined], ['Act two was better, I thought.', undefined], ['Scene it all before.', undefined], ['Part of the park on the estate.', undefined], ['Act', undefined],
  ])('heading: %s', (t, want) => expect(headingOf(t)).toEqual(want))
})

describe('checking against the script', () => {
  const printed = `ADA: The tide goes out at nine and the boats go with it.
BEN: Mine doesn't. Mine has a hole the size of a good-
sized dog.
ADA: Then you had better learn to swim, or learn to bail.
BEN: I'd rather learn to stay at home.
ADA: You always say that in the winter.
BEN: It is always winter when you ask me.`
  const source = { lines: textLines(printed), scanned: false, paged: false, hasText: true }
  const good = [
    line('ADA', 'The tide goes out at nine and the boats go with it.'), line('BEN', 'Mine doesn’t. Mine has a hole the size of a good-sized dog.'), line('ADA', 'Then you had better learn to swim, or learn to bail.'),
    line('BEN', 'I’d rather learn to stay at home.'), line('ADA', 'You always say that in the winter.'), line('BEN', 'It is always winter when you ask me.'),
  ]
  test('a faithful copy passes in silence', () => {
    const r = check(make(good).play, source)
    expect(r.warnings).toEqual([])
    expect(lines(r.play).filter(l => l.flag)).toEqual([])
  })
  test('a changed word is flagged on its line', () => {
    const r = check(make(good.with(2, line('ADA', 'Then you had better learn to float, or learn to bail.'))).play, source)
    expect(lines(r.play).map(l => l.flag)).toEqual([undefined, undefined, expect.stringContaining('“float”'), undefined, undefined, undefined])
  })
  test('a dropped speech is reported with its page', () => {
    const r = check(make(good.toSpliced(3, 1)).play, { ...source, paged: true, lines: source.lines.map(l => ({ ...l, page: 14 })) })
    expect(r.warnings).toEqual([expect.stringMatching(/^Page 14: a passage may be missing \(“BEN: I'd rather learn/)])
  })
  test('speeches in another order are not strange, only moved', () => {
    const r = check(make([...good.slice(3), ...good.slice(0, 3)]).play, source)
    expect(r.warnings).toEqual([])
    expect(lines(r.play).some(l => l.flag)).toBe(false)
  })
  test('OCR slips in a scan are forgiven, invented speeches are not', () => {
    const scan = { ...source, scanned: true, lines: textLines(printed.replace('swim', 'swirn').replace('winter', 'wintcr').replace('boats', 'hoats')) }
    expect(lines(check(make(good).play, scan).play).some(l => l.flag)).toBe(false)
    const r = check(make([...good, line('ADA', 'Nobody ever wrote this particular sentence anywhere.')]).play, scan)
    expect(lines(r.play).at(-1)!.flag).toContain('nobody')
  })
})
