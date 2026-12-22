import { type Item, type LineItem, type Play, type Scene, isLine, spoken } from '../core/types'
import { DOLLARS_IN, DOLLARS_OUT } from './price'

/** The acting notes: Claude goes through the play as its director. The rest of the reader loads only when a request goes out. */

/** Item id → `LineItem.acting`. */
export type Notes = Record<string, string>

export type DirectProgress = {
  /** 0 to 1. */
  fraction: number
  /** Requests answered, out of how many. */
  done: number
  total: number
  /** Dollars used by this run. */
  spent: number
  /** Notes thrown away because their words weren't the line's. */
  rejected: number
}

export type DirectOptions = {
  apiKey: string
  onProgress?: (p: DirectProgress) => void
  /** Called with each request's notes as they arrive. They are paid for, so save them: `withNotes(play, notes)`. */
  onPart?: (notes: Notes) => void
  signal?: AbortSignal
  /** Ids of the lines to direct. Everything, when left out. */
  only?: string[]
  /** Ask afresh for lines that already have notes. */
  again?: boolean
}

const LINES_PER_REQUEST = 120, WORDS_PER_REQUEST = 4000, SCENES_PER_REQUEST = 3
const LINES_BEFORE = 6

const wordsOf = (s: string) =>
  s.normalize('NFKC').toLowerCase().replace(/[’‘`´]/g, "'").split(/[^\p{L}\p{M}\p{N}']+/u)
    // The apostrophe in "we're" makes it another word than "were". One at either end may only be a quotation mark.
    .map(w => w.replace(/^'+|'+$/g, '')).filter(Boolean)

/** Are these the line's own spoken words, give or take case, punctuation and the notes in [square brackets]? */
export function actingFits(line: LineItem, text: string): boolean {
  const mine = wordsOf(spoken(line))
  return mine.length > 0 && mine.join(' ') === wordsOf(text.replace(/\[[^[\]]*\]/g, ' ')).join(' ')
}

/** The play with these notes on its lines. Any that no longer match their line are left off. */
export function withNotes(play: Play, notes: Notes): Play {
  const has = (i: Item) => isLine(i) && Object.hasOwn(notes, i.id) && notes[i.id] !== i.acting && actingFits(i, notes[i.id])
  return {
    ...play,
    scenes: play.scenes.map(s => (s.items.some(has) ? { ...s, items: s.items.map(i => (has(i) ? { ...i, acting: notes[i.id] } as LineItem : i)) } : s)),
  }
}

const wanted = (o: Pick<DirectOptions, 'only' | 'again'>) => {
  const only = o.only && new Set(o.only)
  return (i: Item): i is LineItem =>
    isLine(i) && !i.cut && (!only || only.has(i.id)) && wordsOf(spoken(i)).length > 0 && (!!o.again || !i.acting || !actingFits(i, i.acting))
}

/** How many lines have no notes yet, or notes for words that have since changed. */
export const withoutNotes = (play: Play) => play.scenes.flatMap(s => s.items).filter(wanted({})).length

/** Part or all of one scene. */
type Stretch = { scene: Scene; items: Item[] }
const lineCount = (items: Item[]) => items.filter(isLine).length
const wordCount = (items: Item[]) => items.reduce((n, i) => n + (isLine(i) ? wordsOf(i.segs.map(s => s.t).join(' ')) : wordsOf(i.text)).length, 0)

const cutIn = (s: Stretch, parts: number): Stretch[] => {
  const size = Math.ceil(s.items.length / parts)
  return Array.from({ length: parts }, (_, n) => ({ scene: s.scene, items: s.items.slice(n * size, (n + 1) * size) })).filter(p => p.items.length)
}

/** Neighbouring scenes go together while they are short, and a very long one is cut. */
function batches(play: Play, want: (i: Item) => boolean): Stretch[][] {
  const out: Stretch[][] = []
  let lines = 0, words = 0
  for (const scene of play.scenes) {
    const all: Stretch = { scene, items: scene.items.filter(i => !i.cut) }
    // A scene a little over the limit is better kept whole.
    const parts = Math.max(1, Math.round(lineCount(all.items) / LINES_PER_REQUEST), Math.round(wordCount(all.items) / WORDS_PER_REQUEST))
    for (const s of cutIn(all, parts)) {
      const l = lineCount(s.items), w = wordCount(s.items)
      const last = out.at(-1)
      if (last && last.length < SCENES_PER_REQUEST && lines + l <= LINES_PER_REQUEST && words + w <= WORDS_PER_REQUEST) { last.push(s); lines += l; words += w }
      else { out.push([s]); lines = l; words = w }
    }
  }
  return out.map(b => b.filter(s => s.items.some(want))).filter(b => b.length)
}

const heading = (s: Scene) => [s.act, s.title].filter((t, i, all) => t && all.indexOf(t) === i).join(', ')
const bracketed = (t: string) => (/^[([]/.test(t) ? t : `(${t})`).replace(/^\[/, '(').replace(/\]$/, ')')

/**
 * Asks Claude for acting notes and returns the play with them on its lines. Lines Claude left clean get their bare
 * words, so that asking again later doesn't pay for them twice. Throws ScriptError; what `onPart` was given still stands.
 */
export async function directPlay(play: Play, opts: DirectOptions): Promise<Play> {
  const want = wanted(opts)
  const jobs = batches(play, want)
  let done = 0, spent = 0, rejected = 0
  const report = () => opts.onProgress?.({ fraction: jobs.length ? done / jobs.length : 1, done, total: jobs.length, spent, rejected })
  if (!jobs.length) { report(); return play }

  const [{ Unusable, ask, connect, fewAtOnce }, { notesRequest }, { ScriptError }] = await Promise.all([import('./claude'), import('./prompts'), import('./errors')])
  if (!opts.apiKey?.trim()) throw new ScriptError('key', 'Add your Anthropic key in Settings first.')
  const claude = await connect(opts.apiKey.trim())
  const names = new Map(play.characters.map(c => [c.id, c.name]))
  const row = (i: Item) => (isLine(i)
    ? `[${i.id}] ${i.who.map(w => names.get(w) ?? w).join(' & ') || 'SOMEONE'}: ${i.segs.map(s => (s.k === 'dir' ? bracketed(s.t) : s.t)).join(' ').replace(/\s+/g, ' ')}`
    : bracketed(i.text.replace(/\s+/g, ' ')))
  const live = play.scenes.flatMap(s => s.items).filter(i => !i.cut)
  const all: Notes = {}

  const direct = async (batch: Stretch[]): Promise<void> => {
    const items = batch.flatMap(s => s.items), lines = items.filter(want)
    if (!lines.length) return
    const start = live.indexOf(items[0])
    const request = notesRequest({
      title: play.title, cast: play.characters,
      scenes: play.scenes.map(s => ({ heading: heading(s), summary: s.summary, here: batch.some(b => b.scene === s) })),
      before: live.slice(Math.max(0, start - LINES_BEFORE), start).map(row),
      rows: batch.flatMap(s => [`=== ${heading(s.scene)} ===`, ...s.items.map(row)]),
      ...(lines.length < items.filter(i => isLine(i) && wordsOf(spoken(i)).length).length && { only: lines.map(l => l.id) }),
      ...(opts.again && { previous: lines.filter(l => l.acting?.includes('[')).map(l => ({ id: l.id, acting: l.acting! })) }),
    })
    const { value, usage } = await ask(claude, request, readNotes, opts.signal)
    spent += usage
    if (value instanceof Unusable) {
      // Smaller pieces usually get through. A few lines that never do are simply read plainly.
      if (batch.length > 1) { for (const s of batch) await direct([s]) } else if (lineCount(items) > 20) { for (const s of cutIn(batch[0], 2)) await direct([s]) }
      return
    }
    if (value instanceof Error) throw value
    const notes: Notes = {}
    for (const l of lines) {
      const text = value.get(l.id)
      const fits = text !== undefined && actingFits(l, text)
      if (text !== undefined && !fits) rejected++
      notes[l.id] = fits ? text : spoken(l)
    }
    Object.assign(all, notes)
    opts.onPart?.(notes)
  }

  report()
  await fewAtOnce(jobs, async b => { try { await direct(b); done++ } finally { report() } })
  return withNotes(play, all)
}

function readNotes(json: unknown): Map<string, string> {
  const given = (json as { notes?: unknown } | null)?.notes
  if (!Array.isArray(given)) throw new Error('not notes')
  return new Map(given.flatMap((n: { id?: unknown; acting?: unknown } | null) =>
    typeof n?.id === 'string' && typeof n.acting === 'string' ? [[n.id.replace(/[[\]\s]/g, ''), n.acting.replace(/\s+/g, ' ').trim()] as const] : []))
}

type Amount = { lines: number; words: number }
/** Dollars for a round of notes. `shared` is what every request carries: the cast and the list of scenes, in tokens. `asked` is for when only some lines want notes. */
export function notesCost(n: Amount & { requests: number; shared: number; asked?: Amount }): number {
  const asked = n.asked ?? n
  const input = n.words * 1.4 + n.lines * 14 + n.requests * (n.shared + 2000)
  // Four lines in five come back with a note, and thinking comes on top.
  const output = 0.8 * (asked.words * 1.4 + asked.lines * 24) + n.requests * 2500
  return input * DOLLARS_IN + output * DOLLARS_OUT
}

/** Rough price in dollars of giving the lines that still need them their notes. */
export function estimateDirecting(play: Play, opts: Pick<DirectOptions, 'only' | 'again'> = {}): number {
  const want = wanted(opts)
  const jobs = batches(play, want)
  const items = jobs.flat().flatMap(s => s.items), asked = items.filter(want)
  const shared = play.characters.length * 45 + play.scenes.length * 35
  return Math.round(notesCost({ lines: lineCount(items), words: wordCount(items), requests: jobs.length, shared, asked: { lines: asked.length, words: wordCount(asked) } }) * 100) / 100
}
