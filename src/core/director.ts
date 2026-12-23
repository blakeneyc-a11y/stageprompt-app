/** What a director works out from a script: how long it runs, who a section needs, how big each part is, and who gets which note. */
import { asStaged, countWords } from './practice'
import { isLine, spoken, type DirectorNote, type Item, type LineItem, type Play, type Scene, type Settings } from './types'

// ---- time ----

/** Words a second, spoken at an ordinary playing speed. */
const PACE = 2.6
/** Between one person finishing and the next starting. */
const BEAT = .5
/** Spoken alongside a line, "(Sitting)" barely holds it up. */
const ASIDE = .5
const PAUSE = /^\W*(?:(?:an?|another|the|then|they|there is)\s+)*((?:very\s+)?long\s+)?(?:(?:short|brief|slight)\s+)?(?:beat|pause|silence|pauses)\W*$/i
const silence = (t: string) => { const m = PAUSE.exec(t); return m ? (m[1] ? 4 : 2) : 0 }

/** Seconds on stage. Settings are only for how long it takes the app to read it, when its voices are set faster or slower. */
export function runningTime(items: Item[], settings?: Pick<Settings, 'speed'>): number {
  const pace = PACE * (settings?.speed || 1)
  let total = 0, last: string | undefined
  for (const i of items) {
    if (i.cut) continue
    if (!isLine(i)) { if (i.text.trim()) total += silence(i.text) || Math.min(8, 1.5 + countWords(i.text) * .15); continue }
    const who = i.who.join()
    if (last !== undefined && last !== who) total += BEAT
    last = who
    for (const s of i.segs) total += s.k === 'say' ? countWords(s.t) / pace : silence(s.t) || ASIDE
  }
  return total
}

/** "4 min", "under a minute", "1 h 52 min". */
export function clock(seconds: number): string {
  if (!(seconds >= 60)) return 'under a minute'
  const m = Math.round(seconds / 60), h = Math.floor(m / 60)
  return [h && `${h} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(' ')
}

// ---- who ----

/** Character ids with a line in the section, in the order they first speak. */
export const whoIsIn = (scene: Scene): string[] => [...new Set(scene.items.filter(isLine).filter(l => !l.cut).flatMap(l => l.who))]

/** Someone who turns up to rehearsal. Characters sharing a track are one of these. */
export type Person = { key: string; name: string; /** Character ids. */ ids: string[] }
export function people(play: Play): Person[] {
  const speaking = new Set(play.scenes.flatMap(s => s.items).filter(isLine).flatMap(l => l.who))
  const out = new Map<string, Person>()
  for (const c of play.characters) {
    if (!speaking.has(c.id)) continue
    const key = c.track ? `track:${c.track}` : c.id, had = out.get(key)
    // "Actor Four" says less than "The Postman" until they have more than one part.
    if (had) { had.name = c.track!; had.ids.push(c.id) } else out.set(key, { key, name: c.name, ids: [c.id] })
  }
  return [...out.values()]
}
const has = (p: Pick<Person, 'ids'>, ids: Iterable<string>) => { for (const id of ids) if (p.ids.includes(id)) return true; return false }

/** Who is needed for what. */
export type CastRow = { scene: Scene; people: Person[] }
export function castGrid(play: Play): CastRow[] {
  const all = people(play)
  return asStaged(play).scenes.map(scene => { const ids = whoIsIn(scene); return { scene, people: all.filter(p => has(p, ids)) } })
}

export type Runnable = { scene: Scene; present: Person[]; missing: Person[]; /** Lines someone else has to read. */ lines: number }
export type Tonight = { /** Everyone's here. */ all: Runnable[]; /** One or two away. */ some: Runnable[]; /** Not tonight. */ not: Runnable[] }
/** What can be run with the characters whose actors are here. Sections nobody speaks in are left out. */
export function rehearsable(play: Play, here: Set<string>): Tonight {
  const out: Tonight = { all: [], some: [], not: [] }
  for (const { scene, people } of castGrid(play)) {
    if (!people.length) continue
    const present = people.filter(p => has(p, here)), missing = people.filter(p => !present.includes(p))
    const lines = scene.items.filter(isLine).filter(l => spoken(l) && missing.some(p => has(p, l.who)) && !present.some(p => has(p, l.who))).length
    out[!missing.length ? 'all' : present.length && missing.length <= 2 ? 'some' : 'not'].push({ scene, present, missing, lines })
  }
  out.some.sort((a, b) => a.missing.length - b.missing.length || a.lines - b.lines)
  out.not.sort((a, b) => Number(!a.present.length) - Number(!b.present.length))
  return out
}

export type PartSize = { person: Person; lines: number; words: number; /** Speaking, not waiting. */ seconds: number; sections: number; longest?: { scene: Scene; line: LineItem; words: number } }
/** Everyone's part, the biggest first. */
export function partSizes(play: Play): PartSize[] {
  const staged = asStaged(play)
  return people(staged).map(person => {
    const out: PartSize = { person, lines: 0, words: 0, seconds: 0, sections: 0 }
    for (const scene of staged.scenes) {
      const lines = scene.items.filter(isLine).filter(l => has(person, l.who))
      if (lines.length) out.sections++
      for (const line of lines) {
        const words = countWords(spoken(line))
        if (!words) continue
        out.lines++
        out.words += words
        if (words > (out.longest?.words ?? 0)) out.longest = { scene, line, words }
      }
    }
    return { ...out, seconds: out.words / PACE }
  }).sort((a, b) => b.words - a.words)
}

/** A section by name, with its act where another has the same name. */
export const called = (play: Play, scene: Scene): string => (scene.act && play.scenes.some(s => s.id !== scene.id && s.title === scene.title) ? `${scene.act}, ${scene.title}` : scene.title)

// ---- notes ----

/** A note with the place it points at. A note whose line has gone belongs to its section, and then to the whole play. */
export type Placed = { note: DirectorNote; scene?: Scene; item?: Item }
/** Every note in the order of the script: whole play first, then each section's own before those on its lines. */
export function placeNotes(play: Play): Placed[] {
  const lines = new Map<string, { scene: Scene; item: Item; at: number }>()
  play.scenes.forEach((scene, s) => scene.items.forEach((item, i) => lines.set(item.id, { scene, item, at: s * 1e6 + i + 1 })))
  return (play.notes ?? []).map(note => {
    const line = note.item ? lines.get(note.item) : undefined
    const s = play.scenes.findIndex(x => x.id === note.scene)
    return { placed: { note, scene: line?.scene ?? play.scenes[s], item: line?.item }, at: line?.at ?? (s < 0 ? -1 : s * 1e6) }
  }).sort((a, b) => a.at - b.at || a.placed.note.at - b.placed.note.at).map(x => x.placed)
}

/** A note with no names on it is for the whole cast, unless it's about lights and sound: that one is for whoever runs them. */
export const isFor = (n: DirectorNote, ids: string[]) => (n.who?.length ? n.who.some(w => ids.includes(w)) : n.kind !== 'tech')

/** What may be passed on: open notes, never the private ones. With ids, the ones for whoever plays them. */
export const notesFor = (play: Play, ids?: string[]): Placed[] => placeNotes(play).filter(({ note: n }) => !n.done && !n.private && (!ids || isFor(n, ids)))
/** Lights and sound notes with nobody's name on them. */
export const crewNotes = (play: Play): Placed[] => notesFor(play).filter(({ note: n }) => n.kind === 'tech' && !n.who?.length)

/** Enough of a line to find it by. */
export function firstWords(item: Item, n = 6): string {
  const words = ((isLine(item) && spoken(item)) || (isLine(item) ? item.segs.map(s => s.t).join(' ') : item.text)).trim().split(/\s+/)
  return words.length > n + 1 ? `${words.slice(0, n).join(' ').replace(/[\s.,;:!?…—–-]+$/, '')}…` : words.join(' ')
}

/** One actor's notes, or the crew's, as a message. Empty when there are none. */
export function notesText(play: Play, person: Pick<Person, 'name' | 'ids'> | 'crew'): string {
  const list = person === 'crew' ? crewNotes(play) : notesFor(play, person.ids)
  if (!list.length) return ''
  const out = [person === 'crew' ? `Lights and sound notes for ${play.title}` : `Notes for ${person.name}, ${play.title}`]
  let under: string | undefined
  for (const { note, scene, item } of list) {
    const head = scene ? called(play, scene) : 'The whole play'
    if (head !== under) out.push('', under = head)
    const where = item && [item.page && `Page ${item.page}`, `“${firstWords(item)}”`].filter(Boolean).join(', ')
    out.push(`• ${where ? `${where}: ` : ''}${note.text.trim()}${person !== 'crew' && !note.who?.length ? ' (for everyone)' : ''}`)
  }
  return out.join('\n')
}

/** Adds the note, or puts it in place of the one with the same id. */
export function saveNote(play: Play, note: DirectorNote): Play {
  const { who, private: hidden, done, ...rest } = note
  const old = play.notes ?? [], fresh = play.received && !old.some(x => x.id === note.id)
  const n: DirectorNote = { ...rest, changedAt: Date.now(), ...(fresh && { own: true }), text: note.text.trim(), ...(who?.length && { who }), ...(hidden && { private: true }), ...(done && { done: true }) }
  return { ...play, ...(play.binned?.includes(n.id) && { binned: play.binned.filter(x => x !== n.id) }), notes: old.some(x => x.id === n.id) ? old.map(x => (x.id === n.id ? n : x)) : [...old, n] }
}
export const removeNote = (play: Play, id: string): Play => ({ ...play, notes: (play.notes ?? []).filter(n => n.id !== id), binned: [...(play.binned ?? []), id].slice(-1000) })

/** Takes a line out of this production, or puts it back. */
export const setCut = (play: Play, itemId: string, cut: boolean): Play => ({
  ...play, scenes: play.scenes.map(s => (s.items.some(i => i.id === itemId) ? { ...s, items: s.items.map((i): Item => (i.id === itemId ? { ...i, cut: cut || undefined } : i)) } : s)),
})
