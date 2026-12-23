/**
 * Marks what was heard against what is written.
 *
 * Two mistakes matter equally: calling a right word wrong (the actor stops trusting the app) and calling a wrong
 * word right (they learn it wrong). So anything a recogniser would plausibly do to a correctly spoken line is
 * forgiven, small closed-class words (can/can't, he/she, in/on) never are, and doubtful cases show as "close".
 */
import { alike, sayAs, sound } from './sound'
import { flatten, showWords, toTokens, weigh, type Shown, type Token } from './tokens'
import { CALENDAR, CASUAL, CONTRACTED, isClosed, LOOSE, NEAR_PAIRS, SHORT, SUFFIXES, SWAPS } from './words'

export type WordMark = {
  /** As printed, punctuation included. */
  t: string
  s: 'ok' | 'close' | 'wrong' | 'missed'
  /** What was heard instead. */
  said?: string
  /** No space before the next word (they are joined by a dash). */
  glue?: boolean
}
export type Extra = {
  /** Index in words before which it was said; words.length at the end. */
  at: number
  said: string
  /** They repeated themselves and carried on. */
  restart?: boolean
}
export type Verdict = 'perfect' | 'good' | 'shaky' | 'off'
export type Grade = { score: number; words: WordMark[]; extras: Extra[]; said: string; verdict: Verdict; calledForLine: boolean }
export type GradeOptions = { strict?: 'word' | 'sense'; names?: string[] }

export const verdictOf = (score: number): Verdict => score >= 100 ? 'perfect' : score >= 90 ? 'good' : score >= 70 ? 'shaky' : 'off'

type Mark = { s: WordMark['s']; cost: number }
const LINE_CALL = /^(sorry )?(um+ |uh+ )?(line|line please|line line|prompt|prompt please|whats (my|the) line|whats my next line)$/
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim()
/** Notes a recogniser adds, such as "(laughs)" or "[door slams]". */
const stripNotes = (s: string) => s.replace(/\[[^\]]*\]|\([^)]*\)|(?<![\p{L}*])\*[^*]+\*(?![\p{L}*])/gu, ' ')
  .replace(/(\d)\s+(?:and\s+)?1\/2(?!\d)/g, '$1½').replace(/(\d)\s+(?:and\s+)?1\/4(?!\d)/g, '$1¼').replace(/(\d)\s+(?:and\s+)?3\/4(?!\d)/g, '$1¾').replace(/(?<![\d/])1\/2(?![\d/])/g, '½')
/** "f***" is how some recognisers write what they'd rather not. It counts as the word in the script it could be. */
const unmask = (heard: string, words: string[]) => heard.replace(/(?<![\p{L}*])\p{L}\*{2,}\p{L}*/gu, m => words.find(w => w.length === m.length && w[0].toLowerCase() === m[0].toLowerCase()) ?? m)

const PREFIX = /^(un|in|im|ir|il|dis|non|mis|de|re)/
const opposed = (a: string, b: string) => {
  const [s, l] = a.length < b.length ? [a, b] : [b, a]
  return PREFIX.test(l) && l.replace(PREFIX, '') === s
}
const stem = (w: string) => {
  let s = w.replace(/'s?$/, '')
  if (/ss$/.test(s)) return s
  const cut = s.replace(/(ing|ied|ies|ed|es|s|d)$/, m => m[0] === 'i' && m !== 'ing' ? 'y' : '')
  if (cut.length >= 3) s = cut
  return s.replace(/e$/, '').replace(/([^aeiou])\1$/, '$1').replace(/i$/, 'y')
}
/** Names come from every language, so try the likely ways of saying one. */
const waysToSay = new Map<string, string[]>()
const nameLike = (name: string, heard: string) => {
  let ways = waysToSay.get(name)
  if (!ways) waysToSay.set(name, ways = [...new Set([name, sayAs(name), name.replace(/ch/g, 'sh'), name.replace(/^[dl]'/, '')].map(sound))])
  const h = sound(heard)
  return Math.max(...ways.map(w => alike(w, h)))
}
const head = (raw: string) => {
  if (raw.endsWith("n't") || !raw.includes("'")) return raw
  const h = raw.replace(/'(m|re|ve|ll|d|s)$/, '')
  return h === raw ? '' : h
}

/** "it's" → it's / it is / it has, as keys, so that "it's not" and "it isn't" can meet in the middle. */
function expansions(t: Token): string[] {
  const words = (s: string) => toTokens(showWords(s)).map(x => x.key).join(' ')
  const known = CONTRACTED[t.raw] ?? LOOSE[t.raw]
  if (known) return known.map(words)
  for (const [suffix, fulls] of SUFFIXES) {
    if (t.raw.endsWith(suffix) && t.raw.length > suffix.length) return fulls.map(f => words(`${t.raw.slice(0, -suffix.length)} ${f}`))
  }
  return []
}

/** Heard as another title, it is another person: nobody mistakes "Mr." for "Mrs." */
const TITLE = /^(mr|mrs|ms|miss|mister|missus|missis|dr|doctor|sir|madam|lady|lord|father|mother|uncle|aunt|auntie|captain|professor)$/

function nameTest(names: string[], words: Shown[]) {
  const given = new Set(names.flatMap(n => toTokens(showWords(n))).filter(t => !t.closed && !t.num && !TITLE.test(t.raw)).map(t => t.raw))
  const capital = new Set(words.flatMap((w, i) => {
    const prev = words[i - 1]?.t
    return prev && !/[.!?…:"”—–-]['"’”)]*$/.test(prev) && /^["“‘'(]*\p{Lu}[\p{Ll}'’]/u.test(w.t) ? [i] : []
  }))
  return { given, test: (raw: string, at: number) => given.has(raw) || (capital.has(at) && !TITLE.test(raw) && !isClosed(raw) && !/^i'/.test(raw)) }
}

/** "Lov'd", "o'er", "ev'ry": printed with letters left out, typed by a recogniser with them in. Not "he's" or "we'd", which are two words. */
const ELIDED = /^\p{L}+'\p{L}+$/u, KEPT = /n't$|'(?:s|m|re|ve|ll)$|^(?:i|you|he|she|it|we|they|who|that|there|what|where|how)'d$/
const filledIn = (raw: string) => new RegExp(`^${raw.replace(/y'd$/, "(?:y|i)'d").replace("'", '[a-z]{1,2}')}$`)
export function grade(expected: string, heard: string, opts: GradeOptions = {}): Grade {
  const sense = opts.strict === 'sense'
  const shown = showWords(expected)
  const said = heard.replace(/\s+/g, ' ').trim()
  const heardShown = showWords(stripNotes(unmask(heard, expected.match(/[\p{L}'’]+/gu) ?? [])))
  const { given, test } = nameTest(opts.names ?? [], shown)
  const E = toTokens(shown, test), H = toTokens(heardShown)
  const n = E.length, m = H.length
  const calledForLine = LINE_CALL.test(plain(heard)) && plain(expected) !== plain(heard)
  const base = (s: WordMark['s']): WordMark[] => shown.map(w => ({ t: w.t, s, ...(w.glue && { glue: true }) }))

  if (!n) return { score: 100, words: base('ok'), extras: [], said, verdict: 'perfect', calledForLine: false }
  if (!m || calledForLine) return { score: 0, words: base('missed'), extras: [], said, verdict: 'off', calledForLine }

  const wE = E.map(t => weigh(t, sense)), wH = H.map(t => weigh(t, sense))
  const insert = H.map((t, j) => t.filler || (t.sym && t.raw === "o'clock") ? 0 : t.neg ? 1.2 : wH[j] * (t.closed ? .5 : .7))
  const small = (word: number, inSense: number) => sense ? inSense : word

  // ---- one word against one word ----
  const compare = (e: Token, h: Token, we: number, wh: number): Mark => {
    const ok: Mark = { s: 'ok', cost: 0 }
    const close = (f: number): Mark => ({ s: 'close', cost: f * Math.max(we, .1) })
    if (e.raw === 'mhm' && h.raw === 'mhm') return ok
    // "Uh-uh" is a no.
    if (e.raw === 'mhm' && !h.twin && /^(uh+|hu+h|h?m+)$/.test(h.raw)) return close(.4)
    if (e.filler) { if (h.filler || /^(a|ah|oh|her|the)$/.test(h.raw)) return ok }
    else if (h.filler) return e.raw === 'a' ? ok : /^(ah|oh|eh|or|of|are|her)$/.test(e.raw) ? close(.2) : { s: 'wrong', cost: we + .05 }
    if (e.stutter && !h.stutter && e.key !== h.key) return { s: 'wrong', cost: 3 }
    if (e.key === h.key || e.flat === h.flat) {
      return e.num && e.lead !== undefined && h.lead !== undefined && e.lead !== h.lead && !(e.closed || h.closed) ? close(small(.2, 0)) : ok
    }
    if (h.sym && (/^(dollars?|bucks?)$/.test(e.raw) && h.raw === 'dollars' || /^(pounds?|quid)$/.test(e.raw) && h.raw === 'pounds' || h.raw.replace(/s$/, '') === e.raw)) return ok
    if (e.num && h.num && e.num.replace(/\D/g, '') === h.num.replace(/\D/g, '') && !/\ds$/.test(e.num + h.num)) return h.digits || e.digits ? ok : { s: 'wrong', cost: we }
    if (e.raw + 'g' === h.raw && /[aeiouy].*in$/.test(e.raw) || h.raw + 'g' === e.raw && /[aeiouy].*in$/.test(h.raw)) return ok
    if (SHORT[h.raw]?.includes(e.raw)) return ok
    if (ELIDED.test(e.raw) && !KEPT.test(e.raw) && filledIn(e.raw).test(h.raw)) return ok
    if (h.raw === 'until' && /^'?till?$/.test(e.raw)) return ok
    const eCas = CASUAL.get(e.raw), hCas = CASUAL.get(h.raw)
    if (eCas && (eCas === h.raw || eCas === hCas || toTokens([{ t: eCas }])[0]?.key === h.key)) return ok
    // "'Ome", "'fore", "'cept": the front of the word left off.
    if (e.front && h.raw.endsWith(e.raw) && (/^(?:unless|until|remember\w*)$/.test(h.raw) || /^(?:h|th|a|be|in|ex|al)$/.test(h.raw.slice(0, -e.raw.length)))) return ok
    if (hCas && hCas === e.raw) return close(small(.2, 0))
    const wrong: Mark = { s: 'wrong', cost: Math.max(we, h.neg || e.neg ? 1.2 : wh * (h.closed ? .5 : .9)) + .01 }
    if (e.neg !== h.neg) return wrong
    if (NEAR_PAIRS.has(`${e.raw} ${h.raw}`)) return close(small(.3, .05))
    if (SWAPS.has(e.raw) && SWAPS.get(e.raw) === SWAPS.get(h.raw)) return close(small(.5, .15))
    const hd = head(e.raw)
    if (hd && hd === head(h.raw) && (e.raw.includes("'") || h.raw.includes("'"))) return close(small(.4, .1))
    if (e.num || h.num || CALENDAR.has(e.raw)) return wrong
    if (e.name) {
      if (given.has(h.raw)) return wrong // a different name from the same play is a mistake, not a mis-hearing
      const x = nameLike(e.raw, h.raw)
      if (x >= .9) return h.closed ? close(.1) : ok
      if (x >= (given.has(e.raw) ? .58 : .65)) return close(.12)
    }
    if (e.closed || h.closed) return wrong
    if (opposed(e.raw, h.raw)) return wrong
    if (stem(e.raw) === stem(h.raw)) return close(small(.4, .12))
    const x = alike(e.snd, h.snd)
    const short = Math.min(e.snd.length, h.snd.length) <= 5
    if (x >= (short ? .85 : .82)) return close(.2)
    return { s: 'wrong', cost: wrong.cost - .009 * x }
  }
  const ids = (keys: string[]) => { const seen = new Map<string, number>(); return keys.map(k => seen.get(k) ?? (seen.set(k, seen.size), seen.size - 1)) }
  const eId = ids(E.map(e => `${e.raw}|${e.name}|${e.stutter}|${e.filler}|${e.front}`)), hId = ids(H.map(h => `${h.raw}|${h.sym}|${h.stutter}|${h.twin}|${h.filler}`))
  const memo: Mark[] = []
  const pair = (i: number, j: number): Mark => memo[eId[i] * m + hId[j]] ??= compare(E[i], H[j], wE[i], wH[j])

  // ---- several words against several: "good bye", "I am", "1962", "a mall" ----
  const eExp = E.map(expansions), hExp = H.map(expansions)
  const eLoose = E.map(t => Object.prototype.hasOwnProperty.call(LOOSE, t.raw))
  type Span = { any: boolean; loose: boolean; forms: string[]; first: number; strict: boolean; whole: string; flat: string; num: string; raw: string; snd: string }
  const spansOf = (T: Token[], X: string[][], isLoose: boolean[] | null): Span[][] => T.map((_, at) => [1, 2, 3, 4].map(len => {
    const ts = T.slice(at, at + len), xs = X.slice(at, at + len)
    const any = len < 4 && xs.some(x => x.length)
    let forms = ['']
    if (len < 4) ts.forEach((t, k) => { forms = forms.flatMap(f => [t.key, ...xs[k]].map(x => f ? `${f} ${x}` : x)).slice(0, 24) })
    const raw = ts.map(t => t.raw).join('')
    return {
      any, forms, raw, snd: sound(raw),
      loose: xs.every((x, k) => !x.length || !!isLoose?.[at + k]),
      first: forms.reduce((mask, f) => mask | 1 << (f.charCodeAt(0) & 31), 0),
      // Letters doubled across a join are one sound, except where the join is a word: "I imagine", "no one".
      strict: ts.some(t => t.raw === 'i') || /^(none|noone)$/.test(raw), whole: flatten(raw), flat: flatten(raw).replace(/(.)\1+/g, '$1'),
      num: ts.every(t => t.num || /^oh?$/.test(t.raw)) ? ts.map(t => t.num ?? '0').join('') : '',
    }
  }))
  const eSpan = spansOf(E, eExp, eLoose), hSpan = spansOf(H, hExp, null)

  const block = (i: number, j: number, a: number, b: number): Mark | null => {
    if (a === 1 && b === 1) return pair(i, j)
    const x = eSpan[i][a - 1], y = hSpan[j][b - 1]
    if (a === 1 || b === 1) {
      if (x.num && x.num === y.num) return { s: 'ok', cost: .003 }
      if ((x.strict || y.strict ? x.whole === y.whole : x.flat === y.flat) && x.flat.length > 2 && !x.num && !y.num) return { s: 'ok', cost: .003 }
    }
    if (a <= 3 && b <= 3 && (x.any || y.any) && x.first & y.first && x.forms.some(f => y.forms.includes(f))) {
      return sense || (x.loose && y.loose) ? { s: 'ok', cost: .003 * (a + b) } : { s: 'close', cost: Math.min(.25, .2 * wE.slice(i, i + a).reduce((p, q) => p + q, 0)) + .003 * (a + b) }
    }
    if (a <= 2 && b <= 4) {
      let names = true, neg = false, spoken = false
      for (let k = i; k < i + a; k++) if (!E[k].name) names = false
      if (!names && a + b !== 3) return null
      for (let k = j; k < j + b; k++) { if (H[k].neg || H[k].num) neg = true; if (given.has(H[k].raw) && !E.slice(i, i + a).some(t => t.raw === H[k].raw)) spoken = true }
      // With one of the words right, the other has to stand on its own: "Mrs. Lawrence" is not "Mr. Lawrence".
      const shared = (a > 1 || b > 1) && E.slice(i, i + a).some(t => H.slice(j, j + b).some(u => u.key === t.key))
      if (names && !neg && !spoken && !shared) {
        const near = nameLike(x.raw, y.raw)
        if (near >= .9) return { s: 'ok', cost: .02 * b }
        if (near >= .64) return { s: 'close', cost: .1 * a + .04 * b }
      }
      const long = a === 1 ? E[i] : b === 1 ? H[j] : null
      // "A mystery" with the "a" dropped is a word left out, not two run together.
      if (long && a + b === 3 && !shared && !neg && !long.closed && !long.num && long.raw.length >= 6 && !E[i].neg && !E[i + a - 1].neg && !E[i].num && !E[i + a - 1].num) {
        if (alike(x.snd, y.snd) >= .86) return { s: 'close', cost: .2 }
      }
    }
    return null
  }

  // ---- alignment ----
  const W = m + 1
  const best = new Float64Array((n + 1) * W).fill(Infinity)
  const move = new Int16Array((n + 1) * W) // a * 8 + b
  // Opening a run of extra words costs a touch, so that a repeated phrase stays in one piece.
  const inserting = new Uint8Array((n + 1) * W)
  best[0] = 0
  const SHAPES: [number, number][] = [[1, 1], [1, 2], [2, 1], [1, 3], [3, 1], [1, 4], [4, 1], [2, 2], [2, 3], [3, 2], [2, 4]]
  // Long speeches: nobody drifts further than this from the page and back.
  const wide = n * m > 60000, band = 90 + Math.abs(n - m)
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const at = i * W + j
    const here = best[at]
    if (here === Infinity || (wide && Math.abs(j - i * m / n) > band)) continue
    const go = (a: number, b: number, cost: number) => {
      const to = (i + a) * W + j + b
      if (here + cost < best[to] - 1e-9) { best[to] = here + cost; move[to] = a * 8 + b; inserting[to] = a === 0 ? 1 : 0 }
    }
    if (i < n) go(1, 0, wE[i])
    if (j < m) go(0, 1, insert[j] + (inserting[at] ? 0 : .02))
    if (i < n && j < m) for (const [a, b] of SHAPES) {
      if (i + a > n || j + b > m) continue
      const v = block(i, j, a, b)
      if (v) go(a, b, v.cost)
    }
  }

  // ---- read the path back ----
  type Res = { s: WordMark['s']; cost: number; h: number[] }
  const res: Res[] = new Array(n)
  const before = new Array<number>(m).fill(-1) // expected index an extra word was said before
  for (let i = n, j = m; i || j;) {
    const mv = move[i * W + j], a = mv >> 3, b = mv & 7
    i -= a; j -= b
    if (!a) { before[j] = i; continue }
    if (!b) { res[i] = { s: E[i].stutter ? 'ok' : 'missed', cost: wE[i], h: [] }; continue }
    const v = block(i, j, a, b)!
    const h = Array.from({ length: b }, (_, k) => j + k)
    for (let k = 0; k < a; k++) {
      // In "I am" → "I'm" the "I" was right.
      const fine = v.s === 'ok' || (a > 1 && k === 0 && head(H[j].raw) === E[i].raw && !E[i].raw.includes("'"))
      res[i + k] = { s: fine ? 'ok' : v.s, cost: k ? 0 : v.s === 'ok' ? 0 : v.cost, h }
    }
  }

  // "Yes, sir [and more]": hang the extra words after the match, not before it.
  for (let s = 0; s < m; s++) {
    if (before[s] < 0 || (s && before[s - 1] === before[s])) continue
    let e = s, from = s, i = before[s]
    while (e < m && before[e] === i) e++
    while (i < n && e < m && res[i].s === 'ok' && res[i].h.length === 1 && res[i].h[0] === e && H[from].key === H[e].key && res[i + 1]?.h[0] !== e) {
      res[i].h = [from]
      before[from++] = -1
      i++
      for (let k = from; k <= e; k++) before[k] = i
      e++
      while (e < m && before[e] === i) e++
    }
    s = e - 1
  }

  // ---- words said in the wrong order ----
  const place = (h: number) => before[h] >= 0 ? before[h] : res.findIndex(r => r.h.includes(h))
  const loose = H.map((_, j) => j).filter(j => !H[j].filler && (before[j] >= 0 || (() => { const r = res[place(j)]; return r.s === 'wrong' && r.h.length === 1 })()))
  for (let i = 0; i < n; i++) {
    const r = res[i]
    if ((r.s !== 'missed' && r.s !== 'wrong') || E[i].filler) continue
    const reach = E[i].closed ? 2 : 5
    const j = loose.filter(x => H[x].key === E[i].key && Math.abs(place(x) - i) <= reach).sort((x, y) => Math.abs(place(x) - i) - Math.abs(place(y) - i))[0]
    if (j === undefined) continue
    const from = place(j)
    const freed = r.s === 'wrong' ? r.h[0] : -1
    if (before[j] < 0) res[from] = { s: 'missed', cost: wE[from], h: [] }
    before[j] = -1
    loose.splice(loose.indexOf(j), 1)
    res[i] = { s: 'close', cost: (sense ? .15 : .4) * wE[i], h: [j] }
    if (freed >= 0 && freed !== j) before[freed] = i
  }

  // ---- extras, and restarts among them ----
  const extras: Extra[] = [], added = before.filter(b => b >= 0).length
  let extraCost = 0, reversed = 0, slip = false
  for (let s = 0; s < m; s++) {
    if (before[s] < 0) continue
    let e = s + 1
    while (e < m && before[e] === before[s]) e++
    const run = { s, e, L: e - s }
    let back = 0, fwd = 0
    while (back < run.L && s - 1 - back >= 0 && H[s - 1 - back].key === H[e - 1 - back].key) back++
    while (fwd < run.L && e + fwd < m && H[e + fwd].key === H[s + fwd].key) fwd++
    const next = H[e]
    const cutOff = run.L === 1 && next && next.raw !== H[s].raw && next.raw.startsWith(H[s].raw) && /-$/.test(heardShown[H[s].at[0]].t) || H[s].stutter
    let whole = back + fwd >= run.L || !!cutOff
    for (let p = 1; p < run.L && !whole; p++) {
      let ahead = true, behind = true
      for (let k = s; k < e; k++) { ahead &&= H[k + p]?.key === H[k].key; behind &&= H[k - p]?.key === H[k].key }
      whole = ahead || behind
    }
    // Back to the start of a line with an "um" in it: the second go lands in two places, but each word is one they had said before.
    if (!whole && added > 2 && added > run.L) whole = Array.from({ length: run.L }, (_, k) => s + k).every(k => H[k + added]?.key === H[k].key || H[k - added]?.key === H[k].key)
    const part = !whole && Math.max(back, fwd) >= Math.min(2, run.L - 1) && Math.max(back, fwd) > 0 && run.L > 1
    let cost = 0
    for (let k = s; k < e; k++) {
      const again = k < s + fwd || k >= e - back
      if (!whole && !(part && again) && H[k].neg) reversed += part ? .4 : 1.2
      else cost += insert[k] * (whole || (part && again) ? .08 : part ? .35 : 1)
    }
    extraCost += whole ? Math.min(cost, .2) : cost
    const words = Array.from({ length: e - s }, (_, k) => H[s + k]).filter(t => !t.filler)
    if (words.length && !(words.length === 1 && insert[s + (e - s - 1)] === 0)) {
      slip = true
      const from = Math.min(...words.flatMap(t => t.at)), to = Math.max(...words.flatMap(t => t.at))
      const text = heardShown.slice(from, to + 1).map(w => w.t + (w.glue ? '' : ' ')).join('').trim()
      extras.push({ at: before[s] < n ? E[before[s]].at[0] : shown.length, said: text, ...((whole || part) && { restart: true }) })
    }
    s = e - 1
  }

  // ---- back to the printed words ----
  const words = base('ok')
  const byWord: number[][] = shown.map(() => [])
  E.forEach((t, i) => t.at.forEach(a => byWord[a].push(i)))
  words.forEach((w, k) => {
    const mine = byWord[k].filter(i => !E[i].stutter)
    const bad = mine.filter(i => res[i].s !== 'ok')
    if (!bad.length) return
    const states = new Set(mine.map(i => res[i].s))
    if (states.size === 1) w.s = res[bad[0]].s
    else {
      // "well-known" heard as "known": part right.
      const lost = bad.filter(i => res[i].s !== 'close').reduce((a, i) => a + wE[i], 0)
      w.s = lost > mine.reduce((a, i) => a + wE[i], 0) / 2 ? 'wrong' : 'close'
    }
    const hs = [...new Set(mine.flatMap(i => res[i].h).flatMap(h => H[h].at))].sort((a, b) => a - b)
    if (w.s !== 'missed' && hs.length) w.said = hs.map(h => heardShown[h].t.replace(/^[^\p{L}\p{N}'’$£€]+|[^\p{L}\p{N}'’%]+$/gu, '')).join(' ')
  })

  const total = wE.reduce((a, b) => a + b, 0) || 1
  const loss = res.reduce((a, r) => a + (r.s === 'missed' && !r.cost ? 0 : r.cost), 0) + Math.min(extraCost, .6 * total) + reversed
  const r = loss / total
  const clean = !slip && words.every(w => w.s === 'ok')
  // Slightly curved: a scatter of slips reads worse than their sum.
  let score = clean ? 100 : Math.min(99, Math.max(0, Math.round(100 * (1 - r - .5 * r * r))))
  if (!words.some(w => w.s === 'ok' || w.s === 'close')) score = Math.min(score, 10)
  return { score, words, extras, said, verdict: verdictOf(score), calledForLine }
}

