/** Characters as they appear around the app: tiles, posters, and choosing your part. */
import { useMemo, useState, type CSSProperties } from 'react'
import { isLine, partsOf, spoken, type Character, type Play } from '../core/types'
import { gel } from './gels'
import { longest, plural } from './hooks'
import { Btn, Icon, Note, Toggle } from './kit'
import { lipsFor, Mouth } from './mouth'

export const named = (names: string[]) => new Intl.ListFormat('en').format(names)

/** How many lines each character has, most first. Cut ones aren't counted, but someone whose lines are all cut is still in the list. */
export function byLines(play: Play): { c: Character; n: number }[] {
  const n = new Map<string, number>()
  for (const s of play.scenes) for (const i of s.items) if (isLine(i) && spoken(i)) for (const w of i.who) n.set(w, (n.get(w) ?? 0) + (i.cut ? 0 : 1))
  return play.characters.filter(c => n.has(c.id)).map(c => ({ c, n: n.get(c.id)! })).sort((a, b) => b.n - a.n)
}
/** Everyone being played, the biggest part first. */
export const myParts = (play: Play) => byLines(play).filter(r => partsOf(play)?.includes(r.c.id)).map(r => r.c)

export function Tile({ c, open, talk, className = '' }: { c: Character; open?: number; talk?: boolean; className?: string }) {
  const lips = useMemo(() => lipsFor(c), [c.id, c.name, c.brief, c.description, c.look])
  return <span className={`tile ${className}`} style={{ '--gel': gel(c.colour) } as CSSProperties} title={c.name}><Mouth lips={lips} colour={c.colour} open={open} talk={talk} /></span>
}

const OPEN = [.5, .12, .3, .75, .2]
/** The play's poster: its leads, each in their own light, yours the largest. */
export function Poster({ play }: { play: Play }) {
  const cast = useMemo(() => { const all = byLines(play).map(r => r.c), mine = all.filter(c => partsOf(play)?.includes(c.id)); return [...mine.slice(0, 1), ...all.filter(c => !mine.includes(c)), ...mine.slice(1)].slice(0, 5) }, [play])
  return <div className={`cast-poster of${cast.length}`} aria-hidden="true">{cast.map((c, i) => <Tile key={c.id} c={c} open={OPEN[i]} />)}</div>
}

export function Who({ play, warnings, onPick, onDirect }: { play: Play; warnings: string[]; onPick: (ids: string[]) => void; onDirect: () => void }) {
  const rows = useMemo(() => byLines(play), [play])
  const [several, setSeveral] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const tracks = useMemo(() => {
    const m = new Map<string, typeof rows>()
    for (const r of rows) if (r.c.track) m.set(r.c.track, [...(m.get(r.c.track) ?? []), r])
    return [...m].filter(([, r]) => r.length > 1).sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows])
  const lines = play.scenes.flatMap(s => s.items).filter(i => isLine(i) && !i.cut && spoken(i) && i.who.some(w => picked.includes(w))).length
  return (
    <>
      {tracks.length > 0 && !several && (
        <>
          <p className="lead">In this script one actor plays several parts. Pick everything one actor plays, or a single character below.</p>
          <ul className="tracks">
            {tracks.map(([name, r]) => (
              <li key={name}><button type="button" onClick={() => onPick(r.map(x => x.c.id))}>
                <span className="faces">{r.slice(0, 4).map(x => <Tile key={x.c.id} c={x.c} />)}</span>
                <span><b>{name}</b><small>{named(r.filter(x => x.c.name !== name).map(x => x.c.name))}</small></span>
              </button></li>
            ))}
          </ul>
        </>
      )}
      <ul className="who">
        {rows.map(({ c, n }, i) => (
          <li key={c.id}>
            <button type="button" style={{ '--gel': gel(c.colour) } as CSSProperties} {...(several && { 'aria-pressed': picked.includes(c.id) })}
              onClick={() => (several ? setPicked(p => (p.includes(c.id) ? p.filter(x => x !== c.id) : [...p, c.id])) : onPick([c.id]))}>
              <Mouth lips={lipsFor(c)} colour={c.colour} open={OPEN[i % 5]} /><b style={{ '--long': longest(c.name) } as CSSProperties}>{c.name}</b><span>{plural(n, 'line')}</span>
            </button>
          </li>
        ))}
      </ul>
      {!several && <button type="button" className="directing" onClick={onDirect}><Icon name="talk" size={26} /><span><b>I’m directing</b><small>Running times, who’s here tonight, notes for the actors, and a stand-in for anyone who’s away</small></span></button>}
      {rows.length > 1 && <Toggle label="I’m playing more than one" on={several} onChange={on => { setSeveral(on); setPicked([]) }} />}
      {several && <div className="startbar"><Btn kind="main" disabled={!picked.length} onClick={() => onPick(picked)}>{picked.length ? `Play ${named(play.characters.filter(c => picked.includes(c.id)).map(c => c.name))}, ${plural(lines, 'line')}` : 'Pick your parts'}</Btn></div>}
      {!!warnings.length && <Note><b>Worth a look before you learn from it</b><ul>{warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}</ul></Note>}
    </>
  )
}
