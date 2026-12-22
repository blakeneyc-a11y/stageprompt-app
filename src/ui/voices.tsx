/** Who sounds like what: automatic casting, and changing it by hand. */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Age, CastVoice, Character, Gender, Play, VoiceBrief } from '../core/types'
import { asStaged } from '../core/practice'
import { isLine, spoken } from '../core/types'
import { applyCast, candidates, castPlay } from '../voice/casting'
import { planScene } from '../voice/lineaudio'
import { gel, PLAIN } from './gels'
import { lineAudio, voiceKit, useKeys, useSettings } from './hooks'
import { Btn, Icon, Note, Segmented, Sheet } from './kit'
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
    try {
      const from = again ? { ...play, characters: play.characters.map(c => (c.voice?.chosen ? c : { ...c, voice: undefined })), narrator: play.narrator.voice?.chosen ? play.narrator : { ...play.narrator, voice: undefined } } : play
      const r = await castPlay(from, kit.client, p => setBusy(`Finding voices: ${p.done} of ${p.total}`))
      if (r.problem && ['bad-key', 'network'].includes(r.problem.kind)) setProblem(r.problem.message)
      else {
        await update(p => castAround(p, r))
        if (r.problem) setProblem(`${r.problem.message} I used a standard set of voices for now.`)
      }
    } catch (e) { setProblem((e as Error).message) }
    underway.delete(play.id)
    over()
    setBusy('')
  }
  const missing = !!play && (play.characters.some(c => !c.voice) || !play.narrator.voice)
  useEffect(() => { if (keys.elevenlabs && missing) void cast() }, [keys.elevenlabs, missing, play?.id])
  return { busy, problem, cast }
}

const AGES: Record<Age, string> = { child: 'a child', young: 'young', middle: 'middle-aged', old: 'older' }
export const briefWords = (b: VoiceBrief) => [AGES[b.age], b.gender === 'neutral' ? '' : b.gender, b.accent, ...b.traits].filter(Boolean).join(', ')

function sampleLine(play: Play, id?: string): string {
  const items = play.scenes.flatMap(s => s.items)
  if (!id) return items.flatMap(i => (i.kind === 'dir' && i.text.length > 40 ? [i.text] : []))[0]?.slice(0, 140) ?? 'The lights come up slowly.'
  const all = items.filter(isLine).filter(l => l.who[0] === id).map(spoken)
  return all.find(t => t.length > 35 && t.length < 110) ?? all[0]?.slice(0, 110) ?? 'Hello.'
}

export function Cast({ play, update, casting }: { play: Play; update: Update; casting: ReturnType<typeof useCasting> }) {
  const keys = useKeys(), settings = useSettings()
  const [open, setOpen] = useState<string>()
  const [note, setNote] = useState('')
  const [getting, setGetting] = useState<string>()
  const staged = useMemo(() => asStaged(play), [play]), everything = useMemo(() => staged.scenes.flatMap(s => s.items), [staged])
  /** Only the last one asked for may speak, and none once they've left: a scene may have started. */
  const turn = useRef(0)
  useEffect(() => () => { turn.current++; player.stop() }, [])
  const rows: { id: string; name: string; brief: VoiceBrief; voice?: CastVoice; colour: string; about?: string }[] = [
    ...play.characters.map(c => ({ id: c.id, name: c.name, brief: c.brief, voice: c.voice, colour: gel(c.colour), about: c.description })),
    { id: '', name: 'Stage directions', brief: play.narrator.brief, voice: play.narrator.voice, colour: PLAIN },
  ]
  async function hear(id: string) {
    const mine = ++turn.current
    setNote('')
    player.stop()
    player.unlock()
    const text = sampleLine(play, id || undefined)
    const item = id ? { id: 'try', kind: 'line' as const, who: [id], segs: [{ k: 'say' as const, t: text }] } : { id: 'try', kind: 'dir' as const, text }
    const clip = planScene([item], { ...play, me: undefined }, { ...settings, readDirections: true })[0]
    if (!clip) return
    try {
      setGetting(id)
      const blob = clip.voice ? await (voiceKit() ? lineAudio().ensure(clip) : lineAudio().saved(clip)) : undefined
      if (mine !== turn.current) return
      setGetting(undefined)
      if (blob) await player.play(blob)
      else await player.speak(clip.plain, clip.brief, clip.voiceIndex)
    } catch (e) { if (mine === turn.current) { setNote((e as Error).message); setGetting(undefined) } }
  }
  const row = rows.find(r => r.id === open)
  return (
    <section>
      {casting.busy && <Note>{casting.busy}</Note>}
      {casting.problem && <Note kind="warn">{casting.problem}</Note>}
      {note && <Note kind="warn">{note}</Note>}
      {!keys.elevenlabs && <Note>Add your ElevenLabs key and I’ll cast everyone from the descriptions below. For now you’ll hear this device’s voices. <a href="#/settings">Add your key</a></Note>}
      <ul className="cast">
        {rows.map(r => (
          <li key={r.id} style={{ '--gel': r.colour } as CSSProperties}>
            <div className="chip" />
            <div>
              <h3>{r.name}{r.id && r.id === play.me ? <span className="you">you</span> : null}</h3>
              {r.about && <p>{r.about}</p>}
              <p className="muted small">Sounds {briefWords(r.brief)}.</p>
              {r.voice && <p className="voice"><b>{r.voice.name}</b>{r.voice.chosen ? ' (your choice)' : r.voice.reason ? ` ${r.voice.reason}` : ''}</p>}
              <div className="row">
                <Btn icon="ear" aria-label={`Hear a line from ${r.name}`} onClick={() => void hear(r.id)}>{getting === r.id ? 'Fetching…' : 'Hear a line'}</Btn>
                <Btn aria-label={`${keys.elevenlabs ? 'Change voice' : 'Edit description'} for ${r.name}`} onClick={() => setOpen(r.id)}>{keys.elevenlabs ? 'Change voice' : 'Edit description'}</Btn>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {keys.elevenlabs && <Btn icon="again" disabled={!!casting.busy} onClick={() => void casting.cast(true)}>Cast everyone again</Btn>}
      <Ready play={staged} items={everything} includeMe={false} />
      {row && <Picker play={play} id={row.id} name={row.name} brief={row.brief} voice={row.voice} update={update} onClose={() => setOpen(undefined)} />}
    </section>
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
  const current = (): VoiceBrief => ({ ...want, traits: traits.split(',').map(t => t.trim()).filter(Boolean).slice(0, 8) })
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
        <summary>What I’m listening for: {briefWords(current())}</summary>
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
