/** Bracketed directions and songs in layouts that have been misread before. */
import { test, expect } from 'vitest'
import { quickRead } from '../src/importer/quick'
import { makePdf, makeDocx, run, par, outline, type Row } from './import-helpers'
const talk: [string, string][] = [['TED', 'It’s easing off.'], ['MAUREEN', 'It isn’t.'], ['TED', 'Look at the church.'], ['MAUREEN', 'What does that say?'], ['TED', 'Leeks.'], ['MAUREEN', 'I saw that.'], ['TED', 'Saw what?'], ['MAUREEN', 'Well?']]
test('"(**TED** *turns back.*)" is a direction (Word)', async () => {
  const p = [par(run('SCENE ONE', 'b')), ...talk.flatMap(([n, s], i) => [par(run(`${n}. `, 'b'), run(s)), ...(i === 3 ? [par(run('(', 'i'), run('TED', 'b'), run(' turns back to the window.)', 'i'))] : [])])]
  expect(outline((await quickRead({ name: 'a.docx', bytes: makeDocx(p.join('')) })).play).slice(3, 6)).toEqual(['maureen: What does that say?', '[TED turns back to the window.]', 'ted: Leeks.'])
})
test('tight, name in a column, "(He sits.)" at the margin (PDF)', async () => {
  const rows: Row[] = [{ x: 60, t: 'SCENE ONE' }]
  const say = (n: string, ...ls: string[]) => ls.forEach((t, k) => rows.push({ x: k ? 130 : 60, t: k ? t : `${n}:` }, ...(k ? [] : [{ x: 130, t, up: -14 }])))
  talk.forEach(([n, s], i) => { say(n, s); if (i % 2) rows.push({ x: 60, t: '(He looks at the packet.)' }) })
  say('MAUREEN', 'She said after work, and I don’t know what', 'after work is any more, in my day it was', 'half past five.'); say('TED', 'It’s a good job, though.')
  expect(outline((await quickRead({ name: 'b.pdf', bytes: await makePdf([rows]) })).play).slice(-2)).toEqual(['maureen: She said after work, and I don’t know what after work is any more, in my day it was half past five.', 'ted: It’s a good job, though.'])
})
test('"**ALL** (singing)" over a verse, names beside (Word)', async () => {
  const p = [par(run('SCENE ONE', 'b')), ...talk.map(([n, s]) => par(run(`${n}: `, 'b'), run(s))), par(run('ALL: ', 'b'), run('(singing)')), par(run('Oh, the frost came down on Monday')), par(run('And the slugs came out on Tuesday')), par(run('TED: ', 'b'), run('You’ve gone flat.'))]
  expect(outline((await quickRead({ name: 'c.docx', bytes: makeDocx(p.join('')) })).play).at(-2)).toMatch(/^(?!maureen:).*\{\(singing\)\} Oh, the frost/)
})
test('what follows an aside on its own line is said, even when it reads like a direction (Word)', async () => {
  const p = [par(run('SCENE ONE', 'b')), ...[...talk, ...talk].flatMap(([n, s], i) => (i === 5 ? [par(run(n)), par(run('(fondly)', 'i')), par(run('She loves that urn.'))] : [par(run(n)), par(run(s)), ...(i % 3 ? [] : [par(run('Rain on the roof.', 'i'))])]))]
  expect(outline((await quickRead({ name: 'd.docx', bytes: makeDocx(p.join('')) })).play)).toContain('maureen: {(fondly)} She loves that urn.')
})
