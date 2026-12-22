import { type Bio, type Character, type Item, type Play, type Scene, type SceneView, isLine } from '../core/types'
import { CACHE_READ, CACHE_WRITE, DOLLARS_IN, DOLLARS_OUT } from './price'
import type { StudyTask } from './prompts'

/** The notes on the characters, and each section as each of them lives it. The rest of the reader loads only when a request goes out. */

/** What one request brings back. Bios by character id; views by scene id, then character id. */
export type StudyPart = { bios?: Record<string, Bio>; views?: Record<string, Record<string, SceneView>> }

export type StudyProgress = {
  stage: 'bios' | 'views'
  /** 0 to 1. */
  fraction: number
  /** Requests answered, out of how many. */
  done: number
  total: number
  /** Dollars used by this run. */
  spent: number
  /** Notes thrown away because they were unusable or about someone who isn't there. */
  rejected: number
}

export type StudyOptions = {
  apiKey: string
  onProgress?: (p: StudyProgress) => void
  /** Called with each request's notes as they arrive. They are paid for, so save them: `withStudy(play, part)`. */
  onPart?: (part: StudyPart) => void
  signal?: AbortSignal
  /** Write afresh what is already there. */
  again?: boolean
}

const VIEWS_PER_REQUEST = 24, SCENES_PER_REQUEST = 6
/** Leads to a request. Small parts count for less. */
const BIOS_PER_REQUEST = 5

// ---------- what is wanted ----------

const live = (s: Scene) => s.items.filter(i => !i.cut)
const heading = (s: Scene) => [s.act, s.title].filter((t, i, all) => t && all.indexOf(t) === i).join(', ')
const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length

type Part = { c: Character; lines: number; size: 'lead' | 'small part' | 'walk-on' }
/** Everyone with a line left to say, and how big their part is. */
function partsIn(play: Play): Part[] {
  const count = new Map<string, number>()
  let total = 0
  for (const s of play.scenes) for (const i of live(s)) if (isLine(i)) { total++; for (const w of new Set(i.who)) count.set(w, (count.get(w) ?? 0) + 1) }
  // A lead in a ten-minute play has fewer lines than a small part in a long one.
  const lead = Math.min(40, Math.max(8, total * 0.06))
  return play.characters.filter(c => count.get(c.id)).map(c => {
    const lines = count.get(c.id)!
    return { c, lines, size: lines >= lead ? 'lead' : lines > 5 ? 'small part' : 'walk-on' }
  })
}

const TITLE = /^(?:the|an?|mr|mrs|ms|miss|dr|doctor|sir|lady|lord)\.?\s+/i
const plain = (s: string) => ` ${s.replace(/[’`]/g, "'").replace(/'s\b/gi, ' ').replace(/[^\p{L}\p{M}\p{N}']+/gu, ' ').trim()} `
/** Words of a name that could be anybody's. */
const ANYONE = /^(?:the|and|of|actor|actress|player|first|second|third|fourth|one|two|three|four|five|six|young|old|big|little|man|woman|boy|girl|voice|mother|father|\d+)$/i
/** Those the directions name: they may be on stage with nothing to say. A name in small letters is only a word. */
function namedIn(items: Item[], cast: Character[], all: Character[]): string[] {
  const print = plain(items.flatMap(i => (isLine(i) ? i.segs.filter(s => s.k === 'dir').map(s => s.t) : [i.text])).join(' . '))
  const words = (c: Character) => new Set(plain(c.name.replace(TITLE, '')).trim().split(' '))
  return cast.filter(c => {
    // "Lucy" is enough for Lucy Marsh, unless there are two of them.
    const own = [...words(c)].filter(w => w.length > 2 && !ANYONE.test(w) && all.every(o => o === c || !words(o).has(w)))
    return [c.name, ...(c.aliases ?? []), ...own].some(n => {
      const name = plain(n.trim().replace(TITLE, ''))
      return name.trim().length > 1 && (print.includes(name) || print.includes(name.toUpperCase()))
    })
  }).map(c => c.id)
}

type Wanted = { scene: Scene; speak: string[]; named: string[] }
/** The views still to write. Only speakers are owed one: whether somebody silent does anything is for Claude to judge. */
function viewsWanted(play: Play, again?: boolean): Wanted[] {
  const known = new Set(play.characters.map(c => c.id))
  return play.scenes.map((scene): Wanted => {
    const items = live(scene), lacks = (id: string) => again || !scene.views?.[id]
    const speak = [...new Set(items.filter(isLine).flatMap(i => i.who))].filter(id => known.has(id))
    return { scene, speak: speak.filter(lacks), named: namedIn(items, play.characters.filter(c => !speak.includes(c.id)), play.characters).filter(lacks) }
  }).filter(w => w.speak.length)
}
const biosWanted = (play: Play, again?: boolean) => partsIn(play).filter(p => again || !p.c.bio)

/** How many bios and views are still missing: a bio for everyone with a line, a view for everyone who speaks in a section. */
export const withoutStudy = (play: Play): { bios: number; views: number } =>
  ({ bios: biosWanted(play).length, views: viewsWanted(play).reduce((n, w) => n + w.speak.length, 0) })

function grouped<T>(all: T[], weight: (x: T) => number, max: number, most = Infinity): T[][] {
  const out: T[][] = []
  let load = 0
  for (const x of all) {
    const w = weight(x), last = out.at(-1)
    if (last && load + w <= max && last.length < most) { last.push(x); load += w } else { out.push([x]); load = w }
  }
  return out
}
const biosTogether = (all: Part[]) => grouped(all, p => ({ lead: 1, 'small part': 0.4, 'walk-on': 0.15 })[p.size], BIOS_PER_REQUEST)
const viewsTogether = (all: Wanted[]) => grouped(all, w => w.speak.length + w.named.length / 3, VIEWS_PER_REQUEST, SCENES_PER_REQUEST)

// ---------- keeping it ----------

/** The play with these notes in it. Anything about characters or sections it doesn't have is left out. */
export function withStudy(play: Play, part: StudyPart): Play {
  const known = new Set(play.characters.map(c => c.id))
  const own = <T>(from: Record<string, T> | undefined, id: string) => (from && Object.hasOwn(from, id) ? from[id] : undefined)
  return {
    ...play,
    characters: play.characters.map(c => {
      const bio = own(part.bios, c.id)
      return bio ? { ...c, bio: { ...bio, others: bio.others.filter(o => o.id !== c.id && known.has(o.id)) } } : c
    }),
    scenes: play.scenes.map(s => {
      const views = Object.entries(own(part.views, s.id) ?? {}).filter(([id]) => known.has(id))
      return views.length ? { ...s, views: { ...s.views, ...Object.fromEntries(views) } } : s
    }),
  }
}

// ---------- reading the answers ----------

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const idOf = (v: unknown) => (typeof v === 'string' ? v.replace(/[[\]\s]/g, '') : '')
const curly = (s: string) => s.replace(/(^|[\s([—–-])"/g, '$1“').replace(/"/g, '”').replace(/(\p{L}|\d)'/gu, '$1’').replace(/(^|[\s([“—–-])'(?=\d|(?:em|til|tis|twas)\b)/gi, '$1’').replace(/(^|[\s([“—–-])'/g, '$1‘').replace(/'/g, '’')

/** Plain, curly, and cut back to its last whole sentence when it runs far too long. Undefined when nothing fit is left. */
function tidy(v: unknown, most: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = curly(v.replace(/\s+/g, ' ').trim())
  if (!/\p{L}/u.test(t)) return undefined
  if (wordCount(t) <= most) return t
  const start = t.split(' ').slice(0, most).join(' ')
  return /^.*[.!?][’”)]?(?=\s|$)/su.exec(start)?.[0]
}

/** "to get him out before Sylvia takes to him" */
function readWant(v: unknown): string | undefined {
  const t = tidy(v, 24)?.replace(/[.;,]+$/, '')
  return t && /^to\s/i.test(t) ? `to${t.slice(2)}` : undefined
}

type Answer = { bios: Obj[]; views: Obj[] }
function readStudy(json: unknown): Answer {
  if (!isObj(json) || !Array.isArray(json.bios) || !Array.isArray(json.views)) throw new Error('not a study')
  return { bios: json.bios.filter(isObj), views: json.views.filter(isObj) }
}

function readBio(b: Obj, self: Part, known: Set<string>): Bio | undefined {
  // Room for half as much again as was asked for.
  const lead = self.size === 'lead'
  const background = tidy(b.background, lead ? 200 : 90), wants = tidy(b.wants, lead ? 140 : 70), journey = tidy(b.journey, 95)
  if (!background || !wants) return undefined
  const others = new Map<string, string>()
  for (const o of Array.isArray(b.others) ? b.others.filter(isObj) : []) {
    const id = idOf(o.id), t = tidy(o.t, 70)
    if (t && id !== self.c.id && known.has(id) && !others.has(id)) others.set(id, t)
  }
  const open = (Array.isArray(b.open) ? b.open : []).map(q => tidy(q, 50)).filter(q => q !== undefined).slice(0, 4)
  return { background, wants, ...(journey && { journey }), others: [...others].map(([id, t]) => ({ id, t })), ...(open.length && { open }) }
}

// ---------- asking ----------

const bracketed = (t: string) => (/^[([]/.test(t) ? t : `(${t})`).replace(/^\[/, '(').replace(/\]$/, ')')
/** The script as Claude gets it, without what has been cut. Depends on nothing but the script, so it comes out the same every time. */
function rowsOf(play: Play): string[] {
  const names = new Map(play.characters.map(c => [c.id, c.name]))
  const row = (i: Item) => (isLine(i)
    ? `${i.who.map(w => names.get(w) ?? w).join(' & ') || 'SOMEONE'}: ${i.segs.map(s => (s.k === 'dir' ? bracketed(s.t) : s.t)).join(' ')}`
    : bracketed(i.text)).replace(/\s+/g, ' ')
  return play.scenes.filter(s => live(s).length).flatMap(s => [`=== [${s.id}] ${heading(s)} ===`, ...live(s).map(row)])
}

/**
 * Asks Claude for the bios, then the views, and returns the play with them in it. Skips what is already there unless
 * `again`. Throws ScriptError; what `onPart` was given still stands, so `withStudy` it and call again to carry on.
 */
export async function studyPlay(play: Play, opts: StudyOptions): Promise<Play> {
  const bioJobs = biosTogether(biosWanted(play, opts.again)), viewJobs = viewsTogether(viewsWanted(play, opts.again))
  const total = bioJobs.length + viewJobs.length
  let done = 0, spent = 0, rejected = 0, landed = 0, declined = 0, warm = false
  const report = () => opts.onProgress?.({ stage: done < bioJobs.length ? 'bios' : 'views', fraction: total ? done / total : 1, done, total, spent, rejected })
  if (!total) { report(); return play }

  const [{ Unusable, ask, connect, fewAtOnce }, { studyRequest }, { ScriptError }] = await Promise.all([import('./claude'), import('./prompts'), import('./errors')])
  if (!opts.apiKey?.trim()) throw new ScriptError('key', 'Add your Anthropic key in Settings first.')
  const claude = await connect(opts.apiKey.trim())
  const known = new Set(play.characters.map(c => c.id)), names = new Map(play.characters.map(c => [c.id, c.name]))
  const script = { title: play.title, author: play.author, cast: play.characters, rows: rowsOf(play) }
  let out = play

  const send = async (task: StudyTask): Promise<Answer | InstanceType<typeof Unusable>> => {
    const { value, usage } = await ask(claude, studyRequest(script, task), readStudy, opts.signal)
    spent += usage
    if (value instanceof Unusable) {
      // The whole script goes with every request, so one that Claude won't take is declined each time. Don't keep paying for that.
      if (value.reason === 'refused' && ++declined >= 3 && !landed) throw new ScriptError('refused', 'Claude declined to write about this script. Everything else works without it.')
      return value
    }
    if (value instanceof Error) throw value
    return value
  }
  const keep = (part: StudyPart) => {
    const n = Object.keys(part.bios ?? {}).length + Object.values(part.views ?? {}).reduce((k, v) => k + Object.keys(v).length, 0)
    if (!n) return
    landed += n
    out = withStudy(out, part)
    opts.onPart?.(part)
  }
  /** Smaller pieces usually get through, and one that came back garbled may be fine the second time. */
  const smaller = async <T>(batch: T[], why: InstanceType<typeof Unusable>, run: (batch: T[], retry: boolean) => Promise<void>, retry: boolean) => {
    if (batch.length > 1) { const half = Math.ceil(batch.length / 2); await run(batch.slice(0, half), retry); await run(batch.slice(half), retry) }
    else if (retry && why.reason === 'malformed') await run(batch, false)
  }

  const bios = async (batch: Part[], retry = true): Promise<void> => {
    const answer = await send({ bios: batch.map(p => ({ id: p.c.id, name: p.c.name, lines: p.lines, size: p.size })) })
    if (answer instanceof Unusable) return smaller(batch, answer, bios, retry)
    const part: Record<string, Bio> = {}
    for (const b of answer.bios) {
      const self = batch.find(p => p.c.id === idOf(b.id)), bio = self && !Object.hasOwn(part, self.c.id) ? readBio(b, self, known) : undefined
      if (self && bio) part[self.c.id] = bio; else rejected++
    }
    keep({ bios: part })
    const missed = batch.filter(p => !Object.hasOwn(part, p.c.id))
    if (missed.length && retry) await bios(missed, false)
  }

  const views = async (batch: Wanted[], retry = true): Promise<void> => {
    const called = (id: string) => `${names.get(id)} [${id}]`
    const here = new Set(batch.flatMap(w => [...w.speak, ...w.named]))
    const answer = await send({
      views: batch.map(w => ({ id: w.scene.id, heading: heading(w.scene), summary: w.scene.summary, speak: w.speak.map(called), named: w.named.map(called) })),
      wants: out.characters.filter(c => here.has(c.id) && c.bio).map(c => ({ name: c.name, wants: c.bio!.wants })),
    })
    if (answer instanceof Unusable) return smaller(batch, answer, views, retry)
    const part: Record<string, Record<string, SceneView>> = {}
    for (const v of answer.views) {
      const w = batch.find(b => b.scene.id === idOf(v.section)), who = idOf(v.who), t = tidy(v.t, 65)
      if (!w || !t || !(w.speak.includes(who) || w.named.includes(who)) || Object.hasOwn(part[w.scene.id] ?? {}, who)) { rejected++; continue }
      const want = readWant(v.want);
      (part[w.scene.id] ??= {})[who] = { t, ...(want && { want }) }
    }
    keep({ views: part })
    const missed = batch.map(w => ({ ...w, speak: w.speak.filter(id => !Object.hasOwn(part[w.scene.id] ?? {}, id)), named: [] })).filter(w => w.speak.length)
    if (missed.length && retry) await views(missed, false)
  }

  const run = async <T>(jobs: T[][], job: (batch: T[]) => Promise<void>) => {
    const one = async (b: T[]) => { try { await job(b); done++ } finally { report() } }
    const queue = [...jobs]
    // The script is only in the cache once a first request has been answered.
    if (!warm && queue.length) { await one(queue.shift()!); warm = true }
    await fewAtOnce(queue, one)
  }
  report()
  await run(bioJobs, b => bios(b))
  await run(viewJobs, b => views(b))
  if (!landed) throw declined
    ? new ScriptError('refused', 'Claude declined to write about this script. Everything else works without it.')
    : new ScriptError('failed', 'Claude’s notes on the characters came back incomplete. Try again.')
  return out
}

/** Rough price in dollars of the bios and views still missing. */
export function estimateStudy(play: Play, opts: Pick<StudyOptions, 'again'> = {}): number {
  const parts = biosWanted(play, opts.again), wanted = viewsWanted(play, opts.again)
  const requests = biosTogether(parts).length + viewsTogether(wanted).length
  if (!requests) return 0
  const rows = rowsOf(play)
  // The script, and the standing instructions that are cached along with it.
  const shared = rows.reduce((n, r) => n + wordCount(r), 0) * 1.4 + rows.length * 4 + play.characters.reduce((n, c) => n + 12 + wordCount(c.description ?? '') * 1.4, 0) + 1900
  const views = wanted.reduce((n, w) => n + w.speak.length + w.named.length / 3, 0)
  const input = shared * (CACHE_WRITE + (requests - 1) * CACHE_READ) + requests * 900 + views * 30
  // Thinking comes on top of what is written.
  const output = parts.reduce((n, p) => n + { lead: 850, 'small part': 350, 'walk-on': 130 }[p.size], 0) + views * 100 + requests * 4000
  return Math.round((input * DOLLARS_IN + output * DOLLARS_OUT) * 100) / 100
}
