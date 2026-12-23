/** Names in bold with an aside after them, in every way people set the brackets. */
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { quickRead } from '../src/importer/quick'
import { makeDocx, outline, par, run } from './import-helpers'

type Face = 'r' | 'i' | 'b'
type Run = [string, Face]
const SAY: [string, string, string][] = [
  ['Nora', '', 'Shut the door, will you, before the whole street comes in with the cold.'], ['Dev', 'softly', 'It was shut.'], ['Nora', 'to Harriet, not looking round', 'He never shuts it.'], ['Harriet', '', 'Leave him be.'],
  ['Dev', 'after a moment', 'Thank you, Harriet.'], ['Harriet', 'laughing', 'I wasn’t being kind.'],
]
const ALL = Array.from({ length: 7 }, () => SAY).flat()
const aside = (a: string, brackets: Face): Run[] => (a ? (brackets === 'i' ? [[`(${a}) `, 'i']] : [['(', 'r'], [a, 'i'], [') ', 'r']]) : [])
const beside: Record<string, (n: string, a: string, s: string) => Run[]> = {
  'Bold (aside), upright brackets': (n, a, s) => [[`${n} `, 'b'], ...aside(a, 'r'), [s, 'r']],
  'Bold (aside), slanted brackets': (n, a, s) => [[`${n} `, 'b'], ...aside(a, 'i'), [s, 'r']],
  'Bold aside, no brackets': (n, a, s) => [[`${n} `, 'b'], ...(a ? [[`${a} `, 'i'] as Run] : []), [s, 'r']],
  'BOLD (aside)': (n, a, s) => [[`${n.toUpperCase()} `, 'b'], ...aside(a, 'r'), [s, 'r']],
  'BOLD (aside):': (n, a, s) => [[n.toUpperCase(), 'b'], ...(a ? [[' (', 'r'], [a, 'i'], [')', 'r']] as Run[] : []), [`: ${s}`, 'r']],
  'BOLD: (aside)': (n, a, s) => [[`${n.toUpperCase()}: `, 'b'], ...aside(a, 'r'), [s, 'r']],
  'BOLD (aside).': (n, a, s) => [[`${n.toUpperCase()} `, 'b'], ...(a ? [['(', 'r'], [a, 'i'], ['). ', 'r']] as Run[] : [['. ', 'r'] as Run]), [s, 'r']],
}
const word = (ps: Run[][]) => makeDocx(ps.map(p => (p.length ? par(...p.map(([t, f]) => run(t, f === 'r' ? undefined : f))) : par(''))).join(''))
const pdf = async (ps: Run[][]) => {
  const d = await PDFDocument.create(), f = { r: await d.embedFont(StandardFonts.TimesRoman), i: await d.embedFont(StandardFonts.TimesRomanItalic), b: await d.embedFont(StandardFonts.TimesRomanBold) }
  let page = d.addPage([420, 650]), y = 600
  for (const p of ps) {
    let x = 60; y -= 18
    if (y < 60) { page = d.addPage([420, 650]); y = 587 }
    for (const [t, k] of p.flatMap(([t, k]) => t.split(/(?<= )/).map((w): Run => [w, k]))) {
      const w = f[k].widthOfTextAtSize(t, 10.5)
      if (x + w > 370) { x = 60; y -= 13 }
      page.drawText(t, { x, y, size: 10.5, font: f[k] }); x += w
    }
  }
  return d.save()
}
const heard = async (name: string, bytes: Uint8Array) => {
  const o = outline((await quickRead({ name, bytes })).play)
  return ALL.filter(([n, , s]) => o.some(l => l.startsWith(`${n.toLowerCase()}:`) && l.includes(s))).length
}
for (const [name, lay] of Object.entries(beside)) test(name, async () => {
  const ps = ALL.map(([n, a, s]) => lay(n, a, s))
  expect(await heard('a.docx', word(ps))).toBe(ALL.length)
  expect(await heard('a.pdf', await pdf(ps))).toBe(ALL.length)
})
test.each([['slanted', 'i'], ['upright', 'r']] as [string, Face][])('**DEV** (softly) on a line of its own, over the speech, %s', async (_, f) => {
  for (const up of [true, false]) expect(await heard('a.docx', word(ALL.flatMap(([n, a, s]): Run[][] => [[], [[up ? n.toUpperCase() : n, 'b'], ...(a ? [[` (${a})`, f] as Run] : [])], [[s, 'r']]])))).toBe(ALL.length)
})
test('(CONT’D) and (V.O.) beside a bold name', async () => {
  const ps = ALL.flatMap(([n, a, s], i): Run[][] => [[], [[n.toUpperCase(), 'b'], ...(a ? [[i % 2 ? ' (CONT’D)' : ' (V.O.)', 'r'] as Run] : [])], [[s, 'r']]])
  expect(await heard('a.docx', word(ps))).toBe(ALL.length)
})
