/** A character as a person: who they are, what they want, and the play from where they stand. */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { asStaged } from '../core/practice'
import { isLine, isMine, spoken, type Bio, type Character, type Play, type Scene } from '../core/types'
import { estimateStudy, withoutStudy, withStudy } from '../importer/study'
import { byLines, myParts, Tile } from './cast'
import { ActorNotes } from './director'
import { gel, GELS } from './gels'
import { importer, playPath, useKeys, useWakeLock } from './hooks'
import { Bar, Btn, Note, Sheet } from './kit'
import { LookEditor } from './looks'
import { lipsFor, Mouth } from './mouth'

type Update = (f: (p: Play) => Play) => Promise<void>

/** My parts that are in this section and have something written about it, the biggest first. */
export const myViews = (play: Play, scene: Scene) => myParts(play).flatMap(c => {
  const view = scene.views?.[c.id], n = scene.items.filter(i => isLine(i) && i.who.includes(c.id) && spoken(i)).length
  return view ? [{ c, view, n }] : []
}).sort((a, b) => b.n - a.n)

/** The section as my character lives it. Someone with two parts in it gets both. */
export function MyView({ play, scene }: { play: Play; scene: Scene }) {
  const views = myViews(play, scene)
  if (!views.length) return scene.summary ? <p className="lead">{scene.summary}</p> : null
  return <>{views.map(({ c, view }) => (
    <div key={c.id} className="myview" style={{ '--gel': gel(c.colour) } as CSSProperties}>
      {views.length > 1 && <h2>{c.name}</h2>}
      <p className="lead">{view.t}</p>
      {view.want && <p className="want"><b>What you want</b> {view.want.replace(/^./u, x => x.toUpperCase()).replace(/([.!?…])?$/, m => m || '.')}</p>}
    </div>
  ))}</>
}

const nameOf = (play: Play, id: string) => play.characters.find(c => c.id === id)

function BioText({ play, bio, mine }: { play: Play; bio: Bio; mine: boolean }) {
  return (
    <div className="bio">
      <p className="lead">{bio.background}</p>
      <h3>What they want</h3><p>{bio.wants}</p>
      {bio.journey && <><h3>From first entrance to last</h3><p>{bio.journey}</p></>}
      {bio.others.length > 0 && <><h3>What they make of the others</h3><ul className="others">{bio.others.map(o => { const c = nameOf(play, o.id); return c && <li key={o.id}><Tile c={c} /><p><b>{c.name}</b> {o.t}</p></li> })}</ul></>}
      {!!bio.open?.length && <><h3>{mine ? 'For you to decide' : 'Left open by the script'}</h3><ul className="open">{bio.open.map((q, i) => <li key={i}>{q}</li>)}</ul></>}
    </div>
  )
}

/** The tab named after my part. */
export function MyPart({ play, update }: { play: Play; update: Update }) {
  const staged = useMemo(() => asStaged(play), [play]), parts = myParts(play)
  const [look, setLook] = useState<string>()
  return (
    <section className="mypart">
      <ActorNotes play={play} ids={parts.map(c => c.id)} />
      <Study play={play} update={update} />
      {parts.map(c => {
        const wants = staged.scenes.flatMap(s => { const v = s.views?.[c.id]; return v?.want && s.items.some(i => isMine(i, [c.id])) ? [{ s, want: v.want }] : [] })
        return (
          <article key={c.id} style={{ '--gel': gel(c.colour) } as CSSProperties}>
            <header><Tile c={c} open={.45} /><div><h2>{c.name}</h2><Btn icon="edit" aria-label={`Change the mouth for ${c.name}`} onClick={() => setLook(c.id)}>Change the mouth</Btn></div></header>
            {c.bio ? <BioText play={play} bio={c.bio} mine /> : c.description && <p className="lead">{c.description}</p>}
            {wants.length > 0 && <><h3>What you want, section by section</h3><ol className="wants">{wants.map(({ s, want }) => <li key={s.id}><a href={`#/${playPath(play.id, `scene/${encodeURIComponent(s.id)}`)}`}><b>{s.title}</b><span>{want.replace(/^./u, x => x.toUpperCase())}</span></a></li>)}</ol></>}
          </article>
        )
      })}
      {look && <LookSheet play={play} id={look} update={update} onClose={() => setLook(undefined)} />}
    </section>
  )
}

export function AboutSheet({ play, c, onClose }: { play: Play; c: Character; onClose: () => void }) {
  return (
    <Sheet title={c.name} onClose={onClose}>
      <div className="aboutface" style={{ '--gel': gel(c.colour) } as CSSProperties}><Mouth lips={lipsFor(c)} colour={c.colour} open={.45} /></div>
      {c.bio ? <BioText play={play} bio={c.bio} mine={false} /> : <p>{c.description}</p>}
    </Sheet>
  )
}

export function LookSheet({ play, id, update, onClose }: { play: Play; id: string; update: Update; onClose: () => void }) {
  const c = nameOf(play, id)
  const [problem, setProblem] = useState(false)
  if (!c) return null
  return (
    <Sheet title={c.name} onClose={onClose}>
      {problem && <Note kind="warn">That couldn’t be saved. This device may be out of room.</Note>}
      <LookEditor character={c} taken={play.characters.filter(x => x.id !== id).map(x => x.colour % GELS.length)}
        onChange={ch => { update(p => ({ ...p, characters: p.characters.map(x => (x.id !== id ? x : ch.reset ? { ...x, look: undefined } : { ...x, ...(ch.look && { look: { ...x.look, ...ch.look } }), ...(ch.colour !== undefined && { colour: ch.colour }) })) })).then(() => setProblem(false), () => setProblem(true)) }} />
      <div className="row"><Btn kind="main" onClick={onClose}>Done</Btn></div>
    </Sheet>
  )
}

/** Character notes for a play that came without them, from Claude. */
export function Study({ play, update }: { play: Play; update: Update }) {
  const keys = useKeys(), left = useMemo(() => withoutStudy(play), [play])
  const [at, setAt] = useState<number>()
  const [problem, setProblem] = useState('')
  const stop = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => stop.current?.abort(), [])
  useWakeLock(at !== undefined)
  const cast = useMemo(() => byLines(play).length, [play])
  if (at === undefined && !left.bios && left.views < Math.max(3, play.scenes.length * .1)) return null
  const run = async () => {
    const ctl = stop.current = new AbortController()
    setProblem(''); setAt(0)
    // Every part is saved as it lands, because it has been paid for. If one can't be, there's no sense paying for more.
    let saved: Promise<unknown> = Promise.resolve()
    try {
      const { studyPlay } = await importer()
      await studyPlay(play, { apiKey: keys.anthropic, signal: ctl.signal, onProgress: p => setAt(p.fraction), onPart: part => { saved = update(p => withStudy(p, part)); saved.catch(() => ctl.abort()) } })
    } catch (e) { if (!ctl.signal.aborted) setProblem((e as Error).message) }
    await saved.catch(() => setProblem('The notes couldn’t be saved. This device may be out of room.'))
    setAt(undefined)
  }
  return (
    <Note>
      {at !== undefined ? <><p>Claude is reading the play as each character in turn. Stay on this page until it’s done.</p><Bar pct={at * 100} label="Writing character notes" /><div className="row"><Btn onClick={() => stop.current?.abort()}>Stop</Btn></div></> : (
        <><p><b>{left.bios >= cast ? (play.view === 'director' ? 'Want notes on the characters?' : 'Want to know who you’re playing?') : 'Some character notes are missing.'}</b> Claude can read the whole script and write up everyone’s background and what they want, with each section told from every character’s side. It’s optional, and comes to about ${estimateStudy(play).toFixed(2)} on your Anthropic account.</p>
          <div className="row">{keys.anthropic ? <Btn kind="main" onClick={() => void run()}>Write the character notes</Btn> : <a href="#/settings">Add your Anthropic key</a>}</div></>
      )}
      {problem && <p role="alert">{problem}</p>}
    </Note>
  )
}
