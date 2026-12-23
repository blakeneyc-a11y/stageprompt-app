import { useEffect, useState, type CSSProperties } from 'react'
import { asStaged, sceneStats } from '../core/practice'
import { isLine, type LineProgress, type Play } from '../core/types'
import { audioKeys, deletePlay, getProgress, listPlays } from '../store/db'
import { exportPlay } from '../store/backup'
import { byLines, myParts, named, Poster } from './cast'
import { gel } from './gels'
import { CreditsLeft } from './credits'
import { ago, go, playPath, plural, useKeys } from './hooks'
import { settingsFor } from '../store/settings'
import { keysFor } from '../voice/lineaudio'
import { Bar, Btn, Icon, IconBtn, Mark, Note, Sheet } from './kit'
import { Mouth } from './mouth'
import { forget } from './resume'
import { ShareSheet } from './share'

type Row = { play: Play; progress: Map<string, LineProgress>; /** Clips kept for it. */ clips: number }

export function overall(play: Play, progress: Map<string, LineProgress>) {
  let lines = 0, solid = 0, sum = 0
  for (const s of asStaged(play).scenes) { const t = sceneStats(s, play.me, progress); lines += t.lines; solid += t.solid; sum += t.pct * t.lines }
  return { lines, solid, pct: lines ? sum / lines : 0 }
}

const asFile = (name: string, blob: Blob) => new File([blob], name, { type: blob.type })
// On a phone the share sheet reaches AirDrop and Files; a plain download is easy to lose there.
const shares = (file: File) => matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] })
/** Whether saveFile will open the share sheet here, rather than download. */
export const willShare = (name: string, blob: Blob) => shares(asFile(name, blob))

/** What became of it. 'tap' when the phone wants a fresh tap first: packing took longer than it remembers the last one. */
export async function saveFile(name: string, blob: Blob): Promise<'shared' | 'downloaded' | 'closed' | 'tap'> {
  const file = asFile(name, blob)
  if (shares(file)) {
    try { await navigator.share({ files: [file] }); return 'shared' } catch (e) {
      const why = (e as Error).name
      // A second tap while the share sheet is already opening isn't a reason to download as well.
      if (why === 'AbortError' || why === 'InvalidStateError') return 'closed'
      if (why === 'NotAllowedError') return 'tap'
    }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
  return 'downloaded'
}

/** Safari on an iPhone or iPad, in an ordinary tab. It clears a site's data after a week without a visit; the Home Screen app is spared, and has its own storage. */
export function inPhoneSafari(): boolean {
  const ua = navigator.userAgent
  return (/iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|DuckDuckGo/.test(ua)
    && !(navigator as { standalone?: boolean }).standalone && !matchMedia('(display-mode: standalone)').matches
}
const TOLD = 'offbook.homescreen'
function HomeScreen({ started }: { started: boolean }) {
  const [told, setTold] = useState(() => { try { return !!localStorage.getItem(TOLD) } catch { return false } })
  if (told || !inPhoneSafari()) return null
  return (
    <Note>
      <p><b>Put OffBook on your Home Screen first.</b> Safari clears out a site you haven’t opened for a week, scripts, progress and all. The Home Screen app keeps them.</p>
      <p>Tap Share, then <b>Add to Home Screen</b>, and set it up in there. It starts empty, because the two don’t share anything.{started && ' To take a play across, choose “Save with voices” from its ⋯ menu here, then add that file there.'}</p>
      <div className="row"><Btn onClick={() => { setTold(true); try { localStorage.setItem(TOLD, '1') } catch { /* it will ask again */ } }}>Got it</Btn></div>
    </Note>
  )
}

export function Library() {
  const [rows, setRows] = useState<Row[]>()
  const [menu, setMenu] = useState<Play>()
  const [sharing, setSharing] = useState(false)
  const [problem, setProblem] = useState('')
  const keys = useKeys()
  const load = async () => {
    try {
      setRows(await Promise.all((await listPlays()).map(async play => ({ play, progress: await getProgress(play.id), clips: (await audioKeys(play.id)).size }))))
    } catch { setRows([]); setProblem('This browser won’t let the app store anything, so plays can’t be kept. Private browsing does this. Open it in an ordinary window.') }
  }
  useEffect(() => { void load() }, [])

  return (
    <div className="page home">
      <header className="top">
        <h1 className="brand"><Mark />OffBook</h1>
        <IconBtn icon="gear" label="Settings" onClick={() => go('settings')} />
      </header>
      {problem && <Note kind="warn">{problem}</Note>}
      {rows && <HomeScreen started={rows.length > 0} />}
      {rows?.length === 0 && (
        <section className="hello">
          <div>
            <h2>It plays everyone else, and never gets bored.</h2>
            <p>Add a script and say who you’re playing. Everyone else gets a voice. You say your part, and the app tells you what you got wrong.</p>
            <a className="btn main" href="#/add"><Icon name="plus" size={20} />Add a script or play file</a>
          </div>
          <Mouth open={.62} talk colour={0} />
        </section>
      )}
      <ul className="posters">
        {rows?.map(({ play, progress }) => {
          const parts = myParts(play), t = overall(play, progress)
          return (
            <li key={play.id} className="poster" style={{ '--gel': gel((parts[0] ?? byLines(play)[0]?.c)?.colour) } as CSSProperties}>
              <a href={`#/${playPath(play.id)}`}>
                <Poster play={play} />
                <div className="bill">
                  <h2>{play.title}</h2>
                  {play.author && <p className="by">{play.author}</p>}
                  <p className="as">{play.view === 'director' ? <b>You’re directing</b> : parts.length ? <>You’re playing <b>{named(parts.map(c => c.name))}</b></> : 'Choose your part'}</p>
                  {parts.length > 0 && <div className="learned"><Bar pct={t.pct} label="Learned so far" /><span>{t.solid} of {plural(t.lines, 'line')} solid</span></div>}
                </div>
              </a>
              <IconBtn icon="dots" label={`More for ${play.title}`} onClick={() => setMenu(play)} />
            </li>
          )
        })}
        {!!rows?.length && <li className="poster add"><a href="#/add"><Icon name="plus" size={34} /><h2>Add a script or play file</h2><p>PDF, Word or text, or the file someone in the cast sent you.</p></a></li>}
      </ul>
      <CreditsLeft />
      {rows && !keys.elevenlabs && !(rows.length && rows.every(r => r.clips)) && (
        <Note>Without recorded voices you’ll hear this device’s own, which can’t act. If someone in the cast has made recordings, ask them for their play file. To make your own, <a href="#/settings">add your ElevenLabs key</a>.</Note>
      )}
      {menu && !sharing && <PlayMenu play={menu} onShare={() => setSharing(true)} onClose={() => { setMenu(undefined); void load() }} />}
      {menu && sharing && <ShareSheet play={menu} onClose={() => { setSharing(false); setMenu(undefined) }} />}
    </div>
  )
}

function PlayMenu({ play, onClose, onShare }: { play: Play; onClose: () => void; onShare: () => void }) {
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [ready, setReady] = useState<{ name: string; blob: Blob }>()
  const out = async (withAudio: boolean) => {
    setBusy(true); setProblem(''); setReady(undefined)
    try { const f = await exportPlay(play.id, { withAudio, ...(withAudio && { keys: keysFor(play, settingsFor(play)) }) }); if (await saveFile(f.name, f.blob) === 'tap') setReady(f) } catch (e) { setProblem((e as Error).message) }
    setBusy(false)
  }
  const remove = async () => {
    const others = (await listPlays()).filter(p => p.id !== play.id)
    await deletePlay(play.id, new Map(others.flatMap(p => [...keysFor(p, settingsFor(p))].map((k): [string, string] => [k, p.id]))))
  }
  const lines = play.scenes.reduce((n, s) => n + s.items.filter(isLine).length, 0)
  return (
    <Sheet title={play.title} onClose={onClose}>
      <p className="muted">{plural(lines, 'line')}, {plural(play.characters.length, 'character')}. Last changed {ago(play.updatedAt)}.</p>
      <h3>For the rest of the cast</h3>
      <div className="row"><Btn kind="main" icon="share" onClick={onShare}>Share with the cast</Btn></div>
      <h3>Use it on another device</h3>
      <p>Save a file here, move it across (AirDrop works), then choose <b>Add a script or play file</b> there. Your progress goes too.</p>
      <div className="row">
        <Btn disabled={busy} onClick={() => void out(true)}>Save with voices</Btn>
        <Btn disabled={busy} onClick={() => void out(false)}>Save without voices</Btn>
      </div>
      <p className="muted small">With voices, the other device won’t spend ElevenLabs credits on lines you already have.</p>
      {busy && <Note>Packing it up…</Note>}
      {ready && <Btn kind="main" onClick={() => { void saveFile(ready.name, ready.blob).then(r => { if (r !== 'tap') setReady(undefined) }) }}>It’s packed. Choose where to put it</Btn>}
      {problem && <Note kind="warn">{problem}</Note>}
      <h3>Remove it</h3>
      {sure
        ? <><p>This deletes the script, your progress and its voices from this device. It can’t be undone.</p><div className="row"><Btn kind="danger" onClick={() => { void remove().then(() => { forget(play.id); onClose() }, () => setProblem('That couldn’t be deleted. Close the app’s other tabs and try again.')) }}>Delete for good</Btn><Btn onClick={() => setSure(false)}>Keep it</Btn></div></>
        : <Btn onClick={() => setSure(true)}>Delete from this device…</Btn>}
    </Sheet>
  )
}
