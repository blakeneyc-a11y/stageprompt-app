/** Turns lines into clips: what to send, what it costs, and never paying for the same words twice. */
import type { CastVoice, Item, LineItem, Play, Settings, VoiceBrief, VoiceModel } from '../core/types'
import { DEFAULT_SETTINGS, isLine, isMine, spoken } from '../core/types'
import { asStaged } from '../core/practice'
import { isShort, mayDouble, oneGo } from './onetake'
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

export function audioKey(voiceId: string, model: VoiceModel, text: string, settings: SpeechSettings = DEFAULT_SPEECH, take = 0): string {
  const s = [voiceId, model, settings.stability, settings.similarity_boost, text, ...(take > 0 ? [take] : [])].join('\u0001')
  return cyrb53(s, 1).toString(36) + cyrb53(s, 2).toString(36)
}

/** Lower is more expressive and less predictable. */
const STABILITY: Record<Settings['acting'], number> = { plain: 0.6, acted: 0.4, big: 0.25 }
export const speechFor = (acting: Settings['acting']): SpeechSettings => ({ ...DEFAULT_SPEECH, stability: STABILITY[acting] })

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
    .replace(/(?<![\p{L}\p{N}])\/|\/(?![\p{L}\p{N}])/gu, ' ') // marks where the next person cuts in; "either/or" stays
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/(\.\s*){3,}|…+/g, '… ')
    .replace(/\s*(-{2,}|—|–(?!\d)|(?<=\s)-(?=\s))\s*/g, ' — ')
    .replace(/(— )+/g, '— ')
    .replace(/\s+([,.;:!?…])/g, '$1')
    .replace(/\s+/g, ' ').trim()
}
const sayable = (s: string) => /[\p{L}\p{N}]/u.test(s)

export type TextPart = {
  by: 'actor' | 'narrator'
  text: string
  /** The script's own words, no notes. */
  plain: string
}
const unnoted = (s: string) => s.replace(/\[[^\][]*\]/g, ' ').replace(/\s+/g, ' ').trim()
const narrated = (direction: string): TextPart => {
  const t = tidy(direction.replace(/[()]/g, ' ')), text = /[.!?…]$/.test(t) ? t : `${t}.`
  return { by: 'narrator', text, plain: text }
}

// ---- acting notes ----

const NOTE = /\[([^\][]*)\]/g
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’ʼ]*/gu
const fold = (w: string) => w.normalize('NFKD').replace(/[\p{M}'’ʼ]/gu, '').toLowerCase()
const wordsIn = (s: string) => (s.match(WORD) ?? []).map(fold)
const MAX_NOTE = 80

const PAUSE = /\b(pause|beat|silence)$/i
/** Over in a moment, so the manner before it still holds after: "[a small laugh]", "[sighs softly]". */
const MOMENT = /^(\S+ ){0,3}((laugh|chuckle|giggle|cackle|sigh|gasp|exhale|inhale|gulp|snort|sniff|sob|swallow|cough|groan|breath)s?|clears (\w+ )?throat|breathes (in|out))( \w+ly)?$/i
/** "[under his breath]" and "[holding back a sob]" go on for as long as the words do. */
const LASTING = /\b(under|out of|below)\b|\b(?!catching|taking|drawing)\w+ing\b/i
const isMoment = (n: string) => MOMENT.test(n) && !LASTING.test(n)
/** Something to hear even with no words after it. */
const isNoise = (n: string) => isMoment(n) || /^(crying|sobbing|weeping|laughing)$/i.test(n)

function tidyNote(n: string): string {
  const t = tidy(n)
  return !sayable(t) ? '' : t.length > MAX_NOTE ? t.slice(0, MAX_NOTE).replace(/[\s,;]+\S*$/, '') : t
}

/** The line as the acting notes have it, cut where the narrator comes in. Undefined when the notes don't fit the words. */
function actedParts(line: LineItem, readDirections: boolean): TextPart[] | undefined {
  if (!line.acting) return
  const text = line.acting.replace(/<[^<>]*>|\{[^{}]*\}/g, ' ')
  // Same length as the text, so that word positions hold in both.
  const at = [...text.replace(NOTE, n => ' '.repeat(n.length)).matchAll(WORD)]
  const script = line.segs.filter(s => s.k === 'say').flatMap(s => wordsIn(tidy(s.t)))
  if (at.length !== script.length || at.some((m, i) => fold(m[0]) !== script[i])) return

  const parts: TextPart[] = []
  let from = 0, count = 0, plain = '', inForce = ''
  const perform = (to: number) => {
    const before = inForce
    let out = '', said = false, led = false
    text.slice(from, to).split(NOTE).forEach((piece, i) => {
      if (i % 2) {
        const note = tidyNote(piece)
        if (!note) return
        if (!isMoment(note) && !PAUSE.test(note)) { inForce = note; led ||= !said }
        out += ` [${note}]`
        return
      }
      const t = tidy(piece)
      if (!t) return
      said ||= sayable(t)
      out += (/^[,.;:!?…]/.test(t) ? '' : ' ') + t
    })
    // A note after the last word colours nothing, unless it is a sound.
    for (let m; (m = /\s*\[([^\][]*)\]$/.exec(out)) && !isNoise(m[1]);) out = out.slice(0, m.index)
    out = out.trim()
    if (said) parts.push({ by: 'actor', text: before && !led ? `[${before}] ${out}` : out, plain: tidy(plain) })
    else if ([...out.matchAll(NOTE)].some(m => isNoise(m[1]))) parts.push({ by: 'actor', text: out, plain: '' })
    from = to
    plain = ''
  }
  /** Just past the last word spoken so far and the punctuation that belongs to it. */
  const here = () => {
    if (!count) return 0
    const end = at[count - 1].index + at[count - 1][0].length
    return end + /^[^\s[\p{L}\p{N}]*(\s+[^\s[\p{L}\p{N}"“'‘(]+(?=\s|\[|$))*/u.exec(text.slice(end))![0].length
  }
  for (const seg of line.segs) {
    if (seg.k === 'say') { plain += ` ${seg.t}`; count += wordsIn(tidy(seg.t)).length }
    else if (readDirections && sayable(seg.t)) { perform(here()); parts.push(narrated(seg.t)) }
    else if (isPause(seg.t) && plain) plain += ' …'
  }
  perform(text.length)
  return parts
}

/** Splits a line into what the actor says (with notes, unless `acted` is false) and, if wanted, what the narrator reads. */
export function lineParts(line: LineItem, readDirections: boolean, acted = true): TextPart[] {
  const performed = acted ? actedParts(line, readDirections) : undefined
  if (performed) return performed
  const parts: TextPart[] = []
  let buf = '', delivery = ''
  const flush = () => {
    const plain = unnoted(buf)
    if (sayable(plain) || /\[(laughs|crying|sighs|gasps|exhales|gulps|snorts)\]/.test(buf)) parts.push({ by: 'actor', text: buf.replace(/\s+/g, ' ').trim(), plain })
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
      parts.push(narrated(seg.t))
    } else if (isPause(seg.t) && buf) buf += ' …'
    const hit = acted ? tagFor(seg.t) : undefined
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
  /** The script's words without notes or stress marks, for the device's own voice. */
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
  speech: SpeechSettings
  /** How fast this character talks, against everyone else. */
  pace?: number
  playId: string
  previousText?: string
  nextText?: string
}

/** What decides how a clip sounds, besides the voice. */
export type SoundSettings = Pick<Settings, 'voiceModel' | 'readDirections'> & Partial<Pick<Settings, 'acting'>>

/** Every clip needed to run these items, in order. The person's own lines are left out unless asked for. */
export function planScene(
  items: Item[], play: Play, settings: SoundSettings,
  { includeMe = false }: { includeMe?: boolean } = {},
): PlanItem[] {
  const out: PlanItem[] = []
  const model = settings.voiceModel, acting = settings.acting ?? DEFAULT_SETTINGS.acting
  const cast = new Map(play.characters.map((c, i) => [c.id, { c, i }]))
  let cue = ''

  const add = ({ by, text, plain }: TextPart, item: Item, who: string[], context: { previousText?: string; nextText?: string }) => {
    const byNarrator = by === 'narrator'
    const speaker = byNarrator ? undefined : who.map(id => cast.get(id)).find(Boolean)
    const voice = byNarrator || !speaker ? play.narrator.voice : speaker.c.voice
    const pace = (byNarrator || !speaker ? play.narrator : speaker.c).pace
    const speech = speechFor(byNarrator ? 'plain' : acting)
    out.push({
      key: audioKey(voice?.voiceId ?? '', model, text, speech, byNarrator || !isLine(item) ? 0 : item.take), text, plain, speech,
      voice, chars: text.length, kind: byNarrator ? 'dir' : 'line', itemId: item.id,
      characterId: speaker?.c.id, who: byNarrator ? [] : who,
      brief: speaker?.c.brief ?? play.narrator.brief, voiceIndex: speaker?.i ?? play.characters.length,
      model, playId: play.id, ...(pace && { pace }), ...context,
    })
  }

  for (const item of items) {
    if (!isLine(item)) {
      const text = tidy(item.text.replace(/^\s*\(|\)\s*$/g, ''))
      if (settings.readDirections && sayable(text)) add({ by: 'narrator', text, plain: text }, item, [], {})
      continue
    }
    if (includeMe || !isMine(item, play.me)) {
      const parts = lineParts(item, settings.readDirections, acting !== 'plain')
      parts.forEach((p, i) => {
        if (p.by === 'narrator') return add(p, item, item.who, {})
        // The words around it help the voice find the sense: the cue before, the rest of the line after.
        const before = parts.slice(0, i).filter(x => x.by === 'actor' && x.plain).at(-1)?.plain ?? cue
        // A few words with text around them is what the voices tend to say twice. They have their acting note to go by.
        if (isShort(spoken(item))) return add(p, item, item.who, {})
        const after = parts.slice(i + 1).find(x => x.by === 'actor' && x.plain)?.plain
        add(p, item, item.who, {
          ...(before && { previousText: before.slice(-300) }), ...(after && { nextText: after.slice(0, 300) }),
        })
      })
    }
    cue = tidy(spoken(item)) || cue
  }
  return out
}

/** Keys of every clip the play can use with these settings, whoever is playing whom. For packing a copy for the cast. */
export function keysFor(play: Play, settings: SoundSettings): Set<string> {
  const items = asStaged(play).scenes.flatMap(s => s.items)
  // A line fed to the person learning it is never cut up by directions, so those whole clips are wanted too.
  const plans = [...new Set([settings.readDirections, false])].map(readDirections => planScene(items, play, { ...settings, readDirections }, { includeMe: true }))
  return new Set(plans.flat().filter(p => p.voice).map(p => p.key))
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
  /** Forgets what was asked for by `ensure` and `prefetch` but not yet sent: the scene has moved on. */
  abandon(): void
  buyAll(plan: PlanItem[], onProgress?: (p: BuyProgress) => void, signal?: AbortSignal): Promise<BuyResult>
}

const byKey = new Map<string, Promise<Blob>>()
/** The clip to play: the saved one, less any second go at the line. What is saved stays as it came. */
export function once(item: Pick<PlanItem, 'key' | 'plain'>, clip: Blob): Promise<Blob> {
  if (!mayDouble(item.plain)) return Promise.resolve(clip)
  let done = byKey.get(item.key)
  if (!done) { byKey.set(item.key, done = oneGo(clip, item.plain, () => byKey.delete(item.key))); if (byKey.size > 300) byKey.delete(byKey.keys().next().value!) }
  return done
}

/** Errors that would hit every other line as well. */
const HOPELESS = new Set(['bad-key', 'no-permission', 'out-of-credits', 'needs-paid-plan', 'network', 'rate-limited'])
const asVoiceError = (e: unknown) => (e instanceof VoiceError ? e : new VoiceError('other', 'Something went wrong making that line. Try again.', { raw: String(e) }))

export function createLineAudio(client: Pick<VoiceClient, 'tts'>, store: AudioStore): LineAudio {
  const busy = new Map<string, { blob: Promise<Blob>; urgency: { now: boolean; sent?: boolean }; waiting: AbortController; keep: boolean }>()
  /** Clips the device had no room to save: paid for, so kept while the page is open. */
  const unsaved = new Map<string, Blob>()
  let full = false

  const cached = async (key: string) => unsaved.get(key) ?? (await store.getAudio(key).catch(() => undefined))

  function get(item: PlanItem, now: boolean, keep = false): Promise<Blob> {
    const running = busy.get(item.key)
    if (running) {
      if (now) running.urgency.now = true
      if (keep) running.keep = true
      return running.blob
    }
    const urgency: { now: boolean; sent?: boolean } = { now }, waiting = new AbortController()
    const blob = (async () => {
      const have = await cached(item.key)
      if (have) return have
      if (!item.voice) throw new VoiceError('voice-missing', 'No voice has been chosen for this character yet.')
      const made = await client.tts({
        voiceId: item.voice.voiceId, ownerId: item.voice.ownerId, voiceName: item.voice.name,
        text: item.text, model: item.model, settings: item.speech, seed: cyrb53(item.key, 3) % 4294967296,
        previousText: item.previousText, nextText: item.nextText, urgency, waiting: waiting.signal,
      })
      const kept = await store.putAudio(item.key, made, { chars: item.chars, playId: item.playId }).catch(() => false)
      full = kept === false
      if (full) unsaved.set(item.key, made)
      return made
    })()
    const entry = { blob, urgency, waiting, keep }
    busy.set(item.key, entry)
    const clear = () => { if (busy.get(item.key) === entry) busy.delete(item.key) }
    blob.then(clear, clear)
    return blob
  }

  return {
    ensure: async item => once(item, await get(item, true)),
    saved: async item => { const have = await cached(item.key); return have && once(item, have) },
    abandon() { for (const [key, x] of [...busy]) if (!x.keep && !x.urgency.sent) { busy.delete(key); x.waiting.abort() } },

    async prefetch(items, ahead = 4) {
      const next = distinct(items.slice(0, ahead)).filter(i => i.voice)
      await Promise.all(next.map(i => get(i, false).catch(() => undefined)))
    },

    async buyAll(plan, onProgress, signal) {
      // Paid for while the device was full. There may be room now.
      const holding = new Map(plan.map(p => [p.key, p]))
      for (const [key, clip] of [...unsaved]) {
        const p = holding.get(key)
        if (p && await store.putAudio(key, clip, { chars: p.chars, playId: p.playId }).catch(() => false)) unsaved.delete(key)
      }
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
            await get(item, false, true)
            result.bought++
            result.credits += creditsFor(item.chars, item.model)
            if (full) { result.stopped ??= new VoiceError('other', 'This device is out of room, so no more voices can be kept. Free some space, then carry on.'); return }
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
