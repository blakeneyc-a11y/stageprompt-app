import { homeless, type Character, type Item, type LineItem, type Play, type Scene, type Seg, type VoiceBrief } from '../core/types'
import { Cast, displayName, isGroupName, nameKey, resolveLabel } from './names'

/** What either reader produces: the script in order, before names become ids. */
export type RawLine = {
  kind: 'line'; speakers: string[]; segs: Seg[]; page?: number; unsure?: string
  /** This is the rest of a speech that began before the chunk did. */
  continues?: boolean
}
export type RawItem =
  | RawLine
  | { kind: 'dir'; text: string; page?: number; unsure?: string }
  | { kind: 'act'; text: string; page?: number }
  | { kind: 'scene'; text: string; page?: number }

export type CastEntry = { name: string; aliases?: string[]; description?: string; brief: VoiceBrief; /** The script's label for whoever doubles this part. */ playedBy?: string }

export type Section = {
  /** Index into the item list handed to the sectioning step. */
  start: number
  title: string
  summary?: string
}

export type Assembly = {
  title: string
  author?: string
  cast: CastEntry[]
  items: RawItem[]
  sections?: Section[]
  narrator?: VoiceBrief
  source?: Play['source']
  now?: number
}

export const NEUTRAL: VoiceBrief = { gender: 'neutral', age: 'middle', traits: [] }
export const NARRATOR: VoiceBrief = { gender: 'neutral', age: 'middle', traits: ['clear', 'even', 'unobtrusive'] }
export const COLOURS = 12

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean)
const flat = (segs: Seg[]) => words(segs.map(s => s.t).join(' ')).join(' ')
const textOf = (i: RawItem) => (i.kind === 'line' ? flat(i.segs) : words(i.text).join(' '))

/** Joins two stretches of print, healing a word split across the break. */
export function joinText(a: string, b: string): string {
  if (!a) return b
  if (!b) return a
  if (/\p{L}[-\u00ad\u00ac]$/u.test(a) && /^\p{Ll}/u.test(b)) return a.slice(0, -1) + b
  if ((/[—–]$/.test(a) && /^\p{Ll}/u.test(b)) || (/\p{L}$/u.test(a) && /^[—–]\p{L}/u.test(b))) return a + b
  return `${a.replace(/\s+$/, '')} ${b.replace(/^\s+/, '')}`
}

export function tidySegs(segs: Seg[]): Seg[] {
  const out: Seg[] = []
  for (const s of segs) {
    const t = s.t.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
    if (!t) continue
    const last = out.at(-1)
    if (last?.k === s.k) last.t = joinText(last.t, t)
    else out.push({ k: s.k, t })
  }
  return out
}

/** A line printed as "…" or "?" is somebody saying nothing. It keeps its place, but there are no words to learn. */
const silent = (segs: Seg[]): Seg[] =>
  segs.some(s => s.k === 'say' && /[\p{L}\p{N}]/u.test(s.t)) ? segs : segs.map(s => ({ ...s, k: 'dir' }))

/** Chunk outputs, in order, become one list. `from`/`to` are the pages each chunk answers for. */
export function mergeChunks(chunks: { from: number; to: number; items: RawItem[] }[]): RawItem[] {
  const out: RawItem[] = []
  for (const chunk of [...chunks].sort((a, b) => a.from - b.from)) {
    // Page numbers are the model's own count, so only clear strays outside the range are dropped.
    // The rest of a speech from the page before may carry that page's number: still this chunk's own.
    const [first, next] = chunk.items, rest = first?.kind === 'line' && first.continues && first.page === chunk.from - 1 && (next?.page ?? chunk.from) >= chunk.from ? first : undefined
    let items = chunk.items.map(i => (i === rest ? { ...i, page: chunk.from } : i)).filter(i => i.page === undefined || (i.page >= chunk.from && i.page <= chunk.to))
    if (out.length) items = dropRepeat(out, items)
    items.forEach((item, n) => {
      const prev = out.at(-1)
      if (n === 0 && item.kind === 'line' && item.continues && prev?.kind === 'line' && sameSpeakers(prev, item)) {
        const said = new Set([flat(prev.segs)])
        if (!said.has(flat(item.segs))) prev.segs = tidySegs([...prev.segs, ...item.segs])
        prev.unsure ??= item.unsure
      } else if (item.kind === 'line') {
        const { continues, ...line } = item
        // Kept on the very first item, for when this result is itself joined to what came before.
        out.push({ ...line, ...(continues && !prev && { continues }), segs: tidySegs(line.segs) })
      } else out.push({ ...item })
    })
  }
  return out.filter(i => (i.kind === 'line' ? i.segs.length > 0 : i.text.trim()))
}

const sameSpeakers = (a: RawLine, b: RawLine) =>
  !b.speakers.length || a.speakers.map(nameKey).join('|') === b.speakers.map(nameKey).join('|')

/** When a chunk starts by repeating the end of the one before, that repeat goes. */
function dropRepeat(done: RawItem[], next: RawItem[]): RawItem[] {
  for (let n = Math.min(6, next.length, done.length); n > 0; n--) {
    const tail = done.slice(-n).map(textOf), head = next.slice(0, n).map(textOf)
    // One short line ("Yes.") may well be said twice; a longer match can't be chance.
    if (tail.every((t, i) => t === head[i]) && head.join(' ').split(' ').length >= 6) return next.slice(n)
  }
  return next
}

export function assemble(a: Assembly): { play: Play; warnings: string[] } {
  const warnings: string[] = []
  const listed = a.cast.filter(c => c.name.trim() && !isGroupName(c.name))
  const cast = new Cast([])
  const entries: (CastEntry | undefined)[] = []
  for (const c of listed) {
    const same = cast.exact(c.name)
    if (same === undefined) {
      const i = cast.add(displayName(c.name))
      cast.people[i].aliases.push(...aliasesOf(c))
      entries[i] = c
    } else {
      cast.people[same].aliases.push(...aliasesOf(c))
      if (!entries[same]?.brief.traits.length) entries[same] = c
    }
  }
  // Aliases come second so that nobody's nickname steals another character's real name.
  cast.people.forEach((p, i) => cast.learn(i, p.aliases.filter(x => !isGroupName(x))))

  const groups = new Set<string>()
  type Pending = { item: LineItem; group?: 'all' | 'both'; except: number[]; who: number[] }
  const scenes: { act?: string; title: string; summary?: string; proposed?: boolean; items: Item[] }[] = []
  let act: string | undefined, block: Pending[] = [], recent: number[] = []

  const settle = () => {
    const present = [...new Set(block.flatMap(p => p.who))]
    for (const p of block) {
      const who = p.group === 'all' ? [...new Set([...p.who, ...present])].filter(i => !p.except.includes(i)) : p.who
      p.item.who = (who.length ? who : p.who).map(String)
      if (!p.item.who.length) p.item.flag ??= 'Nobody is named for this line.'
    }
    block = []
  }

  let n = 0
  const starts = new Map((a.sections ?? []).map(s => [s.start, s]))
  let heading: string | undefined, fresh = true, part = 0, sectionsInScene = 0
  const open = (title: string, summary?: string, proposed?: boolean) => {
    scenes.push({ ...(act && { act }), title, ...(summary && { summary }), ...(proposed && { proposed }), items: [] })
    fresh = false
  }
  const splitScene = sceneParts(a.items, a.sections ?? [])

  a.items.forEach((raw, index) => {
    if (raw.kind === 'act' || raw.kind === 'scene') {
      settle()
      recent = []
      if (raw.kind === 'act') { act = headingCase(raw.text); heading = undefined } else heading = headingCase(raw.text)
      fresh = true; part++; sectionsInScene = 0
      return
    }
    const section = starts.get(index)
    if (fresh || section) {
      const own = heading ?? (act && splitScene.get(part) !== true ? act : undefined)
      const proposed = !fresh
      sectionsInScene++
      const title = section
        ? heading ? (splitScene.get(part) ? `${shortHeading(heading)}: ${section.title}` : heading) : section.title
        : own ?? act ?? (scenes.length ? `Part ${scenes.length + 1}` : 'Opening')
      open(title, section?.summary, proposed)
    }
    const id = `i${(++n).toString(36)}`
    const page = raw.page !== undefined && { page: raw.page }
    if (raw.kind === 'dir') {
      scenes.at(-1)!.items.push({ id, kind: 'dir', text: raw.text.trim(), ...page, ...(raw.unsure && { flag: raw.unsure }) })
      return
    }
    const said = raw.speakers.map(s => resolveLabel(s, cast))
    let who = [...new Set(said.flatMap(s => s.who))]
    const group = said.find(s => s.group)?.group
    if (group) groups.add(raw.speakers.join(', '))
    if (group === 'both') who = [...new Set([...who, ...recent.slice(-2)])]
    if (group !== 'all') recent = [...recent.filter(i => !who.includes(i)), ...who]
    const guess = said.some(s => s.guess) ? `The script prints “${raw.speakers.join(', ')}” here.` : undefined
    const flag = raw.unsure ?? guess
    const item: LineItem = { id, kind: 'line', who: [], segs: silent(tidySegs(raw.segs)), ...page, ...(flag && { flag }) }
    block.push({ item, group, except: said.flatMap(s => s.except ?? []), who })
    scenes.at(-1)!.items.push(item)
  })
  settle()

  if (groups.size)
    warnings.push(`Lines marked ${[...groups].slice(0, 4).map(g => `“${g}”`).join(', ')} went to everyone who speaks in that scene, or to the last two speakers. Check them if you’re in one.`)

  // Most lines first: the leads get the most distinct colours.
  const count = cast.people.map(() => 0)
  for (const s of scenes) for (const i of s.items) if (i.kind === 'line') for (const w of i.who) count[Number(w)]++
  const order = cast.people.map((_, i) => i).filter(i => count[i] > 0).sort((x, y) => count[y] - count[x] || x - y)
  const ids = new Map<number, string>()
  const tracks = tracksOf(order.map(i => ({ i, name: cast.people[i].name, playedBy: entries[i]?.playedBy })))
  const characters = order.map((i, rank): Character => {
    const { name, aliases } = cast.people[i], entry = entries[i]
    const base = slug(name) || 'part'
    let id = base
    for (let k = 2; [...ids.values()].includes(id); k++) id = `${base}-${k}`
    ids.set(i, id)
    const other = [...new Set(aliases.map(x => x.trim()))].filter(x => x && nameKey(x) !== nameKey(name))
    return {
      id, name, colour: rank % COLOURS, brief: entry?.brief ?? { ...NEUTRAL },
      ...(other.length && { aliases: other }), ...(entry?.description && { description: entry.description }),
      ...(tracks.has(i) && { track: tracks.get(i) }),
    }
  })
  for (const s of scenes) for (const i of s.items) if (i.kind === 'line') i.who = i.who.map(w => ids.get(Number(w))!)
  homeless(scenes, characters)

  const at = a.now ?? Date.now()
  const taken = scenes.filter(s => s.items.length)
  return {
    warnings,
    play: {
      id: `${slug(a.title) || 'play'}-${at.toString(36)}`,
      title: a.title.trim() || 'Untitled play', ...(a.author && { author: a.author }),
      characters, scenes: taken.map((s, i): Scene => ({ id: `s${i + 1}`, ...s })),
      narrator: { brief: a.narrator ?? { ...NARRATOR } },
      ...(a.source && { source: a.source }), createdAt: at, updatedAt: at,
    },
  }
}

/** "ACTOR FOUR" plays the part but isn't another name for it, and may have lines of their own. */
const aliasesOf = (c: CastEntry) => (c.aliases ?? []).filter(a => !c.playedBy || nameKey(a) !== nameKey(c.playedBy) || nameKey(a) === nameKey(c.name))

/** Who doubles what. A track only means something when it covers two or more people who speak. */
function tracksOf(people: { i: number; name: string; playedBy?: string }[]): Map<number, string> {
  const labels = new Map<string, string>()
  for (const p of people) if (p.playedBy && !labels.has(nameKey(p.playedBy))) labels.set(nameKey(p.playedBy), displayName(p.playedBy))
  const covers = new Map<string, number[]>()
  for (const p of people) {
    // "Actor Four" with lines of their own belongs with the parts Actor Four plays, even if the survey forgot to say so.
    const key = nameKey(p.playedBy || p.name)
    if (labels.has(key)) covers.set(key, [...(covers.get(key) ?? []), p.i])
  }
  return new Map([...covers].filter(([, who]) => who.length > 1).flatMap(([key, who]) => who.map(i => [i, labels.get(key)!] as const)))
}

/** Which of the script's own scenes the sections cut into more than one piece. */
function sceneParts(items: RawItem[], sections: Section[]) {
  const pieces = new Map<number, number>()
  const starts = new Set(sections.map(s => s.start))
  let part = 0, first = true
  items.forEach((i, n) => {
    if (i.kind === 'act' || i.kind === 'scene') { part++; first = true; return }
    if (first || starts.has(n)) pieces.set(part, (pieces.get(part) ?? 0) + 1)
    first = false
  })
  return new Map([...pieces].map(([k, v]) => [k, v > 1]))
}

export const slug = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

/** "ACT ONE" → "Act One", leaving a heading that already has lower case alone. */
export function headingCase(s: string): string {
  const t = s.replace(/\s+/g, ' ').replace(/[.:\s]+$/, '').trim()
  if (!/\p{Ll}/u.test(t)) return displayName(t).replace(/([.:–—]\s+)(\p{Ll})/gu, (_, a: string, b: string) => a + b.toUpperCase())
  // "Scene ONE: The Square" and "ACT TWO: The Garden": only the heading's own words are evened out.
  const own = /^\P{L}*(?:THE\s+)?(?:(?:ACT|SCENE|PART|EPISODE|PROLOGUE|EPILOGUE|INTERLUDE|TABLEAU|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|LAST)\b\s*)+(?:\p{L}+(?:-\p{L}+)?(?=\s*(?:$|[.:,;(–—-])))?/iu.exec(t)?.[0]
  return own ? own.split(' ').map(w => (/^[IVXL]+$/.test(w) ? w : displayName(w))).join(' ') + t.slice(own.length) : t
}
const shortHeading = (s: string) => /^((?:act\s+\S+,?\s*)?(?:scene|sc\.?)\s+[\w]+)\b/i.exec(s)?.[1] ?? s

/** Text with no pages of its own was read in made-up ones, which would only mislead. */
export function unpaged(play: Play, paged: boolean): Play {
  if (paged) return play
  return { ...play, scenes: play.scenes.map(s => ({ ...s, items: s.items.map(({ page: _, ...i }) => i as Item) })) }
}
