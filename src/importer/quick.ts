import type { Play, Seg } from '../core/types'
import { type CastEntry, type RawItem, type RawLine, type Section, assemble, joinText, unpaged } from './assemble'
import { briefFrom } from './brief'
import { check } from './check'
import { ScriptError } from './errors'
import { type ScriptInput, type Source, type TextLine, openSource } from './files'
import { bareNumber, headingOf, isBreak, isCastHeading, isEnding, isSettingHeading } from './headings'
import { Cast, abbreviates, coreName, displayName, editDistance, isGroupName, nameKey, sameButForTitle, splitLabel } from './names'

/** Reads a script with rules alone: no key, no cost, nothing leaves the device. */
export async function quickRead(input: ScriptInput): Promise<{ play: Play; warnings: string[] }> {
  const source = await openSource(input)
  if (!source.hasText)
    throw new ScriptError('needs_claude', 'The pages in that PDF are pictures with no text behind them. Only Claude can read those, so add your Anthropic key in Settings.')
  return quickPlay(source)
}

export function quickPlay(source: Source): { play: Play; warnings: string[] } {
  if (looksLikeSidesList(source.lines)) throw sidesListError()
  const named = quickItems(source.lines, source)
  const read = named.lineCount ? named : monologue(source)
  if (!read) {
    throw new ScriptError('not_a_script', source.scanned
      ? 'No speeches turned up in that scan. Claude reads the pages themselves, so it may do better.'
      : 'No speeches turned up in that file. The app looks for a character’s name before each line.')
  }
  const { play, warnings } = assemble({
    title: read.title ?? titleFromFile(source.name), author: read.author, cast: read.cast, items: read.items,
    sections: proposeSections(read.items),
    source: { file: source.name, readBy: 'quick', at: Date.now() },
  })
  if (read !== named) warnings.push('There are no character names in this script, so it was read as one person speaking. Rename “Speaker” if you like.')
  if (read.share < 0.5) warnings.push('Less than half of this script could be matched to a speaker. Check the first few pages before you rehearse.')
  const checked = check(play, { ...source, lines: read.kept }, {})
  return { play: unpaged(checked.play, source.paged), warnings: [...warnings, ...checked.warnings] }
}

export type QuickItems = {
  items: RawItem[]; cast: CastEntry[]; title?: string; author?: string; lineCount: number
  /** Share of the text inside the play that sits under a speaker or reads as a direction. */
  share: number
  /** The lines that make up the play, without page furniture, front and back matter. */
  kept: TextLine[]
}

type Options = { paged?: boolean; scanned?: boolean; kind?: Source['kind']; /** Read every line as part of the play. */ whole?: boolean }

export function quickItems(source: TextLine[], opts: Options = {}): QuickItems {
  const lines = nameNumbers(sideBySide(withColumns(withoutCueNumbers(withoutFurniture(source.map(tidyLine), opts.paged ?? false)))))
  const front = castList(lines)
  const layout = findLayout(lines, front)
  const span = opts.whole ? { from: 0, to: lines.length } : playSpan(lines, layout, front)
  const { items, unsure } = readBody(lines, layout, span, opts.kind)
  const title = findTitle(lines.slice(0, span.from), !opts.scanned)
  const speakers = layout.names.people.map((p, i) => ({ name: ranked(p), aliases: p.aliases, seen: layout.seen[i] ?? 0 })).filter(p => p.seen > 0)
  const cast = speakers.map((p): CastEntry => {
    const listed = front.entries.find(e => e.name === p.name || p.aliases.includes(e.name))
    const next = listed && front.entries[front.entries.indexOf(listed) + 1]?.description
    return { name: p.name, aliases: p.aliases, ...(listed?.description && { description: listed.description }), brief: briefFrom(p, listed?.description, items, next) }
  })
  const lineCount = items.filter(i => i.kind === 'line').length
  const total = items.reduce((n, i) => n + weigh(i), 0)
  return { items, cast, ...title, lineCount, share: total ? 1 - unsure / total : 0, kept: lines.slice(span.from, span.to) }
}

/** "1. WITCH" reads better in a cast list as "First Witch". */
function ranked(p: { name: string; aliases: string[] }): string {
  const m = /^(\d{1,2})\.?\s+(\p{L}.*)$/u.exec(p.name), nth = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth'][Number(m?.[1])]
  if (!m || !nth) return p.name
  p.aliases.push(p.name)
  return `${nth} ${m[2]}`
}

/** Small slips that OCR makes everywhere. */
function tidyLine(l: TextLine): TextLine {
  const text = l.text.replace(/([([])\1+/g, '$1').replace(/([)\]])\1+/g, '$1').replace(/\u00ad(?=.)/g, '')
  return text === l.text ? l : { ...l, text }
}

const weigh = (i: RawItem) => (i.kind === 'line' ? i.segs.reduce((n, s) => n + s.t.length, 0) : i.text.length)

// ---------- page furniture ----------

const PAGE_NUMBER = /^[\s\-–—•.|]*(?:p(?:age|g|\.)?\.?\s*)?(?:\d{1,4}|[ivxl]{2,6}|[IVXL]{2,6})(?:\s*(?:of|\/)\s*\d{1,4})?[\s\-–—•.|]*$/i
const CONTINUED = /^\W*(?:continued|more|cont['’]?d)\W*(?:\d+\W*)?$/i

/** Drops page numbers, running heads and "(CONTINUED)". */
export function withoutFurniture(lines: TextLine[], paged: boolean): TextLine[] {
  const pages = new Map<number, TextLine[]>()
  for (const l of lines) pages.set(l.page, [...(pages.get(l.page) ?? []), l])
  // "4  Counter Service" on the left-hand pages is "Counter Service  5" on the right.
  const numbered = (t: string) => /^\d{1,4}\s|\s\d{1,4}$/.test(t)
  const shape = (t: string) => t.toLowerCase().replace(/^\d{1,4}\s+|\s+\d{1,4}$/g, '').replace(/\d+/g, '#').replace(/[^\p{L}#]+/gu, ' ').trim()
  const edge = new Map<string, number>(), middle = new Map<string, number>()
  if (paged) for (const ls of pages.values()) ls.forEach((l, i) => {
    const into = i < 2 || i >= ls.length - 2 ? edge : middle
    into.set(shape(l.text), (into.get(shape(l.text)) ?? 0) + 1)
  })
  const min = Math.max(3, pages.size * 0.12)
  return lines.filter(l => {
    const ls = pages.get(l.page)!, i = ls.indexOf(l), atEdge = i < 2 || i >= ls.length - 2
    const s = shape(l.text), times = edge.get(s) ?? 0
    // Speakers' names also sit at the top of many pages, but they turn up mid-page too.
    const header = paged && atEdge && s.length > 1 && times >= (numbered(l.text) ? Math.min(min, 2) : min) && (middle.get(s) ?? 0) < times * 0.15 && !headingOf(l.text)
    const junk = (paged && atEdge && PAGE_NUMBER.test(l.text) && !l.bold) || CONTINUED.test(l.text) || header || !/[\p{L}\d]|^\W*(?:\.{2,}|…|\?|!)\W*$/u.test(l.text)
    return !junk
  })
}

/** Radio and recording scripts number every cue: "14. JACK: Who, me?" Verse is numbered every fifth line. */
function withoutCueNumbers(lines: TextLine[]): TextLine[] {
  const cue = /^(\d{1,4})[.):]?(?:\s+)(?=[\p{L}([“"'‘])/u
  const found = lines.flatMap((l, i) => { const m = cue.exec(l.text); return m ? [{ i, n: Number(m[1]), end: m[0].length }] : [] })
  const steps = found.slice(1).filter((f, k) => { const d = f.n - found[k].n; return (d > 0 && d <= 3) || f.n <= 2 }).length
  const labels = new Set(found.map(f => /^[^:\t.(]{2,30}/.exec(lines[f.i].text.slice(f.end))?.[0].trim()))
  // Three witches count to three over and over; cues run on, over many names.
  const cued = found.length >= 10 && steps >= (found.length - 1) * 0.9 && Math.max(...found.map(f => f.n)) >= 10 && labels.size > 1 && found.length > lines.length * 0.15
  const ends = lines.flatMap(l => { const m = /\t(\d{1,4})$/.exec(l.text); return m ? [Number(m[1])] : [] })
  const counted = ends.length >= 4 && ends.filter(n => n % 5 === 0).length > ends.length * 0.8
  if (!cued && !counted) return lines
  const at = new Map(cued ? found.map(f => [f.i, f]) : [])
  return lines.map((l, i) => {
    const text = l.text.slice(at.get(i)?.end ?? 0).replace(counted ? /\t\d{1,4}$/ : /$^/, '')
    return text === l.text ? l : { ...l, text, cells: undefined, lead: l.lead && text.startsWith(l.lead) ? l.lead : undefined }
  })
}

/** A long name nearly fills its column, leaving a gap no wider than a space or two. The next column still starts where it always does. */
function withColumns(lines: TextLine[]): TextLine[] {
  const at = (x: number) => Math.round(x / 3), columns = new Map<number, number>()
  for (const l of lines) columns.set(at(l.x), (columns.get(at(l.x)) ?? 0) + 1)
  for (const l of lines) if (l.cells && l.cells[0].t.length <= 30) columns.set(at(l.cells[1].x), (columns.get(at(l.cells[1].x)) ?? 0) + 1)
  return lines.map(l => {
    if (!l.cells || l.cells[0].t.length > 30 || (columns.get(at(l.cells[1].x)) ?? 0) < 5) return l
    const first = l.cells[0].t.trim()
    return l.text.startsWith(first) && !l.text.startsWith(`${first}\t`) ? { ...l, text: `${first}\t${l.text.slice(first.length).trim()}` } : l
  })
}

/** Two people printed next to each other, talking at once: one after the other, left then right. */
function sideBySide(lines: TextLine[]): TextLine[] {
  const alone = new Map<string, TextLine[]>()
  for (const l of lines) if (CAPS_ALONE.test(l.text)) alone.set(nameKey(l.text), [...(alone.get(nameKey(l.text)) ?? []), l])
  // In a script that runs names in, the same names open other lines.
  const known = new Set(alone.keys())
  for (const l of lines) { const m = CAPS_BESIDE.exec(l.text); if (m) known.add(nameKey(m[1])) }
  const out: TextLine[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], heads = l.cells?.map(c => c.t.trim()) ?? []
    if (heads.length !== 2 || !heads.every(h => CAPS_ALONE.test(h) && labelOk(h)) || !heads.some(h => known.has(nameKey(h)))) { out.push(l); continue }
    const names = l.cells!
    const rows: TextLine[] = []
    for (let k = i + 1; k < lines.length && rows.length < 40; k++) {
      const r = lines[k]
      if (r.page !== l.page || (r.gap && rows.length) || CAPS_BESIDE.test(r.text) || CAPS_ALONE.test(r.text) && alone.has(nameKey(r.text)) || headingOf(r.text)) break
      rows.push(r)
    }
    const firsts = rows.flatMap(r => (r.cells ?? []).slice(1).map(c => c.x)).concat(rows.filter(r => r.x > names[0].x + 30).map(r => r.x))
    const right = Math.min(names[1].x, ...firsts.filter(x => x > names[0].x))
    const side = [[] as string[], [] as string[]]
    for (const r of rows) for (const c of r.cells ?? [{ x: r.x, t: r.text }]) side[c.x >= right - 6 ? 1 : 0].push(c.t.trim())
    // A table with names in both columns of its first row, or a list: not two speeches.
    if (!side.every(s => s.length)) { out.push(l); continue }
    const place = (ls: TextLine[] | undefined, other: number) => { const xs = (ls ?? []).map(x => x.x).sort((a, b) => a - b); return xs[xs.length >> 1] ?? other }
    const under = place([...alone.values()].flat().map(h => lines[lines.indexOf(h) + 1]).filter(Boolean), l.x)
    names.forEach((n, s) => {
      const like = alone.get(nameKey(n.t))?.[0]
      out.push({ text: n.t.trim(), page: l.page, x: like?.x ?? place([...alone.values()].flat(), l.x), right: like?.right, gap: true })
      side[s].forEach(t => out.push({ text: t, page: l.page, x: under, gap: false }))
    })
    i += rows.length
  }
  return out
}

/** Many modern plays head their scenes with a number and nothing else. Only a run that counts up from one is believed. */
function nameNumbers(lines: TextLine[]): TextLine[] {
  if (lines.some(l => headingOf(l.text)?.scene)) return lines
  const at: number[] = []
  let next = 1
  lines.forEach((l, i) => {
    const n = bareNumber(l.text)
    if (n === undefined) return
    const digits = /\d/.test(l.text), before = lines[i - 1], after = lines[i + 1]
    // A stray page number falls anywhere; a scene ends before its number.
    const alone = l.gap || l.bold || l.centred || /^(?:Heading|Title)/.test(l.style ?? '') || (!digits && !!before && /[.!?…)\]”"—-]$/.test(before.text))
    if (!after || !alone || (digits && before && !/[.!?…)\]”"—-]$/.test(before.text) && !l.bold && next > 1)) return
    if (n === next || (n === 1 && next > 2)) { at.push(i); next = n + 1 }
  })
  if (at.length < 2) return lines
  const set = new Set(at)
  return lines.map((l, i) => (set.has(i) ? { ...l, text: `Scene ${l.text.replace(/^[\W_]+|[\W_]+$/g, '')}`, gap: true } : l))
}

// ---------- cast list ----------

type Front = { entries: { name: string; aliases: string[]; description?: string }[]; lines: Set<number> }

/** "MARGIT, a widow of sixty" */
const ENTRY = /^((?:\p{Lu}[\p{L}.'’]*|of|the|and|de|&)(?:[ -](?:\p{Lu}[\p{L}.'’]*|\d+|of|the|and|de|&)){0,4})\s*(?:[,:;(\t]|\s[-–—]\s|[—–]|\.{2,}|$)\s*(.*)$/u

function castList(lines: TextLine[]): Front {
  const out: Front = { entries: [], lines: new Set() }
  const at = lines.findIndex(l => isCastHeading(l.text))
  if (at < 0 || at > lines.length * 0.4 + 40) return out
  out.lines.add(at)
  for (let i = at + 1; i < Math.min(lines.length, at + 90); i++) {
    const t = lines[i].text
    if (headingOf(t) || isSettingHeading(t)) break
    const m = ENTRY.exec(t)
    const name = m?.[1].replace(/[.\s]+$/, '').replace(/^(?:An?|AN?)\s+(?=\p{Lu})/u, '')
    if (m && name && (lines[i].gap || !out.entries.length || lines[i].x <= lines[at + 1].x + 6 || name === name.toUpperCase())) {
      // The second time a name opens a line, the play has begun.
      if (out.entries.some(e => nameKey(e.name) === nameKey(name))) break
      // "WOMAN 1, WOMAN 2: market traders" is one description for two people.
      const more = /^((?:\p{Lu}[\p{Lu}\d'’. -]*(?:,|&|and)?\s*)+)\s*(?:[:(\t]|\s[-–—]\s|$)\s*(.*)$/u.exec(m[2])
      const others = more && /[,&]/.test(t.slice(0, t.length - more[2].length)) ? more[1].split(/,|&|\band\b/).map(n => n.trim()).filter(n => /\p{Lu}{2}/u.test(n) && !/^J\.? ?P\.?$|^[A-Z.]{2,5}$/.test(n)) : []
      const description = (others.length ? more![2] : m[2]).replace(/^\(|\)$/g, '').trim() || undefined
      for (const n of [name, ...others]) if (!out.entries.some(e => nameKey(e.name) === nameKey(n))) out.entries.push({ name: displayName(n), aliases: [], description })
    } else if (out.entries.length && t.length < 400) {
      const last = out.entries.at(-1)!, usual = out.entries.filter(e => e.description).length > 1
      // A paragraph of its own is a note or the play's first direction, unless descriptions here are set that way.
      if (lines[i].gap && usual && (!last.description || /[.!?)]$/.test(last.description) || /^[([]/.test(t))) {
        const goesOn = lines.slice(i + 1, i + 6).some(l => l.gap && ENTRY.exec(l.text)?.[2] && !/^[^,;(\t–—-]*[:.]/.test(l.text) && !headingOf(l.text))
        if (!goesOn) break
      } else last.description = joinText(last.description ?? '', t)
    } else if (!out.entries.length && i > at + 4) break
    out.lines.add(i)
  }
  return out
}

// ---------- layout ----------

type Head = { label: string; rest: string; aside?: string; /** "(CONT'D)": the same speech, picked up again. */ cont?: boolean }
type Layout = {
  style: 'above' | 'beside'
  heads: Map<number, Head>
  names: Cast
  seen: number[]
}

const TITLE = '(?:Mr|Mrs|Ms|Miss|Dr|St|Sir|Lady|Lord|Prof|Rev|Capt|Sgt|MR|MRS|MS|MISS|DR|ST|SIR|LADY|LORD|PROF|REV|CAPT|SGT)\\.?\\s+'
const CAPS_WORD = "[\\p{Lu}\\d][\\p{Lu}\\d'’\\-]*"
// A tab is where a column ends, so no name runs across one. "1. WITCH" is a name with a number.
const CAPS_NAME = `(?:\\d{1,2}\\. ?(?=\\p{Lu}{3}))?(?:${TITLE})?(?:${CAPS_WORD}|Mc${CAPS_WORD})(?:(?: *\\.? *[&,/+] *| +(?:and +|with +|AND +)?)(?:\\d{1,2}\\. ?(?=\\p{Lu}{3}))?(?:${TITLE})?(?:${CAPS_WORD}|Mc${CAPS_WORD}|of|the|OF|THE)){0,7}`
const PLAIN_NAME = `(?:${TITLE})?\\p{Lu}[\\p{L}'’\\-]+(?:(?: *& *| +(?:and +)?)(?:\\p{Lu}[\\p{L}'’\\-]*|\\d+)){0,2}`
const ASIDE = '(?:\\s*([(\\[][^)\\]]{0,160}[)\\]]))?'
const re = (name: string, tail: string) => new RegExp(`^(${name})\\.?${ASIDE}${tail}$`, 'u')
const CAPS_ALONE = re(CAPS_NAME, '\\s*[:.]?(?:\\s*\\^)?')
const PLAIN_ALONE = re(PLAIN_NAME, '\\s*:')
const CAPS_BESIDE = re(CAPS_NAME, '(?:\\t|\\s*[:.;](?!\\.)\\s*(?:--|[-–—])?|\\s*\\.?\\s*(?:[–—]|--)|\\s+-(?=\\s)|(?<=[)\\]])\\s)\\s*(\\S.*)')
const PLAIN_BESIDE = re(PLAIN_NAME, '(?:\\t|\\s*([:.])(?!\\.)\\s*(?:--|[-–—])?)\\s*(\\S.*)')

/** Something to say, or a silence printed as "…". Not the end of a direction: "[Enter Ann and\nTom.]" */
const SAYS = /[\p{L}\d]|\.{2,}|[…?!]/u
/** "SOUND: A DOOR." and "MUSIC: UP AND UNDER." are cues for the crew, whatever the layout. */
const CUE = /^(?:SOUNDS?|MUSIC|FX|F\/X|SFX|GRAMS|LX|ATMOS|LIGHTS?|LIGHTING|SOUND EFFECTS?|EFFECTS?)\s*[:.–—-]\s*\S/
/** Parts for a crowd: often they sing one line and are gone. */
const CHORUS = /^(?:THE )?(?:MEN|WOMEN|CHORUS|CROWD|BOYS|GIRLS|CHILDREN|VOICES|OTHERS|GUARDS|SOLDIERS|DANCERS|SINGERS|KIDS|LADIES|GENTLEMEN|GUESTS|MOB|TOWNSPEOPLE|VILLAGERS|SOPRANOS|ALTOS|TENORS|BASSES|(?:MEN|WOMEN) AND (?:MEN|WOMEN)|GROUP \w+)$/

const NOT_NAMES = new Set(('YES NO OH AH WELL NOW THEN HERE THERE GOOD FINE RIGHT OKAY OK SORRY PLEASE THANKS WHAT WHY WHO WHERE WHEN HOW NEVER ALWAYS NOTHING EXACTLY LISTEN LOOK WAIT STOP ' +
  'HELLO GOODBYE GOD CHRIST JESUS DAMN PERHAPS MAYBE REALLY TRUE TIME PLACE SETTING SCENE ACT NOTE NOTES TITLE AUTHOR CREDIT PAUSE SILENCE BEAT BLACKOUT CURTAIN MUSIC SOUND LIGHTS LIGHT CUT FADE ENTER EXIT EXEUNT ' +
  'END THE A AN AND BUT SO IF I IT HE SHE THEY WE YOU THIS THAT TODAY TOMORROW YESTERDAY INTERMISSION INTERVAL CHARACTERS CAST CONTINUED MORE').split(' '))

/** Characters called A and B are common enough, but one letter is only believed when it keeps coming back. */
const isLetter = (label: string) => /^\p{Lu}$/u.test(nameKey(label)) && nameKey(label) !== 'I'

function labelOk(label: string) {
  const k = nameKey(label)
  if (isLetter(label)) return true
  if (splitLabel(label).length > 1 && splitLabel(label).every(isLetter)) return true
  if (!k || !/\p{L}{2}|\d/u.test(k) || k.length > 60) return false
  if (NOT_NAMES.has(k) || headingOf(label) || isBreak(label) || isEnding(label) || isCastHeading(label) || isSettingHeading(label)) return false
  return !/^(?:CUT|FADE|DISSOLVE|SMASH|MATCH) (?:TO|IN|OUT)\b/.test(k)
}

function headAlone(l: TextLine): Head | undefined {
  // "**A** NO IT ISN'T." has its name marked off already.
  if (l.lead && l.lead.length < l.text.length && labelOk(l.lead.replace(/[:.\s]+$/, ''))) return undefined
  const cont = CONT.test(l.text)
  if (/character/i.test(l.style ?? '')) return { label: l.text.replace(/[([].*$/, '').trim(), aside: realAside(/[([].*$/.exec(l.text)?.[0]), rest: '', cont }
  const m = CAPS_ALONE.exec(l.text) ?? PLAIN_ALONE.exec(l.text)
    ?? (l.bold && l.text.length < 32 && !/[.?!]$/.test(l.text) ? re(PLAIN_NAME, '').exec(l.text) : null)
  return m && labelOk(m[1]) ? { label: m[1], aside: realAside(m[2]), rest: '', cont } : undefined
}

function headBeside(l: TextLine): (Head & { plain?: string }) | undefined {
  // A bracket closed but never opened here: the end of a direction, "(He looks at\nANN.) I know her."
  if (CUE.test(l.text) || /^[^([]*[)\]]/.test(l.text)) return undefined
  if (l.lead && l.lead.length < l.text.length) {
    const label = l.lead.replace(/[:.\s–—-]+$/, '')
    const rest = l.text.slice(l.lead.length).replace(/^\s*(?:[:.](?!\.))?\s*(?:[–—-](?=\s))?\s*/, '')
    if (labelOk(label) && rest && (re(PLAIN_NAME, '').test(label) || re(CAPS_NAME, '').test(label))) return { label, rest }
  }
  const caps = CAPS_BESIDE.exec(l.text)
  if (caps && labelOk(caps[1]) && SAYS.test(caps[3])) return { label: caps[1], aside: realAside(caps[2]), rest: caps[3], cont: CONT.test(caps[2] ?? '') }
  const plain = PLAIN_BESIDE.exec(l.text)
  if (plain && labelOk(plain[1]) && SAYS.test(plain[4])) return { label: plain[1], aside: realAside(plain[2]), rest: plain[4], plain: plain[3] ?? '\t' }
  return undefined
}

const CONT = /[([]\s*cont(?:[’'`]?d|inue[ds]?|inuing|\.)?\s*[)\]]/i
/** "(CONT'D)" and "(V.O.)" are for the crew, not for someone learning the line. */
const realAside = (a?: string) => (a && !CONT.test(a) && !/^[([]\s*(?:more|v\.?\s?o\.?|o\.?\s?[sc]\.?)\s*[)\]]$/i.test(a) ? a : undefined)

function findLayout(lines: TextLine[], front: Front): Layout {
  const listed = new Cast(front.entries.map(e => ({ name: e.name, aliases: [] })))
  const above = new Map<number, Head>(), beside = new Map<number, Head & { plain?: string }>()
  lines.forEach((l, i) => {
    if (front.lines.has(i)) return
    const a = headAlone(l), next = lines[i + 1]
    if (a && next && !headingOf(next.text)) above.set(i, a)
    if (a) return
    const b = headBeside(l)
    if (b) beside.set(i, b)
  })
  const tally = (heads: Map<number, Head>) => {
    const n = new Map<string, number>()
    for (const h of heads.values()) for (const p of splitLabel(h.label)) n.set(nameKey(p), (n.get(nameKey(p)) ?? 0) + 1)
    return n
  }

  const letters = new Map<string, number>()
  for (const h of [...above.values(), ...beside.values()]) if (isLetter(h.label)) letters.set(nameKey(h.label), (letters.get(nameKey(h.label)) ?? 0) + 1)
  const often = [...letters.values()].filter(n => n >= 4).length > 1
  const lettered = (h: Head) => splitLabel(h.label).filter(isLetter).every(p => listed.exact(p) !== undefined || (often && letters.get(nameKey(p))! >= 2))
  for (const heads of [above, beside]) for (const [i, h] of heads) if (!lettered(h)) heads.delete(i)

  // "Yes. I know." and "Jack. I know." have the same shape: names come back again and again,
  // and open a good share of all the paragraphs.
  const besideCount = tally(beside)
  const plain = [...beside.values()].filter(h => h.plain === '.')
  const plainRepeat = plain.filter(h => besideCount.get(nameKey(h.label))! >= 3).length
  const believePlain = plainRepeat >= 4 && plainRepeat >= plain.length * 0.5 && plainRepeat > lines.length * 0.04
  for (const [i, h] of beside)
    if (h.plain === '.' && !(believePlain && (besideCount.get(nameKey(h.label))! >= 2 || listed.find(h.label)))) beside.delete(i)

  const score = (heads: Map<number, Head>) => {
    const n = tally(heads)
    return [...heads.values()].filter(h => (n.get(nameKey(splitLabel(h.label)[0] ?? '')) ?? 0) > 1 || listed.find(h.label)).length
  }
  const style = score(above) >= score(beside) ? 'above' : 'beside'
  const main: Map<number, Head> = style === 'above' ? above : beside
  if (style === 'beside') {
    // A name too long for its column stands over its speech, out where the other names are.
    const margin = median([...beside.keys()].map(i => lines[i].x)), often = tally(above)
    for (const [i, h] of above)
      if (Math.abs(lines[i].x - margin) < 3 && lines[i + 1].x > lines[i].x + 12 && !lines[i + 1].gap && !lines[i + 1].italic && (often.get(nameKey(h.label))! >= 2 || listed.find(h.label))) beside.set(i, h)
  }
  const other: Map<number, Head> = style === 'above' ? beside : above

  // A refrain comes back like a name does, but it sits straight under one.
  if (style === 'above') {
    const sung = new Map<string, number>()
    for (const [i, h] of main) if (main.has(i - 1) && !lines[i].gap) sung.set(nameKey(h.label), (sung.get(nameKey(h.label)) ?? 0) + 1)
    const plain = new Map<string, number>()
    for (const h of main.values()) plain.set(nameKey(h.label), (plain.get(nameKey(h.label)) ?? 0) + 1)
    for (const [i, h] of main) { const k = nameKey(h.label), n = sung.get(k) ?? 0; if (n && n >= plain.get(k)! / 2 && !listed.find(h.label)) main.delete(i) }
  }

  // DOTTIE: "LUZ." A name straight under a name is what the first one says.
  if (style === 'above') for (const i of [...main.keys()].sort((a, b) => a - b)) if (main.has(i - 1) && !lines[i].gap && (i - 2 < 0 || !main.has(i - 2) || lines[i - 1].gap)) main.delete(i)

  // Where names usually stand, to tell a name from a shouted line.
  const count = tally(main), alone = tally(new Map([...main].filter(([, h]) => splitLabel(h.label).length === 1)))
  const sure = [...main].filter(([, h]) => count.get(nameKey(h.label))! >= 3 || listed.exact(h.label) !== undefined).map(([i]) => i)
  const leftX = pageMedian(lines, sure)
  const textX = style === 'above' ? pageMedian(lines, sure.filter(i => lines[i + 1] && !main.has(i + 1)).map(i => i + 1)) : undefined
  const apart = textX ? median([...leftX].map(([p, x]) => (textX.get(p) ?? x) - x)) : 0
  const offBy = (at: (l: TextLine) => number, usual: Map<number, number>) => median(sure.map(i => Math.abs(at(lines[i]) - (usual.get(lines[i].page) ?? at(lines[i])))))
  const middle = (l: TextLine) => (l.x + (l.right ?? l.x)) / 2
  const midX = pageMedian(lines, sure, middle)
  // Centred names start all over the place, but their middles line up.
  const centred = style === 'above' && sure.some(i => lines[i].right !== undefined) && offBy(l => l.x, leftX) > 2 && offBy(middle, midX) < 2
  const nameX = centred ? midX : leftX, place = centred ? middle : (l: TextLine) => l.x
  const spread = offBy(place, nameX)
  const gapped = sure.filter(i => lines[i].gap).length > sure.length * 0.85
  // Anything above the last heading before the talk starts is a title page.
  const talk = sure[0] ?? 0
  const opening = lines.findLastIndex((l, i) => i < talk && !!headingOf(l.text))
  for (const [i, h] of main) {
    const l = lines[i], x = nameX.get(l.page), known = sure.includes(i), off = x === undefined ? 0 : Math.abs(place(l) - x)
    const misplaced = style === 'above' && x !== undefined && spread < 4 && Math.abs(apart) > 12 && off > (centred ? 8 : Math.abs(apart) * 0.6)
    // A verse of capitals under a name is a song, not five more characters.
    const lyric = style === 'above' && gapped && !l.gap && !known
    const plainMark = style === 'beside' && /^[^.]{2,40}?[:\t]/.test(l.text) && h.label === h.label.toUpperCase()
    // The waiter with one line: his name must stand just as the others do, over words of ordinary speech.
    const next = lines[i + 1], before = lines[i - 1]
    const oneLiner = style === 'above' && i > opening && !!next && !/^(?:an?\s.*\b(?:play|comedy|drama|musical)\b|(?:written\s+)?by\b)/i.test(next.text) && !next.gap && !shouted(next.text) && nameKey(h.label).split(' ').length <= 3
      && (gapped ? l.gap : !before || l.gap || /[.!?…)\]”"—-]$/.test(before.text))
    // "SORIN. Somehow, my boy": one speech in the whole play, but capitals at the start of a paragraph.
    const oneSpeech = style === 'beside' && l.gap && /^\p{Lu}{3,}[^\p{Ll}]*$/u.test(h.label)
    const lone = !known && !plainMark && !oneLiner && !oneSpeech && !isGroupName(h.label) && !(CHORUS.test(nameKey(h.label)) && (l.gap || !gapped)) && count.get(nameKey(h.label)) === 1 && !listed.find(h.label)
    const parts = splitLabel(h.label), heardOf = (p: string) => (alone.get(nameKey(p)) ?? 0) > 1 || listed.find(p) !== undefined
    // "JACK AND THE BEANSTALK" on the title page is nobody speaking together.
    const together = parts.length > 1 && (parts.every(p => heardOf(p) || isGroupName(p)) || (i > opening && parts.some(heardOf)))
    const nextToText = style === 'above' && Math.abs(apart) > 12 && x !== undefined && off < 5 && !lines[i + 1]?.gap && (!gapped || l.gap)
    if (misplaced || lyric || (lone && !nextToText && !together && !partOf(h.label, count))) main.delete(i)
  }

  const names = foldNames(tally(main), front, lines)
  // A few speeches set the other way still count when the name is one we know well.
  const heard = (h: Head) => { const all = splitLabel(h.label); return all.length > 0 && all.every(p => names.exact(p) !== undefined) }
  for (const [i, h] of other)
    if (!main.has(i) && heard(h) && (style === 'beside' || /^[^\t.]{2,40}:/.test(lines[i].text))) main.set(i, h)
  const seen: number[] = []
  for (const h of main.values()) for (const p of splitLabel(h.label)) {
    const i = names.find(p)?.index
    if (i !== undefined) seen[i] = (seen[i] ?? 0) + 1
  }
  return { style, heads: new Map([...main].sort((a, b) => a[0] - b[0])), names, seen }
}

/** A name seen once is still a name when it is a fuller or shorter form of a common one. */
const partOf = (label: string, count: Map<string, number>) => {
  const k = nameKey(label)
  return [...count].some(([o, n]) => o !== k && (n > 1 || k.includes(' ') || o.includes(' ')) && (sameButForTitle(o, k) || (k.length > 3 && editDistance(o, k, 1) <= 1)))
}

/** Brings headings that mean one person together: MISS FINCH / FINCH, HAM. / HAMLET, and OCR slips. */
function foldNames(count: Map<string, number>, front: Front, lines: TextLine[]): Cast {
  const keys = [...count.keys()].filter(k => k && !isGroupName(k)).sort((a, b) => count.get(b)! - count.get(a)!)
  const parent = new Map<string, string>()
  const root = (k: string): string => (parent.has(k) ? root(parent.get(k)!) : k)
  const printed = new Map<string, string>()
  const listedFull = new Set(front.entries.map(e => nameKey(e.name))), fullForms = new Set(listedFull)
  // Directions often give the full name that the headings cut short: "Enter HAMLET".
  for (const l of lines) {
    // A song in capitals is full of words that merely start like a name.
    if (shouted(l.text)) continue
    for (const w of l.text.match(/\b\p{Lu}[\p{Lu}'’]{3,}\b/gu) ?? []) fullForms.add(nameKey(w).replace(/'S$/, ''))
    for (const w of l.text.match(/\b(?:LADY|LORD|KING|QUEEN|PRINCE|PRINCESS|SIR|DUKE|MISTRESS|MASTER) \p{Lu}{3,}\b/gu) ?? []) fullForms.add(nameKey(w))
  }

  for (const k of keys) {
    const others = keys.filter(o => o !== k && root(o) !== root(k))
    const alike = others.filter(o => sameButForTitle(o, k))
    if (new Set(alike.map(root)).size === 1) { parent.set(root(k), root(alike[0])); continue }
    if (alike.length) continue
    const slip = others.find(o => count.get(o)! >= 8 * count.get(k)! && k.length >= 4 && editDistance(o, k, 2) <= (k.length > 6 ? 2 : 1) && !/\d/.test(o + k))
    if (slip) { parent.set(root(k), root(slip)); continue }
    // MACB. can only be MACBETH, though LADY MACBETH holds the word too.
    const cutShort = [...new Set([...keys.filter(o => root(o) !== root(k)), ...fullForms])].filter(o => abbreviates(k, o) && (!count.has(o) || count.get(o)! * 8 > count.get(k)!))
    if (k.length <= 8 && cutShort.length === 1 && (listedFull.has(cutShort[0]) || /\s\p{L}$/u.test(k) || dotted(k, lines))) {
      if (count.has(cutShort[0])) parent.set(root(k), root(cutShort[0]))
      else printed.set(k, cutShort[0])
    } else if (k.length <= 5 && !k.includes(' ') && !CHORUS.test(k)) {
      const longer = [...new Set([...keys.filter(o => root(o) !== root(k)), ...fullForms])].filter(o => o.length > k.length + 1 && o.split(' ').some(w => w.startsWith(k) && w !== k))
      const inHeads = longer.filter(o => count.has(o))
      if (inHeads.length === 1) parent.set(root(k), root(inHeads[0]))
      else if (longer.length === 1 && !lines.some(l => new RegExp(`\\b${k}\\b(?!\\.)`).test(l.text.slice(k.length + 1)))) printed.set(k, longer[0])
    }
  }
  const groups = new Map<string, string[]>()
  for (const k of keys) groups.set(root(k), [...(groups.get(root(k)) ?? []), k])

  const listed = new Cast(front.entries.map(e => ({ name: e.name, aliases: [] })))
  const people = [...groups.values()].map(ks => {
    const entry = ks.map(k => listed.find(k)).find(h => h && !h.guess)
    const titled = titledForm(ks[0], lines)
    if (titled && !entry && !(printed.has(ks[0]) && abbreviates(ks[0], printed.get(ks[0])!))) return { name: displayName(titled), aliases: ks.map(displayName) }
    const common = ks.filter(k => count.get(k)! * 8 >= Math.max(...ks.map(x => count.get(x)!)) || listed.exact(k) !== undefined)
    const best = printed.get(ks[0]) ?? (common.length ? common : ks).reduce((a, b) => (b.length > a.length ? b : a))
    const full = entry && front.entries[entry.index].name
    // "Treplev", as the script heads his speeches, reads better than all three of his names.
    const long = full !== undefined && full.split(' ').length > 2 && !sameTitleOnly(full, best)
    return { name: full && !long ? full : displayName(best), aliases: [...ks.map(displayName), ...(long ? [full] : [])] }
  })
  // Two headings can lead to one entry in the cast list.
  const merged: { name: string; aliases: string[] }[] = []
  for (const p of people) {
    const same = merged.find(m => nameKey(m.name) === nameKey(p.name))
    if (same) same.aliases.push(...p.aliases)
    else merged.push(p)
  }
  return new Cast(merged)
}

/** The script itself marks the name as cut short: "MACB. So foul". */
const dotted = (key: string, lines: TextLine[]) => lines.some(l => l.text.startsWith(`${key}.`))

/** An audition speech pasted on its own: paragraphs, and no names at all. */
function monologue(source: Source): QuickItems | undefined {
  const kept = withoutFurniture(source.lines.map(tidyLine), source.paged)
  if (kept.reduce((n, l) => n + l.text.split(/\s+/).length, 0) < 40) return undefined
  const words = vocabulary(kept), whole = source.kind === 'docx' || median(kept.map(l => l.text.length)) > 100
  const paras: { text: string; page: number; italic: boolean }[] = []
  kept.forEach((l, i) => {
    const last = paras.at(-1)
    if (last && !whole && !(l.gap && !(l.page !== kept[i - 1].page && !/[.!?…]\W*$/.test(last.text)))) last.text = joinPrint(last.text, l.text, words, false)
    else paras.push({ text: l.text, page: l.page, italic: !!l.italic })
  })
  const items = paras.map((p): RawItem => isBracketed(p.text) || (p.italic && paras.some(x => !x.italic))
    ? { kind: 'dir', text: unwrap(p.text), page: p.page }
    : { kind: 'line', speakers: ['Speaker'], segs: splitSegs(p.text), page: p.page })
  return { items, cast: [], lineCount: items.length, share: 1, kept }
}

const sameTitleOnly = (a: string, b: string) => coreName(nameKey(a)) === coreName(nameKey(b))

/** HOBBS in the headings, MR. HOBBS in the directions: the fuller form casts better. */
function titledForm(key: string, lines: TextLine[]): string | undefined {
  const core = coreName(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found = new Map<string, number>()
  const r = new RegExp(`\\b((?:MR|MRS|MS|MISS|DR|SIR|LADY|LORD|CAPTAIN|CAPT|COLONEL|INSPECTOR|SERGEANT|AUNT|UNCLE|FATHER|SISTER)\\.?) ${core}\\b`, 'g')
  for (const l of lines) for (const m of l.text.matchAll(r)) found.set(m[0], (found.get(m[0]) ?? 0) + 1)
  const forms = [...found].sort((a, b) => b[1] - a[1])
  const titles = new Set(forms.map(([f]) => f.replace(/\./g, '').split(' ')[0]))
  // MR SMITH and MRS SMITH are two people, so a bare SMITH stays bare.
  return titles.size === 1 && forms[0][1] >= 2 ? forms[0][0] : undefined
}

// ---------- where the play starts and stops ----------

function playSpan(lines: TextLine[], layout: Layout, front: Front): { from: number; to: number } {
  const events = [...layout.heads.keys()]
  if (!events.length) return { from: 0, to: lines.length }
  let k = events.findIndex((e, i) => events[i + 2] !== undefined && events[i + 2] - e <= 60)
  if (k < 0) k = 0
  const first = events[k]
  let from = first
  const back = Math.max(0, first - 70, ...[...front.lines].filter(i => i < first).map(i => i + 1))
  let foundScene = false
  for (let i = first - 1; i >= back; i--) {
    const h = headingOf(lines[i].text)
    if (!h || (h.scene && !h.act && foundScene)) continue
    from = i
    if (h.act) break
    foundScene = true
  }
  if (from === first) {
    // No heading: what follows the cast list is the opening direction, and so is a paragraph just above the first name.
    if (front.entries.length && back > Math.max(...front.lines) && first - back < 25) from = back
    while (from > back && lines[from - 1].page === lines[first].page && first - from < 25 && lines[from - 1].text.length > 25 && !BY.test(lines[from - 1].text)) from--
  }
  const last = events.at(-1)!
  let to = last + 1
  while (to < lines.length && lines[to].page <= lines[last].page + 1 && to < last + 80) {
    if (isEnding(lines[to].text)) { to++; break }
    // The last speech can run over a page, but a new page that opens with a gap and a title is back matter.
    if (lines[to].page > lines[last].page && lines[to].page > lines[to - 1].page && /[.!?”"')\]]$/.test(lines[to - 1].text) && !CUE.test(lines[to].text) && !/^[([]/.test(lines[to].text) && !isBreak(lines[to].text)) break
    to++
  }
  return { from, to }
}

export const sidesListError = () =>
  new ScriptError('not_a_script', 'That’s a list of which passages to prepare, not the passages themselves. Add the full script, then pick those pages from it.')

export function looksLikeSidesList(lines: TextLine[]) {
  const has = (r: RegExp) => lines.filter(l => r.test(l.text)).length
  return lines.length < 400 && has(/^from\b\s*:?/i) >= 2 && has(/^to\b\s*:?/i) >= 2 && has(/^(?:pages?|pp?\.)\s*\d/i) >= 1
}

// ---------- speeches and directions ----------

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}
function pageMedian(lines: TextLine[], at: number[], where = (l: TextLine) => l.x): Map<number, number> {
  const by = new Map<number, number[]>()
  for (const i of at) by.set(lines[i].page, [...(by.get(lines[i].page) ?? []), where(lines[i])])
  return new Map([...by].map(([p, xs]) => [p, median(xs)]))
}

type Para = { text: string; page: number; i: number; indent: 'speech' | 'other' | 'none'; italic: boolean; gap: boolean; /** No white space above, but the line before ended early. */ soft: boolean; style?: string }

function readBody(lines: TextLine[], layout: Layout, span: { from: number; to: number }, kind?: Source['kind']) {
  const { heads, style, names } = layout
  const body = [...heads.keys()].filter(i => i >= span.from && i < span.to)
  const wrapped = kind !== 'docx' && median(lines.slice(span.from, span.to).map(l => l.text.length)) < 90

  // Horizontal positions, measured per page because scans drift.
  const anchor = pageMedian(lines, style === 'above' ? body.filter(i => lines[i + 1] && !heads.has(i + 1)).map(i => i + 1) : body)
  const nameX = pageMedian(lines, body)
  const step = median([...anchor].map(([p, x]) => x - (nameX.get(p) ?? x)))
  const xAt = (page: number) => anchor.get(page) ?? (nameX.has(page) ? nameX.get(page)! + step : modeX(lines, page))
  // Where speeches are centred too, a left edge says nothing.
  const under = style === 'above' ? body.map(i => lines[i + 1]).filter((l, k) => l && !heads.has(body[k] + 1) && l.right !== undefined) : []
  const mid = (l: TextLine) => (l.x + l.right!) / 2, spreadOf = (xs: number[]) => median(xs.map(x => Math.abs(x - median(xs))))
  const afloat = kind === 'pdf' && under.length > 5 && spreadOf(under.map(mid)) < 3 && spreadOf(under.map(l => l.x)) > 10
  const rel = (l: TextLine) => (afloat ? 0 : l.x - xAt(l.page))
  const tol = kind === 'pdf' ? 7 : 5
  // Second lines show whether speeches hang, or open with an indent.
  const second = body.map(i => (style === 'above' ? i + 2 : i + 1)).filter(i => i < span.to && !heads.has(i) && !heads.has(i - 1 + (style === 'above' ? 0 : 1)) && !lines[i].gap && !lines[i].italic && !headingOf(lines[i].text)).map(i => rel(lines[i]))
  const hang = second.length > (style === 'beside' ? 0 : 2) && second.filter(d => Math.abs(d - median(second)) <= tol).length > second.length * 0.5 ? median(second) : 0
  const hangs = Math.abs(hang) > tol
  const speechAt = (d: number) => Math.abs(d - hang) <= tol || (!hangs && Math.abs(d) <= tol) || (hangs && style === 'above' && Math.abs(d) <= tol)
  const elsewhere = lines.slice(span.from, span.to).filter((l, k) => !heads.has(k + span.from) && !headingOf(l.text) && !speechAt(rel(l)))
  const indents = wrapped && elsewhere.length >= 2
  // Where indents clearly mark directions, trust them over the wording.
  const sureIndents = indents && elsewhere.length > Math.max(6, (span.to - span.from) * 0.03)
  const dirX = median(elsewhere.map(rel))
  const italics = lines.slice(span.from, span.to).some(l => l.italic)
  // If plain print stands apart and directions are in italics, that print is somebody talking.
  const leaning = elsewhere.length > 2 && elsewhere.filter(l => l.italic).length > elsewhere.length * 0.5
  // Paragraphs with no name after a gap: when most of them read as directions, that is what the gap means here.
  const orphans = lines.slice(span.from, span.to).filter((l, k) => l.gap && !heads.has(k + span.from) && !(style === 'above' && heads.has(k + span.from - 1)) && !headingOf(l.text) && !/^[([]/.test(l.text) && k > 0)
  const namesHere = names.people.flatMap(p => [p.name, ...p.aliases]).map(n => n.toUpperCase())
  const apartMeansDirection = body.length > 9 && orphans.length > 3 && orphans.filter(l => looksLikeDirection(l.text, namesHere)).length >= orphans.length * 0.6
  const screenplay = lines.slice(span.from, span.to).some(l => /^(?:INT|EXT)[./ ]/.test(l.text))
  // In verse every printed line opens with a capital.
  const turns = lines.slice(span.from + 1, span.to).filter((l, k) => !l.gap && !(style === 'above' && heads.has(k + span.from)) && !heads.has(k + span.from + 1) && speechAt(rel(l)) && !shouted(l.text))
  const verse = (wrapped || median(turns.map(l => l.text.length)) < 60) && turns.length > 5 && turns.filter(l => /^[“"'‘(\[]*\p{Lu}/u.test(l.text)).length > turns.length * 0.62
  const words = vocabulary(lines)
  const reach = [...lines.slice(span.from, span.to).map(l => l.right ?? 0)].sort((a, b) => a - b)[Math.floor((span.to - span.from) * 0.97)] ?? 0
  /** The next line's first word would have fitted on this one, so the break is meant. */
  const roomFor = (l: TextLine | undefined, next: TextLine) => {
    if (!l || l.right === undefined || !wrapped) return false
    const letter = (l.right - l.x) / Math.max(1, l.text.length), word = /^\S+/.exec(next.text)?.[0].length ?? 0
    return l.right + letter * (word + 1.5) < reach
  }
  const stopsShort = (l: TextLine | undefined, next: TextLine) => roomFor(l, next) && /[.!?…)\]”"—-]$/.test(l!.text)
  /** Is this printed line a line of verse or lyric, rather than the rest of the one above? */
  const newVerseLine = (above: TextLine, l: TextLine, soFar: string) => {
    const lyric = allCaps(soFar) && allCaps(l.text) && soFar.split(' ').length > 2
    if (!verse && !lyric) return false
    // A word or two left over from a full line of lyric is not a line of its own.
    if (lyric && !roomFor(above, l) && l.text.split(' ').length < 4) return false
    return /^[“"'‘([]*\p{Lu}/u.test(l.text) || roomFor(above, l)
  }
  const capsNames = names.people.flatMap(p => [p.name, ...p.aliases]).map(n => n.toUpperCase()).filter(n => n.length > 1)
  const letterNames = names.people.map(p => p.name).filter(isLetter)

  const items: RawItem[] = []
  let speaking: string[] | undefined, act = '', unsure = 0, offstage: string | undefined
  const lastLine = () => { const l = items.at(-1); return l?.kind === 'line' ? l : undefined }

  const speak = (text: string, page: number, fresh: boolean) => {
    const segs = splitSegs(text)
    const prev = lastLine()
    if (!fresh && prev) return append(prev, segs, words, verse)
    const line: RawLine = { kind: 'line', speakers: speaking!, segs, page }
    if (!fresh && offstage) line.unsure = `${offstage} has just gone off, so this may belong to someone else.`
    offstage = undefined
    items.push(line)
  }
  const direct = (text: string, page: number) => {
    const t = unwrap(text)
    items.push({ kind: 'dir', text: t, page })
    const who = speaking?.length === 1 ? names.people[names.find(speaking[0])?.index ?? -1] : undefined
    offstage = who && /\b(?:exits?|exeunt|leaves|goes (?:out|off)|is gone|runs (?:out|off))\b/i.test(t) && mentions(t, [who.name, ...who.aliases]) && !/\b(?:re-?enters?|returns)\b/i.test(t) ? who.name : undefined
  }

  const spaced = body.filter(i => lines[i].gap).length > body.length * 0.7
  let para: Para | undefined, heard = false
  const flush = () => {
    if (!para) return
    const p = para
    para = undefined
    const bracketed = isBracketed(p.text)
    if (CUE.test(p.text)) return direct(p.text, p.page)
    const styled = p.style && /direction|action|stage|slug|scene/i.test(p.style) ? true : p.style && /dialog|speech|lyric|parenthetical/i.test(p.style) ? false : undefined
    let dir: boolean
    if (!speaking) dir = true
    else if (styled !== undefined) dir = styled
    // An aside straight under the name belongs to the speech.
    // So does one that stands where second lines stand, with no space above it where new speeches have some.
    else if (bracketed) dir = heard && !(hangs && style === 'beside' && spaced && p.indent === 'speech' && (!p.gap || lines[p.i].page !== lines[p.i - 1]?.page)) && (p.gap || p.indent === 'other' || standsAlone(p.text, capsNames))
    // Print straight under a name is speech, unless it stands exactly where directions stand.
    else if (indents && p.indent === 'other') dir = (heard && !(leaning && !p.italic && !looksLikeDirection(p.text, capsNames))) || Math.abs(rel(lines[p.i]) - dirX) <= tol
    else if (italics && p.italic) dir = true
    else if (!heard) dir = false
    // Where directions are in italics, plain print out at the margin is the speech picking up again.
    else if (indents && hangs && p.indent === 'none' && style === 'beside') dir = !italics || looksLikeDirection(p.text, [...capsNames, ...letterNames])
    else if (p.gap && !sureIndents && apartMeansDirection && !SPOKEN.test(p.text)) dir = true
    else dir = !sureIndents && ((p.gap && screenplay && style === 'above') || ((p.gap || p.soft) && looksLikeDirection(p.text, [...capsNames, ...letterNames])))
    if (!dir) { speak(p.text, p.page, !heard); heard = true } else direct(p.text, p.page)
    if (!speaking && !bracketed && !looksLikeDirection(p.text, [...capsNames, ...letterNames]) && !p.italic && items.some(i => i.kind === 'line')) unsure += p.text.length
  }

  for (let i = span.from; i < span.to; i++) {
    const l = lines[i], head = heads.get(i)
    const h = head ? undefined : headingOf(l.text)
    // "SCENE" on its own, over the setting: the heading above has already said so.
    if (!head && isSettingHeading(l.text) && /^\W*(?:SCENE|SETTING)\W*$/.test(l.text) && (l.gap || l.centred || l.bold || !wrapped)) { flush(); speaking = undefined; continue }
    if (h && (!para || l.gap || l.centred || l.text === l.text.toUpperCase() || !wrapped)) {
      flush()
      if (h.act && nameKey(h.act) !== act) { act = nameKey(h.act); items.push({ kind: 'act', text: h.act, page: l.page }) }
      const before = items.findLast(x => x.kind === 'scene' || x.kind === 'act')
      if (h.scene && !(before?.kind === 'scene' && nameKey(before.text) === nameKey(h.scene))) items.push({ kind: 'scene', text: h.scene, page: l.page })
      speaking = undefined
      continue
    }
    if (head) {
      flush()
      speaking = splitLabel(head.label)
      heard = false
      offstage = undefined
      const prev = lastLine()
      if (head.cont && prev && prev.speakers.map(nameKey).join() === speaking.map(nameKey).join()) heard = true
      const opening = [head.aside, head.rest].filter(Boolean).join(' ')
      if (opening) {
        if (head.rest) para = { text: opening, page: l.page, i, indent: 'speech', italic: false, gap: true, soft: false }
        else { items.push({ kind: 'line', speakers: speaking, segs: [{ k: 'dir', t: opening }], page: l.page }); heard = true }
      }
      continue
    }
    if (isEnding(l.text) || (isBreak(l.text) && (l.gap || l.centred || isBracketed(l.text)))) {
      flush()
      items.push({ kind: 'dir', text: unwrap(l.text.trim()), page: l.page })
      speaking = undefined
      continue
    }
    const d = rel(l)
    const indent: Para['indent'] = speechAt(d) ? 'speech' : hangs && Math.abs(d) <= tol ? 'none' : 'other'
    const turn = para && l.page !== lines[i - 1]?.page
    const open: boolean = !!para && unclosed(para.text)
    const breaks = !para || CUE.test(l.text) || (!wrapped && !open) || (!open && (
      (indent !== para.indent && (indents || hangs) && !(l.italic && para.italic && !l.gap) && !(turn && indent !== 'other' && para.indent !== 'other')) || (italics && !!l.italic !== para.italic && para.indent !== 'speech' ) || (italics && !!l.italic !== para.italic && (l.gap || stopsShort(lines[i - 1], l)))
      || (/^[([]/.test(l.text) && (/[.!?…)\]”"]$/.test(para!.text) || (roomFor(lines[i - 1], l) && standsAlone(l.text, [])))) || isBracketed(para!.text)
      || (!sureIndents && !l.gap && stopsShort(lines[i - 1], l) && looksLikeDirection(l.text, [...capsNames, ...letterNames]))
      || (l.gap && !(turn && !/[.!?:…—”"')\]]$/.test(para.text)))))
    // An aside on its own line inside a speech, as screenplays print it.
    if (breaks) {
      flush()
      para = { text: l.text, page: l.page, i, indent, italic: !!l.italic, gap: l.gap, soft: stopsShort(lines[i - 1], l), style: l.style }
    } else para!.text = joinPrint(para!.text, l.text, words, para!.indent === 'speech' && !unclosed(para!.text) && newVerseLine(lines[i - 1], l, para!.text))
  }
  flush()
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (it.kind === 'line' && it.segs.every(s => s.k === 'dir' && /[\p{L}\d]/u.test(s.t)))
      items[i] = { kind: 'dir', text: `${it.speakers.map(displayName).join(' and ')} ${it.segs.map(s => s.t).join(' ')}`.trim(), page: it.page }
  }
  return { items, unsure }
}

/** Capitals throughout, leaving out an aside such as "(singing)". */
const allCaps = (t: string) => { const said = t.replace(/[([][^)\]]*[)\]]/g, ''); return said === said.toUpperCase() && /\p{L}{2}/u.test(said) }
/** Lyrics are printed in capitals, one line to a line. */
const shouted = (t: string) => t === t.toUpperCase() && /\p{L}/u.test(t) && t.split(' ').length > 2

function modeX(lines: TextLine[], page: number) {
  const bins = new Map<number, number[]>()
  for (const l of lines) if (l.page === page) { const b = Math.round(l.x / 8); bins.set(b, [...(bins.get(b) ?? []), l.x]) }
  return median([...bins.values()].sort((a, b) => b.length - a.length)[0] ?? [])
}

function append(line: RawLine, segs: Seg[], words: Vocabulary, verse: boolean) {
  for (const s of segs) {
    const last = line.segs.at(-1)
    if (last?.k === s.k) last.t = joinPrint(last.t, s.t, words, (verse || (shouted(s.t) && shouted(last.t))) && /^[“"'‘]*\p{Lu}/u.test(s.t))
    else line.segs.push(s)
  }
}

export function splitSegs(text: string): Seg[] {
  const out: Seg[] = []
  const push = (k: Seg['k'], t: string) => {
    if (!t.trim()) return
    const last = out.at(-1)
    // Punctuation left behind by an aside belongs to the words before it.
    if (k === 'say' && !/[\p{L}\d]/u.test(t)) { const said = out.findLast(s => s.k === 'say'); if (said) said.t += t.trim(); return }
    if (last?.k === k) last.t += ` ${t.trim()}`
    else out.push({ k, t: t.trim() })
  }
  let from = 0, depth = 0, start = 0
  for (let i = 0; i < text.length; i++) {
    if ('(['.includes(text[i])) { if (!depth++) { start = i } }
    else if (')]'.includes(text[i]) && depth && !--depth) {
      push('say', text.slice(from, start))
      push('dir', text.slice(start, i + 1))
      from = i + 1
    }
  }
  // An aside whose bracket never closes ends with its sentence at the latest.
  if (depth) {
    push('say', text.slice(from, start))
    const end = /[.!?]\s/.exec(text.slice(start))
    const cut = end ? start + end.index + 1 : text.length
    push('dir', text.slice(start, cut))
    from = cut
  }
  push('say', text.slice(from))
  // "…" for a whole speech: the character could talk and doesn't.
  return out.length || !text.trim() ? out : [{ k: 'say', t: text.trim() }]
}

const isBracketed = (t: string) => /^[([]/.test(t) && /[)\]][.]?$/.test(t) && splitSegs(t).every(s => s.k === 'dir')
const unwrap = (t: string) => (isBracketed(t) && splitSegs(t).length === 1 && !/[)\]].*[([]/.test(t) ? t.replace(/^[([]\s*|\s*[)\]][.]?$/g, '') : t)
const unclosed = (t: string) => (t.match(/[([]/g)?.length ?? 0) > (t.match(/[)\]]/g)?.length ?? 0) && t.length - Math.max(t.lastIndexOf('('), t.lastIndexOf('[')) < 400
/** "(She exits.)" is a direction of its own; "(softly)" belongs to the speech around it. */
const standsAlone = (t: string, names: string[]) => /^[([]\s*\p{Lu}.*[.!]\s*[)\]]$/u.test(t) || mentions(t, names)
const mentions = (t: string, names: string[]) => {
  const up = ` ${t.toUpperCase().replace(/[^\p{L}\d.]+/gu, ' ')} `
  return names.some(n => up.includes(` ${n.toUpperCase().replace(/[^\p{L}\d.]+/gu, ' ').trim()} `))
}

/** Words people use to each other, which directions hardly ever do. */
const SPOKEN = /[?]|(?:^|[^\p{L}])(?:I|I['’]\p{L}+|you|your|my|me|we|our|us|yes|no|oh)(?![\p{L}])/iu
const OPENERS = /^(?:enters?|exits?|exeunt|re-?enters?|lights?|blackout|pause|silence|beat|music|sounds?|offstage|curtain|at rise|setting|time|a (?:(?:long|short|slight|brief|small) )?(?:pause|beat|silence|knock|bell|crash|scream)|the (?:lights?|curtain|(?:tele)?phone|door|doorbell|stage|sound|music|scene)|we (?:see|hear)|(?:long|short|slight|brief) (?:pause|beat|silence))\b/i
/** "Knocking within" and "Witches vanish". */
const OLD_STYLE = /^(?:[\p{L}'’-]+,? ){1,5}(?:within|above|off|offstage|vanish(?:es)?|enters?|exits?|exeunt|withdraws?|departs?|descends?)\.?$/iu
/** "She crosses to the window." and "The kettle whistles.", but not "She was never there." */
const HAPPENS = /^(?:(?:he|she|it) (?!was\b|has\b|always\b|says\b)(?:\p{L}+ly )?\p{L}+s\b(?!['’])|they (?!are\b|were\b|had\b|have\b|said\b|never\b)\p{L}{3,}\b(?!['’])|(?:a|an|the)(?: [\p{L}-]+){1,4} \p{L}{3,}s[.]?$)/iu
export function looksLikeDirection(text: string, names: string[]): boolean {
  const t = text.replace(/^[([]/, '').trim()
  if (/[?]/.test(t) || /(?:^|[^\p{L}])(?:I|I['’]\p{L}+|you|your|my|me|our|us)(?![\p{L}])/iu.test(t.replace(/[“"][^”"]*[”"]/g, ''))) {
    // "A lorry passes. She holds the flask the way you'd hold a child." is still about what happens.
    const first = /^.{4,60}?[.](?=\s)/.exec(t)?.[0]
    return !!first && !/[?]|(?:^|[^\p{L}])(?:I|I['’]\p{L}+|my|me|our|us)(?![\p{L}])/iu.test(t) && looksLikeDirection(first, [])
  }
  if (OPENERS.test(t) || HAPPENS.test(t) || /^[^.!]{3,40}, (?:off|offstage|within)[.](?:\s|$)/i.test(t) || /^(?:a|an|the)(?: [\p{L}-]+){1,2} \p{L}{3,}s\. (?:the|a|an|he|she|it|they|\p{Lu}{2,})\b/iu.test(t) || (OLD_STYLE.test(t) && t.length < 60)) return true
  const up = t.toUpperCase()
  const opener = names.filter(n => up.startsWith(n + ' ') || up.startsWith(n + ',')).sort((a, b) => b.length - a.length)[0]
  if (opener && /^(?:,? (?:and|&) |, | (?:\p{L}+ly )?\p{L}+s\b| (?:is|has|are)\b)/iu.test(t.slice(opener.length))) return true
  return names.some(n => n.length > 2 && new RegExp(`(?:^|[^\\p{L}])${n.replace(/[^\p{L}\d ]/gu, '.')}(?![\\p{L}])`, 'u').test(t)) && t !== up
}

// ---------- joining print ----------

type Vocabulary = { whole: Set<string>; hyphened: Set<string> }
function vocabulary(lines: TextLine[]): Vocabulary {
  const whole = new Set<string>(), hyphened = new Set<string>()
  for (const l of lines) for (const w of l.text.toLowerCase().match(/[\p{L}'’]+(?:-[\p{L}'’]+)*/gu) ?? []) (w.includes('-') ? hyphened : whole).add(w)
  return { whole, hyphened }
}

/** Joins two printed lines, deciding whether a hyphen at the break belongs to the word. */
function joinPrint(a: string, b: string, v: Vocabulary, verse: boolean): string {
  const m = /([\p{L}'’-]+)([-\u00ad\u00ac])$/u.exec(a), n = /^[\p{Ll}'’]+/u.exec(b)
  if (m && n) {
    const parted = `${m[1]}-${n[0]}`.toLowerCase(), joined = (m[1] + n[0]).toLowerCase()
    const keep = m[2] === '-' && !v.whole.has(joined) && (v.hyphened.has(parted) || (v.whole.has(m[1].toLowerCase()) && v.whole.has(n[0]) && m[1].length > 2 && n[0].length > 2))
    return a.slice(0, -1) + (keep ? '-' : '') + b
  }
  if (verse) return `${a}\n${b}`
  return joinText(a, b)
}

// ---------- title ----------

const BY = /^(?:(?:a|an)\s+(?:\w+\s+){0,3}(?:play|comedy|tragedy|drama|farce|musical)\s+)?(?:(?:written|adapted|music|words|book|lyrics|libretto|story|script)(?:,|\s+|\s*&\s*|\s+and\s+))*by\b/i

function findTitle(front: TextLine[], tidyPrint: boolean): { title?: string; author?: string } {
  const early = front.filter(l => l.page <= 8).slice(0, 120)
  const field = (k: string) => early.map(l => new RegExp(`^${k}\\s*:\\s*(.+)$`, 'i').exec(l.text)?.[1].replace(/[_*]/g, '')).find(Boolean)
  const clean = (ls: TextLine[]) => {
    const t = ls.map(l => l.text).filter(x => /\p{L}{3}/u.test(x) && !/digitized|copyright|https?:|^act\b|foundation/i.test(x)).join(' ').replace(/\s+/g, ' ').replace(/[,:]$/, '').trim()
    return t && t.length < 90 ? displayName(t) : undefined
  }
  if (field('title')) return { title: field('title'), author: field('authors?') }
  const by = early.findIndex(l => BY.test(l.text) && l.text.length < 70)
  if (by >= 0) {
    const author = /\bby[\s:]+(\p{L}.+)$/iu.exec(early[by].text)?.[1] ?? early[by + 1]?.text
    let above = early.slice(Math.max(0, by - 4), by).filter(l => l.page === early[by].page && l.text.length < 60)
    above = above.filter(l => !/^(?:a|an)\s+(?:\w+\s+){0,3}(?:play|comedy|tragedy|drama|farce|musical)\b/i.test(l.text))
    // "SALT ROAD" and, smaller or in italics below it, "a play for two": only the first is the title.
    const face = (l: TextLine) => `${!!l.italic}${!!l.bold}${l.style ?? ''}${l.text === l.text.toUpperCase()}`
    const from = above.findIndex(l => !/\bpresents?\b/i.test(l.text)), same = above.slice(Math.max(0, from))
    const until = same.findIndex(l => face(l) !== face(same[0]))
    return { title: clean(until < 0 ? same : same.slice(0, until)), author: author && displayName(author) }
  }
  const holder = early.map(l => /copyright\s*(?:©|\(c\))?\s*(?:\d{4}[,\s]*)+(?:by\s+)?(\p{Lu}[\p{L}.'’ -]+)$/iu.exec(l.text)?.[1].trim()).find(Boolean)
  if (holder) {
    const at = early.findIndex(l => l.text === holder)
    if (at > 0) return { title: clean(early.slice(Math.max(0, at - 4), at).filter(l => l.page === early[at].page)), author: holder }
    return { author: holder }
  }
  const top = early[0]
  if (tidyPrint && top && top.text.length < 60 && !/[.,;:]$/.test(top.text) && !isCastHeading(top.text) && !isSettingHeading(top.text)) return { title: clean([top]) }
  return {}
}

export const titleFromFile = (name: string) => {
  const t = name.replace(/\.[a-z0-9]{2,8}$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t === t.toLowerCase() ? t.replace(/(^|\s)\p{L}/gu, m => m.toUpperCase()) : t
}

// ---------- proposed sections ----------

const COMING_AND_GOING = /\b(?:re-?)?(?:enters?|exits?|exeunt|appears?|leaves?|arrives?|goes (?:out|off|in)|comes (?:in|on|out)|runs (?:out|off|in)|returns?|disappears?)\b/i

/** Cuts stretches with no break of their own into sittings of about 40 speeches. */
export function proposeSections(items: RawItem[], size = 40): Section[] {
  const out: Section[] = []
  let block: number[] = []
  const cut = () => {
    const isLine = (i: number) => items[i].kind === 'line'
    if (block.filter(isLine).length > size * 1.5) {
      let start = 0
      const starts = [0]
      for (;;) {
        const rest = block.slice(start)
        if (rest.filter(isLine).length <= size * 1.5) break
        let lines = 0, best = -1, score = -Infinity
        rest.forEach((i, k) => {
          if (isLine(i)) lines++
          if (k === 0 || lines < size * 0.6 || lines > size * 1.4) return
          const it = items[i]
          // Break before the direction that changes the scene, so the new section opens on it.
          const worth = it.kind === 'dir' ? (COMING_AND_GOING.test(it.text) ? 14 : 5) : 0
          const s = worth - Math.abs(lines - size) / 2 - (items[i - 1]?.kind === 'dir' ? 3 : 0)
          if (s > score) { score = s; best = k }
        })
        if (best < 1) break
        start += best
        starts.push(start)
      }
      starts.forEach((s, n) => out.push({ start: block[s], title: sectionTitle(items, block.slice(s, starts[n + 1])) }))
    }
    block = []
  }
  items.forEach((it, i) => (it.kind === 'act' || it.kind === 'scene' ? cut() : block.push(i)))
  cut()
  return out
}

function sectionTitle(items: RawItem[], at: number[]): string {
  const open = items[at[0]]
  if (open.kind === 'dir') {
    const clause = open.text.split(/[.;:!?]\s|,\s/)[0].replace(/[.;,]$/, '')
    if (COMING_AND_GOING.test(clause) && clause.length <= 42 && !/^(?:he|she|they|it|enters?|exits?|exeunt)\b\s*\S*$|^(?:he|she|they)\b/i.test(clause)) return softenCaps(clause)
  }
  const line = at.map(i => items[i]).find((i): i is RawLine => i.kind === 'line')
  const said = line?.segs.filter(s => s.k === 'say').map(s => s.t).join(' ').replace(/\s+/g, ' ') ?? ''
  const short = said.length <= 38 ? said : `${said.slice(0, 38).replace(/\s+\S*$/, '').replace(/[,.;:—–-]+$/, '')}…`
  return short ? `“${short}”` : 'Untitled section'
}
const softenCaps = (s: string) => s.replace(/\b\p{Lu}[\p{Lu}'’.]+(?:\s\p{Lu}[\p{Lu}'’.]+)*/gu, m => displayName(m))
