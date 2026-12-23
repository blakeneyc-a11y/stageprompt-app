/** How lines are broken up, hidden, scheduled and counted. */
import { grade } from './grade'
import { ARTICLES, FUNCTION, PRONOUNS, SOFT } from './words'
import { isLine, isMine, spoken, type Attempt, type Item, type LineItem, type LineProgress, type Play, type Scene } from './types'

// ---- breaking a speech into phrases ----

const ABBREV = /^["“‘'(]*(mr|mrs|ms|dr|st|prof|sgt|capt|lt|col|gen|rev|jr|sr|no|vs|\p{L})\.$/iu
const JOINING = /^(and|but|or|nor|because|when|while|if|so|until|till|unless|although|though|who|which|that|where|since|before|after|as|than)$/i
const PLACING = /^(to|in|on|at|by|for|from|with|without|into|over|under|about|through|of|like)$/i

/** How natural a pause is after word i: 0 full stop … 5 nowhere to breathe. */
function pause(words: string[], i: number): number {
  const w = words[i], next = (words[i + 1] ?? '').replace(/^\P{L}+/u, '')
  const end = w.replace(/["'”’)\]]+$/, '')
  if (/[.!?…]$/.test(end) && !(ABBREV.test(end) && end !== 'I.')) return /…$|\.\.$/.test(end) && /^\p{Ll}/u.test(next) ? .4 : 0
  if (/[;:—–]$|--$/.test(end) || /^[—–(]/.test(words[i + 1] ?? '')) return .3
  if (/,$/.test(end)) return .6
  if (JOINING.test(next)) return 1.6
  if (PLACING.test(next)) return 2.6
  return 5
}

/** Phrases of roughly 5–14 words. Joined with ' ' they give the text back exactly. */
export function chunkSpeech(text: string): string[] {
  const words = text.split(' ')
  const n = words.length
  const breaks = words.map((_, i) => i === n - 1 ? 0 : pause(words, i))
  const real = words.map(w => (/[\p{L}\p{N}]/u.test(w) ? 1 : 0))
  const best = new Array<number>(n + 1).fill(Infinity), from = new Array<number>(n + 1).fill(0)
  best[0] = 0
  for (let s = 0; s < n; s++) {
    let len = 0, stops = 0
    for (let e = s; e < n && len <= 30; e++) {
      len += real[e]
      const full = (s === 0 || breaks[s - 1] === 0) && breaks[e] === 0
      const size = len < 3 ? (full ? 2.2 : 100) : len < 5 ? (full ? .7 : 2) : len <= 14 ? Math.abs(len - 9) * .05 : (len - 14) * 1.5
      const cost = best[s] + size + breaks[e] + stops * .8
      if (cost < best[e + 1]) { best[e + 1] = cost; from[e + 1] = s }
      if (breaks[e] === 0) stops++
    }
  }
  const out: string[] = []
  for (let e = n; e > 0; e = from[e]) out.unshift(words.slice(from[e], e).join(' '))
  return out
}

// ---- hiding words ----

const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*['’]?/gu

/** "Don't say preoccupied;" → "D… s… p…;" */
export function initials(text: string): string {
  return text.replace(WORD, (w, at: number) => {
    const letters = Array.from(w)
    if (letters.length === 1) return w
    // The last ’ may close a quotation rather than belong to the word (goin’).
    const closes = /['’]$/.test(w) && /(^|[\s—–("“])['‘](?!\s)/.test(text.slice(0, at))
    const gap = /^(…|\.\.)/.test(text.slice(at + w.length)) ? ' ' : ''
    return `${letters[0]}…${closes ? w.slice(-1) : ''}${gap}`
  })
}

const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

/**
 * Hides a growing share of the words, small ones first. Pieces joined with '' give the text back; spaces and
 * punctuation are pieces of their own and never hidden. Raising the level only ever hides more.
 */
export function fade(text: string, level: number, seed: string | number): { t: string; hidden: boolean }[] {
  const out: { t: string; hidden: boolean }[] = []
  const order: { at: number; rank: number }[] = []
  let last = 0
  for (const m of text.matchAll(WORD)) {
    if (m.index > last) out.push({ t: text.slice(last, m.index), hidden: false })
    const w = m[0].toLowerCase().replace(/’/g, "'"), plain = w.replace(/'.*/, '')
    const little = [ARTICLES, FUNCTION, PRONOUNS, SOFT].some(s => s.has(w) || s.has(plain))
    order.push({ at: out.length, rank: (little ? 0 : 1) + hash(`${seed}:${order.length}:${w}`) })
    out.push({ t: m[0], hidden: false })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ t: text.slice(last), hidden: false })
  const count = Math.round(Math.min(1, Math.max(0, level || 0)) * order.length)
  for (const { at } of order.sort((a, b) => a.rank - b.rank || a.at - b.at).slice(0, count)) out[at].hidden = true
  return out
}

// ---- spaced repetition, sized for a few weeks of rehearsal ----

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
/** Wait before a line is due again, by box. */
export const WAITS = [MIN, 10 * MIN, 4 * HOUR, DAY, 3 * DAY, 7 * DAY]
const KEEP = 100
const SOLID = 3

export function recordAttempt(prev: LineProgress | undefined, lineId: string, attempt: Attempt): LineProgress {
  const was = prev?.box ?? 0
  const helped = attempt.prompted || attempt.help === 'full'
  const { score, at } = attempt
  let box = was
  if (score < 70) box = Math.max(0, Math.min(was - 1, 2))
  else if (attempt.prompted && was >= SOLID) box = was - 1 // it had been solid; needing a prompt means it has slipped
  else if (score >= 90) {
    if (helped) box = Math.max(was, Math.min(2, was + 1))
    else if (!prev?.attempts.length && attempt.help === 'hidden') box = 2 // came in knowing it
    // Past "solid", running it again within the hour proves nothing: wait until it is due.
    else if (was < SOLID || at >= (prev?.due ?? 0)) box = Math.min(5, was + 1)
  }
  // Nor does reading it off the page, however long it has been.
  const early = box === was && was >= SOLID && score >= 90 && (at < (prev?.due ?? 0) || helped)
  return {
    lineId, box,
    due: early ? prev!.due : at + (score < 90 ? Math.min(WAITS[box], 10 * MIN) : WAITS[box]),
    attempts: [...(prev?.attempts ?? []), attempt].slice(-KEEP),
  }
}

const inPrint = (p: Play) => JSON.stringify([p.title, p.characters.map(c => [c.id, c.name]), p.scenes.map(s => [s.id, s.title, s.items.map(i => [i.id, !!i.cut, isLine(i) ? [i.who, i.segs.map(x => x.k + x.t)] : i.text])])])
/** Whether the script reads the same: voices, notes and progress aside. */
export const sameScript = (a: Play, b: Play) => (a.scenes === b.scenes && a.characters === b.characters && a.title === b.title) || inPrint(a) === inPrint(b)

/** Lines whose words are no longer the ones that were learned. New commas don't count. */
export function reworded(before: Play, after: Play): Set<string> {
  const old = new Map(before.scenes.flatMap(s => s.items).filter(isLine).map(l => [l.id, spoken(l)]))
  return new Set(after.scenes.flatMap(s => s.items).filter(isLine).filter(l => { const a = old.get(l.id), b = spoken(l); return a !== undefined && a !== b && !!b && grade(b, a).score < 100 }).map(l => l.id))
}
/** The words have changed: what was solid has to be learned again, and goes at the old words don't help. */
export const relearn = (p: LineProgress): LineProgress => ({ ...p, box: Math.min(p.box, 1), due: 0, attempts: p.attempts.slice(-1) })

export type Status = 'new' | 'learning' | 'shaky' | 'solid'
export function status(p?: LineProgress): Status {
  const last = p?.attempts[p.attempts.length - 1]
  if (!p || !last) return 'new'
  if (last.score < 70 || last.prompted) return 'shaky'
  if (p.box >= SOLID) return last.score >= 90 ? 'solid' : 'shaky'
  return 'learning'
}

/** The n lines most worth running now: due ones (weakest first), then unseen ones in script order, then whatever is due soonest. */
export function pickCues(lines: LineItem[], progress: Map<string, LineProgress>, now: number, n: number): LineItem[] {
  const rows = lines.filter(l => spoken(l)).map((line, i) => {
    const p = progress.get(line.id)
    const seen = !!p?.attempts.length
    return { line, i, box: p?.box ?? 0, due: p?.due ?? 0, group: !seen ? 1 : p!.due <= now ? 0 : 2 }
  })
  rows.sort((a, b) => a.group - b.group || (a.group === 0 ? a.box - b.box || a.due - b.due : a.group === 2 ? a.due - b.due : 0) || a.i - b.i)
  return rows.slice(0, Math.max(0, n)).map(r => r.line)
}

// ---- finding my way around the script ----

export const countWords = (text: string) => text.match(WORD)?.length ?? 0

export const myLines = (scene: Scene, me: string[] | undefined): LineItem[] =>
  scene.items.filter(i => isMine(i, me)).filter(l => spoken(l))

export type Speech = { scene: Scene; line: LineItem; words: number }
export const LONG_SPEECH = 40
export const speeches = (play: Play): Speech[] =>
  play.scenes.flatMap(scene => myLines(scene, play.me).map(line => ({ scene, line, words: countWords(spoken(line)) }))).filter(s => s.words >= LONG_SPEECH)

export type SceneStats = { lines: number; solid: number; shaky: number; learning: number; new: number; /** 0–100; 100 only when every line is solid */ pct: number }
export function sceneStats(scene: Scene, me: string[] | undefined, progress: Map<string, LineProgress>): SceneStats {
  const s: SceneStats = { lines: 0, solid: 0, shaky: 0, learning: 0, new: 0, pct: 0 }
  let sum = 0
  for (const line of myLines(scene, me)) {
    const p = progress.get(line.id), st = status(p)
    s.lines++
    s[st]++
    sum += st === 'solid' ? 1 : st === 'new' ? 0 : Math.min(p!.box, 2) * .3
  }
  if (s.lines) s.pct = Math.floor(100 * sum / s.lines + 1e-9)
  return s
}

/**
 * What to play before asking for a line: the last thing someone else says, plus the line before it when that cue is
 * too short to place ("Yes."). When my own line comes straight before, it is included last, or the cue would lead to the wrong line.
 * With `play`, the first line of a section is cued by the end of the one before, as it is on the night.
 */
export function cueFor(scene: Scene, lineId: string, me?: string[], play?: Play): Item[] {
  const at = scene.items.findIndex(i => i.id === lineId)
  const target = scene.items[at]
  if (!target || !isLine(target)) return []
  const before = scene.items.slice(0, at)
  let lines = before.filter(isLine).filter(l => spoken(l))
  if (!lines.length && play) lines = leadIn(play, scene)
  const last = lines[lines.length - 1]
  if (!last) {
    const dir = before.filter(i => !isLine(i)).pop()
    return dir ? [dir] : []
  }
  const own = last.who.every(w => me ? me.includes(w) : target.who.includes(w))
  const wantsTwo = own || countWords(spoken(last)) <= 3
  return wantsTwo ? lines.slice(-2) : [last]
}

/** Everything said in the section before this one. An act break is an interval, so nothing carries over it. */
export function leadIn(play: Play, scene: Scene): LineItem[] {
  const prev = play.scenes[play.scenes.findIndex(s => s.id === scene.id) - 1]
  return prev && prev.act === scene.act ? prev.items.filter(isLine).filter(l => spoken(l)) : []
}

/** The play as this production does it: cut lines gone. Everything but the script page works from this. */
export const asStaged = (play: Play): Play => play.scenes.some(s => s.items.some(i => i.cut))
  ? { ...play, scenes: play.scenes.map(s => ({ ...s, items: s.items.filter(i => !i.cut) })) }
  : play
