import { describe, expect, test } from 'vitest'
import { quickRead } from '../src/importer/quick'
import { type Row, char, lines, makeDocx, makePdf, outline, par, run, said, who } from './import-helpers'

const read = (text: string, name = 'script.txt') => quickRead({ name, text })

describe('text layouts', () => {
  test('names above the speech, directions in brackets', async () => {
    const { play, warnings } = await read(`THE LAST FERRY
A play in two acts
by Nora Quill

CHARACTERS
MARGIT, a widow of sixty, blunt and warm
DEAN, a ferry hand, twenties, Irish
THE INSPECTOR, a tired man

ACT ONE

Scene 1

(A ticket hut at dusk. Rain. MARGIT counts coins.)

MARGIT
Forty-one. Forty-two. And a button.

DEAN
(Shaking off his coat)
That button was in the till when I started.

(He warms his hands at the stove.)

MARGIT
Then it's older than you are. (Beat.) Shut the door, would you?

DEAN
It is shut.

(THE INSPECTOR enters.)

THE INSPECTOR
Which one of you sold the last ticket?

MARGIT and DEAN
He did.

Scene 2

(Later. The lamp is out.)

DEAN
Is he gone?

MARGIT
He's asleep in the boat.

End of Play`)
    expect(play.title).toBe('The Last Ferry')
    expect(play.author).toBe('Nora Quill')
    expect(who(play).sort()).toEqual(['Dean', 'Margit', 'The Inspector'])
    expect(play.scenes.map(s => [s.act, s.title])).toEqual([['Act One', 'Scene 1'], ['Act One', 'Scene 2']])
    expect(outline(play).slice(0, 8)).toEqual([
      '[A ticket hut at dusk. Rain. MARGIT counts coins.]',
      'margit: Forty-one. Forty-two. And a button.',
      'dean: {(Shaking off his coat)} That button was in the till when I started.',
      '[He warms his hands at the stove.]',
      "margit: Then it's older than you are. {(Beat.)} Shut the door, would you?",
      'dean: It is shut.',
      '[THE INSPECTOR enters.]',
      'the-inspector: Which one of you sold the last ticket?',
    ])
    expect(lines(play)[5].who.sort()).toEqual(['dean', 'margit'])
    expect(char(play, 'margit').brief).toMatchObject({ gender: 'female', age: 'middle' })
    expect(char(play, 'dean').brief).toMatchObject({ gender: 'male', age: 'young', accent: 'Irish' })
    expect(char(play, 'the-inspector').brief).toMatchObject({ gender: 'male' })
    expect(warnings).toEqual([])
  })

  test('NAME: speech on one line, hard-wrapped, no blank lines', async () => {
    const { play } = await read(`SCENE ONE
The roof. Night.
BO: You said there'd be stars. You
said, and I quote, a whole
sky of them.
WREN: There's one. No. That's a plane.
BO (sitting): I brought two flasks and a map of the northern
hemisphere for a plane.
WREN: Give it here.
[WREN tips the flask out over the edge.]
BO: Hey!
WREN: It was tea.
BO / WREN: It was tea.`)
    expect(outline(play)).toEqual([
      '[The roof. Night.]',
      "bo: You said there'd be stars. You said, and I quote, a whole sky of them.",
      "wren: There's one. No. That's a plane.",
      'bo: {(sitting)} I brought two flasks and a map of the northern hemisphere for a plane.',
      'wren: Give it here.',
      '[WREN tips the flask out over the edge.]',
      'bo: Hey!',
      'wren: It was tea.',
      'bo+wren: It was tea.',
    ])
  })

  test('Wilde: run-in names in lower case, brackets for directions', async () => {
    const { play } = await read(`THE IMPORTANCE OF BEING EARNEST

THE PERSONS OF THE PLAY

John Worthing, J.P.
Algernon Moncrieff
Lane, Manservant
Lady Bracknell

FIRST ACT

SCENE

Morning-room in Algernon's flat in Half-Moon Street. The room is luxuriously and artistically furnished. The sound of a piano is heard in the adjoining room.

[Lane is arranging afternoon tea on the table, and after the music has ceased, Algernon enters.]

Algernon. Did you hear what I was playing, Lane?

Lane. I didn't think it polite to listen, sir.

Algernon. I'm sorry for that, for your sake. I don't play accurately. Any one can play accurately. But I play with wonderful expression.

Lane. Yes, sir.

Algernon. And, speaking of the science of Life, have you got the cucumber sandwiches cut for Lady Bracknell?

Lane. Yes, sir. [Hands them on a salver.]

Algernon. [Inspects them, takes two, and sits down on the sofa.] Oh! . . . by the way, Lane.

Lane. Yes, sir; eight bottles and a pint.

[Enter Jack.]

[Lane goes out.]

Algernon. How are you, my dear Ernest? What brings you up to town?

Jack. Oh, pleasure, pleasure! What else should bring one anywhere?

Algernon. I believe it is customary in good society.

Jack. [Sitting down on the sofa.] In the country.

Algernon. What on earth do you do there?

Jack. When one is in town one amuses oneself.`)
    expect(play.title).toBe('The Importance of Being Earnest')
    expect(who(play)).toEqual(expect.arrayContaining(['Algernon Moncrieff', 'Lane', 'Jack']))
    expect(who(play)).toHaveLength(3)
    const all = outline(play)
    expect(all).toContain('algernon-moncrieff: {[Inspects them, takes two, and sits down on the sofa.]} Oh! . . . by the way, Lane.')
    expect(all).toContain('[Enter Jack.]')
    expect(all).toContain('[Lane goes out.]')
    expect(said(play, 'jack')[0]).toBe('Oh, pleasure, pleasure! What else should bring one anywhere?')
    expect(play.scenes[0].act).toBe('First Act')
  })

  test('Shakespeare: short names, verse kept line by line', async () => {
    const { play } = await read(`ACT III

SCENE I. A room in the castle.

Enter HAMLET and OPHELIA

HAM. To be, or not to be: that is the question:
Whether 'tis nobler in the mind to suffer
The slings and arrows of outrageous fortune,
Or to take arms against a sea of troubles,
And by opposing end them? To die: to sleep;
No more; and by a sleep to say we end
The heart-ache and the thousand natural shocks
That flesh is heir to, 'tis a consummation
Devoutly to be wish'd.

OPH. Good my lord,
How does your honour for this many a day?

HAM. I humbly thank you; well, well, well.

OPH. My lord, I have remembrances of yours,
That I have longed long to re-deliver;
I pray you, now receive them.

HAM. No, not I;
I never gave you aught.

Exit HAMLET

OPH. O, what a noble mind is here o'erthrown!`)
    expect(who(play).sort()).toEqual(['Hamlet', 'Ophelia'])
    expect(play.scenes[0]).toMatchObject({ act: 'Act III', title: 'Scene I. A room in the castle' })
    const first = lines(play)[0]
    expect(first.segs[0].t.split('\n')).toHaveLength(9)
    expect(first.segs[0].t).toContain('The heart-ache')
    expect(outline(play)).toContain('[Exit HAMLET]')
    expect(said(play, 'ophelia')[0]).toBe('Good my lord, How does your honour for this many a day?')
  })

  test('Fountain screenplay', async () => {
    const { play } = await read(`Title: Low Tide
Author: Sam Orrin

INT. BAIT SHOP - DAY

A bell rings. JUNE (60s) looks up from a crossword.

JUNE
Seven letters. Regret.

@McCrae
(not looking)
Sorrow has six.

JUNE
I know how many sorrow has.

She pushes the paper across the counter. McCrae ignores it.

McCRAE (CONT'D)
Remorse.

EXT. DOCK - NIGHT

The tide is out.

JUNE (V.O.)
It fit.`, 'low-tide.fountain')
    expect(play.title).toBe('Low Tide')
    expect(play.author).toBe('Sam Orrin')
    expect(who(play).sort()).toEqual(['June', 'McCrae'])
    expect(play.scenes).toHaveLength(2)
    expect(outline(play)).toEqual([
      '[A bell rings. JUNE (60s) looks up from a crossword.]',
      'june: Seven letters. Regret.',
      'mccrae: {(not looking)} Sorrow has six.',
      'june: I know how many sorrow has.',
      '[She pushes the paper across the counter. McCrae ignores it.]',
      'mccrae: Remorse.',
      '[The tide is out.]',
      'june: It fit.',
    ])
  })

  test('Markdown marks are read, not shown', async () => {
    const { play } = await read(`# The Orchard Keys

## Act One

*Morning. A kitchen.*

**PETRA:** Who moved the ladder?

**TOMAS:** (from outside) I *borrowed* it.

*PETRA slams the window.*

**PETRA:** Borrowed!

**TOMAS:** You weren't using it.`)
    expect(play.scenes[0].act).toBe('Act One')
    expect(outline(play)).toEqual([
      '[Morning. A kitchen.]', 'petra: Who moved the ladder?', 'tomas: {(from outside)} I borrowed it.',
      '[PETRA slams the window.]', 'petra: Borrowed!', "tomas: You weren't using it.",
    ])
  })

  test('musical: lyrics in capitals stay with their singer, ALL reaches everyone in the scene', async () => {
    const { play, warnings } = await read(`ACT ONE

SCENE 1

LOTTE
We open in an hour and there's no roof.

GUS
There's some roof.

LOTTE
(Singing)
A LITTLE BIT OF SKY
NEVER DID A BIT OF HARM
IT'S A CIRCUS NOT A BARN

GUS
AND THE RAIN HAS GOT ITS CHARM

ALL
IT'S A CIRCUS NOT A BARN

LOTTE
Again.

SCENE 2

PIP
Is it over?

GUS
Nearly.

PIP
Good.

STAGE MANAGER
Not nearly enough.`)
    expect(who(play).sort()).toEqual(['Gus', 'Lotte', 'Pip', 'Stage Manager'])
    const all = lines(play)
    expect(all[2].segs).toEqual([{ k: 'dir', t: '(Singing)' }, { k: 'say', t: "A LITTLE BIT OF SKY\nNEVER DID A BIT OF HARM\nIT'S A CIRCUS NOT A BARN" }])
    expect(all[4].who.sort()).toEqual(['gus', 'lotte'])
    expect(warnings.join()).toContain('“ALL”')
  })

  test('sides that open in mid-scene and jump about', async () => {
    const { play } = await read(`HOLLIS
...which is why I sold it.

RAE
You sold Mum's piano.

HOLLIS
I sold a piano.

[cut to p. 41]

RAE
I found the receipt, Mr. Hollis.

HOLLIS
Then you know what it was worth.`)
    expect(who(play).sort()).toEqual(['Hollis', 'Rae'])
    expect(lines(play)).toHaveLength(5)
    expect(said(play, 'hollis')[0]).toBe('...which is why I sold it.')
  })

  test('a speech with no names at all is one person talking', async () => {
    const { play, warnings } = await read(`I was nine when the ferry stopped. Nobody told us. We went down with our bags
and our sandwiches and stood there like fence posts.

(She sits.)

By noon my mother had decided it was a protest. She made a sign. I have never
been so proud of anyone, or so cold.`, 'Audition piece.txt')
    expect(outline(play)).toEqual([
      'speaker: I was nine when the ferry stopped. Nobody told us. We went down with our bags and our sandwiches and stood there like fence posts.',
      '[She sits.]',
      'speaker: By noon my mother had decided it was a protest. She made a sign. I have never been so proud of anyone, or so cold.',
    ])
    expect(warnings.join()).toContain('no character names')
  })

  test('a list of audition passages is not mistaken for a script', async () => {
    await expect(read(`Audition Sides\n\nVERA\nPages 4–6\nFrom: “I never liked boats.”\nTo: “Row.”\n\nMAX\nPages 9–10\nFrom: “Row where?”\nTo: “Out.”`))
      .rejects.toMatchObject({ code: 'not_a_script' })
  })

  test('a name mentioned in a speech or a shout in capitals is not a new character', async () => {
    const { play } = await read(`IVO
Where is she?

KIT
Gone.

IVO
GONE?

KIT
GONE.

IVO
Yes. I heard you. Kit. Listen.

KIT
No: you listen.`)
    expect(who(play).sort()).toEqual(['Ivo', 'Kit'])
    expect(said(play, 'ivo')).toEqual(['Where is she?', 'GONE?', 'Yes. I heard you. Kit. Listen.'])
    expect(said(play, 'kit')).toEqual(['Gone.', 'GONE.', 'No: you listen.'])
  })
})

describe('Word files', () => {
  test('bold run-in names, italic directions', async () => {
    const speech = (n: string, t: string) => par(run(`${n}  `, 'b'), run(t))
    const bytes = makeDocx([
      par(run('Act One', 'b')), par(run('An allotment. Early.', 'i')),
      speech('Esme', 'You’ve planted it upside down.'), speech('Colm', 'It’s a potato. It doesn’t have a down.'),
      par(run('Esme turns it over.', 'i')),
      speech('Esme', 'There.'), speech('Colm', 'Oh. Well. That’s me told.'), speech('Esme', 'It is.'), speech('Colm', 'Grand.'),
    ].join(''))
    const { play } = await quickRead({ name: 'Allotment.docx', bytes })
    expect(play.title).toBe('Allotment')
    expect(outline(play)).toEqual([
      '[An allotment. Early.]', 'esme: You’ve planted it upside down.', 'colm: It’s a potato. It doesn’t have a down.', '[Esme turns it over.]',
      'esme: There.', 'colm: Oh. Well. That’s me told.', 'esme: It is.', 'colm: Grand.',
    ])
    expect(play.scenes[0].act).toBe('Act One')
  })

  test('two-column table', async () => {
    const row = (a: string, b: string) => `<w:tr><w:tc>${par(run(a))}</w:tc><w:tc>${par(run(b))}</w:tc></w:tr>`
    const { play } = await quickRead({ name: 't.docx', bytes: makeDocx(`<w:tbl>${row('OTTO', 'Is that the lot?')}${row('MISS PEEL', '(counting) Every crate.')}${row('OTTO', 'Then lock it.')}${row('PEEL', 'With what?')}</w:tbl>`) })
    expect(who(play).sort()).toEqual(['Miss Peel', 'Otto'])
    expect(outline(play)[1]).toBe('miss-peel: {(counting)} Every crate.')
    expect(said(play, 'miss-peel')).toEqual(['Every crate.', 'With what?'])
  })
})

describe('PDFs', () => {
  test('book layout: names out left, speech indented, directions indented further, over two pages', async () => {
    const name = (t: string): Row => ({ x: 50, t, up: 5 }), say = (t: string, up = 0): Row => ({ x: 92, t, up }), dir = (t: string, up = 5): Row => ({ x: 116, t, up })
    const bytes = await makePdf([
      [{ x: 150, t: 'The Weather Station', size: 18 }, { x: 180, t: 'by Ivy Marr' }],
      [{ x: 170, t: 'Act One', up: 20, size: 14 }, dir('A hut on a hill. ORLA, a precise girl of', 20), dir('nine, taps a barometer.', 0),
        name('ORLA'), say('It says change. It has said change'), say('since Tuesday.'), dir('She taps again.'), say('Now it says fair. That can’t be right, be-', 5), say('cause it is snowing.'),
        name('MR. VANE'), say('(Off) Leave it alone.'), name('ORLA'), say('I only touched the glass. My father')],
      [say('says the glass is the sad part.'), name('VANE'), say('Your father sells umbrellas.'), dir('MR. VANE enters. He is covered in snow.'), name('ORLA'), say('Is it fair out?'), name('VANE'), say('No. It is not fair.')],
    ], { footer: n => ({ x: 205, t: String(n) }) })
    const { play, warnings } = await quickRead({ name: 'ws.pdf', bytes })
    expect(play.title).toBe('The Weather Station')
    expect(play.author).toBe('Ivy Marr')
    expect(outline(play)).toEqual([
      '[A hut on a hill. ORLA, a precise girl of nine, taps a barometer.]',
      'orla: It says change. It has said change since Tuesday.',
      '[She taps again.]',
      'orla: Now it says fair. That can’t be right, because it is snowing.',
      'mr-vane: {(Off)} Leave it alone.',
      'orla: I only touched the glass. My father says the glass is the sad part.',
      'mr-vane: Your father sells umbrellas.',
      '[MR. VANE enters. He is covered in snow.]',
      'orla: Is it fair out?',
      'mr-vane: No. It is not fair.',
    ])
    expect(char(play, 'orla').brief).toMatchObject({ gender: 'female', age: 'child', traits: ['precise'] })
    expect(char(play, 'mr-vane').brief.gender).toBe('male')
    expect(lines(play)[0].page).toBe(2)
    expect(warnings).toEqual([])
  })

  test('screenplay layout: centred names, asides, continued speeches, scene numbers', async () => {
    const act = (t: string): Row => ({ x: 60, t, up: 12 }), name = (t: string): Row => ({ x: 210, t, up: 12 }), aside = (t: string): Row => ({ x: 175, t }), say = (t: string): Row => ({ x: 130, t })
    const { play } = await quickRead({ name: 'film.pdf', bytes: await makePdf([
      [act('INT. LAUNDRETTE - NIGHT'), act('FRAN feeds coins into a machine. NED, asleep on a chair.'), name('FRAN'), say('That’s my last pound. If it eats'), say('this one I’m going home wet.'),
        name('NED'), aside('(eyes shut)'), say('It’ll eat it.'), act('It eats it.'), name('FRAN'), say('You could have warned me before I'), say('put it in.'), { x: 210, t: '(MORE)' }],
      [name('FRAN (CONT’D)'), say('Have you got a pound?'), name('NED'), say('I’ve got a button.'), act('EXT. STREET - LATER'), act('Fran walks. She drips.'), name('NED (O.S.)'), say('Wait!')],
    ], { width: 500 }) })
    expect(outline(play)).toEqual([
      '[FRAN feeds coins into a machine. NED, asleep on a chair.]',
      'fran: That’s my last pound. If it eats this one I’m going home wet.',
      'ned: {(eyes shut)} It’ll eat it.',
      '[It eats it.]',
      'fran: You could have warned me before I put it in. Have you got a pound?',
      'ned: I’ve got a button.',
      '[Fran walks. She drips.]',
      'ned: Wait!',
    ])
    expect(play.scenes.map(s => s.title)).toEqual(['Int. Laundrette - Night', 'Ext. Street - Later'])
  })

  test('acting edition: run-in names with hanging speeches and italic directions', async () => {
    const say = (t: string, up = 0): Row => ({ x: 50, t, up }), more = (t: string): Row => ({ x: 68, t }), dir = (t: string): Row => ({ x: 68, t, f: 'i', up: 4 })
    const { play } = await quickRead({ name: 'edition.pdf', bytes: await makePdf([[
      { x: 170, t: 'ACT TWO', up: 10 }, dir('The same. A week later.'),
      say('HESTER. You never wrote. I waited for the post', 6), more('every day like a dog at a gate.'), say('ABEL. I wrote. I didn’t send.'), dir('He takes out a bundle of letters.'), say('HESTER. All of these?'), say('ABEL. The thick one is mostly about'), more('the weather.'), say('HESTER. Read me the thick one.'), say('ABEL. (Reading) “Dear Hester. Rain.”'),
    ]]) })
    expect(play.scenes[0].act).toBe('Act Two')
    expect(outline(play)).toEqual([
      '[The same. A week later.]',
      'hester: You never wrote. I waited for the post every day like a dog at a gate.',
      'abel: I wrote. I didn’t send.',
      '[He takes out a bundle of letters.]',
      'hester: All of these?', 'abel: The thick one is mostly about the weather.',
      'hester: Read me the thick one.', 'abel: {(Reading)} “Dear Hester. Rain.”',
    ])
  })

  test('names in a left-hand column', async () => {
    const both = (n: string, t: string, rest: string[] = []): Row[] => [{ x: 50, t: n, up: 4 }, { x: 130, t, up: -14 }, ...rest.map(r => ({ x: 130, t: r }))]
    const { play } = await quickRead({ name: 'cols.pdf', bytes: await makePdf([[
      ...both('AGNES', 'Which of you is the doctor?'), ...both('LEV', 'He is. I just carry the', ['bag and look worried.']), ...both('DR. HALE', 'It’s a heavy bag.'), ...both('AGNES', 'Then come in, both of you.'), ...both('LEV', 'Thank you.'), ...both('HALE', 'After you.'),
    ]]) })
    expect(outline(play)).toEqual([
      'agnes: Which of you is the doctor?', 'lev: He is. I just carry the bag and look worried.', 'dr-hale: It’s a heavy bag.', 'agnes: Then come in, both of you.', 'lev: Thank you.', 'dr-hale: After you.',
    ])
  })
})

test('a long act is cut into sections at entrances', async () => {
  const talk = Array.from({ length: 130 }, (_, i) => `${i % 2 ? 'NELL' : 'BRAM'}\nThis is remark number ${i} about the boats.${i === 41 ? '\n\n(CORA enters with a lantern.)' : i === 88 ? '\n\n(CORA exits.)' : ''}`).join('\n\n')
  const { play } = await read(`ACT ONE\n\n(A quay.)\n\n${talk}\n\nCORA\nHush.\n\nCORA\nBoth of you.`)
  expect(play.scenes.length).toBe(3)
  expect(play.scenes.map(s => !!s.proposed)).toEqual([false, true, true])
  expect(play.scenes[1].title).toBe('Cora enters with a lantern')
  expect(play.scenes[2].title).toMatch(/^Cora exits$|^“/)
  expect(lines(play)).toHaveLength(132)
})
