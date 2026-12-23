/** Who sounds like what: automatic casting, and changing it by hand. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { PACES, rateFor } from '../core/types'
import type { Age, CastVoice, Character, Gender, Item, Play, VoiceBrief } from '../core/types'
import { asStaged } from '../core/practice'
import { isLine, spoken } from '../core/types'
import { estimateDirecting, withNotes, withoutNotes } from '../importer/direct'
import { applyCast, candidates, castPlay } from '../voice/casting'
import { audioKeys } from '../store/db'
import { settingsFor } from '../store/settings'
import { keysFor, planScene } from '../voice/lineaudio'
import { AboutSheet, LookSheet, Study } from './bio'
import { CreditsLeft } from './credits'
import { byLines } from './cast'
import { gel, PLAIN } from './gels'
import { lipsFor, Mouth, type Lips } from './mouth'
import { importer, lineAudio, plural, voiceKit, useKeys, useSettingsFor, useWakeLock } from './hooks'
import { Bar, Btn, Icon, Note, Segmented, Sheet } from './kit'
import { Ready } from './scene'
import { player } from './theatre'

type Update = (f: (p: Play) => Play) => Promise<void>

/** A voice picked by hand while casting was under way stays picked. */
const castAround = (p: Play, r: Parameters<typeof applyCast>[1]): Play => {
  const next = applyCast(p, r)
  return {
    ...next,
    characters: next.characters.map((c, i) => (p.characters[i].voice?.chosen ? p.characters[i] : c)),
    narrator: p.narrator.voice?.chosen ? p.narrator : next.narrator,
  }
}
/** Plays being cast now. It carries on if they leave the page, so coming back must not start it again. */
const underway = new Map<string, Promise<unknown>>()
const watching = new Set<() => void>()
const tell = () => { for (const f of [...watching]) f() }
/** True while the play's voices are being chosen. A run started then would use this device's own voices all the way through. */
export const useBeingCast = (playId: string) => useSyncExternalStore(f => { watching.add(f); return () => { watching.delete(f) } }, () => underway.has(playId))

const writing = new Set<string>()
const setWriting = (playId: string, on: boolean) => { if (on) writing.add(playId); else writing.delete(playId); tell() }
/** True while Claude is writing acting notes. A line recorded before its note arrives would have to be recorded again. */
export const useBeingDirected = (playId: string) => useSyncExternalStore(f => { watching.add(f); return () => { watching.delete(f) } }, () => writing.has(playId))

/** Casts anyone without a voice, once a key is there. */
export function useCasting(play: Play | undefined, update: Update) {
  const keys = useKeys()
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const cast = async (again = false) => {
    const kit = voiceKit()
    if (!play || !kit) return
    setProblem('')
    setBusy('Finding voices…')
    const before = underway.get(play.id)
    if (before) { await before; return setBusy('') }
    let over = () => {}
    underway.set(play.id, new Promise<void>(ok => { over = ok }))
    tell()
    try {
      const from = again ? { ...play, characters: play.characters.map(c => (c.voice?.chosen ? c : { ...c, voice: undefined })), narrator: play.narrator.voice?.chosen ? play.narrator : { ...play.narrator, voice: undefined } } : play
      const r = await castPlay(from, kit.client, p => setBusy(`Finding voices: ${p.done} of ${p.total}`))
      if (r.problem && ['bad-key', 'network'].includes(r.problem.kind)) setProblem(r.problem.message)
      // Voices that suit them are not worth losing to a bad moment at ElevenLabs.
      else if (r.problem && again) setProblem(`${r.problem.message} Everyone keeps the voice they had.`)
      else {
        await update(p => castAround(p, r))
        if (r.problem) setProblem(`${r.problem.message} I used a standard set of voices for now.`)
      }
    } catch (e) { setProblem((e as Error).message) }
    underway.delete(play.id)
    tell()
    over()
    setBusy('')
  }
  const missing = !!play && (play.characters.some(c => !c.voice) || !play.narrator.voice)
  useEffect(() => { if (keys.elevenlabs && missing) void cast() }, [keys.elevenlabs, missing, play?.id])
  return { busy, problem, cast }
}

const WHOSE: Record<Gender, Record<Age, string>> = {
  female: { child: 'girl’s', young: 'young woman’s', middle: 'woman’s', old: 'older woman’s' },
  male: { child: 'boy’s', young: 'young man’s', middle: 'man’s', old: 'older man’s' },
  neutral: { child: 'child’s', young: 'young', middle: '', old: 'older' },
}
/** "A bright, precise girl’s voice, Canadian". */
export function briefWords(b: VoiceBrief): string {
  const traits = b.traits.map(t => t.trim().replace(/[.,;]+$/, '')).filter(Boolean).map(t => (/^\p{Lu}\p{Ll}/u.test(t) && t !== b.accent ? t[0].toLowerCase() + t.slice(1) : t))
  // One word goes in front of the voice. "A slight lisp" has to follow it.
  const before = traits.filter(t => !/\s/.test(t)), after = traits.filter(t => /\s/.test(t))
  const it = [before.join(', '), WHOSE[b.gender][b.age], 'voice'].filter(Boolean).join(' ')
  return [`${/^([aeio]|u(?!ni|se|su|k)|ho(nest|ur))/i.test(it) ? 'An' : 'A'} ${it}`, b.accent?.trim(), ...after].filter(Boolean).join(', ')
}

/** Hearing one line on its own, outside a scene. */
export function useHear(play: Play) {
  const settings = useSettingsFor(play)
  const [state, setState] = useState<{ id: string; at: 'fetching' | 'speaking' }>()
  const [said, setSaid] = useState('')
  /** Only the last one asked for may speak, and none once they've left: a scene may have started. */
  const turn = useRef(0)
  useEffect(() => () => { turn.current++; player.stop() }, [])
  /** `kept` is called once the recording is safely in, before it's heard. Without it, nothing is known to have been made. */
  async function hear(item: Item, id = item.id, kept?: () => unknown) {
    const mine = ++turn.current, here = () => mine === turn.current
    setSaid('')
    player.stop()
    player.unlock()
    // In the pieces the scene will use, less the directions between them.
    const plan = planScene([item], { ...play, me: undefined }, isLine(item) ? settings : { ...settings, readDirections: true }).filter(c => !isLine(item) || c.kind === 'line')
    try {
      if (kept) {
        setState({ id, at: 'fetching' })
        await Promise.all(plan.map(c => lineAudio().ensure(c)))
        await kept()
        if (!here()) return
      }
      for (const clip of plan) {
        setState({ id, at: 'fetching' })
        const blob = clip.voice ? await (voiceKit() ? lineAudio().ensure(clip) : lineAudio().saved(clip)) : undefined
        if (!here()) return
        setState({ id, at: 'speaking' })
        const rate = rateFor(settings.speed, clip.pace)
        if (blob) await player.play(blob, { rate })
        else await player.speak(clip.plain, clip.brief, clip.voiceIndex, rate)
        if (!here()) return
      }
    } catch (e) { if (here()) setSaid((e as Error).message) }
    if (here()) setState(undefined)
  }
  return { hear, said, busy: state?.at === 'fetching', state }
}

function sampleItem(play: Play, id?: string): Item {
  const items = play.scenes.flatMap(s => s.items)
  if (!id) return { id: 'try', kind: 'dir', text: items.flatMap(i => (i.kind === 'dir' && i.text.length > 40 ? [i.text] : []))[0]?.slice(0, 140) ?? 'The lights come up slowly.' }
  const all = items.filter(isLine).filter(l => l.who[0] === id && spoken(l) && !l.cut), fits = all.filter(l => spoken(l).length > 35 && spoken(l).length < 110)
  // One with something to act, if there is one.
  return fits.find(l => l.acting?.includes('[')) ?? fits[0] ?? all[0] ?? { id: 'try', kind: 'line', who: [id], segs: [{ k: 'say', t: 'Hello.' }] }
}

export function Cast({ play, update, casting }: { play: Play; update: Update; casting: ReturnType<typeof useCasting> }) {
  const keys = useKeys()
  const [recording, setRecording] = useState(false), directing = useBeingDirected(play.id)
  const [open, setOpen] = useState<string>(), [look, setLook] = useState<string>(), [about, setAbout] = useState<string>(), [lost, setLost] = useState(false)
  const { hear, said, state } = useHear(play)
  const staged = useMemo(() => asStaged(play), [play]), everything = useMemo(() => staged.scenes.flatMap(s => s.items), [staged])
  const order = useMemo(() => byLines(play).map(r => r.c.id), [play]), rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length)
  const reader = play.characters.find(c => c.id === about)
  /** Whether it came with recorded voices. */
  const [brought, setBrought] = useState<boolean>()
  useEffect(() => { let on = true; audioKeys().then(have => { if (on) setBrought([...keysFor(play, settingsFor(play))].some(k => have.has(k))) }, () => { if (on) setBrought(false) }); return () => { on = false } }, [play])
  const rows: { id: string; name: string; brief: VoiceBrief; voice?: CastVoice; colour: string; about?: string; lips?: Lips; n?: number; pace?: number }[] = [
    // Mine first, then whoever says the most.
    ...[...play.characters].sort((a, b) => Number(!!play.me?.includes(b.id)) - Number(!!play.me?.includes(a.id)) || rank(a.id) - rank(b.id)).map(c => ({ id: c.id, name: c.name, brief: c.brief, voice: c.voice, colour: gel(c.colour), about: c.description, lips: lipsFor(c), n: c.colour, pace: c.pace })),
    { id: '', name: 'Stage directions', brief: play.narrator.brief, voice: play.narrator.voice, colour: PLAIN, pace: play.narrator.pace },
  ]
  const row = rows.find(r => r.id === open)
  return (
    <section>
      {casting.busy && <Note>{casting.busy}</Note>}
      {casting.problem && <Note kind="warn">{casting.problem}</Note>}
      {said && <Note kind="warn">{said}</Note>}
      {lost && <Note kind="warn">That speed couldn’t be saved. This device may be out of room.</Note>}
      {!keys.elevenlabs && brought && <Note>You’ll hear the voices that were recorded for this play. To change one, or record any that are missing, you’d need an ElevenLabs key of your own. <a href="#/settings">Add your key</a></Note>}
      {!keys.elevenlabs && brought === false && <Note>Add your ElevenLabs key and I’ll cast everyone from the descriptions below. For now you’ll hear this device’s voices. <a href="#/settings">Add your key</a></Note>}
      <CreditsLeft />
      <Direction play={play} update={update} wait={recording} recorded={!!brought} />
      <Study play={play} update={update} />
      <ul className="cast">
        {rows.map(r => (
          <li key={r.id} style={{ '--gel': r.colour } as CSSProperties}>
            <div className="tile">{r.lips ? <Mouth lips={r.lips} colour={r.n} talk={state?.id === r.id && state.at === 'speaking'} /> : <Icon name="book" size={34} />}</div>
            <div>
              <h3>{r.name} {r.id && play.me?.includes(r.id) ? <span className="you">you</span> : null}</h3>
              {r.about && <p>{r.about}</p>}
              <p className="muted small">{briefWords(r.brief)}.</p>
              {r.voice && <p className="voice"><b>{r.voice.name}</b>{r.voice.chosen ? ' (your choice)' : r.voice.reason ? ` ${r.voice.reason}` : ''}</p>}
              <Pace name={r.name} pace={r.pace} onStep={by => { update(p => stepPace(p, r.id, by)).then(() => setLost(false), () => setLost(true)) }} />
              <div className="row">
                <Btn icon="ear" aria-label={`Hear a line from ${r.name}`} onClick={() => void hear(sampleItem(play, r.id || undefined), r.id)}>{state?.id === r.id && state.at === 'fetching' ? 'Fetching…' : 'Hear a line'}</Btn>
                <Btn aria-label={`${keys.elevenlabs ? 'Change voice' : 'Edit description'} for ${r.name}`} onClick={() => setOpen(r.id)}>{keys.elevenlabs ? 'Change voice' : 'Edit description'}</Btn>
                {r.id && <Btn aria-label={`Change the mouth for ${r.name}`} onClick={() => setLook(r.id)}>Change mouth</Btn>}
                {r.id && play.characters.find(c => c.id === r.id)?.bio && <Btn aria-label={`About ${r.name}`} onClick={() => setAbout(r.id)}>About them</Btn>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {keys.elevenlabs && <Btn icon="again" disabled={!!casting.busy || recording || directing} onClick={() => void casting.cast(true)}>Cast everyone again</Btn>}
      <Ready play={staged} items={everything} includeMe={false} onBusy={setRecording} note={play.me?.length ? 'Where one of your own lines cues the next, Cues only records that one as well.' : undefined} />
      {look && <LookSheet play={play} id={look} update={update} onClose={() => setLook(undefined)} />}
      {reader && <AboutSheet play={play} c={reader} onClose={() => setAbout(undefined)} />}
      {row && <Picker play={play} id={row.id} name={row.name} brief={row.brief} voice={row.voice} update={update} onClose={() => setOpen(undefined)} />}
    </section>
  )
}

/** Works from what is saved, not from what is on screen, so quick taps all count. */
const stepPace = (p: Play, id: string, by: number): Play => {
  const to = <T extends { pace?: number }>({ pace: was = 1, ...x }: T) => {
    const pace = Math.round(Math.min(PACES.max, Math.max(PACES.min, was + by)) * 10) / 10
    // 1 is kept too: it is what they chose, and has to outlast an older speed from another device.
    return { ...x, pace } as T
  }
  return id ? { ...p, characters: p.characters.map(c => (c.id === id ? to(c) : c)) } : { ...p, narrator: to(p.narrator) }
}
/** Two buttons, because a slider in a long list gets moved by a thumb that was only scrolling. */
function Pace({ name, pace = 1, onStep }: { name: string; pace?: number; onStep: (by: number) => void }) {
  return (
    <div className="pace" role="group" aria-label={`Speed for ${name}`}>
      <span>Speed</span>
      <button type="button" aria-label={`Slower: ${name}`} disabled={pace <= PACES.min} onClick={() => onStep(-PACES.step)}>−</button>
      <output aria-live="polite">{pace.toFixed(1)}×</output>
      <button type="button" aria-label={`Faster: ${name}`} disabled={pace >= PACES.max} onClick={() => onStep(PACES.step)}>+</button>
    </div>
  )
}

/** Acting notes for a play that came without them, from Claude. */
function Direction({ play, update, wait, recorded }: { play: Play; update: Update; /** Lines are being recorded, and notes would change them. */ wait: boolean; recorded: boolean }) {
  const keys = useKeys(), settings = useSettingsFor(play), bare = useMemo(() => withoutNotes(play), [play])
  const [at, setAt] = useState<number>()
  const [problem, setProblem] = useState('')
  const stop = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => stop.current?.abort(), [])
  useWakeLock(at !== undefined)
  const all = useMemo(() => play.scenes.flatMap(s => s.items).filter(i => isLine(i) && !i.cut && spoken(i)).length, [play])
  // A line or two changed since is not worth a fuss.
  if (at === undefined && bare < Math.max(8, all * .05)) return null
  // Only ElevenLabs voices act on the notes, and only when asked to.
  if (at === undefined && (!keys.elevenlabs || settings.acting === 'plain')) return null
  const run = async () => {
    const ctl = stop.current = new AbortController()
    setProblem(''); setAt(0); setWriting(play.id, true)
    // Every part is saved as it lands, because it has been paid for. If one can't be, there's no sense paying for more.
    let saved: Promise<unknown> = Promise.resolve()
    try {
      const { directPlay } = await importer()
      await directPlay(play, { apiKey: keys.anthropic, signal: ctl.signal, onProgress: p => setAt(p.fraction), onPart: notes => { saved = update(p => withNotes(p, notes)); saved.catch(() => ctl.abort()) } })
    } catch (e) { if (!ctl.signal.aborted) setProblem((e as Error).message) }
    await saved.catch(() => setProblem('The notes couldn’t be saved. This device may be out of room.'))
    setWriting(play.id, false); setAt(undefined)
  }
  return (
    <Note>
      {at !== undefined ? <><p>Claude is working through the scenes, writing an acting note for each line. Stay on this page until it’s done.</p><Bar pct={at * 100} label="Writing acting notes" /><div className="row"><Btn onClick={() => stop.current?.abort()}>Stop</Btn></div></> : (
        <><p><b>Want them to act it?</b> At the moment the voices go by {bare >= all * .9 ? 'the words alone' : `the words alone on ${plural(bare, 'line')}`}. Claude can read the scenes and write them a note on how to play each line. It’s optional, and comes to about ${estimateDirecting(play).toFixed(2)} on your Anthropic account.{recorded ? ' Lines you’ve already recorded would then need recording again, with new ElevenLabs credits.' : ''}</p>
          <div className="row">{keys.anthropic ? <Btn kind="main" disabled={wait} onClick={() => void run()}>Direct the cast</Btn> : <a href="#/settings">Add your Anthropic key</a>}</div></>
      )}
      {problem && <p role="alert">{problem}</p>}
    </Note>
  )
}

const setPart = (p: Play, id: string, f: (x: { brief: VoiceBrief; voice?: CastVoice }) => { brief: VoiceBrief; voice?: CastVoice }): Play =>
  id ? { ...p, characters: p.characters.map((c): Character => (c.id === id ? { ...c, ...f(c) } : c)) } : { ...p, narrator: f(p.narrator) }

function Picker({ play, id, name, brief, voice, update, onClose }: { play: Play; id: string; name: string; brief: VoiceBrief; voice?: CastVoice; update: Update; onClose: () => void }) {
  const kit = voiceKit()
  const [want, setWant] = useState(brief)
  const [traits, setTraits] = useState(brief.traits.join(', '))
  const [query, setQuery] = useState('')
  const [list, setList] = useState<CastVoice[]>()
  const [problem, setProblem] = useState('')
  const [playing, setPlaying] = useState('')
  const current = (): VoiceBrief => ({ ...want, accent: want.accent?.slice(0, 200), traits: traits.split(',').map(t => t.trim().slice(0, 200).trim()).filter(Boolean).slice(0, 8) })
  /** Slow answers to an earlier search, or a sample still loading when the sheet closes, are dropped. */
  const search = useRef(0), sample = useRef(0)
  async function look(q = query) {
    if (!kit) return
    const mine = ++search.current
    setList(undefined); setProblem('')
    let found: CastVoice[] = [], why = ''
    try { found = await candidates(current(), kit.client, { query: q || undefined, role: id ? 'part' : 'narrator' }) } catch (e) { why = (e as Error).message }
    if (mine === search.current) { setList(found); setProblem(why) }
  }
  useEffect(() => { void look(''); return () => { sample.current++; player.stop() } }, [])
  async function preview(v: CastVoice) {
    if (!v.previewUrl) return
    const mine = ++sample.current
    player.stop()
    player.unlock()
    setProblem('')
    setPlaying(v.voiceId)
    try {
      const r = await fetch(v.previewUrl)
      if (!r.ok) throw 0
      const blob = await r.blob()
      if (mine === sample.current) await player.play(blob)
    } catch { if (mine === sample.current) setProblem('That sample won’t play. You can still pick the voice and use “Hear a line”.') }
    if (mine === sample.current) setPlaying('')
  }
  const save = (v?: CastVoice) => {
    const b = current()
    return update(p => setPart(p, id, x => ({ ...x, brief: b, voice: v ? { ...v, chosen: true } : x.voice }))).then(onClose, () => setProblem('That couldn’t be saved. This device may be out of room.'))
  }
  return (
    <Sheet title={`Voice for ${name}`} onClose={onClose}>
      <details open={!kit}>
        <summary>What I’m listening for: {briefWords(current()).replace(/^A/, 'a')}</summary>
        {brief.evidence && <p className="muted small">From the script: {brief.evidence}</p>}
        <Segmented<Gender> label="Voice type" value={want.gender} onChange={gender => setWant({ ...want, gender })} options={[{ v: 'female', t: 'Female' }, { v: 'male', t: 'Male' }, { v: 'neutral', t: 'Either' }]} />
        <Segmented<Age> label="Age" value={want.age} onChange={age => setWant({ ...want, age })} options={[{ v: 'child', t: 'Child' }, { v: 'young', t: 'Young' }, { v: 'middle', t: 'Middle' }, { v: 'old', t: 'Older' }]} />
        <label className="field"><span>Accent</span><input value={want.accent ?? ''} onChange={e => setWant({ ...want, accent: e.target.value || undefined })} /></label>
        <label className="field"><span>Qualities, with commas</span><input value={traits} onChange={e => setTraits(e.target.value)} /></label>
        <div className="row">{kit ? <Btn onClick={() => void look()}>Find voices like this</Btn> : <Btn kind="main" onClick={() => void save()}>Save description</Btn>}</div>
      </details>
      {kit && (
        <>
          <form className="search" onSubmit={e => { e.preventDefault(); void look() }}><input type="search" aria-label="Search the voice library" placeholder="Search by name or sound, e.g. gravelly" value={query} onChange={e => setQuery(e.target.value)} /><Btn type="submit">Search</Btn></form>
          {problem && <Note kind="warn">{problem}</Note>}
          {!list && <p className="muted">Looking…</p>}
          {list?.length === 0 && !problem && <p>No voices matched. Try fewer words.</p>}
          <ul className="picks">
            {list?.map(v => (
              <li key={v.voiceId} className={v.voiceId === voice?.voiceId ? 'on' : ''}>
                <button type="button" className="iconbtn" disabled={!v.previewUrl} aria-label={`Hear ${v.name}`} onClick={() => void preview(v)}><Icon name={playing === v.voiceId ? 'ear' : 'play'} /></button>
                <div><b>{v.name}</b>{v.reason && <small>{v.reason}</small>}</div>
                <Btn aria-label={`${v.voiceId === voice?.voiceId ? 'Keep' : 'Use'} ${v.name}`} onClick={() => void save(v)}>{v.voiceId === voice?.voiceId ? 'Keep' : 'Use'}</Btn>
              </li>
            ))}
          </ul>
          <p className="muted small">Samples are free. Changing a voice means its lines are made again the next time you hear them.</p>
        </>
      )}
    </Sheet>
  )
}
