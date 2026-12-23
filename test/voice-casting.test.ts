import { describe, expect, it } from 'vitest'
import type { Age, Character, Gender, Play } from '../src/core/types'
import { alike, applyCast, candidates, castPlay, fallbackCast, INFINITY, readAccent, readsAsChild, score } from '../src/voice/casting'
import { VoiceError, type ElVoice, type LibraryQuery } from '../src/voice/elevenlabs'

let n = 0
const voice = (name: string, gender: string, age: string, accent: string, descriptive: string, description = '', more: Partial<ElVoice> = {}): ElVoice =>
  ({ voiceId: name.toLowerCase().replace(/\W+/g, '-'), name, ownerId: `owner${n++}`, gender, age, accent, descriptive, description, useCase: 'characters_animation', language: 'en', category: 'professional', uses: 5000, source: 'library', ...more })

const LIBRARY: ElVoice[] = [
  voice('Pip', 'female', 'young', 'american', 'cute', 'A little girl, eight years old, bright and curious'),
  voice('Toby', 'female', 'young', 'american', 'cute', 'Convincing little boy for cartoons'),
  voice('Miss Honey', 'female', 'young', 'american', 'bright', 'Cheerful storyteller, perfect for children and kids shows', { uses: 9e8 }),
  voice('Agata', 'female', 'middle_aged', 'polish', 'warm', 'Polish accent, warm and weary'),
  voice('Nora', 'female', 'old', 'canadian', 'raspy', 'Gruff, stern older woman'),
  voice('Edith', 'female', 'old', 'british', 'gentle', 'Soft grandmother'),
  voice('Marge', 'female', 'middle_aged', 'canadian', 'dry', 'Dry and sardonic'),
  voice('Selma', 'female', 'middle_aged', 'american', 'casual', 'Dry, sarcastic', { useCase: 'social_media' }),
  voice('Greg', 'male', 'middle_aged', 'canadian', 'gentle', 'Quiet, awkward, thoughtful'),
  voice('Bruno', 'male', 'middle_aged', 'american', 'deep', 'Deep, commanding'),
  voice('Marcus', 'male', 'middle_aged', 'american', 'deep', 'Deep, commanding boss'),
  voice('Marcus Quiet', 'male', 'middle_aged', 'american', 'calm', 'Same actor, calm', { ownerId: 'same' }),
  voice('Sandy', 'male', 'young', 'american', 'excited', 'Nervous, jittery young man'),
  voice('Hal', 'male', 'old', 'american', 'raspy', 'Weathered old sailor, gruff'),
  voice('Reed', 'male', 'old', 'british', 'crisp', 'Refined, dry butler'),
  voice('Story Sam', 'male', 'middle_aged', 'american', 'calm', 'Neutral narrator', { useCase: 'narrative_story' }),
  voice('Goldie', 'male', 'old', 'american', 'raspy', 'Gruff weathered sailor', { rate: 3, uses: 9e9 }),
  voice('Hans', 'male', 'middle_aged', 'german', 'deep', 'Deep', { language: 'de' }),
]
const asked: LibraryQuery[] = []
const library = {
  async searchLibrary(q: LibraryQuery) {
    asked.push(q)
    return LIBRARY.filter(v =>
      (!q.gender || v.gender === q.gender) && (!q.age || v.age === q.age) && (!q.accent || v.accent === q.accent) &&
      (!q.search || `${v.name} ${v.description} ${v.descriptive} ${v.accent}`.toLowerCase().includes(q.search.toLowerCase())))
  },
  async listVoices(): Promise<ElVoice[]> {
    return [voice('Old Default', 'male', 'middle_aged', 'american', 'deep', '', { category: 'premade', source: 'account' }),
      voice('My Clone', 'male', 'middle_aged', 'canadian', 'gentle', 'awkward', { category: 'cloned', mine: true, source: 'account' })]
  },
}
const broken = (kind: 'network' | 'bad-key') => ({
  searchLibrary: async () => { throw new VoiceError(kind, 'No.') }, listVoices: async () => { throw new VoiceError(kind, 'No.') },
})

const person = (id: string, gender: Gender, age: Age, traits: string[], accent = '', more: Partial<Character> = {}): Character =>
  ({ id, name: id, colour: 0, brief: { gender, age, traits, accent }, ...more })
const makePlay = (characters: Character[], scenes: string[][]): Play => ({
  id: 'p', title: 'T', characters, createdAt: 0, updatedAt: 0,
  narrator: { brief: { gender: 'neutral', age: 'middle', traits: ['calm', 'clear'] } },
  scenes: scenes.map((ids, i) => ({
    id: `s${i}`, title: '', items: ids.map((who, k) => ({ id: `${i}-${k}`, kind: 'line' as const, who: [who], segs: [{ k: 'say' as const, t: 'Some words here.' }] })),
  })),
})
const all = (r: { characters: Record<string, { voiceId: string }>; narrator: { voiceId: string } }) => [...Object.values(r.characters), r.narrator].map(v => v.voiceId)

/** "The Lamp Room": a lighthouse, a girl, her aunt, a lodger from Gdańsk, a shy keeper. */
const lamp = () => makePlay([
  person('Wren', 'female', 'child', ['curious', 'bright'], 'Canadian'),
  person('Aunt Hester', 'female', 'old', ['stern', 'gruff'], 'Canadian'),
  person('Mrs. Zielinska', 'female', 'middle', ['warm', 'weary'], 'Polish'),
  person('Keeper', 'male', 'middle', ['awkward', 'quiet'], 'Canadian'),
], [['Wren', 'Wren', 'Keeper', 'Aunt Hester'], ['Wren', 'Mrs. Zielinska', 'Keeper']])
/** "Ballast": five men on a freighter. */
const ballast = () => makePlay([
  person('Captain', 'male', 'middle', ['commanding', 'deep']),
  person('Mate', 'male', 'middle', ['commanding', 'deep']),
  person('Cook', 'male', 'old', ['gruff', 'weathered']),
  person('Boy Ames', 'male', 'young', ['nervous']),
  person('Steward', 'male', 'old', ['dry', 'refined'], 'English'),
], [['Captain', 'Captain', 'Mate', 'Cook', 'Boy Ames', 'Steward']])

describe('casting a mixed play', () => {
  it('fits each person and says why', async () => {
    const seen: string[] = []
    const r = await castPlay(lamp(), library, p => seen.push(`${p.done}/${p.total} ${p.name}`))
    expect(r.from).toBe('library')
    const by = Object.fromEntries(Object.entries(r.characters).map(([k, v]) => [k, v.name]))
    expect(by).toEqual({ Wren: 'Pip', 'Aunt Hester': 'Nora', 'Mrs. Zielinska': 'Agata', Keeper: 'Greg' })
    expect(r.characters['Mrs. Zielinska'].reason).toBe('Polish middle-aged woman, warm and weary.')
    expect(r.characters.Wren.reason).toMatch(/^American young girl, curious and bright\. No Canadian voice fitted better\.$/)
    expect(r.characters.Wren.ownerId).toBeTruthy()
    expect(new Set(all(r)).size).toBe(5)
    expect(seen[0]).toContain('0/5')
    expect(seen.at(-1)).toBe('5/5 Narrator')
  })
  it('leaves everyone who has a voice alone when one person is missing theirs', async () => {
    const play = lamp(), old = (id: string) => ({ provider: 'elevenlabs' as const, voiceId: id, name: id })
    play.characters = play.characters.map((c, i) => (i === 1 ? c : { ...c, voice: old(`v${i}`) })); play.narrator.voice = old('n')
    const r = await castPlay(play, library)
    expect([r.characters.Wren.voiceId, r.characters.Keeper.voiceId, r.narrator.voiceId]).toEqual(['v0', 'v3', 'n'])
    expect(r.characters['Aunt Hester'].name).toBe('Nora')
  })
  it('keeps a voice picked by hand and gives it to nobody else', async () => {
    const play = lamp()
    play.characters[3].voice = { provider: 'elevenlabs', voiceId: 'nora', name: 'Nora', chosen: true, labels: { gender: 'female' } }
    const r = await castPlay(play, library)
    expect(r.characters.Keeper).toBe(play.characters[3].voice)
    expect(r.characters['Aunt Hester'].voiceId).not.toBe('nora')
    expect(applyCast(play, r).characters.every(c => c.voice)).toBe(true)
  })
})

describe('casting an all-male play', () => {
  it('keeps two similar men apart, and never uses dearer, foreign-language or default voices', async () => {
    const r = await castPlay(ballast(), library)
    const names = Object.values(r.characters).map(v => v.name)
    expect(r.characters.Cook.name).toBe('Hal')
    expect(r.characters.Steward.name).toBe('Reed')
    expect(r.characters['Boy Ames'].name).toBe('Sandy')
    expect(names.filter(x => x === 'Bruno' || x === 'Marcus')).toHaveLength(1)
    for (const x of ['Goldie', 'Hans', 'Old Default', 'My Clone', 'Toby']) expect(names).not.toContain(x)
    expect(Object.values(r.characters).every(v => v.labels?.gender === 'male')).toBe(true)
    expect(new Set(all(r)).size).toBe(6)
  })
})

describe('when the library is out of reach', () => {
  it('casts from the short list and says what went wrong', async () => {
    const r = await castPlay(lamp(), broken('network'))
    expect(r).toMatchObject({ from: 'fallback', problem: { kind: 'network' } })
    expect(new Set(all(r)).size).toBe(5)
    expect(r.characters.Keeper.labels?.gender).toBe('male')
    expect(r.characters['Aunt Hester'].name).toBe('Florence')
    expect(r.characters.Wren.labels?.age).toBe('young')
    expect(r.characters.Wren.reason).toContain('closest')
  })
  it('copes with more men than there are voices: only people who never meet share', () => {
    const men = Array.from({ length: 24 }, (_, i) => person(`m${i}`, 'male', 'middle', []))
    const r = fallbackCast(makePlay(men, [men.slice(0, 11).map(m => m.id), men.slice(11, 22).map(m => m.id), ['m22', 'm23']]))
    for (const group of [men.slice(0, 11), men.slice(11, 22)]) expect(new Set(group.map(m => r.characters[m.id].voiceId)).size).toBe(11)
  })
})

describe('the picker', () => {
  it('offers a dozen ranked choices, own voices included', async () => {
    const c = await candidates({ gender: 'male', age: 'middle', traits: ['quiet', 'awkward'], accent: 'Canadian' }, library, { exclude: ['bruno'] })
    expect(c).toHaveLength(12)
    expect(c.slice(0, 2).map(v => v.name).sort()).toEqual(['Greg', 'My Clone'])
    expect(c.map(v => v.voiceId)).not.toContain('bruno')
    expect(c.map(v => v.name)).not.toContain('Old Default')
  })
  it('searches freely, whatever the brief', async () => {
    const c = await candidates({ gender: 'male', age: 'middle', traits: [] }, library, { query: 'grandmother' })
    expect(c.map(v => v.name)).toEqual(['Edith'])
  })
  it('lets the caller show the error', async () => {
    await expect(candidates({ gender: 'male', age: 'middle', traits: [] }, broken('bad-key'))).rejects.toMatchObject({ kind: 'bad-key' })
  })
})

describe('reading descriptions', () => {
  it('tells a child from a voice for children', () => {
    const is = (d: string) => readsAsChild(voice('X', 'female', 'young', 'american', '', d))
    for (const d of ['A little girl', 'Seven year old boy', 'Perfect for a child character', 'Childlike and sweet']) expect(is(d), d).toBe(true)
    for (const d of ["Great for children's books", 'Teacher who loves to read to kids', 'Fun kid-friendly host', 'for a child']) expect(is(d), d).toBe(false)
  })
  it('knows accents by family', () => {
    expect(readAccent('slight Cockney')?.name).toBe('british')
    expect(readAccent('Québécois')?.name).toBe('quebecois')
    expect(readAccent('Southern American')?.name).toBe('us southern')
    expect(readAccent('')).toBeUndefined()
  })
  it('will not cross gender, except for boys voiced by women', () => {
    const toby = LIBRARY[1], pip = LIBRARY[0]
    expect(score(toby, { gender: 'male', age: 'child', traits: [] })).toBeGreaterThan(20)
    expect(score(pip, { gender: 'male', age: 'child', traits: [] })).toBeNull()
  })
  it('spots one actor listed twice', () => {
    const a = voice('Mara - calm', 'female', 'young', 'irish', 'calm', '', { ownerId: 'o' })
    expect(alike(a, voice('Mara - angry', 'female', 'old', 'british', 'x', '', { ownerId: 'o' }))).toBe(1)
  })
  it('gives parts to performers and directions to readers when little else differs', () => {
    const b = { gender: 'female', age: 'middle', traits: [] } as const
    const is = (useCase: string, role?: 'narrator', d = '') => score(voice('X', 'female', 'middle_aged', 'american', 'natural', d, { useCase }), { ...b, traits: [] }, role)!
    for (const good of ['characters_animation', 'characters', 'entertainment_tv', 'conversational'])
      for (const flat of ['narrative_story', 'informative_educational', 'advertisement']) expect(is(good), `${good} > ${flat}`).toBeGreaterThan(is(flat) + 5)
    expect(is('conversational', undefined, 'Trained stage actor')).toBeGreaterThan(is('conversational', undefined, 'Corporate presenter'))
    expect(is('narrative_story', 'narrator')).toBeGreaterThan(is('characters_animation', 'narrator'))
  })
  it('has distinct built-in voices', () => expect(new Set(INFINITY.map(v => v.voiceId)).size).toBe(19))
})

describe('a play that says little', () => {
  const men: ElVoice[] = [
    voice('Gruff Gav', 'male', 'middle_aged', 'british', 'gruff', 'Slow, gruff security guard'),
    voice('Plain Pete', 'male', 'middle_aged', 'british', 'natural', 'Natural everyday voice', { uses: 10 }),
    voice('Cabbie Cal', 'male', 'middle_aged', 'american', 'casual', 'Relaxed New York cabbie', { uses: 9e8 }),
    voice('Hearty Holly', 'female', 'middle_aged', 'british', 'warm', 'Loud, big-hearted landlady'),
    voice('Cool Claire', 'female', 'middle_aged', 'british', 'crisp', 'Clipped and severe'),
    voice('Moira', 'female', 'old', 'scottish', 'raspy', 'Raspy Highland voice'),
    voice('Welsh Win', 'female', 'middle_aged', 'welsh', 'warm', 'Warm'),
    voice('Greta', 'female', 'old', 'german', 'deep', 'Deep and grand'),
    voice('Tale Teller', 'neutral', 'middle_aged', 'british', 'calm', 'Narrator', { useCase: 'narrative_story' }),
  ]
  const from = (vs: ElVoice[]) => ({ searchLibrary: async () => vs, listVoices: async () => [] })
  const saying = (p: Play, t: string): Play => ({ ...p, scenes: p.scenes.map(s => ({ ...s, items: s.items.map(i => (i.kind === 'line' ? { ...i, segs: [{ k: 'say' as const, t }] } : i)) })) })
  const cast = async (p: Play) => Object.fromEntries(Object.entries((await castPlay(p, from(men))).characters).map(([k, v]) => [k, v.name]))

  it('gives someone with no description a plain voice from the right side of the ocean', async () => {
    const p = makePlay([person('Tibbs', 'male', 'middle', [])], [['Tibbs']])
    expect(await cast(saying(p, 'My neighbour took a fortnight over the colour, bloody man.'))).toEqual({ Tibbs: 'Plain Pete' })
    expect(await cast(saying(p, 'My neighbor paid ten dollars for that color, mom.'))).toEqual({ Tibbs: 'Cabbie Cal' })
  })
  it('one foreigner does not make the whole play foreign', async () => {
    const p = saying(makePlay([person('Baroness', 'female', 'old', ['grand'], 'German'), person('Nan', 'female', 'middle', ['loud']), person('Tibbs', 'male', 'middle', [])], [['Baroness', 'Baroness', 'Nan', 'Tibbs']]), 'Mum, the lorry took the biscuits.')
    expect(await cast(p)).toEqual({ Baroness: 'Greta', Nan: 'Hearty Holly', Tibbs: 'Plain Pete' })
  })
  it('a small part gets the voice that is made for it, even when the lead chose first', async () => {
    const p = saying(makePlay([person('Lead', 'female', 'middle', []), person('Landlady', 'female', 'middle', ['big-hearted', 'loud'])], [['Lead', 'Lead', 'Lead', 'Landlady']]), 'The colour of the lorry was grey.')
    expect(await cast(p)).toEqual({ Lead: 'Cool Claire', Landlady: 'Hearty Holly' })
  })
  it('a Scot is not played by a Welshwoman while a Scottish voice is free', async () => {
    expect(await cast(makePlay([person('Trader', 'female', 'middle', [], 'Scottish')], [['Trader']]))).toEqual({ Trader: 'Moira' })
  })
})

it.each([['New England', 'american'], ['American (New England)', 'american'], ['Italian-American', 'american'], ['West Indian', 'jamaican'], ['Indiana', 'american'], ['Indian', 'indian'], ['English', 'british'], ['Latin American', 'mexican']])('%s asks for a voice that is %s', (words, ask) => {
  expect(JSON.stringify(readAccent(words)).toLowerCase()).toContain(ask)
})
