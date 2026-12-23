import type { Age, Gender, VoiceBrief } from '../core/types'
import { MANNERS } from '../voice/manner'
import type { RawItem } from './assemble'
import { genderOfName } from './firstnames'
import { type Person, nameKey } from './names'

/**
 * A voice brief from what the script says outright: titles, descriptions, and the pronouns its own
 * directions use. A first name alone counts only when there is nothing else, and the brief says so.
 */
const FEMALE_TITLE = /\b(?:MRS|MS|MISS|LADY|DAME|QUEEN|PRINCESS|DUCHESS|COUNTESS|BARONESS|EMPRESS|MOTHER|MUM|MAMA|MOM|AUNT|AUNTIE|MADAME|MADAM|MME|SIGNORA|FRAU|MISTRESS|WOMEN|GIRLS|LADIES|WITCH)\b/
const MALE_TITLE = /\b(?:MR|MISTER|SIR|LORD|KING|PRINCE|DUKE|COUNT|BARON|EMPEROR|FATHER|DAD|PAPA|UNCLE|MONSIEUR|SIGNOR|HERR|MEN|BOYS|GENTLEMEN|FRIAR|MONK)\b/
// "The king's daughter" and "a nobleman's wife" are about the second person, not the first.
const FEMALE = /\b(?:(?:wo|gentlewo|char)man|\w{2,}woman|girl|schoolgirl|lady|landlady|mother|mum|mam|mom|stepmother|grandmother|grandma|granny|nan|gran|daughter|granddaughter|wife|widow|sister|aunt|auntie|niece|queen|princess|duchess|countess|heiress|actress|waitress|hostess|mistress|seamstress|barmaid|maid|housemaid|maidservant|housekeeper|governess|nun|bride|witch|goddess|heroine|matriarch|spinster|housewife|female|she)\b(?!['’]s?\b)/gi
const MALE = /\b(?:man|manservant|\w{2,}(?<!wo|hu|ger|ro|nor|sha|talis)man|boy|schoolboy|father|dad|stepfather|grandfather|grandad|grandpa|son|grandson|husband|widower|brother|uncle|nephew|king|prince|duke|earl|baron|lord|knight|squire|waiter|butler|footman|valet|landlord|monk|friar|groom|bridegroom|patriarch|bachelor|male|guy|lad|laddie|chap|bloke|fella|he)\b(?!['’]s?\b)/gi

const ACCENTS = ['Irish', 'Scottish', 'Scots', 'Welsh', 'English', 'British', 'Cockney', 'Northern', 'Yorkshire', 'Lancashire', 'Liverpudlian', 'Scouse', 'Mancunian', 'Geordie', 'Brummie', 'West Country', 'Cornish', 'American', 'Southern', 'Texan', 'Canadian', 'Québécois', 'Australian', 'New Zealand', 'South African', 'Nigerian', 'Ghanaian', 'Kenyan', 'Jamaican', 'Trinidadian', 'Caribbean', 'Indian', 'Pakistani', 'Bengali', 'Chinese', 'Japanese', 'Korean', 'Turkish', 'Lebanese', 'Iranian', 'French', 'German', 'Austrian', 'Dutch', 'Italian', 'Sicilian', 'Spanish', 'Portuguese', 'Mexican', 'Cuban', 'Russian', 'Ukrainian', 'Polish', 'Czech', 'Hungarian', 'Romanian', 'Swedish', 'Norwegian', 'Danish', 'Greek', 'New York', 'New England', 'West Indian', 'Boston', 'Brooklyn', 'Transatlantic']
/** Where somebody comes from says how they talk. Only used after words such as "from" or "grew up in". */
const PLACES: [RegExp, string][] = [
  [/\bNew England\b/, 'New England'], [/\bWest Indies\b/, 'West Indian'],
  [/\b(?:Leeds|Bradford|Sheffield|Hull|(?<!New )York|Barnsley|Halifax|Huddersfield|Yorkshire)\b/, 'Yorkshire'],
  [/\b(?:Manchester|Salford|Bolton|Oldham|Rochdale|Wigan|Blackpool|Preston|Lancashire)\b/, 'Lancashire'],
  [/\b(?:Liverpool|Birkenhead|Merseyside)\b/, 'Liverpudlian'], [/\b(?:Newcastle|Gateshead|Sunderland|Tyneside)\b/, 'Geordie'],
  [/\bBirmingham\b(?!,? Ala)|\b(?:Dudley|Wolverhampton|Coventry|the Black Country)\b/, 'Brummie'],
  [/\b(?:Bristol|Devon|Cornwall|Somerset|Dorset|Plymouth|Exeter)\b/, 'West Country'],
  [/\b(?:the East End|Bethnal Green|Hackney|Bermondsey|Peckham|Essex)\b/, 'Cockney'],
  [/\b(?:London|Oxford|Cambridge|Kent|Surrey|Sussex|England|Norwich|Nottingham|Derby|Leicester)\b(?!,? Ont)/, 'English'],
  [/\b(?:Glasgow|Edinburgh|Aberdeen|Dundee|Inverness|Scotland|the Highlands|Fife)\b/, 'Scottish'],
  [/\b(?:Cardiff|Swansea|Wales|Merthyr|Wrexham|the Valleys)\b/, 'Welsh'], [/\b(?:Belfast|Derry|Northern Ireland|Ulster|Antrim)\b/, 'Northern Irish'],
  [/\b(?:Dublin|Cork|Galway|Limerick|Kerry|Mayo|Ireland|Donegal|Sligo)\b/, 'Irish'],
  [/\b(?:Texas|Georgia|Alabama|Mississippi|Tennessee|Louisiana|Kentucky|Carolina|New Orleans|Virginia|Arkansas|Birmingham,? Ala\w*)\b/, 'American Southern'],
  [/\b(?:New York|Brooklyn|the Bronx|Queens|New Jersey)\b/, 'New York'], [/\bBoston\b/, 'Boston'],
  [/\b(?:Chicago|Ohio|Detroit|California|Los Angeles|Philadelphia|Seattle|Minnesota|Michigan|Wisconsin|Iowa|Kansas|America|the States)\b/, 'American'],
  [/\b(?:Toronto|Vancouver|Ontario|Manitoba|Saskatchewan|Alberta|Winnipeg|Halifax, N|Nova Scotia|Newfoundland|Calgary|Canada)\b/, 'Canadian'], [/\b(?:Montreal|Montréal|Quebec|Québec)\b/, 'Québécois'],
  [/\b(?:Sydney|Melbourne|Brisbane|Perth|Adelaide|Queensland|Australia)\b/, 'Australian'], [/\b(?:Auckland|Wellington|New Zealand)\b/, 'New Zealand'],
  [/\b(?:Johannesburg|Cape Town|South Africa)\b/, 'South African'], [/\b(?:Lagos|Nigeria)\b/, 'Nigerian'], [/\b(?:Ghana|Accra)\b/, 'Ghanaian'], [/\b(?:Kingston|Jamaica)\b/, 'Jamaican'], [/\bTrinidad\b/, 'Trinidadian'],
  [/\b(?:India|Delhi|Mumbai|Bombay|Calcutta|Kolkata|Punjab)\b/, 'Indian'], [/\b(?:Paris|France|Lyon|Marseilles?)\b/, 'French'], [/\b(?:Berlin|Germany|Hamburg|Munich)\b/, 'German'], [/\b(?:Vienna|Austria)\b/, 'Austrian'],
  [/\b(?:Warsaw|Poland|Gdańsk|Gdansk|Kraków|Krakow)\b/, 'Polish'], [/\b(?:Moscow|Russia|St\.? Petersburg)\b/, 'Russian'], [/\b(?:Rome|Italy|Naples|Milan)\b/, 'Italian'], [/\b(?:Madrid|Spain|Barcelona|Seville)\b/, 'Spanish'], [/\b(?:Mexico)\b/, 'Mexican'],
]
const NUMBERS: Record<string, number> = {
  four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}
const UNITS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

const band = (n: number): Age => (n <= 12 ? 'child' : n < 36 ? 'young' : n < 62 ? 'middle' : 'old')

export function ageFrom(text: string): Age | undefined {
  const t = text.toLowerCase().replace(/[’]/g, "'")
  // "Late forties", "in his 60s": a decade, and which end of it.
  const decade = /\b(?:(early|mid|middle|late)(?:[- ]to[- ](?:early|mid|late))?[- ])?(?:(twent|thirt|fort|fift|sixt|sevent|eight|ninet)ies|(?<!\d)([2-9]0)'?s)\b/.exec(t)
  if (decade) return band((decade[2] ? NUMBERS[`${decade[2]}y`] : Number(decade[3])) + (decade[1] === 'early' ? 2 : decade[1] === 'late' ? 8 : 5))
  // A number is an age when it stands as one: "71.", "a girl of nine", "aged 9", "nine years old". "Three sons" and "31 years on the buses" aren't.
  const words = Object.keys(NUMBERS).join('|')
  for (const m of t.matchAll(new RegExp(`(^|[,;:(.–—-]\\s*|\\b(?:of|aged?|about|around|nearly|almost|barely|just|only|is|turning|over|under|age:?)\\s+|\\b(?:a|an)\\s+)(\\d{1,2}|(?:${words})(?:[- ](${UNITS.slice(1).join('|')}))?)(?![- ](?:${UNITS.slice(1).join('|')})\\b)(?=\\s*(?:$|[,;.)–—-]|years?[- ]old|yrs?\\b|or (?:so|\\d|\\w+)|but\\b|and\\b|going on|(?:to|–|-)\\s*\\d))`, 'g'))) {
    const said = m[2].split(/[- ]/), n = /^\d/.test(m[2]) ? Number(m[2]) : NUMBERS[said[0]] + Math.max(0, UNITS.indexOf(said[1]))
    if (n > 2 && !/^\s*-?\s*(?:foot|feet|inch|times|days|weeks|months|hours|minutes|men|women|children|sons|daughters)/.test(t.slice(m.index + m[0].length))) return band(n)
  }
  const any = /\b(\d{1,2})[- ](?:years?|yrs?)[- ]old\b/.exec(t)
  if (any) return band(Number(any[1]))
  if (/\b(?:middle[- ]aged|in middle age)\b/.test(t)) return 'middle'
  if (/\b(?:teenage|teenager|teens|adolescent)\b/.test(t)) return 'young'
  if (/\b(?:old|older|elderly|aged|ancient|grandmother|grandfather|grandma|grandpa|granny|gran|nan|grandad|retired|pensioner|octogenarian)\b(?! (?:school friend|friend|flame|soldier's|enough|boyfriend|girlfriend|money))/.test(t) && !/\b(?:years?|yrs?)[- ]old\b/.test(t)) return 'old'
  if (/\b(?:young(?:er)?) (?:man|woman|lady|gentleman|mother|father|couple|wife|husband|doctor|nobleman)\b/.test(t)) return 'young'
  if (/\b(?:child|children|kids?|toddler|baby|girls?|boys?|schoolboy|schoolgirl)\b/.test(t) && !/\b(?:of|with|and|her|his|their|three|two|four|for|to|the) (?:\w+ )?(?:child|children|kids|girls|boys)\b/.test(t)) return 'child'
  if (/\b(?:young|youngest|youth|student|undergraduate|ing[eé]nue)\b/.test(t)) return 'young'
  return undefined
}

/** `next` is how the cast list describes the person after this one: "his wife" says who came before her. */
export function briefFrom(person: Person, listed: string | undefined, items: RawItem[], next?: string): VoiceBrief {
  const keys = [...new Set([person.name, ...person.aliases].map(nameKey))].filter(k => k.length > 1)
  const dirs = items.flatMap(i => (i.kind === 'dir' ? [i.text] : []))
  const described = listed || introduction(keys, dirs) || ''
  const title = keys.join(' '), bare = title.toLowerCase()
  let gender: Gender = 'neutral', guessed = false
  const f = FEMALE_TITLE.test(title), m = MALE_TITLE.test(title)
  if (f !== m) gender = f ? 'female' : 'male'
  if (gender === 'neutral' && !f) gender = firstOf(bare)
  if (gender === 'neutral' && described) gender = firstOf(described)
  if (gender === 'neutral') gender = pronouns(keys, dirs, items)
  if (gender === 'neutral') gender = /^(?:his)\b/i.test(next ?? '') ? 'male' : /^(?:her)\b/i.test(next ?? '') ? 'female' : 'neutral'
  if (gender === 'neutral') { const g = genderOfName(keys); if (g) { gender = g; guessed = true } }

  const age = (described && ageFrom(described)) || ageFrom(bare.replace(/\b(?:first|second|third|one|two|three|four|five|six|seven|eight|nine|ten)\b|\d+/g, ' ')) || (/\b(?:witch|crone|hag|wizard|sage)\b/.test(`${bare} ${described.toLowerCase()}`) ? 'old' : 'middle')
  const accent = accentFrom(described), traits = traitsFrom(described)
  const evidence = [described.slice(0, 200), guessed && 'The script never says he or she, so this goes by the name.'].filter(Boolean).join(' ')
  return { gender, age, traits: traits.length ? traits : mannerOf(`${bare} ${described}`), ...(accent && { accent }), ...(evidence && { evidence }) }
}

/** With no word on how someone talks, their station is the best clue there is. */
const STATIONS: [RegExp, string[]][] = [
  [/\b(?:king|queen|emperor|empress|general|admiral|colonel|commander|judge|captain|inspector)\b(?!['’])/i, ['commanding']], [/\b(?:witch|crone|hag)\b/i, ['cackling', 'raspy']], [/\b(?:ghost|spirit|oracle|wizard)\b/i, ['otherworldly']],
  [/\b(?:guard|soldier|bouncer|sailor|sergeant|jailer|executioner|gravedigger|porter)s?\b/i, ['gruff']], [/\b(?:butler|manservant|footman|valet|housekeeper)\b/i, ['formal']],
  [/\b(?:nobleman|noblewoman|lord|lady|duke|duchess|earl|count|countess|baron|baroness|prince|princess)\b(?!['’])/i, ['refined']],
  [/\b(?:announcer|newsreader|presenter|radio|tannoy)\b/i, ['crisp']], [/\bnarrator\b/i, ['warm', 'clear']], [/\b(?:landlady|landlord|innkeeper|barmaid|cook)\b/i, ['hearty']],
  [/\b(?:priest|vicar|friar|monk|nun|nurse|doctor)\b/i, ['calm']], [/\b(?:policeman|policewoman|police|constable|officer|teacher|headmaster|headmistress|governess)\b/i, ['firm']],
]
const mannerOf = (text: string) => STATIONS.find(([r]) => r.test(text))?.[1] ?? []

export function accentFrom(text: string): string | undefined {
  // "French teacher" and "an Indian restaurant" say what, not how. "Never lost it" says it stayed.
  const adjective = ACCENTS.map(a => ({ a, at: new RegExp(`(?<![\\p{L}])${a}(?![\\p{L}]|-American)(?! (?:teacher|tutor|lessons?|restaurant|food|literature|degree|professor|history|films?|wine|bakery|army|navy|embassy|ambassador|flag))`, 'u').exec(text)?.index ?? -1 })).filter(x => x.at >= 0)
  const from = /\b(?:from|grew up in|raised in|born in|native of|born and bred in|brought up in|comes? from|by way of)\s+([^.;]{2,60})/gi
  for (const m of text.matchAll(from)) for (const [place, accent] of PLACES) { const at = place.exec(m[1]); if (at && at.index < 30) adjective.push({ a: accent, at: m.index }) }
  const best = adjective.sort((x, y) => x.at - y.at || y.a.length - x.a.length)[0]?.a
  return best === 'Southern' && /\b(?:Irish|English|England)\b/.test(text) ? undefined : best
}

const NOT_TRAITS = new Set('old older young younger elderly aged middle-aged middle teenage adolescent little small tall short single married widowed local retired former only their his her the a an of in and very rather quite somewhat aging ageing something anything everything lady party army family city country county baby body nanny granny king wedding building servant merchant student president agent lieutenant general animal critic mechanic cleric friend evening morning being nothing fishing banking housing pregnant dead alive missing unemployed divorced engaged orphaned adopted visiting professional medical legal political academic catholic musical original identical military colonial royal'.split(' '))
const ADJECTIVAL = /(?:[^l]y|ly|ful|ish|less|ous|ive|ed|ing|al|ant|ent|ic|id|ate|some|worn|able|ible|ile|spoken|hearted|tempered|mannered)$/
const PHRASES: [RegExp, string[]][] = [
  [/\bfull of questions\b|\basks? (?:too many|a lot of|endless) questions\b/i, ['curious']], [/\bstammers?\b|\bstutters?\b/i, ['hesitant']], [/\b(?:talks|speaks|babbles|chatters) when nervous\b/i, ['nervous']],
  [/\bsays little\b|\bfew words\b|\bhardly speaks\b/i, ['laconic']], [/\bworn out\b/i, ['weary']], [/\bnever stops talking\b|\btalks too much\b/i, ['lively']],
  [/\b(?:voice|sounds?) like (?:a |an |the )?(?:cello|organ|foghorn|thunder|double bass)\b/i, ['deep', 'resonant']], [/\b(?:voice|sounds?) like (?:\w+ )?(?:gravel|sandpaper|rust)\b/i, ['gravelly']], [/\b(?:voice|sounds?) like (?:\w+ )?(?:honey|velvet|silk)\b/i, ['smooth']],
  [/\bgiant\b/i, ['booming']], [/\bdeep voice/i, ['deep']], [/\bupper[- ]class\b/i, ['posh']],
]

/** Words about how someone comes across: known ones anywhere, and others where a list of adjectives would have them. */
export function traitsFrom(text: string): string[] {
  const found = new Map<string, number>()
  const add = (w: string, at: number) => { const k = w.toLowerCase(); if (!NOT_TRAITS.has(k) && !(k in NUMBERS) && !found.has(k)) found.set(k, at) }
  const plainText = text.replace(/\b(?:not|never|without|hardly|far from|anything but|no longer|isn['’]t|not at all)\s+(?:\w+\s+)?[\w-]+/gi, m => ' '.repeat(m.length))
  for (const m of plainText.matchAll(/[\p{L}]+(?:-[\p{L}]+)*/gu)) if (MANNERS.has(m[0].toLowerCase()) && !/^(?:low|big|rich|strong|dark|natural|slow|quick|cold)$/i.test(m[0])) add(m[0], m.index)
  let at = 0
  for (const chunk of plainText.split(/([,;.:()]|\s(?:and|but|yet)\s)/)) {
    // "frightened of nothing" is the opposite of frightened.
    const m = /^\s*(?:(?:an?|the|very|rather|quite|slightly|always|a bit|a little|somewhat|\w+ly)\s+)*([\p{L}]+(?:-[\p{L}]+)*)(?=\s*$|\s+(?:to|with|about|in|from|underneath|beneath|at)\b)/iu.exec(chunk)
    if (m && !/\b(?:nothing|nobody|no one)\b/i.test(chunk) && (MANNERS.has(m[1].toLowerCase()) || (/^\p{Ll}/u.test(m[1]) || at === 0 || /[.]\s*$/.test(plainText.slice(0, at))) && ADJECTIVAL.test(m[1].toLowerCase()) && m[1].length > 3)) add(m[1], at)
    at += chunk.length
  }
  const noun = /\b(?:an?|the|his|her|their)\s+((?:[\p{L}-]+,?\s+(?:and\s+)?){1,4})(?:woman|man|girl|boy|lady|gentleman|child|teenager|widow|widower|fellow|person|youth)\b/iu.exec(plainText)
  for (const w of noun?.[1].split(/[\s,]+/) ?? []) if (MANNERS.has(w.toLowerCase()) || ADJECTIVAL.test(w.toLowerCase()) || /^(?:solemn|plain|sad|bold|proud|vain|stout|thin|frail|precise)$/i.test(w)) add(w, noun!.index)
  for (const [r, ws] of PHRASES) { const m = r.exec(text); if (m) ws.forEach(w => add(w, m.index)) }
  return [...found].sort((a, b) => a[1] - b[1]).map(([w]) => w).slice(0, 5)
}

/** The first person named by a noun is the one described: "wife of John, a tall man" is the wife. */
const firstOf = (t: string): Gender => {
  const first = (r: RegExp) => [...t.matchAll(r)].find(m => !/\b(?:to|with|of|for|by|from|loves|knew)\s+(?:(?:an?|the|his|her|their|two|three|four)\s+)?(?:[\w-]+\s+){0,2}$/i.test(t.slice(0, m.index)))?.index ?? Infinity
  const f = first(FEMALE), m = first(MALE)
  if (f !== m) return f < m ? 'female' : 'male'
  const own = /\bin (?:her|his)\b|\bh(?:er|im)self\b/i.exec(t)?.[0].toLowerCase() ?? ''
  return /her/.test(own) ? 'female' : own ? 'male' : 'neutral'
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
      if (at && !others.length) {
        vote(sentence.slice(at.index), 1)
        // "CAL turns up his collar." Weaker, because the collar could be somebody else's.
        const own = /\b(his|her)\s+(?:own\s+)?\p{Ll}|\bfor (him|her)\W*$/iu.exec(sentence.slice(at.index))
        if (own && at.index < 3) { if (/his|him/i.test(own[0])) m += 0.5; else f += 0.5 }
      }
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
