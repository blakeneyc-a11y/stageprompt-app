/** Directing: the running order, who's here tonight, notes, and a section seen from the front of the house. */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { called, clock, crewNotes, firstWords, isFor, notesFor, notesText, partSizes, people, placeNotes, rehearsable, removeNote, runningTime, saveNote, setCut, whoIsIn, type Person, type Placed, type Runnable } from '../core/director'
import { asStaged } from '../core/practice'
import { isLine, uid, type Character, type DirectorNote, type Item, type NoteKind, type Play, type Scene } from '../core/types'
import { setSettings, settingsFor } from '../store/settings'
import { named, Tile } from './cast'
import { gel, PLAIN } from './gels'
import { go, playPath, plural, useSettings } from './hooks'
import { arrows, Btn, Icon, IconBtn, Note, Segmented, Sheet, Toggle } from './kit'
import { MUTE, Ready, silent, useStart } from './scene'
import { useBeingCast } from './voices'
import type { Request } from './theatre'
import { ItemText } from './words'
import './director.css'

export type Update = (f: (p: Play) => Play) => Promise<void>

const KINDS: { v: NoteKind; t: string }[] = [{ v: 'acting', t: 'Acting' }, { v: 'blocking', t: 'Blocking' }, { v: 'tech', t: 'Lights & sound' }]
const kindName = (k: NoteKind) => KINDS.find(x => x.v === k)!.t
const byId = (play: Play, ids: string[] = []) => ids.map(id => play.characters.find(c => c.id === id)).filter(c => !!c)
const names = (play: Play, ids?: string[]) => byId(play, ids).map(c => c.name)
const sceneLink = (play: Play, s: Scene) => `#/${playPath(play.id, `scene/${encodeURIComponent(s.id)}`)}`
const about = (s: number) => (s < 60 ? 'Under a minute' : `About ${clock(s)}`)
const forWhom = (play: Play, n: DirectorNote) => (n.who?.length ? named(names(play, n.who)) : n.kind === 'tech' ? '' : 'Everyone')
/** "Mr. Lawrence" → "La". Two letters, as casts are full of people who share a first one. */
const initials = (name: string) => {
  const w = name.replace(/^(mrs?|ms|miss|dr|sir|lady|lord|the|a|an)\.?\s+/i, '').split(/\s+/).filter(x => /\p{L}/u.test(x))
  return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] ?? name).slice(0, 2)).replace(/^./u, c => c.toUpperCase())
}

/** Saves a change, says what happened, and offers a way back. */
function useChange(update: Update) {
  const [done, setDone] = useState<{ said: string; undo: (p: Play) => Play }>()
  const [problem, setProblem] = useState(false)
  const change = (f: (p: Play) => Play, said?: string, undo?: (p: Play) => Play) => update(f).then(
    () => { setProblem(false); setDone(said && undo ? { said, undo } : undefined) }, () => setProblem(true))
  const bar: ReactNode = (
    <>
      {problem && <Note kind="warn">That couldn’t be saved. This device may be out of room.</Note>}
      <div className="dr-undo" role="status">{done && <p><span>{done.said}</span><Btn icon="again" onClick={() => void change(done.undo)}>Undo</Btn></p>}</div>
    </>
  )
  return { change, bar }
}

// ---- who's here ----

const AWAY = 'offbook.away'
const allAway = (): Record<string, string[]> => { try { return JSON.parse(localStorage.getItem(AWAY) ?? '{}') ?? {} } catch { return {} } }
/** Who isn't at rehearsal, kept on this device. Everyone is here until somebody says otherwise. */
function useAway(play: Play) {
  const [away, set] = useState<string[]>(() => { const a = allAway()[play.id]; return Array.isArray(a) ? a : [] })
  const setAway = (next: string[]) => { set(next); try { localStorage.setItem(AWAY, JSON.stringify({ ...allAway(), [play.id]: next })) } catch { /* only a convenience */ } }
  const all = useMemo(() => people(play), [play])
  return {
    all, away: all.filter(p => away.includes(p.key)), here: useMemo(() => new Set(all.filter(p => !away.includes(p.key)).flatMap(p => p.ids)), [all, away]),
    flip: (key: string) => setAway(away.includes(key) ? away.filter(k => k !== key) : [...away, key]), reset: () => setAway([]),
  }
}

/** What they're called in this section: the part, not "Actor Four". */
const partIn = (play: Play, p: Person, scene: Scene) => { const ids = whoIsIn(scene); return named(names(play, p.ids.filter(id => ids.includes(id)))) }

function Faces({ play, list, scene, isHere, onFlip, label }: { play: Play; list: Person[]; scene?: Scene; isHere: (p: Person) => boolean; onFlip: (key: string) => void; label: string }) {
  return (
    <ul className="dr-faces" aria-label={label}>
      {list.map(p => {
        const cs = byId(play, p.ids), on = isHere(p), name = scene ? partIn(play, p, scene) : p.name
        const c = (scene && cs.find(x => whoIsIn(scene).includes(x.id))) || cs[0]
        return (
          <li key={p.key}><button type="button" aria-pressed={on} aria-label={name} style={{ '--gel': gel(c.colour) } as CSSProperties} onClick={() => onFlip(p.key)}>
            <Tile c={c} /><span aria-hidden="true"><b>{name}</b><small>{on ? (cs.length > 1 && !scene ? named(cs.map(x => x.name)) : 'Here') : 'Away'}</small></span>
          </button></li>
        )
      })}
    </ul>
  )
}

const missingWords = (play: Play, r: Runnable) => {
  const who = named(r.missing.map(p => partIn(play, p, r.scene)))
  return !r.missing.length ? '' : !r.present.length ? 'Nobody in it is here.' : `${who} ${r.missing.length === 1 ? 'is' : 'are'} away. The app reads ${plural(r.lines, 'line')}.`
}
/** The section with everyone here saying their own lines and the app reading the rest. */
const liveRun = (staged: Play, scene: Scene, here: Set<string>) => ({
  play: { ...staged, me: whoIsIn(scene).filter(id => here.has(id)), view: undefined }, scene, mode: 'run', help: 'full', live: true, directing: true, settings: settingsFor(staged), title: scene.title,
}) satisfies Request

export function WhosHere({ play }: { play: Play; update?: Update }) {
  const staged = useMemo(() => asStaged(play), [play])
  const { all, away, here, flip, reset } = useAway(staged)
  const tonight = useMemo(() => rehearsable(staged, here), [staged, here])
  const { start, wait, sheet } = useStart(play.id), finding = useBeingCast(play.id)
  const group = (title: string, rows: Runnable[]) => rows.length > 0 && (
    <>
      <h2 className="act">{title}</h2>
      <ul className="dr-cards">
        {rows.map(r => (
          <li key={r.scene.id}>
            <h3><a href={sceneLink(play, r.scene)}>{called(play, r.scene)}</a></h3>
            <p>{clock(runningTime(r.scene.items)).replace(/^u/, 'U')}{r.present.length > 0 && `, with ${named(r.present.map(p => partIn(play, p, r.scene)))}`}.{r.missing.length > 0 && <b> {missingWords(play, r)}</b>}</p>
            {r.present.length > 0 && <Btn icon="play" disabled={wait || finding} aria-label={`Run it: ${called(play, r.scene)}`} onClick={() => void start(liveRun(staged, r.scene, here), true)}>Run it</Btn>}
          </li>
        ))}
      </ul>
    </>
  )
  return (
    <section className="dr">
      <h2>Who’s here tonight?</h2>
      <p className="muted">Tap anyone who’s away. The app reads their lines, and waits for a tap while the others say theirs.</p>
      <Faces play={staged} list={all} isHere={p => !away.includes(p)} onFlip={flip} label="Who’s here" />
      {away.length > 0 && <Btn onClick={reset}>Mark everyone here</Btn>}
      {group('Everyone’s here', tonight.all)}
      {group('One or two away', tonight.some)}
      {group('Not tonight', tonight.not)}
      {sheet}
    </section>
  )
}

// ---- the running order ----

export function RunSheet({ play }: { play: Play }) {
  const { acts, total, parts } = useMemo(() => {
    const staged = asStaged(play), acts: { name?: string; time: number; rows: { scene: Scene; time: number }[] }[] = []
    for (const scene of staged.scenes) {
      const time = runningTime(scene.items), last = acts[acts.length - 1]
      if (!last || (scene.act && scene.act !== last.name)) acts.push({ name: scene.act, time, rows: [{ scene, time }] })
      else { last.time += time; last.rows.push({ scene, time }) }
    }
    return { acts, total: acts.reduce((n, a) => n + a.time, 0), parts: partSizes(play) }
  }, [play])
  const notes = useMemo(() => { const n = new Map<string, number>(); for (const p of placeNotes(play)) if (p.scene && !p.note.done) n.set(p.scene.id, (n.get(p.scene.id) ?? 0) + 1); return n }, [play])
  return (
    <section className="dr">
      <p className="dr-total"><b>{about(total)}</b> <span>on stage, without an interval. An estimate from the words and the pauses in the script.</span></p>
      {acts.map((a, n) => (
        <div key={n}>
          {a.name && <h2 className="act">{a.name} <small>{clock(a.time)}</small></h2>}
          <ol className="sections">
            {a.rows.map(({ scene, time }) => {
              const cast = byId(play, whoIsIn(scene)), open = notes.get(scene.id)
              return (
                <li key={scene.id}><a href={sceneLink(play, scene)}>
                  <h3>{called(play, scene)}</h3>
                  {scene.summary && <p>{scene.summary}</p>}
                  <div className="foot">
                    <span className="faces">{cast.slice(0, 6).map(c => <Tile key={c.id} c={c} />)}{cast.length > 6 && <b className="dr-more" aria-hidden="true">+{cast.length - 6}</b>}<span className="vh">{cast.length ? `With ${named(cast.map(c => c.name))}. ` : 'Nobody speaks. '}</span></span>
                    <span className="stat">{!!open && <b className="dr-count">{plural(open, 'note')}</b>}<span>{clock(time)}</span></span>
                  </div>
                </a></li>
              )
            })}
          </ol>
        </div>
      ))}
      <h2 className="act">Parts</h2>
      <ul className="dr-parts">
        {parts.map(({ person: p, lines, words, seconds, sections, longest }) => (
          <li key={p.key}>
            <Tile c={byId(play, p.ids)[0]} />
            <div><b>{p.name}</b>{p.ids.length > 1 && <small>{named(names(play, p.ids))}</small>}
              <p>{plural(lines, 'line')}, {plural(words, 'word')}, {clock(seconds)} of talking. In {plural(sections, 'section')}.{!!longest && longest.words >= 40 && ` Longest speech ${longest.words} words, in “${longest.scene.title}”.`}</p></div>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ---- notes ----

export function NoteEditor({ play, scene, item, note, onSave, onDelete, onClose }: { play: Play; /** Absent for a note on the whole play. */ scene?: Scene; item?: Item; note?: DirectorNote; onSave: (n: DirectorNote) => void; onDelete?: () => void; onClose: () => void }) {
  const [text, setText] = useState(note?.text ?? '')
  const [kind, setKind] = useState<NoteKind>(note?.kind ?? 'acting')
  const [picked, setPicked] = useState<string[] | undefined>(note && (note.who ?? []))
  const [hidden, setHidden] = useState(!!note?.private)
  const [others, setOthers] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  // After the sheet has opened, which puts focus on its Close button.
  useEffect(() => { const b = box.current; b?.focus(); b?.setSelectionRange(b.value.length, b.value.length) }, [])
  // Until they choose, an acting note goes to whoever speaks the line. A lighting cue on it isn't for them.
  const who = picked ?? (item && isLine(item) && kind !== 'tech' ? item.who : [])
  const speaking = useMemo(() => new Set(people(play).flatMap(p => p.ids)), [play])
  const near = scene ? new Set([...whoIsIn(scene), ...who]) : speaking
  const all = play.characters.filter(c => near.has(c.id) || speaking.has(c.id)), first = all.filter(c => near.has(c.id))
  const shown: Character[] = others || !first.length ? all : first
  const save = () => onSave({ ...note, id: note?.id ?? uid(), at: note?.at ?? Date.now(), kind, text: text.trim(), who, private: hidden, ...(!note && scene && { scene: scene.id }), ...(!note && item && { item: item.id }) })
  return (
    <Sheet title={note ? 'Change this note' : 'Add a note'} onClose={onClose}>
      <p className="muted">{item ? `On “${firstWords(item, 10)}”` : scene ? `On the whole of “${called(play, scene)}”` : 'On the whole play'}</p>
      <label className="field"><span>The note</span><textarea ref={box} rows={3} maxLength={5000} value={text} onChange={e => setText(e.target.value)} /></label>
      <div className="dr-kinds"><Segmented label="What it’s about" value={kind} options={KINDS} onChange={setKind} /></div>
      <div className="field" role="group" aria-label="Who it’s for">
        <span>Who it’s for</span>
        <div className="dr-chips">
          {shown.map(c => <button type="button" key={c.id} aria-pressed={who.includes(c.id)} style={{ '--gel': gel(c.colour) } as CSSProperties} onClick={() => setPicked(who.includes(c.id) ? who.filter(w => w !== c.id) : [...who, c.id])}>{c.name}</button>)}
          {shown.length < all.length && <button type="button" className="dr-else" onClick={() => setOthers(true)}>Someone else</button>}
        </div>
        {!who.length && <p className="muted small">{kind === 'tech' ? 'Nobody picked, so it’s for whoever runs the lights and sound.' : 'Nobody picked, so it’s for everyone.'}</p>}
      </div>
      <Toggle label="Keep it to myself" hint="The cast won’t see it, and it’s left out of anything you send" on={hidden} onChange={setHidden} />
      <div className="row"><Btn kind="main" disabled={!text.trim()} onClick={save}>Save the note</Btn>{note && onDelete && <Btn onClick={onDelete}>Delete it</Btn>}</div>
    </Sheet>
  )
}

const tickOff = (n: DirectorNote) => [(p: Play) => saveNote(p, { ...n, done: !n.done }), n.done ? 'Back on the list.' : 'Ticked off.', (p: Play) => saveNote(p, n)] as const
const binNote = (n: DirectorNote) => [(p: Play) => removeNote(p, n.id), 'Note deleted.', (p: Play) => saveNote(p, n)] as const

/** Hands one actor their notes through whatever the phone shares with, or the clipboard. */
function SendNotes({ play, who, count, label }: { play: Play; who: Person | 'crew'; count: number; label: string }) {
  const [said, setSaid] = useState('')
  const [text, setText] = useState('')
  const send = async () => {
    const t = notesText(play, who)
    setSaid(''); setText('')
    try {
      if (navigator.share) return void await navigator.share({ text: t })
      await navigator.clipboard.writeText(t)
      setSaid('Copied. Paste it into a message to them.')
    } catch (e) { if ((e as Error).name !== 'AbortError') setText(t) }
  }
  return (
    <>
      <Btn kind="main" icon="share" disabled={!count} onClick={() => void send()}>{label}</Btn>
      {said && <Note>{said}</Note>}
      {text && <label className="field"><span>Copy this into a message</span><textarea readOnly rows={8} value={text} onFocus={e => e.target.select()} /></label>}
    </>
  )
}

export function Notes({ play, update }: { play: Play; update: Update }) {
  const { change, bar } = useChange(update)
  const [who, setWho] = useState('')
  const [kind, setKind] = useState<NoteKind | 'all'>('all')
  const [old, setOld] = useState(false)
  const [edit, setEdit] = useState<Placed | 'new'>()
  const placed = useMemo(() => placeNotes(play), [play])
  const open = placed.filter(p => !p.note.done), done = placed.length - open.length
  const pool = old ? placed : open
  const cast = useMemo(() => people(play), [play])
  const tabs = cast.map(p => ({ p, n: open.filter(x => isFor(x.note, p.ids)).length })).filter(x => x.n || x.p.key === who || pool.some(y => isFor(y.note, x.p.ids)))
  const person = cast.find(p => p.key === who)
  const list = pool.filter(({ note: n }) => (kind === 'all' || n.kind === kind) && (!person || isFor(n, person.ids)))
  const mine = person ? notesFor(play, person.ids).length : 0, crew = crewNotes(play).length
  const kept = person ? open.filter(({ note: n }) => n.private && isFor(n, person.ids)).length : 0
  const groups: { scene?: Scene; rows: Placed[] }[] = []
  for (const p of list) { const g = groups[groups.length - 1]; if (g && g.scene?.id === p.scene?.id) g.rows.push(p); else groups.push({ scene: p.scene, rows: [p] }) }
  const pick = (key: string, text: string) => <button type="button" key={key} role="radio" aria-checked={who === key} tabIndex={who === key ? 0 : -1} onClick={() => setWho(key)}>{text}</button>
  return (
    <section className="dr">
      {!placed.length ? <div className="note"><b>No notes yet</b><p>Open a section from the running order, tap a line, then tap “Add a note”. They all collect here, ready to send to each actor.</p></div> : (
        <>
          <div className="dr-chips" role="radiogroup" aria-label="Whose notes" onKeyDown={arrows}>{pick('', `Everybody’s (${open.length})`)}{tabs.map(({ p, n }) => pick(p.key, `${p.name} (${n})`))}</div>
          <div className="dr-kinds"><Segmented<NoteKind | 'all'> label="What they’re about" value={kind} onChange={setKind} options={[{ v: 'all', t: 'All' }, ...KINDS]} /></div>
          {person && mine > 0 && <SendNotes key={person.key} play={play} who={person} count={mine} label={mine === 1 ? `Send ${person.name}’s note` : `Send ${person.name}’s ${mine} notes`} />}
          {person && kept > 0 && <p className="muted small">{kept === 1 ? 'One note you’re keeping to yourself is' : `${kept} notes you’re keeping to yourself are`} left out of what you send.</p>}
          {!person && kind === 'tech' && crew > 0 && <SendNotes play={play} who="crew" count={crew} label="Send the lights and sound notes" />}
          {!list.length && <p>{open.length ? 'No notes like that.' : 'Every note is ticked off.'}</p>}
        </>
      )}
      <div className="dr-notes">
        {groups.map(({ scene, rows }) => (
          <div key={scene?.id ?? ''}>
            <h2>{scene ? <a href={sceneLink(play, scene)}>{called(play, scene)}</a> : 'The whole play'}</h2>
            <ul>
              {rows.map(p => {
                const n = p.note, to = forWhom(play, n)
                return (
                  <li key={n.id} className={n.done ? 'done' : ''}>
                    <button type="button" className="dr-tick" role="checkbox" aria-checked={!!n.done} aria-label={`Done: ${n.text}`} onClick={() => void change(...tickOff(n))}><i><Icon name="check" size={18} /></i></button>
                    <button type="button" className="dr-note" aria-label={`Change: ${n.text}`} onClick={() => setEdit(p)}>
                      <small>{[kindName(n.kind), to, n.private && 'Only you'].filter(Boolean).join(' · ')}</small>
                      <span>{n.text}</span>
                      {p.item && <q>{firstWords(p.item)}{!!p.item.page && <i>page {p.item.page}</i>}</q>}
                    </button>
                    <IconBtn icon="close" label={`Delete: ${n.text}`} onClick={() => void change(...binNote(n))} />
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="row"><Btn icon="plus" onClick={() => setEdit('new')}>Add a note on the whole play</Btn>{done > 0 && <Btn aria-pressed={old} onClick={() => setOld(!old)}>{old ? 'Hide the ones that are done' : `Show ${done} done`}</Btn>}</div>
      {bar}
      {edit && <NoteEditor play={play} {...(edit !== 'new' && edit)} onClose={() => setEdit(undefined)} onSave={n => { setEdit(undefined); void change(p => saveNote(p, n)) }}
        onDelete={() => { setEdit(undefined); if (edit !== 'new') void change(...binNote(edit.note)) }} />}
    </section>
  )
}

// ---- a section ----

export function DirectorScene({ play, scene: given, update }: { play: Play; scene: Scene; update: Update }) {
  const settings = useSettings()
  const { change, bar } = useChange(update)
  const { start, wait, sheet } = useStart(play.id), finding = useBeingCast(play.id)
  const [tapped, setTapped] = useState<Item>()
  const [edit, setEdit] = useState<{ item?: Item; note?: DirectorNote }>()
  const staged = useMemo(() => asStaged(play), [play])
  // The one passed in may be the staged copy, with its cut lines already gone.
  const n = play.scenes.findIndex(s => s.id === given.id), scene = play.scenes[n] ?? given, stagedScene = staged.scenes[n] ?? given
  const { all, away, here, flip } = useAway(staged)
  const cast = whoIsIn(scene), inIt = all.filter(p => p.ids.some(id => cast.includes(id))), missing = inIt.filter(p => away.includes(p))
  const row = useMemo(() => { const t = rehearsable(staged, here); return [...t.all, ...t.some, ...t.not].find(r => r.scene.id === given.id) }, [staged, here, given.id])
  const notes = useMemo(() => {
    const m = new Map<string, DirectorNote[]>()
    for (const p of placeNotes(play)) if (p.scene?.id === scene.id && !p.note.done) m.set(p.item?.id ?? '', [...(m.get(p.item?.id ?? '') ?? []), p.note])
    return m
  }, [play, scene.id])
  const wants = byId(play, [...new Set([...cast, ...Object.keys(scene.views ?? {})])]).flatMap(c => { const want = scene.views?.[c.id]?.want?.trim(); return want ? [{ c, want }] : [] })
  const move = (d: number) => { const s = play.scenes[n + d]; if (s) go(playPath(play.id, `scene/${encodeURIComponent(s.id)}`), true) }
  const margin = (item?: Item) => notes.get(item?.id ?? '')?.map(x => {
    const to = byId(play, x.who)
    return (
      <button type="button" key={x.id} className="dr-margin" onClick={() => setEdit({ item, note: x })} aria-label={`${kindName(x.kind)} note${forWhom(play, x) ? ` for ${forWhom(play, x)}` : ''}: ${x.text}`}>
        <small>{kindName(x.kind)}{to.map(c => <i key={c.id} style={{ '--gel': gel(c.colour) } as CSSProperties}>{initials(c.name)}</i>)}{!to.length && x.kind !== 'tech' && <i>All</i>}{x.private && ' Only you'}</small>
        <span>{x.text}</span>
      </button>
    )
  })
  return (
    <div className="page dr dr-scene">
      <header className="top"><IconBtn icon="back" label="Back to the running order" onClick={() => go(playPath(play.id))} /><span className="spacer" />
        <IconBtn icon="prev" label="Previous section" disabled={n <= 0} onClick={() => move(-1)} /><IconBtn icon="next" label="Next section" disabled={n >= play.scenes.length - 1} onClick={() => move(1)} /></header>
      <div className="dr-side">
        <div className="head">
          <h1 className="title">{scene.title}</h1>
          {scene.summary && <p className="lead">{scene.summary}</p>}
          <p className="muted">{about(runningTime(scene.items))}.{!cast.length && ' Nobody speaks in this one.'}</p>
        </div>
        {inIt.length > 0 && (
          <div className="dr-block"><h2>Who’s in it</h2><p className="muted small">Tap anyone who’s away tonight.</p>
            <Faces play={staged} list={inIt} scene={scene} isHere={p => !missing.includes(p)} onFlip={flip} label="Who’s in it" /></div>
        )}
        <div className="dr-block dr-go">
          {inIt.length > 0 && <Btn kind="main" icon="talk" disabled={wait || finding || missing.length === inIt.length} onClick={() => void start(liveRun(staged, stagedScene, here), true)}>Run it with who’s here</Btn>}
          {row && missing.length > 0 && <p className="small">{missingWords(play, row)}</p>}
          <Btn icon="ear" disabled={wait || finding || silent(stagedScene, settings.readDirections)} onClick={() => void start({ play: { ...staged, me: undefined }, scene: stagedScene, mode: 'listen', help: 'full', directing: true, settings: settingsFor(play), title: scene.title })}>Hear it read</Btn>
          <Toggle label="Read the stage directions" hint="In a voice of their own" on={settings.readDirections} onChange={readDirections => setSettings({ readDirections })} />
          {silent(stagedScene, settings.readDirections) && <p className="small">{MUTE}</p>}
          <Ready play={staged} items={stagedScene.items} includeMe />
        </div>
        {wants.length > 0 && <div className="dr-block"><h2>What each of them wants here</h2><dl className="dr-wants">{wants.map(({ c, want }) => <div key={c.id} style={{ '--gel': gel(c.colour) } as CSSProperties}><dt>{c.name}</dt><dd>{want}</dd></div>)}</dl></div>}
      </div>
      <div className="dr-script">
        <h2>The script</h2>
        <p className="muted small">Tap a line to add a note or cut it.</p>
        {margin()}
        <Btn icon="plus" onClick={() => setEdit({})}>Add a note on the whole section</Btn>
        {scene.items.map(i => (
          <div key={i.id}>
            <button type="button" className={`it ${i.kind} ${i.cut ? 'cut' : ''}`} style={{ '--gel': isLine(i) ? gel(byId(play, i.who)[0]?.colour) : PLAIN } as CSSProperties} onClick={() => setTapped(i)}>
              {isLine(i) && <b>{names(play, i.who).join(' & ')}</b>}
              <span className="t"><ItemText item={i} /></span>{i.cut && <small className="dr-cut">Cut</small>}
            </button>
            {margin(i)}
          </div>
        ))}
        {play.scenes[n + 1] && <Btn onClick={() => move(1)}>Go on to “{play.scenes[n + 1].title}”</Btn>}
        {bar}
      </div>
      {sheet}
      {tapped && (
        <Sheet title={isLine(tapped) ? named(names(play, tapped.who)) || 'This line' : 'Stage direction'} onClose={() => setTapped(undefined)}>
          <p className="dr-quote"><ItemText item={tapped} /></p>
          <div className="row"><Btn kind="main" icon="plus" onClick={() => { setTapped(undefined); setEdit({ item: tapped }) }}>Add a note</Btn>
            <Btn onClick={() => { const { id, cut } = tapped; setTapped(undefined); void change(p => setCut(p, id, !cut), cut ? 'Put back.' : 'Line cut.', p => setCut(p, id, !!cut)) }}>{tapped.cut ? 'Put it back' : 'Cut it'}</Btn></div>
        </Sheet>
      )}
      {edit && <NoteEditor play={play} scene={scene} {...edit} onClose={() => setEdit(undefined)} onSave={x => { setEdit(undefined); void change(p => saveNote(p, x)) }}
        onDelete={() => { setEdit(undefined); if (edit.note) void change(...binNote(edit.note)) }} />}
    </div>
  )
}

// ---- on an actor's own pages ----

/** The director's notes for whoever is playing these characters. Nothing at all when there are none. */
export function ActorNotes({ play, ids, sceneId }: { play: Play; ids: string[]; sceneId?: string }) {
  const list = useMemo(() => notesFor(play, ids).filter(p => !sceneId || p.scene?.id === sceneId), [play, ids, sceneId])
  if (!list.length) return null
  return (
    <section className="dr-for-me">
      <h2>From your director</h2>
      <ul>
        {list.map(({ note: n, scene, item }) => {
          const where = [item && `“${firstWords(item)}”`, !sceneId && (scene ? called(play, scene) : 'The whole play')].filter(Boolean).join(', ')
          return <li key={n.id}><small>{kindName(n.kind)}{!n.who?.length && ', for everyone'}</small><p>{n.text}</p>{where && <small>{where}</small>}</li>
        })}
      </ul>
    </section>
  )
}
