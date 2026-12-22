/** How a line looks: plain, reduced to first letters, partly hidden, or marked. */
import { Fragment } from 'react'
import type { Grade } from '../core/grade'
import { fade, initials } from '../core/practice'
import type { Help, Item, Seg } from '../core/types'
import { isLine } from '../core/types'

export function ItemText({ item }: { item: Item }) {
  if (!isLine(item)) return <em className="dir">{item.text}</em>
  return <>{item.segs.map((s, i) => (s.k === 'dir' ? <em className="dir" key={i}>{s.t} </em> : <span key={i}>{s.t} </span>))}</>
}

/** The stretch of a line that says `text`, with the directions that fall inside it. */
export function segsFor(segs: Seg[], text: string): Seg[] {
  const all = segs.map(s => ({ ...s, t: s.t.replace(/\s+/g, ' ').trim() })).filter(s => s.t)
  const whole = all.filter(s => s.k === 'say').map(s => s.t).join(' '), from = whole.indexOf(text), to = from + text.length
  if (from < 0 || !text) return [{ k: 'say', t: text }]
  let at = 0
  return all.flatMap((s): Seg[] => {
    if (s.k === 'dir') return at >= from && (at < to || to === whole.length) ? [s] : []
    const a = Math.max(from, at) - at, b = Math.min(to, at + s.t.length) - at
    at += s.t.length + 1
    return a < b ? [{ k: 'say', t: s.t.slice(a, b).trim() }] : []
  })
}

/** My own line with as much hidden as they asked for. Directions are never hidden: they're part of learning it. */
export function MyWords({ segs, help, level, seed }: { segs: Seg[]; help: Help; level?: number; seed: string }) {
  let said = 0
  return <>{segs.map((s, i) => <Fragment key={i}>{i > 0 && ' '}{s.k === 'dir' ? <em className="dir">{s.t}</em> : <Said text={s.t} help={help} level={level} seed={seed + (said || '')} more={said++ > 0} />}</Fragment>)}</>
}
/** `more`: words after a direction, when the first stretch has already said whose line it is. */
function Said({ text, help, level, seed, more }: { text: string; help: Help; level?: number; seed: string; more: boolean }) {
  if (level === undefined ? help === 'hidden' : level >= 1) return <span className="blank">{more ? '…' : 'Your line'}</span>
  if (level !== undefined) return <>{fade(text, level, seed).map((p, i) => (p.hidden ? <span key={i} className="gone" role="img" aria-label="hidden word">{p.t}</span> : p.t))}</>
  return help === 'full' ? <>{text}</> : <span className="initials">{initials(text)}</span>
}

/** Below this they said something else altogether, and marking it word by word only makes a mess. */
const HOPELESS = 40
export const hopeless = (g: Grade) => g.score < HOPELESS

export function Marked({ grade }: { grade: Grade }) {
  if (hopeless(grade)) return <>{grade.words.map(w => w.t + (w.glue ? '' : ' ')).join('').trim()}<span className="yousaid"><b>What you said</b> {grade.said ? `“${grade.said}”` : 'Nothing I could make out.'}</span></>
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
