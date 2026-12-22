import type { Age, Gender, VoiceBrief } from '../core/types'
import type { RawItem } from './assemble'
import { type Person, nameKey } from './names'

/**
 * A voice brief from what the script says outright: titles, descriptions, and the pronouns its own
 * directions use. A first name alone is never taken as a clue.
 */
const FEMALE_TITLE = /\b(?:MRS|MS|MISS|LADY|DAME|QUEEN|PRINCESS|DUCHESS|COUNTESS|BARONESS|EMPRESS|MOTHER|MUM|MAMA|MOM|AUNT|AUNTIE|GRANDMOTHER|GRANDMA|MADAME|MADAM|MME|WOMAN|GIRL|SISTER|WIFE|DAUGHTER|WAITRESS|ACTRESS|WITCH)\b/
const MALE_TITLE = /\b(?:MR|MISTER|SIR|LORD|KING|PRINCE|DUKE|COUNT|BARON|EMPEROR|FATHER|DAD|PAPA|UNCLE|GRANDFATHER|GRANDPA|MONSIEUR|MAN|BOY|BROTHER|HUSBAND|SON|WAITER|FRIAR|MONK)\b/
const FEMALE = /\b(?:woman|girl|lady|mother|daughter|wife|widow|sister|aunt|niece|grandmother|granddaughter|actress|waitress|heroine|matriarch|spinster|housewife|female)\b/i
const MALE = /\b(?:man|boy|gentleman|father|son|husband|widower|brother|uncle|nephew|grandfather|grandson|waiter|patriarch|bachelor|male|guy|lad)\b/i

const ACCENTS = ['Irish', 'Scottish', 'Welsh', 'English', 'British', 'Cockney', 'Northern', 'Yorkshire', 'Liverpudlian', 'Geordie', 'American', 'Southern', 'Texan', 'Canadian', 'Québécois', 'Australian', 'New Zealand', 'South African', 'Nigerian', 'Jamaican', 'Caribbean', 'Indian', 'French', 'German', 'Italian', 'Spanish', 'Mexican', 'Russian', 'Polish', 'Swedish', 'Norwegian', 'Greek', 'New York', 'Boston']
const NUMBERS: Record<string, number> = {
  four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}
const NOT_TRAITS = new Set('old older young younger elderly aged middle-aged middle teenage adolescent little small tall short single married widowed local retired former only their his her the a an of in and very rather quite somewhat aging ageing'.split(' '))

export function ageFrom(text: string): Age | undefined {
  const t = text.toLowerCase()
  const digits = /\b(?:aged?\s*:?\s*)?(\d{1,2})(?:s|\s*(?:years?|yrs?)(?:[\s-]old)?|[\s-]year[\s-]old)?\b/.exec(t)
  const word = new RegExp(`\\b(${Object.keys(NUMBERS).join('|')})(?:ies|[- ](?:one|two|three|four|five|six|seven|eight|nine))?\\b`).exec(t.replace(/(twent|thirt|fort|fift|sixt|sevent|eight|ninet)ies/g, '$1y'))
  const n = digits ? Number(digits[1]) : word ? NUMBERS[word[1]] : undefined
  if (n !== undefined && n > 2) return n <= 12 ? 'child' : n < 36 ? 'young' : n < 62 ? 'middle' : 'old'
  if (/\b(?:middle[- ]aged)\b/.test(t)) return 'middle'
  if (/\b(?:old|elderly|aged|ancient|grandmother|grandfather|retired)\b/.test(t)) return 'old'
  if (/\b(?:child|girl|boy|schoolboy|schoolgirl|toddler|kid)\b/.test(t) && !/\byoung (?:man|woman)\b/.test(t)) return /\b(?:teenage|adolescent)\b/.test(t) ? 'young' : 'child'
  if (/\b(?:young|teenage|teenager|adolescent|youth|student)\b/.test(t)) return 'young'
  return undefined
}

export function briefFrom(person: Person, listed: string | undefined, items: RawItem[]): VoiceBrief {
  const keys = [...new Set([person.name, ...person.aliases].map(nameKey))].filter(k => k.length > 1)
  const dirs = items.flatMap(i => (i.kind === 'dir' ? [i.text] : []))
  const described = listed || introduction(keys, dirs) || ''
  let gender: Gender = 'neutral'
  const title = keys.join(' ')
  const f = FEMALE_TITLE.test(title), m = MALE_TITLE.test(title)
  if (f !== m) gender = f ? 'female' : 'male'
  else if (described) gender = firstOf(described)
  if (gender === 'neutral') gender = pronouns(keys, dirs, items)

  const noun = /\b(?:a|an|the|his|her|their)\s+((?:[\p{L}-]+,?\s+(?:and\s+)?){1,4})(?:woman|man|girl|boy|lady|gentleman|child|teenager|widow|widower|fellow|person|youth)\b/iu.exec(described)
  const traits = (noun?.[1] ?? '').toLowerCase().split(/[\s,]+/).filter(w => w && !NOT_TRAITS.has(w) && !FEMALE.test(w) && !MALE.test(w) && !(w in NUMBERS)).slice(0, 4)
  const accent = ACCENTS.find(a => new RegExp(`\\b${a}\\b`).test(described))
  return {
    gender, age: (described && ageFrom(described)) || 'middle', traits,
    ...(accent && { accent }), ...(described && { evidence: described.slice(0, 200) }),
  }
}

const firstOf = (t: string): Gender => {
  const f = FEMALE.exec(t)?.index ?? Infinity, m = MALE.exec(t)?.index ?? Infinity
  // "Wife of John, a tall man" describes the wife: the first noun wins. "Her son" is a son.
  if (f !== m) return f < m ? 'female' : 'male'
  const own = /\b(?:she|he)\b|\bin (?:her|his)\b/i.exec(t)?.[0].toLowerCase() ?? ''
  return /she|her/.test(own) ? 'female' : own ? 'male' : 'neutral'
}

/** "TESS, a solemn girl of nine, on the stairs" → "a solemn girl of nine" */
function introduction(keys: string[], dirs: string[]): string | undefined {
  for (const d of dirs) for (const k of keys) {
    const m = new RegExp(`(?:^|[^\\p{L}])${escape(k)}\\s*(?:,|\\(|is)\\s*((?:an?|the|in (?:his|her|their)|his|her|\\d+s?|${Object.keys(NUMBERS).join('|')})\\b[^.;)]{0,140})`, 'iu').exec(d)
    if (!m) continue
    const said = m[1].split(/,\s+(?=(?:in|on|at|by|is|sits|stands|enters|wearing|and)\b)/)[0].trim()
    if (firstOf(said) !== 'neutral' || ageFrom(said)) return said
  }
  return undefined
}

function pronouns(keys: string[], dirs: string[], items: RawItem[]): Gender {
  let f = 0, m = 0
  const vote = (t: string, weight: number) => {
    if (/(?:^|[^\p{L}])(?:she|herself)(?![\p{L}])/iu.test(t)) f += weight
    if (/(?:^|[^\p{L}])(?:he|himself)(?![\p{L}])/iu.test(t)) m += weight
  }
  const named = new RegExp(`(?:^|[^\\p{L}])(?:${keys.map(escape).join('|')})(?![\\p{L}])`, 'iu')
  for (const d of dirs) {
    let about = false
    for (const sentence of d.split(/(?<=[.!?])\s+/)) {
      // Only a sentence about this one person says whose "he" it is, and so does a "He" that opens the next one.
      const others = (sentence.match(/\b\p{Lu}[\p{Lu}'’]{2,}\b/gu) ?? []).filter(w => !keys.some(k => k.includes(nameKey(w))))
      const at = named.exec(sentence)
      if (at && !others.length) vote(sentence.slice(at.index), 1)
      else if (about && !at && !others.length && /^(?:she|he)\b/i.test(sentence)) vote(sentence.slice(0, 4), 1)
      about = at !== null && !others.length
    }
  }
  // "She exits." straight after her own speech.
  items.forEach((i, n) => {
    const before = items[n - 1]
    if (i.kind === 'dir' && /^(?:she|he)\b/i.test(i.text) && before?.kind === 'line' && before.speakers.length === 1 && keys.includes(nameKey(before.speakers[0])))
      vote(i.text.slice(0, 4), 0.34)
  })
  // Someone's own asides: "(Deep in his newspaper)". "To him" is about the other person.
  for (const i of items) if (i.kind === 'line' && i.speakers.length === 1 && keys.includes(nameKey(i.speakers[0])))
    for (const s of i.segs) if (s.k === 'dir') {
      const own = /^[([]\s*\p{L}*(?:ing|ed|s)?\s*(?:in|with|from|on|up|down|through|over|into|off|out of|under)?\s*(his|her)\s+(?:own\s+)?\p{Ll}/iu.exec(s.t)?.[1]?.toLowerCase()
      if (own === 'his') m++
      if (own === 'her') f++
      vote(s.t, 0.5)
    }
  if (f + m < 1) return 'neutral'
  return f > m * 2 ? 'female' : m > f * 2 ? 'male' : 'neutral'
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\.?\\s+')
