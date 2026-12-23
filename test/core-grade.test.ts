import { describe, expect, it } from 'vitest'
import { grade, type GradeOptions } from '../src/core/grade'

/** ok/close/wrong/missed as o c w m, one letter per printed word. */
const marks = (g: ReturnType<typeof grade>) => g.words.map(w => w.s[0]).join('')
type Case = [expected: string, heard: string, min: number, max: number, marks?: string, opts?: GradeOptions]
const N = (...names: string[]): GradeOptions => ({ names })
const sense: GradeOptions = { strict: 'sense' }

const RIGHT: Case[] = [
  ['To be, or not to be: that is the question.', 'to be or not to be that is the question', 100, 100],
  ['“I shan’t,” she said.', "I shan't she said", 100, 100],
  ['I need to—need to—leave.', 'I need to need to leave', 100, 100],
  ['I thought… well… never mind.', 'I thought well never mind', 100, 100],
  ['It was the 22nd of May.', 'it was the twenty-second of May', 100, 100],
  ['On the twenty-second of May.', 'On the 22nd of May.', 100, 100],
  ['Be home by eleven p.m.', 'be home by 11 PM', 100, 100],
  ['Be home by eleven p.m.', 'Be home by 11:00 p.m.', 100, 100],
  ['It’s eleven o’clock.', "It's 11 o'clock.", 100, 100],
  ['It’s half past ten. No, 10:45.', "It's half past 10. No, ten forty-five.", 100, 100],
  ['We came here in 1962.', 'we came here in nineteen sixty-two', 100, 100],
  ['We came here in 1962.', 'we came here in nineteen hundred and sixty two', 100, 100],
  ['We came in nineteen hundred and sixty-two.', 'We came in 1962.', 100, 100],
  ['We came in nineteen sixty-two.', 'We came in 1962.', 100, 100],
  ['Back in nineteen oh five.', 'Back in 1905.', 100, 100],
  ['Three hundred and fifty dollars!', '$350', 100, 100],
  ['It cost £20.', 'It cost twenty pounds', 100, 100],
  ['One, two, three, go.', '1 2 3 go', 100, 100],
  ['Dial nine one one.', 'dial 911', 100, 100],
  ['A hundred and five of them.', '105 of them', 100, 100],
  ['Fifty per cent of it.', '50% of it', 100, 100],
  ['Those were the nineteen-sixties.', 'those were the 1960s', 100, 100],
  ['Their dog is over there.', "there dog is over they're", 100, 100],
  ['What colour is the theatre?', 'what color is the theater', 100, 100],
  ['OK, I realise that.', 'okay I realize that', 100, 100],
  ['Mr. Hale and Mrs. Hale.', 'Mister Hale and missus Hale', 100, 100],
  ['He joined the Legion.', 'he joined the legion', 100, 100],
  ['Goodbye, then.', 'good bye than', 100, 100],
  ['Every one of us, all right?', 'everyone of us alright', 100, 100],
  ['I cannot stay.', 'I can not stay', 100, 100],
  ['I went to the shop.', 'I um went to uh the shop', 100, 100],
  ['W-what do you want?', 'what do you want', 100, 100],
  ['Noooo! Shhhh!', 'no shh', 100, 100],
  ['I’m goin’ to get ’em.', "I'm going to get them", 100, 100],
  ['I’m gonna tell her.', "I'm going to tell her", 100, 100],
  ['Uh-huh. She did?', 'mm-hmm she did', 100, 100],
  ['No, no, no, no.', 'no no no no', 100, 100],
  ['I came by train (as usual).', 'I came by train as usual', 100, 100],
  ['Leave it.', '[door slams] Leave it. (sighs)', 100, 100],
  ['We’re late.', 'were late', 100, 100],
  ['Don’t. I can’t.', 'dont I cant', 100, 100],
  ['Five million dollars!', '$5 million', 100, 100],
  ['Six foot. Six feet.', '6 ft 6 ft', 100, 100],
  ['Bonjour, mademoiselle.', 'bon jour mademoiselle', 100, 100],
  ['Ya gotta go. Whatcha doing? Lemme see.', 'you have got to go what are you doing let me see', 100, 100],
  ['Привет, мир.', 'привет мир', 100, 100],
  ['Two and a half years.', '2½ years', 100, 100],
  ['She turned twenty-one on July fourth.', 'She turned 21 on July 4.', 100, 100],
  ['It’s 7:05 in room 101.', "it's seven oh five in room one oh one", 100, 100],
  ['He was six-foot-two.', 'he was 6 foot 2', 100, 100],
  ['’Tis true, ’tis pity.', 'tis true tis pity', 100, 100],
  ['I—I don’t know.', "I don't know", 100, 100],
  ['Rock ’n’ roll.', 'rock and roll', 100, 100],
  ['I used to live there.', 'I use to live there', 100, 100],
  ['Naïve café fiancé, et cetera.', 'naive cafe fiance etc.', 100, 100],
  ['He said ‘come in’ and I did.', 'he said come in and I did', 100, 100],
  ['Give me a second. In the first place, no one asked.', 'give me a second in the 1st place no-one asked', 100, 100],
  ['The constructor, the prototype.', 'the constructor the prototype', 100, 100],
]

const NAMES: Case[] = [
  ['Have you seen Kemal?', 'have you seen a camel', 90, 100, undefined, N('Kemal')],
  ['Down the Champs d’Elysee.', 'down the Champs-Élysées', 90, 100, undefined, N("Champs d'Elysee")],
  ['Down the Champs d’Elysee.', 'down the shawns elise a', 85, 100, undefined, N("Champs d'Elysee")],
  ['Good morning, Mr. Pzorski.', 'good morning mister Porsky', 90, 100, undefined, N('Mr. Pzorski')],
  ['Tell Siobhan to wait.', 'tell Shivon to wait', 97, 100],
  ['Ask Caitlin.', 'ask Kaitlyn', 90, 100, undefined, N('Caitlin')],
]
const NOT_NAMES: Case[] = [
  ['Have you seen Kemal?', 'have you seen Beatrice', 40, 80, 'ooow', N('Kemal', 'Beatrice')],
  ['Give it to Marie.', 'give it to Maria', 60, 99, 'oooc', N('Marie')],
  ['Give it to Marie.', 'give it to Mary', 40, 80, 'ooow', N('Marie', 'Mary')],
  ['Give it to Marie.', 'give it to', 40, 80, 'ooom', N('Marie')],
]

const SLIPS: Case[] = [
  ['I’m not going to the party tonight.', 'I am not going to the party tonight', 90, 99, 'coooooo'],
  ['I am not going to the party tonight.', "I'm not going to the party tonight", 90, 99, 'ocoooooo'],
  ['It’s not over.', "it isn't over", 75, 97, 'cco'],
  ['I walk to the station every morning.', 'I walked to the station every morning', 85, 98, 'ocooooo'],
  ['He put the letter on the table by the door.', 'He put letter on the table by the door', 92, 98, 'oomooooooo'],
  ['He put the letter on the table by the door.', 'He put the letter on the by the door', 75, 90, 'oooooomooo'],
  ['Well, I suppose we could ask your father.', 'I suppose we could ask your father', 90, 97, 'mooooooo'],
  ['The big red car stopped.', 'the red big car stopped', 80, 95],
  ['Cats and dogs.', 'dogs and cats', 45, 80, 'coc'],
  ['No, no, no, please.', 'no no please', 60, 90],
  ['I went to the shop.', 'I went to I went to the shop', 90, 99, 'ooooo'],
  ['I went to the shop.', 'I went to the store to the shop', 80, 97, 'ooooo'],
  ['I went to the shop.', 'I wen- I went to the shop', 90, 99, 'ooooo'],
  ['Um, I went to the shop.', 'I went to the shop', 95, 99, 'mooooo'],
  ['I went to the shop.', 'I really went to the shop', 85, 97, 'ooooo'],
  ['Yes. I did it.', 'yeah I did it', 70, 92, 'cooo'],
  ['Six o’clock.', '7:00', 0, 45],
  ['We have twenty-two left.', 'we have 23 left', 50, 80, 'oowo'],
  ['That was a bad idea.', 'that was a bed idea', 85, 97, 'oooco'],
  ['Could’ve been.', 'could have been', 78, 95, 'co'],
  ['You are.', "you're", 70, 95, 'oc'],
  ['He is not dead.', "he isn't dead", 85, 98, 'occo'],
  ['Yes, sir.', 'yes sir I will do that right away for you sir', 10, 60, 'oo'],
  ['No.', 'no no no', 70, 95, 'o'],
  ['It was a hundred years ago.', 'it was one hundred years ago', 85, 99],
]

const MUST_NOT_FORGIVE: Case[] = [
  ['I can do it.', 'I can’t do it', 0, 65, 'owoo'],
  ['I can’t do it.', 'I can do it', 0, 65, 'owoo'],
  ['It is over.', "it isn't over", 0, 65, 'owo'],
  ['He was there.', 'she was there', 40, 70, 'woo'],
  ['Give it to her.', 'give it to him', 60, 90, 'ooow'],
  ['I do want it.', 'I do not want it', 0, 65],
  ['I never said that.', 'I ever said that', 0, 65, 'owoo'],
  ['She is happy.', 'she is unhappy', 0, 65, 'oow'],
  ['He lives in the house.', 'he lives in the mouse', 40, 80, 'oooow'],
  ['I love you.', 'I leave you', 20, 60, 'owo'],
  ['I want to go.', 'I went to go', 20, 70, 'owoo'],
  ['He hardly worked.', 'he hard worked', 20, 80],
  ['My mother called.', 'my brother called', 40, 70, 'owo'],
  ['Put it on the table.', 'put it in the table', 70, 90, 'oowoo'],
  ['The careful man.', 'the careless man', 30, 65, 'owo'],
  ['I am not a thief.', 'I am a thief', 0, 65, 'oomoo'],
  ['You weren’t there.', 'you were there', 0, 50, 'owo'],
  ['We sail on Tuesday.', 'we sail on Thursday', 40, 80, 'ooow'],
  ['Don’t you dare.', 'do you dare', 0, 60, 'woo'],
  ['He came first.', 'he came one', 20, 70, 'oow'],
  ['A kiss is a kiss.', 'a case is a case', 0, 50, 'owoow'],
  ['No.', 'yes', 0, 0, 'w'],
  ['Nothing happened.', 'something happened', 0, 50, 'wo'],
]

const PARAPHRASE: Case[] = [
  ['I won’t stand here and argue about that.', 'I won’t stay here and discuss that', 25, 62],
  ['I won’t stand here and argue about that.', 'I won’t stay here and discuss that', 25, 75, undefined, sense],
  ['Could you please close the window?', 'would you mind shutting that window', 0, 60],
  ['Could you please close the window?', 'would you mind shutting that window', 0, 70, undefined, sense],
  ['The night is dark and full of rain.', 'I like toast in the morning', 0, 30],
  ['Yes.', 'yes I think so really', 20, 80],
  ['Is that what you came to tell me?', '', 0, 0, 'mmmmmmmm'],
  ['Is that what you came to tell me?', ' … ', 0, 0, 'mmmmmmmm'],
]

const SENSE: Case[] = [
  ['I’m not going to the party tonight.', 'I am not going to the party tonight', 100, 100, undefined, sense],
  ['He put the letter on the table.', 'he put a letter on a table', 95, 100, undefined, sense],
  ['Well, I suppose we could ask your father.', 'I suppose we could ask your father', 95, 100, undefined, sense],
  ['It was over by the door.', 'it is over by the door', 88, 100, undefined, sense],
  ['I can do it.', 'I can’t do it', 0, 65, undefined, sense],
  ['He was there.', 'she was there', 0, 75, undefined, sense],
]

const run = (name: string, cases: Case[]) => describe(name, () => {
  it.each(cases)('%s ← %s', (e, h, min, max, want, opts) => {
    const g = grade(e, h, opts)
    const why = `${g.score} ${marks(g)} ${JSON.stringify(g.words.filter(w => w.s !== 'ok'))} extras ${JSON.stringify(g.extras)}`
    expect(g.score, why).toBeGreaterThanOrEqual(min)
    expect(g.score, why).toBeLessThanOrEqual(max)
    if (min === 100) { expect(marks(g), why).toMatch(/^o+$/); expect(g.extras).toEqual([]) }
    if (want) expect(marks(g), why).toBe(want)
  })
})
run('said right', RIGHT)
run('names the recogniser cannot spell', NAMES)
run('wrong names', NOT_NAMES)
run('small slips', SLIPS)
run('must not be forgiven', MUST_NOT_FORGIVE)
run('paraphrase and silence', PARAPHRASE)
run('sense only', SENSE)

describe('details the screen relies on', () => {
  it('spots a call for the line', () => {
    for (const h of ['Line!', 'line please', 'Prompt.', 'um, line?', 'Sorry, line']) expect(grade('Who said that?', h)).toMatchObject({ calledForLine: true, score: 0, extras: [] })
    expect(grade('Line.', 'line')).toMatchObject({ calledForLine: false, score: 100 })
    expect(grade('The line is dead.', 'the line is dead').calledForLine).toBe(false)
  })
  it('gives the printed text back, dashes and all', () => {
    for (const t of ['I need to—need to—leave.', '“Oh—” she said — then stopped…', '— Well, it’s… it’s a well-known fact -- isn’t it?', 'wait...what?', '…and then', '"No" — "Yes"']) {
      expect(grade(t, 'x').words.map(w => w.t + (w.glue ? '' : ' ')).join('').trim()).toBe(t)
    }
  })
  it('says what was heard, and where extra words fell', () => {
    const g = grade('I left the book on the table.', 'I left the big book on the chair')
    expect(g.extras).toEqual([{ at: 3, said: 'big' }])
    expect(g.words[6]).toEqual({ t: 'table.', s: 'wrong', said: 'chair' })
    expect(grade('Go home.', 'go home now please').extras).toEqual([{ at: 2, said: 'now please' }])
  })
  it('flags a restart as a restart', () => {
    expect(grade('I went to the shop.', 'I went to I went to the shop').extras[0]).toMatchObject({ restart: true })
    expect(grade('I went to the shop.', 'I really went to the shop').extras[0].restart).toBeUndefined()
  })
  it('costs more to drop a word that carries meaning', () => {
    const line = 'Well, the captain just left the harbour in a storm.'
    const without = (w: string) => grade(line, line.replace(w, '')).score
    expect(without('captain')).toBeLessThan(without('Well,'))
    expect(without('storm')).toBeLessThan(without('the '))
    expect(without('Well,')).toBeGreaterThanOrEqual(90)
  })
  it('handles lines with nothing to say', () => {
    expect(grade('', '').score).toBe(100)
    expect(grade('…', 'hello').score).toBe(100)
  })
  it('sets the verdict from the score', () => {
    expect(grade('Go home now.', 'go home now').verdict).toBe('perfect')
    expect(grade('He put the letter on the table by the door.', 'he put letter on the table by the door').verdict).toBe('good')
    expect(grade('Go home now.', 'banana').verdict).toBe('off')
  })
})

describe('anything at all', () => {
  const pool = `the a I you don't it's we'll never one two hundred twenty-first 1962 22nd $5 river Kemal d'Elysee café gonna 'em o'clock p.m. well um W-what no—no I—I … — "so" can't constructor __proto__ toString running ran`.split(' ')
  let seed = 7
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const text = (n: number) => Array.from({ length: n }, () => pool[rnd(pool.length)]).join(' ')
  it('scores an exact echo 100 and never breaks its own rules', () => {
    for (let k = 0; k < 400; k++) {
      const a = text(1 + rnd(14)), b = text(rnd(14)), strict = k % 2 ? 'word' as const : 'sense' as const
      const same = grade(a, a, { strict })
      expect(same.score, `${a} → ${JSON.stringify(same.words.filter(w => w.s !== 'ok'))} ${JSON.stringify(same.extras)}`).toBe(100)
      const g = grade(a, b, { strict, names: ['Kemal', "Champs d'Elysee"] })
      expect(Number.isInteger(g.score) && g.score >= 0 && g.score <= 100, `${a} ← ${b}: ${g.score}`).toBe(true)
      if (g.score === 100) expect(g.words.every(w => w.s === 'ok') && !g.extras.length).toBe(true)
      for (const w of g.words) if (w.s === 'wrong' || w.s === 'close') expect(w.said, `${a} ← ${b}`).toBeTruthy()
      for (const x of g.extras) expect(x.at >= 0 && x.at <= g.words.length && !!x.said).toBe(true)
    }
  }, 30_000)
  it('keeps up with a very long speech', () => {
    const a = text(600), t = performance.now()
    expect(grade(a, a).score).toBe(100)
    expect(performance.now() - t).toBeLessThan(4000)
  })
})

describe('bugs found in the December check', () => {
  const score = (a: string, b: string, names: string[] = []) => grade(a, b, { names }).score
  it.each([['Uh huh?', 'uh-huh'], ['Uh, huh.', 'mm-hmm'], ['Uh-huh.', 'uh huh'], ['Oh.', 'Ohh.'], ['Well, that’s—that’s—', "well that's"], ['I didn’t—didn’t mean it.', "I didn't mean it"], ['I—I don’t know.', "I don't know"], ['I imagine it’s fine.', "I imagine it's fine"], ['I...see.', 'isee']])('%s heard as %s is right', (a, b) => expect(score(a, b)).toBe(100))
  it('someone else’s title is not the same name', () => {
    for (const t of ['Mrs.', 'Miss', 'Dr.']) expect(score('Where is Mr. Pemberton tonight?', `Where is ${t} Pemberton tonight?`, ['Mr. Pemberton'])).toBeLessThan(90)
    expect(score('Where is Mr. Pemberton tonight?', 'where is mister Pembertin tonight', ['Mr. Pemberton'])).toBeGreaterThan(90)
  })
  it('someone else’s first name is not a near miss', () => expect(grade('Nora Fenwick is dead.', 'Edith Fenwick is dead', { names: ['Nora Fenwick', 'Edith Fenwick'] }).words[0].s).toBe('wrong'))
  it.each([['I—I don’t know.', "No, I don't know"], ['I imagine it’s fine.', "Imagine it's fine"], ['No one came.', 'None came']])('%s heard as %s is noticed', (a, b) => expect(score(a, b)).toBeLessThan(100))
})

describe('hums', () => {
  it('knows yes from no, and an answer from a pause for thought', () => {
    const s = (a: string, b: string) => grade(a, b).score
    expect(s('Uh-huh.', 'Uh-uh.')).toBeLessThan(20)
    for (const heard of ['Uh huh', 'uh-huh', 'Mm-hmm', 'Mm, hmm.']) expect(s('Uh-huh.', heard)).toBe(100)
    expect(s('Uh, hmm, the boat is ready.', 'The boat is ready')).toBeGreaterThanOrEqual(90)
    expect(grade('The boat is ready.', 'Mm, hmm, the boat is ready').score).toBe(100)
    expect(s('Miss Finch, come in.', 'Ms. Finch, come in')).toBe(100)
  })
})

describe('small words and hums', () => {
  const marks = (t: string, said: string) => grade(t, said, { strict: 'word', names: [] })
  it.each([['I understand.', 'understand', 0], ['Is it a mystery?', 'is it mystery', 2], ['Personally, I find it dull.', 'personally find it dull', 1]])('%s without its little word shows that one as left out', (t, said, i) => {
    const w = marks(t, said).words
    expect(w.map(x => x.s)).toEqual(w.map((_, k) => (k === i ? 'missed' : 'ok')))
  })
  it.each([['Lovely.', 'Mmm lovely'], ['Mmm.', 'Mm.'], ['Ooo!', 'Ooh'], ['Ooof! Will you go?', 'Oof will you go'], ['Oooh!', 'ooh']])('%s heard as %s is right', (t, said) => expect(marks(t, said).score).toBe(100))
  it('still takes two words run together', () => expect(marks('Down at a mall.', 'down at amall').words.some(x => x.s === 'missed')).toBe(false))
})

