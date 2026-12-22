/** How a line looks: plain, reduced to first letters, partly hidden, or marked. */
import type { Grade } from '../core/grade'
import { fade, initials } from '../core/practice'
import type { Help, Item } from '../core/types'
import { isLine } from '../core/types'

export function ItemText({ item }: { item: Item }) {
  if (!isLine(item)) return <em className="dir">{item.text}</em>
  return <>{item.segs.map((s, i) => (s.k === 'dir' ? <em className="dir" key={i}>{s.t} </em> : <span key={i}>{s.t} </span>))}</>
}

export function MyWords({ text, help, level, seed }: { text: string; help: Help; level?: number; seed: string }) {
  if (level !== undefined) {
    if (level >= 1) return <Blank />
    return <>{fade(text, level, seed).map((p, i) => (p.hidden ? <span key={i} className="gone" role="img" aria-label="hidden word">{p.t}</span> : p.t))}</>
  }
  if (help === 'full') return <>{text}</>
  if (help === 'initials') return <span className="initials">{initials(text)}</span>
  return <Blank />
}
const Blank = () => <span className="blank">Your line</span>

export function Marked({ grade }: { grade: Grade }) {
  const extra = (at: number) => grade.extras.filter(e => e.at === at && !e.restart).map((e, i) => <span className="w extra" key={`x${at}${i}`}><span>{e.said}</span><small>added</small></span>)
  return (
    <span className="marked">
      {grade.words.map((w, i) => (
        <span key={i}>
          {extra(i)}
          {w.s === 'ok' ? <span className="w">{w.t}</span> : (
            <span className={`w ${w.s}`}><span>{w.t}</span><small>{w.s === 'missed' ? 'left out' : `“${w.said}”`}</small></span>
          )}
          {w.glue ? '' : ' '}
        </span>
      ))}
      {extra(grade.words.length)}
    </span>
  )
}
export const verdictWords = (score: number) => (score >= 100 ? 'Word perfect' : score >= 90 ? 'Nearly there' : score >= 70 ? 'Shaky' : 'Needs work')
