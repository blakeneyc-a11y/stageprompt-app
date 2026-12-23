/** Hears the actor: records or recognises a line, and decides when it is over. */
import type { Settings } from '../core/types'
import { VoiceError, type VoiceClient } from './elevenlabs'
import { setMicSession } from './player'

export type Engine = 'elevenlabs' | 'browser'
export type Heard = {
  /** What was said; '' when nothing was. */
  said: string
  audio?: Blob
  ms: number
  cancelled?: boolean
  /** There was a voice, whether or not any words came of it. */
  spoke?: boolean
}
/** Transcribing failed after the actor finished. The recording is here so it needn't be said again. */
export class ListenError extends VoiceError {
  readonly audio: Blob
  readonly ms: number
  constructor(from: VoiceError, audio: Blob, ms: number) {
    super(from.kind, from.message, { status: from.status, raw: from.raw })
    this.audio = audio
    this.ms = ms
  }
}

export type ListenOptions = {
  expectedWords: number
  /** Names in the play, so the transcriber spells them right. */
  names?: string[]
  /** There is a pause written into this one, or two speeches run together, so a silence late on isn't the end either. */
  pauses?: boolean
  /** 0 to 1, about 25 times a second. */
  onLevel?: (level: number) => void
  /** Words so far. Browser engine only. */
  onPartial?: (text: string) => void
  /**
   * Called when the actor has stopped, before the words come back. From then on the check runs in the
   * background: starting the next line no longer cancels this one, so the scene can move on.
   */
  onSpoken?: (ms: number) => void
}
export type Listener = {
  /** Call from a tap: asks for the microphone once and keeps it for the session. */
  warmUp(): Promise<void>
  start(opts: ListenOptions): Promise<Heard>
  /** "I've finished": stop now and check what was said. */
  finish(): void
  cancel(): void
  setPatience(ms: number): void
  close(): void
}

// ---------------------------------------------------------------- when is a line over?

/** Unhurried stage speech, words a second. */
const PACE = 2.6
/** And a slow one: someone still finding the words is only part-way through when a quick speaker would be done. */
const SLOW = 2.2
const NO_SPEECH_MS = 12_000
/** With no working meter nobody can say whether they've begun, so allow time for the whole line. */
const blindFor = (words: number) => Math.max(NO_SPEECH_MS, (words / SLOW) * 1000 + 4000)
/** Actors pause in the middle of a line, so silence counts for less until most of it is out. */
const EARLY = 2.2
export const hardCap = (words: number) => Math.max(20_000, (words / PACE) * 3000 + 10_000)

export type EndState = 'waiting' | 'speaking' | 'done' | 'silent' | 'cap'

/**
 * Decides from loudness alone. Feed it (level 0..1, time in ms) every 20 to 60 ms.
 * It learns the room's own noise, so a fan or traffic isn't taken for speech.
 */
export class EndOfLine {
  /** Loudest raw level so far. Exactly 0 means the meter isn't working at all. */
  peak = 0
  private began?: number
  private last = 0
  private smooth = -100
  private window: { t: number; db: number }[] = []
  private settled = false
  private talkedMs = 0
  private run = 0
  private lastVoice?: number
  private state: EndState = 'waiting'
  private need: number
  private cap: number
  private blind: number

  constructor(expectedWords: number, private patience: number, private floor?: number, pauses = false) {
    // A one-word line is over almost as soon as it starts; don't hold it to a proportion.
    this.need = pauses ? Infinity : expectedWords <= 3 ? 150 : Math.max(300, (expectedWords / SLOW) * 720)
    // Nobody pauses in the middle of "No."
    if (expectedWords <= 3 && !pauses) this.patience *= .75
    this.cap = hardCap(expectedWords)
    this.blind = blindFor(expectedWords)
  }

  /** The room's noise in dB, worth passing to the next line's detector. */
  get room() { return this.settled ? this.floor : undefined }
  get talked() { return this.talkedMs }

  feed(level: number, now: number): EndState {
    if (this.state === 'done' || this.state === 'silent' || this.state === 'cap') return this.state
    if (this.began === undefined) { this.began = now; this.last = now }
    // A background tab may be woken only once a second; don't count that gap as talking.
    const dt = Math.min(200, now - this.last)
    this.last = now
    this.peak = Math.max(this.peak, level)

    // No room is perfectly silent. Exactly nothing is a gap in the sound, and says nothing about the noise here.
    if (level > 0) {
      const db = 20 * Math.log10(Math.max(level, 1e-5))
      this.smooth = this.window.length ? this.smooth + (db - this.smooth) * Math.min(1, dt / 50) : db
      this.window.push({ t: now, db: this.smooth })
      while (this.window[0].t < now - 3000) this.window.shift()
      if (!this.settled) {
        if (now - this.window[0].t >= 400) this.settle()
      } else this.hear(this.smooth, dt, now, this.threshold())
    } else {
      this.run = 0
      if (!this.settled && this.window.length && now - this.window[0].t >= 400) this.settle(true)
    }

    const quiet = now - (this.lastVoice ?? now)
    if (this.state === 'waiting' && now - this.began >= (this.peak ? NO_SPEECH_MS : this.blind)) this.state = 'silent'
    else if (now - this.began >= this.cap) this.state = 'cap'
    else if (this.state === 'speaking' && quiet >= this.patience * (this.talkedMs >= this.need ? 1 : EARLY)) this.state = 'done'
    return this.state
  }

  /** After a moment of listening, judge the room and then go back over that moment for early speech. */
  private settle(gaps = false) {
    this.settled = true
    const { low, high } = this.spread()
    // Well above what this room was a moment ago, it has to be as even as a machine: a quiet voice can hold steady too.
    const jump = this.floor !== undefined && low - this.floor > 12
    const steady = !gaps && high - low < (jump ? 4.5 : 9) && high < -28
    // Loud from the first instant with no gaps is someone already talking, unless it's just a loud steady room.
    // A steady room is believed even when it's noisier than it was for the last line.
    this.floor = steady ? low : Math.min(this.floor ?? -45, low)
    const line = this.threshold()
    let prev = this.window[0].t
    for (const s of this.window) { this.hear(s.db, s.t - prev, s.t, line); prev = s.t }
  }

  private spread() {
    const v = this.window.map(s => s.db).sort((a, b) => a - b)
    const at = (p: number) => v[Math.min(v.length - 1, Math.floor(v.length * p))]
    return { low: at(0.1), high: at(0.95) }
  }

  private threshold() {
    const { low, high } = this.spread()
    // Adopt a quieter room at once, a noisier one only when a good stretch of it has been heard.
    if (low < this.floor!) this.floor = low
    else if (this.window.at(-1)!.t - this.window[0].t > 2000) this.floor = this.floor! + (low - this.floor!) * 0.05
    const f = Math.max(-75, this.floor!)
    return f + Math.min(18, Math.max(8, (high - f) * 0.35))
  }

  private hear(db: number, dt: number, now: number, line: number) {
    if (db < line || db < -62) { this.run = 0; return }
    this.run += dt
    // A knock or a click is shorter than any syllable.
    if (this.run < 80) return
    const gap = this.lastVoice === undefined ? this.run : now - this.lastVoice
    // The small gaps between words are part of talking; long ones aren't.
    this.talkedMs += gap <= 400 ? gap : this.run
    this.lastVoice = now
    if (this.state === 'waiting' && this.talkedMs >= 100) this.state = 'speaking'
  }
}

/** The same patience, judged from recognised words instead of loudness. */
export class EndOfWords {
  private began?: number
  private changed?: number
  private text = ''
  constructor(private expectedWords: number, private patience: number, private pauses = false) {}

  heard(text: string, now: number) {
    this.began ??= now
    if (text && text !== this.text) { this.text = text; this.changed = now }
  }
  tick(now: number): EndState {
    this.began ??= now
    if (now - this.began >= hardCap(this.expectedWords)) return 'cap'
    if (this.changed === undefined) return now - this.began >= NO_SPEECH_MS ? 'silent' : 'waiting'
    const count = this.text.split(/\s+/).filter(Boolean).length
    const most = !this.pauses && count >= Math.max(1, Math.floor(this.expectedWords * 0.8))
    // Recognisers report words a little after they are spoken.
    return now - this.changed >= 400 + this.patience * (most ? 1 : EARLY) ? 'done' : 'speaking'
  }
}

// ---------------------------------------------------------------- what this device can do

type Win = typeof globalThis & { SpeechRecognition?: new () => Recogniser; webkitSpeechRecognition?: new () => Recogniser; webkitAudioContext?: typeof AudioContext }
type Recogniser = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void; stop(): void; abort(): void
}
const win = () => globalThis as Win
const recogniser = () => win().SpeechRecognition ?? win().webkitSpeechRecognition
const agent = () => (typeof navigator === 'undefined' ? '' : navigator.userAgent ?? '')
const isIOS = () => /iphone|ipad|ipod/i.test(agent()) || (/macintosh/i.test(agent()) && (navigator.maxTouchPoints ?? 0) > 1)
const isSafari = () => /safari/i.test(agent()) && !/chrome|chromium|android|crios|edg/i.test(agent())

export const canRecord = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
export const canRecognise = () => !!recogniser()

export function pickEngine(settings: Pick<Settings, 'listenWith'>, hasKey: boolean): Engine | 'type' {
  const el = hasKey && canRecord(), br = canRecognise()
  switch (settings.listenWith) {
    case 'type': return 'type'
    case 'browser': return br ? 'browser' : el ? 'elevenlabs' : 'type'
    default: return el ? 'elevenlabs' : br ? 'browser' : 'type'
  }
}

/** Microphone trouble in plain words. */
export function micProblem(e: unknown): VoiceError {
  if (e instanceof VoiceError) return e
  const name = (e as { name?: string })?.name ?? String(e)
  const say =
    /NotAllowed|Security|^not-allowed/.test(name) ? 'The microphone is blocked. Allow it for this site in your browser settings, then try again. You can type your lines meanwhile.'
    : /service-not-allowed/.test(name) ? "This browser won't do speech recognition here. Add an ElevenLabs key in Settings, or type your lines."
    : /NotFound|audio-capture|DevicesNotFound/.test(name) ? 'No microphone found. Plug one in or type your lines.'
    : /NotReadable|TrackStart|Abort/.test(name) ? 'Another app is using the microphone. Close it and try again.'
    : /language/.test(name) ? "This browser can't recognise English speech. Add an ElevenLabs key in Settings, or type your lines."
    : "The microphone didn't start. Try again, or type your lines."
  return new VoiceError(/^not-allowed|NotAllowed|Security/.test(name) ? 'no-permission' : 'other', say, { raw: name })
}

export function createListener(cfg: { /** The phone has taken the microphone: a call, or Siri. */ onTaken?: () => void; engine: Engine; client?: Pick<VoiceClient, 'transcribe'>; patience: number; lang?: string }): Listener {
  return cfg.engine === 'elevenlabs' ? recordingListener(cfg) : browserListener(cfg)
}

const now = () => performance.now()
type Session = { finish(): void; cancel(): void }

// ---------------------------------------------------------------- record, then transcribe

function recordingListener(cfg: { onTaken?: () => void; client?: Pick<VoiceClient, 'transcribe'>; patience: number }): Listener {
  let stream: MediaStream | undefined
  let opening: Promise<MediaStream> | undefined
  let ctx: AudioContext | undefined
  let meter: AnalyserNode | undefined
  let room: number | undefined
  let current: Session | undefined
  let closed = false
  let patience = cfg.patience

  /** A phone call leaves the microphone open but muted. */
  const alive = () => !!stream?.getAudioTracks().some(t => t.readyState === 'live' && !t.muted)

  /** Must run inside the tap itself: Safari only lets a page start its audio clock there. */
  const wakeMeter = () => {
    const Ctx = win().AudioContext ?? win().webkitAudioContext
    if (!Ctx) return
    ctx ??= new Ctx()
    if (ctx.state !== 'running') void ctx.resume().catch(() => {})
  }

  async function open(): Promise<MediaStream> {
    wakeMeter()
    if (alive()) return stream!
    if (!canRecord()) throw new VoiceError('other', "This browser can't record sound here. Open the app in Safari or Chrome over https, or type your lines.")
    return (opening ??= (async () => {
      setMicSession(true)
      stream?.getTracks().forEach(t => t.stop())
      stream = undefined
      // Cleaning up echo puts an iPhone into its phone-call sound, which makes the voices thin and quiet. The microphone
      // is only used when nobody else is speaking, so there is no echo to clean up.
      const clean = !isIOS()
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: clean, noiseSuppression: clean, autoGainControl: true, channelCount: 1 },
        })
        if (closed) { s.getTracks().forEach(t => t.stop()); throw new VoiceError('other', 'Listening was turned off.') }
        stream = s
        for (const t of s.getAudioTracks()) t.addEventListener?.('mute', () => setTimeout(() => { if (t.muted && stream === s && current) cfg.onTaken?.() }, 250))
        if (ctx) {
          meter = ctx.createAnalyser()
          meter.fftSize = 2048
          ctx.createMediaStreamSource(s).connect(meter)
        }
        return s
      } catch (e) {
        setMicSession(false)
        throw micProblem(e)
      } finally { opening = undefined }
    })())
  }

  function recorder(s: MediaStream): MediaRecorder {
    const types = isSafari() || isIOS()
      ? ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
      : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
    const mimeType = types.find(t => MediaRecorder.isTypeSupported?.(t))
    return new MediaRecorder(s, { ...(mimeType && { mimeType }), audioBitsPerSecond: 64_000 })
  }

  return {
    async warmUp() { await open() },
    setPatience(ms) { patience = ms },
    finish() { current?.finish() },
    cancel() { current?.cancel() },
    close() {
      closed = true
      current?.cancel()
      stream?.getTracks().forEach(t => t.stop())
      stream = undefined
      void ctx?.close().catch(() => {})
      ctx = undefined
      setMicSession(false)
    },

    async start({ expectedWords, names, pauses, onLevel, onSpoken }) {
      current?.cancel()
      closed = false
      let asked: 'finish' | 'cancel' | undefined
      const early: Session = { finish: () => { asked ??= 'finish' }, cancel: () => { asked = 'cancel' } }
      current = early
      const s = await open().catch(e => { if (current === early) current = undefined; throw e })
      // With no echo control the end of the cue would be heard as the start of the line.
      if (isIOS()) await new Promise(r => setTimeout(r, 150))
      // Cancelled, or overtaken by another line, while the permission box was up.
      if (asked === 'cancel' || current !== early) return { said: '', ms: 0, cancelled: true }

      let rec: MediaRecorder
      try { rec = recorder(s) } catch (e) { current = undefined; throw micProblem(e) }
      const chunks: Blob[] = []
      const ear = new EndOfLine(expectedWords, patience, room, pauses)
      const samples = new Float32Array(meter?.fftSize ?? 0)
      const abort = new AbortController()
      const from = now()

      return new Promise<Heard>((ok, no) => {
        let ended: EndState | 'finish' | 'cancel' | undefined
        let ms = 0
        let ticking: ReturnType<typeof setInterval> | undefined
        let stopGuard: ReturnType<typeof setTimeout> | undefined
        const track = s.getAudioTracks()[0]
        const lost = () => end('finish')
        const me: Session = {
          finish: () => end('finish'),
          cancel: () => {
            if (!ended) return end('cancel')
            ended = 'cancel'
            abort.abort()
            settle(() => ok({ said: '', ms, cancelled: true }))
          },
        }
        current = me
        let settled = false
        const settle = (tell: () => void) => {
          if (settled) return
          settled = true
          if (current === me) current = undefined
          tell()
        }

        const end = (how: NonNullable<typeof ended>) => {
          if (ended) return
          ended = how
          ms = Math.round(now() - from)
          clearInterval(ticking)
          track?.removeEventListener?.('ended', lost)
          room = ear.room ?? room
          onLevel?.(0)
          if (onSpoken && how !== 'cancel' && how !== 'silent') {
            if (current === me) current = undefined
            onSpoken(ms)
          }
          if (rec.state === 'inactive') void collect()
          else {
            rec.onstop = () => void collect()
            rec.stop()
            stopGuard = setTimeout(() => void collect(), 2000)
          }
        }

        let collected = false
        const collect = async () => {
          if (collected) return
          collected = true
          clearTimeout(stopGuard)
          const audio = new Blob(chunks, { type: rec.mimeType || chunks[0]?.type || 'audio/webm' })
          if (ended === 'cancel') return settle(() => ok({ said: '', ms, cancelled: true }))
          // A meter stuck at exactly zero never heard anything, so its "silence" proves nothing: check the recording.
          const nothing = ended === 'silent' && ear.peak > 0
          if (nothing || !audio.size || !cfg.client) return settle(() => ok({ said: '', audio: audio.size ? audio : undefined, ms }))
          try {
            const said = await cfg.client.transcribe(audio, { names, signal: abort.signal })
            settle(() => ok({ said, audio, ms, spoke: ended === 'done' || ear.talked >= 150 }))
          } catch (e) {
            settle(() => no(new ListenError(e instanceof VoiceError ? e : new VoiceError('other', "Couldn't check that line. Try it again.", { raw: String(e) }), audio, ms)))
          }
        }

        rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data) }
        rec.onerror = () => end('finish')
        track?.addEventListener?.('ended', lost, { once: true })
        try { rec.start() } catch (e) { return settle(() => no(micProblem(e))) }

        // An interval, not animation frames: those stop when the screen dims or the tab is hidden.
        ticking = setInterval(() => {
          if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {})
          let level = 0
          if (meter) {
            meter.getFloatTimeDomainData(samples)
            let sum = 0
            for (const x of samples) sum += x * x
            level = Math.sqrt(sum / samples.length)
          }
          onLevel?.(Math.min(1, Math.max(0, (20 * Math.log10(Math.max(level, 1e-5)) + 60) / 50)))
          const state = ear.feed(level, now())
          if (state !== 'waiting' && state !== 'speaking') end(state)
        }, 40)
        if (asked === 'finish') end('finish')
      })
    },
  }
}

// ---------------------------------------------------------------- the browser's own recogniser

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, '').replace(/\s+/g, ' ').trim()

/**
 * Joins a recogniser's pieces. Safari repeats finals, and Android sends each piece as everything so far;
 * both would double the actor's words. Short repeats ("No. No.") are left alone: people say those.
 */
export function joinPieces(pieces: string[], cumulative = false): string {
  const out: string[] = []
  for (const raw of pieces) {
    const piece = raw.trim(), p = norm(piece)
    if (!p) continue
    const prev = out.length ? norm(out[out.length - 1]) : ''
    const long = prev.split(' ').length >= 3
    // Everything so far again, with a word or two put right since.
    const was = prev.split(' '), now = p.split(' '), same = was.filter((w, i) => now[i] === w).length
    if (cumulative && was.length >= 3 && now.length >= was.length && same >= was.length * .6) { out[out.length - 1] = piece; continue }
    if (prev && (long || cumulative) && (p === prev || p.startsWith(prev + ' '))) out[out.length - 1] = piece
    else out.push(piece)
  }
  return out.join(' ').replace(/\s+/g, ' ').trim()
}

function browserListener(cfg: { patience: number; lang?: string }): Listener {
  let current: Session | undefined
  let patience = cfg.patience
  const lang = () => cfg.lang ?? (typeof navigator !== 'undefined' && /^en-/i.test(navigator.language ?? '') ? navigator.language : 'en-US')

  return {
    async warmUp() {
      if (!canRecognise()) throw micProblem('service-not-allowed')
      // iOS recognition asks for itself, and fails if the page is holding the microphone.
      if (isIOS() || !navigator.mediaDevices?.getUserMedia) return
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true })
        s.getTracks().forEach(t => t.stop())
      } catch (e) { throw micProblem(e) }
    },
    setPatience(ms) { patience = ms },
    finish() { current?.finish() },
    cancel() { current?.cancel() },
    close() { current?.cancel(); setMicSession(false) },

    start({ expectedWords, pauses, onLevel, onPartial }) {
      current?.cancel()
      const Rec = recogniser()
      if (!Rec) return Promise.reject(micProblem('service-not-allowed'))
      setMicSession(true)
      const ear = new EndOfWords(expectedWords, patience, pauses)
      const android = /android/i.test(agent())
      const from = now()

      return new Promise<Heard>((ok, no) => {
        let rec: Recogniser | undefined
        /** Text from recogniser sessions that have closed; it often quits during a pause. */
        const kept: string[] = []
        let live = ''
        let over = false, closing = false, quickEnds = 0, startedAt = 0, glow = 0
        let retry: ReturnType<typeof setTimeout> | undefined, guard: ReturnType<typeof setTimeout> | undefined
        // A plain join: after a pause, "I don't know. I don't know what to say" is what they said.
        const all = () => [...kept, live].filter(Boolean).join(' ')

        const wrap = (tell: () => void) => {
          if (over) return
          over = true
          clearInterval(ticking); clearTimeout(retry); clearTimeout(guard)
          if (rec) { rec.onresult = rec.onerror = rec.onend = null; try { rec.abort() } catch { /* already gone */ } }
          if (current === me) current = undefined
          onLevel?.(0)
          tell()
        }
        const give = () => wrap(() => ok({ said: all(), ms: Math.round(now() - from) }))
        const me: Session = {
          finish() {
            if (closing) return
            closing = true
            // The last words may still be on their way, but Safari doesn't always send them.
            guard = setTimeout(give, 800)
            try { rec?.stop() } catch { give() }
          },
          cancel: () => wrap(() => ok({ said: '', ms: Math.round(now() - from), cancelled: true })),
        }
        current = me

        const begin = () => {
          if (over) return
          rec = new Rec()
          rec.lang = lang()
          // iOS accepts `continuous` but then never marks anything final, so it restarts instead.
          rec.continuous = !isIOS()
          rec.interimResults = true
          rec.maxAlternatives = 1
          startedAt = now()
          rec.onresult = e => {
            // Rebuilt whole each time: resultIndex can't be trusted, and Safari's last words may never be final.
            const text = joinPieces(Array.from(e.results, r => r[0]?.transcript ?? ''), android)
            if (!text) return
            live = text
            quickEnds = 0
            glow = 1
            ear.heard(all(), now())
            onPartial?.(all())
          }
          rec.onerror = e => {
            if (e.error === 'no-speech' || e.error === 'aborted') return
            if (e.error === 'network') {
              return wrap(() => no(new VoiceError('network', "This browser's speech recognition couldn't connect. Check your connection, or type your lines.", { raw: e.error })))
            }
            wrap(() => no(micProblem(e.error)))
          }
          rec.onend = () => {
            if (live) { kept.push(live); live = '' }
            if (closing) return give()
            if (now() - startedAt < 400) quickEnds++
            if (quickEnds >= 6) return wrap(() => no(micProblem('service-not-allowed')))
            retry = setTimeout(begin, 120 + quickEnds * 150)
          }
          try { rec.start() } catch {
            // The previous session hasn't let go of the microphone yet.
            quickEnds++
            if (quickEnds >= 6) wrap(() => no(micProblem('NotReadable')))
            else retry = setTimeout(begin, 250)
          }
        }

        const ticking = setInterval(() => {
          // No loudness here, so the meter pulses when words arrive.
          glow *= 0.85
          onLevel?.(glow < 0.02 ? 0 : glow * 0.7)
          if (closing) return
          const state = ear.tick(now())
          if (state !== 'waiting' && state !== 'speaking') me.finish()
        }, 40)
        begin()
      })
    },
  }
}
