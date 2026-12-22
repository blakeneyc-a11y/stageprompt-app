/** The app's emblem and its cast: a mouth for every part, which moves when that part speaks. */
import { useEffect, useRef, type CSSProperties } from 'react'
import type { Look, VoiceBrief } from '../core/types'
import { lipOf } from './gels'

/** What makes one mouth differ from the next. Numbers run 0 to 1. */
export type Lips = { wide: number; full: number; bow: number; tilt: number; small?: boolean; hair?: Look['hair']; teeth?: Look['teeth'] }
export const EMBLEM: Lips = { wide: .55, full: .75, bow: .7, tilt: .5 }

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const f = (n: number) => n.toFixed(1)

/** Outlines in a 100 by 90 box, for a mouth `open` from 0 (shut) to 1. Speaking rounds it as well as opening it. */
export function shape(l: Lips, open: number) {
  const k = l.small ? .8 : 1
  const half = mix(33, 45, l.wide) * (l.small ? .74 : 1) * (1 - open * .16), L = 50 - half, R = 50 + half
  const y = 42 - open * 4, skew = (l.tilt - .5) * 7
  const thick = mix(8, 15, l.full) * k, dip = mix(1, 6.5, l.bow)
  const gapUp = open * 14 * k, gapDown = 1.4 + open * 31 * k
  const top = y - gapUp - thick, low = y + gapDown + thick * 1.35
  const yl = y + skew, yr = y - skew
  const outer = `M${f(L)} ${f(yl)}C${f(L + half * .28)} ${f(top + 5)} ${f(50 - half * .42)} ${f(top - dip * .6)} ${f(50 - half * .2)} ${f(top - dip * .4)}Q${f(50 - 3)} ${f(top)} 50 ${f(top + dip)}Q${f(50 + 3)} ${f(top)} ${f(50 + half * .2)} ${f(top - dip * .4)}C${f(50 + half * .42)} ${f(top - dip * .6)} ${f(R - half * .28)} ${f(top + 5)} ${f(R)} ${f(yr)}C${f(R - half * .16)} ${f(mix(yr, low, .72))} ${f(50 + half * .5)} ${f(low)} 50 ${f(low)}C${f(50 - half * .5)} ${f(low)} ${f(L + half * .16)} ${f(mix(yl, low, .72))} ${f(L)} ${f(yl)}Z`
  const il = L + half * .15, ir = R - half * .15
  const inTop = y - gapUp, inLow = y + gapDown
  const inner = `M${f(il)} ${f(yl)}C${f(il + half * .3)} ${f(inTop + 1)} ${f(50 - half * .24)} ${f(inTop - .6)} 50 ${f(inTop + dip * .35)}C${f(50 + half * .24)} ${f(inTop - .6)} ${f(ir - half * .3)} ${f(inTop + 1)} ${f(ir)} ${f(yr)}C${f(ir - half * .14)} ${f(mix(yr, inLow, .8))} ${f(50 + half * .44)} ${f(inLow)} 50 ${f(inLow)}C${f(50 - half * .44)} ${f(inLow)} ${f(il + half * .14)} ${f(mix(yl, inLow, .8))} ${f(il)} ${f(yl)}Z`
  const bite = inTop + 3 + open * 9
  const teeth = `M${f(il - 2)} ${f(inTop - 6)}H${f(ir + 2)}V${f(bite - 2)}Q50 ${f(bite + 3.5)} ${f(il - 2)} ${f(bite - 2)}Z`
  const fang = (x: number) => `M${f(x - 4.6)} ${f(bite - 4)}Q${f(x - 1.5)} ${f(bite + 6)} ${f(x)} ${f(bite + 11 + open * 8)}Q${f(x + 1.5)} ${f(bite + 6)} ${f(x + 4.6)} ${f(bite - 4)}Z`
  // Hair on the chin hangs from the lower lip, so it drops with the jaw.
  const chin = low + 4, tip = chin + 29, gw = Math.max(half * .56, 15)
  const goatee = `M${f(50 - gw)} ${f(chin - 6)}Q50 ${f(chin + 9)} ${f(50 + gw)} ${f(chin - 6)}C${f(50 + gw * 1.12)} ${f(chin + 12)} ${f(50 + gw * .36)} ${f(chin + 13)} ${f(50 + gw * .1)} ${f(tip)}C${f(50 - gw * .3)} ${f(chin + 20)} ${f(50 - gw * 1.14)} ${f(chin + 16)} ${f(50 - gw)} ${f(chin - 6)}Z`
  // A beard is one shape with a hole in it: sideburns, moustache and jaw, with a rim of their colour round the lower lip.
  const bl = L - 9, br = R + 9, jaw = low + 29, burn = top - 15
  const beard = `M50 ${f(top + 1)}C${f(50 - half * .2)} ${f(top - 12)} ${f(50 - half * .6)} ${f(top - 9)} ${f(L + half * .1)} ${f(top - 1)}Q${f(L - 5)} ${f(top - 3)} ${f(bl - 2)} ${f(burn)}C${f(bl - 5)} ${f(mix(y, low, .7))} ${f(50 - half * .72)} ${f(low + 24)} 50 ${f(jaw)}C${f(50 + half * .72)} ${f(low + 24)} ${f(br + 5)} ${f(mix(y, low, .7))} ${f(br + 2)} ${f(burn)}Q${f(R + 5)} ${f(top - 3)} ${f(R - half * .1)} ${f(top - 1)}C${f(50 + half * .6)} ${f(top - 9)} ${f(50 + half * .2)} ${f(top - 12)} 50 ${f(top + 1)}Z`
    + `M50 ${f(top + 5)}C${f(L + half * .42)} ${f(top + 12)} ${f(L - 2)} ${f(top + 9)} ${f(L - 3)} ${f(y)}C${f(L + half * .1)} ${f(mix(y, low, .8))} ${f(50 - half * .5)} ${f(low + 4.5)} 50 ${f(low + 4.5)}C${f(50 + half * .5)} ${f(low + 4.5)} ${f(R - half * .1)} ${f(mix(y, low, .8))} ${f(R + 3)} ${f(y)}C${f(R + 2)} ${f(top + 9)} ${f(R - half * .42)} ${f(top + 12)} 50 ${f(top + 5)}Z`
  return {
    outer, inner, teeth, goatee, beard, fangs: fang(50 - half * .36) + fang(50 + half * .36),
    gap: `M${f(53)} ${f(inTop - 4)}h7v${f(10 + open * 14)}h-7Z`,
    tongue: { cx: '50', cy: f(inLow + 5 - open * 3), rx: f(half * .5), ry: f(open * 14) },
    shine: `M${f(50 - half * .34)} ${f(low - thick * .62)}Q50 ${f(low - thick * .3)} ${f(50 + half * .1)} ${f(low - thick * .42)}`,
    gold: `M52 ${f(inTop - 6)}h9V${f(bite + 2 + open * 2)}q0 2 -2 2h-5q-2 0 -2 -2Z`,
    moustache: `M50 ${f(top + 1)}C${f(50 - half * .22)} ${f(top - 13)} ${f(50 - half * .7)} ${f(top - 9)} ${f(L - 5)} ${f(top + 2)}C${f(L - 1)} ${f(top + 11)} ${f(L + half * .42)} ${f(top + 12)} 50 ${f(top + 5)}C${f(R - half * .42)} ${f(top + 12)} ${f(R + 1)} ${f(top + 11)} ${f(R + 5)} ${f(top + 2)}C${f(50 + half * .7)} ${f(top - 9)} ${f(50 + half * .22)} ${f(top - 13)} 50 ${f(top + 1)}Z`,
  }
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0 }

type Drawn = { id: string; name: string; description?: string; brief: VoiceBrief; look?: Partial<Look> }
/** Five numbers from 0 to 1, steady for as long as a character keeps their name. */
const picks = (c: Drawn) => { const h = hash(c.id + c.name); return [0, 1, 2, 3, 4].map(n => ((h >>> (n * 5)) & 31) / 31) }

/** How a character is drawn: what was chosen for them, and for the rest what the script says about them. */
export function lookOf(c: Drawn): Look {
  const { gender, age } = c.brief, about = c.description ?? '', set = c.look ?? {}
  const mouth = set.mouth ?? (age === 'child' ? 'child' : gender === 'male' ? 'male' : 'female')
  const teeth = set.teeth ?? (/\bvampire\b(?!-)/i.test(about) && !/hunt/i.test(about) ? 'fangs' : age === 'child' && mouth === 'child' ? 'gap' : 'even')
  // A vampire is clean-shaven, and a moustache nobody asked for goes when the mouth is no longer a man's.
  const tache = mouth === 'male' && gender === 'male' && age !== 'child' && teeth !== 'fangs' && (age === 'old' || picks(c)[4] > .62)
  return { mouth, teeth, hair: set.hair ?? (tache ? 'moustache' : 'none') }
}

/** Their mouth. One picked by hand is a clear example of its kind; one that follows the script is subtler. */
export function lipsFor(c: Drawn): Lips {
  const { hair, teeth } = lookOf(c), { gender, age } = c.brief, man = gender === 'male', [w, u, b, tilt] = picks(c)
  const kind = c.look?.mouth
  const lips = kind === 'female' ? { wide: .35 + w * .5, full: .8 + u * .3, bow: .8 + b * .3 }
    : kind === 'male' ? { wide: .7 + w * .3, full: u * .15 - .1, bow: b * .15 }
    : kind === 'child' ? { wide: w * .4, full: .5 + u * .3, bow: .4 + b * .3, small: true }
    : {
      wide: age === 'child' ? w * .25 : .2 + w * .8,
      full: man ? u * .35 : age === 'old' ? u * .45 : .5 + u * .5,
      bow: man ? b * .5 : .35 + b * .65,
    }
  return { ...lips, tilt, hair, teeth }
}

/** Same proportions as the plain box, so nothing around it moves; a little further back, to fit the chin. */
const CHIN = '-8 0 116 104.4'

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
  const s = shape(lips, open), { hair = 'none', teeth = 'even' } = lips, chin = hair === 'goatee' || hair === 'beard'
  useEffect(() => {
    const parts = [...ref.current!.querySelectorAll<SVGElement>('[data-p]')]
    const draw = (open: number) => {
      const n = shape(lips, open)
      for (const e of parts) {
        const v = n[e.dataset.p as keyof typeof n]
        if (typeof v === 'string') e.setAttribute('d', v)
        else for (const [k, x] of Object.entries(v)) e.setAttribute(k, x)
      }
    }
    draw(open) // or it would stay as the last syllable left it
    if (!talk || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let level = 0, now = open, frame = 0, last = 0, aim = .4, change = 0
    const off = typeof talk === 'function' ? talk(n => { level = n }) : undefined
    const tick = (t: number) => {
      frame = requestAnimationFrame(tick)
      if (t - last < 32) return // thirty times a second is plenty, and kinder to a phone
      last = t
      // Syllables come at about six a second, with a longer close now and then.
      if (!off && t > change) { aim = Math.random() < .2 ? .04 : .2 + Math.random() * .7; change = t + 70 + Math.random() * 130 }
      now += ((off ? Math.min(1, .06 + level * 1.15) : aim) - now) * .45
      draw(now)
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame); off?.() }
  }, [talk, lips, open])
  return (
    <svg ref={ref} className={`mouth ${className}`} style={{ '--lip': lipOf(colour), ...style } as CSSProperties} viewBox={chin ? CHIN : '0 0 100 90'} aria-hidden="true">
      <clipPath id={id}><path data-p="inner" d={s.inner} /></clipPath>
      <path data-p="outer" d={s.outer} fill="var(--lip)" />
      <path data-p="inner" d={s.inner} fill="#2a0a1c" />
      <g clipPath={`url(#${id})`}>
        <ellipse data-p="tongue" {...s.tongue} fill="#ff8fa0" />
        <path data-p="teeth" d={s.teeth} fill="#fff" />
        {teeth === 'gap' && <path data-p="gap" d={s.gap} fill="#2a0a1c" />}
        {teeth === 'gold' && <path data-p="gold" d={s.gold} fill="#ffc531" />}
      </g>
      {teeth === 'fangs' && <path data-p="fangs" d={s.fangs} fill="#fff" />}
      {hair !== 'none' && <path data-p={hair} d={s[hair]} fill="var(--hair, #2a1026)" fillRule="evenodd" />}
      <path data-p="shine" d={s.shine} fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  )
}
