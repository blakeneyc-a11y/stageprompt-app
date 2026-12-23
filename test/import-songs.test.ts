/** Titled scenes, songs, and names with a stop in them. */
import { expect, test } from 'vitest'
import { isLine } from '../src/core/types'
import { quickRead } from '../src/importer/quick'
import { makeDocx, makePdf, outline, par, run, said, type Row } from './import-helpers'

const talk: [string, string][] = [['JOAN', 'Shut the door.'], ['CALLUM', 'You shut it. You opened it.'], ['JOAN', 'My hands are full.'], ['CALLUM', 'They always are.'], ['JOAN', 'What time is it?'], ['CALLUM', 'Nearly six.']]
const P = ([w, s]: [string, string]) => par(run(`${w}: ${s}`))
const S = ([w, s]: [string, string]): Row => ({ x: 60, t: `${w}. ${s}`, up: 4 })
const heading = (t: string) => `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run(t, 'b')}</w:p>`
const lines = (p: Parameters<typeof outline>[0]) => outline(p).filter(l => /^\w[\w-]*: /.test(l))
const loud = (p: Parameters<typeof outline>[0]) => lines(p).map(l => l.toLowerCase())

test('a scene called "The Pier" and a numbered song are not the end of the speech before', async () => {
  const body = [...talk, ...talk].map(P).join('') + heading('The Pier') + par(run('That night. Rain.', 'i')) + talk.map(P).join('') + heading('No. 3: “Doors”') + talk.map(P).join('')
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx(body) })
  expect(loud(play)).toHaveLength(24)
  expect(loud(play).filter(l => /nearly six/.test(l)).every(l => /nearly six\.$/.test(l))).toBe(true)
  expect(play.scenes.map(s => s.title).join()).toContain('Pier')
  const pdf = await quickRead({ name: 'a.pdf', bytes: await makePdf([[...talk, ...talk].map(S), [{ x: 180, t: 'The Pier', f: 'b' as const, up: 14 }, ...talk.map(S)], [...talk, ...talk].map(S)]) })
  expect(loud(pdf.play).filter(l => /nearly six/.test(l)).every(l => /nearly six\.$/.test(l))).toBe(true)
})
test('a bold line somebody shouts is still theirs', async () => {
  const body = [...talk, ...talk].map(P).join('') + par(run('JOAN: '), run('Get out!', 'b')) + talk.map(P).join('')
  expect(loud((await quickRead({ name: 'a.docx', bytes: makeDocx(body) })).play)).toContain('joan: get out!')
})
test('songs in italics stay with whoever sings them', async () => {
  const body = [...talk, ...talk].map(P).join('') + par(run('She sits at the piano.', 'i')) + par(run('JOAN: '), run('There’s a door for the butler,', 'i')) + par(run('There’s a door for the maid,', 'i')) + par(run('And there’s one for the fellow', 'i')) + P(['CALLUM', 'Lovely.'])
  const out = loud((await quickRead({ name: 'a.docx', bytes: makeDocx(body) })).play)
  expect(out.find(l => /butler/.test(l))).toMatch(/maid.*fellow/)
  expect(out.some(l => /piano/.test(l))).toBe(false)
})
test('names in capitals with only spaces after them, one of them MR. ABBOTT', async () => {
  const xs: [string, string][] = [...talk, ['MR. ABBOTT', 'Roads.'], ['JOAN', 'We have one.'], ['MR. ABBOTT', 'I am standing in some of it.'], ['CALLUM', 'Mind the bus.'], ['MR. ABBOTT', 'Which bus?']]
  const page = (n: number) => [...xs.slice(n), ...xs.slice(0, n)].map(([w, s]): Row => ({ x: 60, t: `${w}  ${s}`, up: 3 }))
  const { play } = await quickRead({ name: 'a.pdf', bytes: await makePdf([page(0), page(2), page(5)]) })
  expect(play.characters).toHaveLength(3); expect(lines(play)).toHaveLength(33)
})
test('a wrapped line that finishes "the end."', async () => {
  const text = [...talk.map(x => x.join(': ')), 'JOAN: I heard him cough. It always goes up at', 'the end.', ...talk.map(x => x.join(': '))].join('\n')
  expect(loud((await quickRead({ text })).play)).toContain('joan: i heard him cough. it always goes up at the end.')
})
test('Joan – Shut the door.', async () => {
  const text = [...talk, ...talk, ...talk].map(([w, s]) => `${w[0]}${w.slice(1).toLowerCase()} – ${s}`).join('\n')
  expect(loud((await quickRead({ text })).play)).toHaveLength(18)
})
test('"Act One 23" at the top of a pasted page is not part of anybody’s speech', async () => {
  const page = (n: number) => [`Act One ${n}`, ...[...talk.slice(n % 5), ...talk.slice(0, n % 5)].flatMap(([w, s]) => [`${w}: ${s}`, `And ${s.toLowerCase()}`])]
  const { play } = await quickRead({ text: ['ACT ONE', ...[20, 21, 22, 23, 24, 25].flatMap(page)].join('\n') })
  expect(lines(play)).toHaveLength(36); expect(outline(play).filter(l => /\d\d/.test(l))).toEqual([])
})

const upper = ([w, s]: [string, string]) => heading2(w) + par(run(s)), heading2 = (t: string) => `<w:p><w:pPr><w:spacing w:before="200"/><w:jc w:val="center"/></w:pPr>${run(t)}</w:p>`
test('speeches in bold, under centred names, stay speeches', async () => {
  const body = [...talk, ...talk].map(upper).join('') + heading2('JOAN') + par(run('Get out!', 'b')) + heading2('CALLUM') + par(run('Who told you that?', 'b')) + [...talk, ...talk].map(upper).join('')
  const out = loud((await quickRead({ name: 'a.docx', bytes: makeDocx(body) })).play)
  expect(out).toContain('joan: get out!'); expect(out).toContain('callum: who told you that?'); expect(out).toHaveLength(26)
})
test('a sign read aloud in bold does not end the speech', async () => {
  const body = [...talk, ...talk].map(P).join('') + P(['JOAN', 'It says']) + heading('KEEP OFF THE GRASS') + par(run('There is no grass.')) + [...talk, ...talk].map(P).join('')
  const said = loud((await quickRead({ name: 'a.docx', bytes: makeDocx(body) })).play).join(' ')
  expect(said).toMatch(/keep off the grass/); expect(said).toMatch(/there is no grass/)
})
test('a direction after a line that ends on a stressed word is not a song', async () => {
  const body = [...talk, ...talk].map(P).join('') + par(run('JOAN: I was '), run('there.', 'i')) + par(run('Rain against the glass. A long quiet.', 'i')) + talk.map(P).join('')
  expect(loud((await quickRead({ name: 'a.docx', bytes: makeDocx(body) })).play)).toContain('joan: i was there.')
})

test.each([['a tab', '', '\t'], ['a bold name and a tab', 'b', '\t'], ['a bold name and a colon', 'b', ': ']])('a word in bold near the start of a speech, after %s', async (_, face, sep) => {
  const one = ([w, s]: [string, string], bold?: string) => par(run(w, face as 'b') + run(sep) + (bold ? run(s.split(bold)[0]) + run(bold, 'b') + run(s.split(bold)[1]) : run(s)))
  const body = [...talk, ...talk].map(t => one(t)).join('') + one(['CALLUM', 'I know that.'], 'know') + one(['JOAN', 'Never do that.'], 'Never') + one(['CALLUM', 'I was only looking.'], 'I') + talk.map(t => one(t)).join('')
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx(body) }), out = loud(play)
  expect(play.characters).toHaveLength(2)
  expect(out).toEqual(expect.arrayContaining(['callum: i know that.', 'joan: never do that.', 'callum: i was only looking.']))
})
test('names above the speech, and scenes called only "The Kitchen" and "Monday"', async () => {
  const scene = (t: string, d: string) => par(run(t, 'b')) + par(run(d, 'i')) + [...talk, ...talk].map(upper).join('')
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx(heading('Soup') + heading('A play by Nell Ames') + scene('The Kitchen', 'Early. A kettle on the stove.') + scene('Monday', 'Rain on the glass.') + scene('The Garden', 'Later the same day.')) })
  expect(play.characters.map(c => c.name.toLowerCase()).sort()).toEqual(['callum', 'joan'])
  expect(loud(play)).toHaveLength(36)
})

test.each([['MR. FRANK', 'MRS. FRANK'], ['TOM', 'TOMMY'], ['JO', 'JOAN'], ['SAM', 'SAMANTHA'], ['MR SMITH', 'MRS SMITH']])('%s and %s are two people', async (a, b) => {
  const names = ['RUTH', a, b], says = ['Shut the door.', 'You shut it.', 'My hands are full.', 'They always are.', 'What time is it?', 'Nearly six.', 'Then sit.']
  const seq = Array.from({ length: 60 }, (_, i): [string, string] => [names[i % 9 === 0 ? 0 : 1 + (i % 2)], says[i % 7]])
  for (const list of ['', `CHARACTERS\nRUTH, a widow\n${a}, a baker\n${b}, a neighbour\n\nACT ONE\n\n`]) for (const lay of [([w, s]: [string, string]) => `${w}: ${s}`, ([w, s]: [string, string]) => `${w}\n${s}\n`]) {
    const { play } = await quickRead({ text: list + seq.map(lay).join('\n') })
    expect(play.characters).toHaveLength(3)
  }
})
test.each([['WAITER', '(bowing) Your table, sir.', undefined], ['ALL', '(together) Surprise!', undefined], ['VOICE', 'The next train is for Ely.', 'i']] as [string, string, 'i' | undefined][])('%s, who speaks once, is not a scene', async (who, words, face) => {
  const bold = ([w, s]: [string, string], f?: 'i') => `<w:p><w:pPr><w:spacing w:before="200"/></w:pPr>${run(w, 'b')}</w:p>` + par(run(s, f))
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx(par(run('ACT ONE', 'b')) + [...talk, ...talk].map(t => bold(t)).join('') + bold([who, words], face) + [...talk, ...talk].map(t => bold(t)).join('')) })
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(25)
  expect(play.scenes.map(s => s.title.toUpperCase())).not.toContain(who)
})

test.each([[': ', 'Waiter'], ['\t', 'Waiter'], [': ', 'Mrs. Ames']])('a mixed-case name%swith one line in the whole play: %s', async (sep, who) => {
  const small = [...talk, ...talk].map(([w, s]) => `${w[0]}${w.slice(1).toLowerCase()}${sep}${s}`)
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx([...small, `${who}${sep}Your table is ready.`, ...small].map(t => par(run(t))).join('')) })
  expect(play.characters).toHaveLength(3); expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(25)
})
test('MRS. AMES: once only, in capitals', async () => {
  const { play } = await quickRead({ text: [...talk, ...talk, ['MRS. AMES', 'Your table is ready.'], ...talk].map(([w, s]) => `${w}: ${s}`).join('\n') })
  expect(play.characters).toHaveLength(3)
})

test('"Contact: …" after The End is not somebody', async () => {
  const small = [...talk, ...talk].map(([w, s]) => `${w[0]}${w.slice(1).toLowerCase()}: ${s}`)
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx([...small, 'The End', 'Contact: the author, care of the theatre.'].map(t => par(run(t))).join('')) })
  expect(play.characters).toHaveLength(2)
})

test.each([
  ['above, "(singing)" on a line of its own', (n: string, s: string) => par('') + par(run(n)) + par(run(s)), () => par('') + par(run('CALLUM')) + par(run('(singing)', 'i')) + SONG.map(s => par(run(s, 'i'))).join('')],
  ['above, all in one paragraph', (n: string, s: string) => par('') + par(run(n)) + par(run(s)), () => par('') + par(run('CALLUM')) + par(run(`(singing) ${SONG.join(' ')}`, 'i'))],
  ['CALLUM: (singing)', (n: string, s: string) => par(run(`${n}: ${s}`)), () => par(run('CALLUM: '), run('(singing)', 'i')) + SONG.map(s => par(run(s, 'i'))).join('')],
] as [string, (n: string, s: string) => string, () => string][])('an italic song after an aside: %s', async (_, one, sung) => {
  const rest = [...talk, ...talk, ...talk].map(([n, s]) => one(n, s)).join('')
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx(rest + sung() + rest) })
  expect(said(play, 'callum').join(' ')).toMatch(/frost came down[\s\S]*slugs came out[\s\S]*plant again/)
})
const SONG = ['Oh, the frost came down on Monday', 'And the slugs came out on Tuesday', 'But I’ll plant again on Thursday']
test('"Scene Two" in tightly pasted text is a scene, not the end of a speech', async () => {
  const some = talk.map(([w, s]) => `${w}: ${s}`), long = 'JOAN: I heard him cough on the stairs, and I know his cough, and I thought'
  const { play } = await quickRead({ text: ['Scene One', ...some, long, 'to myself that it was a very odd time to be coming home.', ...some, 'Scene Two', ...some, long, 'to myself that it was late.', ...some].join('\n') })
  expect(play.scenes).toHaveLength(2); expect(outline(play).join(' ')).not.toMatch(/six\. Scene/i)
})

test('a PDF with no full stops: the italic direction under a speech is not said', async () => {
  const say = ['You left it on', 'I turned it off', 'It was on when I came down and the house smelled of it', 'Well then', 'Don’t'], dirs = ['She looks at him.', 'A long silence.', 'He puts his coat on.', 'Rain.']
  const pages = [0, 1, 2].map(p => Array.from({ length: 14 }, (_, i): Row[] => [{ x: 60, t: i % 2 ? 'TOM' : 'MAYA', f: 'b', up: 5 }, { x: 60, t: say[(i + p) % 5] }, ...(i % 4 === 3 ? [{ x: 60, t: dirs[(i + p) % 4], f: 'i' as const }] : [])]).flat())
  // Full-width lines, so that the others can be seen to stop short.
  for (const p of pages) for (let i = 0; i < 6; i++) p.push({ x: 60, t: i % 2 ? 'TOM' : 'MAYA', f: 'b', up: 5 }, { x: 60, t: 'It was on when I came down this morning and the whole house smelled of it and you were asleep' })
  const { play } = await quickRead({ name: 'a.pdf', bytes: await makePdf(pages) })
  expect([...said(play, 'tom'), ...said(play, 'maya')].filter(s => /looks at him|long silence|coat on|Rain/.test(s))).toEqual([])
})

test.each([['CLIVE: …', (n: string) => n.toUpperCase(), ':'], ['Clive …', (n: string) => n, '']] as [string, (n: string) => string, string][])('**Clive** *comes in* is a direction, though names in bold also head the speeches (%s)', async (_, name, end) => {
  const say: [string, string][] = [['Clive', 'It’s one of the good ones.'], ['Moira', 'We haven’t got any good ones.'], ['Clive', 'Then why is it lit?'], ['Moira', 'You want to turn it off at the wall.']]
  const acts: [string, string][] = [['Clive', 'comes in, putting on his coat.'], ['Moira', 'holds out the ticket. He takes it.'], ['Clive', 'and Moira stack the chairs.']]
  const T = Array.from({ length: 10 }, () => say).flat()
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx(T.map(([n, s], i) => par(run(name(n) + end, 'b'), run(' ' + s)) + (i % 8 === 3 ? par(run(name(acts[(i >> 3) % 3][0]), 'b'), run(' ' + acts[(i >> 3) % 3][1], 'i')) : '')).join('')) })
  expect(outline(play).filter(l => /^(clive|moira).*(putting on his coat|holds out the ticket|stack the chairs)/.test(l))).toEqual([])
  expect(play.scenes.flatMap(s => s.items).filter(isLine)).toHaveLength(40)
})
test('a song in italics after a bold name is still sung', async () => {
  const body = [...talk, ...talk].map(([n, s]) => par(run(n, 'b'), run(' ' + s))).join('')
  const { play } = await quickRead({ name: 'a.docx', bytes: makeDocx(body + par(run('CALLUM', 'b'), run(' Oh, the frost came down on Monday', 'i')) + body) })
  expect(loud(play)).toContain('callum: oh, the frost came down on monday')
})
