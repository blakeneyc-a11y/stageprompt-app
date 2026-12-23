import { type LineItem, type Play, isLine } from '../core/types'
import type { Source } from './files'
import { headingOf, isBreak, isEnding } from './headings'
import { editDistance, nameKey } from './names'

type Token = { w: string; at: number }
type Options = {
  /** Pages that hold the play itself. */
  pages?: { from: number; to: number }
}

const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[’‘`´]/g, "'")
const wordsOf = (s: string) =>
  plain(s).split(/[\s\-–—\u00ad\u00ac/…]+|\.{2,}/).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)

/**
 * Compares the finished play with the text behind the file: flags spoken words the script doesn't have,
 * and names pages where the script says something no line covers.
 */
export function check(play: Play, source: Pick<Source, 'lines' | 'scanned' | 'paged' | 'hasText'>, opts: Options = {}): { play: Play; warnings: string[] } {
  if (!source.hasText) return { play, warnings: [] }
  const rough = source.scanned
  const lines = source.lines.filter(l =>
    !opts.pages || (l.page >= opts.pages.from && l.page <= opts.pages.to))
  const src: Token[] = []
  lines.forEach((l, at) => {
    // A word broken over two lines counts once, on the line where it starts.
    const prev = lines[at - 1]
    const ws = wordsOf(l.text)
    if (prev && /\p{L}[-\u00ad\u00ac]$/u.test(prev.text) && /^\p{Ll}/u.test(l.text) && src.length && ws.length) src.at(-1)!.w += ws.shift()
    for (const w of ws) src.push({ w, at })
  })
  const items = play.scenes.flatMap(s => s.items)
  const out: (Token & { spoken: boolean })[] = []
  items.forEach((it, at) => {
    if (isLine(it)) for (const s of it.segs) for (const w of wordsOf(s.t)) out.push({ w, at, spoken: s.k === 'say' })
    else for (const w of wordsOf(it.text)) out.push({ w, at, spoken: false })
  })
  if (!src.length || !out.length) return { play, warnings: [] }

  const a = out.map(t => t.w), b = src.map(t => t.w)
  const toSrc = align(a, b, rough)
  const toOut = new Int32Array(b.length).fill(-1)
  toSrc.forEach((j, i) => { if (j >= 0) toOut[j] = i })
  const allSrc = b.join(''), allOut = a.join('')

  const names = new Set(play.characters.flatMap(c => [c.name, ...(c.aliases ?? [])]).flatMap(wordsOf))
  /** Words that only look unmatched: split differently, or printed in another order. */
  const settle = (from: Int32Array, mine: string[], theirs: string[], all: string, pieces: (i: number, end: number) => [number, number][]) => {
    const bad = new Uint8Array(mine.length)
    for (let i = 0; i < mine.length; i++) {
      if (from[i] >= 0) continue
      let end = i
      while (end < mine.length && from[end] < 0) end++
      const lo = i ? from[i - 1] + 1 : 0, hi = end < mine.length ? from[end] : theirs.length
      const run = mine.slice(i, end).join('')
      const around = hi - lo < 400 ? theirs.slice(Math.max(0, lo - 1), hi + 1).join('') : ''
      const close = around.includes(run) || (rough && around.length < 300 && run.length > 5 && similarInside(run, theirs.slice(lo, hi).join('')))
      if (!close) for (const [p, q] of pieces(i, end)) if (q - p < 4 || !all.includes(mine.slice(p, q).join(''))) bad.fill(1, p, q)
      i = end
    }
    return bad
  }
  // Speakers' names stand between the speeches in the script but not in the play, so look speech by speech.
  const split = (at: (k: number) => boolean, width: 0 | 1) => (i: number, end: number) => {
    const out: [number, number][] = []
    let start = i
    for (let k = i + 1 - width; k <= end; k++) if (k === end || at(k)) { if (k > start) out.push([start, k]); start = k + width }
    return out
  }
  const extra = settle(toSrc, a, b, allSrc, split(k => out[k].at !== out[k - 1].at, 0))
  const missed = settle(toOut, b, a, allOut, split(k => names.has(b[k]), 1))

  // ----- words in the play that the script doesn't have
  const strange = new Map<number, string[]>(), length = new Map<number, number>()
  out.forEach((t, i) => {
    if (!t.spoken) return
    length.set(t.at, (length.get(t.at) ?? 0) + 1)
    if (extra[i]) strange.set(t.at, [...(strange.get(t.at) ?? []), t.w])
  })
  const flags = new Map<number, string>()
  for (const [at, ws] of strange) {
    // OCR misreads the odd word on every page, so in a scan only a real stretch of them means anything.
    if (rough && (ws.length < 3 || ws.length < length.get(at)! * 0.3)) continue
    const some = [...new Set(ws)].slice(0, 5).join(' ')
    flags.set(at, `${ws.length === 1 ? 'This word isn’t' : 'These words aren’t'} in the script here: “${some}${ws.length > 5 ? '…' : ''}”.`)
  }
  const warnings: string[] = []
  const lineCount = items.filter(isLine).length
  if (flags.size > Math.max(8, lineCount * 0.25)) {
    flags.clear()
    warnings.push('The text behind this file is too rough to check the lines against, so skim them against your copy.')
    return { play, warnings }
  }

  // ----- words in the script that no line covers
  const total = new Map<number, number>(), lost = new Map<number, number>()
  src.forEach((t, j) => {
    if (names.has(t.w)) return
    total.set(t.at, (total.get(t.at) ?? 0) + 1)
    if (missed[j]) lost.set(t.at, (lost.get(t.at) ?? 0) + 1)
  })
  type Gap = { at: number; page: number; text: string; words: number; speech: boolean }
  const gaps: Gap[] = []
  let open: Gap | undefined
  const labels = new Set(play.characters.flatMap(c => [c.name, ...(c.aliases ?? [])]).map(nameKey))
  const titles = new Set(play.scenes.map(s => nameKey(s.title)))
  /** Words straight after a speaker's name, on the same line or the one below it. */
  const isSpeech = (at: number) =>
    labels.has(nameKey(lines[at - 1]?.text ?? '')) || labels.has(nameKey(/^(.{1,40}?)(?:[:.]\s|\t)/.exec(lines[at].text)?.[1] ?? ''))
  lines.forEach((l, at) => {
    const n = total.get(at) ?? 0
    if (!n && open) return
    const gone = n > 0 && (lost.get(at) ?? 0) >= n * 0.6 && !headingOf(l.text) && !isBreak(l.text) && !isEnding(l.text) && !titles.has(nameKey(l.text)) && !/^\W*\d+\W*$/.test(l.text)
    if (!gone) { open = undefined; return }
    if (!open || open.page !== l.page) gaps.push((open = { at, page: l.page, text: l.text, words: 0, speech: isSpeech(at) && lost.get(at) === n }))
    else if (open.text.length < 60) open.text += ` ${l.text}`
    open.words += lost.get(at)!
  })
  // One or two lost words are usually a quirk of the layout, unless they are somebody's whole line: "No."
  // The title page isn't part of the play, so what stands before the first words that match isn't missed.
  const start = lines.findIndex((_, at) => (total.get(at) ?? 0) >= 4 && (lost.get(at) ?? 0) < total.get(at)! * 0.6)
  const real = gaps.filter(g => g.at >= start || g.speech).filter(g => g.words >= (rough ? 6 : 3) || (!rough && g.speech))
  for (const g of real.slice(0, 12)) {
    const quote = g.text.length > 60 ? `${g.text.slice(0, 60).replace(/\s+\S*$/, '')}…` : g.text
    warnings.push(source.paged ? `Page ${g.page}: a passage may be missing (“${quote}”).` : `A passage may be missing: “${quote}”.`)
  }
  if (real.length > 12) warnings.push(`${real.length - 12} more passages may be missing. If the script looks thin, try reading it again.`)

  if (!flags.size) return { play, warnings }
  let at = -1
  return {
    warnings,
    play: {
      ...play,
      scenes: play.scenes.map(s => ({
        ...s,
        items: s.items.map(it => {
          at++
          const flag = flags.get(at)
          return flag && isLine(it) ? { ...it, flag: it.flag ? `${it.flag} ${flag}` : flag } satisfies LineItem : it
        }),
      })),
    },
  }
}

function similarInside(run: string, around: string): boolean {
  if (!around) return false
  const max = Math.floor(run.length * 0.3)
  if (editDistance(run, around, max) <= max) return true
  for (let i = 0; i + run.length <= around.length; i += 2) if (editDistance(run, around.slice(i, i + run.length), max) <= max) return true
  return false
}

const same = (x: string, y: string, rough: boolean) => {
  if (x === y) return true
  if (!rough || x.length < 3 || Math.abs(x.length - y.length) > 2) return false
  const max = x.length < 4 ? 1 : x.length < 8 ? 1 : 2
  return editDistance(x, y, max) <= max
}

/** For each word of `a`, its partner in `b` or -1. Order is respected. */
export function align(a: string[], b: string[], rough: boolean): Int32Array {
  const map = new Int32Array(a.length).fill(-1)
  // Runs of three words that occur once in each text pin the two together.
  const once = (xs: string[]) => {
    const seen = new Map<string, number>()
    for (let i = 0; i + 2 < xs.length; i++) {
      const k = `${xs[i]} ${xs[i + 1]} ${xs[i + 2]}`
      seen.set(k, seen.has(k) ? -1 : i)
    }
    return seen
  }
  const inB = once(b)
  const pairs: [number, number][] = []
  for (const [k, i] of once(a)) { const j = inB.get(k); if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]) }
  pairs.sort((x, y) => x[0] - y[0])
  for (const [i, j] of rising(pairs)) for (let k = 0; k < 3; k++) if (map[i + k] < 0) map[i + k] = j + k
  let i = 0, j = 0
  while (i < a.length) {
    if (map[i] >= 0) { j = map[i] + 1; i++; continue }
    let end = i
    while (end < a.length && map[end] < 0) end++
    fill(a, i, end, b, j, end < a.length ? map[end] : b.length, map, rough)
    i = end
  }
  return map
}

/** Longest run of pairs that rises in both texts. */
function rising(pairs: [number, number][]): [number, number][] {
  const tails: number[] = [], back = new Int32Array(pairs.length).fill(-1)
  pairs.forEach(([, j], n) => {
    let lo = 0, hi = tails.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[tails[mid]][1] < j) lo = mid + 1; else hi = mid }
    if (lo) back[n] = tails[lo - 1]
    tails[lo] = n
  })
  const out: [number, number][] = []
  for (let n = tails.at(-1) ?? -1; n >= 0; n = back[n]) out.push(pairs[n])
  return out.reverse()
}

function fill(a: string[], a0: number, a1: number, b: string[], b0: number, b1: number, map: Int32Array, rough: boolean) {
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) map[a0++] = b0++
  while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) map[--a1] = --b1
  const n = a1 - a0, m = b1 - b0
  if (n <= 0 || m <= 0) return
  if (n * m > 4_000_000) {
    // Two long stretches with nothing in common: a greedy pass is enough to tell that.
    for (let i = a0, j = b0; i < a1; i++) {
      const hit = b.slice(j, Math.min(b1, j + 200)).indexOf(a[i])
      if (hit >= 0 && a[i].length > 3) { map[i] = j + hit; j += hit + 1 }
    }
    return
  }
  const w = m + 1, best = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    best[i * w + j] = same(a[a0 + i], b[b0 + j], rough) ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1])
  for (let i = 0, j = 0; i < n && j < m;) {
    if (same(a[a0 + i], b[b0 + j], rough) && best[i * w + j] === best[(i + 1) * w + j + 1] + 1) { map[a0 + i] = b0 + j; i++; j++ }
    else if (best[(i + 1) * w + j] >= best[i * w + j + 1]) i++
    else j++
  }
}
