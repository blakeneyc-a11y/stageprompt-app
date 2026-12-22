/** Rough spelling-to-sound, good enough to tell "a recogniser misspelt this" from "that is another word". */

const VOWELS = 'iIAeaYuoOU'
const near = (pairs: string) => new Set(pairs.split(' ').flatMap(p => [p, p[1] + p[0]]))
/** Vowels one accent swaps for another, then vowels that are merely neighbours. */
const CLOSEST = near('iI ea Ie')
const NEXT_TO = near('oO uo ua oa AY Ae AI Ai UO uU ia uI ue')
const NEAR = near('pb td kg fv sz SC CJ SJ JZ mn Tf Tt Td Ts Sz Ss Js Jg Cs Ct Ck bv vw')
const LONG: Record<string, string> = { a: 'A', e: 'i', i: 'Y', o: 'O', u: 'U' }

/** Names whose spelling hides their sound. */
const RESPELT: Record<string, string> = {
  siobhan: 'shivon', niamh: 'neev', sean: 'shawn', eoin: 'owen', aoife: 'eefa', saoirse: 'seersha', caoimhe: 'keeva', cian: 'keean', ciaran: 'keeran', sian: 'sharn', isla: 'ila',
  xavier: 'zavier', jose: 'hosay', jorge: 'horhay', juan: 'wahn', jacques: 'zhok', louis: 'looee', yves: 'eve', hugh: 'hew', geoffrey: 'jeffrey', leigh: 'lee', phoebe: 'feebee',
  chloe: 'klowee', zoe: 'zowee', penelope: 'penelopee', hermione: 'hermiyonee', jean: 'zhon', guillaume: 'geeyom', giovanni: 'jovahnee', joaquin: 'wakeen', nguyen: 'win', worcester: 'wooster', leicester: 'lester', gloucester: 'gloster',
}
/** Everyday words that break the silent-e rule. */
const ODD: Record<string, string> = {
  live: 'liv', lives: 'livz', lived: 'livd', give: 'giv', gives: 'givz', have: 'hav', love: 'luv', loves: 'luvz', loved: 'luvd', dove: 'duv', glove: 'gluv', above: 'abuv', shove: 'shuv', come: 'kum', comes: 'kumz',
  some: 'sum', done: 'dun', gone: 'gon', move: 'moov', prove: 'proov', lose: 'looz', said: 'sed', says: 'sez', word: 'werd', work: 'werk', world: 'werld', worse: 'wers', great: 'grait', guide: 'gide', good: 'gud', build: 'bild', built: 'bilt', heart: 'hart', blood: 'blud', flood: 'flud', money: 'muni', once: 'wuns',
}
export const sayAs = (name: string) => Object.prototype.hasOwnProperty.call(RESPELT, name) ? RESPELT[name] : name

const cache = new Map<string, string>()

export function sound(word: string): string {
  const hit = cache.get(word)
  if (hit !== undefined) return hit
  let w = word.toLowerCase().replace(/[^a-z]/g, '')
  if (Object.prototype.hasOwnProperty.call(ODD, w)) w = ODD[w]
  const r = (re: RegExp, to: string | ((...m: string[]) => string)) => { w = w.replace(re, to as string) }
  r(/wa(?=[lrst]?[nstchl])(?!st)/g, 'wo'); r(/^x/, 'z'); r(/^[kgp]n/, 'n'); r(/^wr/, 'r'); r(/^ps/, 's'); r(/^who/, 'ho'); r(/wh/g, 'w')
  r(/eaux?$/, 'O'); r(/[tsc]i(on|an|al|ous)/g, 'S$1'); r(/tch/g, 'C'); r(/sch/g, 'sk'); r(/ch/g, 'C'); r(/sh/g, 'S'); r(/ph/g, 'f')
  r(/dg(?=[eiy])/g, 'J'); r(/eigh/g, 'A'); r(/igh/g, 'Y'); r(/^gh/, 'g'); r(/gh/g, ''); r(/th/g, 'T'); r(/c?qu?/g, 'k'); r(/ck/g, 'k'); r(/x/g, 'ks')
  r(/c(?=[eiy])/g, 's'); r(/c/g, 'k'); r(/j/g, 'J'); r(/(.)g(?=[eiy])/g, '$1J'); r(/mb$/, 'm'); r(/([ao])lk/g, '$1k'); r(/ould/g, 'ud')
  r(/([bdfgklmnprstvzTSCJ])\1+/g, '$1')
  r(/^y(?=[aeiou])/, 'j')
  if (w.length > 3) r(/(^|[^aeiou])([aeiou])([bdfgklmnprstvzTSCJ])e(s?)$/, (_, p, v, c, s) => p + LONG[v] + c + s)
  r(/ee|ea|ie|ei/g, 'i'); r(/ai|ay|ey/g, 'A'); r(/oa|ow|oe/g, 'O'); r(/oo|ew|ue|ui|ou/g, 'U'); r(/au|aw/g, 'o'); r(/o[iy]/g, 'Oi')
  if (/[aeiouAYOUI].*e$/.test(w)) r(/e$/, '')
  r(/y$/, 'i'); r(/o$/, 'O'); r(/y/g, 'I');
  r(/h(?![aeiouAYOUI])/g, '')
  r(/r(?![aeiouAYOUI])/g, 'R') // half the world drops this one
  cache.size > 5000 && cache.clear()
  cache.set(word, w)
  return w
}

const drop = (c: string) => VOWELS.includes(c) ? .45 : c === 'R' || c === 'h' ? .4 : c === 'w' || c === 'j' ? .6 : 1
const swap = (a: string, b: string) => {
  if (a === b) return 0
  const p = a + b, x = VOWELS.includes(a), y = VOWELS.includes(b)
  if (x && y) return CLOSEST.has(p) ? .25 : NEXT_TO.has(p) ? .4 : .75
  if (x || y) return 1.2
  return p === 'rR' || p === 'Rr' ? 0 : NEAR.has(p) ? .35 : 1
}

/** 0 (nothing alike) to 1 (same sounds), for two strings made by sound(). */
export function alike(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  let row = [0]
  for (const c of b) row.push(row[row.length - 1] + drop(c))
  const lenB = row[row.length - 1]
  let lenA = 0
  for (const c of a) {
    lenA += drop(c)
    const next = [row[0] + drop(c)]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + drop(c), next[j - 1] + drop(b[j - 1]), row[j - 1] + swap(c, b[j - 1])))
    row = next
  }
  return Math.max(0, 1 - row[b.length] / Math.max(lenA, lenB))
}
