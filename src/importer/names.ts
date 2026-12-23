/** Working out who a speaker heading means. Pure string work, shared by both readers. */

const TITLE_WORDS = ['MR', 'MRS', 'MS', 'MISS', 'MISTER', 'DR', 'DOCTOR', 'SIR', 'LADY', 'LORD', 'DAME', 'PROF', 'PROFESSOR', 'CAPT', 'CAPTAIN', 'REV', 'THE', 'MASTER', 'MADAME', 'MME', 'MONSIEUR', 'M', 'SGT', 'SERGEANT', 'COL', 'COLONEL', 'INSPECTOR', 'UNCLE', 'AUNT', 'KING', 'QUEEN', 'PRINCE', 'PRINCESS', 'DUKE', 'COUNT', 'COUNTESS', 'HON', 'HONOURABLE', 'HONORABLE', 'REVEREND', 'MISTRESS', 'SIGNOR', 'SIGNORA', 'HERR', 'FRAU']
const TITLES = new Set(TITLE_WORDS)

const EVERYONE = /^(ALL|EVERYONE|EVERYBODY|OMNES|TUTTI|COMPANY|ENSEMBLE|FULL COMPANY|WHOLE COMPANY|ALL TOGETHER|TOGETHER)$/
const PAIR = /^(BOTH|THE TWO|THE PAIR|BOTH TOGETHER)$/

/** "TESS (cont'd):" → "TESS" */
export function nameKey(label: string): string {
  return label
    .replace(/[([][^)\]]*[)\]]?/g, ' ')
    .replace(/\bcont(?:[’'`]?d|inued|\.)(?=\W|$)/gi, ' ')
    .toUpperCase()
    .replace(/[’`]/g, "'")
    .replace(/[.:,;*_"“”]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The name without its title: "MISS FINCH" → "FINCH". A bare title stays as it is. */
export function coreName(key: string): string {
  const rest = key.split(' ').filter(w => !TITLES.has(w))
  return rest.length ? rest.join(' ') : key
}

const titlesOf = (key: string) => key.split(' ').filter(w => TITLES.has(w) && w !== 'THE').join(' ')

const SMALL = new Set(['OF', 'THE', 'AND', 'DE', 'LA', 'VON', 'VAN', 'TO', 'IN', 'A'])
/** "MR. O'BRIEN" → "Mr. O'Brien". Only headings printed in capitals are touched. */
export function displayName(label: string): string {
  const clean = label.replace(/\s+/g, ' ').replace(/[:,;]+$/, '').trim()
  if (/\p{Ll}/u.test(clean.replace(/\b(?:Mr|Mrs|Dr|St)\b/g, ''))) return clean
  return clean.split(' ').map((w, i) => {
    if (/^[IVX]+\.?$/.test(w) && i > 0) return w
    if (i > 0 && SMALL.has(w.toUpperCase())) return w.toLowerCase()
    return w.toLowerCase()
      .replace(/(^|[-'’/&.“"])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())
      .replace(/^Mc(\p{L})/u, (_, b: string) => 'Mc' + b.toUpperCase())
      .replace(/(['’])S$/, '$1s')
  }).join(' ')
}

export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (row[j] < best) best = row[j]
    }
    if (best > max) return max + 1
    prev = row
  }
  return prev[b.length]
}

export type Person = { name: string; aliases: string[] }

/** Finds the one person a heading can mean, or undefined when there is none or more than one. */
export class Cast {
  private keys = new Map<string, number>()
  constructor(readonly people: Person[]) {
    people.forEach((p, i) => this.learn(i, [p.name, ...p.aliases]))
  }

  learn(i: number, labels: string[]) {
    for (const l of labels) {
      const k = nameKey(l)
      if (k && !this.keys.has(k)) this.keys.set(k, i)
    }
  }

  add(name: string): number {
    this.people.push({ name, aliases: [] })
    this.learn(this.people.length - 1, [name])
    return this.people.length - 1
  }

  exact(label: string): number | undefined {
    return this.keys.get(nameKey(label))
  }

  /** `guess` is true when the match relied on more than the script's own spelling. */
  find(label: string): { index: number; guess: boolean } | undefined {
    const key = nameKey(label)
    const hit = this.keys.get(key)
    if (hit !== undefined) return { index: hit, guess: false }
    const only = (test: (k: string) => boolean) => {
      const found = new Set([...this.keys].filter(([k]) => test(k)).map(([, i]) => i))
      return found.size === 1 ? [...found][0] : undefined
    }
    const bySurname = only(k => sameButForTitle(k, key))
    if (bySurname !== undefined) return { index: bySurname, guess: false }
    const ranked = only(k => ranks(k) === ranks(key) && ranks(k) !== k + '#')
    if (ranked !== undefined) return { index: ranked, guess: false }
    if (/^[A-Z]{2,}\.$/i.test(label.trim()) || /\b\p{L}\.?$/u.test(label.trim())) {
      const short = only(k => abbreviates(key, k)) ?? only(k => k.length > key.length && coreName(k).startsWith(key))
      if (short !== undefined) return { index: short, guess: false }
    }
    if (key.length >= 4) {
      const near = only(k => k.length >= 4 && editDistance(k, key, 1) <= 1 && !differOnlyByNumber(k, key))
      if (near !== undefined) return { index: near, guess: true }
    }
    return undefined
  }
}

/** "LADY M" for LADY MACBETH, "ANG" for ANGUS: word for word, some of them cut short. */
export function abbreviates(short: string, full: string): boolean {
  const s = short.split(' '), f = full.split(' '), letters = (x: string) => x.replace(/[^\p{L}]/gu, '').length
  return letters(short) < letters(full) && s.length === f.length && !/\d/.test(short + full) && short.replace(/ /g, '').length > 1
    && s.every((w, i) => f[i].startsWith(w)) && s.some((w, i) => w === f[i] || w.length > 1)
}

const ORDINALS = ['FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'EIGHTH', 'NINTH', 'TENTH']
const CARDINALS = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN']
/** FIRST GUARD, 1ST GUARD, 1 GUARD and GUARD 1 all come out as "GUARD#1". Other names end in a bare #. */
function ranks(key: string): string {
  let n: number | undefined
  const rest = key.split(' ').filter((w, i, all) => {
    const at = all.length < 2 || n !== undefined ? -1 : /^\d+(?:ST|ND|RD|TH)?$/.test(w) ? parseInt(w) : ORDINALS.indexOf(w) >= 0 ? ORDINALS.indexOf(w) + 1 : i ? CARDINALS.indexOf(w) + 1 : 0
    if (at <= 0) return true
    n = at
    return false
  })
  return n === undefined ? `${key}#` : `${rest.join(' ')}#${n}`
}

/** FINCH / MISS FINCH, and WORTHING / JACK WORTHING, but never MR SMITH / MRS SMITH. */
export function sameButForTitle(a: string, b: string): boolean {
  if (a === b) return true
  const ta = titlesOf(a), tb = titlesOf(b)
  if (ta && tb && ta !== tb) return false
  const ca = coreName(a), cb = coreName(b)
  if (ca === cb) return true
  const [short, long] = ca.length < cb.length ? [ca, cb] : [cb, ca]
  const words = long.split(' ')
  // "YOUNG TESS" or "FIRST GUARD" are other people, so this only holds
  // when the longer form reads as somebody's full name.
  return words.length > 1 && words.length < 5 && (words[0] === short || words.at(-1) === short) && !QUALIFIER.test(long) && !/\d/.test(long)
    && !/^(ONE|TWO|THREE|FOUR|I+|IV|V|A|B|C)$/.test(words.at(-1)!)
}

const QUALIFIER = /\b(YOUNG|OLD|OLDER|YOUNGER|FIRST|SECOND|THIRD|FOURTH|FIFTH|1ST|2ND|3RD|4TH|BIG|LITTLE|MOTHER|FATHER|VOICE|GHOST|MAN|WOMAN|BOY|GIRL)\b/
const differOnlyByNumber = (a: string, b: string) => {
  const strip = (s: string) => s.replace(/\d+|\b[IVX]+$|\b(ONE|TWO|THREE|FOUR|A|B|C|D)$/g, '#')
  return a !== b && strip(a) === strip(b) && strip(a).includes('#')
}

export type Speakers = {
  /** Indexes into the cast. */
  who: number[]
  group?: 'all' | 'both'
  /** With `all`: people left out ("ALL BUT TESS"). */
  except?: number[]
  guess?: boolean
}

export function isGroupName(label: string): boolean {
  const k = nameKey(label)
  return EVERYONE.test(k) || PAIR.test(k)
}

export function splitLabel(label: string): string[] {
  return nameLike(label).split(/\s*(?:&|\/|\+|,|;)\s*(?:and\s+)?|\s+and\s+|\s+AND\s+|\s+with\s+(?!(?:an?|the)\s)/).map(s => s.trim()).filter(Boolean)
}
const nameLike = (label: string) => label.replace(/[([][^)\]]*[)\]]?/g, ' ').replace(/[:.]\s*$/, m => (m.startsWith(':') ? '' : m)).trim()

/** "JACK & ALGERNON" → both ids. Names nobody has heard of are added to the cast. */
export function resolveLabel(label: string, cast: Cast): Speakers {
  const key = nameKey(label)
  const whole = cast.exact(label)
  if (whole !== undefined) return { who: [whole] }
  if (EVERYONE.test(key)) return { who: [], group: 'all' }
  if (PAIR.test(key)) return { who: [], group: 'both' }
  const but = /^(?:ALL|EVERYONE|EVERYBODY)(?: OF THEM)? (?:BUT|EXCEPT|EXCEPT FOR|SAVE) (.+)$/.exec(key)
  if (but) return { who: [], group: 'all', except: splitLabel(but[1]).map(n => cast.find(n)?.index).filter(i => i !== undefined) }
  const parts = splitLabel(label)
  if (parts.length > 1) {
    const all = parts.map(p => resolveLabel(p, cast))
    return { who: [...new Set(all.flatMap(a => a.who))], group: all.find(a => a.group)?.group, guess: all.some(a => a.guess) }
  }
  const hit = cast.find(label)
  if (hit) {
    if (!hit.guess) {
      cast.learn(hit.index, [label])
      cast.people[hit.index].aliases.push(displayName(label.replace(/\s*[([].*$/, '').replace(/\.$/, '')))
    }
    return { who: [hit.index], guess: hit.guess }
  }
  return { who: [cast.add(displayName(label))] }
}
