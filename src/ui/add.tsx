import { useEffect, useRef, useState } from 'react'
import { countWords } from '../core/practice'
import type { Play } from '../core/types'
import { importFile, isPlayFile } from '../store/backup'
import { keepStorage, listPlays, savePlay } from '../store/db'
import { myParts, named, Who } from './cast'
import { go, playPath, plural, useKeys, useWakeLock } from './hooks'
import { Bar, Btn, Icon, IconBtn, Note } from './kit'
import { Mouth } from './mouth'
import type { SavedRead, ScriptInput } from '../importer'

type Step =
  | { at: 'choose' }
  | { at: 'how'; input: ScriptInput; name: string; pages?: number; hasText: boolean; cost: number }
  | { at: 'reading'; message: string; fraction: number; spent?: number }
  | { at: 'who'; play: Play; warnings: string[]; /** Who the file was set up for. */ was?: string }
  | { at: 'opened'; play: Play }

// The reader is fetched the first time it's needed, which fails offline or just after the app has been updated.
const importer = () => import('../importer').catch(() => { throw new Error('The script reader didn’t load. Check your connection, reload the page and try again.') })
/** A chosen script, kept while they go to Settings for a key. */
let parked: Extract<Step, { at: 'how' }> | undefined
/** Half-read scripts, so a dropped connection doesn't mean paying twice. */
const HALF = 'offbook.halfread'

export function Add() {
  const [step, setStep] = useState<Step>(() => parked ?? { at: 'choose' })
  const [problem, setProblem] = useState('')
  const [pasting, setPasting] = useState(false)
  const [pasted, setPasted] = useState('')
  const [over, setOver] = useState(false)
  const keys = useKeys()
  const stop = useRef<AbortController | undefined>(undefined)
  const picker = useRef<HTMLInputElement>(null)
  const here = useRef(true)
  useEffect(() => { here.current = true; parked = undefined; return () => { here.current = false; stop.current?.abort() } }, [])
  useWakeLock(step.at === 'reading')

  async function take(file: File) {
    setProblem('')
    try {
      // Mail and phones rename files, so what's inside decides. The names are for one that is damaged, to say so properly.
      if (await isPlayFile(file) || /\.(offbook|json|zip|play)$/i.test(file.name)) {
        setStep({ at: 'reading', message: 'Opening your play', fraction: .5 })
        const before = new Set((await listPlays()).map(p => p.id))
        let warned = false
        const play = await importFile(file, {
          onProgress: (done, total) => { if (total > 40) setStep({ at: 'reading', message: 'Unpacking the voices', fraction: done / total }) },
          onWarning: w => { warned = true; setProblem(w) },
        })
        void keepStorage()
        // The part in a new arrival may be whoever sent it, so it's never taken for granted.
        const fresh = !before.has(play.id), was = named(myParts(play).map(c => c.name))
        if (fresh && play.me) { delete play.me; await savePlay(play) }
        if (!here.current) return
        if (fresh || !play.me?.length) return setStep({ at: 'who', play, warnings: [], was })
        return warned ? setStep({ at: 'opened', play }) : go(playPath(play.id), true)
      }
      setStep({ at: 'reading', message: 'Opening the script', fraction: .05 })
      const { openSource, estimateCost } = await importer()
      const src = await openSource(file)
      const pages = src.kind === 'pdf' ? src.pages : undefined
      const chars = src.lines.reduce((n, l) => n + l.text.length, 0)
      setStep({ at: 'how', input: file, name: file.name, pages, hasText: src.hasText, cost: estimateCost(pages ? { pages } : { chars }) })
    } catch (e) { setProblem((e as Error).message); setStep({ at: 'choose' }) }
  }
  async function takeText() {
    setProblem('')
    try {
      const { estimateCost } = await importer()
      setStep({ at: 'how', input: { text: pasted, name: 'Pasted script' }, name: 'Pasted script', hasText: true, cost: estimateCost({ chars: pasted.length }) })
    } catch (e) { setProblem((e as Error).message) }
  }

  async function read(input: ScriptInput, how: 'claude' | 'quick') {
    setProblem('')
    const back = step
    const ctl = stop.current = new AbortController()
    setStep({ at: 'reading', message: 'Opening the script', fraction: .02 })
    try {
      const lib = await importer()
      let resume: SavedRead | undefined
      try { resume = JSON.parse(sessionStorage.getItem(HALF) ?? 'null') ?? undefined } catch { /* nothing kept */ }
      const { play, warnings } = how === 'quick' ? await lib.quickRead(input) : await lib.readScript(input, {
        apiKey: keys.anthropic, signal: ctl.signal, resume,
        onProgress: p => setStep({ at: 'reading', message: p.message, fraction: p.fraction, spent: p.spent }),
        onChunk: s => { try { sessionStorage.setItem(HALF, JSON.stringify(s)) } catch { /* too big to keep; reading goes on */ } },
      })
      // A quick read can't be stopped part-way, but its result can be dropped.
      if (ctl.signal.aborted) return setStep(back)
      try { sessionStorage.removeItem(HALF) } catch { /* fine */ }
      await savePlay(play)
      void keepStorage()
      setStep({ at: 'who', play, warnings })
    } catch (e) {
      if (!ctl.signal.aborted) setProblem((e as Error).message)
      setStep(back)
    } finally { stop.current = undefined }
  }

  // Whichever they can use now goes first.
  type How = Extract<Step, { at: 'how' }>
  const claude = (step: How) => (
    <article>
      <h2>Have Claude read it</h2>
      <p>Claude Opus 5.6 goes through every page. It sorts lines from directions, works out what each character sounds like, and splits long acts into sections you can rehearse. Then it writes an acting note for each line, so the voices play the scene.{!step.hasText && ' Best for scans.'}</p>
      <p className="muted">About ${step.cost.toFixed(2)} on your Anthropic account. Up to twice that when each scanned sheet holds two pages. A full play takes several minutes.</p>
      {keys.anthropic ? <Btn kind="main" onClick={() => void read(step.input, 'claude')}>Read it with Claude</Btn> : <p><a href="#/settings" onClick={() => { parked = step }}>Add your Anthropic key</a> to use this.</p>}
    </article>
  )
  const quick = (step: How) => (
    <article>
      <h2>Quick read</h2>
      <p>Free and takes seconds, right here on your device. It goes by the layout of the page, so check it over before you learn from it.</p>
      <p className="muted">{!step.hasText ? 'This looks like a scan with no text in it, so a quick read won’t work.' : 'Best for clean, typed scripts.'}</p>
      <Btn kind={keys.anthropic ? 'plain' : 'main'} disabled={!step.hasText} onClick={() => void read(step.input, 'quick')}>Quick read</Btn>
    </article>
  )
  const settle = (play: Play, as: Partial<Play>) => { savePlay({ ...play, ...as, updatedAt: Date.now() }).then(() => go(playPath(play.id), true), () => setProblem('That couldn’t be saved. This device may be out of room.')) }

  return (
    <div className="page narrow">
      <header className="top"><IconBtn icon="back" label="Back" onClick={() => (step.at === 'how' ? setStep({ at: 'choose' }) : go(''))} /><h1>{step.at === 'who' ? 'Who are you playing?' : step.at === 'opened' ? step.play.title : 'Add a script or play file'}</h1></header>
      {problem && <Note kind="warn">{problem}</Note>}

      {step.at === 'choose' && !pasting && (
        <>
          <button type="button" className={`drop ${over ? 'over' : ''}`} onClick={() => picker.current?.click()}
            onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void take(f) }}>
            <Icon name="plus" size={40} /><b>Choose a file</b><span>PDF (scans are fine), Word, text, or a play file from OffBook</span>
          </button>
          <input ref={picker} type="file" hidden aria-label="Script file" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f) }} />
          <Btn icon="type" onClick={() => setPasting(true)}>Paste text instead</Btn>
          <p className="muted small">Your script is kept on this device. If you ask Claude to read it, it goes to Anthropic. If you add an ElevenLabs key, the lines go there to be voiced. Both run on your own accounts.</p>
        </>
      )}
      {step.at === 'choose' && pasting && (
        <>
          <label className="field"><span>Paste the script</span><textarea rows={14} value={pasted} onChange={e => setPasted(e.target.value)} placeholder={'NORA\nYou’re late.\n\nTOM\n(Taking off his coat) The bridge was up.'} /></label>
          <div className="row"><Btn kind="main" disabled={countWords(pasted) < 5} onClick={() => void takeText()}>Next</Btn><Btn onClick={() => setPasting(false)}>Choose a file instead</Btn></div>
        </>
      )}

      {step.at === 'how' && (
        <>
          <p className="lead"><b>{step.name}</b>{step.pages ? `, ${plural(step.pages, 'page')}` : ''}</p>
          <div className="choices">{!keys.anthropic && step.hasText ? <>{quick(step)}{claude(step)}</> : <>{claude(step)}{quick(step)}</>}</div>
        </>
      )}

      {step.at === 'reading' && (
        <section className="reading" aria-live="polite">
          <Mouth open={.3} talk />
          <p className="lead">{step.message}</p>
          <Bar pct={step.fraction * 100} label="Reading the script" />
          {step.spent !== undefined && step.spent > 0 && <p className="muted small">About ${step.spent.toFixed(2)} so far. Keep this page open.</p>}
          {stop.current && <Btn onClick={() => stop.current?.abort()}>Stop</Btn>}
        </section>
      )}

      {step.at === 'opened' && <div className="row"><Btn kind="main" onClick={() => go(playPath(step.play.id), true)}>Open the play</Btn></div>}
      {step.at === 'who' && step.was && <p className="muted">This copy was set up for {step.was}. Pick your own part.</p>}
      {step.at === 'who' && <Who play={step.play} warnings={step.warnings} onPick={me => settle(step.play, { me, view: undefined })} onDirect={() => settle(step.play, { view: 'director' })} />}
    </div>
  )
}
