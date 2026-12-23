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
  if (read !== named) warnings.push('There are no character names in this script, so it was read as one person speaking.')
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

/** "JOAN<tab>I **know**." and "**JOAN** **Never** mind.": the first face runs on past the name into the speech. The name is the part that other lines open with too. */
function ownLeads(lines: TextLine[]): TextLine[] {
  const seen = new Map<string, number>(), bare = (t: string) => t.replace(/[:.\s–—-]+$/, '')
  const openings = (l: TextLine) => new Set([l.lead && bare(l.lead), /^([^\t:]{1,40})[\t:]/.exec(l.text)?.[1]?.trim()].filter((t): t is string => !!t))
  for (const l of lines) for (const t of openings(l)) seen.set(t, (seen.get(t) ?? 0) + 1)
  return lines.map(l => {
    // "(**RUTH** picks up the parcel.)": the bracket came first, so the name is the direction's.
    if (l.lead && /^[([]/.test(l.text)) return { ...l, lead: undefined, acts: undefined }
    if (!l.lead || (seen.get(bare(l.lead)) ?? 0) > 2) return l
    const name = [...seen].filter(([t, n]) => n > 2 && t.length < l.lead!.length && l.text.startsWith(t) && /^\s*[\t:.]/.test(l.text.slice(t.length))).map(([t]) => t).sort((a, b) => b.length - a.length)[0]
    return name ? { ...l, lead: name } : l
  })
}

export function quickItems(source: TextLine[], opts: Options = {}): QuickItems {
  const lines = ownLeads(nameNumbers(sideBySide(spacedNames(withColumns(withoutCueNumbers(withoutPremiere(withoutFurniture(opts.paged ? source.map(tidyLine) : withoutPastedPages(source.map(tidyLine)), opts.paged ?? false))), opts.kind === 'pdf')))))
  const front = castList(lines)
  const layout = findLayout(lines, front)
  const span = opts.whole ? { from: 0, to: lines.length } : playSpan(lines, layout, front)
  const { items, unsure } = readBody(lines, layout, span, opts.kind)
  const title = findTitle(lines.slice(0, span.from), !opts.scanned)
  const speakers = layout.names.people.map((p, i) => ({ name: ranked(p), aliases: p.aliases, seen: layout.seen[i] ?? 0 })).filter(p => p.seen > 0)
  const tracks = castTogether(front, speakers)
  const cast = speakers.map((p, i): CastEntry => {
    const listed = front.entries.find(e => e.name === p.name || p.aliases.includes(e.name))
    const next = listed && front.entries[front.entries.indexOf(listed) + 1]?.description
    return { name: p.name, aliases: p.aliases, ...(listed?.description && { description: listed.description }), ...(tracks[i] && { playedBy: tracks[i] }), brief: briefFrom(p, listed?.description, items, next) }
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
const CONTINUED = /^\W*(?:continued|cont['’]?d)\W*(?:\d+\W*)?$|^[([]\s*more\s*[)\]]$/i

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
  let act = '', scene = ''
  const heads = new Map<string, number>()
  if (paged) for (const ls of pages.values()) ls.slice(0, 2).forEach(l => { if (headingOf(l.text)) heads.set(shape(l.text), (heads.get(shape(l.text)) ?? 0) + 1) })
  const running = new Set<TextLine>()
  for (const l of lines) {
    const h = headingOf(l.text); if (!h) continue
    const a = nameKey(h.act ?? ''), c = nameKey(h.scene ?? ''), top = (pages.get(l.page) ?? []).indexOf(l) < 2
    if (paged && top && (a || c) && (!a || a === act) && (!c || c === scene) && heads.get(shape(l.text))! >= 2) { running.add(l); continue }
    if (a) { act = a; scene = '' } if (c) scene = c
  }
  return lines.filter(l => {
    if (running.has(l)) return false
    const ls = pages.get(l.page)!, i = ls.indexOf(l), atEdge = i < 2 || i >= ls.length - 2
    const s = shape(l.text), times = edge.get(s) ?? 0
    // Speakers' names also sit at the top of many pages, but they turn up mid-page too.
    // The first one is the title page's own.
    const title = l.page === lines[0].page && i < 3 && !numbered(l.text)
    const header = paged && !title && atEdge && s.length > 1 && times >= (numbered(l.text) ? Math.min(min, 2) : min) && (middle.get(s) ?? 0) < times * 0.15 && !headingOf(l.text)
    const junk = (paged && atEdge && PAGE_NUMBER.test(l.text) && !l.bold) || CONTINUED.test(l.text) || header || !/[\p{L}\d]|^\W*(?:\.{2,}|…|\?|!)\W*$|^[—–]$/u.test(l.text)
    return !junk
  })
}

/** The 4 of "Scene 4" is no page number. That of "Act One 23" is. */
const ownNumber = (t: string) => /\b(?:act|part|episode|scene|tableau|sc\.)\s+\d{1,3}$/i.test(t) && !!headingOf(t)

/** Text copied out of a PDF brings its page numbers and running heads along, in the middle of whatever was being said. They come round at even steps; nothing in a play does. */
function withoutPastedPages(lines: TextLine[]): TextLine[] {
  const even = (at: number[], slack = 0.6) => { const steps = at.slice(1).map((x, k) => x - at[k]), m = median(steps); return m >= 12 && m <= 90 && steps.every(s => s > m / (1 + slack) && s < m * (1 + slack)) }
  const drop = new Set<number>()
  // Numbers that go up by one.
  let run: { i: number; n: number }[] = []
  const runs: typeof run[] = []
  lines.forEach((l, i) => {
    if (!PAGE_NUMBER.test(l.text) || !/\d/.test(l.text)) return
    const n = Number(/\d+/.exec(l.text)![0]), last = run.at(-1)
    if (last && n === last.n) return
    if (last && n === last.n + 1) run.push({ i, n }); else { run = [{ i, n }]; runs.push(run) }
  })
  for (const r of runs) {
    // Scenes that are only numbered begin after somebody has finished speaking. Pages turn anywhere.
    // The last page stops where the play does.
    if (r.length >= 3 && (even(r.map(x => x.i)) || (r.length > 3 && even(r.slice(0, -1).map(x => x.i)) && r.at(-1)!.i - r.at(-2)!.i < median(r.slice(1).map((x, k) => x.i - r[k].i)))) && !r.some(x => lines[x.i].bold || lines[x.i].centred) && (r.some((x, k) => k > 0 && !/[.!?…)\]”"’'—-]$/.test(lines[x.i - 1].text)) || r.filter(x => !lines[x.i].gap).length > r.length / 2)) for (const x of r) drop.add(x.i)
  }
  // A running head stands beside its page number, on the same line or the next, and the number goes up each time.
  const headed = new Map<string, { n: number; at: number[] }[]>()
  lines.forEach((l, i) => {
    if (ownNumber(l.text)) return
    const m = /^(?:(\d{1,4})\s+(\D{3,60})|(\D{3,60}?)\s+(\d{1,4}))$/.exec(l.text)
    const add = (t: string, n: number, at: number[]) => headed.set(t.toLowerCase().trim(), [...(headed.get(t.toLowerCase().trim()) ?? []), { n, at }])
    if (m) return add(m[2] ?? m[3], Number(m[1] ?? m[4]), [i])
    if (/^\d{1,4}$/.test(l.text)) for (const j of [i - 1, i + 1]) if (lines[j] && !lines[j].gap && !/[.!?…,;:”"’)-]$/.test(lines[j].text) && lines[j].text.length < 60 && /\p{L}{2}/u.test(lines[j].text)) add(lines[j].text, Number(l.text), [i, j])
  })
  // "NARRATOR 1" to "NARRATOR 5", speaking in turn, count up too. But pages lie a page apart, and no number comes round again.
  const turned = (all: { n: number; at: number[] }[]) => new Set(all.map(x => x.n)).size > all.length * 0.8 && median(all.slice(1).map((x, k) => x.at[0] - all[k].at[0])) >= 6
  // A name at the top of a page stands in the middle of others too.
  const lone = (t: string, n: number) => lines.filter(l => l.text.toLowerCase().trim() === t).length <= n * 2
  for (const [t, all] of headed) if (!headingOf(t.toUpperCase()) && turned(all) && lone(t, all.length) && all.length >= (t.split(' ').length < 3 ? 6 : 3) && all.slice(1).filter((x, k) => x.n > all[k].n && x.n <= all[k].n + 2).length >= (all.length - 1) * 0.8) for (const x of all) for (const i of x.at) drop.add(i)
  const shape = (t: string) => t.toLowerCase().replace(/^\d{1,4}\s+|\s+\d{1,4}$/g, '').trim(), at = new Map<string, number[]>()
  lines.forEach((l, i) => { if (l.text.length < 70 && /\p{L}{2}/u.test(l.text) && !ownNumber(l.text)) at.set(shape(l.text), [...(at.get(shape(l.text)) ?? []), i]) })
  const heads: number[][] = []
  for (const [, all] of at) {
    // The title itself may stand at the top as well.
    const is = all[1] - all[0] < 12 ? all.slice(1) : all
    const beside = is.filter(i => drop.has(i - 1) || drop.has(i + 1)).length
    if ((is.length >= 3 && beside >= is.length * 0.8) || (is.length >= 3 && even(is, 0.2) && is.length * median(is.slice(1).map((x, k) => x - is[k])) > lines.length * 0.6 && !/[.!?…,;:”"’'—-]$/.test(lines[is[0]].text) && !headBeside(lines[is[0]]) && !(headAlone(lines[is[0]]) && shape(lines[is[0]].text).split(' ').length < 3 && !is.some(i => /^\d|\d$/.test(lines[i].text))) && !isBracketed(lines[is[0]].text))) heads.push(is)
  }
  // One head, or one for each side of the book. More than that is a script that repeats itself.
  if (heads.length <= 2) for (const is of heads) for (const i of is) drop.add(i)
  if (!drop.size) return lines
  return lines.flatMap((l, i) => (drop.has(i) ? [] : [drop.has(i - 1) && l.gap && !/[.!?…)\]”"’'—-]$/.test(lines.slice(0, i).findLast((_, k) => !drop.has(k))?.text ?? '.') ? { ...l, gap: false } : l]))
}

/** "First performed at the Harbour Theatre with the following cast:" and a list of actors, which has just the look of a scene. */
function withoutPremiere(lines: TextLine[]): TextLine[] {
  const at = lines.findIndex((l, i) => i < 400 && /\b(?:the )?following cast\b|\bcast (?:was |were )?as follows\b|\bwith (?:the|this) cast\b/i.test(l.text))
  if (at < 0) return lines
  const end = lines.findIndex((l, i) => i > at && i < at + 80 && (!!headingOf(l.text) || isCastHeading(l.text)))
  const between = lines.slice(at + 1, end)
  return end < 0 || between.length < 2 || between.filter(l => l.text.length < 70 && !/[.!?]$/.test(l.text)).length < between.length * 0.7 ? lines : [...lines.slice(0, at + 1), ...lines.slice(end)]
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
function withColumns(lines: TextLine[], print: boolean): TextLine[] {
  const at = (x: number) => Math.round(x / 3), columns = new Map<number, number>()
  for (const l of lines) columns.set(at(l.x), (columns.get(at(l.x)) ?? 0) + 1)
  for (const l of lines) if (l.cells && l.cells[0].t.length <= 30) columns.set(at(l.cells[1].x), (columns.get(at(l.cells[1].x)) ?? 0) + 1)
  // The longest name can come so close to the words that no gap shows at all. Then its width gives it away: it fills the column.
  const celled = lines.filter(l => l.cells?.length === 2 && l.cells[0].t.length <= 30 && (columns.get(at(l.cells[1].x)) ?? 0) >= 5)
  const margin = median(celled.map(l => l.x)), column = median(celled.map(l => l.cells![1].x)), full = new Map<TextLine, string>()
  const punctuated = celled.filter(l => /[:.]$/.test(l.cells![0].t.trim())).length > celled.length / 2
  const inMargin = lines.filter(l => l.right !== undefined && Math.abs(l.x - margin) < 2)
  if (print && !punctuated && celled.length >= 8 && celled.length > inMargin.length * 0.4) {
    const wide = (t: string) => [...t].reduce((n, c) => n + (/\p{Lu}/u.test(c) ? 1.45 : /\p{L}|\d/u.test(c) ? 1 : 0.6), 0), times = new Map<string, number>(), fits = new Map<TextLine, { t: string; off: number }[]>()
    for (const l of inMargin) {
      if ((l.cells && (l.text.includes('\t') || celled.includes(l))) || /^[^:]{2,30}:/.test(l.text) || l.italic) continue
      const unit = (l.right! - l.x) / wide(l.text), words = l.text.split(' ')
      const could = [1, 2, 3, 4].filter(n => n < words.length).map(n => words.slice(0, n).join(' ')).map(t => ({ t, off: Math.abs(wide(t) * unit - (column - margin)) })).filter(x => x.off < (column - margin) * 0.25 && re(CAPS_NAME, '').test(x.t) || re(PLAIN_NAME, '').test(x.t) && x.off < (column - margin) * 0.25)
      for (const { t } of could) times.set(t, (times.get(t) ?? 0) + 1)
      fits.set(l, could)
    }
    // "Mrs. Lawrence I" fits as well, but only the name itself comes back every time.
    for (const [l, could] of fits) { const best = could.sort((a, b) => times.get(b.t)! - times.get(a.t)! || a.off - b.off)[0]; if (best && times.get(best.t)! >= 3) full.set(l, best.t) }
  }
  const tabbed = new Map<string, number>()
  for (const l of lines) if (l.cells && l.cells[0].t.length <= 30 && (columns.get(at(l.cells[1].x)) ?? 0) >= 5) tabbed.set(l.cells[0].t.trim(), (tabbed.get(l.cells[0].t.trim()) ?? 0) + 1)
  // Where a capital name and a small space open line after line, somebody who speaks only once or twice is set the same way.
  const usual = lines.filter(l => l.cells && (tabbed.get(l.cells[0].t.trim()) ?? 0) >= 3 && CAPS_ALONE.test(l.cells[0].t.trim())), out = median(usual.map(l => l.x))
  const house = print && usual.length >= 10 && usual.length > lines.length * 0.15
  const once = (l: TextLine) => house && !l.italic && Math.abs(l.x - out) < 3 && CAPS_ALONE.test(l.cells![0].t.trim()) && labelOk(l.cells![0].t.trim())
  return lines.map(l => {
    const name = full.get(l)
    if (name) return { ...l, text: `${name}\t${l.text.slice(name.length).trim()}` }
    if (!l.cells || l.cells[0].t.length > 30 || ((columns.get(at(l.cells[1].x)) ?? 0) < 5 && (((tabbed.get(l.cells[0].t.trim()) ?? 0) < 3 && !once(l)) || /^\s*(?:[/&+,]|and\b)/i.test(l.cells[1].t)))) return l
    const first = l.cells[0].t.trim()
    return l.text.startsWith(first) && !l.text.startsWith(`${first}\t`) ? { ...l, text: `${first}\t${l.text.slice(first.length).trim()}` } : l
  })
}

/** "JOAN Shut the door.": names in capitals and then only a space, as some publishers set them. Believed only when most lines would otherwise have no speaker. */
function spacedNames(lines: TextLine[]): TextLine[] {
  const marked = (t: string) => { const m = CAPS_BESIDE.exec(t); return !!m && !onlyTitle(m[1], t) }
  const usual = lines.filter(l => !l.italic && (l.lead || CAPS_ALONE.test(l.text) || marked(l.text) || PLAIN_BESIDE.test(l.text))).length
  const could = lines.map(l => {
    if (l.italic || l.bold || headingOf(l.text) || marked(l.text)) return []
    const words = l.text.split(' '), out: string[] = []
    for (let n = 1; n <= 4 && n < words.length && re(CAPS_NAME, '').test(words.slice(0, n).join(' ')); n++) if (/^[“"'‘(\[…—–.-]*(?:\p{Lu}(?!\p{Lu})|[(\[…—])/u.test(words[n])) out.push(words.slice(0, n).join(' '))
    return out.filter(labelOk)
  })
  const times = new Map<string, number>()
  for (const c of could) for (const n of c) times.set(n, (times.get(n) ?? 0) + 1)
  const sure = [...times].filter(([, n]) => n >= 4), found = could.filter(c => c.some(n => times.get(n)! >= 4)).length
  if (sure.length < 2 || found < lines.length * 0.15 || found < usual * 2) return lines
  return lines.map((l, i) => { const best = could[i].sort((a, b) => times.get(b)! - times.get(a)! || b.length - a.length)[0]; return best ? { ...l, text: `${best}\t${l.text.slice(best.length + 1)}` } : l })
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
    const alone = l.gap || l.bold || l.centred || /^(?:heading|title)/i.test(l.style ?? '') || (!digits && !!before && /[.!?…)\]”"—-]$/.test(before.text))
    if (!after || !alone || (digits && before && !/[.!?…)\]”"—-]$/.test(before.text) && !l.bold && next > 1)) return
    if (n === next || (n === 1 && next > 2)) { at.push(i); next = n + 1 }
  })
  if (at.length < 2) return lines
  const set = new Set(at)
  return lines.map((l, i) => (set.has(i) ? { ...l, text: `Scene ${l.text.replace(/^[\W_]+|[\W_]+$/g, '')}`, gap: true } : l))
}

// ---------- cast list ----------

type Entry = { name: string; aliases: string[]; description?: string; /** The line it was printed on: "INSPECTOR / BAKER" makes two of a row. */ row: number; /** Only named in passing so far, so a line of their own is still welcome. */ passing?: boolean }
/** Parts played by one actor, and the script's label for that actor if it has one. */
type Doubling = { label?: string; names: string[] }
type Front = { entries: Entry[]; lines: Set<number>; doubling: Doubling[] }

/** "MARGIT, a widow of sixty" */
const ENTRY = /^((?:\p{Lu}[\p{L}.'’]*|of|the|and|de|&)(?:[ -](?:\p{Lu}[\p{L}.'’]*|\d+|of|the|and|de|&)){0,4})\s*(?:[,:;(\t]|\s[-–—]\s|[—–]|\.{2,}|$)\s*(.*)$/u

function castList(lines: TextLine[]): Front {
  const out: Front = { entries: [], lines: new Set(), doubling: [] }
  const at = lines.findIndex(l => isCastHeading(l.text) && /^\W*\p{Lu}/u.test(l.text) && (!/[.!?,;]\W*$/.test(l.text) || (/\.\W*$/.test(l.text) && (l.text === l.text.toUpperCase() || /personae|(?:of|in) the play/i.test(l.text)))))
  if (at < 0 || at > lines.length * 0.4 + 40) return out
  out.lines.add(at)
  const known = (n: string) => out.entries.find(e => nameKey(e.name) === nameKey(n))
  const list = (name: string, row: number, description?: string) => {
    const e = known(name)
    if (!e) out.entries.push({ name: displayName(name), aliases: [], description, row })
    else if (e.passing) { e.description = description ?? e.description; e.passing = false }
  }
  const passing: string[] = []
  /** An actor's label on a line of its own, over the parts they play. */
  let over: { label: string; x: number; names: string[] } | undefined
  let i = at + 1, colons = false
  for (; i < Math.min(lines.length, at + 90); i++) {
    const t = lines[i].text
    if (headingOf(t) || isSettingHeading(t)) break
    // "VANYA. Is it still raining?" The list ran straight into the play.
    const ours = (l?: TextLine) => { const h = l && headBeside(l); return !!h && out.entries.some(e => !e.passing && nameKey(e.name) === nameKey(h.label)) }
    const opens = (lines[i].gap || (ours(lines[i]) && lines.slice(i + 1, i + 4).some(ours))) && out.entries.length > 1 ? headAlone(lines[i]) ?? headBeside(lines[i]) : undefined
    if (opens && out.entries.some(e => !e.passing && nameKey(e.name) === nameKey(opens.label)) && (/^[^\t]{1,40}\./.test(t) || t === opens.label)) break
    // "ACTOR FOUR plays the Inspector and the Baker"
    const does = HIRED_PLAYS.exec(t)
    if (does) { out.doubling.push({ label: does[1], names: partsOf(does[2]) }); passing.push(...partsOf(does[2])); over = undefined; out.lines.add(i); continue }
    // "The INSPECTOR and the" is the start of a sentence that runs on.
    const last = out.entries.at(-1), m = opensDoubling(t) || / (?:and|the|of|&)$/i.test(t) ? null : ENTRY.exec(t)
    const name = m?.[1].replace(/[.\s]+$/, '').replace(/^(?:An?|AN?)\s+(?=\p{Lu})/u, '')
    // "ACTOR FOUR: Inspector / Baker / a Dog"
    const plays = m && name && isLabel(name) && !known(name) ? playedBy(name, m[2]) : undefined
    if (plays) {
      list(name!, i)
      out.doubling.push({ label: name, names: plays })
      passing.push(...plays)
      over = undefined
      out.lines.add(i)
      continue
    }
    if (over && lines[i].x > over.x + 6 && !opensDoubling(t)) {
      const part = ENTRY.exec(t.replace(/^(?:the|an?)\s+(?=\p{Lu})/iu, ''))
      if (part) { list(part[1].replace(/[.\s]+$/, ''), i, part[2].replace(/^\(|\)$/g, '').trim() || undefined); over.names.push(part[1]); out.lines.add(i); continue }
    }
    // "INSPECTOR, a policeman / BAKER, a tradesman"
    const row = opensDoubling(t) ? undefined : slashed(t)
    if (row) {
      if (row.some(r => r.description) && row.every(r => known(r.name) && !known(r.name)!.passing)) break
      for (const r of row) { const fresh = !known(r.name); list(r.name, i, r.description); if (fresh) known(r.name)!.passing = true }
      out.doubling.push({ names: row.map(r => r.name) })
      colons ||= /[^\s:]\s*:\s/.test(t)
      over = undefined
      out.lines.add(i)
      continue
    }
    if (m && name && (lines[i].gap || !out.entries.length || (known(name) && /^\s*[\t:]/.test(t.slice(m[1].length))) || lines[i].x <= lines[at + 1].x + 6 || name === name.toUpperCase())) {
      const pair = SAME_ACTOR.test(m[2]) ? name.split(/\s+(?:and|AND|&)\s+/) : [name]
      // The second time a name opens a line, the play has begun.
      const colon = /^\s*:/.test(t.slice(m[1].length))
      if (pair.length === 1 && known(name) && (!known(name)!.passing || (colon && !colons)) && !SAME_ACTOR.test(m[2])) break
      colons ||= colon
      // "WOMAN 1, WOMAN 2: market traders" is one description for two people.
      const more = /^((?:\p{Lu}[\p{Lu}\d'’. -]*(?:,|&|and)?\s*)+)\s*(?:[:(\t]|\s[-–—]\s|$)\s*(.*)$/u.exec(m[2])
      const others = more && !ONLY_LABEL.test(m[2]) && /[,&]/.test(t.slice(0, t.length - more[2].length)) ? more[1].split(/,|&|\band\b/).map(n => n.trim()).filter(n => /\p{Lu}{2}/u.test(n) && (!/^J\.? ?P\.?$|^[A-Z.]{2,5}$/.test(n) || SAME_ACTOR.test(more[2]))) : []
      const description = (others.length ? more![2] : m[2]).replace(/^\(([^()]*)\)$/, '$1').replace(/^\(([^()]*)$|^([^()]*)\)$/, '$1$2').replace(/^([^()]*)\)(?=.)/, '$1').trim() || undefined
      for (const n of [...pair, ...others]) list(n, i, description)
      over = isLabel(name) && !description ? { label: name, x: lines[i].x, names: [] } : undefined
      if (over) { const o = over; out.doubling.push({ label: o.label, names: o.names }) }
    } else if (last && t.length < 400) {
      const usual = out.entries.filter(e => e.description).length > 1
      // A paragraph of its own is a note or the play's first direction, unless descriptions here are set that way.
      if (lines[i].gap && usual && !opensDoubling(t) && (!last.description || /[.!?)]$/.test(last.description) || /^[([]/.test(t) || (/^\p{Lu}.{20,}[.!?]$/u.test(t) && !out.entries.some(e => /[.!?]$/.test(e.description ?? ''))))) {
        const goesOn = lines.slice(i + 1, i + 6).some(l => l.gap && ENTRY.exec(l.text)?.[2] && !/^[^,;(\t–—-]*[:.]/.test(l.text) && !headingOf(l.text))
        if (!goesOn) break
      }
      // A sentence about who doubles whom starts afresh, so that it can be told from what came before.
      last.description = opensDoubling(t) ? `${last.description ?? ''}\n${t}` : joinText(last.description ?? '', t)
    } else if (!out.entries.length && i > at + 4) break
    out.lines.add(i)
  }

  out.entries.forEach((e, n) => {
    if (!e.description) return
    const mates = out.entries.filter(o => o.row === e.row).map(o => o.name)
    const read = takeDoubling(e.description, mates, out.entries[n - mates.length]?.name)
    e.description = read.rest
    out.doubling.push(...read.found)
  })
  // A note on doubling often stands below the list, in paragraphs of its own.
  for (let whole = true, k = i; k < Math.min(lines.length, i + 15) && !headingOf(lines[k].text);) {
    let end = k + 1
    while (end < lines.length && !lines[end].gap && !headingOf(lines[end].text)) end++
    const read = takeDoubling(lines.slice(k, end).map(l => l.text).reduce((a, b) => (opensDoubling(b) ? `${a}\n${b}` : joinText(a, b))), [])
    out.doubling.push(...read.found)
    whole &&= !!read.found.length && !read.rest
    if (whole) for (let j = k; j < end; j++) out.lines.add(j)
    k = end
  }
  for (const n of [...passing, ...out.doubling.flatMap(d => d.names)]) if (!known(n)) out.entries.push({ name: displayName(n), aliases: [], row: -1, passing: true })
  return out
}

// ---------- doubling ----------

/** Either case, for words in a pattern where capitals matter elsewhere. */
const ci = (s: string) => s.replace(/[a-z]/g, c => `[${c}${c.toUpperCase()}]`)
// Each word can be read one way only, or a page of capitals would take for ever.
const CAP = `(?!${ci('and')} )` + "(?:(?:Mr|Mrs|Ms|Dr|St|MR|MRS|MS|DR|ST)\\.|\\p{Lu}[\\p{L}\\d'’-]*)"
const PART = `(?:(?:${ci('the')}|${ci('an')}|${ci('a')}) )?(?!(?:${ci('the')}|${ci('an')}|${ci('a')}) )${CAP}(?: (?:${CAP}|\\d+|of|the))*`
const AND = `(?: ?, ?(?:${ci('and')} )?| ?[/&+] ?| ${ci('and')} )`
const PARTS = `${PART}(?:${AND}${PART})*`, SEVERAL = `${PART}(?:${AND}${PART})+`
const ACTOR = `(?:${['actor', 'actress', 'performer', 'player', 'person'].map(ci).join('|')})`
const BE = `(?:(?:${['is', 'are', 'was', 'were', 'may be', 'can be', 'could be', 'should be', 'must be', 'to be', 'will be'].map(ci).join('|')}) )?(?:(?:${ci('both')}|${ci('all')}|${ci('also')}) )?`
const PLAYED = `(?:${['played', 'performed', 'doubled', 'taken'].map(ci).join('|')})`
const SAME = `(?:${ci('the same')}|${ci('same')}|${ci('one')}|${ci('a single')}) ${ACTOR}`
const ALSO = `(?:${['also plays', 'also playing', 'also doubles as', 'also doubles', 'doubles as', 'doubles with', 'doubling as', 'doubling with', 'doubled with', 'doubled by', 'to double as', 'to double with', 'later plays'].map(ci).join('|')}):?`
const COUNTED = `(?:\\d{1,2}|[A-H]|${['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'].map(ci).join('|')})`
const NTH = `(?:\\d{1,2}(?:st|nd|rd|th)|${['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'].map(ci).join('|')})`
const HIRED = `(?:${['actor', 'actress', 'performer', 'player'].map(ci).join('|')})`, ANY_HIRED = `(?:${HIRED}|${ci('man')}|${ci('woman')})`
const LABEL = `(?:${HIRED} (?:# ?)?${COUNTED}|${NTH} ${HIRED})(?![\\p{L}\\d])`
/** Labels that could also be somebody in the story: "Woman 2". */
const MAYBE_LABEL = `(?:${ANY_HIRED} (?:# ?)?${COUNTED}|${NTH} ${HIRED})`
const HIRED_PLAYS = new RegExp(`^\\W*((?:${ci('the')} )?${MAYBE_LABEL}) (?:${ci('also')} )?(?:${ci('plays')}|${ci('doubles as')}):? (${PARTS})[.)]*$`, 'u')
const ONLY_LABEL = new RegExp(`^\\W*(?:${PLAYED} ${ci('by')} )?${LABEL}\\W*$`, 'u')
const SAME_ACTOR = new RegExp(`^\\W*${BE}(?:${PLAYED} ${ci('by')} )?${SAME}\\W*$`, 'u')

/** "Actor Four", "Woman 2": somebody hired, not somebody in the story. Not always, so it takes a list of parts to be believed. */
const isLabel = (name: string) => new RegExp(`^(?:${ci('the')} )?${MAYBE_LABEL}$`, 'u').test(name)

const partsOf = (text: string) => text.split(new RegExp(AND, 'u')).map(n => n.trim().replace(/^(?:the|an?)\s+(?=\p{Lu})/iu, '')).filter(Boolean)

/** What follows an actor's label, if it is a list of parts: "Nell / the Judge / a Dog". */
function playedBy(label: string, text: string): string[] | undefined {
  const t = text.replace(/^\s*(?:also\s+)?(?:plays?\s+|playing\s+)?/i, '').replace(/^\(|[).\s]+$/g, '').trim()
  if (!new RegExp(`^${PARTS}$`, 'u').test(t)) return undefined
  const names = partsOf(t)
  // "MAN 1: Tall" describes somebody. An actor with a number, two or more names, or capitals don't.
  return new RegExp(LABEL, 'u').test(label) || (names.length > 1 && (/[/&]/.test(t) || t === t.toUpperCase())) ? names : undefined
}

/** One line for several people: "INSPECTOR / BAKER, 50s", or each with a description. Slashes in brackets or in a description don't count. */
function slashed(text: string): { name: string; description?: string }[] | undefined {
  if (!text.includes('/')) return undefined
  const bare = text.replace(/\([^)]*\)/g, m => m.replace(/\//g, '|')), pieces = bare.split(/\s*\/\s*/)
  if (pieces.length < 2) return undefined
  const read = pieces.map(p => ENTRY.exec(p.replace(/^(?:the|an?)\s+(?=\p{Lu})/iu, '')))
  const spaced = / \/ /.test(bare), caps = (n: string) => n === n.toUpperCase()
  const ok = read.every((m, k) => m && (k === 0 || (caps(m[1]) && caps(read[0]![1]) && m[1].length > 2) || !read[k - 1]![2] || (spaced && !!m[2])))
  if (!ok) return undefined
  const all = read.map(m => ({ name: m![1].replace(/[.\s]+$/, ''), description: m![2].replace(/^\(([^()]*)\)$/, '$1').replace(/^([^()]*)\)$/, '$1').replace(/\|/g, '/').trim() || undefined }))
  // A description after the last of several bare names is for all of them.
  const shared = all.slice(0, -1).every(a => !a.description) ? all.at(-1)!.description : undefined
  return shared ? all.map(a => ({ ...a, description: shared })) : all
}

/** Does this line say who doubles whom, rather than introduce somebody? */
const OPENS = new RegExp(`^[^\\p{L}\\d]*(?:(?:${['suggested', 'possible'].map(ci).join('|')}) )?(?:${ci('doubling')}\\b|${ALSO}|${PLAYED} ${ci('by')} |${SAME}|${ci('the actor playing')} |${SEVERAL} ${BE}${PLAYED}(?: |$)|${PART},? (?:${ci('who')} )?${ALSO})`, 'u')
const opensDoubling = (t: string) => OPENS.test(t)

/** Picks out what a description says about doubling, and leaves the rest. `self` is everyone it describes. */
function takeDoubling(text: string, self: string[], before?: string): { rest?: string; found: Doubling[] } {
  const found: Doubling[] = []
  const stop = '(?=$|[\\n.,;:)\\]–—]| [-–—(])'
  let rest = text
  const take = (pattern: string, read: (m: string[]) => Doubling | Doubling[] | undefined) => {
    rest = rest.replace(new RegExp(pattern, 'gu'), (...m: string[]) => {
      const d = read(m)
      if (!d) return m[0]
      found.push(...[d].flat())
      return '\n'
    })
  }
  const by = `${BE}${PLAYED} ${ci('by')} `
  const START = '(?<=^|[\\n.;(]) ?', actorPlaying = `(?:${ci('the actor playing')} )`
  // "Doubling: INSPECTOR/BAKER; NURSE/COOK"
  take(`${START}(?:(?:${ci('suggested')}|${ci('possible')}) )?${ci('doubling')} ?[:–—-]? ?((?:${SEVERAL})(?: ?[;.] ?${SEVERAL})*)`, m => m[1].split(/\s*[;.]\s*(?=\S)/).map(g => ({ names: partsOf(g) })))
  take(`(${SEVERAL})[,:]? ?(?:[–—-] )?${by}(?:${SAME}|(${LABEL}))`, m => ({ label: m[2], names: partsOf(m[1]) }))
  take(`${SAME} (?:(?:${ci('should')}|${ci('may')}|${ci('can')}) )?(?:${ci('plays')}|${ci('play')}|${ci('doubles as')}) (?:${ci('both')} )?(${SEVERAL})`, m => ({ names: partsOf(m[1]) }))
  take(`${START}(${LABEL}) (?:${ci('also')} )?(?:${ci('plays')}|${ci('doubles as')}) (${PARTS})`, m => ({ label: m[1], names: partsOf(m[2]) }))
  take(`${START}${actorPlaying}(${PART}) (?:${ci('also')} )?(?:${ci('plays')}|${ci('doubles as')}) (${PARTS})`, m => ({ names: [...partsOf(m[1]), ...partsOf(m[2])] }))
  take(`${START}(${PART}),? (?:${ci('who')} )?${ALSO} (${PARTS})`, m => ({ names: [...partsOf(m[1]), ...partsOf(m[2])] }))
  if (self.length) {
    take(`(?:(?:${ci('who')}|${ci('and')}) )?(?:${by})?${SAME} (?:${ci('as')}|${ci('who plays')}) (${PARTS})`, m => ({ names: [...self, ...partsOf(m[1])] }))
    take(`(?:(?:${ci('who')}|${ci('and')}) )?${ALSO} (${PARTS})`, m => ({ names: [...self, ...partsOf(m[1])] }))
    // "INSPECTOR, also BAKER", but not "NURSE, also Irish".
    take(`(?<=^|[\\n,;(] ?)${ci('also')} (?=\\p{Lu}{3})(${PARTS})`, m => ({ names: [...self, ...partsOf(m[1])] }))
    // "BAKER, played by the same actor", straight after the INSPECTOR.
    take(`(?:${by})?${SAME}${stop}`, () => (self.length > 1 ? { names: self } : before ? { names: [before, ...self] } : undefined))
    take(`(?:${by}|(?<=^|[\\n.,;(\\[–—-]) ?)(${LABEL})${stop}`, m => ({ label: m[1], names: self }))
  }
  // "DOUBLING", standing over the pairs.
  rest = rest.replace(/\n[^\p{L}\n]*(?:suggested |possible )?doubling\W*$/iu, '')
  if (!found.length) return { rest: rest.replace(/\s*\n\s*/g, ' ').trim() || undefined, found }
  const left = rest.replace(/[([][\s.;,]*\n[\s.;,]*[)\]]/g, '\n').replace(/\n\s*\n\s*\./g, '\n').replace(/\n[\s.]*$/, '').replace(/[([]\s*[)\]]/g, ' ').replace(/\s*[,;–—-]*\s*[([]?\n\s*[)\]]?(?=[\s.,;]|$)/g, ' ').replace(/\s*\n\s*/g, ' ').replace(/([.!?])\s*[.,;]+/g, '$1').replace(/\s+(?=[.,;])/g, '').replace(/\s+/g, ' ').replace(/^[\s.,;:)\]–—-]+|[\s,;:([–—-]+$/g, '')
  return { ...(/[\p{L}\d]/u.test(left) && { rest: left }), found }
}

/** The track each speaker is on, if they share an actor. Several notes may each give part of a chain. */
function castTogether({ doubling, entries }: Front, speakers: { name: string; aliases: string[] }[]): (string | undefined)[] {
  const cast = new Cast(speakers.map(s => ({ name: s.name, aliases: [...s.aliases] })))
  const groups: { label?: string; who: number[] }[] = []
  for (const d of doubling) {
    const heard = d.names.map(n => cast.find(n)).filter(h => h && !h.guess).map(h => h!.index)
    const own = d.label === undefined ? undefined : cast.exact(d.label)
    const next = { label: d.label, who: [...new Set([...heard, ...(own === undefined ? [] : [own])])] }
    for (const g of groups.filter(g => g.who.some(w => next.who.includes(w)) && !(g.label && next.label && nameKey(g.label) !== nameKey(next.label)) || (!!g.label && !!next.label && nameKey(g.label) === nameKey(next.label)))) {
      next.label = g.label ?? next.label
      next.who = [...new Set([...g.who, ...next.who])]
      groups.splice(groups.indexOf(g), 1)
    }
    groups.push(next)
  }
  const out: (string | undefined)[] = speakers.map(() => undefined)
  // With no label to go by, a track is named after whoever the cast list puts first.
  const listed = entries.map(e => cast.exact(e.name))
  const place = (w: number) => (listed.includes(w) ? listed.indexOf(w) : listed.length)
  for (const g of groups) if (g.who.length > 1) for (const w of g.who) out[w] ??= g.label ?? speakers[[...g.who].sort((a, b) => place(a) - place(b))[0]].name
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

// "DET. REYES" and "Lt. Cole": the stop belongs to the title. "Col" and "Gen" are also people, so in small letters theirs needs a colon, a tab or the line's end after the name.
const RANK = 'Det|Lt|Lieut|Insp|Supt|Cpl|Pvt|Pte|Cmdr|Cdr', RANK_TOO = 'Col|Gen|Maj|Fr|Sr|Br|Bro|Sen|Gov|Dep|Const'
const NAMED = "\\p{Lu}[\\p{L}'’\\-]+(?: \\p{Lu}[\\p{L}'’\\-]+)?\\s*(?:[:\\t(\\[]|$|[–—-]\\s)"
/** After initials a dash or a bracket proves nothing: "A. Yes – no" is somebody called A. */
const SIGNED = "\\p{Lu}[\\p{L}'’\\-]+(?: \\p{Lu}[\\p{L}'’\\-]+)?\\s*(?:[(\\[][^)\\]]*[)\\]]\\s*)?(?:[:\\t]|$)"
const TITLE = `(?:(?:Mr|Mrs|Ms|Miss|Dr|St|Sir|Lady|Lord|Prof|Rev|Capt|Sgt|MR|MRS|MS|MISS|DR|ST|SIR|LADY|LORD|PROF|REV|CAPT|SGT)\\.?\\s+(?:(?:van|von|de|la|der|du|le) (?=\\p{Lu}|der |la )){0,2}|(?:${RANK})\\.\\s+|(?:${RANK_TOO})\\.\\s+(?=${NAMED})|(?:${RANK.toUpperCase()})\\.\\s+(?=\\p{Lu}['’]?\\p{Lu})|(?:${RANK_TOO.toUpperCase()})\\.\\s+(?=\\p{Lu}['’]?\\p{Lu}{2}))`
const CAPS_WORD = "(?:(?:\\p{Lu}\\.){2,}|(?:\\p{Lu}\\.)+\\p{Lu}(?![\\p{L}])|[\\p{Lu}\\d#][\\p{Lu}\\d'’\\-]*)"
// A tab is where a column ends, so no name runs across one. "1. WITCH" is a name with a number.
const CAPS_NAME = `(?:\\d{1,2}\\. ?(?=\\p{Lu}{3}))?(?:${TITLE})?(?:${CAPS_WORD}|Mc${CAPS_WORD})(?:(?: *\\.? *[&,/+] *| +(?:and +|with +|AND +)?)(?:\\d{1,2}\\. ?(?=\\p{Lu}{3}))?(?:${TITLE})?(?:${CAPS_WORD}|Mc${CAPS_WORD}|of|the|OF|THE)){0,7}`
const PLAIN_NAME = `(?:${TITLE}|(?:\\p{Lu}\\. ?){1,3}(?=${SIGNED})|\\d{1,2}(?:st|nd|rd|th) )?\\p{Lu}[\\p{L}'’\\-]+(?:(?: *[&/+] *|, (?:and )?| +(?:and +|(?:(?:of|the|in|an?|with|from|on|at|de|la|von|van|der) +){1,2})?)(?:${TITLE})?(?:\\p{Lu}[\\p{L}'’\\-]*|#?\\d+)){0,3}`
const ASIDE = '(?:\\s*([(\\[][^)\\]]{0,160}[)\\]]))?'
const re = (name: string, tail: string) => new RegExp(`^(${name})(?:\\.?|,(?= \\[))${ASIDE}${tail}$`, 'u')
const CAPS_ALONE = re(CAPS_NAME, '\\s*[:.]?(?:\\s*\\^)?')
const PLAIN_ALONE = re(PLAIN_NAME, '\\s*:')
const CAPS_BESIDE = re(CAPS_NAME, '(?:\\t|\\s*[:.;](?!\\.)\\s*(?:--|[-–—])?|\\s*\\.?\\s*(?:[–—]|--)|\\s+-(?=\\s)|(?<=[)\\]])\\s)\\s*(\\S.*)')
const PLAIN_BESIDE = re(PLAIN_NAME, '(?:\\t|\\s*([:.])(?!\\.)\\s*(?:--|[-–—])?)\\s*(\\S.*)')

const PLAIN_DASH = re(PLAIN_NAME, '\\s+[–—-]\\s+(\\S.*)')

/** Something to say, or a silence printed as "…". Not the end of a direction: "[Enter Ann and\nTom.]" */
const SAYS = /[\p{L}\d]|\.{2,}|[…?!]|^\W*(?:[–—-]|\. \.)\W*$/u
/** "SOUND: A DOOR." and "MUSIC: UP AND UNDER." are cues for the crew, whatever the layout. */
const CUE = /^(?:SOUNDS?|MUSIC|FX|F\/X|SFX|GRAMS|LX|ATMOS|LIGHTS?|LIGHTING|SOUND EFFECTS?|EFFECTS?)\s*[:.–—-]\s*\S/
/** Parts for a crowd: often they sing one line and are gone. */
const CHORUS = /^(?:THE )?(?:MEN|WOMEN|CHORUS|CROWD|BOYS|GIRLS|CHILDREN|VOICES|OTHERS|GUARDS|SOLDIERS|DANCERS|SINGERS|KIDS|LADIES|GENTLEMEN|GUESTS|MOB|TOWNSPEOPLE|VILLAGERS|SOPRANOS|ALTOS|TENORS|BASSES|(?:MEN|WOMEN) AND (?:MEN|WOMEN)|GROUP \w+)$/

const NOT_NAMES = new Set(('YES NO OH AH WELL NOW THEN HERE THERE GOOD FINE RIGHT OKAY OK SORRY PLEASE THANKS WHAT WHY WHO WHERE WHEN HOW NEVER ALWAYS NOTHING EXACTLY LISTEN LOOK WAIT STOP ' +
  'HELLO GOODBYE GOD CHRIST JESUS DAMN PERHAPS MAYBE REALLY TRUE TIME PLACE SETTING SCENE ACT NOTE NOTES TITLE AUTHOR CREDIT PAUSE SILENCE BEAT BLACKOUT CURTAIN MUSIC SOUND LIGHTS LIGHT CUT FADE ENTER EXIT EXEUNT ' +
  'END THE A AN AND BUT SO IF I IT HE SHE THEY WE YOU THIS THAT TODAY TOMORROW YESTERDAY INTERMISSION INTERVAL CHARACTERS CAST CONTINUED MORE').split(' ').concat('AT RISE', 'AT CURTAIN'))

/** Believed as names when they keep coming back, or when the cast list has them. */
const SOFT = new Set('MORE FIN HE SHE I YOU WE THEY GOD CHRIST JESUS TIME AUTHOR WHO SILENCE LIGHT'.split(' '))
/** Initials that are words first: "O.K. Let's go." */
const NOT_INITIALS = /^(?:O K|T V|U S|U S A|U K|P S|A M|P M|D C|L A|N Y|A D|B C|I D|C D|D J|E T|P O|R I P|I O U|V I P|F B I|C I A|B B C)$/
const initials = (k: string) => /^(?:\p{Lu} )+\p{Lu}$/u.test(k)
/** Characters called A and B are common enough, but one letter is only believed when it keeps coming back. */
const isLetter = (label: string) => /^\p{Lu}$/u.test(nameKey(label)) && nameKey(label) !== 'I'

function labelOk(label: string) {
  const k = nameKey(label)
  if (isLetter(label)) return true
  if (splitLabel(label).length > 1 && splitLabel(label).every(isLetter)) return true
  if (initials(k) && /^(?:\p{Lu}\.){2}/u.test(label.trim() + '.')) return !NOT_INITIALS.test(k)
  if (!k || !/\p{L}{2}|\d/u.test(k) || k.length > 60) return false
  if ((NOT_NAMES.has(k) && !SOFT.has(k)) || headingOf(label) || isBreak(label) || (isEnding(label) && k !== 'FIN') || isCastHeading(label) || isSettingHeading(label)) return false
  return !/^(?:CUT|FADE|DISSOLVE|SMASH|MATCH) (?:TO|IN|OUT)\b/.test(k)
}

function headAlone(l: TextLine): Head | undefined {
  // "**A** NO IT ISN'T." has its name marked off already.
  const named = l.lead && l.lead.length < l.text.length ? l.lead.replace(/[:.\s]+$/, '') : ''
  if (named && labelOk(named)) {
    // "**Dev** *(softly)*" over what he says.
    const aside = l.text.slice(l.lead!.length).trim().replace(/(?<=[)\]])\s*:$/, '')
    return isBracketed(aside) && (re(PLAIN_NAME, '').test(named) || re(CAPS_NAME, '').test(named)) ? { label: named, aside: realAside(aside), rest: '', cont: CONT.test(aside) } : undefined
  }
  const cont = CONT.test(l.text)
  if (/character/i.test(l.style ?? '')) return { label: l.text.replace(/[([].*$/, '').trim(), aside: realAside(/[([].*$/.exec(l.text)?.[0]), rest: '', cont }
  const m = CAPS_ALONE.exec(l.text) ?? PLAIN_ALONE.exec(l.text)
    ?? (l.bold && l.text.length < 32 && !/[.?!]$/.test(l.text) ? re(PLAIN_NAME, '').exec(l.text) : null)
  return m && labelOk(m[1]) ? { label: m[1], aside: realAside(m[2]), rest: '', cont } : undefined
}

function headBeside(l: TextLine): (Head & { plain?: string }) | undefined {
  // A bracket closed but never opened here: the end of a direction, "(He looks at\nANN.) I know her."
  if ((l.acts && !/[:.]$/.test(l.lead!) && /^[ ,'’]*\p{Ll}/u.test(l.text.slice(l.lead!.length))) || CUE.test(l.text) || /^[^([]*[)\]]/.test(l.text) || (/^(?:\d+[A-Z]?\.?\s+)?(?:INT|EXT|I\/E)\b/.test(l.text) && headingOf(l.text))) return undefined
  if (l.lead && l.lead.length < l.text.length && !/^[([]/.test(l.text)) {
    const label = l.lead.replace(/[:.\s–—-]+$/, '')
    const rest = l.text.slice(l.lead.length).replace(/^\s*(?:[:.](?!\.))?\s*(?:[–—-](?=\s))?\s*/, '')
    // "**ANN (rising):** Good night.": the aside is set in the name's own face.
    const m = re(CAPS_NAME, '').exec(label) ?? re(PLAIN_NAME, '').exec(label)
    if (labelOk(label) && rest && m) return m[2] ? { label: m[1], aside: realAside(m[2]), rest, cont: CONT.test(m[2]) } : { label, rest }
  }
  const caps = CAPS_BESIDE.exec(l.text)
  if (caps && !onlyTitle(caps[1], l.text) && labelOk(caps[1]) && SAYS.test(caps[3])) return { label: caps[1], aside: realAside(caps[2]), rest: caps[3], cont: CONT.test(caps[2] ?? '') }
  const plain = PLAIN_BESIDE.exec(l.text)
  if (plain && !onlyTitle(plain[1], l.text) && labelOk(plain[1]) && SAYS.test(plain[4])) return { label: plain[1], aside: realAside(plain[2]), rest: plain[4], plain: plain[3] ?? '\t' }
  // "Joan – Shut the door." Believed on the same terms as "Joan. Shut the door."
  const dash = PLAIN_DASH.exec(l.text)
  if (dash && labelOk(dash[1]) && SAYS.test(dash[3])) return { label: dash[1], aside: realAside(dash[2]), rest: dash[3], plain: '.' }
  return undefined
}

/** The stop after "MRS." ends the title, not the name. */
const onlyTitle = (label: string, text: string) => new RegExp(`(?:^|\\s)(?:${RANK})$`, 'i').test(label) && /^\.\s+\p{Lu}/u.test(text.slice(label.length)) && re(PLAIN_NAME, '\\s*(?:[:\\t].*)?').test(text) || /^(?:\p{Lu}\.)*\p{Lu}$/u.test(label) && text[label.length] === '.' && new RegExp(`^\\.? ?${SIGNED}`, 'u').test(text.slice(label.length)) && /^\. ?\p{Lu}\p{Ll}/u.test(text.slice(label.length)) || /(?:^|\s)(?:Mr|Mrs|Ms|Dr|St|Prof|Rev|Capt|Sgt)$/i.test(label) && text[label.length] === '.'
const CONT = /[([]\s*cont(?:[’'`]?d|inue[ds]?|inuing|\.)?\s*[)\]]/i
/** "(CONT'D)" and "(V.O.)" are for the crew, not for someone learning the line. */
const realAside = (a?: string) => (a && !CONT.test(a) && !/^[([]\s*(?:more|v\.?\s?o\.?|o\.?\s?[sc]\.?)\s*[)\]]$/i.test(a) ? a : undefined)

function findLayout(lines: TextLine[], front: Front): Layout {
  const listed = new Cast(front.entries.map(e => ({ name: e.name, aliases: [] })))
  const above = new Map<number, Head>(), beside = new Map<number, Head & { plain?: string }>()
  lines.forEach((l, i) => {
    if (front.lines.has(i)) return
    const a = headAlone(l), next = lines[i + 1]
    if (a && next && !headingOf(next.text) && !(i < 12 && lines.slice(i + 1, i + 5).some(x => byline(x.text))) && !(front.lines.size && i < Math.min(...front.lines))) above.set(i, a)
    // "**George** (singing)" alone on its line suits either layout, so it waits to see which one this is.
    if (a && !(a.aside && l.lead)) return
    const b = headBeside(l)
    if (b) beside.set(i, a ? { ...b, rest: a.aside! } : b)
  })
  // A direction that wraps just before a name: "(She crosses to / OWEN. He turns away." Nobody speaks inside a bracket or in the directions' own slant.
  const slanted = [...beside.keys()].filter(i => lines[i].italic).length > beside.size * 0.3
  const stops = new Map([...beside].map(([i, h]) => [i, lines[i].text.slice(h.label.length).trimStart()[0]])), colons = [...stops.values()].filter(c => c === ':').length > beside.size * 0.8
  // "A. Right: here's what we do." is A talking, in a play where A keeps talking.
  const said = (k: string) => [...beside.values()].filter(h => nameKey(h.label) === k).length
  for (const [i, h] of beside) {
    const m = /^(\p{Lu})\. ?(?=\p{Lu}\p{L}+$)/u.exec(h.label)
    if (m && stops.get(i) === ':' && listed.exact(h.label) === undefined && said(m[1]) > 2 * said(nameKey(h.label))) beside.set(i, { label: m[1], rest: lines[i].text.slice(m[0].length) })
  }
  // "*LT. COLE goes out.*" where names end in a colon or a tab, or are bold: the stop is the title's, and the slant is a direction's.
  const mark = (i: number) => /^ *([:.\t])/.exec(lines[i].text.slice(beside.get(i)!.label.length))?.[1]
  const heads = [...beside.keys()].filter(i => !lines[i].italic), most = (n: number) => n > heads.length * 0.8
  const ruled = most(heads.filter(i => /[:\t]/.test(mark(i) ?? '') || /^[^:\t]{1,40}[:\t]/.test(lines[i].text)).length), bolded = most(heads.filter(i => lines[i].lead).length)
  const full = new Set(heads.filter(i => /[:\t]/.test(mark(i) ?? '')).map(i => beside.get(i)!.label))
  const goesOn = (i: number) => { const t = lines[i].text, l = beside.get(i)!.label; return /^\. \p{Ll}/u.test(t.slice(l.length)) || [...full].some(n => n.length > l.length && t.startsWith(`${n} `)) }
  if (!slanted && (ruled || bolded)) for (const i of [...beside.keys()]) if (!lines[i].lead && mark(i) === '.' && (lines[i].italic || goesOn(i))) beside.delete(i)
  let open = 0
  lines.forEach((l, i) => {
    // A bracket somebody forgot to close mustn't swallow the rest of the play.
    if (open > 0 && !lines.slice(i, i + 6).some(x => /^[^([]*[)\]]/.test(x.text))) open = 0
    if (beside.has(i) && (!l.lead || (open > 0 && /^[ ,'’]*\p{Ll}/u.test(l.text.slice(l.lead.length)))) && !l.gap && (open > 0 || (l.italic && !slanted) || (colons && stops.get(i) === '.'))) beside.delete(i)
    if (beside.has(i) && open > 0) open = 0
    open = Math.max(0, open + (l.text.match(/[([]/g)?.length ?? 0) - (l.text.match(/[)\]]/g)?.length ?? 0))
  })
  const tally = (heads: Map<number, Head>) => {
    const n = new Map<string, number>()
    for (const h of heads.values()) for (const p of splitLabel(h.label)) n.set(nameKey(p), (n.get(nameKey(p)) ?? 0) + 1)
    return n
  }

  // "The Kitchen", over the direction that opens the scene and nothing said: a title, not somebody with one line.
  const named = tally(above)
  const look = (i: number, h: Head) => `${h.label === h.label.toUpperCase()}${!!lines[i].bold}${!!lines[i].centred}`, looks = new Map<string, number>()
  for (const [i, h] of above) if (named.get(nameKey(h.label))! > 2) looks.set(look(i, h), (looks.get(look(i, h)) ?? 0) + 1)
  const usual = [...looks].sort((a, b) => b[1] - a[1])[0]?.[0]
  for (const [i, h] of above) {
    if (!(lines[i].bold || lines[i].centred) || listed.find(h.label) || isGroupName(h.label) || (look(i, h) === usual && (isBracketed(lines[i + 1].text) || !looksLikeDirection(lines[i + 1].text, front.entries.map(e => e.name.toUpperCase())))) || splitLabel(h.label).some(p => named.get(nameKey(p))! > 1)) continue
    let k = i + 1
    while (k < lines.length && k < i + 8 && !above.has(k) && !beside.has(k) && (lines[k].italic || isBracketed(lines[k].text))) k++
    if (k > i + 1 && above.has(k)) above.delete(i)
  }

  const letters = new Map<string, number>()
  for (const h of [...above.values(), ...beside.values()]) if (isLetter(h.label)) letters.set(nameKey(h.label), (letters.get(nameKey(h.label)) ?? 0) + 1)
  const often = [...letters.values()].filter(n => n >= 4).length > 1
  const lettered = (h: Head) => splitLabel(h.label).filter(isLetter).every(p => listed.exact(p) !== undefined || (often && letters.get(nameKey(p))! >= 2))
  for (const heads of [above, beside]) for (const [i, h] of heads) if (!lettered(h)) heads.delete(i)

  for (const heads of [above, beside]) {
    const n = tally(heads)
    const doubtful = (p: string) => { const k = nameKey(p); return listed.exact(p) === undefined && (initials(k) ? n.get(k)! < 3 : SOFT.has(k) && (n.get(k)! < 4 || k === 'SILENCE' || (k === 'MORE' && heads === above))) }
    for (const [i, h] of heads) if (splitLabel(h.label).some(doubtful)) heads.delete(i)
  }

  // "Yes. I know." and "Jack. I know." have the same shape: names come back again and again,
  // and open a good share of all the paragraphs.
  const besideCount = tally(beside)
  const plain = [...beside.values()].filter(h => h.plain === '.')
  const plainRepeat = plain.filter(h => besideCount.get(nameKey(h.label))! >= 3).length
  const believePlain = plainRepeat >= 4 && plainRepeat >= plain.length * 0.5 && plainRepeat > lines.length * 0.04
  for (const [i, h] of beside)
    if (h.plain === '.' && !(believePlain && splitLabel(h.label).every((p, _, all) => besideCount.get(nameKey(p))! >= 2 || !!listed.find(p) || (all.length > 1 && isGroupName(p))))) beside.delete(i)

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
      if (!beside.has(i) && Math.abs(lines[i].x - margin) < 3 && lines[i + 1].x > lines[i].x + 12 && !lines[i + 1].gap && !lines[i + 1].italic && (often.get(nameKey(h.label))! >= 2 || listed.find(h.label))) beside.set(i, h)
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

  const times1 = tally(main), often1 = (i: number) => times1.get(nameKey(splitLabel(main.get(i)?.label ?? '')[0] ?? '')) ?? 0
  // DOTTIE: "LUZ." A name straight under a name is what the first one says.
  if (style === 'above') for (const i of [...main.keys()].sort((a, b) => a - b)) if (main.has(i - 1) && !lines[i].gap && (i - 2 < 0 || !main.has(i - 2) || lines[i - 1].gap)) main.delete(often1(i) >= 3 && often1(i - 1) < 3 ? i - 1 : i)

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
  // "Waiter: Your table, sir.", once in the whole play: a name, when it is set off just as all the others are.
  const ends = Math.max(0, ...sure), unnamed = lines.filter((l, i) => i > talk && i < ends && !main.has(i) && !isBracketed(l.text) && !l.italic && !headingOf(l.text)).length
  const capitals = sure.filter(i => main.get(i)!.label === main.get(i)!.label.toUpperCase()).length > sure.length * 0.5
  const marks = [
    (l: TextLine) => /^[^\t:]{2,40}\t/.test(l.text), (l: TextLine, h: Head) => !!l.lead && nameKey(l.lead) === nameKey(h.label),
    ...(unnamed < sure.length * 0.05 ? [(l: TextLine) => /^[^\t:]{2,40}:/.test(l.text)] : []),
  ].filter(m => style === 'beside' && sure.filter(i => m(lines[i], main.get(i)!)).length > sure.length * 0.9)
  for (const [i, h] of main) {
    const l = lines[i], x = nameX.get(l.page), known = sure.includes(i), off = x === undefined ? 0 : Math.abs(place(l) - x)
    const misplaced = style === 'above' && x !== undefined && spread < 4 && Math.abs(apart) > 12 && off > (centred ? 8 : Math.abs(apart) * 0.6)
    // A verse of capitals under a name is a song, not five more characters.
    const lyric = style === 'above' && gapped && !l.gap && !known
    const plainMark = style === 'beside' && ((h.label === h.label.toUpperCase() && /^(?:(?:MR|MRS|MS|DR|ST|PROF|REV|CAPT|SGT)\.|[^.]){2,40}?[:\t]/.test(l.text)) || (i > talk && i < ends && h.label !== h.label.toUpperCase() && !capitals && marks.some(m => m(l, h))))
    // The waiter with one line: his name must stand just as the others do, over words of ordinary speech.
    const next = lines[i + 1], before = lines[i - 1]
    const oneLiner = style === 'above' && i > opening && !!next && !/^(?:an?\s.*\b(?:play|comedy|drama|musical)\b|(?:written\s+)?by\b)/i.test(next.text) && !next.gap && !shouted(next.text) && nameKey(h.label).split(' ').length <= 3
      && (gapped ? l.gap : !before || l.gap || /[.!?…)\]”"—-]$/.test(before.text))
    // "SORIN. Somehow, my boy": one speech in the whole play, but capitals at the start of a paragraph.
    const oneSpeech = style === 'beside' && l.gap && !(colons && stops.get(i) === '.') && /^\p{Lu}{3,}[^\p{Ll}]*$/u.test(h.label)
    const lone = !known && !plainMark && !oneLiner && !oneSpeech && !isGroupName(h.label) && !(CHORUS.test(nameKey(h.label)) && (l.gap || !gapped)) && count.get(nameKey(h.label)) === 1 && !listed.find(h.label)
    const parts = splitLabel(h.label), heardOf = (p: string) => (alone.get(nameKey(p)) ?? 0) > 1 || listed.find(p) !== undefined
    // "JACK AND THE BEANSTALK" on the title page is nobody speaking together.
    const together = parts.length > 1 && (parts.every(p => heardOf(p) || isGroupName(p)) || (i > opening && parts.some(heardOf)))
    const nextToText = style === 'above' && Math.abs(apart) > 12 && x !== undefined && off < 5 && !lines[i + 1]?.gap && (!gapped || l.gap)
    if (misplaced || lyric || (lone && !nextToText && !together && !partOf(h.label, count))) main.delete(i)
  }

  const order = [...main].sort((a, b) => a[0] - b[0]).map(([, h]) => nameKey(h.label))
  const names = foldNames(tally(main), front, lines, order)
  // A few speeches set the other way still count when the name is one we know well.
  const heard = (h: Head) => { const all = splitLabel(h.label); return all.length > 0 && all.every(p => names.exact(p) !== undefined || isGroupName(p)) }
  for (const [i, h] of other)
    if (!main.has(i) && heard(h) && (style === 'beside' || /^[^\t.]{2,40}[:\t]/.test(lines[i].text))) main.set(i, h)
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

const ALL_BUT = /^(?:ALL|EVERYONE|EVERYBODY)(?: OF THEM)? (?:BUT|EXCEPT|SAVE)\b/
/** Brings headings that mean one person together: MISS FINCH / FINCH, HAM. / HAMLET, and OCR slips. */
function foldNames(count: Map<string, number>, front: Front, lines: TextLine[], order: string[] = []): Cast {
  const keys = [...count.keys()].filter(k => k && !isGroupName(k) && !ALL_BUT.test(k)).sort((a, b) => count.get(b)! - count.get(a)!)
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

  // Two names that take turns are two people, however alike: MRS. HARDY and TOM HARDY.
  const turns = new Map<string, number>()
  order.forEach((k, i) => { const p = order[i - 1]; if (p && p !== k) { const t = [p, k].sort().join('|'); turns.set(t, (turns.get(t) ?? 0) + 1) } })
  const courtesy = (k: string) => /^(MR|MRS|MS|MISS) /.exec(k)?.[1]
  const apart = (a: string, b: string) => (listedFull.has(a) && listedFull.has(b)) || (courtesy(a) && courtesy(b) && courtesy(a) !== courtesy(b)) || (turns.get([a, b].sort().join('|')) ?? 0) > Math.max(1, 0.1 * Math.min(count.get(a) ?? 0, count.get(b) ?? 0))
  const kin = (a: string, b: string) => sameButForTitle(a, b) && !apart(a, b)
  /** One family shares a surname, so a short form only belongs to somebody when all it could mean are the same person. */
  const oneFamily = (a: string, b: string) => {
    // MARY and MARY FINCH: only another Mary could confuse them, not Mr. Finch. Mr. Finch himself needs a closer look.
    const short = coreName(a).length <= coreName(b).length ? a : b, bare = coreName(short) === short
    const all = [...new Set([a, b, ...keys.filter(o => sameButForTitle(o, short) || (!bare && (sameButForTitle(o, a) || sameButForTitle(o, b))))])]
    return all.every((x, i) => all.slice(i + 1).every(y => kin(x, y)))
  }

  for (const k of keys) {
    const others = keys.filter(o => o !== k && root(o) !== root(k))
    const alike = others.filter(o => sameButForTitle(o, k))
    if (new Set(alike.map(root)).size === 1 && oneFamily(k, alike[0])) { parent.set(root(k), root(alike[0])); continue }
    // MISS FINCH, FINCH and GWENDOLEN FINCH: one woman if the cast list has only one Finch.
    if (alike.length && !alike.some(o => apart(o, k)) && [...listedFull].filter(e => sameButForTitle(e, k)).length === 1) {
      const all = [k, ...alike], one = [...listedFull].find(e => sameButForTitle(e, k))!
      if (all.every((x, i) => sameButForTitle(x, one) && all.slice(i + 1).every(y => kin(x, y)))) for (const o of alike) if (root(o) !== root(k)) parent.set(root(o), root(k))
    }
    if (alike.length) continue
    const slip = others.find(o => !apart(o, k) && count.get(o)! >= 8 * count.get(k)! && k.length >= 4 && editDistance(o, k, 2) <= (k.length > 6 ? 2 : 1) && !/\d/.test(o + k))
    if (slip) { parent.set(root(k), root(slip)); continue }
    // MACB. can only be MACBETH, though LADY MACBETH holds the word too.
    const cutShort = [...new Set([...keys.filter(o => root(o) !== root(k)), ...fullForms])].filter(o => !apart(o, k) && abbreviates(k, o) && (!count.has(o) || count.get(o)! * 8 > count.get(k)!))
    if (k.length <= 8 && cutShort.length === 1 && (listedFull.has(cutShort[0]) || /\s\p{L}$/u.test(k) || dotted(k, lines))) {
      if (count.has(cutShort[0])) parent.set(root(k), root(cutShort[0]))
      else printed.set(k, cutShort[0])
    } else if (k.length <= 5 && !k.includes(' ') && !CHORUS.test(k)) {
      const longer = [...new Set([...keys.filter(o => root(o) !== root(k)), ...fullForms])].filter(o => !apart(o, k) && o.length > k.length + 1 && o.split(' ').some(w => w.startsWith(k) && w !== k && w !== `${k}'S`))
      const inHeads = longer.filter(o => count.has(o))
      if (inHeads.length === 1) parent.set(root(k), root(inHeads[0]))
      else if (longer.length === 1 && !lines.some(l => new RegExp(`\\b${k}\\b(?!\\.)`).test(l.text.slice(k.length + 1)))) printed.set(k, longer[0])
    }
  }
  const groups = new Map<string, string[]>()
  for (const k of keys) groups.set(root(k), [...(groups.get(root(k)) ?? []), k])

  const listed = new Cast(front.entries.map(e => ({ name: e.name, aliases: [] })))
  const taken = new Set(keys.map(k => listed.exact(k)).filter(i => i !== undefined))
  const people = [...groups.values()].map(ks => {
    // A listed name that heads its own speeches is not also somebody else's.
    const own = ks.map(k => listed.exact(k)).find(i => i !== undefined)
    const entry = own !== undefined ? { index: own } : ks.map(k => listed.find(k)).find(h => h && !h.guess && !taken.has(h.index))
    const titled = titledForm(ks[0], lines, k => count.has(k) && !ks.includes(k))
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
  let kept = source.paged ? withoutFurniture(source.lines.map(tidyLine), true) : withoutFurniture(withoutPastedPages(source.lines.map(tidyLine)), false)
  // "THE LAMP / by Joan Teller" is not the first thing said.
  const by = kept.slice(0, 12).findIndex((l, i) => i < 5 && byline(l.text) && kept.slice(0, i).every(x => x.text.length < 60 && !/[.,;]$/.test(x.text))), front = findTitle(kept.slice(0, by + 1), true)
  if (by >= 0) kept = kept.slice(by + 1)
  // One person, named once: "ELSIE. You'll have to forgive the smell."
  const heads = kept.slice(0, 12).flatMap(l => { const h = headBeside(l); return h && h.label === h.label.toUpperCase() && !isLetter(h.label) ? [{ l, h }] : [] }), only = heads.length === 1 ? heads[0] : undefined
  if (only) kept = kept.map(l => (l === only.l ? { ...l, text: [only.h.aside, only.h.rest].filter(Boolean).join(' ') } : l))
  const speaker = only ? displayName(only.h.label) : 'Speaker'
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
    : { kind: 'line', speakers: [speaker], segs: splitSegs(p.text), page: p.page })
  return { items, cast: [], ...(by >= 0 && front), lineCount: items.length, share: 1, kept }
}

const sameTitleOnly = (a: string, b: string) => coreName(nameKey(a)) === coreName(nameKey(b))

/** HOBBS in the headings, MR. HOBBS in the directions: the fuller form casts better. */
function titledForm(key: string, lines: TextLine[], taken: (k: string) => boolean): string | undefined {
  const core = coreName(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found = new Map<string, number>()
  const r = new RegExp(`\\b((?:MR|MRS|MS|MISS|DR|SIR|LADY|LORD|CAPTAIN|CAPT|COLONEL|INSPECTOR|SERGEANT|AUNT|UNCLE|FATHER|SISTER)\\.?) ${core}\\b`, 'g')
  for (const l of lines) for (const m of l.text.matchAll(r)) found.set(m[0], (found.get(m[0]) ?? 0) + 1)
  const forms = [...found].sort((a, b) => b[1] - a[1])
  const titles = new Set(forms.map(([f]) => f.replace(/\./g, '').split(' ')[0]))
  // MR SMITH and MRS SMITH are two people, so a bare SMITH stays bare.
  return titles.size === 1 && forms[0][1] >= 2 && !taken(nameKey(forms[0][0])) ? forms[0][0] : undefined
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
    // A list of the scenes at the front is headings one under another. A prologue nobody speaks in has something written under it.
    if (!h || (h.scene && !h.act && foundScene && (headingOf(lines[i + 1].text) || lines[i + 1].text.length < 25))) continue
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
  return lines.length < 400 && has(/^from\s*:/i) >= 2 && has(/^to\s*:/i) >= 2 && has(/^(?:pages?|pp?\.)\s*\d/i) >= 1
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

const HEADED = /^heading/i

function readBody(lines: TextLine[], layout: Layout, span: { from: number; to: number }, kind?: Source['kind']) {
  const { heads, style, names } = layout
  const body = [...heads.keys()].filter(i => i >= span.from && i < span.to)
  const paras = kind === 'docx' || (kind === 'text' && lines.slice(span.from, span.to).filter(l => l.text.length > 160).length > (span.to - span.from) / 250)
  const wrapped = !paras && median(lines.slice(span.from, span.to).map(l => l.text.length)) < 90

  // Horizontal positions, measured per page because scans drift.
  const first = (i: number) => (isBracketed(lines[i + 1]?.text ?? '') && lines[i + 2] && !lines[i + 2].gap && !heads.has(i + 2) ? i + 2 : i + 1)
  const starts = style === 'above' ? body.filter(i => lines[i + 1] && !heads.has(i + 1)).map(first) : body
  const usualX = median(starts.map(i => lines[i].x)), near = new Set(starts.filter(i => Math.abs(lines[i].x - usualX) < 10).map(i => lines[i].page))
  const anchor = pageMedian(lines, starts.filter(i => !near.has(lines[i].page) || Math.abs(lines[i].x - usualX) < 10))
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
  const second = body.map(i => (style === 'above' ? i + 2 : i + 1)).filter(i => i < span.to && !heads.has(i) && !heads.has(i - 1 + (style === 'above' ? 0 : 1)) && !lines[i].gap && !lines[i].italic && !/^[([]/.test(lines[i].text) && !CUE.test(lines[i].text) && !headingOf(lines[i].text)).map(i => rel(lines[i]))
  const hang = second.length > (style === 'beside' ? 0 : 2) && second.filter(d => Math.abs(d - median(second)) <= tol).length > second.length * 0.5 ? median(second) : 0
  const hangs = Math.abs(hang) > tol
  const speechAt = (d: number) => Math.abs(d - hang) <= tol || (!hangs && Math.abs(d) <= tol) || (hangs && style === 'above' && Math.abs(d) <= tol)
  const elsewhere = lines.slice(span.from, span.to).filter((l, k) => !heads.has(k + span.from) && !headingOf(l.text) && !speechAt(rel(l)) && !(style === 'above' && heads.has(k + span.from - 1) && isBracketed(l.text)))
  const indents = wrapped && elsewhere.length >= 2
  const namesUp = names.people.flatMap(p => [p.name, ...p.aliases]).map(n => n.toUpperCase()).filter(n => n.length > 1)
  const underName = new Set<TextLine>()
  /** The next verse of a song: set in just as the one above it. */
  const verseOn = (k: number) => underName.has(lines[k - 1]) && !speechAt(rel(lines[k])) && Math.abs(rel(lines[k]) - rel(lines[k - 1])) <= tol && !lines[k].italic && !/^[([]/.test(lines[k].text) && !headingOf(lines[k].text) && !isEnding(lines[k].text) && !looksLikeDirection(lines[k].text, namesUp)
  if (style === 'above') for (const i of body) for (let k = i + 1; k < span.to && !heads.has(k) && (!lines[k].gap || verseOn(k)); k++) if (!isBracketed(lines[k].text)) underName.add(lines[k])
  const apartLines = elsewhere.filter(l => !underName.has(l)), sung = [...underName].filter(l => !l.italic && !speechAt(rel(l)) && Math.abs(rel(l)) > tol)
  const dirX = median((apartLines.length >= 2 ? apartLines : elsewhere).map(rel))
  /** Songs in italics: slanted from the name on, or all that stands under a name. */
  const song = new Set<TextLine>()
  const lean = (l?: TextLine) => !!l?.italic && !isBracketed(l.text) && !/^[([]/.test(l.text) && !headingOf(l.text)
  /** "(singing)" or "(reading)" between the name and slanted words: the words are still said. */
  const voiced = (t?: string) => !!t && /^[([][^)\]]*\b(?:sing(?:s|ing)?|sung|read(?:s|ing)?|recit(?:es|ing)|join(?:s|ing) in)\b/i.test(t)
  for (const i of body) {
    let k = i + 1
    const own = heads.get(i)!, lead = own.rest || own.aside
    const at = lead ? (voiced(lead) && isBracketed(lead) ? k : undefined) : style === 'above' && voiced(lines[k]?.text) ? (isBracketed(lines[k].text) ? k + 1 : lines[k].italic ? k : undefined) : undefined
    if (at !== undefined && (at === k && !lead || (lean(lines[at]) && !lines[at].gap && !heads.has(at) && !looksLikeDirection(lines[at].text, namesUp)))) {
      for (k = at; k < span.to && !heads.has(k) && (k === at || (lean(lines[k]) && !(lines[k].gap || paras) || lean(lines[k]) && !looksLikeDirection(lines[k].text, namesUp))); k++) song.add(lines[k])
      continue
    }
    const said = heads.get(i)!.rest.replace(/^[(\[][^)\]]*[)\]]\s*/, ''), open = heads.get(i)!.rest ? lines[i].sings !== undefined && lines[i].sings! <= lines[i].text.length - said.length + 1 : style === 'above' && lean(lines[k]) && !lines[k].gap
    if (!open) continue
    if (!heads.get(i)!.rest) { let e = k; while (e < span.to && !heads.has(e) && !lines[e].gap) e++; if (!lean(lines[e - 1])) continue }
    for (let end = 0; k < span.to && !heads.has(k) && lean(lines[k]) && !(lines[k].gap && looksLikeDirection(lines[k].text, namesUp)) && !(paras && looksLikeDirection(lines[k].text, namesUp)); k++) { if (lines[k].gap && ![lines[k - 1].x, lines[k - 1].cells?.[1]?.x].some(x => x !== undefined && Math.abs(lines[k].x - x) <= 3)) break; song.add(lines[k]); end++ }
  }
  // Where indents clearly mark directions, trust them over the wording.
  const sureIndents = indents && (sung.length && !apartLines.length ? 0 : elsewhere.length) > Math.max(6, (span.to - span.from) * 0.03)
  // With no direction set apart anywhere, words set in under a name can only be sung.
  const songX = sung.length && !apartLines.length || sung.length >= 4 && Math.abs(median(sung.map(rel)) - dirX) > tol ? median(sung.map(rel)) : undefined
  const italics = lines.slice(span.from, span.to).some(l => l.italic)
  // If plain print stands apart and directions are in italics, that print is somebody talking.
  const leaning = elsewhere.length > 2 && elsewhere.filter(l => l.italic).length > elsewhere.length * 0.5
  // Paragraphs with no name after a gap: when most of them read as directions, that is what the gap means here.
  const orphans = lines.slice(span.from, span.to).filter((l, k) => l.gap && !heads.has(k + span.from) && !(style === 'above' && heads.has(k + span.from - 1)) && !headingOf(l.text) && !/^[([]/.test(l.text) && k > 0)
  const namesHere = names.people.flatMap(p => [p.name, ...p.aliases]).map(n => n.toUpperCase())
  const slanted = orphans.filter(l => l.italic).length > orphans.length * 0.5 && orphans.length > 3
  const apartMeansDirection = !slanted && body.length > 9 && orphans.length > 3 && orphans.filter(l => looksLikeDirection(l.text, namesHere)).length >= orphans.length * 0.6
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

  const rest = lines.slice(span.from, span.to).filter((l, k) => !heads.has(k + span.from) && !headingOf(l.text))
  const few = (f: (l: TextLine) => unknown) => rest.filter(f).length < Math.max(3, rest.length * 0.08)
  const rareBold = few(l => l.bold && !isBracketed(l.text) && l.text.length > 70), rareCentre = few(l => l.centred && l.text.length > 70)
  const hasScenes = lines.slice(span.from, span.to).some(l => headingOf(l.text)?.scene)
  /** Set in Word's own "Heading 2". Not where the names are set that way. */
  const headed = (l: TextLine) => !namesHeaded && HEADED.test(l.style ?? ''), namesHeaded = body.some(i => HEADED.test(lines[i].style ?? '')) || rest.filter(l => HEADED.test(l.style ?? '')).length > (span.to - span.from) * 0.2
  const plate = (l?: TextLine) => !!l && !l.italic && !!(l.bold || l.centred || headed(l))
  /** A title opens something: a name or a direction comes next. A sign or a telegram read aloud has the rest of the speech after it, a song its next line. */
  const opensNext = (i: number) => { const n = lines[i + 1]; return (heard || !!para) && !(plate(lines[i - 1]) && !heads.has(i - 1)) && !!n && (heads.has(i + 1) || !!n.italic || /^[([]/.test(n.text) || looksLikeDirection(n.text, namesUp)) }
  const titled = (l: TextLine) => ((l.bold && rareBold) || (l.centred && rareCentre) || headed(l)) && (l.gap || paras) && !l.italic && l.text.length < 60 && !isBracketed(l.text) && !/[.,;…—-]$/.test(l.text) && !CUE.test(l.text)
  const spaced = body.filter(i => lines[i].gap).length > body.length * 0.7
  /** Every paragraph has white space above it, so it says nothing. */
  const airy = style === 'above' && body.filter(i => lines[i + 1]?.gap).length > body.length / 2
  let para: Para | undefined, heard = false
  const flush = () => {
    if (!para) return
    const p = para
    para = undefined
    const bracketed = isBracketed(p.text)
    // Nothing said yet but "(fondly)": what follows is still the first thing said, however it reads.
    // Unless the aside was the whole turn, "MO: (He shrugs.)", and what follows stands apart from it or names somebody the way directions do.
    const only = lastLine()?.segs, quiet = !!only?.every(s => s.k === 'dir' && /[\p{L}\d]/u.test(s.t))
    const begun = heard && (!quiet || (p.gap && !airy) || (style === 'beside' && standsAlone(only!.at(-1)!.t, [])) || (p.text !== p.text.toUpperCase() && capsNames.some(n => new RegExp(`(?:^|[^\\p{L}])${n.replace(/[^\p{L}\d ]/gu, '.')}(?![\\p{L}])`, 'u').test(p.text))))
    if (CUE.test(p.text)) return direct(p.text, p.page)
    const outside = p.text.replace(/[([][^)\]]*[)\]]/g, ' ').trim(), judged = /\p{L}/u.test(outside) ? outside : p.text
    const styled = p.style && /direction|action|stage|slug|scene/i.test(p.style) ? true : p.style && /dialog|speech|lyric|parenthetical/i.test(p.style) ? false : undefined
    let dir: boolean
    if (!speaking) dir = true
    else if (styled !== undefined) dir = styled
    // An aside straight under the name belongs to the speech.
    // So does one that stands where second lines stand, with no space above it where new speeches have some.
    else if (bracketed) dir = heard && !(hangs && style === 'beside' && spaced && p.indent === 'speech' && (!p.gap || lines[p.i].page !== lines[p.i - 1]?.page)) && (p.gap || p.indent === 'other' || standsAlone(p.text, capsNames))
    // Print straight under a name is speech, unless it stands exactly where directions stand.
    else if (song.has(lines[p.i]) && !(paras && judged === '')) dir = false
    else if (songX !== undefined && Math.abs(rel(lines[p.i]) - songX) <= tol && !p.italic) dir = false
    else if (indents && p.indent === 'other' && !(slanted && !p.italic)) dir = (heard && !(leaning && !p.italic && !looksLikeDirection(p.text, capsNames))) || Math.abs(rel(lines[p.i]) - dirX) <= tol
    else if (italics && p.italic) dir = true
    else if (!begun) dir = false
    // Where directions are in italics, plain print out at the margin is the speech picking up again.
    else if (indents && hangs && p.indent === 'none' && style === 'beside') dir = !italics || looksLikeDirection(p.text, [...capsNames, ...letterNames])
    else if (p.gap && !sureIndents && apartMeansDirection && !SPOKEN.test(p.text)) dir = true
    else dir = !sureIndents && ((p.gap && screenplay && style === 'above') || ((p.gap || p.soft) && looksLikeDirection(judged, [...capsNames, ...letterNames])))
    if (!dir) { speak(p.text, p.page, !heard); heard = true } else direct(p.text, p.page)
    if (!speaking && !bracketed && !looksLikeDirection(p.text, [...capsNames, ...letterNames]) && !p.italic && items.some(i => i.kind === 'line')) unsure += p.text.length
  }

  for (let i = span.from; i < span.to; i++) {
    const l = lines[i], head = heads.get(i)
    // Straight under a name, "The end." or "Scene two." is what that person says.
    const reply = !head && !!speaking && !heard && !para && !l.gap && !l.centred && !l.bold && l.text !== l.text.toUpperCase()
    const h = head || reply ? undefined : headingOf(l.text)
    // "SCENE" on its own, over the setting: the heading above has already said so.
    if (!head && isSettingHeading(l.text) && /^\W*(?:SCENE|SETTING)\W*$/.test(l.text) && (l.gap || l.centred || l.bold || !wrapped)) { flush(); speaking = undefined; continue }
    if (h && (!para || l.gap || l.centred || l.text === l.text.toUpperCase() || !wrapped || /[.!?…)\]”"’—–-]$/.test(para.text))) {
      flush()
      if (h.act && nameKey(h.act) !== act) { act = nameKey(h.act); items.push({ kind: 'act', text: h.act, page: l.page }) }
      const before = items.findLast(x => x.kind === 'scene' || x.kind === 'act')
      if (h.scene && !(before?.kind === 'scene' && nameKey(before.text) === nameKey(h.scene))) items.push({ kind: 'scene', text: h.scene, page: l.page })
      speaking = undefined
      continue
    }
    if (!head && !reply && speaking && !(para && unclosed(para.text)) && titled(l) && ((headed(l) && !isEnding(l.text) && !isBreak(l.text)) || opensNext(i))) {
      flush()
      items.push({ kind: hasScenes || looksLikeDirection(l.text, namesUp) ? 'dir' : 'scene', text: l.text, page: l.page })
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
    if (!reply && ((isEnding(l.text) && (l.gap || l.centred || /^\W*[\p{Lu}]/u.test(l.text))) || (isBreak(l.text) && (l.gap || l.centred || isBracketed(l.text))))) {
      flush()
      items.push({ kind: 'dir', text: unwrap(l.text.trim()), page: l.page })
      speaking = undefined
      continue
    }
    const d = rel(l)
    const indent: Para['indent'] = speechAt(d) ? 'speech' : hangs && Math.abs(d) <= tol ? 'none' : 'other'
    const turn = para && l.page !== lines[i - 1]?.page
    const open: boolean = !!para && unclosed(para.text)
    // "FX: A DOOR SLAMS UPSTAIRS AND SOMEBODY RUNS / DOWN TO THE HALL.": the cue's own second line.
    const cueOn = wrapped && !!para && CUE.test(para.text) && !l.gap && lines[i - 1].right !== undefined && !CUE.test(l.text) && !/^[([]/.test(l.text) && !roomFor(lines[i - 1], l)
    const breaks = !cueOn && (!para || CUE.test(l.text) || (!wrapped && !open) || (!open && (
      (indent !== para.indent && (indents || hangs) && !(l.italic && para.italic && !l.gap) && !(turn && indent !== 'other' && para.indent !== 'other')) || (italics && !!l.italic !== para.italic && para.indent !== 'speech' ) || (italics && !!l.italic !== para.italic && (l.gap || stopsShort(lines[i - 1], l)))
      || (italics && !!l.italic !== para.italic && (/[.!?…—–)”"’'-]$/.test(para.text) || roomFor(lines[i - 1], l)) && /^\W*\p{Lu}/u.test(l.text))
      || (/^[([]/.test(l.text) && (/[.!?…)\]”"]$/.test(para!.text) || (roomFor(lines[i - 1], l) && standsAlone(l.text, [])))) || isBracketed(para!.text)
      || (!sureIndents && !l.gap && stopsShort(lines[i - 1], l) && looksLikeDirection(l.text, [...capsNames, ...letterNames]))
      || (l.gap && !(turn && !/[.!?:…—”"')\]]$/.test(para!.text))))))
    // An aside on its own line inside a speech, as screenplays print it.
    if (breaks) {
      flush()
      para = { text: l.text, page: l.page, i, indent, italic: !!l.italic, gap: l.gap, soft: paras || stopsShort(lines[i - 1], l), style: l.style }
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
/** "Mrs. Low" and "MRS LOW" are one name. */
const noStops = (t: string) => t.replace(/\b(mr|mrs|ms|dr|st|prof|rev|capt|sgt|det|lt|lieut|insp|supt|cpl|pvt|pte|cmdr|cdr|maj|col|gen|fr|sr|bro)\.(?=\s|$)/gi, '$1')
const mentions = (t: string, names: string[]) => {
  const up = ` ${noStops(t).toUpperCase().replace(/[^\p{L}\d.]+/gu, ' ')} `
  return names.some(n => up.includes(` ${noStops(n).toUpperCase().replace(/[^\p{L}\d.]+/gu, ' ').trim()} `))
}

/** Words people use to each other, which directions hardly ever do. */
const SPOKEN = /[?]|(?:^|[^\p{L}])(?:I|I['’]\p{L}+|you|your|my|me|we|our|us|yes|no|oh)(?![\p{L}])/iu
const OPENERS = /^(?:enters?|exits?|exeunt|re-?enters?|lights?|blackout|pause|silence|beat|music|sounds?|offstage|curtain|at rise|setting|time|a (?:(?:long|short|slight|brief|small) )?(?:pause|beat|silence|knock|bell|crash|scream)|the (?:lights?|curtain|(?:tele)?phone|door|doorbell|stage|sound|music|scene)|we (?:see|hear)|(?:long|short|slight|brief) (?:pause|beat|silence))\b/i
/** "Knocking within" and "Witches vanish". */
const OLD_STYLE = /^(?:[\p{L}'’-]+,? ){1,5}(?:within|above|off|offstage|vanish(?:es)?|enters?|exits?|exeunt|withdraws?|departs?|descends?)\.?$/iu
/** "She crosses to the window." and "The kettle whistles.", but not "She was never there." */
const HAPPENS = /^(?:(?:he|she|it) (?!was\b|has\b|always\b|says\b)(?:\p{L}+ly )?\p{L}+s\b(?!['’])|they (?!are\b|were\b|had\b|have\b|said\b|never\b)\p{L}{3,}\b(?!['’])|(?:a|an|the)(?: [\p{L}-]+){1,4} \p{L}{3,}s[.]?$)/iu
export function looksLikeDirection(text: string, people: string[]): boolean {
  const t = noStops(text.replace(/^[([]/, '').trim()), names = people.map(noStops)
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
  lines.forEach((l, i) => {
    // The two halves of a word broken over a line ("remem-", "ber") aren't words that prove anything.
    const text = l.text.toLowerCase(), broken = /\p{L}[-\u00ad\u00ac]$/u
    const from = i && broken.test(lines[i - 1].text) ? text.replace(/^[\p{L}'’]+/u, '') : text
    for (const w of (broken.test(from) ? from.replace(/[\p{L}'’-]+[-\u00ad\u00ac]$/u, '') : from).match(/[\p{L}'’]+(?:-[\p{L}'’]+)*/gu) ?? []) (w.includes('-') ? hyphened : whole).add(w)
  })
  return { whole, hyphened }
}

/** Joins two printed lines, deciding whether a hyphen at the break belongs to the word. */
function joinPrint(a: string, b: string, v: Vocabulary, verse: boolean): string {
  const m = /([\p{L}'’-]+)([-\u00ad\u00ac])$/u.exec(a), n = /^[\p{Ll}'’]+/u.exec(b)
  if (m && n) {
    if (/^(?:twen|thir|for|fif|six|seven|eigh|nine)ty$/i.test(m[1]) && /^(?:one|two|three|four|five|six|seven|eight|nine)(?!\p{L})/u.test(n[0])) return a + b
    const parted = `${m[1]}-${n[0]}`.toLowerCase(), joined = (m[1] + n[0]).toLowerCase()
    const keep = m[2] === '-' && !v.whole.has(joined) && (v.hyphened.has(parted) || (v.whole.has(m[1].toLowerCase()) && v.whole.has(n[0]) && m[1].length > 2 && n[0].length > 2))
    return a.slice(0, -1) + (keep ? '-' : '') + b
  }
  if (verse) return `${a}\n${b}`
  return joinText(a, b)
}

// ---------- title ----------

/** "by Ann Lee", not "by the time we got there" or "by Tuesday, I hope." */
const byline = (t: string) => BY.test(t) && t.length < 70 && /\b[Bb][Yy](?:[\s:]+\p{Lu}[^!?]*[^.!?,;]|\s*:?)$/u.test(t)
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
