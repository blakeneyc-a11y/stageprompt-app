/** Checks a play file from outside. Nothing gets through that is not listed here. */
import type { Attempt, Bio, CastVoice, Character, DirectorNote, Item, LineProgress, Play, Scene, Seg, Settings, VoiceBrief } from '../core/types'
import { homeless, PACES } from '../core/types'

/** What the clips in a file were made with. Clips are only found again under the same settings. */
export type MadeWith = Pick<Settings, 'voiceModel' | 'acting' | 'readDirections'>
export type PlayFile = {
  format: 'offbook-play'; version: 1; play: Play; progress: LineProgress[]
  /** Only in a copy made for the rest of the cast. */
  madeWith?: MadeWith
}

export class PlayFileError extends Error { name = 'PlayFileError' }
const bad = (why: string): never => { throw new PlayFileError(why) }
const damaged = (where: string) => bad(`This play file is damaged: ${where}.`)

const LIMIT = { characters: 500, scenes: 1000, items: 50_000, segs: 500, attempts: 200 }
type Obj = Record<string, unknown>

const obj = (v: unknown, where: string): Obj => v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : damaged(`${where} is missing or in the wrong form`)
const list = (v: unknown, max: number, where: string): unknown[] => {
  if (!Array.isArray(v)) return damaged(`${where} should be a list`)
  return v.length > max ? bad(`This play file is too big: it has more than ${max.toLocaleString('en')} ${where}.`) : v
}
const text = (v: unknown, max: number, where: string): string =>
  typeof v !== 'string' ? damaged(`${where} should be text`) : v.length > max ? damaged(`${where} is far too long`) : v
const id = (v: unknown, where: string): string => {
  if (!text(v, 200, where).length) damaged(`${where} is empty`)
  // Ids go into page addresses, and half a surrogate pair would throw there on every visit.
  try { encodeURIComponent(v as string) } catch { damaged(`${where} is garbled`) }
  return v as string
}
const num = (v: unknown, lo: number, hi: number, where: string): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : damaged(`${where} is not a sensible number`)
const oneOf = <T extends string>(v: unknown, ok: readonly T[], where: string): T => ok.includes(v as T) ? v as T : damaged(`${where} is not something this app knows`)
/** Adds a key only when the file has it. */
const maybe = <K extends string, T>(o: Obj, k: K, f: (v: unknown) => T): { [P in K]?: T } => o[k] === undefined || o[k] === null ? {} : { [k]: f(o[k]) } as { [P in K]?: T }
const unique = (ids: string[], what: string) => { if (new Set(ids).size !== ids.length) damaged(`two ${what} share the same id`) }
const FAR = 8.64e15

function brief(v: unknown, where: string): VoiceBrief {
  const b = obj(v, where)
  return {
    gender: oneOf(b.gender, ['female', 'male', 'neutral'], `the gender in ${where}`),
    age: oneOf(b.age, ['child', 'young', 'middle', 'old'], `the age in ${where}`),
    traits: list(b.traits, 30, `traits in ${where}`).map(t => text(typeof t === 'string' ? t.slice(0, 200) : t, 200, `a trait in ${where}`)),
    ...maybe(b, 'accent', x => text(typeof x === 'string' ? x.slice(0, 200) : x, 200, `the accent in ${where}`)),
    ...maybe(b, 'evidence', x => text(x, 5000, `the evidence in ${where}`)),
  }
}

function voice(v: unknown, where: string): CastVoice {
  const c = obj(v, where)
  const url = typeof c.previewUrl === 'string' && c.previewUrl.length < 2000 && /^https:\/\//i.test(c.previewUrl) ? { previewUrl: c.previewUrl } : {}
  return {
    provider: oneOf(c.provider, ['elevenlabs'], `the voice provider in ${where}`),
    voiceId: id(c.voiceId, `the voice id in ${where}`),
    name: text(c.name, 300, `the voice name in ${where}`),
    ...maybe(c, 'ownerId', x => text(x, 300, `the voice owner in ${where}`)),
    ...url,
    ...maybe(c, 'labels', x => Object.fromEntries(Object.entries(obj(x, `the voice labels in ${where}`)).slice(0, 50).filter(([k, t]) => k !== '__proto__' && k.length <= 100 && typeof t === 'string' && t.length <= 500)) as Record<string, string>),
    ...maybe(c, 'reason', x => text(x, 2000, `the voice reason in ${where}`)),
    ...maybe(c, 'chosen', x => x === true),
  }
}

function bio(v: unknown, where: string): Bio {
  const b = obj(v, where), long = (x: unknown) => text(x, 10_000, where)
  return {
    background: long(b.background), wants: long(b.wants), ...maybe(b, 'journey', long),
    others: list(b.others ?? [], LIMIT.characters, `relationships in ${where}`).map(x => { const o = obj(x, where); return { id: id(o.id, where), t: long(o.t) } }),
    ...maybe(b, 'open', x => list(x, 50, `questions in ${where}`).map(long)),
  }
}

/** A director's note is less precious than the script: one that makes no sense is left out. */
function notes(v: unknown, cast: Set<string>, places: Set<string>): DirectorNote[] {
  const seen = new Set<string>()
  return (Array.isArray(v) ? v : []).slice(0, 5000).flatMap((x): DirectorNote[] => {
    const n = (x && typeof x === 'object' ? x : {}) as Obj
    if (typeof n.id !== 'string' || !n.id || n.id.length > 200 || seen.has(n.id) || typeof n.text !== 'string' || !n.text.trim()) return []
    seen.add(n.id)
    const at = (k: 'scene' | 'item') => (typeof n[k] === 'string' && places.has(n[k]) ? { [k]: n[k] } : {})
    const who = Array.isArray(n.who) ? n.who.filter((w): w is string => typeof w === 'string' && cast.has(w)) : []
    return [{ id: n.id, kind: n.kind === 'blocking' || n.kind === 'tech' ? n.kind : 'acting', text: n.text.slice(0, 5000), at: typeof n.at === 'number' && n.at >= 0 && n.at <= FAR ? n.at : 0,
      ...at('scene'), ...at('item'), ...(who.length && { who }), ...(n.private === true && { private: true }), ...(n.done === true && { done: true }), ...(typeof n.changedAt === 'number' && n.changedAt >= 0 && n.changedAt <= FAR && { changedAt: n.changedAt }), ...(n.own === true && { own: true }) }]
  })
}

/** Out of range or nonsense, and they talk at the ordinary speed. */
const pace = (v: unknown) => (typeof v === 'number' && v >= PACES.min && v <= PACES.max ? { pace: v } : {})

function character(v: unknown, i: number): Character {
  const where = `character ${i + 1}`, c = obj(v, where)
  return {
    id: id(c.id, `the id of ${where}`),
    name: text(c.name, 300, `the name of ${where}`),
    ...maybe(c, 'aliases', x => list(x, 100, `aliases for ${where}`).map(a => text(a, 300, `an alias of ${where}`))),
    ...maybe(c, 'description', x => text(x, 10_000, `the description of ${where}`)),
    brief: brief(c.brief, where),
    ...maybe(c, 'voice', x => voice(x, where)),
    ...pace(c.pace),
    colour: Math.floor(num(c.colour, 0, 10_000, `the colour of ${where}`)),
    ...maybe(c, 'look', x => {
      const l = obj(x, `the look of ${where}`), known = <T extends string>(k: string, ok: readonly T[]) => (ok.includes(l[k] as T) ? { [k]: l[k] } : {})
      return { ...known('mouth', ['female', 'male', 'child']), ...known('hair', ['none', 'moustache', 'goatee', 'beard']), ...known('teeth', ['even', 'gap', 'fangs', 'gold']) }
    }),
    ...maybe(c, 'bio', x => bio(x, `the notes on ${where}`)),
    ...maybe(c, 'track', x => text(x, 300, `the actor playing ${where}`)),
  }
}

function item(v: unknown, where: string, cast: Set<string>): Item {
  const o = obj(v, where)
  const rest = { ...maybe(o, 'page', x => num(x, 0, 100_000, `the page number of ${where}`)), ...maybe(o, 'flag', x => text(x, 2000, `the note on ${where}`)), ...(o.cut === true && { cut: true }) }
  if (oneOf(o.kind, ['line', 'dir'], `the kind of ${where}`) === 'dir') return { id: id(o.id, `the id of ${where}`), kind: 'dir', text: text(o.text, 20_000, where), ...rest }
  const who = list(o.who, LIMIT.characters, `speakers in ${where}`).map(w => id(w, `a speaker of ${where}`))
  if (who.some(w => !cast.has(w))) damaged(`${where} is spoken by someone who is not in the cast`)
  return {
    id: id(o.id, `the id of ${where}`), kind: 'line', who: [...new Set(who)],
    segs: list(o.segs, LIMIT.segs, `parts in ${where}`).map((s): Seg => {
      const g = obj(s, `part of ${where}`)
      return { k: oneOf(g.k, ['say', 'dir'], `a part of ${where}`), t: text(g.t, 50_000, `a part of ${where}`) }
    }),
    ...rest,
    ...maybe(o, 'acting', x => text(x, 60_000, `the acting notes of ${where}`)), ...maybe(o, 'take', x => Math.floor(num(x, 0, 10_000, `the take of ${where}`))),
  }
}

export function cleanPlay(v: unknown): Play {
  const p = obj(v, 'the play')
  const characters = list(p.characters, LIMIT.characters, 'characters').map(character)
  unique(characters.map(c => c.id), 'characters')
  const cast = new Set(characters.map(c => c.id))
  let total = 0
  const scenes = list(p.scenes, LIMIT.scenes, 'scenes').map((v, i): Scene => {
    const where = `scene ${i + 1}`, s = obj(v, where)
    const items = list(s.items, LIMIT.items, 'lines')
    if ((total += items.length) > LIMIT.items) bad(`This play file is too big: it has more than ${LIMIT.items.toLocaleString('en')} lines.`)
    return {
      id: id(s.id, `the id of ${where}`),
      ...maybe(s, 'act', x => text(x, 300, `the act of ${where}`)),
      title: text(s.title, 500, `the title of ${where}`),
      ...maybe(s, 'summary', x => text(x, 5000, `the summary of ${where}`)),
      ...maybe(s, 'proposed', x => x === true),
      ...maybe(s, 'views', x => Object.fromEntries(Object.entries(obj(x, `the views of ${where}`)).filter(([k]) => cast.has(k)).map(([k, y]) => {
        const o = obj(y, `a view of ${where}`)
        return [k, { t: text(o.t, 5000, `a view of ${where}`), ...maybe(o, 'want', w => text(w, 2000, `a view of ${where}`)) }]
      }))),
      items: items.map((it, k) => item(it, `line ${k + 1} of ${where}`, cast)),
    }
  })
  homeless(scenes, characters)
  unique(scenes.map(s => s.id), 'scenes')
  unique(scenes.flatMap(s => s.items.map(i => i.id)), 'lines')
  const directed = notes(p.notes, cast, new Set(scenes.flatMap(s => [s.id, ...s.items.map(i => i.id)])))
  const narrator = obj(p.narrator, 'the narrator')
  // One name, not a list, in files made before parts could be doubled.
  const mine = [...new Set([p.me].flat().filter((x): x is string => typeof x === 'string' && cast.has(x)))]
  return {
    id: id(p.id, 'the id of the play'),
    title: text(p.title, 500, 'the title'),
    ...maybe(p, 'author', x => text(x, 500, 'the author')),
    characters: characters.map(c => (c.bio ? { ...c, bio: { ...c.bio, others: c.bio.others.filter(o => cast.has(o.id)) } } : c)), scenes,
    narrator: { brief: brief(narrator.brief, 'the narrator'), ...maybe(narrator, 'voice', x => voice(x, 'the narrator')), ...pace(narrator.pace) },
    ...(mine.length && { me: mine }),
    ...(p.view === 'director' && { view: 'director' as const }),
    ...(directed.length && { notes: directed }),
    ...(Array.isArray(p.binned) && p.binned.length && { binned: p.binned.filter((x): x is string => typeof x === 'string' && x.length <= 200).slice(-1000) }),
    ...(p.madeWith ? made(p.madeWith) : {}), ...(p.received === true && { received: true }), ...maybe(p, 'copyAt', x => num(x, 0, FAR, 'the date of the copy')), ...maybe(p, 'notesAt', x => num(x, 0, FAR, 'the date of the notes')), ...maybe(p, 'scriptAt', x => num(x, 0, FAR, 'the date the script was changed')),
    ...maybe(p, 'source', x => {
      const s = obj(x, 'the source')
      return { file: text(s.file, 1000, 'the file name'), readBy: oneOf(s.readBy, ['claude', 'quick'], 'the reader'), at: num(s.at, 0, FAR, 'the date it was read') }
    }),
    createdAt: num(p.createdAt, 0, FAR, 'the date it was made'),
    updatedAt: num(p.updatedAt, 0, FAR, 'the date it was changed'),
  }
}

/** Progress is less precious than the play, so an attempt that makes no sense is left out rather than refused. */
export function cleanProgress(v: unknown, play: Play): LineProgress[] {
  const known = new Set(play.scenes.flatMap(s => s.items.map(i => i.id)))
  const seen = new Set<string>()
  const fine = (n: unknown, hi: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= hi
  return list(v ?? [], LIMIT.items, 'progress records').flatMap((x): LineProgress[] => {
    const p = (x && typeof x === 'object' ? x : {}) as Obj
    if (typeof p.lineId !== 'string' || !known.has(p.lineId) || seen.has(p.lineId) || !Array.isArray(p.attempts)) return []
    seen.add(p.lineId)
    const attempts = p.attempts.slice(-LIMIT.attempts).flatMap((y): Attempt[] => {
      const a = (y && typeof y === 'object' ? y : {}) as Attempt
      if (!fine(a.at, FAR) || !fine(a.score, 100) || !['listen', 'run', 'cues', 'build', 'offbook'].includes(a.mode) || !['full', 'initials', 'hidden'].includes(a.help)) return []
      return [{ at: a.at, mode: a.mode, score: a.score, said: typeof a.said === 'string' ? a.said.slice(0, 20_000) : '', help: a.help, prompted: a.prompted === true }]
    })
    return [{ lineId: p.lineId, attempts, box: fine(p.box, 5) ? Math.floor(p.box) : 0, due: fine(p.due, FAR) ? p.due : 0 }]
  })
}

const sound = (v: unknown) => { const m = cleanMadeWith({ ...(v as object), readDirections: false }); return m && { voiceModel: m.voiceModel, acting: m.acting } }
const made = (v: unknown) => { const m = sound(v), when = sound((v as { when?: unknown }).when); return m ? { madeWith: { ...m, ...(when && { when }) } } : {} }
/** Settings this version doesn't know are left out: the script is still good without them. */
function cleanMadeWith(v: unknown): MadeWith | undefined {
  const m = (v && typeof v === 'object' ? v : {}) as MadeWith
  return ['eleven_v4', 'eleven_v4_turbo'].includes(m.voiceModel) && ['plain', 'acted', 'big'].includes(m.acting) && typeof m.readDirections === 'boolean'
    ? { voiceModel: m.voiceModel, acting: m.acting, readDirections: m.readDirections } : undefined
}

export function cleanFile(v: unknown): PlayFile {
  const f = (v && typeof v === 'object' ? v : {}) as Obj
  if (f.format !== 'offbook-play') bad('This is not an OffBook play file. Choose a file you exported from this app, ending in .offbook or .play.json.')
  if (f.version !== 1) bad('This play file was made by a newer version of the app. Reload the app to update it, then try again.')
  const play = cleanPlay(f.play), madeWith = cleanMadeWith(f.madeWith)
  return { format: 'offbook-play', version: 1, play, progress: cleanProgress(f.progress, play), ...(madeWith && { madeWith }) }
}
