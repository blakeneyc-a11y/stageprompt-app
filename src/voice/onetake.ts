/**
 * The voices sometimes say a very short line twice ("Why? Why?", "Right here. Right here."). This listens for that and keeps the first go.
 * It works on the clip itself, so ones saved earlier are put right too, with nothing to pay again.
 */
import { alike, sound } from '../core/sound'

/** One word has no business coming in two goes, so a rough likeness will do. A sigh and a word are far further apart. */
const ALIKE = .16
/** More words, more to compare, so a closer match can be asked for. */
const ALIKE_PHRASE = .13
const HOP = .01, BANDS = 18
type Span = { from: number; to: number }

const wordsOf = (plain: string) => plain.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? []
/** Short enough that a voice may say it twice. */
export const isShort = (plain: string) => { const n = wordsOf(plain).length; return n > 0 && n <= 5 }
const NEIGHBOURS = new Set('iI ea Ie oO uo ua oa AY Ae AI Ai UO uU ia uI ue YI'.split(' ').flatMap(p => [p, p[1] + p[0]]))
const near = (a: string, b: string) => a === b || NEIGHBOURS.has(a + b)
/** The vowels on either side of every place a line could be split in two. */
const halves = (w: string[]) => { const v = w.map(x => sound(x).match(/[iIAeaYuoOU]/g)?.join('') ?? ''); return v.slice(1).map((_, i) => [v.slice(0, i + 1).join(''), v.slice(i + 1).join('')] as const) }
/** "Oh, no", "Who? You?", "Come on. Hold on.": the two halves of the line rhyme, and a rhyme sounds much like the same thing twice. */
const rhymes = (w: string[]) => halves(w).some(([a, b]) => a.length === b.length && [...a].filter((c, i) => near(c, b[i])).length * 2 >= a.length)
/** Halves that share a vowel need a closer look at the clip. */
export const echoes = (line: string) => halves(wordsOf(line)).some(([a, b]) => [...a].some(c => [...b].some(d => near(c, d))))
/** Lines this short, and only when no part of them sounds like the rest: in "Oh, no" or "Come on, come on" two goes that sound alike are the line. */
export function mayDouble(plain: string): boolean {
  const w = wordsOf(plain)
  // "Papa" is the same sound twice to begin with.
  if (w.length === 1) return !/\p{L}-\p{L}/u.test(plain) && !/^(\p{L}{2,4})\1$|^m[ao]mm?a$|^p[ao]pp?a$/u.test(w[0])
  return w.length > 1 && w.length <= 5 && w.slice(1).every((x, i) => x !== w[i] && alike(sound(w.slice(0, i + 1).join('')), sound(w.slice(i + 1).join(''))) < .5) && !rhymes(w)
}

/** Where to stop, in seconds, if the same words come twice. `words` is how many the line has; `careful` when parts of it echo each other. */
export function secondGo(x: Float32Array, rate: number, words = 1, careful = false): number | undefined {
  const hop = Math.round(rate * HOP), frames = Math.floor(x.length / hop)
  const db = new Float32Array(frames)
  let peak = -100
  for (let f = 0; f < frames; f++) {
    let s = 0
    for (let i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i]
    db[f] = 10 * Math.log10(s / hop + 1e-10)
    peak = Math.max(peak, db[f])
  }
  if (peak < -50) return
  // Bursts of voice, joined over the little stops inside a word.
  const spans: Span[] = []
  for (let f = 0; f < frames; f++) {
    if (db[f] < peak - 32) continue
    const last = spans.at(-1)
    if (last && f - last.to <= 9) last.to = f + 1
    else spans.push({ from: f, to: f + 1 })
  }
  const bursts = spans.filter(s => s.to - s.from >= 6)
  if (bursts.length < 2) return
  const look = fingerprints(x, rate, hop, frames)
  const loud = (s: Span) => { let m = -100; for (let f = s.from; f < s.to; f++) m = Math.max(m, db[f]); return m }
  const like = (a: Span, b: Span) => {
    const la = a.to - a.from, lb = b.to - b.from
    return la >= 12 && lb >= 12 && la / lb <= 2 && lb / la <= 2 && distance(look.slice(a.from, a.to), look.slice(b.from, b.to)) < ALIKE
  }
  if (words > 1) return wholeTwice(bursts, look, loud, words, careful)
  // A sigh or a laugh may come first, so the pair can start at any burst, and a long word may be several bursts.
  for (let at = 0; at < bursts.length - 1; at++) for (let n = 1; at + 2 * n <= bursts.length; n++) {
    const a = { from: bursts[at].from, to: bursts[at + n - 1].to }, b = { from: bursts[at + n].from, to: bursts[at + 2 * n - 1].to }
    if (!like(a, b)) continue
    // Piece by piece as well, or "ha ha" passes for "ha, why".
    if (n > 1 && bursts.slice(at, at + n).some((s, k) => { const t = bursts[at + n + k]; return distance(look.slice(s.from, s.to), look.slice(t.from, t.to)) > ALIKE })) continue
    // Two short "ha"s are alike too. If something longer is said after them at full voice, that is the word, and these were the laugh.
    let next = at + 2 * n
    while (next + n <= bursts.length && like(a, { from: bursts[next].from, to: bursts[next + n - 1].to })) next += n
    const long = Math.max(...bursts.slice(at, at + 2 * n).map(s => s.to - s.from))
    if (long < 30 && bursts.slice(next).some(s => s.to - s.from > long * 1.2 && loud(s) > Math.max(loud(a), loud(b)) - 14)) continue
    return Math.min(b.from - 2, a.to + 12) * HOP
  }
}

/** A few words said twice fill the clip with two halves that match from end to end, with the longest breath between them. */
function wholeTwice(all: Span[], look: Float32Array[], loud: (s: Span) => number, words: number, careful: boolean): number | undefined {
  const top = Math.max(...all.map(loud)), said = all.filter(s => loud(s) > top - 20)
  let best: { d: number; end: number } | undefined
  for (let k = 1; k < said.length; k++) {
    const a = { from: said[0].from, to: said[k - 1].to }, b = { from: said[k].from, to: said.at(-1)!.to }, gap = b.from - a.to
    const la = a.to - a.from, lb = b.to - b.from
    if (Math.min(la, lb) < 14 * words || la / lb > 1.7 || lb / la > 1.7) continue
    if (said.slice(1).some((s, i) => i + 1 !== k && s.from - said[i].to > gap)) continue
    const d = distance(look.slice(a.from, a.to), look.slice(b.from, b.to))
    if (d < ALIKE_PHRASE && (!best || d < best.d) && !(careful && worst(look.slice(a.from, a.to), look.slice(b.from, b.to)) > .18)) best = { d, end: Math.min(b.from - 2, a.to + 12) * HOP }
  }
  return best?.end
}

/** The shape of the sound every hundredth of a second: how loud each band is, against the average for the frame. */
function fingerprints(x: Float32Array, rate: number, hop: number, frames: number): Float32Array[] {
  const size = 1 << Math.ceil(Math.log2(rate * .025)), win = Float32Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / size))
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700), hz = (m: number) => 700 * (10 ** (m / 2595) - 1)
  const top = mel(Math.min(7000, rate / 2)), low = mel(120), edge = (b: number) => Math.round(hz(low + (top - low) * b / BANDS) * size / rate)
  const re = new Float32Array(size), im = new Float32Array(size)
  return Array.from({ length: frames }, (_, f) => {
    for (let i = 0; i < size; i++) { re[i] = (x[f * hop + i] ?? 0) * win[i]; im[i] = 0 }
    fft(re, im)
    const v = new Float32Array(BANDS)
    let mean = 0
    for (let b = 0; b < BANDS; b++) {
      let s = 0
      const lo = edge(b), hi = Math.max(lo + 1, edge(b + 1))
      for (let k = lo; k < hi; k++) s += re[k] * re[k] + im[k] * im[k]
      v[b] = Math.log(s / (hi - lo) + 1e-7)
      mean += v[b] / BANDS
    }
    let len = 0
    for (let b = 0; b < BANDS; b++) { v[b] -= mean; len += v[b] * v[b] }
    len = Math.sqrt(len) || 1
    for (let b = 0; b < BANDS; b++) v[b] /= len
    return v
  })
}

/** How unlike two stretches are, letting one be said slower than the other. 0 is the same. */
export function distance(a: Float32Array[], b: Float32Array[]): number {
  let row = new Float64Array(b.length + 1).fill(Infinity)
  row[0] = 0
  for (const p of a) {
    const next = new Float64Array(b.length + 1).fill(Infinity)
    for (let j = 1; j <= b.length; j++) {
      let dot = 0
      for (let k = 0; k < BANDS; k++) dot += p[k] * b[j - 1][k]
      const c = 1 - dot
      next[j] = Math.min(row[j - 1] + 2 * c, row[j] + c, next[j - 1] + c)
    }
    row = next
  }
  return row[b.length] / (a.length + b.length)
}

/** The least alike tenth of a second when the two are laid side by side. Another consonant shows up here, however well the vowels match. */
function worst(a: Float32Array[], b: Float32Array[]): number {
  const w = b.length + 1, sum = new Float64Array((a.length + 1) * w).fill(Infinity), from = new Uint8Array(sum.length), cost = new Float32Array(sum.length)
  sum[0] = 0
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    let dot = 0
    for (let k = 0; k < BANDS; k++) dot += a[i - 1][k] * b[j - 1][k]
    const c = 1 - dot, at = i * w + j, both = sum[at - w - 1] + 2 * c, one = sum[at - w] + c, other = sum[at - 1] + c
    cost[at] = c
    sum[at] = Math.min(both, one, other)
    from[at] = sum[at] === both ? 0 : sum[at] === one ? 1 : 2
  }
  const along: number[] = []
  for (let i = a.length, j = b.length; i && j;) { const at = i * w + j; along.push(cost[at]); if (from[at] !== 2) i--; if (from[at] !== 1) j-- }
  let most = 0
  for (let i = 0; i + 10 <= along.length; i++) most = Math.max(most, along.slice(i, i + 10).reduce((p, q) => p + q, 0) / 10)
  return most
}

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(ang * k), s = Math.sin(ang * k), a = i + k, b = a + len / 2
      const r = re[b] * c - im[b] * s, m = re[b] * s + im[b] * c
      re[b] = re[a] - r; im[b] = im[a] - m; re[a] += r; im[a] += m
    }
  }
}

/** 16-bit mono, with the end softened so it doesn't click. */
export function wav(x: Float32Array, rate: number): Blob {
  const v = new DataView(new ArrayBuffer(44 + x.length * 2)), put = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  put(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true)
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, x.length * 2, true)
  const soft = Math.min(x.length, Math.round(rate * .02))
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, x[i] * Math.min(1, (x.length - i) / soft))) * 32767), true)
  return new Blob([v.buffer], { type: 'audio/wav' })
}

/** The clip with one go at the line. Any trouble, and it is played as it came. */
export async function oneGo(clip: Blob, plain: string, onFail?: () => void): Promise<Blob> {
  if (!mayDouble(plain)) return clip
  try {
    const Ctx = globalThis.OfflineAudioContext ?? (globalThis as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
    if (!Ctx) return clip
    const buf = await new Ctx(1, 1, 44100).decodeAudioData(await clip.arrayBuffer()), x = buf.getChannelData(0)
    const end = buf.duration < 8 ? secondGo(x, buf.sampleRate, wordsOf(plain).length, echoes(plain)) : undefined
    return end === undefined ? clip : wav(x.slice(0, Math.round(end * buf.sampleRate)), buf.sampleRate)
  } catch { onFail?.(); return clip }
}
