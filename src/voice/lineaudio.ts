/** Turns lines into clips: what to send, what it costs, and never paying for the same words twice. */
import type { CastVoice, Item, LineItem, Play, Settings, VoiceBrief, VoiceModel } from '../core/types'
import { isLine, spoken } from '../core/types'
import { DEFAULT_SPEECH, VoiceError, type SpeechSettings, type VoiceClient } from './elevenlabs'

/** Where clips are kept. src/store/db.ts provides this. */
export type AudioStore = {
  getAudio(key: string): Promise<Blob | undefined>
  putAudio(key: string, blob: Blob, meta: { chars: number; playId: string }): Promise<unknown>
  audioKeys(): Promise<Set<string>>
}

/** cyrb53: small, quick, and sync, which SubtleCrypto isn't. */
function cyrb53(s: string, seed: number): number {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return 4294967296 * (2097151 & b) + (a >>> 0)
}

export function audioKey(voiceId: string, model: VoiceModel, text: string, settings: SpeechSettings = DEFAULT_SPEECH): string {
  const s = [voiceId, model, settings.stability, settings.similarity_boost, text].join('\u0001')
  return cyrb53(s, 1).toString(36) + cyrb53(s, 2).toString(36)
}

// ---------------------------------------------------------------- directions → delivery

/** `sound` tags make a noise of their own, so they mean something even with no words after them. */
const TAGS: { re: RegExp; tag: string; sound?: boolean }[] = [
  { re: /\bwhisper/, tag: '[whispers]' },
  { re: /\b(shout|yell|scream|bellow|roar|holler|cry(ing)? out|cries out|call(s|ing)? (out|off|up|down|after))/, tag: '[shouting]' },
  { re: /\b(laugh|chuckl|giggl|cackl)/, tag: '[laughs]', sound: true },
  { re: /\b(cry|cries|crying|sob|sobs|sobbing|weep|weeps|weeping|tearful|in tears|through tears)\b/, tag: '[crying]', sound: true },
  { re: /\bsigh/, tag: '[sighs]', sound: true },
  { re: /\bgasp/, tag: '[gasps]', sound: true },
  { re: /\b(exhal|breathes out)/, tag: '[exhales]', sound: true },
  { re: /\b(gulp|swallows)/, tag: '[gulps]', sound: true },
  { re: /\bsnort/, tag: '[snorts]', sound: true },
  { re: /\b(sings|singing|sung)\b/, tag: '[sings]' },
  { re: /\b(excited|excitedly|thrilled|elated|overjoyed)\b/, tag: '[excited]' },
  { re: /\b(sarcastic|sarcastically|mocking|mockingly)\b/, tag: '[sarcastic]' },
  { re: /\b(angry|angrily|furious|furiously|enraged|in a rage)\b/, tag: '[angry]' },
  { re: /\b(quietly|softly|hushed|sotto voce|under (his|her|their) breath|low voice)\b/, tag: '[quietly]' },
  { re: /\b(nervous|nervously|anxiously)\b/, tag: '[nervous]' },
  { re: /\b(curious|curiously)\b/, tag: '[curious]' },
  { re: /\b(mischievous|mischievously|slyly)\b/, tag: '[mischievously]' },
  { re: /\b(sadly|mournfully)\b/, tag: '[sad]' },
]
/** The direction says it is not happening, is over, or is about somebody else. */
const NOT_THIS = /\b(stops?|stopped|stopping|not|without|never|no longer|almost|who|while|as)\b|n't\b/i
/** "(Nell sighs.)" inside someone else's line is Nell's sigh. */
const SOMEONE_ELSE = /^\W*((mr|mrs|ms|miss|dr|the)\b\.? *)?(?!(he|she|they|then|and|both|half|just)\b)(?!\w+ly\b)[\p{L}'-]+ (laughs|chuckles|giggles|cackles|sighs|cries|sobs|weeps|gasps|exhales|gulps|swallows|snorts|sings|shouts|yells|screams|whispers|calls)\b/iu

/** The delivery tag for an inline direction, if it plainly describes how the line is said. */
export function tagFor(direction: string): { tag: string; sound: boolean } | undefined {
  const d = direction.replace(/[()[\]]/g, ' ').trim()
  if (d.split(/\s+/).length > 10 || NOT_THIS.test(d) || SOMEONE_ELSE.test(d)) return
  const hit = TAGS.find(t => t.re.test(d.toLowerCase()))
  return hit && { tag: hit.tag, sound: !!hit.sound }
}
const isPause = (d: string) => /^\W*(a )?(short |long |brief |slight )?(beat|pause|silence)\W*$/i.test(d)

/** Script typography → what a voice reads well. */
export function tidy(s: string): string {
  return s
    .replace(/[[\]{}<>]/g, ' ') // brackets would be taken for audio tags
    .replace(/[*_]+/g, '')
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/(\.\s*){3,}|…+/g, '… ')
    .replace(/\s*(-{2,}|—|–(?!\d)|(?<=\s)-(?=\s))\s*/g, ' — ')
    .replace(/(— )+/g, '— ')
    .replace(/\s+([,.;:!?…])/g, '$1')
    .replace(/\s+/g, ' ').trim()
}
const sayable = (s: string) => /[\p{L}\p{N}]/u.test(s)

export type TextPart = { by: 'actor' | 'narrator'; text: string }

/** Splits a line into what the actor says (with tags) and, if wanted, what the narrator reads. */
export function lineParts(line: LineItem, readDirections: boolean, tags = true): TextPart[] {
  const parts: TextPart[] = []
  let buf = '', delivery = ''
  const flush = () => {
    const words = buf.replace(/\[[a-z ]+\]/g, '')
    if (sayable(words) || /\[(laughs|crying|sighs|gasps|exhales|gulps|snorts)\]/.test(buf)) parts.push({ by: 'actor', text: buf.replace(/\s+/g, ' ').trim() })
    buf = ''
  }
  for (const seg of line.segs) {
    if (seg.k === 'say') {
      const t = tidy(seg.t)
      if (!t) continue
      buf += ` ${delivery} ${t}`
      delivery = ''
      continue
    }
    if (readDirections && sayable(seg.t)) {
      flush()
      const t = tidy(seg.t.replace(/[()]/g, ' '))
      parts.push({ by: 'narrator', text: /[.!?…]$/.test(t) ? t : `${t}.` })
    } else if (isPause(seg.t) && buf) buf += ' …'
    const hit = tags ? tagFor(seg.t) : undefined
    // Sounds happen where they're written; a manner waits for the words it colours.
    // With the narrator reading, everything waits: "(She laughs.)" comes before the laugh.
    if (hit) { if (hit.sound && !readDirections) buf += ` ${hit.tag}`; else delivery = hit.tag }
  }
  flush()
  return parts
}

/** The text to synthesise for a whole line in the character's own voice. '' when there is nothing to say. */
export function ttsText(line: LineItem, { withDirections = false }: { withDirections?: boolean } = {}): string {
  return lineParts(line, withDirections).map(p => p.text).join(' ')
}

// ---------------------------------------------------------------- planning

export type PlanItem = {
  key: string
  text: string
  /** The same words without audio tags, for the device's own voice. */
  plain: string
  /** Absent until the play has been cast. */
  voice?: CastVoice
  chars: number
  kind: 'line' | 'dir'
  itemId: string
  /** Character speaking; absent for the narrator. */
  characterId?: string
  /** Everyone who has the line. The first of them voices it. */
  who: string[]
  brief: VoiceBrief
  /** Position in the cast, narrator last. Keeps device voices apart. */
  voiceIndex: number
  model: VoiceModel
  playId: string
  previousText?: string
  nextText?: string
}

/** Every clip needed to run these items, in order. The person's own lines are left out unless asked for. */
export function planScene(
  items: Item[], play: Play, settings: Pick<Settings, 'voiceModel' | 'readDirections'>,
  { includeMe = false }: { includeMe?: boolean } = {},
): PlanItem[] {
  const out: PlanItem[] = []
  const model = settings.voiceModel
  const cast = new Map(play.characters.map((c, i) => [c.id, { c, i }]))
  let cue = ''

  const add = (text: string, item: Item, who: string[], byNarrator: boolean, context: { previousText?: string; nextText?: string }) => {
    const speaker = byNarrator ? undefined : who.map(id => cast.get(id)).find(Boolean)
    const voice = byNarrator || !speaker ? play.narrator.voice : speaker.c.voice
    out.push({
      key: audioKey(voice?.voiceId ?? '', model, text), text,
      plain: text.replace(/\[[a-z ]+\]/g, ' ').replace(/\s+/g, ' ').trim(),
      voice, chars: text.length, kind: byNarrator ? 'dir' : 'line', itemId: item.id,
      characterId: speaker?.c.id, who: byNarrator ? [] : who,
      brief: speaker?.c.brief ?? play.narrator.brief, voiceIndex: speaker?.i ?? play.characters.length,
      model, playId: play.id, ...context,
    })
  }

  for (const item of items) {
    if (!isLine(item)) {
      if (settings.readDirections && sayable(item.text)) add(tidy(item.text.replace(/^\s*\(|\)\s*$/g, '')), item, [], true, {})
      continue
    }
    if (includeMe || !play.me || !item.who.includes(play.me)) {
      const parts = lineParts(item, settings.readDirections)
      parts.forEach((p, i) => {
        if (p.by === 'narrator') return add(p.text, item, item.who, true, {})
        // The words around it help the voice find the sense: the cue before, the rest of the line after.
        const before = parts.slice(0, i).filter(x => x.by === 'actor').at(-1)?.text ?? cue
        const after = parts.slice(i + 1).find(x => x.by === 'actor')?.text
        add(p.text, item, item.who, false, {
          ...(before && { previousText: before.slice(-300) }), ...(after && { nextText: after.slice(0, 300) }),
        })
      })
    }
    cue = tidy(spoken(item)) || cue
  }
  return out
}

/** v4 costs one credit a character, Turbo half. */
export const creditsFor = (chars: number, model: VoiceModel) => (model === 'eleven_v4_turbo' ? Math.ceil(chars / 2) : chars)

export type Estimate = {
  /** Different clips in the plan. */
  total: number
  /** How many of them aren't on this device yet. */
  toBuy: number
  /** What those would cost. */
  credits: number
}
const distinct = (plan: PlanItem[]) => [...new Map(plan.map(p => [p.key, p])).values()]

export function estimate(plan: PlanItem[], haveKeys: Set<string>): Estimate {
  const all = distinct(plan), missing = all.filter(p => !haveKeys.has(p.key))
  return { total: all.length, toBuy: missing.length, credits: missing.reduce((n, p) => n + creditsFor(p.chars, p.model), 0) }
}

// ---------------------------------------------------------------- fetching

export type BuyProgress = { done: number; total: number; credits: number }
export type BuyResult = {
  bought: number
  credits: number
  /** Clips that couldn't be made, though the rest went on. */
  failed: { item: PlanItem; error: VoiceError }[]
  /** Set when it had to give up early: no credits, bad key, no connection. */
  stopped?: VoiceError
  /** The person pressed stop. */
  cancelled?: boolean
}

export type LineAudio = {
  /** The clip, from this device or freshly made. Jumps the queue ahead of anything being saved up. */
  ensure(item: PlanItem): Promise<Blob>
  /** The clip if it is already here. Never asks for one. */
  saved(item: PlanItem): Promise<Blob | undefined>
  /** Quietly readies the next few clips. Never throws. */
  prefetch(items: PlanItem[], ahead?: number): Promise<void>
  buyAll(plan: PlanItem[], onProgress?: (p: BuyProgress) => void, signal?: AbortSignal): Promise<BuyResult>
}

/** Errors that would hit every other line as well. */
const HOPELESS = new Set(['bad-key', 'no-permission', 'out-of-credits', 'needs-paid-plan', 'network', 'rate-limited'])
const asVoiceError = (e: unknown) => (e instanceof VoiceError ? e : new VoiceError('other', 'Something went wrong making that line. Try again.', { raw: String(e) }))

export function createLineAudio(client: Pick<VoiceClient, 'tts'>, store: AudioStore): LineAudio {
  const busy = new Map<string, { blob: Promise<Blob>; urgency: { now: boolean } }>()
  /** Clips the device had no room to save: paid for, so kept while the page is open. */
  const unsaved = new Map<string, Blob>()

  const cached = async (key: string) => unsaved.get(key) ?? (await store.getAudio(key).catch(() => undefined))

  function get(item: PlanItem, now: boolean): Promise<Blob> {
    const running = busy.get(item.key)
    if (running) {
      if (now) running.urgency.now = true
      return running.blob
    }
    const urgency = { now }
    const blob = (async () => {
      const have = await cached(item.key)
      if (have) return have
      if (!item.voice) throw new VoiceError('voice-missing', 'No voice has been chosen for this character yet.')
      const made = await client.tts({
        voiceId: item.voice.voiceId, ownerId: item.voice.ownerId, voiceName: item.voice.name,
        text: item.text, model: item.model, settings: DEFAULT_SPEECH, seed: cyrb53(item.key, 3) % 4294967296,
        previousText: item.previousText, nextText: item.nextText, urgency,
      })
      try { await store.putAudio(item.key, made, { chars: item.chars, playId: item.playId }) } catch { unsaved.set(item.key, made) }
      return made
    })()
    busy.set(item.key, { blob, urgency })
    const clear = () => { busy.delete(item.key) }
    blob.then(clear, clear)
    return blob
  }

  return {
    ensure: item => get(item, true),
    saved: item => cached(item.key),

    async prefetch(items, ahead = 4) {
      const next = distinct(items.slice(0, ahead)).filter(i => i.voice)
      await Promise.all(next.map(i => get(i, false).catch(() => undefined)))
    },

    async buyAll(plan, onProgress, signal) {
      const have = await store.audioKeys().catch(() => new Set<string>())
      const todo = distinct(plan).filter(p => !have.has(p.key) && !unsaved.has(p.key))
      const result: BuyResult = { bought: 0, credits: 0, failed: [] }
      const goneVoices = new Map<string, VoiceError>()
      const total = todo.length
      let done = 0
      const tell = () => onProgress?.({ done, total, credits: result.credits })
      tell()
      const worker = async () => {
        while (todo.length && !result.stopped && !signal?.aborted) {
          const item = todo.shift()!
          const gone = goneVoices.get(item.voice?.voiceId ?? '')
          try {
            if (gone) throw gone
            await get(item, false)
            result.bought++
            result.credits += creditsFor(item.chars, item.model)
          } catch (e) {
            const error = asVoiceError(e)
            if (HOPELESS.has(error.kind)) { result.stopped ??= error; return }
            if (error.kind === 'voice-missing') goneVoices.set(item.voice?.voiceId ?? '', error)
            result.failed.push({ item, error })
          }
          done++
          tell()
        }
      }
      // A clip already under way when they press stop is finished and saved: it has been paid for.
      await Promise.all([worker(), worker()])
      if (signal?.aborted) result.cancelled = true
      return result
    },
  }
}
