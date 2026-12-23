/** Where they stopped in a run, kept on this device so leaving part-way doesn't lose the place. */
import { myLines } from '../core/practice'
import { isLine, isMine, spoken, type LineItem, type Mode, type Play, type Scene } from '../core/types'
import { buildSteps, type View } from '../stage/session'
import type { Booking } from './theatre'

/** Lines are kept by id and looked up again, because the script may have been edited since. */
type Place = { line: string; at: number; step?: number; ids?: string[]; when: number }
const KEY = 'offbook.places'
type All = Record<string, Record<string, Place>>
const all = (): All => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {} } catch { return {} } }
const write = (a: All) => { try { localStorage.setItem(KEY, JSON.stringify(a)) } catch { /* only a convenience */ } }

/** One place for each way of rehearsing a section, and one for each speech being built. */
export const sectionKey = (scene: Scene, mode: Mode) => `${scene.id}|${mode}`
export const speechKey = (line: LineItem) => `${line.id}|build`

export function forget(playId: string, key?: string) {
  const a = all()
  if (key) delete a[playId]?.[key]; else delete a[playId]
  write(a)
}

/** Called as a run goes along, so a phone that closes the app keeps the place too. */
export function keepPlace(b: Booking, v: View) {
  if (!b.place) return
  if (v.phase === 'finished') return forget(b.play.id, b.place)
  const step = v.step?.at ?? 0
  if (b.lines ? !v.at && step < 2 : v.at < 3) return // barely begun, so starting again costs nothing
  let ids: string[] | undefined, line: string | undefined
  if (b.lines) {
    const queue = b.lines.map(l => l.line.id), done = queue.slice(0, v.at), left = queue.slice(v.at)
    // The ones missed so far were due to come round again.
    const latest = new Map(v.results.map(r => [r.line.id, r]))
    const missed = b.mode === 'cues' ? [...latest.values()].filter(r => r.prompted || r.grade.score < 95).map(r => r.line.id).filter(id => done.includes(id) && !left.includes(id)) : []
    ids = [...queue, ...missed]
    line = ids[Math.min(v.at, queue.length)]
  } else line = b.scene.items[v.at]?.id
  if (!line) return
  const a = all()
  a[b.play.id] = { ...a[b.play.id], [b.place]: { line, at: Math.min(v.at, b.lines?.length ?? v.at), ...(step && { step }), ...(ids && { ids }), when: Date.now() } }
  write(a)
}

export type Found = { from: number; step?: number; lines?: { scene: Scene; line: LineItem }[]; /** How the line starts. */ words: string; left: number; when: number }

/** The place kept under `key`, if its line is still in the script. `play` must be the staged one. */
export function findPlace(play: Play, scene: Scene, key: string): Found | undefined {
  try {
    const p = all()[play.id]?.[key]
    if (!p) return
    if (p.ids) {
      const mine = new Map(myLines(scene, play.me).map(l => [l.id, l])), rows = p.ids.map(id => mine.get(id))
      const line = rows[p.at]
      if (!line || line.id !== p.line) return
      const lines = rows.filter(l => !!l).map(l => ({ scene, line: l })), from = rows.slice(0, p.at).filter(Boolean).length
      return { from, step: p.step && p.step < buildSteps(spoken(line)).length ? p.step : undefined, lines, words: start(spoken(line)), left: lines.length - from, when: p.when }
    }
    let from = scene.items.findIndex(i => i.id === p.line)
    if (from < 0) return
    // My own line needs its cue, so go back to what comes before it.
    if (!key.endsWith('|listen')) for (let i = from; i >= 0; i--) { const x = scene.items[i]; if (isLine(x) && spoken(x) && !isMine(x, play.me)) { from = i; break } }
    if (!from) return
    const x = scene.items[from]
    return { from, words: start(isLine(x) ? spoken(x) : x.text), left: scene.items.length - from, when: p.when }
  } catch { return } // something else wrote there
}
const start = (text: string) => { const w = text.split(/\s+/); return w.length > 6 ? `${w.slice(0, 5).join(' ').replace(/[\s,;:.–—-]+$/, '')}…` : text }
