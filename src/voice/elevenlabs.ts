/** Everything that talks to ElevenLabs. The rest of the app sees plain types and plain sentences. */
import type { VoiceModel } from '../core/types'

export type VoiceErrorKind =
  | 'bad-key' | 'no-permission' | 'out-of-credits' | 'rate-limited' | 'needs-paid-plan'
  | 'voice-missing' | 'network' | 'too-long' | 'other'

/** `message` is always a sentence that can be shown as it is. `raw` is what the service said. */
export class VoiceError extends Error {
  readonly kind: VoiceErrorKind
  readonly status?: number
  readonly raw: string
  readonly retryAfterMs?: number
  constructor(kind: VoiceErrorKind, message: string, more: { status?: number; raw?: string; retryAfterMs?: number } = {}) {
    super(message)
    this.name = 'VoiceError'
    this.kind = kind
    this.status = more.status
    this.raw = more.raw ?? ''
    this.retryAfterMs = more.retryAfterMs
  }
}

export type ElVoice = {
  voiceId: string
  name: string
  ownerId?: string
  gender?: string
  age?: string
  accent?: string
  descriptive?: string
  useCase?: string
  description?: string
  language?: string
  /** Codes the voice has been checked in, besides its own language. */
  alsoSpeaks?: string[]
  category?: string
  previewUrl?: string
  /** Price multiplier. Above 1 costs more than a normal voice. */
  rate?: number
  /** Some owners set their own dollar price. */
  customPrice?: boolean
  uses?: number
  /** Refuses some text on the fly, which a play can trip over. */
  liveModerated?: boolean
  /** The account's own clone or design, as opposed to one saved from the library. */
  mine?: boolean
  source: 'account' | 'library'
}

export type LibraryQuery = {
  gender?: string
  age?: string
  accent?: string
  language?: string
  search?: string
  category?: string
  useCases?: string[]
  sort?: 'created_date' | 'usage_character_count_1y' | 'trending' | 'cloned_by_count'
  page?: number
  pageSize?: number
}

export type SpeechSettings = { stability: number; similarity_boost: number }

export type TtsRequest = {
  voiceId: string
  /** With these two a library voice can be added to the account on first use. */
  ownerId?: string
  voiceName?: string
  text: string
  model: VoiceModel
  settings?: SpeechSettings
  seed?: number
  previousText?: string
  nextText?: string
  /** Mutable on purpose: setting `now` later moves a waiting request to the front of the queue. */
  urgency?: { now: boolean; /** Set here once the request has gone out: from then on it is being paid for. */ sent?: boolean }
  signal?: AbortSignal
  /** Gives the request up if it hasn't been sent yet. One already sent is finished, because it is paid for. */
  waiting?: AbortSignal
}

export type KeyCheck =
  | {
      ok: true
      tier?: string
      used?: number
      limit?: number
      /** ms since 1970 */
      resetsAt?: number
      /** Something worth telling the person even though the key works. */
      note?: string
      /** It can't turn speech into text. */
      deaf?: boolean
    }
  | { ok: false; reason: string; kind: VoiceErrorKind }

export type Credits = { left: number; limit: number; /** ms since 1970 */ resetsAt?: number }

export type VoiceClient = {
  checkKey(): Promise<KeyCheck>
  /** What is left this month. 'hidden' when the key isn't allowed to say. */
  credits(): Promise<Credits | 'hidden'>
  tts(req: TtsRequest): Promise<Blob>
  transcribe(audio: Blob, opts?: { names?: string[]; language?: string; signal?: AbortSignal }): Promise<string>
  listVoices(): Promise<ElVoice[]>
  searchLibrary(q: LibraryQuery): Promise<ElVoice[]>
  addVoice(ownerId: string, voiceId: string, name: string): Promise<string>
}

const DIRECT = 'https://api.elevenlabs.io'
const PROXY = '/el'

type Route = typeof DIRECT | typeof PROXY
/** When the relay was last found to be the way in. One bad moment shouldn't send a whole evening through it, so the direct way gets another try. */
let relayed = 0
const RETRY_DIRECT = 5 * 60_000
let route: Route = DIRECT
/** Whether the way in use has ever answered. Until it has, a failure may only mean it is blocked, and nothing was made. */
let proven = false
/** The way that worked has just failed. It may be blocked now, or only a bad moment, and asking for something free tells which. */
let lost = false
/** For tests. */
export const resetRoute = () => { route = DIRECT; relayed = 0; proven = false; lost = false }

const isAbort = (e: unknown) => (e as { name?: string } | null)?.name === 'AbortError'
const aborted = () => new DOMException('Stopped', 'AbortError')

/**
 * One door to the API. Some browsers or networks block the direct call (CORS, ad blockers); the site
 * then relays it through its own address. Whichever worked last is tried first, for a few minutes.
 * Something that `costs` goes one way only once that way is known to work: a dropped answer may already have been charged for.
 */
export async function elFetch(path: string, init: RequestInit = {}, costs = false): Promise<Response> {
  if (route === PROXY && Date.now() - relayed > RETRY_DIRECT) { route = DIRECT; proven = false }
  if (costs && lost) await elFetch('/v1/voices?page_size=1', { headers: { 'xi-api-key': new Headers(init.headers).get('xi-api-key') ?? '' }, signal: init.signal })
  const order: Route[] = costs && proven ? [route] : route === DIRECT ? [DIRECT, PROXY] : [PROXY, DIRECT]
  let raw = ''
  for (const base of order) {
    try {
      const res = await fetch(base + path, init)
      // With no relay set up (a local run), /el answers with the app's own page.
      if (base === PROXY && (res.headers.get('content-type') ?? '').includes('text/html')) {
        raw ||= 'relay not available'
        continue
      }
      if (base === PROXY && route !== PROXY) relayed = Date.now()
      route = base
      proven = true
      lost = false
      return res
    } catch (e) {
      if (isAbort(e) || init.signal?.aborted) throw aborted()
      raw = String((e as Error)?.message ?? e)
    }
  }
  if (order.length === 1) lost = true
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  throw new VoiceError(
    'network',
    offline
      ? "You're offline. Lines you've already saved will still play; reconnect to get the rest."
      : "Couldn't reach ElevenLabs. Check your connection, turn off any ad blocker for this page, then try again.",
    { raw },
  )
}

const SAY: Record<VoiceErrorKind, string> = {
  'bad-key': "ElevenLabs didn't recognise this key. Copy it again from elevenlabs.io (Developers, then API Keys) and paste it in Settings.",
  'no-permission': 'Your ElevenLabs key is missing a permission this needs. Edit the key on elevenlabs.io and allow Text to Speech, Speech to Text, Voices and User.',
  'out-of-credits': "Your ElevenLabs credits have run out. Lines you've already saved still play; add credits or wait for your monthly reset to get more.",
  'rate-limited': 'ElevenLabs is busy or your plan has hit its limit for now. Wait a minute and try again.',
  'needs-paid-plan': "ElevenLabs' free plan can't use Voice Library voices from an app. The Starter plan or above can.",
  'voice-missing': 'This voice is no longer available on ElevenLabs. Pick another one for this character.',
  network: "Couldn't reach ElevenLabs. Check your connection and try again.",
  'too-long': 'This passage is too long to send in one go. Split it in the script checker and try again.',
  other: 'ElevenLabs had a problem with that. Try again in a moment.',
}

/** Turns an API answer into a VoiceError. Newer answers use `code`, older ones `status` with other names. */
export function toVoiceError(status: number, body: string, retryAfter?: string | null): VoiceError {
  let code = '', message = ''
  try {
    const d = JSON.parse(body)?.detail
    if (typeof d === 'string') message = d
    else if (Array.isArray(d)) message = d.map(x => `${(x?.loc ?? []).join('.')}: ${x?.msg ?? ''}`).join('; ')
    else if (d) {
      code = [d.code, d.status, d.type].filter(Boolean).join(' ')
      message = [d.message, d.param].filter(Boolean).join(' ')
    }
  } catch { message = body.slice(0, 200) }
  const all = `${code} ${message}`.toLowerCase()
  const has = (re: RegExp) => re.test(all)

  const kind: VoiceErrorKind =
    has(/quota_exceeded|insufficient_credits|exceeds your quota|not enough credits/) ? 'out-of-credits'
    // Before the paid-plan test: "too many requests" answers also suggest upgrading.
    : status === 429 ? 'rate-limited'
    : has(/free users|free tier|paid[_ ]plan|subscription_required|feature_not_available|upgrade your|unusual_activity/) ? 'needs-paid-plan'
    // About one voice, not the key.
    : has(/voice_access_denied/) ? 'voice-missing'
    : has(/model_access_denied/) ? 'needs-paid-plan'
    : has(/missing_permissions?|insufficient_permissions?|missing the permission/) ? 'no-permission'
    : has(/voice_not_found|voice.{0,60}(was not found|not found|does not exist|not in your)/) ? 'voice-missing'
    : has(/text_too_long|max_character|character limit|file_too_large|maximum length/) || status === 413 ? 'too-long'
    : has(/invalid_api_key|missing_api_key/) || status === 401 ? 'bad-key'
    : status === 402 ? 'out-of-credits'
    : status === 403 ? 'no-permission'
    : 'other'

  let say = SAY[kind]
  if (has(/voice_limit|voice slots|maximum (number|amount) of (custom )?voices/)) {
    say = 'Your ElevenLabs account has no room for another voice. Remove one you no longer use on elevenlabs.io, or pick a voice you already have.'
  } else if (has(/model_access_denied/)) {
    say = "Your ElevenLabs account doesn't include this voice quality. Try the other one in Settings."
  } else if (has(/unusual_activity/)) {
    say = 'ElevenLabs has paused free use from this network. A paid plan lifts that.'
  }
  const secs = Number(retryAfter)
  return new VoiceError(kind, say, {
    status, raw: `${code} ${message}`.trim(),
    retryAfterMs: retryAfter && secs >= 0 ? secs * 1000 : undefined,
  })
}

const sleepFor = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => {
  if (signal?.aborted) return no(aborted())
  const stop = () => { clearTimeout(t); no(aborted()) }
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok() }, ms)
  signal?.addEventListener('abort', stop, { once: true })
})

/** At most `max` jobs at once; the next one started is the latest marked urgent, else the oldest. The signal only stops a job that is still waiting. */
class Queue {
  private running = 0
  private waiting: { urgency: { now: boolean }; go: () => void }[] = []
  constructor(private max: number) {}
  async run<T>(urgency: { now: boolean }, job: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw aborted()
    if (this.running >= this.max) {
      await new Promise<void>((ok, no) => {
        const entry = { urgency, go: ok }
        this.waiting.push(entry)
        signal?.addEventListener('abort', () => {
          const i = this.waiting.indexOf(entry)
          if (i >= 0) { this.waiting.splice(i, 1); no(aborted()) }
        }, { once: true })
      })
    } else this.running++
    try { return await job() } finally {
      const i = Math.max(0, this.waiting.findLastIndex(w => w.urgency.now))
      const next = this.waiting.splice(i, 1)[0]
      if (next) next.go() // hands its slot straight on, so `running` is unchanged
      else this.running--
    }
  }
}

const low = (s: unknown) => (typeof s === 'string' && s.trim() ? s.trim().toLowerCase() : undefined)
const str = (s: unknown) => (typeof s === 'string' && s.trim() ? s.trim() : undefined)

type Raw = Record<string, any>
const fromLibrary = (v: Raw): ElVoice => ({
  voiceId: v.voice_id, name: v.name ?? 'Unnamed', ownerId: str(v.public_owner_id),
  gender: low(v.gender), age: low(v.age), accent: low(v.accent), descriptive: low(v.descriptive),
  useCase: low(v.use_case), description: str(v.description), language: low(v.language),
  alsoSpeaks: (v.verified_languages ?? []).map((l: Raw) => low(l?.language)).filter(Boolean),
  category: low(v.category), previewUrl: str(v.preview_url), rate: v.rate ?? undefined,
  customPrice: v.fiat_rate != null, uses: v.usage_character_count_1y ?? v.cloned_by_count ?? 0,
  liveModerated: !!v.live_moderation_enabled, source: 'library',
})
const fromAccount = (v: Raw): ElVoice => {
  const l: Raw = v.labels ?? {}
  return {
    voiceId: v.voice_id, name: v.name ?? 'Unnamed', ownerId: str(v.sharing?.public_owner_id),
    gender: low(l.gender), age: low(l.age), accent: low(l.accent),
    descriptive: low(l.descriptive ?? l.description), useCase: low(l.use_case ?? l['use case']),
    description: str(v.description), language: low(l.language),
    alsoSpeaks: (v.verified_languages ?? []).map((x: Raw) => low(x?.language)).filter(Boolean),
    category: low(v.category), previewUrl: str(v.preview_url), rate: v.sharing?.rate ?? undefined,
    uses: 0, mine: !!v.is_owner || v.category === 'cloned' || v.category === 'generated', source: 'account',
  }
}

/** Words the transcriber should expect. Names only: each request with any costs a fifth more. */
export function keyterms(names: string[] = []): string[] {
  const out = new Map<string, string>()
  for (const n of names) {
    const t = n.replace(/[<>{}[\]\\]/g, ' ').replace(/\s+/g, ' ').trim()
    if (t && t.length <= 50 && t.split(' ').length <= 5) out.set(t.toLowerCase(), t)
  }
  return [...out.values()].slice(0, 50)
}

const audioExt = (type: string) =>
  /mp4|m4a|aac/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : /wav/.test(type) ? 'wav' : /mpeg|mp3/.test(type) ? 'mp3' : 'webm'

export const DEFAULT_SPEECH: SpeechSettings = { stability: 0.5, similarity_boost: 0.75 }

export function createClient(key: string, opts: { backoffMs?: number; timeoutMs?: number } = {}): VoiceClient {
  const backoff = opts.backoffMs ?? 800
  const timeout = opts.timeoutMs ?? 60_000
  const auth = { 'xi-api-key': key.trim() }
  const queue = new Queue(2)
  const searches = new Map<string, Promise<ElVoice[]>>()
  const adding = new Map<string, Promise<string>>()
  const renamed = new Map<string, string>()
  let sendContext = true

  /** One call, read to the end, with a time limit so a hung connection can't freeze a scene. */
  async function once<T>(path: string, init: RequestInit, read: (r: Response) => Promise<T>, signal?: AbortSignal, costs = false): Promise<T> {
    if (signal?.aborted) throw aborted()
    const ctl = new AbortController()
    let timedOut = false
    const stop = () => ctl.abort()
    signal?.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(() => { timedOut = true; ctl.abort() }, timeout)
    try {
      const res = await elFetch(path, { ...init, headers: { ...auth, ...(init.headers as object) }, signal: ctl.signal }, costs)
      if (!res.ok) throw toVoiceError(res.status, await res.text().catch(() => ''), res.headers.get('retry-after'))
      return await read(res)
    } catch (e) {
      if (timedOut) throw new VoiceError('network', 'ElevenLabs took too long to answer. Check your connection and try again.', { raw: 'timeout' })
      if (e instanceof VoiceError || isAbort(e)) throw e
      throw new VoiceError('network', SAY.network, { raw: String(e) })
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
    }
  }

  /** Retries what may pass by itself: busy, server trouble, and one dropped connection. Not a dropped one when it `costs`: the first may have been made and charged. 'little' is worth one more try: marking a line costs next to nothing, and losing it is worse. */
  async function call<T>(path: string, init: RequestInit, read: (r: Response) => Promise<T>, signal?: AbortSignal, costs: boolean | 'little' = false): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try { return await once(path, init, read, signal, !!costs) } catch (e) {
        if (!(e instanceof VoiceError)) throw e
        const server = (e.status ?? 0) >= 500
        const busy = e.kind === 'rate-limited' && !/daily/.test(e.raw)
        const dropped = e.kind === 'network' && e.raw !== 'timeout' && attempt === 0 && costs !== true
        if (!(server || busy || dropped) || attempt >= 3) throw e
        await sleepFor(Math.min(e.retryAfterMs ?? backoff * 2 ** attempt * (0.8 + Math.random() * 0.4), 15_000), signal)
      }
    }
  }

  const json = (r: Response) => r.json() as Promise<Raw>
  const get = (path: string) => call(path, {}, json)

  const client: VoiceClient = {
    async checkKey() {
      if (!key.trim()) return { ok: false, kind: 'bad-key', reason: 'Paste your ElevenLabs key first.' }
      // A key copied with its middle hidden can't even be sent.
      if (/[^\x21-\x7e]/.test(key.trim())) return { ok: false, kind: 'bad-key', reason: SAY['bad-key'] }
      const no = (e: unknown): KeyCheck => {
        if (e instanceof VoiceError) return { ok: false, kind: e.kind, reason: e.message }
        throw e
      }
      /** Asks for nothing at all, so it costs nothing. Only being told the key isn't allowed counts. */
      const barred = (path: string, init: RequestInit) => once(path, { method: 'POST', ...init }, async () => null).then(() => false, e => e instanceof VoiceError && e.kind === 'no-permission')
      const cant = async () => {
        const [speak, hear] = await Promise.all([
          barred('/v1/text-to-speech/key-check', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '' }) }),
          barred('/v1/speech-to-text', { body: new FormData() }),
        ])
        return { speak, hear }
      }
      const MUTE: KeyCheck = { ok: false, kind: 'no-permission', reason: "This key isn't allowed to make voices. Edit it on elevenlabs.io and allow Text to Speech." }
      const DEAF = "This key isn't allowed to listen, so your lines will be heard by the browser or typed. To change that, allow Speech to Text on the key."
      try {
        const s = await get('/v1/user/subscription'), no = await cant()
        if (no.speak) return MUTE
        return {
          ok: true, ...(no.hear && { deaf: true }), tier: str(s.tier), used: s.character_count, limit: s.character_limit,
          resetsAt: s.next_character_count_reset_unix ? s.next_character_count_reset_unix * 1000 : undefined,
          note: [s.tier === 'free' && SAY['needs-paid-plan'], no.hear && DEAF].filter(Boolean).join(' ') || undefined,
        }
      } catch (e) {
        if (!(e instanceof VoiceError) || e.kind !== 'no-permission') return no(e)
      }
      // A restricted key: it can't show the balance, but may do everything that matters.
      const note = "This key works, but it can't show your credit balance. Allow User (read) on the key to see it."
      try {
        await get('/v2/voices?page_size=1')
        const no = await cant()
        return no.speak ? MUTE : { ok: true, note: no.hear ? `${note} ${DEAF}` : note, ...(no.hear && { deaf: true }) }
      } catch (e) {
        if (!(e instanceof VoiceError) || e.kind !== 'no-permission') return no(e)
      }
      // Costs nothing: there is no text to speak. Only the kind of refusal matters.
      try {
        await once('/v1/text-to-speech/key-check', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '' }),
        }, async () => null)
      } catch (e) {
        if (e instanceof VoiceError && ['no-permission', 'bad-key', 'network'].includes(e.kind)) return no(e)
      }
      return { ok: true, note: "This key can speak, but it can't browse voices. Allow Voices (read and write) on the key so the app can cast your play." }
    },

    async credits() {
      try {
        const s = await get('/v1/user/subscription'), limit = Number(s.character_limit)
        if (!(limit >= 0)) return 'hidden'
        return { left: Math.max(0, limit - (Number(s.character_count) || 0)), limit, ...(s.next_character_count_reset_unix && { resetsAt: s.next_character_count_reset_unix * 1000 }) }
      } catch (e) {
        if (e instanceof VoiceError && e.kind === 'no-permission') return 'hidden'
        throw e
      }
    },

    tts(req) {
      return queue.run(req.urgency ?? { now: true }, async () => {
        if (req.urgency) req.urgency.sent = true
        const speak = () => {
          const id = renamed.get(req.voiceId) ?? req.voiceId
          const body: Raw = { text: req.text, model_id: req.model, voice_settings: req.settings ?? DEFAULT_SPEECH }
          if (req.seed !== undefined) body.seed = req.seed
          if (sendContext && req.previousText) body.previous_text = req.previousText
          if (sendContext && req.nextText) body.next_text = req.nextText
          return call(`/v1/text-to-speech/${encodeURIComponent(id)}?output_format=mp3_44100_64`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
          }, async r => {
            const buf = await r.arrayBuffer()
            if (!buf.byteLength) throw new VoiceError('other', 'ElevenLabs sent back an empty recording. Try that line again.', { status: r.status })
            return new Blob([buf], { type: 'audio/mpeg' })
          }, req.signal, true)
        }
        let added = false
        for (;;) {
          const hadContext = sendContext && !!(req.previousText || req.nextText)
          try { return await speak() } catch (e) {
            if (!(e instanceof VoiceError)) throw e
            if (hadContext && (e.status === 400 || e.status === 422) && /previous_text|next_text/.test(e.raw)) {
              sendContext = false
            } else if (e.kind === 'voice-missing' && !added) {
              added = true
              await bringIn(req)
            } else throw e
          }
        }
      }, req.waiting ?? req.signal)
    },

    async transcribe(audio, { names, language = 'en', signal } = {}) {
      const terms = keyterms(names)
      const extras: Record<string, string[]> = {
        language_code: [language], tag_audio_events: ['false'], timestamps_granularity: ['none'],
        numbers_format: ['words'], keyterms: terms,
      }
      const dropped = new Set<string>()
      for (;;) {
        const form = new FormData()
        form.append('model_id', 'scribe_v3')
        for (const [k, vs] of Object.entries(extras)) if (!dropped.has(k)) for (const v of vs) form.append(k, v)
        form.append('file', audio, `line.${audioExt(audio.type)}`)
        try {
          const r = await call('/v1/speech-to-text', { method: 'POST', body: form }, json, signal, 'little')
          return String(r.text ?? '').replace(/\s+/g, ' ').trim()
        } catch (e) {
          if (!(e instanceof VoiceError)) throw e
          if (/too_short|too short|empty_file/.test(e.raw)) return ''
          // Extras only sharpen the result, so one the service objects to is dropped, not fatal.
          const refused = Object.keys(extras).find(k => !dropped.has(k) && e.raw.includes(k))
          if (!refused || (e.status !== 400 && e.status !== 422)) {
            throw e.kind === 'too-long' ? new VoiceError('too-long', 'That recording was too long to check. Try the speech in two halves.', { status: e.status, raw: e.raw }) : e
          }
          dropped.add(refused)
        }
      }
    },

    async listVoices() {
      const out: ElVoice[] = []
      let token = ''
      for (let page = 0; page < 5; page++) {
        const r = await get(`/v2/voices?page_size=100${token ? `&next_page_token=${encodeURIComponent(token)}` : ''}`)
        out.push(...(r.voices ?? []).map(fromAccount))
        if (!r.has_more || !r.next_page_token) break
        token = r.next_page_token
      }
      return out
    },

    searchLibrary(q) {
      const p = new URLSearchParams({ page_size: String(q.pageSize ?? 100), include_custom_rates: 'false' })
      const set = (k: string, v?: string | number) => { if (v !== undefined && v !== '') p.set(k, String(v)) }
      set('gender', q.gender); set('age', q.age); set('accent', q.accent); set('language', q.language)
      set('search', q.search); set('category', q.category); set('sort', q.sort); set('page', q.page)
      for (const u of q.useCases ?? []) p.append('use_cases', u)
      const path = `/v1/shared-voices?${p}`
      let hit = searches.get(path)
      if (!hit) {
        hit = get(path).then(r => (r.voices ?? []).map(fromLibrary))
        searches.set(path, hit)
        hit.catch(() => searches.delete(path))
      }
      return hit
    },

    async addVoice(ownerId, voiceId, name) {
      const r = await call(`/v1/voices/add/${encodeURIComponent(ownerId)}/${encodeURIComponent(voiceId)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ new_name: name }),
      }, json)
      const id = str(r.voice_id) ?? voiceId
      if (id !== voiceId) renamed.set(voiceId, id)
      return id
    },
  }

  /** Adds a library voice to the account. Two lines in the same new voice share one attempt. */
  function bringIn(req: TtsRequest): Promise<string> {
    let p = adding.get(req.voiceId)
    if (!p) {
      p = (async () => {
        let owner = req.ownerId
        let name = req.voiceName
        if (!owner && name) {
          // Library names often carry a tagline ("Talia - Warm and soft"); the first part finds it.
          const found = (await client.searchLibrary({ search: name.split(/\s+[-–—|]\s+/)[0] })).find(v => v.voiceId === req.voiceId)
          owner = found?.ownerId
          name = found?.name ?? name
        }
        if (!owner) throw new VoiceError('voice-missing', SAY['voice-missing'])
        return client.addVoice(owner, req.voiceId, name ?? 'OffBook voice')
      })()
      adding.set(req.voiceId, p)
      p.catch(() => adding.delete(req.voiceId))
    }
    return p
  }

  return client
}
