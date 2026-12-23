import { describe, expect, test } from 'vitest'
import { accentFrom, ageFrom, traitsFrom } from '../src/importer/brief'
import { bareNumber } from '../src/importer/headings'
import { quickRead } from '../src/importer/quick'
import { type Row, char, lines, makeDocx, makePdf, outline, par, run, said, who } from './import-helpers'

const read = (text: string, name = 'script.txt') => quickRead({ name, text })
const brief = async (cast: string, body: string) => (await read(`${cast}\n\nACT ONE\n\n${body}`)).play

describe('names in odd shapes', () => {
  test('numbered parts, and two of them together', async () => {
    const { play } = await read(`SCENE 1. A quay.

1. GULL. Who's there?

2. GULL. Nobody. A crab.

1. GULL. Is it a big crab?

3. GULL. It is now.

2. GULL. Hide.

1. GULL. Where?

3. GULL. Behind the 2. GULL.

1. GULL & 3. GULL. Ssh!`)
    expect(who(play)).toEqual(expect.arrayContaining(['First Gull', 'Second Gull', 'Third Gull']))
    expect(outline(play)[0]).toBe("first-gull: Who's there?")
    expect(lines(play).at(-1)!.who.sort()).toEqual(['first-gull', 'third-gull'])
  })

  test('cue numbers on a radio script are not part of the name, and sound cues are never speech', async () => {
    const say = ['1. ANNOUNCER: This is the coast.', '2. MEG: (CLOSE) Is it on?', 'SOUND: A KETTLE.', ...Array.from({ length: 10 }, (_, i) => `${i + 3}. ${i % 2 ? 'MEG' : 'TOLLY'}: Reading number ${i}.`), '13. SECOND KEEPER: Lamp out.', 'MUSIC: UP AND OUT.']
    const { play } = await read(`SCENE 1. THE HUT\n\n${say.join('\n\n')}`)
    expect(who(play).sort()).toEqual(['Announcer', 'Meg', 'Second Keeper', 'Tolly'])
    expect(outline(play).slice(0, 4)).toEqual(['announcer: This is the coast.', 'meg: {(CLOSE)} Is it on?', '[SOUND: A KETTLE.]', 'tolly: Reading number 0.'])
    expect(outline(play).at(-1)).toBe('[MUSIC: UP AND OUT.]')
  })

  test('A and B', async () => {
    const { play } = await read(`A: You're late.
B: The tide's late.
A: The tide is never late.
B: Who told you?
A: I read it.
B: Oh, well, then.
A: NO.
B: No what?
A & B: Exactly.`)
    expect(who(play).sort()).toEqual(['A', 'B'])
    expect(lines(play)).toHaveLength(9)
    expect(lines(play)[8].who).toEqual(['a', 'b'])
  })

  test('short forms find the right one of two people who share a name', async () => {
    const { play } = await read(`ACT I

SCENE I. A tower.

Enter HAROWEN and LADY HAROWEN

HAR. The bell is cold.

LADY H. Then warm it with your hands.

HAR. They are colder.

LADY H. Give me one.

HAR. Which?

Exit LADY HAROWEN`)
    expect(who(play).sort()).toEqual(['Harowen', 'Lady Harowen'])
    expect(said(play, 'lady-harowen')[0]).toBe('Then warm it with your hands.')
  })

  test('MEN sing one line; a word that merely starts like it is not their name', async () => {
    const { play } = await read(`SCENE 1

DOLL
I MENDED THE ROOF WITH A BUCKET AND TAR

MEN
HOW BIG A BUCKET?

DOLL
AS BIG AS YOU ARE

PIKE
Again.

DOLL
MENDED, I TELL YOU

PIKE
Again!`)
    expect(who(play)).toContain('Men')
    expect(said(play, 'men')).toEqual(['HOW BIG A BUCKET?'])
  })

  test('somebody’s name called out is a line, not a speaker', async () => {
    const { play } = await read(`HOB
Where's the ladder?

WINN
Ask Tib.

HOB
TIB.

TIB
What?

WINN
TIB!

TIB
What!

HOB
Ladder.`)
    expect(lines(play).map(l => l.who[0])).toEqual(['hob', 'winn', 'hob', 'tib', 'winn', 'tib', 'hob'])
    expect(said(play, 'hob')[1]).toBe('TIB.')
  })
})

describe('silence, numbers and settings', () => {
  test('“…” is a silence that keeps its place, with nothing to learn', async () => {
    const { play } = await read(`UMA: Did you post it?
REN: ...
UMA: Ren.
REN: I posted something.
UMA: ...
REN: It had a stamp on.`)
    expect(lines(play)).toHaveLength(6)
    expect(lines(play)[1].segs).toEqual([{ k: 'dir', t: '...' }])
    expect(said(play, 'ren')).toEqual(['', 'I posted something.', 'It had a stamp on.'])
  })

  test('scenes headed by a number alone', async () => {
    const { play } = await read(`ONE

(A shed.)

UMA: It's in here.
REN: What is?

TWO

(The same shed.)

UMA: It was in here.

THREE

REN: One.
UMA: Two.`)
    expect(play.scenes.map(s => s.title)).toEqual(['Scene One', 'Scene Two', 'Scene Three'])
    expect(said(play, 'uma')).toEqual(["It's in here.", 'It was in here.', 'Two.'])
    expect([bareNumber('iv'), bareNumber('12.'), bareNumber('Seven'), bareNumber('mix'), bareNumber('')]).toEqual([4, 12, 7, undefined, undefined])
  })

  test('the first direction is not the last person’s description, and a note is nobody’s', async () => {
    const { play } = await read(`CHARACTERS

UMA, forty, a locksmith
REN, her lodger
THE VAN

(A lay-by. UMA is under the van.)

UMA: Pass me the big one.

REN: They're all big.

THE VAN: Honk.

UMA: It's never done that.

REN: It has at night.`)
    expect(outline(play)[0]).toBe('[A lay-by. UMA is under the van.]')
    expect(char(play, 'the-van')).not.toHaveProperty('description')
  })

  test('directions with no brackets or italics, one paragraph each', async () => {
    const { play } = await read(`UMA
Is that the kettle?

A train passes. The cups rattle the way they do when you're in somebody else's house.

REN
That's the train.

UMA
It sounded like a kettle.

REN crosses to the window.

REN
It's gone.

Long pause.

UMA
They do go.

The light changes.

REN
Tea?`)
    expect(outline(play).filter(x => x.startsWith('['))).toEqual([
      "[A train passes. The cups rattle the way they do when you're in somebody else's house.]", '[REN crosses to the window.]', '[Long pause.]', '[The light changes.]',
    ])
  })

  test('the title is not run together with the line under it', async () => {
    const { play } = await read(`THE SALT ROAD\nA Fable in Six Parts\nBook and Lyrics by Una Marsh\n\nUMA: Go.\nREN: Where?\nUMA: On.\nREN: Oh.`)
    expect([play.title, play.author]).toEqual(['The Salt Road', 'Una Marsh'])
  })
})

describe('print', () => {
  const name = (t: string, x: number): Row => ({ x, t, up: 6 })
  test('italics and bold are seen in a real PDF', async () => {
    const page: Row[] = [
      { x: 60, t: 'Scene 1', f: 'b' }, { x: 60, t: 'A yard at night. Somebody is whistling.', f: 'i', up: 6 },
      name('UMA', 60), { x: 60, t: 'Is that you?' }, { x: 60, t: 'Nobody answers.', f: 'i', up: 6 },
      name('REN', 60), { x: 60, t: 'It depends who you wanted.' }, { x: 60, t: 'A bucket, off.', f: 'i', up: 6 },
      name('UMA', 60), { x: 60, t: 'Not you.' }, name('REN', 60), { x: 60, t: 'Then no.' },
    ]
    const { play } = await quickRead({ name: 'yard.pdf', bytes: await makePdf([page]) })
    expect(outline(play)).toEqual(['[A yard at night. Somebody is whistling.]', 'uma: Is that you?', '[Nobody answers.]', 'ren: It depends who you wanted.', '[A bucket, off.]', 'uma: Not you.', 'ren: Then no.'])
  })

  test('two people talking at once, side by side', async () => {
    const page: Row[] = [
      name('UMA', 190), { x: 60, t: 'We open tonight.' }, name('REN', 190), { x: 60, t: 'We open what?' }, name('UMA', 190), { x: 60, t: 'The box.' },
    ]
    const doc = await makePdf([[...page]])
    expect(lines((await quickRead({ name: 'a.pdf', bytes: doc })).play)).toHaveLength(3)
    const { play } = await read(`UMA
We open tonight.

REN
We open what?

          UMA                           REN
You never listen. I said it at        I do listen. I listen all
breakfast and I said it twice.        the time, it's exhausting.

REN
Sorry.`)
    expect(outline(play).slice(2, 4)).toEqual(['uma: You never listen. I said it at breakfast and I said it twice.', "ren: I do listen. I listen all the time, it's exhausting."])
  })

  test('a name that fills its column still ends where the column does', async () => {
    const row = (n: string, t: string) => par(run(`${n}\t${t}`))
    const { play } = await quickRead({ name: 'x.docx', bytes: makeDocx([row('UMA', 'Hello.'), row('THE NIGHT WATCHMAN', 'Who goes there?'), row('UMA', 'Me.'), row('Ren', 'Ivy. The thing is, it was here.'), row('Ren', 'One. (Pause.) One now.'), row('UMA', 'Two.'), row('Ren', 'No. Okay.')].join('')) })
    expect(who(play).sort()).toEqual(['Ren', 'The Night Watchman', 'Uma'])
    expect(said(play, 'ren')).toEqual(['Ivy. The thing is, it was here.', 'One. One now.', 'No. Okay.'])
  })

  test('a lyric keeps its lines, and the word that would not fit goes back up', async () => {
    const { play } = await read(`DOLL
(singing) THE HARBOUR HAS A HUNDRED LIGHTS AND ONE OF THEM IS
MINE
IT BLINKS
IT NEVER ASKS ME IF I'M FINE

PIKE
Are you?

DOLL
AND ON THE NIGHT IT DOESN'T BLINK I'LL ROW ACROSS THE
LINE

PIKE
Please don't.`)
    expect(said(play, 'doll')[1]).toBe("AND ON THE NIGHT IT DOESN'T BLINK I'LL ROW ACROSS THE LINE")
    expect(lines(play)[0].segs[1].t.split('\n')).toEqual(['THE HARBOUR HAS A HUNDRED LIGHTS AND ONE OF THEM IS MINE', 'IT BLINKS', "IT NEVER ASKS ME IF I'M FINE"])
  })

  test('verse typed a paragraph to a line keeps its lines', async () => {
    const verse = [['UMA', 'The harbour sleeps with all its lanterns out,'], ['', 'And I, who ought to sleep, am counting them.'], ['REN', 'How many?'], ['', 'Say the number quietly.'], ['UMA', 'None. That was the joke.'], ['', 'You never laugh.'], ['REN', 'I laugh.'], ['', 'I do it later, in the dark.'], ['UMA', 'It must be crowded there.'], ['', 'Goodnight.'], ['REN', 'Goodnight.'], ['', 'Goodnight again.']]
    const { play } = await quickRead({ name: 'v.docx', bytes: makeDocx(verse.map(([n, t]) => par(run(`${n}\t${t}`))).join('')) })
    expect(said(play, 'uma')).toHaveLength(3)
    expect(lines(play)[0].segs[0].t).toBe('The harbour sleeps with all its lanterns out,\nAnd I, who ought to sleep, am counting them.')
  })
})

describe('what a description says about a voice', () => {
  test('manner', () => {
    expect(traitsFrom('an idle young man about town, languid and witty')).toEqual(['idle', 'languid', 'witty'])
    expect(traitsFrom('a girl of nine, fierce and full of questions')).toEqual(['fierce', 'curious'])
    expect(traitsFrom('Retired. Blunt, quick, frightened of nothing.')).toEqual(['blunt', 'quick'])
    expect(traitsFrom('landlady of the Moth, fifties, big-hearted, loud')).toEqual(['big-hearted', 'loud'])
    expect(traitsFrom('a general, never gentle')).toEqual([])
  })
  test('age', () => {
    const is = Object.entries({
      '71. Retired bus driver.': 'old', 'late forties': 'middle', 'early thirties': 'young', Sixties: 'old', 'in his 60s': 'old', 'a widow with four children': undefined,
      'thirty-one years on the buses': undefined, 'mother of three': undefined, 'nineteen, nervous': 'young', 'a girl of seventeen': 'young', 'aged 9': 'child', 'a boy': 'child', 'an old school friend': undefined, 'about thirty-five': 'young',
    })
    for (const [t, a] of is) expect(ageFrom(t), t).toBe(a)
  })
  test('accent', () => {
    expect(accentFrom('Grew up in Leeds and never lost it.')).toBe('Yorkshire')
    expect(accentFrom('A trainee surveyor from Cork.')).toBe('Irish')
    expect(accentFrom('waitress, from Birmingham, Alabama')).toBe('American Southern')
    expect(accentFrom('a retired nurse from New England')).toBe('New England')
    expect(accentFrom('a nurse from New York')).toBe('New York')
    expect(accentFrom('a nurse from York')).toBe('Yorkshire')
    expect(accentFrom('a West Indian bus driver')).toBe('West Indian')
    expect(accentFrom('an Italian-American barber')).toBe('American')
    expect(accentFrom('a French teacher who hates children')).toBeUndefined()
    expect(accentFrom('once visited Leeds')).toBeUndefined()
  })
  test('who is who: the person described, those they belong to, and last of all the name', async () => {
    const play = await brief(`CHARACTERS
THE MARGRAVE, a soldier
ODILE, his wife
QUILL, the Margrave's manservant, elderly, dry
WOMAN 1, WOMAN 2: market traders, Scottish
GWEN
ASH`, 'THE MARGRAVE: Bring it.\n\nODILE: Bring what?\n\nQUILL: Sir.\n\nWOMAN 1: Eggs!\n\nWOMAN 2: Eggs!\n\nGWEN: No.\n\nASH: No.\n\nTHE MARGRAVE: Now.\n\nODILE: No.\n\nQUILL: Sir.')
    const g = (id: string) => char(play, id).brief
    expect(g('the-margrave').gender).toBe('male')
    expect(g('odile').gender).toBe('female')
    expect(g('quill')).toMatchObject({ gender: 'male', age: 'old', traits: ['dry'] })
    expect([g('woman-1'), g('woman-2')].map(b => [b.gender, b.accent])).toEqual([['female', 'Scottish'], ['female', 'Scottish']])
    expect(g('gwen')).toMatchObject({ gender: 'female', evidence: expect.stringContaining('goes by the name') })
    expect(g('ash').gender).toBe('neutral')
  })
})

describe('parts played by one actor', () => {
  const names = ['TESS', 'INSPECTOR', 'BAKER', 'NURSE']
  const cast = async (list: string, speak = names) => {
    const { play } = await read(`CHARACTERS\n\n${list}\n\nACT ONE\n\n${[...speak, ...speak, ...speak].map((n, i) => `${n}: This is line number ${i}.`).join('\n\n')}`)
    expect(lines(play), list).toHaveLength(speak.length * 3)
    return Object.fromEntries(play.characters.map(c => [c.name, [c.description, c.track]]))
  }
  const plain = { Tess: ['a widow', undefined], Nurse: ['her friend', undefined] }
  const both = { ...plain, Inspector: ['a tired man', 'Inspector'], Baker: ['a cheerful one', 'Inspector'] }
  const rows = (inspector = 'INSPECTOR, a tired man', baker = 'BAKER, a cheerful one', after = '') => `TESS, a widow\n${inspector}\n${baker}\nNURSE, her friend${after}`

  test('two names on one line', async () => {
    for (const line of ['INSPECTOR / BAKER', 'INSPECTOR/BAKER', 'INSPECTOR and BAKER, played by the same actor', 'INSPECTOR, BAKER: played by the same actor', 'INSPECTOR (doubles as BAKER)'])
      expect(await cast(`TESS, a widow\n${line}\nNURSE, her friend`), line).toEqual({ ...plain, Inspector: [undefined, 'Inspector'], Baker: [undefined, 'Inspector'] })
    expect(await cast('TESS, a widow\nINSPECTOR, a tired man / BAKER, a cheerful one\nNURSE, her friend')).toEqual(both)
    expect(await cast('Tess, a widow\nInspector / Baker, fifties\nNurse, her friend')).toEqual({ ...plain, Inspector: ['fifties', 'Inspector'], Baker: ['fifties', 'Inspector'] })
    expect(await cast('TESS: a widow\nINSPECTOR/BAKER: one man\nBAKER: a cheerful one\nNURSE: her friend')).toEqual({ ...plain, Inspector: ['one man', 'Inspector'], Baker: ['a cheerful one', 'Inspector'] })
  })
  test('a remark in or under a description', async () => {
    for (const line of ['INSPECTOR, a tired man, also plays BAKER', 'INSPECTOR, a tired man\nalso plays BAKER', 'INSPECTOR, a tired man (doubles as BAKER)', 'INSPECTOR, a tired man\n(Doubles with BAKER.)', 'INSPECTOR, a tired man\nALSO PLAYS BAKER', 'INSPECTOR, a tired man, also BAKER'])
      expect(await cast(rows(line)), line).toEqual(both)
    expect(await cast(rows(undefined, 'BAKER, a cheerful one, played by the same actor'))).toEqual(both)
    // Named after whoever is listed first, whichever way round the note puts it.
    expect(await cast(rows(undefined, 'BAKER, a cheerful one (same actor as INSPECTOR)'))).toMatchObject({ Inspector: ['a tired man', 'Inspector'], Baker: ['a cheerful one', 'Inspector'] })
  })
  test('a note below the list belongs to nobody', async () => {
    for (const note of ['The INSPECTOR and the BAKER are played by the same actor.', 'The Inspector and the\nBaker are played by the same actor.', 'One actor plays INSPECTOR and BAKER.', 'The actor playing INSPECTOR also plays BAKER.', 'Doubling: Inspector/Baker', 'DOUBLING\nINSPECTOR / BAKER'])
      for (const gap of ['\n', '\n\n']) expect(await cast(rows(undefined, undefined, gap + note)), note).toEqual(both)
  })
  test('the script’s own label is the name of the track', async () => {
    const four = { ...plain, Inspector: [undefined, 'Actor Four'], Baker: [undefined, 'Actor Four'] }
    for (const line of ['ACTOR FOUR: INSPECTOR / BAKER', 'ACTOR FOUR – Inspector, the Baker, a Dog', 'Actor Four plays the Inspector and the Baker.', 'INSPECTOR / BAKER ..... ACTOR FOUR', 'INSPECTOR (Actor Four)\nBAKER (Actor Four)'])
      expect(await cast(`TESS, a widow\n${line}\nNURSE, her friend`), line).toEqual(four)
    expect(await cast('ACTOR ONE\n    Tess, a widow\nACTOR TWO\n    Inspector, a tired man\n    The Baker, a cheerful one\nACTOR THREE\n    Nurse, her friend')).toEqual({ ...both, Inspector: ['a tired man', 'Actor Two'], Baker: ['a cheerful one', 'Actor Two'] })
    expect(await cast('TESS, a widow\nWOMAN 2: Inspector / the Baker\nNURSE, her friend', [...names, 'WOMAN 2'])).toMatchObject({ Tess: ['a widow', undefined], Inspector: [undefined, 'Woman 2'], Baker: [undefined, 'Woman 2'], 'Woman 2': [undefined, 'Woman 2'] })
  })
  test('other slashes and other playing mean nothing', async () => {
    expect(await cast('TESS, a widow who plays the Violin (she/her)\nINSPECTOR, a tired man, 40/50\nBAKER, Black/Asian\nNURSE, her friend, also plays several neighbours')).toEqual({
      Tess: ['a widow who plays the Violin (she/her)', undefined], Inspector: ['a tired man, 40/50', undefined], Baker: ['Black/Asian', undefined], Nurse: ['her friend, also plays several neighbours', undefined] })
    expect(await cast('ACTOR ONE\nACTOR TWO\nTESS, a widow', ['ACTOR ONE', 'ACTOR TWO', 'TESS'])).toEqual({ 'Actor One': [undefined, undefined], 'Actor Two': [undefined, undefined], Tess: ['a widow', undefined] })
  })
  test('a wall of capitals doesn’t hold it up', async () => {
    const wall = Array.from({ length: 60 }, () => '(THE JUDGE AND THE CLERK OF THE COURT AND A DOG, AND THE CAT').join('\n')
    const from = performance.now()
    await cast(`TESS, a widow\nINSPECTOR, a tired man\nBAKER, his friend. ${wall}\nNURSE, her friend`)
    expect(performance.now() - from).toBeLessThan(3000)
  })
})

describe('people who share a name', () => {
  const family = `ACT ONE\n\nMRS. HARDY: Who left the gate open?\n\nTOM HARDY: It wasn't me.\n\nANN HARDY: It was Tom.\n\nMRS. HARDY: Tom?\n\nTOM HARDY: It was the wind.\n\nANN HARDY: The wind has hands now.\n\nMRS. HARDY: Shut it, the pair of you.`
  test('a family stays a family', async () => expect(who((await read(family)).play).sort()).toEqual(['Ann Hardy', 'Mrs. Hardy', 'Tom Hardy']))
  test('and so do two who only ever answer each other', async () => {
    const two = Array.from({ length: 4 }, (_, i) => `MR. HARDY: Question number ${i}?\n\nTOM HARDY: Answer number ${i}.`).join('\n\n')
    expect(who((await read(`ACT ONE\n\n${two}`)).play).sort()).toEqual(['Mr. Hardy', 'Tom Hardy'])
  })
  test('"ALL BUT ANN" is not another name for Ann', async () => {
    const { play } = await read(`${family}\n\nALL BUT ANN: Goodnight!\n\nANN HARDY: Goodnight yourselves.`)
    expect(who(play)).toContain('Ann Hardy')
    expect(lines(play).at(-2)!.who).not.toContain('ann-hardy')
  })
  test('what is said straight under a name is speech, even "The end."', async () => {
    const body = Array.from({ length: 6 }, (_, i) => `MARA\nAnd what comes after part ${i}?\n\nTOBIN\nPart ${i + 1}, I should think.`).join('\n\n')
    const { play } = await read(`SCENE ONE\n\n${body}\n\nMARA\nAnd then?\n\nTOBIN\nThe end.`)
    expect(outline(play).at(-1)).toBe('tobin: The end.')
  })
})
