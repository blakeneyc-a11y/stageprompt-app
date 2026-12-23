import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { quickRead } from '../src/importer/quick'
import { isLine } from '../src/core/types'
import { makePdf, outline, type Row } from './import-helpers'

const TALK: [string, string][] = [
  ['MARGARET', 'Is that you, Tom?'], ['TOM', 'It is.'], ['OLD JOE', 'And me.'], ['MARGARET', 'You brought the old man.'], ['TOM', 'He brought himself.'],
  ['OLD JOE', 'I followed the smell.'], ['MARGARET', 'It is only soup.'], ['TOM', 'It is never only soup.'], ['OLD JOE', 'Is there bread?'], ['MARGARET', 'There was.'],
  ['TOM', 'I had a slice.'], ['MARGARET', 'You had the loaf.'], ['OLD JOE', 'He was always a hungry boy.'], ['TOM', 'I am thirty.'], ['MARGARET', 'Then sit up straight.'],
]
const says = TALK.map(([w, s]) => `${w}. ${s}`).join('\n')
const read = async (text: string) => (await quickRead({ name: 'f.txt', text })).play
const who = (p: Awaited<ReturnType<typeof read>>) => p.characters.map(c => c.name).sort()
const centre = (s: string) => ' '.repeat(Math.floor((60 - s.length) / 2)) + s

test('an aside on its own line under a centred name goes with the line', async () => {
  const rows: [string, string, string][] = [['ANNA', '', 'Is it raining?'], ['BEN', '(at the window)', 'It was raining.'], ['ANNA', '(sighing)', 'Come away from there.'], ['BEN', '', 'Happy now?']]
  const play = await read('SCENE ONE\n\n' + Array.from({ length: 5 }, () => rows).flat().map(([w, a, s]) => `${centre(w)}\n${a ? centre(a) + '\n' : ''}${s}\n`).join('\n'))
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(20)
  expect(outline(play).filter(x => x.includes('It was raining.'))).toHaveLength(5)
  expect(who(play)).toEqual(['Anna', 'Ben'])
})

test('act headings printed at the top of every page do not start a new act each time', async () => {
  const pages: Row[][] = [0, 1, 2, 3, 4].map(n => [{ x: 180, t: 'ACT ONE' }, ...[...TALK.slice(n), ...TALK.slice(0, n)].map(([w, s]) => ({ x: 60, t: `${w}. ${s}`, up: 4 }))])
  const { play } = await quickRead({ name: 'x.pdf', bytes: await makePdf(pages) })
  expect(play.scenes.filter(s => !s.proposed).length).toBeLessThanOrEqual(1)
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(75)
  expect(outline(play).filter(x => /act one/i.test(x))).toEqual([])
})

test('page numbers and headings that came along with pasted text are dropped', async () => {
  const lines = [...TALK, ...TALK, ...TALK, ...TALK].flatMap(([w, s], i) => [`${w}`, `${s} (${'abcdefghijklmnopqrstuvwxyz'[i % 26]})`.replace(/ \(.\)$/, '')])
  const pasted = lines.flatMap((l, i) => i && i % 28 === 0 ? [String(i / 28 + 6), 'THE BOARDING HOUSE', l] : [l])
  const clean = outline(await read(lines.join('\n')))
  expect(outline(await read(pasted.join('\n')))).toEqual(clean)
})

test('the list of the first cast is not taken for dialogue', async () => {
  const play = await read(`THE BOARDING HOUSE\n\nby Ann Lee\n\nThe Boarding House was first performed at the Harbour Theatre, Whitby, on 3 May 2009, with the following cast:\n\nMARGARET\tSusan Webb\nTOM\tDaniel Hart\nOLD JOE\tPeter Lamb\n\nDirector\tHelen Moss\nDesigner\tRob Pike\n\nACT ONE\n\n${says}`)
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(TALK.length)
  expect(who(play)).toEqual(['Margaret', 'Old Joe', 'Tom'])
  expect(play.title).toMatch(/^the boarding house$/i)
})

test('names in a margin and speech in a column beside them, with the longest name nearly touching', async () => {
  const doc = await PDFDocument.create(), F = await doc.embedFont(StandardFonts.TimesRoman), names = ['Anna', 'Ben', 'Mrs. Lawrence'], col = 60 + F.widthOfTextAtSize(names[2], 11) + 6
  for (let p = 0; p < 4; p++) {
    const page = doc.addPage([420, 650])
    for (let i = 0; i < 27; i++) { const y = 584 - i * 16; page.drawText(names[(i + p) % 3], { x: 60, y, size: 11, font: F }); page.drawText(['I ' + TALK[i % 15][1].toLowerCase(), TALK[i % 15][1]][i % 2], { x: col, y, size: 11, font: F }) }
  }
  const { play } = await quickRead({ name: 'x.pdf', bytes: await doc.save() })
  expect(who(play)).toEqual(['Anna', 'Ben', 'Mrs Lawrence'])
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(108)
})

test('names in another alphabet are kept apart', async () => {
  const play = await read(TALK.map(([w, s]) => `${{ MARGARET: 'АННА', TOM: 'БОРИС', 'OLD JOE': 'ВЕРА' }[w]}: ${s}`).join('\n'))
  expect(play.characters).toHaveLength(3)
  expect(new Set(play.characters.map(c => c.id)).size).toBe(3)
})

test.each([['Scène première', 'Scène deuxième'], ['Escena primera', 'Escena segunda'], ['Erste Szene', 'Zweite Szene'], ['Scena prima', 'Scena seconda']])('%s is a heading', async (a, b) => {
  const play = await read(`${a}\n\n${says}\n\n${b}\n\n${says}`)
  expect(play.scenes).toHaveLength(2)
  expect(who(play)).toEqual(['Margaret', 'Old Joe', 'Tom'])
})

test('one person speaking the whole play', async () => {
  const play = await read(`THE LAMP\n\nby Joan Teller\n\nELSIE. You'll have to forgive the smell. It's paraffin.\n\n(She sits.)\n\nI was nine when the sea came in. Nobody tells you what it sounds like.\n\n(She trims the lamp.)\n\nIt sounds like a crowd coming home from a match, all talking at once, and not one of them saying your name.`)
  expect(who(play)).toEqual(['Elsie'])
  expect(outline(play).join(' ')).toContain('It sounds like a crowd')
})

test('scenes headed only with a number stay scenes', async () => {
  const play = await read(`THE BOARDING HOUSE\n\nby Ann Lee\n\n1\n\n${says}\n\n2\n\n${says}\n\n3\n\n${says}\n\n4\n\n${says}`)
  expect(play.scenes).toHaveLength(4)
})

test('MACBETH and LADY MACBETH are two people', async () => {
  const play = await read(TALK.map(([w, s]) => `${{ MARGARET: 'LADY HARDY', TOM: 'HARDY', 'OLD JOE': 'LORD' }[w]}. ${s}`).join('\n') + '\nHARDY. I must ask LADY HARDY first, and LADY HARDY is out.')
  expect(who(play)).toEqual(['Hardy', 'Lady Hardy', 'Lord'])
})

test.each([['HE', 'SHE', 'GOD'], ['T.J.', 'NURSE #1', 'NURSE #2']])('%s, %s and %s speak', async (...names) => {
  const by: Record<string, string> = { MARGARET: names[0], TOM: names[1], 'OLD JOE': names[2] }
  const play = await read(TALK.map(([w, s]) => `${by[w]}: ${s}`).join('\n'))
  expect(play.characters).toHaveLength(3)
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(TALK.length)
})

test('a play named after its lead, with a cast list that runs straight into it', async () => {
  const play = await read(`MARGARET\n\nby Ann Lee\n\nCHARACTERS\n\nMARGARET, a widow\nTOM, her son\nOLD JOE, a fisherman\n\nA kitchen at dusk. Somebody is singing next door.\n\n${TALK.map(([w, s]) => `${w}. ${s}`).join('\n\n')}`)
  expect(play.title).toMatch(/^margaret$/i)
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(TALK.length)
  expect(play.characters.find(c => c.name === 'Old Joe')!.description).toBe('a fisherman')
})

test('a silence printed as a dash is a line of its own', async () => {
  const play = await read(says + '\nTOM. –\nMARGARET. Quite.')
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(TALK.length + 2)
})

test('sides with page numbers are a script, not a list of passages', async () => {
  const play = await read(says + '\nMARGARET. He came all the way\nfrom the harbour\nto the house\nfrom sheer habit\nto see me.\n\nPage 2\n\n' + says)
  expect(who(play)).toEqual(['Margaret', 'Old Joe', 'Tom'])
})

test('a speech with an early line that starts "by" keeps its opening', async () => {
  const play = await read(`I never told you about the boat, and\nby the time we got to the harbour it was gone,\nand the men were standing about with their hands in their pockets, and not one of\nthem would look at me. So I went home, and I put the kettle on, and I waited for you.`)
  expect(outline(play).join(' ')).toContain('I never told you about the boat')
})
