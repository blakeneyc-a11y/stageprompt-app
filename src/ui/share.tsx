/** Sending a play to the rest of the cast: the app's address, and one file with the script and everyone's voices in it. */
import { useEffect, useMemo, useState } from 'react'
import { asStaged } from '../core/practice'
import type { Play } from '../core/types'
import { exportPlay } from '../store/backup'
import { audioKeys } from '../store/db'
import { estimate, planScene, type PlanItem } from '../voice/lineaudio'
import { keysFor } from '../voice/lineaudio'
import { plural, useKeys, useSettings } from './hooks'
import { Bar, Btn, Note, Sheet } from './kit'
import { saveFile } from './library'
import { Ready } from './scene'

export const appLink = () => `${location.origin}/`
const words = (title: string) => `I’m using this to learn lines for ${title}. Open ${appLink()} on your phone, tap “Add a script”, choose the file I’ve sent you, then pick your part.`

export function ShareSheet({ play, onClose }: { play: Play; onClose: () => void }) {
  const settings = useSettings(), keys = useKeys()
  const staged = useMemo(() => asStaged(play), [play]), items = useMemo(() => staged.scenes.flatMap(s => s.items), [staged])
  const [missing, setMissing] = useState<number>()
  const [pack, setPack] = useState<number>()
  const [ready, setReady] = useState<{ name: string; blob: Blob }>()
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState('')
  const plan: PlanItem[] = useMemo(() => planScene(items, staged, settings, { includeMe: true }), [items, staged, settings])
  const count = () => { audioKeys().then(have => setMissing(estimate(plan, have).toBuy), () => {}) }
  useEffect(count, [plan])
  const make = async () => {
    setProblem(''); setReady(undefined); setPack(0)
    try {
      const f = await exportPlay(play.id, { forCast: true, keys: keysFor(play, settings), onProgress: (done, total) => setPack(100 * done / Math.max(1, total)) })
      setReady(f)
    } catch (e) { setProblem((e as Error).message) }
    setPack(undefined)
  }
  const invite = async () => {
    const text = words(play.title)
    try {
      if (navigator.share) return void await navigator.share({ text })
      await navigator.clipboard.writeText(text)
      setSaid('Copied. Paste it into a message to them.')
    } catch (e) { if ((e as Error).name !== 'AbortError') setSaid(text) }
  }
  const voiced = plan.length - (missing ?? 0)
  return (
    <Sheet title="Share with the cast" onClose={onClose}>
      <p>They get the script, the voices and every part to choose from. Your scores and your keys aren’t in it, and they don’t need an ElevenLabs account.</p>
      <h3>1. Record every voice</h3>
      {missing === undefined ? <p className="muted">Checking…</p>
        : missing === 0 ? <p>All {plural(plan.length, 'line')} are recorded, yours included.</p>
        : keys.elevenlabs ? <Ready play={staged} items={items} includeMe onChange={count} />
        : <p>{voiced ? `${plural(missing, 'line')} aren’t recorded yet.` : 'None of the voices are recorded yet.'} Without them the cast hear their own phone’s voice. <a href="#/settings">Add your ElevenLabs key</a> to record them.</p>}
      <h3>2. Send the file</h3>
      {!ready && <div className="row"><Btn kind="main" icon="share" disabled={pack !== undefined} onClick={() => void make()}>{pack !== undefined ? 'Packing it up…' : 'Make the cast’s file'}</Btn></div>}
      {pack !== undefined && <Bar pct={pack} label="Packing the file" />}
      {ready && <div className="row"><Btn kind="main" icon="share" onClick={() => { void saveFile(ready.name, ready.blob) }}>Send it ({Math.max(1, Math.round(ready.blob.size / 1e6))} MB)</Btn></div>}
      {problem && <Note kind="warn">{problem}</Note>}
      <p className="muted small">It holds the whole script, so keep it within the company.</p>
      <h3>3. Tell them what to do with it</h3>
      <div className="row"><Btn onClick={() => void invite()}>Send the instructions</Btn></div>
      {said && <Note>{said}</Note>}
    </Sheet>
  )
}
