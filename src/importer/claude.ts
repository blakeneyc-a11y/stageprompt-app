import type Anthropic from '@anthropic-ai/sdk'
import type { Age, Gender, Play, VoiceBrief } from '../core/types'
import { type CastEntry, type RawItem, type Section, assemble, mergeChunks, unpaged } from './assemble'
import { check } from './check'
import { type Notes, directPlay, notesCost, withNotes, withoutNotes } from './direct'
import { ScriptError } from './errors'
import { type ScriptInput, type Sheets, type Source, extractPages, openSource, planParts } from './files'
import { DOLLARS_IN, DOLLARS_OUT } from './price'
import { type Attachment, type Request, PROMPT_VERSION, chunkRequest, sectionRequest, surveyRequest } from './prompts'
import { looksLikeSidesList, proposeSections, quickItems, sidesListError, titleFromFile, withoutFurniture } from './quick'

export { CHUNK_SCHEMA, MODEL, SECTION_SCHEMA, SURVEY_SCHEMA, chunkRequest, sectionRequest, surveyRequest } from './prompts'

const PAGES_PER_PART = 9
/** A sheet of two script pages is twice the typing. */
const SHEETS_PER_PART = 5
const AT_ONCE = 3

export type Survey = {
  title: string; author?: string; from: number; to: number; conventions: string
  characters: CastEntry[]; narrator: VoiceBrief
  /** Set when the pages have to be turned or cut in two before they can be read. Page numbers always mean sheets of the file. */
  sheets?: Sheets
}
type Part = { items: RawItem[]; /** Claude couldn't read this one, so the rules did. */ rough?: boolean }

/** Everything paid for so far. Plain JSON: store it, and pass it back as `resume` to carry on. */
export type SavedRead = { key: string; survey?: Survey; parts: Record<string, Part>; sections?: Section[]; /** By item id. */ acting?: Notes; spent: number }

export type ReadProgress = {
  stage: 'opening' | 'survey' | 'reading' | 'sections' | 'checking' | 'acting' | 'done'
  /** 0 to 1 across the whole job. */
  fraction: number
  /** Parts of the script read so far, or while the cast get their notes, requests answered. */
  done: number
  total: number
  /** Dollars used so far, counting earlier attempts that were resumed. */
  spent: number
  message: string
}

export type ReadOptions = {
  apiKey: string
  onProgress?: (p: ReadProgress) => void
  /** Called after every paid call with all the work so far. */
  onChunk?: (saved: SavedRead) => void
  resume?: SavedRead
  signal?: AbortSignal
  /** False skips the acting notes. */
  acting?: boolean
}

/** Rough price in dollars, acting notes included. Give pages for a PDF, or characters for text. */
export function estimateCost(size: { pages?: number; chars?: number; /** Two script pages to a sheet. */ twoUp?: boolean; acting?: boolean }): number {
  const pages = size.pages !== undefined ? size.pages * (size.twoUp ? 2 : 1) : (size.chars ?? 0) / 1500
  const perPageIn = size.pages ? 2600 : 550
  const input = pages * perPageIn * (1 + 1 / PAGES_PER_PART) + pages * 600 + (pages / PAGES_PER_PART) * 1500 + 4000
  const output = pages * 800 + 6000
  // About 18 speeches and 200 words to a page.
  const notes = size.acting === false ? 0 : notesCost({ lines: pages * 18, words: pages * 200, requests: Math.ceil((pages * 18) / 110), shared: 2500 })
  return Math.round((input * DOLLARS_IN + output * DOLLARS_OUT + notes) * 100) / 100
}

/** Reads a whole script with Claude. Throws ScriptError with a message fit to show. */
export async function readScript(input: ScriptInput, opts: ReadOptions): Promise<{ play: Play; warnings: string[] }> {
  const { signal } = opts
  const acting = opts.acting !== false
  // The notes take the last quarter of the bar.
  const reading = acting ? 0.75 : 1
  const say = (p: ReadProgress) => opts.onProgress?.(p.stage === 'acting' || p.stage === 'done' ? p : { ...p, fraction: p.fraction * reading })
  if (!opts.apiKey?.trim()) throw new ScriptError('key', 'Add your Anthropic key in Settings first.')
  say({ stage: 'opening', fraction: 0, done: 0, total: 0, spent: opts.resume?.spent ?? 0, message: 'Opening the script' })
  const source = await openSource(input)
  if (looksLikeSidesList(source.lines)) throw sidesListError()
  // Pages that can't be split out of a protected PDF can still be read as text.
  const byText = source.kind !== 'pdf' || source.locked
  if (byText && !source.hasText)
    throw new ScriptError('password', 'That PDF is protected against copying. Open it, print it to a new PDF, then add that one.')

  const key = `${PROMPT_VERSION}-${fingerprint(source.bytes)}-${PAGES_PER_PART}`
  const saved: SavedRead = opts.resume?.key === key ? structuredClone(opts.resume) : { key, parts: {}, spent: 0 }
  const keep = () => opts.onChunk?.(structuredClone(saved))
  const claude = await connect(opts.apiKey.trim())
  const call = async <T>(request: Request, read: (json: unknown) => T, onText?: (chars: number) => void) => {
    const { value, usage } = await ask(claude, request, read, signal, onText)
    saved.spent += usage
    if (value instanceof Error) throw value
    return value
  }

  // ----- survey
  if (!saved.survey) {
    say({ stage: 'survey', fraction: 0.02, done: 0, total: 0, spent: saved.spent, message: 'Meeting the characters' })
    const pages = surveyPages(source.pages)
    const seen = !source.hasText && !byText
    const attachment: Attachment = !seen ? { lines: source.lines } : { pdf: base64(await cutPages(source, pages)), pages }
    const request = surveyRequest({ name: source.name, pages: source.pages, paged: source.paged, scanned: source.scanned, attachment })
    const survey = () => call(request, json => readSurvey(json, source, seen))
    saved.survey = await survey().catch(e => {
      if (e instanceof Unusable && e.reason === 'malformed') return survey()
      throw e
    }).catch(e => {
      if (!(e instanceof Unusable)) throw e
      throw e.reason === 'refused'
        ? new ScriptError('refused', 'Claude declined to read this script. The quick reader works without it.')
        : new ScriptError('failed', 'Claude’s notes on this script came back incomplete. Try again.')
    })
    keep()
  }
  const survey = saved.survey

  // ----- the script itself, a few parts at a time
  const parts = planParts(survey.from, survey.to, survey.sheets?.twoUp ? SHEETS_PER_PART : PAGES_PER_PART, 1)
  const total = parts.length
  const twoUp = survey.sheets?.twoUp ?? false
  const streamed = new Map<number, number>()
  const finished = () => parts.filter(p => saved.parts[p.from]).length
  const report = () => {
    const partial = [...streamed.values()].reduce((a, b) => a + Math.min(0.9, b), 0)
    say({
      stage: 'reading', done: finished(), total, spent: saved.spent,
      fraction: 0.08 + 0.8 * ((finished() + partial) / total),
      message: `Reading the script, ${finished()} of ${total} parts done`,
    })
  }
  const readPart = async (from: number, to: number, context: number, slot: number, again = true): Promise<Part> => {
    const pages = Array.from({ length: to - from + 1 + context }, (_, n) => from - context + n)
    const pdf = byText ? undefined : await cutPages(source, pages, survey.sheets)
    const attachment: Attachment = pdf ? { pdf: base64(pdf), pages } : { lines: source.lines.filter(l => l.page >= pages[0] && l.page <= to) }
    if ('lines' in attachment && !attachment.lines.length) return { items: [] }
    const request = chunkRequest({
      from, to, context, scanned: source.scanned, twoUp, conventions: survey.conventions, attachment,
      characters: survey.characters.map(c => ({ name: c.name, aliases: c.aliases ?? [] })),
    })
    const expect = (to - from + 1) * (twoUp ? 5200 : 2600)
    try {
      // A request may be 32 MB, and base64 adds a third.
      if (pdf && pdf.length > 23e6) throw new Unusable('long')
      return { items: await call(request, json => fixPages(readChunk(json), from, to, context, twoUp), chars => { streamed.set(slot, chars / expect); report() }) }
    } catch (e) {
      if (!(e instanceof Unusable)) throw e
      // Too long, declined or malformed. Smaller pieces usually get through, and lose less if one doesn't.
      if (to > from) {
        const mid = Math.floor((from + to) / 2)
        const a = await readPart(from, mid, context, slot, again), b = await readPart(mid + 1, to, 1, slot, again)
        return { items: mergeChunks([{ from, to: mid, items: a.items }, { from: mid + 1, to, items: b.items }]), ...((a.rough || b.rough) && { rough: true }) }
      }
      if (e.reason === 'malformed' && again) return readPart(from, to, context, slot, false)
      return roughPart(source, from, to)
    }
  }

  report()
  await fewAtOnce(parts.filter(p => !saved.parts[p.from]), async (p, slot) => {
    try {
      saved.parts[p.from] = await readPart(p.from, p.to, p.context, slot)
      keep()
    } finally { streamed.delete(slot); report() }
  })

  const items = mergeChunks(parts.map(p => ({ from: p.from, to: p.to, items: saved.parts[p.from].items })))
  if (!items.some(i => i.kind === 'line')) throw new ScriptError('not_a_script', 'Claude found no speeches in that file.')
  const warnings: string[] = []
  const rough = parts.filter(p => saved.parts[p.from].rough)
  if (rough.length) warnings.push(`Claude couldn’t read part of ${rough.map(p => `pages ${p.from}–${p.to}`).join(', ')}. Those lines are marked, so check them against your script.`)

  // ----- sections
  if (!saved.sections) {
    say({ stage: 'sections', fraction: 0.9, done: total, total, spent: saved.spent, message: 'Finding the scenes' })
    try {
      saved.sections = await call(sectionRequest(sectionInput(survey.title, items)), json => readSections(json, items))
      keep()
    } catch (e) {
      // The reading is done and paid for. Plain cuts are better than losing it.
      if (signal?.aborted) throw e
      warnings.push('The long acts were cut by length, because Claude couldn’t suggest scene breaks this time.')
    }
  }

  say({ stage: 'checking', fraction: 0.97, done: total, total, spent: saved.spent, message: 'Checking every word against the script' })
  const made = assemble({
    title: survey.title || titleFromFile(source.name), author: survey.author, cast: survey.characters, items,
    sections: saved.sections ?? proposeSections(items), narrator: survey.narrator,
    source: { file: source.name, readBy: 'claude', at: Date.now() },
  })
  const checked = check(unpaged(made.play, source.paged), { ...source, lines: withoutFurniture(source.lines, source.paged) }, { pages: survey })
  warnings.push(...made.warnings, ...checked.warnings)

  // ----- acting notes
  let play = checked.play
  if (acting) {
    // Item ids are counted off in order, so they come out the same each time the same reading is put together.
    const before = saved.spent
    let why = ''
    try {
      await directPlay(withNotes(play, saved.acting ?? {}), {
        apiKey: opts.apiKey, signal,
        onPart: notes => { saved.acting = { ...saved.acting, ...notes } },
        onProgress: p => {
          saved.spent = before + p.spent
          if (saved.acting) keep()
          say({ stage: 'acting', done: p.done, total: p.total, spent: saved.spent, fraction: 0.75 + 0.24 * p.fraction, message: 'Giving the cast their notes' })
        },
      })
    } catch (e) {
      if (signal?.aborted) throw e
      if (e instanceof ScriptError) why = ` ${e.message}`
    }
    play = withNotes(play, saved.acting ?? {})
    const bare = withoutNotes(play)
    if (bare) warnings.push(`${bare === 1 ? 'One line has' : `${bare} lines have`} no acting notes yet, so the voices will read ${bare === 1 ? 'it' : 'them'} plainly.${why}`)
  }
  say({ stage: 'done', fraction: 1, done: total, total, spent: saved.spent, message: 'Ready' })
  return { play, warnings }
}

// ---------- calling Claude ----------

/** Runs a few jobs at a time. After a failure, calls under way are left to finish because they are already paid for. */
export async function fewAtOnce<T>(jobs: T[], run: (job: T, slot: number) => Promise<void>): Promise<void> {
  const queue = [...jobs]
  let failed = false, failure: unknown
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async (_, slot) => {
    while (queue.length && !failed) {
      try { await run(queue.shift()!, slot) } catch (e) { if (!failed) failure = e; failed = true }
    }
  }))
  if (failed) throw failure
}

/** The call went through but its answer can't be used. */
export class Unusable extends Error {
  constructor(readonly reason: 'refused' | 'long' | 'malformed') { super(reason) }
}

let sdk: typeof import('@anthropic-ai/sdk') | undefined
export async function connect(apiKey: string): Promise<Anthropic> {
  sdk ??= await import('@anthropic-ai/sdk')
  // The key is the user's own and stays on their device, which is the case this switch is for.
  return new sdk.default({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 3 })
}

/** Answers that can't be used come back as an error with their price, since they cost the same. */
export async function ask<T>(client: Anthropic, request: Request, read: (json: unknown) => T, signal?: AbortSignal, onText?: (chars: number) => void): Promise<{ value: T | Error; usage: number }> {
  let message: Anthropic.Beta.BetaMessage
  try {
    signal?.throwIfAborted()
    const stream = client.beta.messages.stream(request, { signal })
    let chars = 0
    if (onText) stream.on('text', delta => onText((chars += delta.length)))
    message = await stream.finalMessage()
  } catch (e) { throw friendly(e, signal) }
  const u = message.usage
  const usage = (u.input_tokens + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.05) * DOLLARS_IN + u.output_tokens * DOLLARS_OUT
  if (message.stop_reason === 'refusal') return { value: new Unusable('refused'), usage }
  if (message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded') return { value: new Unusable('long'), usage }
  // Anything else that isn't end_turn, "schema_enforcement_failed" included, may be cut-off JSON.
  if (message.stop_reason !== 'end_turn') return { value: new Unusable('malformed'), usage }
  // After a fallback the answer is the last text block.
  const text = message.content.findLast(b => b.type === 'text')
  try {
    return { value: read(JSON.parse(text?.type === 'text' ? text.text : '')), usage }
  } catch (e) { return { value: e instanceof ScriptError ? e : new Unusable('malformed'), usage } }
}

function friendly(e: unknown, signal?: AbortSignal): unknown {
  if (!sdk) return e
  const cause = { cause: e }
  if (signal?.aborted || e instanceof sdk.APIUserAbortError) return new ScriptError('cancelled', 'Stopped. What’s done so far is kept.', cause)
  if (e instanceof sdk.AuthenticationError) return new ScriptError('key', 'Anthropic didn’t accept that key. Check it in Settings.', cause)
  if (e instanceof sdk.PermissionDeniedError) return new ScriptError('key', 'That key isn’t allowed to use Claude Opus 5.6. Check its permissions in the Claude Console.', cause)
  if (e instanceof sdk.RateLimitError) return new ScriptError('busy', 'Your Anthropic account has hit its limit for now. Wait a minute, then carry on from where it stopped.', cause)
  if (e instanceof sdk.APIConnectionError) return new ScriptError('offline', 'The connection dropped. Carry on when you’re back online; what’s done so far is kept.', cause)
  if (e instanceof sdk.APIError) {
    const detail = String((e.error as { error?: { message?: unknown } } | undefined)?.error?.message ?? e.message)
    if (e.status === 402 || e.type === 'billing_error' || /credit balance/i.test(detail))
      return new ScriptError('credit', 'Your Anthropic account is out of credit. Add some in the Claude Console, then carry on from where it stopped.', cause)
    if (e.status === undefined || e.status >= 500) return new ScriptError('busy', 'Claude is busy just now. Try again in a minute; what’s done so far is kept.', cause)
    return new ScriptError('failed', `Claude couldn’t take that request: ${detail.slice(0, 200)}`, cause)
  }
  // "Stream ended without…": the answer stopped half-way.
  if (e instanceof sdk.AnthropicError) return new ScriptError('offline', 'The connection dropped. Carry on when you’re back online; what’s done so far is kept.', cause)
  return e
}

/** A page Claude wouldn't or couldn't return, read by the rules and marked for checking. */
function roughPart(source: Source, from: number, to: number): Part {
  const note = 'Claude couldn’t read this page, so check this against your script.'
  const lines = source.lines.filter(l => l.page >= from && l.page <= to)
  const items = source.hasText ? quickItems(lines, { kind: source.kind, paged: source.paged, whole: true }).items : []
  if (!items.length) return { rough: true, items: [{ kind: 'dir', text: `Page ${from} is missing here.`, page: from, unsure: note }] }
  return { rough: true, items: items.map(i => (i.kind === 'line' || i.kind === 'dir' ? { ...i, unsure: i.unsure ?? note } : i)) }
}

// ---------- reading Claude's answers ----------

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const arr = (v: unknown): unknown[] => { if (!Array.isArray(v)) throw new Error('expected a list'); return v }

function readBrief(v: Obj): VoiceBrief {
  const pick = <T extends string>(x: unknown, all: readonly T[], other: T) => (all.includes(x as T) ? (x as T) : other)
  return {
    gender: pick<Gender>(v.gender, ['female', 'male', 'neutral'], 'neutral'),
    age: pick<Age>(v.age, ['child', 'young', 'middle', 'old'], 'middle'),
    traits: arr(v.traits).map(str).filter(Boolean).slice(0, 5),
    ...(str(v.accent) && { accent: str(v.accent) }), ...(str(v.evidence) && { evidence: str(v.evidence) }),
  }
}

/** `seen` when Claude had the pages themselves: from text it can't know how they sit. */
function readSurvey(json: unknown, source: Source, seen: boolean): Survey {
  if (!isObj(json) || !isObj(json.narrator)) throw new Error('not a survey')
  if (json.kind === 'passage_list') throw sidesListError()
  if (json.kind === 'other') throw new ScriptError('not_a_script', 'Claude found no dialogue in that file. Is it the right one?')
  const page = (v: unknown, other: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= source.pages ? (v as number) : other)
  let from = page(json.first_page, 1), to = page(json.last_page, source.pages)
  if (to < from) { from = 1; to = source.pages }
  const sheets = seen ? readSheets(json) : undefined
  return {
    ...(sheets && { sheets }),
    title: str(json.title), ...(str(json.author) && { author: str(json.author) }), from, to, conventions: str(json.conventions),
    characters: arr(json.characters).filter(isObj).filter(c => str(c.name)).map(c => ({
      name: str(c.name), aliases: arr(c.aliases).map(str).filter(Boolean),
      ...(str(c.description) && { description: str(c.description) }), ...(str(c.played_by) && { playedBy: str(c.played_by) }), brief: readBrief(c),
    })),
    narrator: readBrief(json.narrator),
  }
}

export function readSheets(v: Record<string, unknown>): Sheets | undefined {
  const turn = ([90, 180, 270] as const).find(t => t === v.turn) ?? 0
  const twoUp = v.two_up === true
  const fold = Number(v.fold)
  return turn || twoUp ? { turn, twoUp, fold: fold >= 30 && fold <= 70 ? fold / 100 : 0.5 } : undefined
}

export function readChunk(json: unknown): RawItem[] {
  if (!isObj(json)) throw new Error('not a chunk')
  const items = arr(json.items).filter(isObj).map((i): RawItem | undefined => {
    const page = Number.isInteger(i.page) ? { page: i.page as number } : {}
    const unsure = str(i.unsure) ? { unsure: str(i.unsure) } : {}
    if (i.kind === 'line') return {
      kind: 'line', speakers: arr(i.speakers).map(str).filter(Boolean), ...page, ...unsure,
      segs: arr(i.parts).filter(isObj).map(p => ({ k: p.is === 'direction' ? 'dir' as const : 'say' as const, t: str(p.text) })).filter(s => s.t),
    }
    if (!str(i.text)) return undefined
    if (i.kind === 'act') return { kind: 'act', text: str(i.text), ...page }
    if (i.kind === 'scene') return { kind: 'scene', text: str(i.text), ...page }
    return { kind: 'dir', text: str(i.text), ...page, ...unsure }
  }).filter(i => i !== undefined)
  const first = items[0]
  if (json.continues === true && first?.kind === 'line') first.continues = true
  return items
}

/** Pages counted from the front of the attachment, or read off the paper, would make good lines look like strays. */
export function fixPages(items: RawItem[], from: number, to: number, context: number, twoUp = false): RawItem[] {
  const shift = from - context - 1
  const ways = [(p: number) => p, (p: number) => p + shift, ...(twoUp ? [(p: number) => Math.ceil(p / 2) + shift] : [])]
  for (const way of ways) {
    const fits = items.filter(i => i.page === undefined || (way(i.page) >= from && way(i.page) <= to)).length
    if (fits < items.length * 0.6) continue
    return way === ways[0] ? items : items.map(i => (i.page === undefined ? i : { ...i, page: way(i.page) }))
  }
  return items.map(({ page: _, ...i }) => i as RawItem)
}

// ---------- sections ----------

const wordsIn = (i: RawItem) => (i.kind === 'line' ? i.segs.filter(s => s.k === 'say').map(s => s.t).join(' ') : i.kind === 'dir' ? i.text : '').split(/\s+/).length
/** Speech at about 150 words a minute, with a breath at each change of speaker. */
const minutesOf = (items: RawItem[]) => items.reduce((n, i) => n + (i.kind === 'line' ? wordsIn(i) / 150 + 0.02 : i.kind === 'dir' ? 0.06 : 0), 0)

/** Stretches between the script's own headings, as ranges of item indexes. */
function blocksOf(items: RawItem[]): { heading: string; from: number; to: number }[] {
  const out: { heading: string; from: number; to: number }[] = []
  let act = '', scene = '', fresh = true
  items.forEach((i, n) => {
    if (i.kind === 'act') { act = i.text; scene = ''; fresh = true } else if (i.kind === 'scene') { scene = i.text; fresh = true } else if (fresh) {
      out.push({ heading: [act, scene].filter(Boolean).join(', ') || 'The play', from: n, to: n })
      fresh = false
    } else out.at(-1)!.to = n
  })
  return out
}

export function sectionInput(title: string, items: RawItem[]): Parameters<typeof sectionRequest>[0] {
  const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}… (${s.split(/\s+/).length} words)`)
  return {
    title,
    rows: items.map((i, n) => {
      if (i.kind === 'act' || i.kind === 'scene') return `=== ${i.text} ===`
      if (i.kind === 'dir') return `[${n}] (${cut(i.text.replace(/\s+/g, ' '), 200)})`
      return `[${n}] ${i.speakers.join(' & ')}: ${cut(i.segs.map(s => s.t).join(' ').replace(/\s+/g, ' '), 140)}`
    }),
    blocks: blocksOf(items).map(b => ({ ...b, minutes: minutesOf(items.slice(b.from, b.to + 1)) })),
  }
}

const curly = (s: string) => s.replace(/(\p{L})'/gu, '$1’')
export function readSections(json: unknown, items: RawItem[]): Section[] {
  if (!isObj(json)) throw new Error('not sections')
  const given = arr(json.sections).filter(isObj).filter(s => Number.isInteger(s.start) && str(s.title))
    .map(s => ({ start: s.start as number, title: curly(str(s.title).replace(/\.$/, '')), summary: curly(str(s.summary)) }))
    .sort((a, b) => a.start - b.start)
  const out = new Map<number, Section>()
  for (const b of blocksOf(items)) {
    // Each block starts with a section of its own, even if Claude pointed at the heading or an item late.
    const own = given.filter(s => s.start <= b.to && (s.start >= b.from || items.slice(s.start, b.from).every(i => i.kind === 'act' || i.kind === 'scene')))
    own.forEach((s, n) => { const start = n ? s.start : b.from; if (!out.has(start)) out.set(start, { ...s, start }) })
    if (!own.length) proposeSections(items.slice(b.from, b.to + 1)).forEach(s => out.set(b.from + s.start, { ...s, start: b.from + s.start }))
  }
  if (!given.length) throw new Error('no sections')
  const all = [...out.values()].sort((a, b) => a.start - b.start)
  // A stretch left far too long to rehearse is cut by rule, keeping its title for the first piece.
  return all.flatMap((s, n) => {
    const own = items.slice(s.start, all[n + 1]?.start).filter(i => i.kind !== 'act' && i.kind !== 'scene')
    if (own.filter(i => i.kind === 'line').length < 100 || minutesOf(own) < 14) return [s]
    return proposeSections(own).map((p, k) => (k ? { ...p, start: s.start + p.start } : s))
  })
}

// ---------- pages and bytes ----------

/** A scan with no text is surveyed from a sample: the front in full, then a spread, then the end. */
export function surveyPages(pages: number, max = 40): number[] {
  if (pages <= max) return Array.from({ length: pages }, (_, i) => i + 1)
  const front = 18, back = 4, spread = max - front - back
  const middle = Array.from({ length: spread }, (_, i) => front + Math.round(((i + 1) * (pages - back - front)) / (spread + 1)))
  return [...new Set([...Array.from({ length: front }, (_, i) => i + 1), ...middle, ...Array.from({ length: back }, (_, i) => pages - back + 1 + i)])].sort((a, b) => a - b)
}

const cutPages = async (source: Source, pages: number[], sheets?: Sheets) => {
  try {
    return await extractPages(source.bytes, pages, sheets)
  } catch (cause) {
    throw new ScriptError('broken', 'The pages in that PDF wouldn’t come apart. Open it, print it to a new PDF, then add that one.', { cause })
  }
}

export function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** FNV-1a. Only has to tell one script from another. */
function fingerprint(bytes: Uint8Array): string {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193)
  return `${(h >>> 0).toString(36)}${bytes.length.toString(36)}`
}
