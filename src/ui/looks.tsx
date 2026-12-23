/** Choosing how a character's mouth is drawn. The contents of a sheet: whatever is picked applies at once. */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Character, Look } from '../core/types'
import { gel, GELS } from './gels'
import { arrows } from './kit'
import './looks.css'
import { lipsFor, lookOf, Mouth } from './mouth'

type Row<K extends keyof Look> = { k: K; label: string; open: number; options: [Look[K], string][] }
const ROWS: [Row<'mouth'>, Row<'hair'>, Row<'teeth'>] = [
  { k: 'mouth', label: 'Mouth', open: .3, options: [['female', 'Female'], ['male', 'Male'], ['child', 'Child']] },
  { k: 'hair', label: 'Facial hair', open: .3, options: [['none', 'None'], ['moustache', 'Moustache'], ['goatee', 'Goatee'], ['beard', 'Beard']] },
  { k: 'teeth', label: 'Teeth', open: .62, options: [['even', 'Even'], ['gap', 'Gap'], ['fangs', 'Fangs'], ['gold', 'Gold']] },
]
const COLOURS = ['Tomato', 'Marigold', 'Sky', 'Pink', 'Mint', 'Lilac', 'Lime', 'Peach', 'Aqua', 'Orchid', 'Sand', 'Salmon']
const tint = (colour: number) => ({ '--gel': gel(colour) }) as CSSProperties

export function LookEditor({ character: c, onChange, taken = [] }: {
  character: Character
  /** Only what was picked, so two quick taps can't undo each other. `reset`: back to what follows from the script. */
  onChange: (change: { look?: Partial<Look>; colour?: number; reset?: true }) => void
  /** Colours the others in the play have. */
  taken?: number[]
}) {
  const id = useId(), now = lookOf(c), key = JSON.stringify([c.look, c.colour])
  const lips = useMemo(() => lipsFor(c), [c.id, c.name, c.brief, c.description, key])
  const mine = c.colour % GELS.length
  // It says a few words after each change, to show how the new mouth moves.
  const [talk, setTalk] = useState(false)
  const first = useRef(key)
  useEffect(() => {
    if (first.current === key) return
    first.current = key
    setTalk(true)
    const t = setTimeout(() => setTalk(false), 2000)
    return () => clearTimeout(t)
  }, [key])

  return (
    <div className="looks">
      <div className="looks-big" style={tint(c.colour)}><Mouth lips={lips} colour={c.colour} open={.4} talk={talk} /></div>
      {ROWS.map(({ k, label, open, options }) => (
        <div className="looks-row" key={k}>
          <b id={id + k}>{label}</b>
          <div role="radiogroup" aria-labelledby={id + k} onKeyDown={arrows}>
            {options.map(([v, word]) => {
              const look = { ...c.look, [k]: v }
              return (
                <button type="button" role="radio" key={v} className="looks-tile" aria-checked={now[k] === v} tabIndex={now[k] === v ? 0 : -1} onClick={() => onChange({ look: { [k]: v } })}>
                  <span className="tile" style={tint(c.colour)}><Mouth lips={lipsFor({ ...c, look })} colour={c.colour} open={open} /></span>{word}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      <div className="looks-row">
        <b id={id + 'colour'}>Colour</b>
        <div role="radiogroup" aria-labelledby={id + 'colour'} className="looks-colours" onKeyDown={arrows}>
          {GELS.map((_, n) => {
            const used = n !== mine && taken.some(t => t % GELS.length === n), name = COLOURS[n] + (used ? ', used by someone else' : '')
            return (
              <button type="button" role="radio" key={n} className={`looks-colour ${used ? 'used' : ''}`} style={tint(n)} aria-label={name} title={name} aria-checked={n === mine} tabIndex={n === mine ? 0 : -1}
                onClick={() => onChange({ colour: n })}><i /></button>
            )
          })}
        </div>
      </div>
      {!!c.look && Object.keys(c.look).length > 0 && <button type="button" className="looks-back" onClick={() => onChange({ reset: true })}>Back to how it was</button>}
    </div>
  )
}
