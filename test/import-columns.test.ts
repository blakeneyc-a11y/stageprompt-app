import { describe, expect, test } from 'vitest'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { quickRead } from '../src/importer/quick'
import { lines, makeDocx, makePdf, outline, par, run, said, who } from './import-helpers'

/** Two columns to a page, the way a printed magazine or an acting edition may set a play. */
async function twoColumns(rows: { in: number; t: string; up?: number }[], number = false): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.TimesRoman)
  for (let i = 0; i < rows.length;) {
    const page = doc.addPage([612, 792])
    for (const left of [54, 324]) for (let y = 730; y > 60 && i < rows.length; i++) { y -= 13 + (rows[i].up ?? 0); page.drawText(rows[i].t, { x: left + rows[i].in, y, size: 10, font }) }
    if (number) page.drawText(String(doc.getPageCount()), { x: 303, y: 30, size: 9, font })
  }
  return doc.save()
}
const WORDS = 'the lamp was lit before we came and nobody would say who had been there all that long night'.split(' ')

describe('two columns', () => {
  for (const style of ['above', 'beside'] as const) for (const numbered of [false, true]) test(`every speech is kept, with names ${style}${numbered ? ' and page numbers' : ''}`, async () => {
    const rows: { in: number; t: string; up?: number }[] = [], want: string[] = []
    for (let n = 0; n < 60; n++) {
      const name = n % 2 ? 'ORLA' : 'VANE', a = `Number ${n} is mine, ${WORDS.slice(n % 9, n % 9 + 6).join(' ')}`, b = `${WORDS.slice(n % 7, n % 7 + 7).join(' ')}.`
      if (style === 'above') rows.push({ in: 60, t: name, up: 6 }, { in: 0, t: a }, { in: 0, t: b })
      else rows.push({ in: 0, t: `${name}. ${a}`, up: 6 }, { in: 12, t: b })
      want.push(`${name.toLowerCase()}: ${a} ${b}`)
    }
    const { play } = await quickRead({ name: 'c.pdf', bytes: await twoColumns(rows, numbered) })
    expect(outline(play)).toEqual(want)
  })
})

describe('Word files', () => {
  const talk = [['OTTO', 'Is that the lot?'], ['PEEL', 'Every crate.'], ['OTTO', 'Then lock it.'], ['PEEL', 'With what?'], ['OTTO', 'With the key.'], ['PEEL', 'Which key?']]
  test('words crossed out are left out', async () => {
    const gone = `<w:r><w:rPr><w:strike/></w:rPr><w:t xml:space="preserve">by hand and </w:t></w:r>`
    const { play } = await quickRead({ name: 's.docx', bytes: makeDocx(talk.map(([n, t], i) => par(run(`${n}: `), ...(i === 1 ? [run('Every crate, '), gone, run('by the book.')] : [run(t)]))).join('')) })
    expect(said(play, 'peel')[0]).toBe('Every crate, by the book.')
  })
  test('a script laid out inside one big table cell is read like any other', async () => {
    const { play } = await quickRead({ name: 't.docx', bytes: makeDocx(`<w:tbl><w:tr><w:tc>${talk.map(([n, t]) => par(run(`${n}: ${t}`))).join('')}</w:tc></w:tr></w:tbl>`) })
    expect(lines(play)).toHaveLength(6)
  })
})

test('a word broken over a line is put back together', async () => {
  const name = (t: string) => ({ x: 170, t, up: 6 }), say = (t: string) => ({ x: 50, t })
  const { play } = await quickRead({ name: 'h.pdf', bytes: await makePdf([[name('ORLA'), say('I can hardly remem-'), say('ber the well-worn path.'), name('VANE'), say('Nor I.'), name('ORLA'), say('It was a well-'), say('worn path, I know.'), name('VANE'), say('So you say.'), name('ORLA'), say('I do.')]]) })
  expect(said(play, 'orla').slice(0, 2)).toEqual(['I can hardly remember the well-worn path.', 'It was a well-worn path, I know.'])
})

describe('one person under several headings', () => {
  const script = (cast: string, ns: string[]) => ({ text: `${cast}\n\n${ns.map((n, i) => `${n}\nThis is what I say, number ${i}, and I mean it.`).join('\n\n')}`, name: 'x' })
  test('a first name and a full name are one, whoever else shares the surname', async () => {
    const { play } = await quickRead(script('', ['MARY', 'MR. FINCH', 'MARY', 'TOM', 'MARY FINCH', 'TOM', 'MARY', 'MR. FINCH', 'TOM', 'MARY']))
    expect(who(play)).toHaveLength(3)
  })
  test('three forms are one when the cast list has only one of the name', async () => {
    const ns = ['MISS FINCH', 'TOM', 'FINCH', 'TOM', 'GWENDOLEN FINCH', 'TOM', 'MISS FINCH', 'TOM', 'FINCH', 'TOM', 'MISS FINCH']
    const { play } = await quickRead(script('CHARACTERS\n\nGWENDOLEN FINCH, a teacher\nTOM, her brother\n\nACT ONE', ns))
    expect(who(play).sort()).toEqual(['Gwendolen Finch', 'Tom'])
  })
  test('a husband and wife stay two people', async () => {
    const { play } = await quickRead(script('', ['MRS. HARDY', 'TOM HARDY', 'MRS. HARDY', 'TOM HARDY', 'MRS. HARDY', 'TOM HARDY']))
    expect(who(play)).toHaveLength(2)
  })
})
