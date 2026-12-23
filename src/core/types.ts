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
  /**
   * How the voice should perform it: the spoken words again, with acting notes in [square brackets] where the delivery
   * changes. "[brightly, covering] Fine. [short pause] Why wouldn't I be?" Ignored when its words no longer match the line's.
   */
  acting?: string
  /** Goes up when they ask for another take of this line, so the voice records it afresh. */
  take?: number
}
export type DirItem = { id: string; kind: 'dir'; text: string; page?: number; flag?: string; cut?: boolean }
export type Item = LineItem | DirItem

/** A section as one character lives it. Written to the actor: "You come down to breakfast and find a stranger at the table." */
export type SceneView = {
  t: string
  /** What this character is after here, as a plain phrase: "to get him out before Sylvia takes to him". */
  want?: string
}

export type Scene = {
  id: string
  /** "Act One". Absent when the play has no acts. */
  act?: string
  title: string
  /** One short sentence on what happens. */
  summary?: string
  /** True when the script itself has no break here and the reader proposed one. */
  proposed?: boolean
  /** By character id, for the ones who are in it. */
  views?: Record<string, SceneView>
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

/** How their mouth is drawn. Whatever is left out follows from the brief. */
export type Look = { mouth: 'female' | 'male' | 'child'; hair: 'none' | 'moustache' | 'goatee' | 'beard'; teeth: 'even' | 'gap' | 'fangs' | 'gold' }

/** Notes for whoever plays them, drawn from the script and nothing else. Written about them ("Owen draws..."), so the whole cast can read it. */
export type Bio = {
  /** Who they are and what has happened to them before the play starts. */
  background: string
  /** What they want, why, and what stands in the way. */
  wants: string
  /** How they change from their first entrance to their last. */
  journey?: string
  /** What they make of the others, seen from their side. */
  others: { id: string; t: string }[]
  /** What the script leaves for the actor to decide. */
  open?: string[]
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
  /** How fast they talk, on top of the speed everyone is played at. Absent is 1. */
  pace?: number
  /** Index into the gel palette. Stable for the life of the play. */
  colour: number
  look?: Partial<Look>
  bio?: Bio
  /** Who doubles this part, as the script says: "Actor Four". Everyone with the same one is played by the same person. */
  track?: string
}

export type NoteKind = 'acting' | 'blocking' | 'tech'
/** A director's note, on a line, a section or the whole play. */
export type DirectorNote = {
  id: string; kind: NoteKind; text: string; at: number
  scene?: string
  item?: string
  /** Character ids. Absent when it's for everyone. */
  who?: string[]
  /** Stays on the director's device. */
  private?: boolean
  done?: boolean
  /** When it was last reworded or ticked, so that the later of two copies stands. */
  changedAt?: number
  /** Written on this device in a play that came from the director, whose next copy won't have it. */
  own?: boolean
}

export type Play = {
  id: string
  title: string
  author?: string
  characters: Character[]
  scenes: Scene[]
  /** Voice for stage directions. */
  narrator: { brief: VoiceBrief; voice?: CastVoice; pace?: number }
  /** The characters the person is playing: usually one, more when parts are doubled. */
  me?: string[]
  /** Set when the person here is directing. `me` is kept, for going back to acting. */
  view?: 'director'
  notes?: DirectorNote[]
  /** Ids of notes deleted here, so a file from another device doesn't bring them back. */
  binned?: string[]
  /** What the voices that came with it were made with, which is how they are found again. */
  madeWith?: Sound & { /** This device's own choice at the time. Once that changes, theirs is what counts. */ when?: Sound }
  /** It came as a copy for the cast, so the next copy's script replaces this one. */
  received?: boolean
  /** `updatedAt` of the last cast copy taken in, so opening it again, or an older one, doesn't undo what was done here since. */
  copyAt?: number
  /** For whoever made the play: the date of the last copy opened from the director, whose notes these are. */
  notesAt?: number
  /** When the script itself was last changed here: words, cuts, who says what. A new voice or mouth doesn't count. */
  scriptAt?: number
  source?: { file: string; readBy: 'claude' | 'quick'; at: number }
  createdAt: number
  updatedAt: number
}

/** What decides which recording of a line is the right one. */
export type Sound = Pick<Settings, 'voiceModel' | 'acting'>

export type Attempt = { at: number; mode: Mode; score: number; said: string; help: Help; prompted: boolean }
export type LineProgress = { lineId: string; attempts: Attempt[]; /** 0 new … 5 solid */ box: number; due: number }

export type Mode = 'listen' | 'run' | 'cues' | 'build' | 'offbook'
export type Help = 'full' | 'initials' | 'hidden'

export type VoiceModel = 'eleven_v4' | 'eleven_v4_turbo'

export type Settings = {
  voiceModel: VoiceModel
  /** Read stage directions aloud in the narrator's voice. */
  readDirections: boolean
  /** How far the voices go: a plain read, acted from the notes, or bigger and less predictable. */
  acting: 'plain' | 'acted' | 'big'
  /** 0.75 – 1.5 */
  speed: number
  /** How long a pause may last before the app decides the line is over, in ms. */
  patience: number
  listenWith: 'auto' | 'elevenlabs' | 'browser' | 'type'
  /** Highest strictness marks contractions and small words. */
  strict: 'word' | 'sense'
}
export const DEFAULT_SETTINGS: Settings = {
  voiceModel: 'eleven_v4', readDirections: false, acting: 'acted', speed: 1, patience: 1400, listenWith: 'auto', strict: 'word',
}

export const PACES = { min: .6, max: 1.6, step: .1 }
/** How fast to play someone: the speed for everyone, and their own on top. */
export const rateFor = (speed: number, pace = 1) => Math.min(2, Math.max(.5, speed * pace))

/** The words to say. '' for a line that is only a dash or dots: there is nothing in it to wait for, or to mark. */
export const spoken = (l: LineItem) => { const t = l.segs.filter(s => s.k === 'say').map(s => s.t).join(' ').replace(/\s+/g, ' ').trim(); return /[\p{L}\p{N}]/u.test(t) ? t : '' }
export const isLine = (i: Item): i is LineItem => i.kind === 'line'
export const isMine = (i: Item, me: string[] | undefined): i is LineItem => i.kind === 'line' && !!me && i.who.some(w => me.includes(w))
/** The parts to treat as the person's own: none when they are directing. */
export const partsOf = (p: Play): string[] | undefined => (p.view === 'director' ? undefined : p.me)
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

/** A line with nobody to say it ("ALL", in a scene where no one else speaks) goes to everyone who speaks in its scene, or else in the play. Changes the scenes given. */
export function homeless(scenes: { items: Item[] }[], characters: { id: string }[]) {
  const speakers = (items: Item[]) => [...new Set(items.flatMap(i => (i.kind === 'line' ? i.who : [])))]
  if (!scenes.some(s => s.items.some(i => i.kind === 'line' && !i.who.length))) return
  const all = speakers(scenes.flatMap(s => s.items)), anyone = all.length ? all : characters.slice(0, 1).map(c => c.id)
  for (const s of scenes) {
    const here = speakers(s.items)
    s.items = s.items.map((i): Item => {
      if (i.kind !== 'line' || i.who.length) return i
      const who = here.length ? here : anyone
      // No cast at all: there is nobody to give it to, so it stays on the page as print.
      return who.length ? { ...i, who } : { id: i.id, kind: 'dir', text: i.segs.map(x => x.t).join(' '), ...(i.page !== undefined && { page: i.page }), ...(i.flag && { flag: i.flag }) }
    })
  }
}
