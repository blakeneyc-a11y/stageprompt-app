/** Shared data model. Every module speaks these types; nothing here is specific to one play. */

/** A stretch of a line: spoken words, or an inline stage direction such as "(Reading)". */
export type Seg = { k: 'say' | 'dir'; t: string }

export type LineItem = {
  id: string
  kind: 'line'
  /** Character ids. More than one when people speak together. */
  who: string[]
  segs: Seg[]
  page?: number
  /** Set when the reader was unsure; shown in the script checker until cleared. */
  flag?: string
  /** Cut from this production: stays visible in the script, skipped everywhere else. */
  cut?: boolean
}
export type DirItem = { id: string; kind: 'dir'; text: string; page?: number; flag?: string; cut?: boolean }
export type Item = LineItem | DirItem

export type Scene = {
  id: string
  /** "Act One". Absent when the play has no acts. */
  act?: string
  title: string
  /** One short sentence on what happens. */
  summary?: string
  /** True when the script itself has no break here and the reader proposed one. */
  proposed?: boolean
  items: Item[]
}

export type Gender = 'female' | 'male' | 'neutral'
export type Age = 'child' | 'young' | 'middle' | 'old'

/** What the script says about how someone sounds. Drives casting. */
export type VoiceBrief = {
  gender: Gender
  age: Age
  /** e.g. "Canadian", "British", "American Southern". Empty when the script gives no clue. */
  accent?: string
  /** Two to five plain adjectives, e.g. ["weary", "dry", "soft-spoken"]. */
  traits: string[]
  /** Words from the script, or a paraphrase of them, that led to this. */
  evidence?: string
}

export type CastVoice = {
  provider: 'elevenlabs'
  voiceId: string
  name: string
  /** Needed to add a Voice Library voice to the account the first time it is used. */
  ownerId?: string
  previewUrl?: string
  labels?: Record<string, string>
  /** Why the app chose it, one short sentence. */
  reason?: string
  /** True once the person picks it by hand: auto-casting never replaces it. */
  chosen?: boolean
}

export type Character = {
  id: string
  /** Display name, "Mr. Lawrence". */
  name: string
  /** Other headings the script uses for the same person. */
  aliases?: string[]
  description?: string
  brief: VoiceBrief
  voice?: CastVoice
  /** Index into the gel palette. Stable for the life of the play. */
  colour: number
}

export type Play = {
  id: string
  title: string
  author?: string
  characters: Character[]
  scenes: Scene[]
  /** Voice for stage directions. */
  narrator: { brief: VoiceBrief; voice?: CastVoice }
  /** The character the person is playing. */
  me?: string
  source?: { file: string; readBy: 'claude' | 'quick'; at: number }
  createdAt: number
  updatedAt: number
}

export type Attempt = { at: number; mode: Mode; score: number; said: string; help: Help; prompted: boolean }
export type LineProgress = { lineId: string; attempts: Attempt[]; /** 0 new … 5 solid */ box: number; due: number }

export type Mode = 'listen' | 'run' | 'cues' | 'build' | 'offbook'
export type Help = 'full' | 'initials' | 'hidden'

export type VoiceModel = 'eleven_v4' | 'eleven_v4_turbo'

export type Settings = {
  voiceModel: VoiceModel
  /** Read stage directions aloud in the narrator's voice. */
  readDirections: boolean
  /** 0.75 – 1.5 */
  speed: number
  /** How long a pause may last before the app decides the line is over, in ms. */
  patience: number
  listenWith: 'auto' | 'elevenlabs' | 'browser' | 'type'
  /** Highest strictness marks contractions and small words. */
  strict: 'word' | 'sense'
}
export const DEFAULT_SETTINGS: Settings = {
  voiceModel: 'eleven_v4', readDirections: false, speed: 1, patience: 1000, listenWith: 'auto', strict: 'word',
}

export const spoken = (l: LineItem) => l.segs.filter(s => s.k === 'say').map(s => s.t).join(' ').replace(/\s+/g, ' ').trim()
export const isLine = (i: Item): i is LineItem => i.kind === 'line'
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
