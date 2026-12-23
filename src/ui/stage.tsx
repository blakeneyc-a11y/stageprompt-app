import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { recordAttempt, status } from '../core/practice'
import { isLine, isMine, spoken, type Help, type Item, type LineItem, type LineProgress, type Seg } from '../core/types'
import { audioKeys, getProgress, saveProgress } from '../store/db'
import { planScene } from '../voice/lineaudio'
import { settingsFor } from '../store/settings'
import { createSession, opening, type Result, type Session, type View } from '../stage/session'
import { myParts } from './cast'
import { saveNote } from '../core/director'
import { NoteEditor } from './director'
import { gel, PLAIN } from './gels'
import { go, lineAudio, playPath, plural, usePlay, useWakeLock, voiceKit } from './hooks'
import { Btn, Icon, IconBtn, Note, Segmented } from './kit'
import { lipsFor, Mouth } from './mouth'
import { keepPlace, sectionKey } from './resume'
import { StartDrill, useStart } from './scene'
import { clearBooking, getBooking, player, watchBooking, whenInterrupted, type Booking } from './theatre'
import { hopeless, ItemText, Marked, MyWords, segsFor, verdictWords } from './words'

export function StagePage({ id }: { id: string }) {
  const booking = useSyncExternalStore(watchBooking, getBooking)
  useEffect(() => { if (!getBooking()) go(playPath(id), true) }, [id])
  if (!booking) return null
  return <Stage key={bookingId(booking)} b={booking} />
}
const ids = new WeakMap<Booking, number>()
let next = 0
const bookingId = (b: Booking) => ids.get(b) ?? (ids.set(b, ++next), next)

function Stage({ b }: { b: Booking }) {
  const progress = useRef<Map<string, LineProgress>>(new Map())
  const [lost, setLost] = useState(false)
  const session = useMemo(() => createSession({
    ...b,
    onAttempt: (line, a) => {
      const p = recordAttempt(progress.current.get(line.id), line.id, a)
      progress.current.set(line.id, p)
      void saveProgress(b.play.id, p).then(() => setLost(false), () => setLost(true))
    },
  }, { player, audio: lineAudio(), listener: b.listener }), [b])
  const v = useSyncExternalStore(session.subscribe, session.view)
  // The page it was started from is the one before this, so going back leaves no second copy of it behind.
  const left = useRef(false)
  const back = () => { if (left.current) return; left.current = true; if (b.home === undefined) go(playPath(b.play.id), true); else history.back() }

  useEffect(() => {
    let live = true
    getProgress(b.play.id).then(p => { progress.current = p }).catch(() => {}).finally(() => { if (live) session.start() })
    // Recorded voices carry on with the screen locked, so just listening needn't stop. A microphone does stop, and so does the device's own voice.
    let recorded = b.mode === 'listen' && !!voiceKit()
    if (b.mode === 'listen' && !recorded) audioKeys().then(have => { recorded = planScene(b.scene.items, b.play, b.settings, { includeMe: !b.gap }).every(p => have.has(p.key)) }, () => {})
    // Behind a locked screen only recorded voices can go on by themselves.
    whenInterrupted(() => session.pause(), () => { if (!document.hidden || recorded) session.resume() })
    const hide = () => { if (document.hidden && !recorded) session.pause() }
    document.addEventListener('visibilitychange', hide)
    return () => { live = false; whenInterrupted(); document.removeEventListener('visibilitychange', hide); session.stop(); if (getBooking() === b) clearBooking() }
  }, [session])
  useEffect(() => keepPlace(b, v), [b, v.at, v.step?.at, v.phase === 'finished'])
  useWakeLock(v.phase !== 'finished' && v.phase !== 'paused')

  if (v.phase === 'finished') return <Results b={b} v={v} progress={progress.current} lost={lost} onBack={back} />
  return <Live b={b} v={v} s={session} onLeave={back} />
}

/** Everything of mine that is said in one go from here, directions between included. `text` is all of it, or the part Build is on. */
function mySegs(items: Item[], item: LineItem, me: string[] | undefined, text: string): Seg[] {
  if (spoken(item).includes(text)) return segsFor(item.segs, text)
  const segs: Seg[] = []
  for (const i of items.slice(items.findIndex(x => x.id === item.id))) {
    if (!isLine(i)) segs.push({ k: 'dir', t: i.text })
    else if (isMine(i, me)) segs.push(...i.segs); else break
    if (segs.filter(s => s.k === 'say').map(s => s.t).join(' ').replace(/\s+/g, ' ').trim() === text) break
  }
  return segsFor(segs, text)
}
/** How many lines the others still have before my next one. */
function untilMine(items: Item[], at: number, me: string[] | undefined): number {
  let n = 0
  for (const i of items.slice(at)) { if (isMine(i, me) && spoken(i)) return n; if (isLine(i)) n++ }
  return n
}

/** An iPhone's keyboard covers the bottom of the page rather than shrinking it. This lifts the typing box clear. */
function useAboveKeyboard(on: boolean): CSSProperties {
  const [box, setBox] = useState<CSSProperties>({})
  useEffect(() => {
    const vv = window.visualViewport
    if (!on || !vv) return
    const fit = () => {
      const hidden = innerHeight - vv.height
      setBox(vv.scale > 1.01 || hidden < 80 ? {} : { top: vv.offsetTop, bottom: Math.max(0, hidden - vv.offsetTop) })
    }
    vv.addEventListener('resize', fit)
    vv.addEventListener('scroll', fit)
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit) }
  }, [on])
  return box
}

function Live({ b, v, s, onLeave }: { b: Booking; v: View; s: Session; onLeave: () => void }) {
  const [help, setHelpState] = useState<Help>(b.help)
  const setHelp = (h: Help) => { setHelpState(h); s.setHelp(h) }
  const [typed, setTyped] = useState('')
  const [noting, setNoting] = useState(false)
  const { update } = usePlay(b.play.id)
  const [noted, setNoted] = useState('')
  const [showLast, setShowLast] = useState(false)
  const me = b.play.me
  const item = v.item
  const mine = !!item && isMine(item, me)
  const who = item && isLine(item) ? item.who.map(w => b.play.characters.find(c => c.id === w)) : []
  const yours = mine && b.mode !== 'listen' && !v.cue
  const myTurn = v.phase === 'yours' || v.phase === 'checking'
  const colour = who[0] ? gel(who[0].colour) : PLAIN
  const text = v.target ?? (item && isLine(item) ? spoken(item) : item?.text ?? '')
  const paused = v.phase === 'paused' || v.phase === 'trouble'
  const segs = useMemo(() => (mine ? mySegs(b.scene.items, item, me, text) : []), [item, text])
  const { moreOfMine } = v, { skipToMine, finish } = s
  const through = b.mode === 'run' || b.mode === 'offbook'
  const counts = [b.lines && (!v.step || v.total > 1) && `${Math.min(v.at + 1, v.total)} of ${v.total}`, v.step && v.step.total > 1 && `step ${v.step.at + 1} of ${v.step.total}`]

  // What they typed goes with the line. Anything typed ahead, while the cue is still playing, stays.
  useEffect(() => (yours ? () => setTyped('') : undefined), [v.item, v.target])
  const typeBox = useRef<HTMLInputElement>(null)
  // Pressing a button takes the cursor away; it's wanted back for the next line.
  useEffect(() => { if (v.phase === 'yours' && !noting && (!document.activeElement || document.activeElement === document.body || document.activeElement instanceof HTMLButtonElement)) typeBox.current?.focus({ preventScroll: true }) }, [v.phase, v.item])
  const page = useRef<HTMLElement>(null)
  // A long speech may have been scrolled; the next line starts at the top.
  useLayoutEffect(() => { if (page.current) page.current.scrollTop = 0 }, [v.item, v.target, v.phase === 'feedback'])
  const box = useAboveKeyboard(!b.listener)
  /** Moving round by Tab: then Space belongs to the button in focus, not to the scene. */
  const tabbing = useRef(false)
  const keysRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keysRef.current = e => {
    if (noting) return
    if (e.key === 'Tab') tabbing.current = true
    if (e.repeat || (e.key === ' ' && tabbing.current && e.target instanceof HTMLButtonElement)) return
    // With nothing typed yet, Space still works the scene, and R asks for another go at the marks.
    const box = e.target instanceof HTMLInputElement && !!e.target.closest('.typing') && (e.key === 'Escape' || (!typed && (e.key === ' ' ? v.phase !== 'yours' : e.key.toLowerCase() === 'r' && v.phase === 'feedback')))
    if ((e.target instanceof HTMLInputElement && !box) || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key.toLowerCase()
    const act: Record<string, () => void> = {
      ' ': () => (v.phase === 'feedback' ? s.next() : v.phase === 'yours' ? s.done() : paused ? s.resume() : s.pause()),
      l: () => { if (yours && !b.live) s.prompt() }, arrowright: s.next, arrowleft: s.back, escape: onLeave, p: () => (paused ? s.resume() : s.pause()),
      r: () => { if (v.phase === 'feedback') s.again() },
    }
    if (act[k]) { e.preventDefault(); act[k]() }
  }
  useEffect(() => {
    const f = (e: KeyboardEvent) => keysRef.current(e), p = () => { tabbing.current = false }
    addEventListener('keydown', f)
    addEventListener('pointerdown', p)
    return () => { removeEventListener('keydown', f); removeEventListener('pointerdown', p) }
  }, [])

  const words = () => {
    if (!item) return null
    if (!isLine(item)) return <ItemText item={item} />
    if (!yours) return <ItemText item={item} />
    if (v.fade !== undefined) return <MyWords segs={segs} help="full" level={v.reveal === 2 ? 0 : v.fade} seed={item.id} />
    if (v.reveal === 2) return <MyWords segs={segs} help="full" seed={item.id} />
    // As printed, verse and all.
    if (help === 'full' && b.mode !== 'cues' && b.mode !== 'offbook' && !v.target) return <ItemText item={item} />
    return <MyWords segs={segs} help={b.mode === 'cues' || b.mode === 'offbook' ? 'hidden' : help} seed={item.id} />
  }
  const face = who[0], lips = useMemo(() => face && lipsFor(face), [face])
  const speaking = v.phase === 'playing' && !paused
  const len = text.length
  const size = len < 40 ? 'xl' : len < 110 ? 'l' : len < 260 ? 'm' : 's'
  return (
    <div className={`stage ${yours ? 'mine' : ''} ${v.phase} ${'bottom' in box ? 'kb' : ''}`} style={{ '--gel': colour, ...box } as CSSProperties}>
      <header>
        <IconBtn icon="close" label="Leave the scene" onClick={onLeave} />
        <div className="where"><b>{b.title}</b><span>{counts.filter(Boolean).join(', ')}</span></div>
        <Lamp v={v} yours={yours} s={s} typing={!b.listener} live={!!b.live} listening={b.mode === 'listen'} />
        <div className="track"><i style={{ width: `${100 * (v.step ? (v.at + v.step.at / v.step.total) / v.total : v.at / Math.max(1, v.total))}%` }} /></div>
      </header>

      {/* Not a live region while the scene runs: a screen reader would talk over the cast, and into the microphone. */}
      <main ref={page} aria-live={v.phase === 'feedback' ? 'polite' : 'off'}>
        {v.phase === 'feedback' && v.last ? <Feedback r={v.last} s={s} build={b.mode === 'build'} /> : (
          <>
            {v.before && isLine(v.before) && <p className="before"><b>{b.play.characters.find(c => c.id === (v.before as LineItem).who[0])?.name}</b> <ItemText item={v.before} /></p>}
            {face && lips && <Mouth key={face.id} lips={lips} colour={face.colour} className={size} open={yours && myTurn ? .3 : .16} talk={yours ? (v.phase === 'yours' && b.listener ? s.onLevel : speaking) : speaking} />}
            <h2>{who.length ? who.map(w => w?.name).join(' & ') : 'Stage direction'}{v.step && <span> {v.step.label}</span>}</h2>
            <p className={`said ${size}`}>{words()}</p>
            {v.reveal === 1 && yours && (v.fade !== undefined ? v.fade > 0 : help !== 'full' || b.mode !== 'run') && <p className="hint">{v.given?.mid ? 'Then' : 'Starts'}: “{v.given?.text ?? opening(text)}…”</p>}
            {v.partial && <p className="partial">{v.partial}</p>}
          </>
        )}
        {v.notice && <p className="notice" role="status">{v.notice}</p>}
        {v.trouble && <p className="notice" role="alert">{v.trouble}</p>}
      </main>

      <footer>
        {v.last && v.phase !== 'feedback' && b.mode !== 'build' && b.mode !== 'offbook' && (
          <button type="button" className={`last ${showLast ? 'open' : ''}`} aria-expanded={showLast} onClick={() => setShowLast(!showLast)}>
            <b>{v.last.grade.score}%</b> {v.last.grade.score >= 100 ? 'Your last line was word perfect' : showLast ? <Marked grade={v.last.grade} /> : <span className="slips">{slips(v.last)}</span>}
          </button>
        )}
        {/* Always there when typing: taking the box away between lines would put an iPhone's keyboard away too. */}
        {!b.listener && !b.live && b.mode !== 'listen' && (
          <form className="typing" onSubmit={e => { e.preventDefault(); if (v.phase === 'feedback') s.next(); else if (v.phase === 'yours' && typed.trim()) { setTyped(''); s.typed(typed) } }}>
            <input autoFocus ref={typeBox} onKeyDown={e => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }} aria-label="Type your line" placeholder={v.phase === 'yours' ? 'Type your line' : v.phase === 'feedback' ? 'Enter goes on, R tries again' : 'Wait for your cue'} value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" autoCorrect="off" spellCheck={false} /><Btn kind="main" type="submit" className={v.phase === 'feedback' ? 'vh' : ''} tabIndex={v.phase === 'feedback' ? -1 : undefined} aria-hidden={v.phase === 'feedback'} disabled={v.phase !== 'yours' && v.phase !== 'feedback'}>{v.phase === 'feedback' ? 'Go on' : 'Check'}</Btn>
          </form>
        )}
        {v.phase === 'feedback'
          ? <div className="acts"><Btn icon="again" onClick={s.again}>Again</Btn><Btn icon="ear" onClick={s.hear}>Hear it</Btn><Btn kind="main" onClick={s.next}>Next</Btn></div>
          : b.live ? (yours && myTurn ? <div className="acts"><Btn kind="main" onClick={s.done}>They’ve said it</Btn></div> : null)
          : yours && (myTurn || v.phase === 'playing' || v.phase === 'loading')
            ? <div className="acts"><Btn onClick={s.prompt}>{v.reveal === 0 ? 'Line!' : 'Give me all of it'}</Btn>{b.listener && <Btn kind="main" disabled={v.phase !== 'yours'} onClick={s.done}>{v.phase === 'checking' ? 'Checking…' : 'I’ve finished'}</Btn>}</div>
            : through && !yours && !moreOfMine && !v.cue ? <div className="ahead"><Late onClick={finish}>Finish here</Late></div>
            : through && !yours && moreOfMine && untilMine(b.scene.items, v.at, me) > 2 ? <div className="ahead"><Late onClick={skipToMine}>Skip to my next line</Late></div>
            : null}
        <div className="transport">
          <IconBtn icon="prev" label="Back a line" onClick={s.back} />
          <button type="button" className="big" aria-label={paused ? 'Carry on' : 'Pause'} onClick={() => (paused ? s.resume() : s.pause())} disabled={v.phase === 'feedback'}><Icon name={paused ? 'play' : 'pause'} size={30} /></button>
          <IconBtn icon="next" label="Skip this line" onClick={s.next} />
        </div>
        {b.directing && <Btn icon="edit" onClick={() => { if (v.phase !== 'yours' && !paused) s.pause(); setNoting(true) }}>{noted || 'Add a note'}</Btn>}
        {b.mode === 'run' && !b.live && <Segmented<Help> label="How much of your lines to show" value={help} onChange={setHelp} options={[{ v: 'full', t: 'Words' }, { v: 'initials', t: 'Letters' }, { v: 'hidden', t: 'Nothing' }]} />}
      </footer>
      {noting && <NoteEditor play={b.play} scene={b.scene} item={item} onClose={() => setNoting(false)}
        onSave={n => { setNoting(false); update(p => saveNote(p, n)).then(() => setNoted('Noted. Add another'), () => setNoted('That note couldn’t be saved')) }} />}
    </div>
  )
}
const slips = (r: Result) => {
  const w = r.grade.words.filter(x => x.s !== 'ok')
  if (!w.length) return 'You added a word or two'
  if (hopeless(r.grade)) return r.grade.said ? `You said “${r.grade.said}”` : 'I couldn’t make that out'
  return `You ${w.slice(0, 2).map(x => (x.s === 'missed' || !x.said ? `left out “${bare(x.t)}”` : `said “${x.said}” for “${bare(x.t)}”`)).join(', ')}${w.length > 2 ? `, and ${w.length - 2} more` : ''}`
}
const bare = (t: string) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/** The prompt desk's cue light: red for stand by, green for go, breathing with your voice while you speak. */
/** It comes up where “I’ve finished” was, so a press meant for that one doesn't count. */
function Late({ onClick, children }: { onClick: () => void; children: string }) {
  const [born] = useState(() => performance.now())
  return <Btn onClick={() => { if (performance.now() - born > 400) onClick() }}>{children}</Btn>
}

function Lamp({ v, yours, s, typing, live, listening }: { v: View; yours: boolean; s: Session; typing: boolean; live: boolean; listening: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => s.onLevel(n => ref.current?.style.setProperty('--level', n.toFixed(2))), [s])
  const go = v.phase === 'yours'
  const say = v.phase === 'trouble' ? 'Stopped' : v.phase === 'paused' ? 'Paused' : v.phase === 'loading' ? 'Fetching voice' : v.phase === 'checking' ? 'Checking' : v.phase === 'feedback' ? '' : go ? (live ? 'Their line' : typing ? 'Type it' : 'Go') : yours ? 'Your line' : listening || live ? '' : 'Stand by'
  return say ? <span ref={ref} className={`lamp ${go ? 'go' : ''}`} role="status"><i />{say}</span> : null
}

function Feedback({ r, build }: { r: Result; s: Session; build: boolean }) {
  return (
    <div className="fb">
      <h2>{r.grade.score}% <span>{r.prompted && !build ? 'with a prompt' : verdictWords(r.grade.score)}</span></h2>
      <p className="said m"><Marked grade={r.grade} /></p>
    </div>
  )
}

function Results({ b, v, progress, lost, onBack }: { b: Booking; v: View; progress: Map<string, LineProgress>; /** The marks couldn't be saved. */ lost: boolean; onBack: () => void }) {
  const { start, wait, sheet } = useStart(b.play.id)
  const last = new Map(v.results.map(r => [r.line.id, r]))
  // Missed cues come round until they're right, so the last go would always score well. The first go is the one that counts.
  const firsts = b.mode === 'cues', first = new Map([...v.results].reverse().map(r => [r.line.id, r]))
  const all = [...last.keys()].map(id => (firsts ? first : last).get(id)!)
  const words = all.reduce((n, r) => n + r.grade.words.length, 0)
  const score = words ? Math.floor(all.reduce((n, r) => n + r.grade.score * r.grade.words.length, 0) / words) : 0
  const missed = all.filter(r => r.grade.score < 95 || r.prompted), prompts = all.filter(r => r.prompted).length
  const allFine = [...last.values()].every(r => r.grade.score >= 95 && !r.prompted)
  const home = (l: LineItem) => b.play.scenes.find(s => s.items.some(i => i.id === l.id)) ?? b.scene
  const me = myParts(b.play)[0]
  const n = b.play.scenes.findIndex(s => s.id === b.scene.id)
  const nextScene = b.play.scenes.slice(n + 1).find(s => s.items.some((i: Item) => isMine(i, b.play.me)))
  // Lines that came round twice only need asking once.
  const againConfig = { ...b, settings: settingsFor(b.play), from: 0, step: undefined, lines: b.lines?.filter((x, i, a) => a.findIndex(y => y.line.id === x.line.id) === i) }
  if (b.mode === 'listen' || !all.length) return (
    <div className="page narrow end" style={{ '--gel': gel(me?.colour) } as CSSProperties}>
      <h1>{b.mode === 'listen' || b.live ? 'End of section' : 'Nothing marked this time'}</h1>
      <div className="row"><Btn kind="main" onClick={onBack}>Choose what’s next</Btn><Btn icon="again" disabled={wait} onClick={() => void start(againConfig, !b.listener)}>Play it again</Btn></div>
      {b.mode === 'listen' && !b.directing && nextScene && <Btn onClick={() => void start({ ...againConfig, scene: nextScene, title: nextScene.title, place: sectionKey(nextScene, b.mode) })}>Next section: {nextScene.title}</Btn>}{sheet}
    </div>
  )
  return (
    <div className="page end" style={{ '--gel': gel(me?.colour) } as CSSProperties}>
      <div className="banner score"><header className="top"><IconBtn icon="back" label="Back" onClick={onBack} /></header>
        {me && <div className="face"><Mouth lips={lipsFor(me)} colour={me.colour} open={.15 + score / 118} /></div>}
        <p className="big">{score}%</p>
        <h1>{score >= 100 && !prompts ? 'Word perfect.' : missed.length ? `${plural(missed.length, 'line')} to tidy up` : 'Nearly word perfect. Nothing to go over.'}</h1>
        <p>{plural(all.length, 'line')} marked{prompts ? `, ${plural(prompts, 'prompt')}` : ''}.{b.title === b.scene.title && ` ${b.title}.`}</p>
        {firsts && missed.length > 0 && <p>That’s your first go at each cue.{allFine && ' You had them all by the end.'}</p>}</div>
      {lost && <Note kind="warn">These marks couldn’t be saved, so they won’t count towards what you’ve learned. This device may be out of room.</Note>}
      <div className="row">
        {missed.length > 0 && <StartDrill play={b.play} lines={missed.map(r => ({ scene: home(r.line), line: r.line }))} title="Lines to tidy up" kind="main">Go over those now</StartDrill>}
        <Btn icon="again" kind={missed.length ? 'plain' : 'main'} disabled={wait} onClick={() => void start(againConfig, !b.listener)}>Run it again</Btn>
        <Btn onClick={onBack}>Done</Btn>
      </div>
      {sheet}
      <ul className="marks">
        {all.map(r => (
          <li key={r.line.id} className={r.grade.score >= 95 && !r.prompted ? 'fine' : ''}>
            <div className="n"><b>{r.grade.score}%</b>{r.prompted && <small>prompted</small>}{r !== last.get(r.line.id) && <small>then {last.get(r.line.id)!.grade.score}%</small>}{status(progress.get(r.line.id)) === 'solid' && <small>solid</small>}</div>
            <p><Marked grade={r.grade} /></p>
          </li>
        ))}
      </ul>
    </div>
  )
}
