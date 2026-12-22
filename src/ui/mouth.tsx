/** The app's emblem and its cast: a mouth for every part, which moves when that part speaks. */
import { useEffect, useRef, type CSSProperties } from 'react'
import type { VoiceBrief } from '../core/types'
import { lipOf } from './gels'

/** What makes one mouth differ from the next. All 0 to 1 except `gap`, which counts teeth missing. */
export type Lips = { wide: number; full: number; bow: number; tilt: number; tache?: boolean; fangs?: boolean; gap?: boolean }
export const EMBLEM: Lips = { wide: .55, full: .75, bow: .7, tilt: .5 }

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const f = (n: number) => n.toFixed(1)

/** Outlines in a 100 by 90 box, for a mouth `open` from 0 (shut) to 1. Speaking rounds it as well as opening it. */
export function shape(l: Lips, open: number) {
  const half = mix(33, 45, l.wide) * (1 - open * .16), L = 50 - half, R = 50 + half
  const y = 42 - open * 4, skew = (l.tilt - .5) * 7
  const thick = mix(8, 15, l.full), dip = mix(1, 6.5, l.bow)
  const gapUp = open * 14, gapDown = 1.4 + open * 31
  const top = y - gapUp - thick, low = y + gapDown + thick * 1.35
  const yl = y + skew, yr = y - skew
  const outer = `M${f(L)} ${f(yl)}C${f(L + half * .28)} ${f(top + 5)} ${f(50 - half * .42)} ${f(top - dip * .6)} ${f(50 - half * .2)} ${f(top - dip * .4)}Q${f(50 - 3)} ${f(top)} 50 ${f(top + dip)}Q${f(50 + 3)} ${f(top)} ${f(50 + half * .2)} ${f(top - dip * .4)}C${f(50 + half * .42)} ${f(top - dip * .6)} ${f(R - half * .28)} ${f(top + 5)} ${f(R)} ${f(yr)}C${f(R - half * .16)} ${f(mix(yr, low, .72))} ${f(50 + half * .5)} ${f(low)} 50 ${f(low)}C${f(50 - half * .5)} ${f(low)} ${f(L + half * .16)} ${f(mix(yl, low, .72))} ${f(L)} ${f(yl)}Z`
  const il = L + half * .15, ir = R - half * .15
  const inTop = y - gapUp, inLow = y + gapDown
  const inner = `M${f(il)} ${f(yl)}C${f(il + half * .3)} ${f(inTop + 1)} ${f(50 - half * .24)} ${f(inTop - .6)} 50 ${f(inTop + dip * .35)}C${f(50 + half * .24)} ${f(inTop - .6)} ${f(ir - half * .3)} ${f(inTop + 1)} ${f(ir)} ${f(yr)}C${f(ir - half * .14)} ${f(mix(yr, inLow, .8))} ${f(50 + half * .44)} ${f(inLow)} 50 ${f(inLow)}C${f(50 - half * .44)} ${f(inLow)} ${f(il + half * .14)} ${f(mix(yl, inLow, .8))} ${f(il)} ${f(yl)}Z`
  const bite = inTop + 3 + open * 9
  const teeth = `M${f(il - 2)} ${f(inTop - 6)}H${f(ir + 2)}V${f(bite - 2)}Q50 ${f(bite + 3.5)} ${f(il - 2)} ${f(bite - 2)}Z`
  const fang = (x: number) => `M${f(x - 4.6)} ${f(bite - 4)}Q${f(x - 1.5)} ${f(bite + 6)} ${f(x)} ${f(bite + 11 + open * 8)}Q${f(x + 1.5)} ${f(bite + 6)} ${f(x + 4.6)} ${f(bite - 4)}Z`
  return {
    outer, inner, teeth, fangs: fang(50 - half * .36) + fang(50 + half * .36),
    gap: `M${f(53)} ${f(inTop - 4)}h7v${f(10 + open * 14)}h-7Z`,
    tongue: { cx: 50, cy: f(inLow + 5 - open * 3), rx: f(half * .5), ry: f(open * 14) },
    shine: `M${f(50 - half * .34)} ${f(low - thick * .62)}Q50 ${f(low - thick * .3)} ${f(50 + half * .1)} ${f(low - thick * .42)}`,
    tache: `M50 ${f(top + 1)}C${f(50 - half * .22)} ${f(top - 13)} ${f(50 - half * .7)} ${f(top - 9)} ${f(L - 5)} ${f(top + 2)}C${f(L - 1)} ${f(top + 11)} ${f(L + half * .42)} ${f(top + 12)} 50 ${f(top + 5)}C${f(R - half * .42)} ${f(top + 12)} ${f(R + 1)} ${f(top + 11)} ${f(R + 5)} ${f(top + 2)}C${f(50 + half * .7)} ${f(top - 9)} ${f(50 + half * .22)} ${f(top - 13)} 50 ${f(top + 1)}Z`,
  }
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0 }

/** A mouth for a character, steady for as long as they keep their name. */
export function lipsFor(c: { id: string; name: string; description?: string; brief: VoiceBrief }): Lips {
  const h = hash(c.id + c.name), pick = (n: number) => ((h >>> (n * 5)) & 31) / 31
  const { gender, age } = c.brief, man = gender === 'male'
  return {
    wide: age === 'child' ? pick(0) * .25 : .2 + pick(0) * .8,
    full: man ? pick(1) * .35 : age === 'old' ? pick(1) * .45 : .5 + pick(1) * .5,
    bow: man ? pick(2) * .5 : .35 + pick(2) * .65,
    tilt: pick(3),
    ...(man && age !== 'child' && (age === 'old' || pick(4) > .62) && { tache: true }),
    ...(age === 'child' && { gap: true }),
    ...(/\bvampire\b(?!-)/i.test(c.description ?? '') && !/hunt/i.test(c.description ?? '') && { fangs: true, tache: false }),
  }
}

type Props = {
  lips?: Lips; colour?: number
  open?: number
  /** Moving its lips: true for speech with no meter on it, or a source that reports how loud it is, 0 to 1. */
  talk?: boolean | ((f: (level: number) => void) => () => void)
  className?: string; style?: CSSProperties
}
export function Mouth({ lips = EMBLEM, colour, open = .32, talk, className = '', style }: Props) {
  const ref = useRef<SVGSVGElement>(null)
  const id = useRef(`m${Math.random().toString(36).slice(2, 9)}`).current
  const s = shape(lips, open)
  useEffect(() => {
    const svg = ref.current
    if (!talk || !svg || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let level = 0, now = open, frame = 0, last = 0, aim = .4, change = 0
    const off = typeof talk === 'function' ? talk(n => { level = n }) : undefined
    const set = (name: string, a: Record<string, string | number>) => svg.querySelectorAll(`[data-p=${name}]`).forEach(e => { for (const k in a) e.setAttribute(k, String(a[k])) })
    const tick = (t: number) => {
      frame = requestAnimationFrame(tick)
      if (t - last < 32) return // thirty times a second is plenty, and kinder to a phone
      last = t
      // Syllables come at about six a second, with a longer close now and then.
      if (!off && t > change) { aim = Math.random() < .2 ? .04 : .2 + Math.random() * .7; change = t + 70 + Math.random() * 130 }
      now += ((off ? Math.min(1, .06 + level * 1.15) : aim) - now) * .45
      const n = shape(lips, now)
      set('outer', { d: n.outer }); set('inner', { d: n.inner }); set('teeth', { d: n.teeth }); set('tongue', n.tongue); set('shine', { d: n.shine })
      if (lips.fangs) set('fangs', { d: n.fangs })
      if (lips.gap) set('gap', { d: n.gap })
      if (lips.tache) set('tache', { d: n.tache })
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame); off?.() }
  }, [talk, lips, open])
  return (
    <svg ref={ref} className={`mouth ${className}`} style={{ '--lip': lipOf(colour), ...style } as CSSProperties} viewBox="0 0 100 90" aria-hidden="true">
      <clipPath id={id}><path data-p="inner" d={s.inner} /></clipPath>
      <path data-p="outer" d={s.outer} fill="var(--lip)" />
      <path data-p="inner" d={s.inner} fill="#2a0a1c" />
      <g clipPath={`url(#${id})`}>
        <ellipse data-p="tongue" {...s.tongue} fill="#ff8fa0" />
        <path data-p="teeth" d={s.teeth} fill="#fff" />
        {lips.gap && <path data-p="gap" d={s.gap} fill="#2a0a1c" />}
      </g>
      {lips.fangs && <path data-p="fangs" d={s.fangs} fill="#fff" />}
      {lips.tache && <path data-p="tache" d={s.tache} fill="#2a1026" />}
      <path data-p="shine" d={s.shine} fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  )
}
