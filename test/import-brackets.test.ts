/** Bracketed directions and songs in layouts that have been misread before. */
import { test, expect } from 'vitest'
import { quickRead } from '../src/importer/quick'
import { strToU8, unzipSync, zipSync } from 'fflate'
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
/** Word's own "Heading 2" on each paragraph, with no bold set by hand. */
const headings = (body: string) => { const z = unzipSync(makeDocx(body)); z['word/styles.xml'] = strToU8('<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>')
  z['word/_rels/document.xml.rels'] = strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'); return zipSync(z) }
test('scene titles in Word’s Heading style open a scene (Word)', async () => {
  const p = ['The Kiosk', 'Camden Town', 'Last Orders'].map(t => `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>` + talk.map(([n, s]) => par(run(`${n}: `, 'b'), run(s))).join(''))
  const { play } = await quickRead({ name: 'e.docx', bytes: headings(p.join('')) })
  expect(play.scenes.map(s => s.title).slice(1)).toEqual(['Camden Town', 'Last Orders'])
})
test('a direction after a turn that is only an aside stays a direction', async () => {
  const text = 'SCENE ONE\n\n' + [...talk.map(([n, s]) => `${n}: ${s}`), 'TED: (He shrugs.)', 'MAUREEN goes to the door.', 'MAUREEN: Well?', 'TED: Well what?'].join('\n\n')
  expect(outline((await quickRead({ text })).play)).toContain('[MAUREEN goes to the door.]')
})
test('a sound cue that wraps stays a cue (PDF)', async () => {
  const rows: Row[] = [{ x: 60, t: 'SCENE ONE' }]
  const say = (n: string, ...ls: string[]) => ls.forEach((t, k) => rows.push({ x: k ? 130 : 60, t: k ? t : `${n}:`, ...(k ? {} : { up: 8 }) }, ...(k ? [] : [{ x: 130, t, up: -14 }])))
  for (let i = 0; i < 3; i++) talk.slice(0, 4).forEach(([n, s], k) => { say(n, s); if (k === 1) say('FX', 'THE SHED DOOR SLAMS TWICE AND SOMEBODY RUNS OFF', 'DOWN THE GRAVEL PATH.'); if (k === 2) say('MAUREEN', 'She said after work, and I don’t know what that', 'means any more.') })
  const said = outline((await quickRead({ name: 'f.pdf', bytes: await makePdf([rows]) })).play)
  expect(said.filter(l => /^\w+:.*GRAVEL/.test(l))).toEqual([])
  expect(said.filter(l => /GRAVEL PATH/.test(l))).toHaveLength(3)
})
test('Narrators 1 to 5 speaking in turn are people, not page numbers', async () => {
  const say = ['Once there was a town.', 'It had one shop.', 'The shop had one bell.', 'Nobody rang it.', 'Until now.']
  const text = 'SCENE ONE\n\n' + Array.from({ length: 15 }, (_, i) => `NARRATOR ${(i % 5) + 1}\n${say[i % 5]}`).join('\n\n') + '\n\nMAYOR\nWho rang?\n\nMAYOR\nWell?'
  expect(outline((await quickRead({ text })).play).filter(l => /^narrator-\d:/.test(l))).toHaveLength(15)
})
test('a mixed-case name with small words in it is a speaker', async () => {
  const some: [string, string][] = [['Ghost of Christmas Past', 'Rise, and walk with me.'], ['Scrooge', 'I should fall.'], ['Man in the Coat', 'Good evening.'], ['Boy with a Slate', 'He can’t hear you.']]
  const p = [par(run('SCENE ONE', 'b')), ...[...some, ...some, ...some].map(([n, s]) => par(run(`${n}: `, 'b'), run(s)))]
  const said = outline((await quickRead({ name: 'g.docx', bytes: makeDocx(p.join('')) })).play).filter(l => /: /.test(l))
  expect(said).toHaveLength(12)
  expect(said[3]).toMatch(/^boy-with-a-slate: He can/)
})
test('an aside in bold with the name is kept as an acting note', async () => {
  const p = [par(run('SCENE ONE', 'b')), ...talk.map(([n, s], i) => par(run(i === 3 ? `${n} (considering): ` : `${n}: `, 'b'), run(s)))]
  expect(outline((await quickRead({ name: 'h.docx', bytes: makeDocx(p.join('')) })).play)).toContain('maureen: {(considering)} What does that say?')
})
test.each([['DET. REYES', 'LT. COLE', 'FR. BRENNAN'], ['Det. Reyes', 'Lt. Cole', 'Fr. Brennan']])('a shortened rank is part of the name (%s)', async (...who) => {
  const say = ['Then why are there two?', 'Nobody told me.', 'I heard the bell.']
  const text = 'SCENE ONE\n\n' + Array.from({ length: 12 }, (_, i) => `${who[i % 3]}: ${say[i % 3]}`).join('\n\n')
  const { play } = await quickRead({ text })
  expect(play.characters.map(c => c.name.toLowerCase())).toEqual(who.map(w => w.toLowerCase().replace('.', '')))
  expect(outline(play).filter(l => /: (Then why|Nobody|I heard)/.test(l))).toHaveLength(12)
})
test('a song set in under a name is sung, not a direction (PDF)', async () => {
  const rows: Row[] = [{ x: 180, t: 'SCENE ONE', f: 'b' }]
  for (let k = 0; k < 4; k++) talk.forEach(([n, s], i) => {
    rows.push({ x: 200, t: n, up: 10 })
    if (i === 3) { for (const v of ['The river ran over the garden wall', 'And carried the kettle away', 'And nobody came to the door at all', 'On the wettest day of May']) rows.push({ x: 110, t: v }) } else rows.push({ x: 72, t: s }, { x: 72, t: 'And that is all I have to say about it.' })
    if (i === 5) rows.push({ x: 72, t: '(The rain gets heavier.)', up: 10 })
  })
  const pages: Row[][] = []; for (let i = 0; i < rows.length; i += 26) pages.push(rows.slice(i, i + 26))
  const { play } = await quickRead({ name: 'i.pdf', bytes: await makePdf(pages) })
  expect(outline(play).filter(l => l.startsWith('[') && /river|kettle|nobody came|wettest/.test(l))).toEqual([])
})
test('people called just A and B keep their speeches', async () => {
  const say = ['Yes – well, you asked.', 'Well (he thinks) I’d missed it.', 'No. Not once.', 'Oh – don’t.']
  const text = 'SCENE ONE\n\n' + Array.from({ length: 16 }, (_, i) => `${'AB'[i % 2]}. ${say[i % 4]}`).join('\n\n')
  expect(outline((await quickRead({ text })).play).filter(l => /^[ab]: /.test(l))).toHaveLength(16)
})
test('INT. and EXT. open a scene where names stand beside the speech', async () => {
  const text = ['INT. SHED - DAY', 'EXT. ALLOTMENT - NIGHT', 'INT. SHED - LATER'].flatMap(h => [h, ...talk.map(([n, s]) => `${n}. ${s}`)]).join('\n\n')
  const { play } = await quickRead({ text })
  expect(play.characters.map(c => c.name.toUpperCase())).toEqual(['TED', 'MAUREEN'])
  expect(play.scenes).toHaveLength(3)
})
test('"A. Right: …" is A talking', async () => {
  const say = ['Right: here’s what we do.', 'Go on.', 'You hold the ladder.', 'And you?']
  const text = 'SCENE ONE\n\n' + Array.from({ length: 16 }, (_, i) => `${'AB'[i % 2]}. ${i === 0 ? say[0] : say[1 + (i % 3)]}`).join('\n\n')
  expect(outline((await quickRead({ text })).play)).toContain('a: Right: here’s what we do.')
})
test('a slanted direction that opens with a rank is nobody’s line (Word)', async () => {
  const p = [par(run('SCENE ONE', 'b')), ...[...talk, ...talk].flatMap(([n, s], i) => [par(run(`${n === 'TED' ? 'LT. COLE' : n}: `), run(s)), ...(i % 5 === 2 ? [par(run('LT. COLE goes to the window.', 'i'))] : [])])]
  const said = outline((await quickRead({ name: 'j.docx', bytes: makeDocx(p.join('')) })).play)
  expect(said.filter(l => /goes to the window/.test(l) && !l.startsWith('['))).toEqual([])
})
test('page numbers pasted in from a PDF go, the short last page’s too, and the names beside them stay', async () => {
  const lines: string[] = [], say = ['It’s easing off and there is nothing whatever you can', 'do about it now.', 'Look at the church.', 'What does that say?', 'Leeks.', 'I saw that.', 'Saw what?']
  let n = 0
  for (let k = 0; k < 110; k++) { for (const l of [['ANNA', 'JOEL'][k % 2], ...(k % 3 ? [say[2 + (k % 5)]] : [say[0], say[1]])]) { lines.push(l); if (lines.length % 31 === 30) lines.push(String(++n)) } }
  const said = outline((await quickRead({ text: 'SCENE ONE\n' + lines.join('\n') })).play)
  expect(n).toBeGreaterThan(6)
  expect(said).toHaveLength(110)
  expect(said.filter(l => /\d/.test(l))).toEqual([])
})
test('"AT RISE: …" and "*Projection: …*" are directions, not people (Word)', async () => {
  const p = [par(run('SCENE ONE', 'b')), par(run('AT RISE: The shed, before dawn. TED is asleep in a chair.')), ...talk.map(([n, s]) => par(run(`${n}: ${s}`))), par(run('PROJECTION: a map of the allotments.', 'i')), ...talk.map(([n, s]) => par(run(`${n}: ${s}`)))]
  const { play } = await quickRead({ name: 'k.docx', bytes: makeDocx(p.join('')) })
  expect(play.characters.map(c => c.name.toUpperCase())).toEqual(['TED', 'MAUREEN'])
})
