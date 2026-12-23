/** Sending a play to the rest of the cast: the app's address, and one file with the script and everyone's voices in it. */
import { useEffect, useMemo, useState } from 'react'
import { asStaged } from '../core/practice'
import type { Play } from '../core/types'
import { exportPlay } from '../store/backup'
import { audioKeys } from '../store/db'
import { estimate, planScene, type PlanItem } from '../voice/lineaudio'
import { keysFor } from '../voice/lineaudio'
import { playPath, plural, useKeys, useSettingsFor } from './hooks'
import { Bar, Btn, Note, Sheet } from './kit'
import { saveFile, willShare } from './library'
import { Ready } from './scene'

export const appLink = () => `${location.origin}/`
const words = (title: string, voices: boolean) => `I’m using OffBook to learn lines for ${title}. I’m sending you a file with the script${voices ? ' and everyone’s voices' : ''} in it.

1. Save the file to your phone.
iPhone: open it, tap Share, then Save to Files.
Android: tap Download.

2. Open ${appLink()} in Safari or Chrome.

3. Tap “Add a script or play file”, choose the file, and pick your part.`
const HEAVY = 20e6

export function ShareSheet({ play, onClose }: { play: Play; onClose: () => void }) {
  const settings = useSettingsFor(play), keys = useKeys()
  const staged = useMemo(() => asStaged(play), [play]), items = useMemo(() => staged.scenes.flatMap(s => s.items), [staged])
  const [tally, setTally] = useState<{ total: number; toBuy: number }>(), missing = tally?.toBuy
  const [pack, setPack] = useState<number>()
  const [ready, setReady] = useState<{ name: string; blob: Blob }>()
  const [said, setSaid] = useState('')
  const [sent, setSent] = useState<Awaited<ReturnType<typeof saveFile>>>()
  const [problem, setProblem] = useState('')
  const [recording, setRecording] = useState(false)
  const plan: PlanItem[] = useMemo(() => planScene(items, staged, settings, { includeMe: true }), [items, staged, settings])
  const count = () => { audioKeys().then(have => setTally(estimate(plan, have)), () => {}) }
  useEffect(count, [plan])
  const make = async () => {
    setProblem(''); setReady(undefined); setSent(undefined); setPack(0)
    try {
      const f = await exportPlay(play.id, { forCast: true, keys: keysFor(play, settings), onProgress: (done, total) => setPack(100 * done / Math.max(1, total)) })
      setReady(f)
    } catch (e) { setProblem((e as Error).message) }
    setPack(undefined)
  }
  const voiced = tally ? tally.total - tally.toBuy : 0, uncast = plan.some(p => !p.voice)
  const invite = async () => {
    const text = words(play.title, voiced > 0)
    try {
      if (navigator.share) return void await navigator.share({ text })
      await navigator.clipboard.writeText(text)
      setSaid('Copied. Paste it into a message to them.')
    } catch (e) { if ((e as Error).name !== 'AbortError') setSaid(text) }
  }
  return (
    <Sheet title="Share with the cast" onClose={onClose}>
      <p>They get the script{voiced ? ', the voices' : ''} and every part to choose from. Your scores and your keys aren’t in it, and they don’t need an ElevenLabs account.</p>
      <h3>1. Record every voice</h3>
      {missing === undefined ? <p className="muted">Checking…</p>
        : missing === 0 ? <p>Every line is recorded{play.me?.length ? ', yours included' : ''}.</p>
        : keys.elevenlabs && uncast ? <p>Not everyone has a voice yet. <a href={`#/${playPath(play.id, 'cast')}`} onClick={onClose}>Open the Cast page</a> and they’ll be given one, then come back here.</p>
        : keys.elevenlabs ? <Ready play={staged} items={items} includeMe onChange={() => { count(); setReady(undefined); setSent(undefined) }} onBusy={setRecording} />
        : <p>{voiced ? `${plural(missing, 'line')} ${missing === 1 ? 'isn’t' : 'aren’t'} recorded yet.` : 'None of the voices are recorded yet.'} Without them the cast hear their own phone’s voice. <a href="#/settings">Add your ElevenLabs key</a> to record them.</p>}
      <h3>2. Send the file</h3>
      {!ready && <div className="row"><Btn kind="main" icon="share" disabled={pack !== undefined || recording} onClick={() => void make()}>{pack !== undefined ? 'Packing it up…' : 'Make the cast’s file'}</Btn></div>}
      {pack !== undefined && <Bar pct={pack} label="Packing the file" />}
      {ready && <div className="row"><Btn kind="main" icon="share" onClick={() => { void saveFile(ready.name, ready.blob).then(setSent) }}>{willShare(ready.name, ready.blob) ? 'Send it' : 'Save the file'} ({Math.max(1, Math.round(ready.blob.size / 1e6))} MB)</Btn></div>}
      {sent === 'downloaded' && <Note kind="good">Saved to your downloads. Attach it to a message.</Note>}
      {ready && ready.blob.size > HEAVY && <p>Too big for most email. WhatsApp, AirDrop or a Drive link will take it.</p>}
      {problem && <Note kind="warn">{problem}</Note>}
      {play.notes?.some(n => !n.private && !n.done) && <p>{play.view === 'director' ? 'Your notes for the actors go with it, apart from the ones you’re keeping to yourself.' : 'The notes for the actors go with it.'} Each actor sees their own.</p>}
      <p className="muted small">It holds the whole script, so keep it within the company.</p>
      <h3>3. Tell them what to do with it</h3>
      <div className="row"><Btn onClick={() => void invite()}>Send the instructions</Btn></div>
      {said && <Note><p className="asis">{said}</p></Note>}
    </Sheet>
  )
}
