/** Turns printed or transcribed text into words that can be compared. */
import { ARTICLES, BARE, CASUAL, FILLERS, FUNCTION, isClosed, isNegative, PRONOUNS, SAME, SOFT } from './words'
import { sound } from './sound'

export type Shown = {
  t: string
  /** No space between this word and the next: "have to—" + "have". */
  glue?: boolean
}
export type Token = {
  /** As written, lower case, straight apostrophes. */
  raw: string
  /** Same key = same word for grading. */
  key: string
  /** Letters only, spelling evened out, for joining split words. */
  flat: string
  snd: string
  /** Which shown words this covers. */
  at: number[]
  num?: string
  /** "a" in "a hundred", "one" in "one hundred"; absent for digits. */
  lead?: string
  digits?: boolean
  /** Printed with its opening letters left off: 'ome, 'fore. */
  front?: boolean
  /** Came from a symbol such as $, so any word for it will do. */
  sym?: boolean
  name?: boolean
  filler?: boolean
  /** "w-" in "w-what": printed stutters need not be heard. */
  stutter?: boolean
  /** One of two the same in a row: "uh uh", which is no hum of agreement. */
  twin?: boolean
  neg?: boolean
  closed?: boolean
}

const LETTER = /[\p{L}\p{N}&%$£€#¢]/u

/** Splits on spaces and on dashes that join words. Joining with ' ' (or '' after a glued word) gives the text back. */
export function showWords(text: string): Shown[] {
  const out: Shown[] = []
  let lead = ''
  for (const chunk of text.trim().split(/\s+/)) {
    if (!chunk) continue
    const parts = chunk.replace(/([—–―…]|--+|\.{2,})(?=["'“‘(]?[\p{L}\p{N}])/gu, '$1\u0000').split('\u0000')
    parts.forEach((p, i) => {
      const glue = i < parts.length - 1
      if (!LETTER.test(p)) {
        const last = out[out.length - 1]
        if (last && !lead) { last.t += (last.glue ? '' : ' ') + p; if (glue) last.glue = true; else delete last.glue }
        else lead += p + (glue ? '' : ' ')
        return
      }
      out.push(glue ? { t: lead + p, glue } : { t: lead + p })
      lead = ''
    })
  }
  return out
}

const SMALL: Record<string, number> = {}
'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').forEach((w, i) => { SMALL[w] = i })
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const ORD: Record<string, number> = {}
'zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(' ').forEach((w, i) => { if (i) ORD[w] = i })
Object.assign(ORD, { thirtieth: 30, fortieth: 40, fiftieth: 50, sixtieth: 60, seventieth: 70, eightieth: 80, ninetieth: 90 })
const DECADE: Record<string, string> = { twenties: '20s', thirties: '30s', forties: '40s', fifties: '50s', sixties: '60s', seventies: '70s', eighties: '80s', nineties: '90s' }
const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, million: 1e6, billion: 1e9 }
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)

const th = (n: number) => {
  const t = n % 100
  return n + (t > 10 && t < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
}

type Piece = { raw: string; front?: boolean; at: number[]; num?: string; lead?: string; digits?: boolean; sym?: boolean; stutter?: boolean; /** Two hums that may be an answer or only a pause for thought. */ hum?: boolean }

/** "Uh huh", "uh-huh" and "mm-hmm" are one word however they are spelt. "Mm, hmm" may be, and "Uh, hmm, the boat" isn't. */
function joinUhHuh(ps: Piece[]): Piece[] {
  const out: Piece[] = []
  for (const p of ps) {
    const last = out.at(-1)
    const yes = last && (/^huh+$/.test(p.raw) && /^(u+h+|m{2,}|mh)$/.test(last.raw) || /^hm+$/.test(p.raw) && /^(m{2,}|mh)$/.test(last.raw))
    const oneWord = last && last.at.some(a => p.at.includes(a))
    if (yes || (oneWord && /^h(uh+|m+)$/.test(p.raw) && /^u+h+$/.test(last.raw))) out[out.length - 1] = { raw: 'mhm', at: [...new Set([...last!.at, ...p.at])], ...(!oneWord && /^hm/.test(p.raw) && { hum: true }) }
    else out.push(p)
  }
  return out
}

/** Reads "nineteen hundred and sixty-two" as one number. Leaves lists such as "one, two, three" alone. */
function joinNumbers(ps: Piece[]): Piece[] {
  const out: Piece[] = []
  for (let i = 0; i < ps.length;) {
    let j = i, total = 0, cur = 0, last = '', ord = false, lead: string | undefined
    const word = (k: number) => ps[k]?.raw ?? ''
    if (/^(a|an)$/.test(word(i)) && has(SCALE, word(i + 1))) { cur = 1; last = 'small'; lead = 'a'; j++ }
    else if (has(SCALE, word(i))) { cur = 1; last = 'small'; lead = '' }
    for (; j < ps.length && !ord; j++) {
      const w = word(j)
      const small = SMALL[w], tens = TENS[w], o = ORD[w]
      if (has(SMALL, w)) {
        if (last === 'tens' ? small < 1 || small > 9 : last && last !== 'scale' && last !== 'and') break
        cur += small; lead ??= last ? undefined : w; last = 'small'
      } else if (has(TENS, w)) {
        if (last && last !== 'scale' && last !== 'and') break
        cur += tens; last = 'tens'
      } else if (has(ORD, w)) {
        if (last === 'tens' ? o > 9 : last && last !== 'scale' && last !== 'and') break
        cur += o; ord = true
      } else if (!last && /^\d+$/.test(w) && has(SCALE, word(j + 1))) { cur = +w; last = 'small' }
      else if (has(SCALE, w)) {
        if (w === 'hundred') { if (!cur || cur > 99 || last === 'scale' || last === 'and') break; cur *= 100 }
        else { if (!cur || last === 'and') break; total += cur * SCALE[w]; cur = 0 }
        last = 'scale'
      } else if (w === 'and' && last === 'scale' && (has(SMALL, word(j + 1)) || has(TENS, word(j + 1)) || has(ORD, word(j + 1)))) last = 'and'
      else break
    }
    if (j === i || (!last && !ord)) { out.push(ps[i++]); continue }
    const span = ps.slice(i, j), n = total + cur
    out.push({ raw: span.map(p => p.raw).join(' '), at: [...new Set(span.flatMap(p => p.at))], num: ord ? th(n) : String(n), lead })
    i = j
  }
  return out
}

const MONEY: Record<string, string> = { __proto__: null as never, $: 'dollars', '£': 'pounds', '€': 'euros', '¢': 'cents' }

function pieces(t: string, at: number): Piece[] {
  let s = t.replace(/(\d)\s*½/g, '$1 and a half').replace(/½/g, 'a half').replace(/(\d)\s*¼/g, '$1 and a quarter').replace(/¼/g, 'a quarter').replace(/(\d)\s*¾/g, '$1 and three quarters').replace(/¾/g, 'three quarters').toLowerCase().replace(/[‘’‛`´ʼ]/g, "'").normalize('NFKD').replace(/\p{M}/gu, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/[ø]/g, 'o').replace(/[ł]/g, 'l')
  const one = (raw: string, more: Partial<Piece> = {}): Piece => ({ raw, at: [at], ...more })
  const bare = s.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '').replace(/^'+|'+$/g, '')
  if (/^(uh+-?hu+h|m+-?hm+)$/.test(bare)) return [one('mhm')]
  if (/^(\p{L}\.)+\p{L}?$/u.test(bare + '.') && bare.length > 1) return [one(bare.replace(/\./g, ''))]
  const out: Piece[] = []
  s = s.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/&/g, ' and ').replace(/%/g, ' percent ').replace(/#(?=\d)/g, ' number ')
    .replace(/([$£€])\s*(\d+)(?:\.(\d\d))?/g, (_, c, a, b) => ` ${a} ${c} ${b && +b ? +b : ''} `).replace(/¢/g, ' ¢ ')
    .replace(/(\d):00(?!\d)/g, "$1 :00 ").replace(/(\d)\.(?=\d)/g, '$1 point ').replace(/([ap])\.m\b\.?/g, ' $1m ')
    .replace(/(\d)(?!(?:st|nd|rd|th|s)(?![\p{L}]))(?=\p{L})/gu, '$1 ').replace(/'(?=\d0s)/g, '')
  const found = s.match(/:00|[$£€¢]|[\p{L}\p{N}']+/gu) ?? []
  const stutters = /^\P{L}*(\p{L}{1,2}-)+\p{L}/u.test(s)
  found.forEach((w, i) => {
    if (w === ':00') return out.push(one("o'clock", { sym: true }))
    if (MONEY[w]) return out.push(one(MONEY[w], { sym: true }))
    // Quote marks at the edges go; apostrophes that belong to the word ('em, goin') stay.
    let raw = w.replace(/^''+|''+$/g, '')
    if (!CASUAL.has(raw) && !/^'t(is|was|were|will|isn't)$/.test(raw)) {
      raw = CASUAL.has(raw.replace(/'$/, '')) && /^'/.test(raw) ? raw.replace(/'$/, '') : CASUAL.has(raw.replace(/^'/, '')) && /'$/.test(raw) ? raw.replace(/^'/, '') : raw.replace(/^'|'$/g, '')
    }
    if (!raw) return
    const front = /^'[^']/.test(w) && !w.endsWith("'") && !raw.startsWith("'")
    const next = found[i + 1]
    const stutter = stutters && next !== undefined && raw.length <= 2 && next.startsWith(raw)
    raw = (/^m{3,}$/.test(raw) ? 'mm' : raw.replace(/^o{3,}(?=h|f|$)/, 'oo')).replace(/(\p{L})\1{2,}/gu, '$1').replace(/^([oea])hh$/, '$1h')
    raw = BARE.get(raw) ?? (raw === 'etc' ? 'etcetera' : raw)
    if (/^\d+(st|nd|rd|th|s)?$/.test(raw)) out.push(one(raw, { num: raw, digits: true, stutter }))
    else out.push(one(raw, { stutter, ...(front && { front }) }))
  })
  return out
}

const SPELL: [RegExp, string][] = [[/ys(e|ed|es|ing)$/, 'yz$1'], [/is(e|ed|es|ing|ation|ations|er)$/, 'iz$1'], [/our(s|ed|ing|ite|ites|ful|less|able|hood|ly)?$/, 'or$1'], [/([ae])ll(ed|ing|er|ers|or|ors|ous|ously)$/, '$1l$2']]

export const flatten = (raw: string) => {
  let f = raw.replace(/[' ]/g, '')
  if (f.length > 4) for (const [re, to] of SPELL) f = f.replace(re, to)
  return f
}
const same = (raw: string) => SAME.get(raw) ?? SAME.get(raw.replace(/'/g, ''))

export function toTokens(words: Shown[], names?: (raw: string, shown: number) => boolean): Token[] {
  const loose = joinUhHuh(words.flatMap((w, i) => pieces(w.t, i)))
  // "$5 million" is said "five million dollars".
  loose.forEach((p, i) => { if (p.sym && i + 1 < loose.length && has(SCALE, loose[i + 1].raw)) { loose[i] = loose[i + 1]; loose[i + 1] = p } })
  const ps = joinNumbers(loose)
  return ps.map((p, i) => {
    let num = p.num
    const only = p.raw
    if (!num && has(DECADE, only)) num = DECADE[only]
    const next = ps[i + 1]
    // Nobody can hear the difference between "used to" and "use to".
    const flat = next?.raw === 'to' && /^(use|suppose)$/.test(only) ? only + 'd' : flatten(only)
    const key = num ? SAME.get(num) ?? num : same(only) ?? same(flat) ?? flat
    const closed = !num && isClosed(only) || num === '1'
    // "I—I don't know": recognisers tidy a printed stumble away, so its first half is optional.
    const stumble = (only.includes("'") || (closed && !isNegative(only))) && next?.raw === only && p.at[0] !== next.at[0] && !!words[p.at[0]].glue
    return {
      ...p, stutter: p.stutter || stumble, num, key, flat, snd: num && p.digits ? '' : sound(only), closed, neg: isNegative(only),
      filler: FILLERS.has(only) || !!p.hum, twin: /^(u+h+|m+)$/.test(only) && (next?.raw === only || ps[i - 1]?.raw === only), name: !num && !p.stutter && !!names?.(only, p.at[0]),
    }
  })
}

/** How much a word matters when it is missing or wrong. */
export function weigh(t: Token, sense: boolean): number {
  if (t.stutter) return 0
  if (t.filler) return sense ? .05 : .1
  if (t.neg) return 1.2
  const stem = t.raw.split("'")[0]
  if (t.raw.includes("'") && PRONOUNS.has(stem)) return .5
  if (ARTICLES.has(t.raw)) return sense ? .08 : .3
  if (PRONOUNS.has(t.raw)) return sense ? .35 : .5
  if (SOFT.has(t.raw)) return sense ? .1 : .35
  if (t.closed || FUNCTION.has(stem)) return sense ? .15 : .4
  return 1
}
