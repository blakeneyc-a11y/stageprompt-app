/** Sound out: ElevenLabs clips through one audio element, or the device's own voices without a key. */
import type { VoiceBrief } from '../core/types'

export type Played = 'ended' | 'stopped'

/** iOS routes sound by what the page says it is doing. 'playback' also ignores the ring/silent switch. */
export function setMicSession(on: boolean) {
  const session = typeof navigator !== 'undefined' ? (navigator as { audioSession?: { type: string } }).audioSession : undefined
  if (!session) return
  try { session.type = on ? 'play-and-record' : 'playback' } catch { /* older versions refuse some values */ }
}

/** A tenth of a second of nothing, 8 kHz mono. */
function silentWav(): string {
  const n = 800, b = new Uint8Array(44 + n).fill(128), v = new DataView(b.buffer)
  const put = (at: number, s: string) => [...s].forEach((c, i) => { b[at + i] = c.charCodeAt(0) })
  put(0, 'RIFF'); v.setUint32(4, 36 + n, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true)
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true)
  v.setUint16(32, 1, true); v.setUint16(34, 8, true); put(36, 'data'); v.setUint32(40, n, true)
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...b))}`
}

export type Player = {
  /** Call from a tap, before the first sound. Browsers won't let a page speak unprompted. */
  unlock(): void
  play(blob: Blob, opts?: { rate?: number }): Promise<Played>
  /** The device's own voice, under the same controls. */
  speak(text: string, brief: VoiceBrief, distinctIndex: number, rate?: number): Promise<Played>
  stop(): void
  pause(): void
  resume(): void
  readonly playing: boolean
  dispose(): void
}

export function createPlayer(opts: { onInterrupted?: () => void; /** Play was pressed on headphones or the lock screen, or the phone call is over. */ onResumed?: () => void } = {}): Player {
  let el: HTMLAudioElement | undefined
  let url = ''
  let finish: ((how: Played, error?: unknown) => void) | undefined
  let held = false
  let unlocked = false

  const element = () => {
    if (!el) {
      el = new Audio()
      el.preload = 'auto'
      // Something other than us paused it: a phone call, Siri, headphones pulled out.
      el.addEventListener('pause', () => { if (finish && !held && el!.paused && !el!.ended) { held = true; opts.onInterrupted?.() } })
      el.addEventListener('play', () => { if (finish && held && !el!.paused) { held = false; opts.onResumed?.() } })
    }
    return el
  }
  const freeUrl = () => { if (url) { URL.revokeObjectURL(url); url = '' } }

  const player: Player = {
    unlock() {
      if (unlocked || finish) return
      const a = element()
      setMicSession(false)
      a.src = silentWav()
      a.play()?.then(() => { unlocked = true }, () => {})
      primeDevice()
    },

    play(blob, { rate = 1 } = {}) {
      player.stop()
      const a = element()
      held = false
      return new Promise<Played>((ok, no) => {
        const onEnd = () => finish?.('ended')
        const onError = () => finish?.('stopped', new Error("That recording wouldn't play. Try the line again."))
        finish = (how, error) => {
          finish = undefined
          a.removeEventListener('ended', onEnd)
          a.removeEventListener('error', onError)
          if (how === 'stopped') a.pause()
          freeUrl()
          if (error) no(error)
          else ok(how)
        }
        const mine = finish
        a.addEventListener('ended', onEnd)
        a.addEventListener('error', onError)
        url = URL.createObjectURL(blob)
        a.src = url
        // Loading a new source resets the rate to the default one, so set both.
        a.defaultPlaybackRate = a.playbackRate = rate
        a.preservesPitch = true
        ;(a as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true
        a.play()?.then(() => { unlocked = true }, e => {
          if (finish !== mine || e?.name === 'AbortError') return
          finish('stopped', e?.name === 'NotAllowedError' ? new Error('Your browser is holding the sound back. Tap play to start it.') : new Error("That recording wouldn't play. Try the line again."))
        })
      })
    },

    speak(text, brief, distinctIndex, rate = 1) {
      player.stop()
      held = false
      return speakDevice(text, brief, distinctIndex, rate)
    },
    stop() { finish?.('stopped'); stopDevice() },
    pause() {
      held = true
      if (finish) el?.pause()
      pauseDevice()
    },
    resume() {
      const mine = finish
      held = false
      // After a phone call it may refuse. Then it is still paused, and the scene should say so.
      if (mine) el?.play()?.catch(e => { if (finish === mine && !held && e?.name !== 'AbortError') { held = true; opts.onInterrupted?.() } })
      resumeDevice()
    },
    get playing() { return (!!finish || !!device) && !held },
    dispose() {
      player.stop()
      if (el) { el.removeAttribute('src'); el.load() }
      el = undefined
      unlocked = false
    },
  }
  return player
}

// ---------------------------------------------------------------- device voices

const FEMALE = /female|samantha|karen|moira|tessa|fiona|kate|serena|victoria|allison|ava\b|susan|zoe|nicky|martha|catherine|joelle|noelle|stephanie|isha|sangeeta|veena|zira|hazel|heera|linda|jenny|aria|michelle|libby|sonia|natasha|clara|emily|google us english|google uk english female/i
const MALE = /\bmale|daniel|alex\b|oliver|arthur|gordon|rishi|aaron|tom\b|lee\b|evan|nathan|jamie|matthew|david|mark\b|george|james|guy\b|ryan|william|liam|connor|google uk english male/i
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|deranged|hysterical|eddy|flo\b|grandma|grandpa|reed|rocko|sandy|shelley|fred|junior|ralph|kathy|princess|bruce|agnes|vicki|pipe/i

const synth = (): SpeechSynthesis | undefined => (typeof speechSynthesis === 'undefined' ? undefined : speechSynthesis)

/** Safari fills the list late and may never say so, so ask a few times. */
async function deviceVoices(): Promise<SpeechSynthesisVoice[]> {
  const s = synth()
  if (!s) return []
  for (let i = 0; i < 10; i++) {
    const v = s.getVoices()
    if (v.length) return v
    await new Promise(ok => setTimeout(ok, 100))
  }
  return []
}

export function pickDeviceVoice(voices: SpeechSynthesisVoice[], brief: VoiceBrief, distinctIndex: number): { voice?: SpeechSynthesisVoice; pitch: number } {
  const english = voices.filter(v => /^en\b/i.test(v.lang.replace('_', '-')))
  const plain = english.filter(v => !NOVELTY.test(v.name))
  const base = plain.length ? plain : english
  const is = (v: SpeechSynthesisVoice) => (FEMALE.test(v.name) ? 'female' : MALE.test(v.name) ? 'male' : 'neutral')
  const fits = brief.gender === 'neutral' ? base : base.filter(v => is(v) === brief.gender)
  const pool = fits.length ? fits : base
  const region = /brit|english|london/i.test(brief.accent ?? '') ? 'GB' : /austral/i.test(brief.accent ?? '') ? 'AU' : /irish/i.test(brief.accent ?? '') ? 'IE' : /scot/i.test(brief.accent ?? '') ? 'GB' : /india/i.test(brief.accent ?? '') ? 'IN' : ''
  const rank = (v: SpeechSynthesisVoice) => (region && v.lang.toUpperCase().endsWith(region) ? 4 : 0) + (/premium|enhanced|natural|neural/i.test(v.name) ? 2 : 0) + (/en.(US|GB|CA)/i.test(v.lang) ? 1 : 0)
  const sorted = [...pool].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name))
  let pitch = { child: 1.5, young: 1.1, middle: 1, old: 0.85 }[brief.age]
  if (!fits.length && brief.gender !== 'neutral') pitch *= brief.gender === 'female' ? 1.2 : 0.8
  if (!sorted.length) return { pitch }
  // More people than voices: the second time round the list, shift the pitch so they still differ.
  const lap = Math.floor(distinctIndex / sorted.length)
  pitch += lap ? (lap % 2 ? -0.15 : 0.15) * Math.ceil(lap / 2) : 0
  return { voice: sorted[distinctIndex % sorted.length], pitch: Math.min(2, Math.max(0.5, pitch)) }
}

/** Chrome goes quiet partway through long passages, so speak them in sentence-sized pieces. */
export function chunk(text: string, max = 180): string[] {
  const out: string[] = []
  let cur = ''
  const pieces = (text.match(/[^.!?…;]+[.!?…;]*["')]*\s*|[.!?…;]+\s*/g) ?? [text]).flatMap(p => {
    if (p.length <= max) return [p]
    const bits: string[] = []
    let b = ''
    for (const w of p.split(/(?<=\s)/)) { if ((b + w).length > max && b) { bits.push(b); b = '' } b += w }
    return b ? [...bits, b] : bits
  })
  for (const p of pieces) { if ((cur + p).length > max && cur) { out.push(cur.trim()); cur = '' } cur += p }
  if (cur.trim()) out.push(cur.trim())
  return out.filter(Boolean)
}

/** How long a person takes to say it. */
export const readingTime = (text: string, rate = 1) => Math.max(700, (text.split(/\s+/).filter(Boolean).length / 2.6) * 1000) / rate

type Speaking = { stop(): void; pause(): void; resume(): void }
let device: Speaking | undefined
/** Chrome can collect an utterance mid-speech and never fire `end`; holding it here prevents that. */
const holding: { now?: SpeechSynthesisUtterance } = {}

function primeDevice() {
  const s = synth()
  if (!s || s.speaking) return
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; s.speak(u) } catch { /* no device speech */ }
}

/** Speaks with the device's voice. With no voices at all it stays silent for as long as the line would take. */
export function speakDevice(text: string, brief: VoiceBrief, distinctIndex: number, rate = 1): Promise<Played> {
  stopDevice()
  return new Promise<Played>(resolve => {
    let over = false, paused = false
    let timer: ReturnType<typeof setTimeout> | undefined
    /** What to do when the pause ends. */
    let next: (() => void) | undefined
    const done = (how: Played) => {
      if (over) return
      over = true
      clearTimeout(timer)
      holding.now = undefined
      if (device === me) device = undefined
      resolve(how)
    }
    const me: Speaking = {
      stop: () => { done('stopped'); synth()?.cancel() },
      pause: () => { paused = true; pauseNow?.() },
      resume: () => { paused = false; const n = next; next = undefined; n?.() },
    }
    let pauseNow: (() => void) | undefined
    device = me

    const wait = (ms: number) => {
      const from = Date.now()
      timer = setTimeout(() => done('ended'), ms)
      pauseNow = () => { clearTimeout(timer); next = () => wait(Math.max(0, ms - (Date.now() - from))) }
    }

    void deviceVoices().then(voices => {
      if (over) return
      const s = synth()
      const { voice, pitch } = pickDeviceVoice(voices, brief, distinctIndex)
      const parts = chunk(text)
      if (!s || !voice || !parts.length) {
        const go = () => wait(parts.length ? readingTime(text, rate) : 0)
        if (paused) next = go
        else go()
        return
      }
      let i = 0
      const sayNext = () => {
        if (over) return
        if (paused) { next = sayNext; return }
        if (i >= parts.length) return done('ended')
        const part = parts[i]
        const u = new SpeechSynthesisUtterance(part)
        u.voice = voice; u.lang = voice.lang; u.pitch = pitch; u.rate = rate
        let moved = false
        const move = () => { if (moved || over) return; moved = true; clearTimeout(timer); i++; sayNext() }
        u.onend = move
        u.onerror = move
        holding.now = u
        s.speak(u)
        // If `end` never comes the scene must still go on.
        timer = setTimeout(() => { s.cancel(); move() }, readingTime(part, rate) * 2.5 + 3000)
        // Android ignores speechSynthesis.pause(), so stop and say this piece again on resume.
        pauseNow = () => { moved = true; clearTimeout(timer); s.cancel(); next = sayNext }
      }
      sayNext()
    })
  })
}
export const stopDevice = () => device?.stop()
export const pauseDevice = () => device?.pause()
export const resumeDevice = () => device?.resume()
