/** Choosing how to rehearse a section. */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { asStaged, myLines, pickCues, sceneStats, status } from '../core/practice'
import type { Help, LineItem, Mode, Play, Scene } from '../core/types'
import { isLine, isMine } from '../core/types'
import { audioKeys } from '../store/db'
import { getSettings, setSettings } from '../store/settings'
import { estimate, planScene, type BuyProgress } from '../voice/lineaudio'
import { myParts, named, Tile } from './cast'
import { gel } from './gels'
import { go, playPath, plural, useKeys, usePlay, useSettings, useWakeLock, voiceKit } from './hooks'
import { arrows, Bar, Btn, Icon, IconBtn, Note, Segmented, Sheet, Toggle } from './kit'
import { Gone } from './play'
import { book, type Request } from './theatre'
import { ItemText } from './words'

export const MODES: { mode: Mode; name: string; what: string; go: string; icon: string }[] = [
  { mode: 'listen', name: 'Listen', what: 'Hear the whole section, your part included. Good for a first pass, or on the bus.', go: 'Play it', icon: 'ear' },
  { mode: 'build', name: 'Build it up', what: 'Your lines a phrase at a time, then joined together as the words fade away.', go: 'Start building', icon: 'stack' },
  { mode: 'run', name: 'Rehearse', what: 'The others speak, you answer. Your words stay on screen as much or as little as you like.', go: 'Start the scene', icon: 'talk' },
  { mode: 'cues', name: 'Cues only', what: 'Straight to each cue and your reply, weakest lines first. Missed ones come round again.', go: 'Start the cues', icon: 'cue' },
  { mode: 'offbook', name: 'Off book', what: 'No words, no stopping. Say “line” if you dry. You get a score at the end.', go: 'Start the run', icon: 'dark' },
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
      <div className="row"><Btn kind="main" onClick={() => void start(asking.b)}>Try the microphone again</Btn><Btn onClick={() => void start(asking.b, true)}>Type my lines instead</Btn></div>
    </Sheet>
  )
  return { start, wait, sheet }
}

export function StartDrill({ play, lines, title, mode = 'cues', kind = 'plain', children }: { play: Play; lines: { scene: Scene; line: LineItem }[]; title: string; mode?: 'cues' | 'build'; kind?: 'main' | 'plain'; children: ReactNode }) {
  const { start, wait, sheet } = useStart(play.id)
  return <><Btn kind={kind} disabled={wait || !lines.length} onClick={() => void start({ play, scene: lines[0].scene, lines, mode, help: 'hidden', settings: getSettings(), title })}>{children}</Btn>{sheet}</>
}

const LAST = 'offbook.last'
const allLast = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}') ?? {} } catch { return {} } }
/** The section they were last in, to go straight back to. */
export const lastScene = (playId: string): string | undefined => allLast()[playId]
const REMEMBER = 'offbook.how'
type How = { mode: Mode; help: Help; stop: boolean; gap: boolean }
const lastHow = (): How => { try { const h = { mode: 'run', help: 'full', stop: false, gap: false, ...JSON.parse(localStorage.getItem(REMEMBER) ?? '{}') }; return MODES.some(m => m.mode === h.mode) ? h : { ...h, mode: 'run' } } catch { return { mode: 'run', help: 'full', stop: false, gap: false } } }

export function ScenePage({ id, sceneId }: { id: string; sceneId: string }) {
  const { data } = usePlay(id)
  const settings = useSettings()
  const [how, setHowState] = useState(lastHow)
  const setHow = (h: Partial<How>) => setHowState(old => { const n = { ...old, ...h }; try { localStorage.setItem(REMEMBER, JSON.stringify(n)) } catch { /* only a convenience */ } return n })
  const { start, wait, sheet } = useStart(id)
  const [reading, setReading] = useState(false)
  const play = useMemo(() => data && asStaged(data.play), [data])
  useEffect(() => { try { localStorage.setItem(LAST, JSON.stringify({ ...allLast(), [id]: sceneId })) } catch { /* only a convenience */ } }, [id, sceneId])
  if (data === undefined) return <div className="page"><p className="muted">Opening…</p></div>
  if (!data || !play) return <Gone />
  const n = play.scenes.findIndex(s => s.id === sceneId), scene = play.scenes[n]
  if (!scene) return <Gone />
  const me = myParts(play)[0]
  const t = sceneStats(scene, play.me, data.progress), mine = myLines(scene, play.me)
  const m = MODES.find(x => x.mode === (mine.length ? how.mode : 'listen'))!
  const others = [...new Set(scene.items.filter(isLine).flatMap(l => l.who))].filter(w => !play.me?.includes(w)).map(w => play.characters.find(c => c.id === w)).filter(c => !!c)
  const begin = () => {
    const lines = m.mode === 'cues' ? pickCues(mine, data.progress, Date.now(), 999).map(line => ({ scene, line }))
      : m.mode === 'build' ? mine.filter(l => status(data.progress.get(l.id)) !== 'solid').concat(mine.every(l => status(data.progress.get(l.id)) === 'solid') ? mine : []).map(line => ({ scene, line })) : undefined
    void start({ play, scene, lines, mode: m.mode, help: m.mode === 'offbook' || m.mode === 'cues' ? 'hidden' : how.help, stopOnSlip: m.mode === 'run' && how.stop, gap: how.gap, settings: getSettings(), title: scene.title })
  }
  const move = (d: number) => { const s = play.scenes[n + d]; if (s) go(playPath(id, `scene/${encodeURIComponent(s.id)}`), true) }
  return (
    <div className="page" style={{ '--gel': gel(me?.colour) } as CSSProperties}>
      <header className="top"><IconBtn icon="back" label="Back to sections" onClick={() => go(playPath(id))} /><span className="spacer" />
        <IconBtn icon="prev" label="Previous section" disabled={n === 0} onClick={() => move(-1)} /><IconBtn icon="next" label="Next section" disabled={n === play.scenes.length - 1} onClick={() => move(1)} /></header>
      <div className="head">
      <div className="faces big" aria-hidden="true">{[...myParts(play).filter(c => scene.items.some(i => isLine(i) && i.who.includes(c.id))), ...others].slice(0, 7).map(c => <Tile key={c.id} c={c} />)}</div>
      <h1 className="title">{scene.title}</h1>
      {scene.summary && <p className="lead">{scene.summary}</p>}
      <p className="muted">{t.lines ? `${plural(t.lines, 'line')} of yours, ${t.solid} solid.` : 'You’re not in this one, so you can only listen.'}{others.length ? ` With ${named(others.map(c => c.name))}.`: ''}</p></div>

      <ul className="modes" role="radiogroup" aria-label="How to rehearse" onKeyDown={arrows}>
        {MODES.filter(x => mine.length || x.mode === 'listen').map(x => (
          <li key={x.mode}>
            <button type="button" role="radio" aria-checked={m.mode === x.mode} tabIndex={m.mode === x.mode ? 0 : -1} onClick={() => setHow({ mode: x.mode })}><Icon name={x.icon} size={26} /><b>{x.name}</b><span>{x.what}</span></button>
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
      <div className="startbar"><Btn kind="main" icon={m.mode === 'listen' ? 'play' : 'mic'} disabled={wait} onClick={begin}>{wait ? 'Waiting for the microphone…' : m.go}</Btn><Btn onClick={() => setReading(!reading)}>{reading ? 'Hide the script' : 'Read the script'}</Btn></div>
      {sheet}
      <Ready play={play} items={scene.items} includeMe={m.mode === 'listen' && !how.gap} />
      {reading && <div className="reader">{scene.items.map(i => <p key={i.id} className={isLine(i) ? (isMine(i, play.me) ? 'mine' : '') : 'd'}>{isLine(i) && <b>{i.who.map(w => play.characters.find(c => c.id === w)?.name).join(' & ')}</b>}<ItemText item={i} /></p>)}</div>}
    </div>
  )
}

/** What the voices for this will cost, and a way to get them all in before going somewhere without signal. */
export function Ready({ play, items, includeMe, onChange }: { play: Play; items: Scene['items']; includeMe: boolean; onChange?: () => void }) {
  const settings = useSettings(), keys = useKeys()
  const [have, setHave] = useState<Set<string>>()
  const [going, setGoing] = useState<BuyProgress>()
  const [said, setSaid] = useState('')
  const [ctl, setCtl] = useState<AbortController>()
  useWakeLock(!!going)
  // Credits shouldn't go on being spent with no Stop button in sight.
  useEffect(() => () => ctl?.abort(), [ctl])
  const plan = useMemo(() => planScene(items, play, settings, { includeMe }), [items, play, settings, includeMe])
  useEffect(() => { audioKeys().then(setHave, () => setHave(new Set())) }, [going === undefined])
  if (!keys.elevenlabs || !have || !plan.length || plan.some(p => !p.voice)) return null
  const e = estimate(plan, have)
  const make = async () => {
    const kit = voiceKit(); if (!kit) return
    const c = new AbortController(); setCtl(c); setSaid('')
    const r = await kit.audio.buyAll(plan, setGoing, c.signal)
    setGoing(undefined); setCtl(undefined); onChange?.()
    setSaid(r.stopped ? r.stopped.message : r.failed.length ? `${plural(r.failed.length, 'line')} couldn’t be made. ${r.failed[0].error.message}` : '')
  }
  return (
    <div className="readybox">
      {going ? <><p>Recording {going.done} of {plural(going.total, 'line')}… Stay on this page until it’s done.</p><Bar pct={100 * going.done / Math.max(1, going.total)} label="Recording voices" /><Btn onClick={() => ctl?.abort()}>Stop</Btn></>
        : e.toBuy ? <><p><b>{plural(e.toBuy, 'line')}</b> still to be recorded by the voices, about {e.credits.toLocaleString('en')} ElevenLabs credits. It happens as you go, once only.</p><Btn onClick={() => void make()}>Record them now</Btn></>
        : <p><Icon name="check" size={18} /> Every voice is saved on this device. Runs of this section cost nothing more.</p>}
      {said && <Note kind="warn">{said}</Note>}
    </div>
  )
}
