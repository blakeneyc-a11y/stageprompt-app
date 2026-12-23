/** Chooses a voice for every character from what the script says about them. */
import type { Age, CastVoice, Character, Gender, Play, VoiceBrief } from '../core/types'
import { isLine, spoken } from '../core/types'
import { VoiceError, type ElVoice, type LibraryQuery, type VoiceClient } from './elevenlabs'
import { LIKE } from './manner'

type Library = Pick<VoiceClient, 'searchLibrary' | 'listVoices'>

export type CastProgress = { done: number; total: number; name: string }
export type CastResult = {
  /** Character id → voice. Every character is in here. */
  characters: Record<string, CastVoice>
  narrator: CastVoice
  from: 'library' | 'fallback'
  /** Why the Voice Library couldn't be used, when it couldn't. */
  problem?: VoiceError
}

export const applyCast = (play: Play, r: CastResult): Play => ({
  ...play,
  characters: play.characters.map(c => ({ ...c, voice: r.characters[c.id] ?? c.voice })),
  narrator: { ...play.narrator, voice: r.narrator },
})

// ---------------------------------------------------------------- reading what a voice is like

const CHILD = /\b(child|childlike|kid|toddler|pre-?teen|(little|young|small) (girl|boy)|school ?(girl|boy)|(\d|1[0-2]|five|six|seven|eight|nine|ten|eleven|twelve)[- ]years?[- ]old)\b/
/** "Perfect for kid shows" describes the audience, not the speaker. */
const AUDIENCE = /\b(for|to|with|engage|entertain|teach)\s+(a |your |young |little )*(child|children|kid|kids)\b(?! (character|role|part|voice))|\b(child|kid)[- ](friendly|care|like wonder|shows?|content|stories|books?)\b|\binner child\b/g

const about = (v: ElVoice) => [v.name, v.descriptive, v.description, v.useCase].filter(Boolean).join('. ').toLowerCase().replace(/_/g, ' ')
export const readsAsChild = (v: ElVoice) => CHILD.test(about(v).replace(AUDIENCE, ' '))

const ageOf = (v: ElVoice): Age | undefined =>
  readsAsChild(v) ? 'child'
  : !v.age ? undefined
  : /young/.test(v.age) ? 'young'
  : /middle/.test(v.age) ? 'middle'
  : /old|senior|elder/.test(v.age) ? 'old' : undefined

/** name, what a script might call it, what to ask the library for, and the wider family it belongs to. */
const ACCENTS: [name: string, words: RegExp, ask: string[], family: string][] = [
  ['us southern', /southern(?! (irish|england|english))|texa[ns]|appalach|alabama|mississippi|louisiana|kentucky|deep south/, ['us southern', 'american'], 'north american'],
  // Ahead of the places inside them: New England, Italian-American, West Indian.
  ['american', /[- ]americans?\b(?<!(?:latin|south|central)[- ]americans?)|new england|massachusetts|indiana\b/, ['american'], 'north american'],
  ['caribbean', /west ind/, ['jamaican'], 'caribbean'],
  ['quebecois', /qu[eé]b|french[- ]canadian|acadian/, ['french', 'canadian'], 'french'],
  ['canadian', /canad|newfoundland|ontario|maritime|vancouver|toronto/, ['canadian', 'american'], 'north american'],
  ['british', /brit|english|england|london|cockney|\brp\b|received pron|yorkshire|lancash|manc|liverp|scouse|geordie|brummie|birmingham|midlands|west country|cornish|northern(?! ir)|estuary|\buk\b/, ['british'], 'british isles'],
  ['northern irish', /northern ir|belfast|ulster/, ['northern irish', 'irish'], 'british isles'],
  ['irish', /irish|ireland|dublin|cork\b/, ['irish'], 'british isles'],
  ['scottish', /scot|glasgow|edinburgh/, ['scottish'], 'british isles'],
  ['welsh', /welsh|wales/, ['welsh', 'british'], 'british isles'],
  ['australian', /austral|aussie/, ['australian'], 'antipodean'],
  ['new zealand', /new zealand|kiwi/, ['new zealand', 'australian'], 'antipodean'],
  ['south african', /south afric|afrikaans/, ['south african'], 'african'],
  ['african', /niger|kenya|ghana|african(?! americ)/, ['nigerian', 'african'], 'african'],
  ['indian', /india|pakist|bengal|punjab|south asian/, ['indian'], 'south asian'],
  ['caribbean', /jamaic|caribb|trinidad|haiti|barbad/, ['jamaican'], 'caribbean'],
  ['polish', /pol(ish|and)/, ['polish'], 'eastern european'],
  ['russian', /russia|soviet|ukrain/, ['russian'], 'eastern european'],
  ['eastern european', /eastern europ|czech|hungar|romania|slav|croat|serb|bulgar|yiddish|slovak/, ['eastern european', 'polish', 'russian'], 'eastern european'],
  ['german', /german|austria|swiss|vienn/, ['german'], 'germanic'],
  ['dutch', /dutch|netherl|flemish/, ['dutch'], 'germanic'],
  ['scandinavian', /swed|norw|danish|denmark|scandi|nordic|finn/, ['swedish', 'norwegian', 'danish'], 'germanic'],
  ['french', /french|france|paris/, ['french'], 'french'],
  ['italian', /ital|sicil|rome\b/, ['italian'], 'mediterranean'],
  ['spanish', /spanish|spain|castil/, ['spanish'], 'hispanic'],
  ['portuguese', /portug|brazil/, ['portuguese', 'brazilian'], 'hispanic'],
  ['mexican', /mexic|latin|hispanic|cuban|puerto|colombia|argentin/, ['mexican', 'latin american'], 'hispanic'],
  ['greek', /greek|greece/, ['greek'], 'mediterranean'],
  ['chinese', /chin(a|ese)|mandarin|cantonese/, ['chinese'], 'east asian'],
  ['japanese', /japan/, ['japanese'], 'east asian'],
  ['korean', /korea/, ['korean'], 'east asian'],
  ['arabic', /arab|egypt|leban|syria|middle eastern|persian|iran|turk/, ['arabic'], 'middle eastern'],
  ['american', /americ|\bu\.?s\.?a?\b|new york|brooklyn|bronx|boston|midwest|californ|chicago|new england|transatlantic|standard|neutral/, ['american'], 'north american'],
]
type Accent = { name: string; ask: string[]; family: string }
export function readAccent(s?: string): Accent | undefined {
  const t = s?.trim().toLowerCase().replace(/[-_]/g, ' ')
  if (!t) return
  const hit = ACCENTS.find(a => a[1].test(t))
  return hit ? { name: hit[0], ask: hit[2], family: hit[3] } : { name: t, ask: [t], family: t }
}

const PLAIN = /natural|neutral|casual|professional|warm|calm|pleasant|confident|clear|crisp|friendly|conversational/
const COLOURED = /gruff|rasp|gravel|husk|hoarse|boom|feisty|fierce|intense|quirky/
/** A turn: right when the script asks for it, wrong otherwise. */
const MARKED = new Set('cockney yorkshire scouse geordie brummie hillbilly redneck comic comedic drunk drunken cackling villain villainous evil demon demonic monster witch crone goblin ogre troll pirate robot robotic alien cartoon cartoonish exaggerated wheedling sultry seductive noir sinister menacing brooding trailer santa cowboy rancher wizard zombie giant squeaky nasal auctioneer flirtatious whispery asmr'.split(' '))
const CLASH: [string, string][] = [
  ['soft', 'harsh'], ['soft', 'bright'], ['soft', 'intense'], ['weary', 'bright'], ['sad', 'bright'],
  ['warm', 'sinister'], ['warm', 'stern'], ['shy', 'confident'], ['shy', 'stern'], ['deep', 'bright'],
  ['casual', 'bright'], ['casual', 'intense'], ['posh', 'casual'], ['stern', 'soft'], ['stern', 'weary'],
]
const words = (s: string) => new Set(s.toLowerCase().match(/[a-zà-ÿ]+(-[a-zà-ÿ]+)*/g)?.flatMap(w => [w, ...w.split('-')]) ?? [])
const sameWord = (a: string, b: string) => a === b || (a.length > 4 && b.length > 4 && a.slice(0, 5) === b.slice(0, 5))
const holds = (hay: Set<string>, w: string) => hay.has(w) || [...hay].some(h => sameWord(h, w))
const rowsOf = (w: string) => LIKE.filter(row => row.some(r => sameWord(r, w)))

function matchTraits(traits: string[], v: ElVoice) {
  const hay = words(about(v))
  const heard: string[] = []
  let score = 0
  for (const t of traits) {
    const ws = [...words(t)]
    if (ws.some(w => holds(hay, w))) { score += 12; heard.push(t.toLowerCase()); continue }
    const near = ws.flatMap(rowsOf).flat().find(w => holds(hay, w))
    if (near) { score += 7; heard.push(near); continue }
    const against = ws.flatMap(rowsOf).some(row => CLASH.some(([a, b]) =>
      (row[0] === a && holds(hay, b)) || (row[0] === b && holds(hay, a))))
    if (against) score -= 6
  }
  return { score: Math.max(-12, Math.min(score, 36)), heard }
}

const speaksEnglish = (v: ElVoice) =>
  !v.language || /^en(g|glish|-|_|$)/.test(v.language) || !!v.alsoSpeaks?.some(l => /^en/.test(l))

/** Voices the app won't pick by itself: they vanish, cost more, refuse lines or aren't in English. */
const castable = (v: ElVoice) =>
  !!v.voiceId && v.category !== 'premade' && v.category !== 'famous' && !v.mine &&
  !((v.rate ?? 1) > 1) && !v.customPrice && !v.liveModerated && speaksEnglish(v)

/** Standing in for one another jars less than a foreign accent would. */
const NATIVE = new Set(['north american', 'british isles', 'antipodean'])

const PERFORMS = /\b(actor|actress|acting|theat(re|er)|stage|expressive|emotive|emotional range|versatile|dramatic|audio drama)\b/
const READS = /\b(news(reader|caster)?|anchor|announcer|presenter|corporate|e-?learning|explainer|voicemail|ivr)\b/

type Role = 'part' | 'narrator'

/** Whether the script asks for somewhere smaller than the library's own label. */
const local = (said: string, a: Accent) => said.trim().toLowerCase() !== a.name && a.name !== said.trim().toLowerCase().replace(/^us /, '')

/** How well a voice fits a brief; null when it can't play the part at all. */
export function score(v: ElVoice, b: VoiceBrief, role: Role = 'part', house?: Accent): number | null {
  const child = readsAsChild(v)
  if (b.gender !== 'neutral') {
    // Boys are often voiced by women, so for a boy the word "boy" outranks the gender label.
    const boy = b.age === 'child' && b.gender === 'male' && child && /\bboy\b/.test(about(v))
    if (v.gender !== b.gender && !boy) return null
  }
  let s = b.gender === 'neutral' && v.gender === 'neutral' ? 2 : 0

  const age = ageOf(v)
  if (b.age === 'child') s += child ? 45 : age === 'young' ? 5 : -45
  else if (child) s -= 60
  else if (age === b.age) s += 30
  else if (!age) s -= 5
  else s += Math.abs(['young', 'middle', 'old'].indexOf(age) - ['young', 'middle', 'old'].indexOf(b.age)) === 1 ? 4 : -30

  const want = readAccent(b.accent), has = readAccent(v.accent)
  if (want) {
    // A Canadian and an American can cover for each other. A Scot and a Welshwoman can't.
    const [same, cousin] = want.family === 'north american' ? [30, 18] : want.family === 'british isles' ? [40, 0] : [32, 6]
    s += !has ? 0 : has.name === want.name ? same : has.family === want.family ? (has.name === 'us southern' ? 0 : cousin) : NATIVE.has(has.family) && NATIVE.has(want.family) ? -8 : -18
    // "Yorkshire" and "Cockney" are both filed under British, but not by anyone's ear.
    if (has && b.accent && local(b.accent, want) && about(v).includes(b.accent.toLowerCase())) s += 12
  } else if (has) {
    // Nobody is said to come from elsewhere, so they should sound as if they live in the same play.
    s += house && has.name === house.name ? 14
      : has.name === 'us southern' ? -8
      : house && has.family === house.family ? 0
      : ['north american', 'british isles'].includes(has.family) ? (house ? -4 : 2) : -12
  }

  const manner = matchTraits(b.traits, v)
  s += manner.score
  if (!manner.heard.length) s += PLAIN.test(v.descriptive ?? '') ? 4 : COLOURED.test(v.descriptive ?? '') ? -6 : 0
  // A part the script says little about should get a plain voice, not somebody's party piece.
  const asked = words([...b.traits, b.accent ?? '', b.evidence ?? ''].join(' '))
  s -= Math.min(16, [...words(about(v))].filter(w => MARKED.has(w) && !holds(asked, w)).length * 8)

  const use = (v.useCase ?? '').replace(/_/g, ' ')
  if (role === 'narrator') s += /narrat|story/.test(use) ? 15 : /informative|educat/.test(use) ? 5 : /character/.test(use) ? -4 : 0
  // An actor's voice over a reader's: narration and news voices stay even and measured whatever the note says.
  else {
    s += /character|animation/.test(use) ? 12 : /conversation|entertain/.test(use) ? 10 : /informative|educat|news/.test(use) ? -4 : 0
    if (PERFORMS.test(about(v))) s += 3
    if (READS.test(about(v))) s -= 4
  }
  if (b.age !== 'child' && about(v).search(AUDIENCE) >= 0) s -= 8
  if (/advert|social|\bads?\b/.test(use)) s -= 8

  if (v.category === 'professional' || v.category === 'high_quality') s += 3
  if (v.source === 'account') s += 2
  // The built-in list is described from memory, so a voice the library vouches for wins a near tie.
  else if (!v.ownerId) s -= 6
  return s + Math.min(6, Math.log10((v.uses ?? 0) + 1) * 0.75)
}

// ---------------------------------------------------------------- keeping voices apart

const firstName = (v: ElVoice) => v.name.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean)[0] ?? ''

/** 0 clearly different, 1 hard to tell apart. */
export function alike(a: ElVoice, b: ElVoice): number {
  if (a.voiceId === b.voiceId) return 1
  if (a.gender !== b.gender) return 0
  // One actor often lists several styles of the same voice: "Mara - calm", "Mara - angry".
  if (a.ownerId && a.ownerId === b.ownerId && firstName(a) === firstName(b)) return 1
  const age = ageOf(a) === ageOf(b), accent = readAccent(a.accent)?.name === readAccent(b.accent)?.name
  const kind = !!a.descriptive && a.descriptive === b.descriptive
  return age && accent && kind ? 0.8 : age && accent ? 0.15 : kind && (age || accent) ? 0.25 : 0
}

type Taken = { voice: ElVoice; scenes: Set<string> | 'all' }
const meet = (a: Taken['scenes'], b: Taken['scenes']) => a === 'all' || b === 'all' || [...a].some(x => b.has(x))

function pick(pool: ElVoice[], b: VoiceBrief, scenes: Taken['scenes'], taken: Taken[], role: Role, house?: Accent): ElVoice | undefined {
  let best: ElVoice | undefined, bestScore = -Infinity, reuse: ElVoice | undefined, reuseScore = -Infinity
  for (const v of pool) {
    const fit = score(v, b, role, house)
    if (fit === null) continue
    let s = fit, twin = false, worst = 0
    for (const t of taken) {
      const near = alike(v, t.voice), together = meet(scenes, t.scenes)
      if (near === 1) { twin = true; s -= together ? 200 : 20 } else worst = Math.max(worst, near * (together ? 40 : 14))
    }
    // Measured against the closest voice only: in a big cast of one country everybody is a little like everybody.
    s -= worst
    if (twin) { if (s > reuseScore) { reuse = v; reuseScore = s } }
    else if (s > bestScore) { best = v; bestScore = s }
  }
  // Only a cast larger than the pool of voices ever shares one, and then between people who don't meet.
  return best ?? reuse
}

// ---------------------------------------------------------------- the short list that is always there

const inf = (voiceId: string, name: string, gender: Gender, age: string, accent: string, descriptive: string, useCase: string, description: string): ElVoice =>
  ({ voiceId, name, gender, age, accent, descriptive, useCase, description, language: 'en', category: 'professional', source: 'library' })

/** ElevenLabs' own long-lived library voices. The old "default" ones expire on 31 December 2026. */
export const INFINITY: ElVoice[] = [
  inf('gOupLcAkjEnguROwi4oS', 'Darian', 'male', 'middle_aged', 'american', 'warm', 'conversational', 'Warm, grounded'),
  inf('OZ0L6eISlOejga3XjDFt', 'Talia', 'female', 'middle_aged', 'american', 'soft', 'conversational', 'Warm, soft'),
  inf('WQP7cQUF5aAS6Axh5yaa', 'Elara', 'female', 'middle_aged', 'british', 'crisp', 'narrative_story', 'Crisp narrator'),
  inf('jSuBIjxMKhqIfb0wCK1F', 'Baxter', 'male', 'middle_aged', 'australian', 'dry', 'conversational', 'Dry, calm'),
  inf('6WwXjDDEMyNmFG95zycZ', 'Eldrin', 'male', 'middle_aged', 'british', 'crisp', 'narrative_story', 'Crisp baritone'),
  inf('fs2OqxduwXgp9foh2xjK', 'Callum', 'male', 'middle_aged', 'american', 'husky', 'characters', 'Husky trickster'),
  inf('dvbL7qkNGZY1IqPGZAjM', 'Elowen', 'female', 'young', 'american', 'upbeat', 'narrative_story', 'Upbeat, modern'),
  inf('10NkTYmU7tSz3Kkl3Lex', 'Kaelen', 'male', 'middle_aged', 'american', 'fierce', 'characters', 'Warrior, intense'),
  inf('ktkP7Nsj67dw2zcplQYt', 'Lawrence', 'male', 'young', 'american', 'bright', 'conversational', 'Bright'),
  inf('BFd5oBc2DDna33pSi4Gf', 'Alicia', 'female', 'middle_aged', 'american', 'polished', 'informative_educational', 'Polished anchor'),
  inf('QtY3JBOUKEB5xzrRfOKc', 'Maisie', 'female', 'young', 'american', 'casual', 'conversational', 'Friendly, casual'),
  inf('7QN34D2r3hCNwbOYIeK0', 'Warren', 'male', 'young', 'american', 'cool', 'conversational', 'Cool, relaxed'),
  inf('g7LVvkPWALzPxOQbF6OE', 'Jade', 'female', 'young', 'american', 'bright', 'conversational', 'Upbeat'),
  inf('l7kNoIfnJKPg7779LI2t', 'Eddie', 'male', 'young', 'american', 'natural', 'conversational', 'Natural'),
  inf('AaOhDHYJ1XLZk74lXhdE', 'Caleb', 'male', 'middle_aged', 'american', 'calm', 'narrative_story', 'Calm guide'),
  inf('8dEUmyPMdDdK91vboYih', 'Sawyer', 'male', 'middle_aged', 'american', 'deep', 'narrative_story', 'Deep'),
  inf('fnYMz3F5gMEDGMWcH1ex', 'Finley', 'male', 'middle_aged', 'american', 'articulate', 'informative_educational', 'Articulate anchor'),
  inf('22N9cF8z0o7y23njdyaY', 'Florence', 'female', 'old', 'british', 'atmospheric', 'narrative_story', 'Atmospheric, thoughtful'),
  inf('FrS6cKLB1wg4WYgPa9GW', 'Wyatt', 'male', 'old', 'american', 'seasoned', 'narrative_story', 'Seasoned, older'),
]
const isInfinity = new Set(INFINITY.map(v => v.voiceId))

// ---------------------------------------------------------------- saying why

const PERSON: Record<Age, Record<Gender, string>> = {
  child: { female: 'young girl', male: 'young boy', neutral: 'child' },
  young: { female: 'young woman', male: 'young man', neutral: 'young voice' },
  middle: { female: 'middle-aged woman', male: 'middle-aged man', neutral: 'adult voice' },
  old: { female: 'older woman', male: 'older man', neutral: 'older voice' },
}
const cap = (s: string) => s.replace(/(^|\s)[a-z]/g, x => x.toUpperCase()).replace(/^Us /, 'US ')

function reasonFor(v: ElVoice, b: VoiceBrief): string {
  const gender: Gender = readsAsChild(v) && b.age === 'child' ? b.gender : v.gender === 'female' || v.gender === 'male' ? v.gender : 'neutral'
  const has = readAccent(v.accent), want = readAccent(b.accent)
  const accent = has ? cap(has.name) + ' ' : ''
  const who = accent + PERSON[ageOf(v) ?? 'middle'][gender]
  const { heard } = matchTraits(b.traits, v)
  const manner = [...new Set(heard)].slice(0, 2).join(' and ') || (v.descriptive ?? '').replace(/_/g, ' ')
  let s = `${who[0].toUpperCase()}${who.slice(1)}${manner ? `, ${manner}` : ''}`
  if (b.age === 'child' && !readsAsChild(v)) s += '. The closest found to a child'
  else if (want && has?.name !== want.name) s += `. No ${cap(want.name)} voice fitted better`
  return s + '.'
}

const toCast = (v: ElVoice, b?: VoiceBrief): CastVoice => {
  const labels = Object.fromEntries(Object.entries({
    gender: v.gender, age: v.age?.replace(/_/g, ' '), accent: v.accent,
    descriptive: v.descriptive?.replace(/_/g, ' '), use_case: v.useCase?.replace(/_/g, ' '),
  }).filter((e): e is [string, string] => !!e[1]))
  return {
    provider: 'elevenlabs', voiceId: v.voiceId, name: v.name,
    ...(v.ownerId && { ownerId: v.ownerId }), ...(v.previewUrl && { previewUrl: v.previewUrl }),
    labels, ...(b && { reason: reasonFor(v, b) }),
  }
}
const fromCast = (c: CastVoice): ElVoice => ({
  voiceId: c.voiceId, name: c.name, ownerId: c.ownerId, previewUrl: c.previewUrl, source: 'library',
  gender: c.labels?.gender, age: c.labels?.age, accent: c.labels?.accent, descriptive: c.labels?.descriptive, useCase: c.labels?.use_case,
})

// ---------------------------------------------------------------- finding candidates

function queriesFor(b: VoiceBrief, role: Role, house?: Accent): LibraryQuery[] {
  const base: LibraryQuery = { language: 'en', sort: 'cloned_by_count', ...(b.gender !== 'neutral' && { gender: b.gender }) }
  const want = readAccent(b.accent)
  if (b.age === 'child') {
    const terms = b.gender === 'male' ? ['little boy', 'boy', 'child', 'kid'] : b.gender === 'female' ? ['little girl', 'girl', 'child', 'kid'] : ['child', 'kid', 'little girl', 'little boy']
    return [
      // The boy searches leave gender open: see `score`.
      ...terms.map(search => ({ ...base, ...(b.gender === 'male' && { gender: undefined }), search })),
      { ...base, age: 'young', useCases: ['characters_animation'] },
      ...(want ? [{ ...base, age: 'young', accent: want.ask[0] }] : []),
    ]
  }
  const age = { young: 'young', middle: 'middle_aged', old: 'old' }[b.age]
  const q: LibraryQuery[] = []
  if (want) {
    for (const accent of want.ask) q.push({ ...base, age, accent })
    q.push({ ...base, accent: want.ask[0] }, { ...base, search: local(b.accent!, want) ? b.accent! : `${want.name} accent` })
  } else if (house) q.push({ ...base, age, accent: house.ask[0] })
  q.push({ ...base, age, useCases: [role === 'narrator' ? 'narrative_story' : 'characters_animation'] }, { ...base, age })
  for (const t of b.traits.slice(0, 2)) q.push({ ...base, age, search: t })
  return q
}

async function eachLimit<T>(xs: T[], n: number, job: (x: T) => Promise<void>) {
  const rest = [...xs]
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (rest.length) await job(rest.shift()!) }))
}

/** Runs every search it can. Throws only when none of them worked. */
async function gather(client: Library, queries: LibraryQuery[], onDone?: () => void): Promise<ElVoice[]> {
  const found = new Map<string, ElVoice>()
  let worked = 0, dropped = 0, problem: unknown
  const uniq = [...new Map(queries.map(q => [JSON.stringify(q), q])).values()]
  await eachLimit(uniq, 4, async q => {
    // These won't get better by asking again.
    if (problem instanceof VoiceError && ['bad-key', 'no-permission', 'needs-paid-plan'].includes(problem.kind)) return
    // Each has had its second try. With no signal to speak of, the rest would hold everybody up for a minute apiece.
    if (dropped > 1) return
    try { for (const v of await client.searchLibrary(q)) if (!found.has(v.voiceId)) found.set(v.voiceId, v); worked++ } catch (e) { problem = e; if (e instanceof VoiceError && e.kind === 'network') dropped++ }
    onDone?.()
  })
  // A few answers are too thin a choice to cast a play from.
  if (problem && (!worked || (dropped > 1 && worked < uniq.length / 2))) throw problem
  return [...found.values()]
}

// ---------------------------------------------------------------- casting

function measure(play: Play) {
  const size = new Map<string, number>(), scenes = new Map<string, Set<string>>()
  for (const sc of play.scenes) for (const it of sc.items) if (isLine(it)) for (const id of it.who) {
    size.set(id, (size.get(id) ?? 0) + spoken(it).split(' ').length)
    scenes.set(id, (scenes.get(id) ?? new Set()).add(sc.id))
  }
  const count = new Map<string, number>()
  for (const c of play.characters) { const a = readAccent(c.brief.accent); if (a) count.set(a.name, (count.get(a.name) ?? 0) + (size.get(c.id) ?? 1)) }
  // One German in a play makes a German, not a German play.
  const all = [...size.values()].reduce((a, b) => a + b, 0)
  const common = [...count].sort((a, b) => b[1] - a[1]).find(([name, n]) => (n >= all * 0.4 && HOME[readAccent(name)!.family]) || (n >= all * 0.25 && play.characters.filter(c => readAccent(c.brief.accent)?.name === name).length > 1))?.[0]
  // An Alabama waitress puts the diner in America, though not everyone in it need drawl.
  const nearby = [...count].sort((a, b) => b[1] - a[1]).map(([name]) => HOME[readAccent(name)!.family]).find(Boolean)
  return { size, scenes, house: readAccent(common ?? play.narrator.brief.accent ?? spelling(play) ?? nearby) }
}

const HOME: Record<string, string> = { 'north american': 'american', 'british isles': 'british', antipodean: 'australian' }
const BRITISH = /\b(?:colour\w*|(?:hon|fav|neighb|behavi|hum|lab)our\w*|\w{3,}ised?|grey|theatre|centre|mum|bloody|whilst|fortnight|quid|shillings?|sixpence|cheque|pyjamas|arse|bloke|bugger|flat|lorry|biscuits?|pavement|london|shropshire|cockney|thou|thee|thy|hath|doth|'tis|'twas|shan't|my lord|m'lord)\b/g
const AMERICAN = /\b(?:color\w*|(?:hon|fav|neighb|behavi|hum|lab)or(?:s|ed|ing|able|ite|hood)?|\w{3,}[^s]ized?|gray|mom|mommy|gotten|sidewalk|dollars?|bucks|y'all|ma'am|apartment|diner|new york|chicago|texas|faucet|flashlight|truck|closet|candy|gonna|ain't)\b/g
/** Which side of the Atlantic the words come from, when nobody says. Early modern English counts as British. */
function spelling(play: Play): string | undefined {
  const text = play.scenes.flatMap(s => s.items).map(i => (isLine(i) ? spoken(i) : i.text)).join(' ').toLowerCase().replace(/’/g, "'")
  const b = text.match(BRITISH)?.length ?? 0, a = text.match(AMERICAN)?.length ?? 0
  return b >= 3 && b > a * 2 ? 'british' : a >= 3 && a > b * 2 ? 'american' : undefined
}

function assign(play: Play, pool: ElVoice[], onEach?: (c: Character) => void): Pick<CastResult, 'characters' | 'narrator'> {
  const { size, scenes, house: known } = measure(play)
  let house = known
  const characters: Record<string, CastVoice> = {}
  const taken: Taken[] = []
  const where = (c: Character) => scenes.get(c.id) ?? new Set<string>()
  // Everyone who has a voice keeps it: lines may have been recorded in it. To be cast again they come here without one.
  for (const c of play.characters) if (c.voice) { characters[c.id] = c.voice; taken.push({ voice: fromCast(c.voice), scenes: where(c) }) }
  const own = play.narrator.voice
  if (own) taken.push({ voice: fromCast(own), scenes: 'all' })

  const order = play.characters.filter(c => !characters[c.id]).sort((a, b) => (size.get(b.id) ?? 0) - (size.get(a.id) ?? 0))
  const choose = (b: VoiceBrief, at: Taken['scenes'], role: Role): CastVoice => {
    const v = pick(pool, b, at, taken, role, house) ?? INFINITY[0]
    // With nothing else to go on, everyone sounds as if they live near the first person cast.
    const own = readAccent(v.accent)
    if (!house && !b.accent && own && HOME[own.family]) house = readAccent(HOME[own.family])
    taken.push({ voice: v, scenes: at })
    return toCast(v, b)
  }
  const cast = new Map<string, ElVoice>()
  for (const c of order) { characters[c.id] = choose(c.brief, where(c), 'part'); cast.set(c.id, taken.at(-1)!.voice); onEach?.(c) }
  trade(order, cast, (c, v) => score(v, c.brief, 'part', house), size)
  for (const c of order) characters[c.id] = toCast(cast.get(c.id)!, c.brief)
  return { characters, narrator: own ?? choose(play.narrator.brief, 'all', 'narrator') }
}

/** The lead chose first and may have taken what suited a smaller part far better. Two people swap when the play gains by it. */
function trade(people: Character[], cast: Map<string, ElVoice>, fit: (c: Character, v: ElVoice) => number | null, size: Map<string, number>) {
  const weight = (c: Character) => 1 + Math.log10(1 + (size.get(c.id) ?? 0))
  const shared = (v: ElVoice) => [...cast.values()].filter(x => x.voiceId === v.voiceId).length > 1
  for (let round = 0, moved = true; moved && round < 4; round++) {
    moved = false
    people.forEach((a, i) => people.slice(i + 1).forEach(b => {
      const va = cast.get(a.id)!, vb = cast.get(b.id)!
      if (shared(va) || shared(vb)) return
      const now = [fit(a, va), fit(b, vb)], then = [fit(a, vb), fit(b, va)]
      if (then[0] === null || then[1] === null) return
      const gain = (then[0] - (now[0] ?? 0)) * weight(a) + (then[1] - (now[1] ?? 0)) * weight(b)
      if (gain > 6) { cast.set(a.id, vb); cast.set(b.id, va); moved = true }
    }))
  }
}

/** Casting with the built-in short list only: no search needed. */
export const fallbackCast = (play: Play, problem?: VoiceError): CastResult => ({ ...assign(play, INFINITY), from: 'fallback', problem })

/**
 * Casts every character who has no voice yet, and the narrator. Never throws for a service
 * problem: it falls back to the short list and says why in `problem`.
 */
export async function castPlay(play: Play, client: Library, onProgress?: (p: CastProgress) => void): Promise<CastResult> {
  const { house } = measure(play)
  const open = play.characters.filter(c => !c.voice)
  const needNarrator = !play.narrator.voice
  const total = open.length + 1
  const queries = [
    ...open.flatMap(c => queriesFor(c.brief, 'part', house)),
    ...(needNarrator ? queriesFor(play.narrator.brief, 'narrator', house) : []),
  ]
  onProgress?.({ done: 0, total, name: 'Searching the Voice Library' })
  try {
    if (!queries.length) return { ...assign(play, INFINITY), from: 'library' }
    const found = (await gather(client, queries)).filter(castable)
    const known = new Set(found.map(v => v.voiceId))
    const pool = [...found, ...INFINITY.filter(v => !known.has(v.voiceId))]
    let done = 0
    const cast = assign(play, pool, c => onProgress?.({ done: ++done, total, name: c.name }))
    onProgress?.({ done: total, total, name: 'Narrator' })
    return { ...cast, from: found.length ? 'library' : 'fallback' }
  } catch (e) {
    if (!(e instanceof VoiceError)) throw e
    onProgress?.({ done: total, total, name: 'Narrator' })
    return fallbackCast(play, e)
  }
}

/**
 * About a dozen ranked options for the picker. With `query`, a free search of the library and the
 * account, best fits first but nobody ruled out. Throws VoiceError when the library can't be reached.
 */
export async function candidates(
  brief: VoiceBrief, client: Library,
  { exclude = [], query, limit = 12, role = 'part' }: { exclude?: string[]; query?: string; limit?: number; role?: Role } = {},
): Promise<CastVoice[]> {
  const q = query?.trim()
  const out = new Set(exclude)
  // The account's own voices are a bonus: a key that can't list them still searches the library.
  const mine = await client.listVoices().catch(() => [] as ElVoice[])
  const usable = (v: ElVoice) => !out.has(v.voiceId) && v.category !== 'premade' && v.category !== 'famous' && speaksEnglish(v)
  const once = (vs: ElVoice[]) => [...new Map(vs.map(v => [v.voiceId, v])).values()]

  if (q) {
    const found = await gather(client, [{ search: q, language: 'en' }])
    const terms = [...words(q)]
    const own = mine.filter(v => { const hay = words([about(v), v.accent, v.gender, v.age].join(' ')); return terms.every(t => holds(hay, t)) })
    return once([...own, ...found]).filter(usable)
      .map((v, i) => {
        const named = v.name.toLowerCase().includes(q.toLowerCase()) ? 40 : 0
        return { v, s: (score(v, brief, role) ?? -20) + named - i * 0.2 }
      })
      .sort((a, b) => b.s - a.s).slice(0, limit).map(x => toCast(x.v))
  }

  const found = await gather(client, queriesFor(brief, role))
  const ranked = once([...mine.filter(v => v.mine || castable(v)), ...found.filter(castable), ...INFINITY]).filter(usable)
    .flatMap(v => { const s = score(v, brief, role); return s === null ? [] : [{ v, s }] })
    .sort((a, b) => b.s - a.s)
  // Someone browsing wants a real choice, so near-twins of what is already listed go to the back.
  const front: ElVoice[] = [], back: ElVoice[] = []
  for (const { v } of ranked) (front.some(f => alike(f, v) >= 1 || front.filter(g => alike(g, v) >= 0.8).length >= 3) ? back : front).push(v)
  return [...front, ...back].slice(0, limit).map(v => toCast(v, brief))
}

export const isFallbackVoice = (id: string) => isInfinity.has(id)
