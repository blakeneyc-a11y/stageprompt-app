import { useEffect, useRef, useState } from 'react'
import type { Settings } from '../core/types'
import { audioUsage, clearAudio, keepStorage } from '../store/db'
import { getSettings, setKeys, setSettings } from '../store/settings'
import type { KeyCheck } from '../voice/elevenlabs'
import { createListener, pickEngine, type Listener } from '../voice/listen'
import { forgetMadeWith, goBack, plural, useKeys, useSettings, voiceKit } from './hooks'
import { CreditsLeft } from './credits'
import { Btn, IconBtn, Note, Segmented, Toggle } from './kit'
import { deaf, player, setDeaf, setTypingNow, typingNow } from './theatre'

export function SettingsPage() {
  const s = useSettings(), keys = useKeys()
  const put = (c: Partial<Settings>) => setSettings(c)
  // A key is as sore a thing to lose as a script.
  const save = (k: Parameters<typeof setKeys>[0]) => { if (Object.values(k).some(Boolean)) void keepStorage(); return setKeys(k) }
  return (
    <div className="page narrow settings">
      <header className="top"><IconBtn icon="back" label="Back" onClick={goBack} /><h1>Settings</h1></header>

      <section>
        <h2>ElevenLabs, for the voices</h2>
        <KeyBox name="ElevenLabs key" value={keys.elevenlabs} onSave={elevenlabs => save({ elevenlabs })} />
        {keys.elevenlabs ? <Account k={keys.elevenlabs} /> : (
          <ol className="steps">
            <li>Open <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer">your API keys on elevenlabs.io</a>.</li>
            <li>Press <b>Create key</b>. Leave it unrestricted, or allow Text to Speech, Speech to Text and Voices, and let it read User so you can see your credits here.</li>
            <li>Copy the key and paste it above.</li>
          </ol>
        )}
        <h3>How they play it</h3>
        <Segmented label="How they play it" value={s.acting} onChange={acting => { put({ acting }); void forgetMadeWith() }} options={[{ v: 'plain', t: 'Straight read' }, { v: 'acted', t: 'Acted' }, { v: 'big', t: 'Bigger' }]} />
        <p className="muted small">Acted follows the notes in the script. Bigger takes more risks, and now and then goes too far.</p>
        <h3>Voice quality</h3>
        <Segmented label="Voice quality" value={s.voiceModel} onChange={voiceModel => { put({ voiceModel }); void forgetMadeWith() }} options={[{ v: 'eleven_v4', t: 'Best' }, { v: 'eleven_v4_turbo', t: 'Half price' }]} />
        <p className="muted small">Best costs about one credit a letter; half price, half that.</p>
        <p className="muted small">You pay for a recording once and it stays on this device. A new voice, a different quality or another way of playing it means a new recording. The old ones are kept, so going back costs nothing.</p>
      </section>

      <section>
        <h2>Claude, for scripts and notes</h2>
        <KeyBox name="Anthropic key" value={keys.anthropic} onSave={anthropic => save({ anthropic })} />
        <p className="muted small">For three things: “Have Claude read it” when you add a script, acting notes for the voices, and notes on the characters. Keys come from <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">platform.claude.com</a>, and reading a full play costs a few dollars.</p>
      </section>

      <section>
        <h2>Listening to you</h2>
        <Segmented label="How your lines are heard" value={typingNow() ? 'type' : s.listenWith} onChange={listenWith => { setTypingNow(false); put({ listenWith }) }} options={[{ v: 'auto', t: 'Automatic' }, { v: 'browser', t: 'This browser' }, { v: 'type', t: 'I’ll type' }]} />
        <p className="muted small">Automatic uses ElevenLabs when there’s a key, which is more accurate and costs about 20 cents an hour of you talking.</p>
        <h3>When I pause, wait</h3>
        <Segmented label="When I pause, wait" value={s.patience < 1150 ? 'a' : s.patience < 1800 ? 'b' : 'c'} onChange={x => put({ patience: x === 'a' ? 900 : x === 'b' ? 1400 : 2200 })} options={[{ v: 'a', t: 'Short' }, { v: 'b', t: 'Normal' }, { v: 'c', t: 'Long' }]} />
        <p className="muted small">If I cut in while you’re still acting, choose Long. The scene will be a little slower to answer you. You can also press “I’ve finished” and not wait at all.</p>
        <h3>Marking</h3>
        <Segmented label="Marking" value={s.strict} onChange={strict => put({ strict })} options={[{ v: 'word', t: 'Every word' }, { v: 'sense', t: 'Let small words go' }]} />
        <MicTest />
      </section>

      <section>
        <h2>Playback</h2>
        <label className="field range"><span>Speed for everyone: {s.speed.toFixed(2).replace(/0$/, '')}×</span><input type="range" min={.75} max={1.5} step={.05} value={s.speed} onChange={e => put({ speed: Number(e.target.value) })} /></label>
        <p className="muted small">To speed up or slow down one character, go to Cast in the play.</p>
        <Toggle label="Read the stage directions" hint="In a voice of their own" on={s.readDirections} onChange={readDirections => put({ readDirections })} />
      </section>

      <Storage />
      <section>
        <h2>What leaves this device</h2>
        <p className="small">Your scripts, progress, keys and saved voices stay in this browser. These are the only things sent out:</p>
        <ul className="sent small">
          <li>With an ElevenLabs key, lines go to ElevenLabs to be voiced, and recordings of you go there to be written down.</li>
          <li>With an Anthropic key, a script goes to Anthropic when you ask Claude to read it or write notes on it.</li>
          <li>If you choose “This browser” for listening, or have no ElevenLabs key, the browser’s maker (Google or Apple) may do the listening.</li>
        </ul>
      </section>
    </div>
  )
}

function KeyBox({ name, value, onSave }: { name: string; value: string; onSave: (v: string) => boolean }) {
  const [draft, setDraft] = useState('')
  const [edit, setEdit] = useState(!value)
  const [kept, setKept] = useState(true)
  useEffect(() => { setEdit(!value) }, [value])
  const warning = !kept && <Note kind="warn">This browser won’t keep the key after you close the page.</Note>
  if (!edit) return <div className="keyrow"><span>{name} saved, ending <b>{value.slice(-4)}</b></span><Btn aria-label={`Change ${name}`} onClick={() => setEdit(true)}>Change</Btn><Btn aria-label={`Remove ${name}`} onClick={() => { setKept(true); onSave('') }}>Remove</Btn>{warning}</div>
  return (
    <form className="keyrow" onSubmit={e => { e.preventDefault(); if (draft.trim()) { setKept(onSave(draft)); setDraft(''); setEdit(false) } }}>
      <input type="password" autoComplete="off" aria-label={name} placeholder={`Paste your ${name}`} value={draft} onChange={e => setDraft(e.target.value)} />
      <Btn kind="main" type="submit" aria-label={`Save ${name}`} disabled={!draft.trim()}>Save</Btn>
      {value && <Btn onClick={() => { setDraft(''); setEdit(false) }}>Keep the old one</Btn>}
    </form>
  )
}

function Account({ k }: { k: string }) {
  const [r, setR] = useState<KeyCheck>()
  useEffect(() => { let on = true; setR(undefined); voiceKit()?.client.checkKey().then(x => { if (!on) return; if (x.ok) setDeaf(!!x.deaf); setR(x) }, e => { if (on) setR({ ok: false, reason: (e as Error).message, kind: 'other' }) }); return () => { on = false } }, [k])
  if (!r) return <Note>Checking the key…</Note>
  if (!r.ok) return <Note kind="warn">{r.reason}</Note>
  return <Note kind="good"><p>The key works.{r.note ? ` ${r.note}` : ''}</p><CreditsLeft quiet /></Note>
}

function MicTest() {
  const [state, setState] = useState<'idle' | 'ask' | 'on' | 'wait'>('idle')
  const [said, setSaid] = useState('')
  const lamp = useRef<HTMLSpanElement>(null), ear = useRef<Listener | undefined>(undefined)
  useEffect(() => () => ear.current?.close(), [])
  async function test() {
    setSaid('')
    player.unlock()
    const kit = voiceKit(), engine = pickEngine(getSettings(), !!kit && !deaf())
    if (typingNow() || getSettings().listenWith === 'type') return setSaid('You’ve chosen to type your lines, so the microphone isn’t used. Choose Automatic to test it.')
    if (engine === 'type') return setSaid('This browser can’t listen, so you’ll type your lines.')
    const l = ear.current = createListener({ engine, client: kit?.client, patience: getSettings().patience })
    setState('ask')
    try {
      await l.warmUp()
      setState('on')
      const h = await l.start({ expectedWords: 5, onLevel: n => lamp.current?.style.setProperty('--level', n.toFixed(2)), onSpoken: () => setState('wait') })
      setSaid(h.said ? `I heard: “${h.said}”` : 'I didn’t hear anything. Check which microphone is in use.')
    } catch (e) { setSaid((e as Error).message) }
    l.close()
    setState('idle')
  }
  return <div className="mictest"><Btn icon="mic" disabled={state !== 'idle'} onClick={() => void test()}>{state === 'ask' ? 'Waiting for the microphone…' : state === 'on' ? 'Say something…' : state === 'wait' ? 'Checking…' : 'Test the microphone'}</Btn>{state === 'on' && <span ref={lamp} className="lamp go"><i />Go</span>}{said && <p role="status">{said}</p>}</div>
}

function Storage() {
  const [u, setU] = useState<{ bytes: number; count: number }>()
  const [sure, setSure] = useState(false)
  const load = () => audioUsage().then(setU, () => setU(undefined))
  useEffect(() => { void load() }, [])
  if (!u?.count) return null
  return (
    <section><h2>Saved voices</h2><p>{plural(u.count, 'line')} recorded, {u.bytes < 1e6 ? 'under 1' : (u.bytes / 1e6).toFixed(0)} MB on this device.</p>
      {sure ? <div className="row"><Btn kind="danger" onClick={async () => { await clearAudio(); setSure(false); void load() }}>Delete them</Btn><Btn onClick={() => setSure(false)}>Keep them</Btn><p className="small">They’d have to be made again, with new credits.</p></div> : <Btn onClick={() => setSure(true)}>Clear saved voices…</Btn>}
    </section>
  )
}
