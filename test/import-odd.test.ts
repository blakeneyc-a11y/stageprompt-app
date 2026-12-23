import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { quickRead } from '../src/importer/quick'
import { isLine } from '../src/core/types'
import { makeDocx, makePdf, outline, par, run, type Row } from './import-helpers'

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
  const play = await read(says + '\nMARGARET. He walked up here\nfrom the harbour\nto the house\nfrom sheer habit\nto see me.\n\nPage 2\n\n' + says)
  expect(who(play)).toEqual(['Margaret', 'Old Joe', 'Tom'])
})

test('a speech with an early line that starts "by" keeps its opening', async () => {
  const play = await read(`I never told you about the boat, and\nby the time we got to the harbour it was gone,\nand the men were standing about with their hands in their pockets, and not one of\nthem would look at me. So I went home, and I put the kettle on, and I waited for you.`)
  expect(outline(play).join(' ')).toContain('I never told you about the boat')
})

test('"O.K." opening a printed line is not a character', async () => {
  const play = await read(says + '\nTOM. I said I would come and I did, on foot, out of the harbour.\nO.K. That was not all of the way.\nMARGARET. You did say so.\nTOM. I walked up the hill in the rain and I am here now, so\nO.K. I am sorry.\n' + says + '\nTOM. And that is the end of it.\nO.K. Good.')
  expect(who(play)).toEqual(['Margaret', 'Old Joe', 'Tom'])
  expect(outline(play).filter(x => x.includes('O.K.'))).toHaveLength(3)
})

test('running heads with their page number, pasted in the middle of the talk', async () => {
  const lines = [...TALK, ...TALK, ...TALK, ...TALK, ...TALK, ...TALK].flatMap(([w, s]) => [w, s])
  const pasted = lines.flatMap((l, i) => i && i % 26 === 0 ? [`${i / 26 + 6} THE BOARDING HOUSE`, l] : [l])
  expect(outline(await read(pasted.join('\n')))).toEqual(outline(await read(lines.join('\n'))))
})

test('an excerpt keeps its first speeches when a line near them starts "by"', async () => {
  const play = await read(`MARGARET\nWho did that to the table we were given\nby your mother?\n\nTOM\nBy the time I got here it was done.\n\n${TALK.map(([w, s]) => `${w}\n${s}`).join('\n\n')}`)
  expect(outline(play).slice(0, 2)).toEqual(['margaret: Who did that to the table we were given by your mother?', 'tom: By the time I got here it was done.'])
})

test('"more" on a line by itself is something said', async () => {
  const play = await read(`${says}\nTOM. I am not going up that hill any\nmore.\nMARGARET. Soup?\nTOM. More?\nMARGARET. There is none.`)
  expect(outline(play).filter(x => /more/i.test(x) && x.startsWith('tom'))).toEqual(['tom: I am not going up that hill any more.', 'tom: More?'])
})

test('two people named together in small letters', async () => {
  const play = await read(TALK.map(([w, s]) => `${{ MARGARET: 'Margaret', TOM: 'Tom', 'OLD JOE': 'Mrs. Bell' }[w]}: ${s}`).join('\n') + '\nTom, Margaret: Enough.\nTom/Margaret: Enough.\nTom and Mrs. Bell: Quite.')
  expect(play.scenes.flatMap(s => s.items).filter(isLine).filter(l => l.who.length === 2)).toHaveLength(3)
  expect(play.characters).toHaveLength(3)
})

test('a Word name in two bold runs, and a line that is only a silence', async () => {
  const body = TALK.map(([w, s]) => (w === 'OLD JOE' ? par(run('Old', 'b'), run(' '), run('Joe', 'b'), run(` ${s}`)) : par(run(w === 'TOM' ? 'Tom' : 'Margaret', 'b'), run(` ${s}`)))).join('') + par(run('Tom', 'b'), run(' …')) + par(run('Margaret', 'b'), run(' Say something.'))
  const { play } = await quickRead({ name: 'x.docx', bytes: makeDocx(body) })
  expect(who(play)).toEqual(['Margaret', 'Old Joe', 'Tom'])
  expect(outline(play).slice(-2)).toEqual(['tom: {…}', 'margaret: Say something.'])
})

test('a direction that wraps just before a name is still a direction', async () => {
  const play = await read(`${says}\n(MARGARET puts down the bowl and crosses to\nTOM. He turns away from her.\nThe rain starts again.)\nTOM. Leave it.`)
  expect(outline(play).filter(x => x.includes('turns away'))[0]).toMatch(/^\[/)
})

test('numbered scenes in small letters are scenes, not running heads', async () => {
  const play = await read([1, 2, 3, 4, 5, 6, 7].map(n => `Scene ${n}\n\n${says}`).join('\n\n'))
  expect(play.scenes).toHaveLength(7)
})

test('one bracket left open costs one line, not the rest of the play', async () => {
  const play = await read(`${TALK.slice(0, 4).map(([w, s]) => `${w}. ${s}`).join('\n')}\nTOM. (rising Then somebody took it.\n${says}`)
  expect(play.scenes.flatMap(s => s.items).filter(isLine).length).toBeGreaterThanOrEqual(TALK.length + 3)
})

test('a speech that picks up again after an italic direction is still speech', async () => {
  const rows: Row[] = [...TALK, ...TALK].flatMap(([w, s], i): Row[] => [{ x: 60, t: `${w}. ${s}`, up: 6 }, ...(i % 3 === 1 ? [{ x: 60, t: 'He looks at the door for a moment.', f: 'i' as const, up: 6 }, { x: 60, t: 'The whole town stood on the pier.', up: 6 }] : [])])
  const { play } = await quickRead({ name: 'x.pdf', bytes: await makePdf([rows.slice(0, 26), rows.slice(26)]) })
  expect(outline(play).filter(x => x.includes('whole town') && x.startsWith('['))).toEqual([])
  expect(outline(play).filter(x => x.includes('He looks at') && !x.startsWith('['))).toEqual([])
})

test('capitals and two spaces, in Word', async () => {
  const { play } = await quickRead({ name: 'x.docx', bytes: makeDocx([...TALK, ...TALK].map(([w, s]) => par(run(`${w}  ${s}`))).join('')) })
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(TALK.length * 2)
})
