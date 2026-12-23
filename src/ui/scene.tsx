/** Choosing how to rehearse a section. */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { asStaged, cueFor, myLines, pickCues, sceneStats, status } from '../core/practice'
import type { Help, LineItem, LineProgress, Mode, Play, Scene } from '../core/types'
import { isLine, isMine, spoken } from '../core/types'
import { audioKeys, onClipSaved } from '../store/db'
import { setSettings, settingsFor } from '../store/settings'
import { pickEngine } from '../voice/listen'
import { estimate, planScene, type BuyProgress } from '../voice/lineaudio'
import { MyView } from './bio'
import { myParts, named, Tile } from './cast'
import { ActorNotes, DirectorScene } from './director'
import { gel } from './gels'
import { go, playPath, plural, useKeys, usePlay, useSettings, useSettingsFor, useWakeLock, voiceKit } from './hooks'
import { useCredits } from './credits'
import { arrows, Bar, Btn, Icon, IconBtn, Note, Segmented, Sheet, Toggle } from './kit'
import { Gone, NoSection } from './play'
import { findPlace, sectionKey, speechKey, type Found } from './resume'
import { book, deaf, setTypingNow, typingNow, type Request } from './theatre'
import { useBeingCast, useBeingDirected, useCasting } from './voices'
import { ItemText } from './words'

export const MODES: { mode: Mode; name: string; short: string; what: string; go: string; icon: string }[] = [
  { mode: 'listen', name: 'Listen', short: 'Hear the whole section, your part too', what: 'Hear the whole section, your part included. Good for a first pass, or on the bus.', go: 'Play it', icon: 'ear' },
  { mode: 'build', name: 'Build it up', short: 'Your lines, a phrase at a time', what: 'Your lines a phrase at a time, then joined together as the words fade away.', go: 'Start building', icon: 'stack' },
  { mode: 'run', name: 'Rehearse', short: 'They speak, you answer', what: 'The others speak, you answer. Your words stay on screen as much or as little as you like.', go: 'Start the scene', icon: 'talk' },
  { mode: 'cues', name: 'Cues only', short: 'Just each cue and your reply', what: 'Straight to each cue and your reply, weakest lines first. Missed ones come round again.', go: 'Start the cues', icon: 'cue' },
  { mode: 'offbook', name: 'Off book', short: 'No words, no stopping, a score at the end', what: 'No words, no stopping. Say “line” if you dry. You get a score at the end.', go: 'Start the run', icon: 'dark' },
]

/** Starts something and copes with a refused microphone. */
export function useStart(playId: string) {
  const [asking, setAsking] = useState<{ b: Request; why: string }>()
  const [wait, setWait] = useState(false)
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  const start = async (b: Request, type = false) => {
    setWait(true)
    try { if (await book(b, type, () => here.current)) { setAsking(undefined); go(playPath(playId, 'stage')) } } catch (e) { setAsking({ b, why: (e as Error).message }) }
    setWait(false)
  }
  const sheet: ReactNode = asking && (
    <Sheet title="I can’t hear you yet" onClose={() => setAsking(undefined)}>
      <p>{asking.why}</p>
      <p className="muted small">If you type, I’ll stick with typing until you close the app. To always type, or to go back to the microphone, look under “Listening to you” in Settings.</p>
      <div className="row"><Btn kind="main" onClick={() => void start(asking.b)}>Try the microphone again</Btn><Btn onClick={() => { setTypingNow(true); void start(asking.b, true) }}>Type my lines instead</Btn></div>
    </Sheet>
  )
  return { start, wait, sheet }
}

export function StartDrill({ play, lines, title, mode = 'cues', kind = 'plain', keep, children }: { play: Play; lines: { scene: Scene; line: LineItem }[]; title: string; mode?: 'cues' | 'build'; kind?: 'main' | 'plain'; /** Remember how far they get with this one line, and offer to go on from there. */ keep?: boolean; children: ReactNode }) {
  const { start, wait, sheet } = useStart(play.id), finding = useBeingCast(play.id)
  const place = keep && lines[0] ? speechKey(lines[0].line) : undefined, found = place ? findPlace(play, lines[0].scene, place) : undefined
  const go = (from = 0, step?: number) => void start({ play, scene: lines[0].scene, lines, mode, help: 'hidden', settings: settingsFor(play), title, from, step, place })
  const off = wait || finding || !lines.length
  return (
    <>
      {found?.step && <Btn kind={kind} disabled={off} onClick={() => go(0, found.step)}>Carry on from step {found.step + 1}</Btn>}
      <Btn kind={found?.step ? 'plain' : kind} disabled={off} onClick={() => go()}>{found?.step ? 'Start over' : children}</Btn>{sheet}
    </>
  )
}

const LAST = 'offbook.last'
const allLast = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}') ?? {} } catch { return {} } }
/** The section they were last in, to go straight back to. */
export const lastScene = (playId: string): string | undefined => allLast()[playId]
const REMEMBER = 'offbook.how'
type How = { mode: Mode; help: Help; stop: boolean; gap: boolean }
const lastHow = (): How => { try { const h = { mode: 'run', help: 'full', stop: false, gap: false, ...JSON.parse(localStorage.getItem(REMEMBER) ?? '{}') }; return MODES.some(m => m.mode === h.mode) ? h : { ...h, mode: 'run' } } catch { return { mode: 'run', help: 'full', stop: false, gap: false } } }

/** What to start for a section, from the top or from where they stopped. `play` must be the staged one. */
function plan(play: Play, scene: Scene, mode: Mode, how: How, progress: Map<string, LineProgress>, found?: Found): Request {
  const mine = myLines(scene, play.me), solid = (l: LineItem) => status(progress.get(l.id)) === 'solid'
  const lines = mode === 'cues' ? pickCues(mine, progress, Date.now(), 999) : mode === 'build' ? (mine.every(solid) ? mine : mine.filter(l => !solid(l))) : undefined
  return {
    play, scene, mode, lines: found?.lines ?? lines?.map(line => ({ scene, line })), from: found?.from ?? 0, step: found?.step,
    help: mode !== 'run' ? 'hidden' : how.help, stopOnSlip: mode === 'run' && how.stop, gap: how.gap, settings: settingsFor(play), title: scene.title, place: sectionKey(scene, mode),
  }
}
/** The run of this section they left most recently, ready to start again from there. */
export function lastRun(play: Play, scene: Scene, progress: Map<string, LineProgress>): Request | undefined {
  const mine = myLines(scene, play.me).length
  const best = MODES.filter(m => mine || m.mode === 'listen').flatMap(m => { const found = findPlace(play, scene, sectionKey(scene, m.mode)); return found ? [{ m, found }] : [] }).sort((a, b) => b.found.when - a.found.when)[0]
  return best && plan(play, scene, best.m.mode, lastHow(), progress, best.found)
}

export function ScenePage({ id, sceneId }: { id: string; sceneId: string }) {
  const { data, update } = usePlay(id)
  const casting = useCasting(data?.play, update), finding = useBeingCast(id)
  const settings = useSettings()
  const [how, setHowState] = useState(lastHow)
  const setHow = (h: Partial<How>) => setHowState(old => { const n = { ...old, ...h }; try { localStorage.setItem(REMEMBER, JSON.stringify(n)) } catch { /* only a convenience */ } return n })
  const { start, wait, sheet } = useStart(id)
  const [reading, setReading] = useState(false)
  const script = useRef<HTMLDivElement>(null)
  // It opens below everything else, so go to it.
  useEffect(() => { if (reading) script.current?.scrollIntoView?.({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [reading])
  const play = useMemo(() => data && asStaged(data.play), [data])
  useEffect(() => { try { localStorage.setItem(LAST, JSON.stringify({ ...allLast(), [id]: sceneId })) } catch { /* only a convenience */ } }, [id, sceneId])
  if (data === undefined) return <div className="page"><p className="muted">Opening…</p></div>
  if (!data || !play) return <Gone />
  const n = play.scenes.findIndex(s => s.id === sceneId), scene = play.scenes[n]
  if (!scene) return <NoSection id={id} />
  if (data.play.view === 'director') return <DirectorScene key={sceneId} play={{ ...data.play, me: undefined }} scene={scene} update={update} />
  const me = myParts(play)[0]
  const t = sceneStats(scene, play.me, data.progress), mine = myLines(scene, play.me)
  const m = MODES.find(x => x.mode === (mine.length ? how.mode : 'listen'))!
  const others = [...new Set(scene.items.filter(isLine).flatMap(l => l.who))].filter(w => !play.me?.includes(w)).map(w => play.characters.find(c => c.id === w)).filter(c => !!c)
  const found = findPlace(play, scene, sectionKey(scene, m.mode))
  const begin = (from?: Found) => void start(plan(play, scene, m.mode, how, data.progress, from))
  // In Cues and Build whatever comes before my line is spoken, even if it's mine too. In a run that goes only for a line that opens the section.
  const opens = scene.items.find(i => isLine(i) && spoken(i)), cued = m.mode === 'cues' || m.mode === 'build' ? mine : m.mode === 'run' || m.mode === 'offbook' ? mine.filter(l => l === opens) : []
  const cues = cued.flatMap(l => cueFor(scene, l.id, play.me, play).filter(isLine).slice(m.mode === 'run' || m.mode === 'offbook' ? -1 : 0))
  const icon = m.mode === 'listen' ? 'play' : 'mic', busy = finding ? 'Finding voices…' : wait ? 'Waiting for the microphone…' : ''
  const mute = m.mode === 'listen' && silent(scene, settings.readDirections)
  const move = (d: number) => { const s = play.scenes[n + d]; if (s) go(playPath(id, `scene/${encodeURIComponent(s.id)}`), true) }
  return (
    <div className="page" style={{ '--gel': gel(me?.colour) } as CSSProperties}>
      <header className="top"><IconBtn icon="back" label="Back to sections" onClick={() => go(playPath(id))} /><span className="spacer" />
        <IconBtn icon="prev" label="Previous section" disabled={n === 0} onClick={() => move(-1)} /><IconBtn icon="next" label="Next section" disabled={n === play.scenes.length - 1} onClick={() => move(1)} /></header>
      <div className="head">
      <div className="faces big" aria-hidden="true">{[...myParts(play).filter(c => scene.items.some(i => isLine(i) && i.who.includes(c.id))), ...others].slice(0, 7).map(c => <Tile key={c.id} c={c} />)}</div>
      <h1 className="title">{scene.title}</h1>
      <MyView play={play} scene={scene} />
      <p className="muted">{t.lines ? `${plural(t.lines, 'line')} of yours, ${t.solid} solid.` : 'You’re not in this one, so you can only listen.'}{others.length ? ` With ${named(others.map(c => c.name))}.`: ''}</p></div>

      <ul className="modes" role="radiogroup" aria-label="How to rehearse" onKeyDown={arrows}>
        {MODES.filter(x => mine.length || x.mode === 'listen').map(x => (
          <li key={x.mode}>
            <button type="button" role="radio" aria-checked={m.mode === x.mode} tabIndex={m.mode === x.mode ? 0 : -1} onClick={() => setHow({ mode: x.mode })}><Icon name={x.icon} size={26} /><b>{x.name}</b><span>{!mine.length ? 'Hear the whole section. Good for getting to know the play, or on the bus.' : m.mode === x.mode ? x.what : x.short}</span></button>
            {m.mode === x.mode && (
              <div className="opts">
                {x.mode === 'run' && <><Segmented<Help> label="How much of your lines to show" value={how.help} onChange={help => setHow({ help })} options={[{ v: 'full', t: 'All my words' }, { v: 'initials', t: 'First letters' }, { v: 'hidden', t: 'Nothing' }]} />
                  <Toggle label="Stop me when I slip" hint="Shows what went wrong before the scene goes on" on={how.stop} onChange={stop => setHow({ stop })} /></>}
                {x.mode === 'listen' && !!mine.length && <Toggle label="Leave a gap for my lines" hint="Silence, timed to fit, instead of a voice" on={how.gap} onChange={gap => setHow({ gap })} />}
                {x.mode !== 'build' && x.mode !== 'cues' && <Toggle label="Read the stage directions" hint="In a voice of their own" on={settings.readDirections} onChange={readDirections => setSettings({ readDirections })} />}
              </div>
            )}
          </li>
        ))}
      </ul>
      {casting.problem && <Note kind="warn">{casting.problem}</Note>}
      <div className={`startbar ${found ? 'two' : ''}`}>
        {/* In Cues the words would give the answer away. */}
        {found && <Btn kind="main" icon={icon} disabled={!!busy} onClick={() => begin(found)}>{busy || (m.mode === 'cues' ? `Carry on, ${plural(found.left, 'line')} to go` : `Carry on from “${found.words}”`)}</Btn>}
        <Btn kind={found ? 'plain' : 'main'} icon={found ? 'again' : icon} disabled={!!busy || mute} onClick={() => begin()}>{found ? 'Start over' : busy || m.go}</Btn>
        <Btn onClick={() => setReading(!reading)}>{reading ? 'Hide the script' : 'Read the script'}</Btn>
      </div>
      {mute && <p className="muted">{MUTE}</p>}
      {sheet}
      <ActorNotes play={play} ids={play.me ?? []} sceneId={sceneId} />
      <Ready play={play} items={scene.items} cues={cues} includeMe={m.mode === 'listen' && !how.gap} />
      {reading && <div className="reader" ref={script}>{scene.items.map(i => <p key={i.id} className={isLine(i) ? (isMine(i, play.me) ? 'mine' : '') : 'd'}>{isLine(i) && <b>{i.who.map(w => play.characters.find(c => c.id === w)?.name).join(' & ')}</b>}<ItemText item={i} /></p>)}</div>}
    </div>
  )
}

/** Nobody speaks in it, so with the directions off there would be nothing to hear. */
export const silent = (scene: Scene, directions: boolean) => !directions && !scene.items.some(i => isLine(i) && spoken(i))
export const MUTE = 'Nobody speaks in this one. Turn on “Read the stage directions” to hear it.'

/** What the voices for this will cost, and a way to get them all in before going somewhere without signal. */
export function Ready({ play, items, includeMe, cues, note, onChange, onBusy }: { play: Play; items: Scene['items']; includeMe: boolean; /** Lines spoken as cues whoever says them. */ cues?: Scene['items']; /** Something to add once it's all recorded. */ note?: string; onChange?: () => void; onBusy?: (yes: boolean) => void }) {
  const settings = useSettingsFor(play), keys = useKeys()
  const [have, setHave] = useState<Set<string>>()
  const [going, setGoing] = useState<BuyProgress>()
  const [said, setSaid] = useState('')
  const [ctl, setCtl] = useState<AbortController>()
  useWakeLock(!!going)
  const finding = useBeingCast(play.id), directing = useBeingDirected(play.id)
  const plan = useMemo(() => [...planScene(items, play, settings, { includeMe }), ...(cues ? planScene(cues, play, settings, { includeMe: true }) : [])], [items, cues, play, settings, includeMe]), which = useMemo(() => plan.map(p => p.key).join('\n'), [plan])
  // Credits shouldn't go on being spent with no Stop button in sight, nor on a voice that has just been changed.
  useEffect(() => () => ctl?.abort(), [ctl, which])
  useEffect(() => { audioKeys().then(setHave, () => setHave(new Set())) }, [going === undefined])
  // Made somewhere else on the page: "Hear a line", another take, the share sheet.
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | undefined
    const off = onClipSaved(() => { clearTimeout(soon); soon = setTimeout(() => { audioKeys().then(setHave, () => {}) }, 400) })
    return () => { clearTimeout(soon); off() }
  }, [])
  // What went wrong was with the voices as they were.
  useEffect(() => setSaid(''), [which])
  const credits = useCredits(), left = typeof credits === 'object' ? credits.left : undefined
  if (!keys.elevenlabs || !have || !plan.length || plan.some(p => !p.voice)) return null
  const e = estimate(plan, have)
  const make = async () => {
    const kit = voiceKit(); if (!kit) return
    const c = new AbortController(); setCtl(c); setSaid(''); onBusy?.(true)
    const r = await kit.audio.buyAll(plan, setGoing, c.signal)
    setGoing(undefined); setCtl(undefined); onBusy?.(false); onChange?.()
    setSaid(r.stopped ? r.stopped.message : r.failed.length ? `${plural(r.failed.length, 'line')} couldn’t be made. ${r.failed[0].error.message}` : '')
  }
  return (
    <div className="readybox">
      {going ? <><p>Recording {going.done} of {plural(going.total, 'line')}… Stay on this page until it’s done.</p><Bar pct={100 * going.done / Math.max(1, going.total)} label="Recording voices" /><Btn onClick={() => ctl?.abort()}>Stop</Btn></>
        : e.toBuy ? <><p><b>{plural(e.toBuy, 'line')}</b> still to be recorded by the voices, about {e.credits.toLocaleString('en')} ElevenLabs credits. {left === undefined ? '' : left < e.credits ? <><b>You have {left.toLocaleString('en')} left, which isn’t enough for all of it.</b> </> : `You have ${left.toLocaleString('en')} left. `}It happens as you go, once only.</p><Btn disabled={finding || directing} onClick={() => void make()}>{finding ? 'Finding voices…' : 'Record them now'}</Btn></>
        : <p><Icon name="check" size={18} /> {!includeMe && play.me?.length && !typingNow() && pickEngine(settings, !deaf()) === 'elevenlabs' ? 'The other voices are all saved on this device. Only listening to you and giving you a line use credits now, and very few.' : note ? 'The other voices are all saved on this device.' : !includeMe && play.me?.length ? 'The other voices are all saved on this device. Only giving you a line uses credits now, and very few.' : 'Every voice for this is saved on this device, so playing it costs nothing more.'}{note && ` ${note}`}</p>}
      {said && <Note kind="warn">{said}</Note>}
    </div>
  )
}
