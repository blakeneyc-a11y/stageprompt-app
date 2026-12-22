import { useLayoutEffect, useRef, type ReactNode, type ButtonHTMLAttributes, type KeyboardEvent } from 'react'

const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7', close: 'M6 6l12 12M18 6L6 18', play: 'M8 5.5v13l11-6.5z', pause: 'M8 5v14M16 5v14',
  next: 'M6 5.5v13l9-6.5zM18.5 5.5v13', prev: 'M18 5.5v13L9 12zM5.5 5.5v13', gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4.5v5M10 14.5v5',
  plus: 'M12 5v14M5 12h14', check: 'M5 12.5l4.5 4.5L19 7.5', mic: 'M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4zM6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3',
  ear: 'M5 10v4h3.5L13 18V6L8.5 10zM16.5 9a4 4 0 0 1 0 6M18.8 6.5a7.6 7.6 0 0 1 0 11', again: 'M5 12a7 7 0 1 0 2.2-5.1M7 3.5V7h3.5', flag: 'M6 20V5h11l-2.5 4L17 13H6',
  chevron: 'M9 5l7 7-7 7', type: 'M5 7V5h14v2M12 5v14M9.5 19h5', edit: 'M5 19l1-4L16 5l3 3L9 18z', dots: 'M6 12h.01M12 12h.01M18 12h.01',
}
export const Icon = ({ name, size = 22 }: { name: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={name === 'play' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={name === 'dots' ? 3 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'plain' | 'quiet' | 'danger'; icon?: string }
export const Btn = ({ kind = 'plain', icon, children, className = '', ...p }: BtnProps) => (
  <button type="button" className={`btn ${kind} ${className}`} {...p}>{icon && <Icon name={icon} size={20} />}{children}</button>
)
export const IconBtn = ({ icon, label, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: string; label: string }) => (
  <button type="button" className="iconbtn" aria-label={label} title={label} {...p}><Icon name={icon} /></button>
)

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
/** Arrow keys move between radio buttons, as they do between the browser's own. */
export function arrows(e: KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')].filter(x => x.closest('[role=radiogroup]') === e.currentTarget)
  const at = all.indexOf(e.target as HTMLElement), step = STEP[e.key]
  if (!step || at < 0) return
  e.preventDefault()
  e.stopPropagation()
  const next = all[(at + step + all.length) % all.length]
  next.focus()
  next.click()
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; t: string }[]; onChange: (v: T) => void }) {
  const known = options.some(o => o.v === value)
  return (
    <div className="seg" role="radiogroup" aria-label={label} onKeyDown={arrows}>
      {options.map(o => (
        <button type="button" key={o.v} role="radio" aria-checked={o.v === value} tabIndex={o.v === value || !known ? 0 : -1} onClick={() => onChange(o.v)}>{o.t}</button>
      ))}
    </div>
  )
}
export const Toggle = ({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) => (
  <label className="toggle">
    <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
    <input type="checkbox" role="switch" checked={on} onChange={e => onChange(e.target.checked)} />
  </label>
)
export const Bar = ({ pct, label }: { pct: number; label: string }) => (
  <div className="bar" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></div>
)

/** A native dialog: it traps focus, closes on Escape, and slides up from the bottom on a phone. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  /** Selecting text and letting go outside the sheet is not a tap outside it. */
  const pressed = useRef(false)
  // Before the page is painted, and undone before it leaves the page: that is what puts focus back where it was.
  useLayoutEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog ref={ref} className="sheet" aria-label={title} onCancel={e => { e.preventDefault(); onClose() }} onClose={() => { if (ref.current) onClose() }}
      onPointerDown={e => { pressed.current = e.target === ref.current }} onClick={e => { if (pressed.current && e.target === ref.current) onClose() }}>
      <div className="sheet-in">
        <header><h2>{title}</h2><IconBtn icon="close" label="Close" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  )
}
export const Note = ({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'good'; children: ReactNode }) => <div className={`note ${kind}`} role={kind === 'warn' ? 'alert' : 'status'}>{children}</div>
export const Mark = () => (
  <svg className="mark" viewBox="0 0 40 28" width="40" height="28" aria-hidden="true">
    <rect x="1" y="7" width="15" height="20" rx="2" fill="#79D2C8" transform="rotate(-14 8 26)" />
    <rect x="10" y="4" width="15" height="20" rx="2" fill="#F5D056" opacity=".94" />
    <rect x="20" y="6" width="15" height="20" rx="2" fill="#F48B80" opacity=".94" transform="rotate(14 28 26)" />
  </svg>
)
