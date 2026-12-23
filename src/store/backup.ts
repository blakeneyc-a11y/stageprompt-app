/** Moving a play between devices: one file out, one file in. */
import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { recordAttempt } from '../core/practice'
import { isLine, spoken, type Attempt, type CastVoice, type Character, type DirectorNote, type Item, type LineProgress, type Play } from '../core/types'
import { audioKeys, getStoredAudio, getPlay, getProgress, putAudio, savePlay, saveProgress } from './db'
import { getKeys, getSettings, setSettings } from './settings'
import { cleanFile, PlayFileError, type PlayFile } from './validate'

const MAX_JSON = 40e6, MAX_ZIP = 600e6, MAX_SOUND = 50e6
type AudioIndex = { file: string; key: string; mime: string; chars: number; at: number }[]

const fileName = (title: string) => title.normalize('NFC').replace(/[\\/:*?"<>|\p{C}]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'Untitled'

export type ExportOptions = {
  withAudio?: boolean
  /** A copy for the rest of the cast: always with the voices, never with this person's part or progress. */
  forCast?: boolean
  /** Pack only these clips. Without it, every clip kept for the play goes in, old takes too. */
  keys?: Set<string>
  onProgress?: (done: number, total: number) => void
}

export async function exportPlay(playId: string, { withAudio = false, forCast = false, keys, onProgress }: ExportOptions = {}): Promise<{ name: string; blob: Blob }> {
  const play = await getPlay(playId)
  if (!play) throw new Error('That play is no longer on this device.')
  const { voiceModel, acting, readDirections } = getSettings()
  // Built from the same whitelist that guards imports, so nothing private can ride along.
  const file: PlayFile = cleanFile({
    format: 'offbook-play', version: 1,
    ...(forCast ? { play: { ...play, me: undefined, view: undefined, notes: play.notes?.filter(n => !n.private && !n.done) }, madeWith: { voiceModel, acting, readDirections } } : { play, progress: [...(await getProgress(playId)).values()] }),
  })
  const name = `${fileName(play.title)}${forCast ? ' for the cast' : ''}`, json = JSON.stringify(file)
  if (!withAudio && !forCast) return { name: `${name}.play.json`, blob: new Blob([json], { type: 'application/json' }) }

  const zip = zipToBlob()
  zip.add('play.json', strToU8(json), true)
  const index: AudioIndex = []
  const have = await audioKeys(keys ? undefined : playId)
  const wanted = keys ? [...keys].filter(k => have.has(k)) : [...have]
  let done = 0
  onProgress?.(0, wanted.length)
  for (const key of wanted) {
    const a = await getStoredAudio(key)
    if (a) {
      const path = `audio/${index.length}.${a.blob.type.includes('wav') ? 'wav' : 'mp3'}`
      index.push({ file: path, key, mime: a.blob.type, chars: a.chars, at: a.at })
      zip.add(path, new Uint8Array(await a.blob.arrayBuffer()))
    }
    onProgress?.(++done, wanted.length)
  }
  zip.add('audio/index.json', strToU8(JSON.stringify(index)), true)
  // Phones and Macs unpack anything they recognise as a zip, and what falls out has no voices. This they leave alone.
  return { name: `${name}.offbook`, blob: new Blob([zip.finish()], { type: 'application/octet-stream' }) }
}

/** Packs as it goes, handing finished stretches to the browser: a whole play's voices in memory twice over is too much for a phone. */
function zipToBlob() {
  let parts: BlobPart[] = [], waiting = 0, failed: Error | undefined
  const zip = new Zip((e, chunk) => {
    if (e) { failed ??= e; return }
    parts.push(chunk as Uint8Array<ArrayBuffer>)
    if ((waiting += chunk.length) > 4e6) { parts = [new Blob(parts)]; waiting = 0 }
  })
  return {
    add(path: string, data: Uint8Array, squeeze = false) {
      const f = squeeze ? new ZipDeflate(path, { level: 6 }) : new ZipPassThrough(path) // sound is already compressed
      zip.add(f)
      f.push(data, true)
    },
    finish() {
      zip.end()
      if (failed) throw failed
      return new Blob(parts, { type: 'application/zip' })
    },
  }
}

const parse = (bytes: Uint8Array): unknown => {
  try { return JSON.parse(strFromU8(bytes).replace(/^\uFEFF/, '')) } catch { return undefined }
}
const TOO_BIG = 'This file is too big to be a play.'

type Sound = { file: string; key: string; mime: string; chars: number; at: number }

/** The script and a list of the sounds, which stay packed until `unpack` asks for them. */
function readZip(bytes: Uint8Array): { file: PlayFile; sounds: Sound[] } {
  let total = 0
  const there = new Set<string>()
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, {
      filter: f => {
        const json = f.name === 'play.json' || f.name === 'audio/index.json'
        if (!json && !/^audio\/\d+\.(mp3|wav)$/.test(f.name)) return false
        if (f.originalSize > (json ? MAX_JSON : MAX_SOUND) || (total += f.originalSize) > MAX_ZIP) throw new PlayFileError(TOO_BIG)
        if (!json && f.originalSize) there.add(f.name)
        return json
      },
    })
  } catch (e) {
    if (e instanceof PlayFileError) throw e
    throw new PlayFileError('This zip file could not be opened. It may not have finished downloading or copying: try sending it again.')
  }
  const file = cleanFile(files['play.json'] && parse(files['play.json']))
  const index = files['audio/index.json'] ? parse(files['audio/index.json']) : []
  const sounds = (Array.isArray(index) ? index : []).flatMap((x): Sound[] => {
    const s = (x && typeof x === 'object' ? x : {}) as AudioIndex[number]
    if (!there.has(s.file) || typeof s.key !== 'string' || !s.key || s.key.length > 1000) return []
    const mime = typeof s.mime === 'string' && /^audio\/[\w.+-]{1,40}$/.test(s.mime) ? s.mime : 'audio/mpeg'
    return [{ file: s.file, key: s.key, mime, chars: Number.isFinite(s.chars) ? Math.max(0, s.chars) : 0, at: Number.isFinite(s.at) ? s.at : 0 }]
  })
  return { file, sounds }
}

function unpack(bytes: Uint8Array, names: Set<string>): Record<string, Uint8Array> {
  // One bad stretch costs those voices, not the play.
  try { return unzipSync(bytes, { filter: f => names.has(f.name) && f.originalSize <= MAX_SOUND }) } catch { return {} }
}

const handPicked = (mine?: CastVoice, theirs?: CastVoice) => {
  const v = mine?.chosen ? mine : theirs?.chosen ? theirs : mine ?? theirs
  return v ? { voice: v } : {}
}

const known = <K extends string, T>(k: K, v: T | undefined) => (v === undefined ? {} : { [k]: v }) as { [P in K]?: T }
/** Notes on both sides are kept, the newer wording where both have one. */
const joinNotes = (first: DirectorNote[] = [], rest: DirectorNote[] = []) => {
  const have = new Set(first.map(n => n.id)), all = [...first, ...rest.filter(n => !have.has(n.id))]
  return all.length ? all : undefined
}
/** A copy for the cast never holds the director's private or finished notes, so opening one mustn't lose them here. */
const notesFromDirector = (mine: Play, theirs: Play) =>
  mine.view === 'director' ? joinNotes(mine.notes, theirs.notes) : joinNotes(theirs.notes, mine.notes?.filter(n => n.private || n.done))
/** Acting notes written on one device and not yet on the other were paid for once. */
const keepActing = (other?: Play) => {
  const by = new Map(other?.scenes.flatMap(s => s.items).filter(isLine).filter(l => l.acting).map(l => [l.id, l]))
  return (i: Item): Item => { const o = isLine(i) && !i.acting ? by.get(i.id) : undefined; return o && isLine(i) && spoken(o) === spoken(i) ? { ...i, acting: o.acting, ...(o.take && !i.take && { take: o.take }) } : i }
}
const keepPace = (mine?: { pace?: number }, theirs?: { pace?: number }) => known('pace', mine?.pace ?? theirs?.pace)
const keepLook = (mine?: Character, theirs?: Character) => known('look', mine?.look ?? theirs?.look)

/** The more recently edited script wins; a voice chosen by hand on either side is kept.
 * Otherwise this device's voices stay, since their audio is already here. */
export function mergePlays(mine: Play, theirs: Play, fromDirector = false): Play {
  const base = theirs.updatedAt >= mine.updatedAt ? theirs : mine, other = base === mine ? theirs : mine
  // Between someone's own devices the newer speed stands. The director's choice doesn't replace theirs.
  const speed = <T extends { pace?: number }>(b: T, m?: T) => ({ pace: undefined, ...(fromDirector ? keepPace(m, b) : known('pace', b.pace)) })
  const byId = (p: Play) => new Map(p.characters.map(c => [c.id, c]))
  const a = byId(mine), b = byId(theirs)
  const me = [mine.me, theirs.me].map(ids => ids?.filter(id => base.characters.some(c => c.id === id))).find(ids => ids?.length)
  return {
    ...base,
    characters: base.characters.map(c => ({ ...c, ...handPicked(a.get(c.id)?.voice, b.get(c.id)?.voice), ...keepLook(a.get(c.id), b.get(c.id)), ...speed(c, a.get(c.id)), ...known('bio', c.bio ?? a.get(c.id)?.bio ?? b.get(c.id)?.bio) })),
    // Written up on one device and not yet on the other: it was paid for once.
    scenes: base.scenes.map(s => ({ ...s, items: s.items.map(keepActing(other)), ...known('views', s.views ?? other.scenes.find(x => x.id === s.id)?.views) })),
    narrator: { brief: base.narrator.brief, ...handPicked(mine.narrator.voice, theirs.narrator.voice), ...speed(base.narrator, mine.narrator) },
    ...(me && { me }),
    view: mine.view,
    notes: fromDirector ? notesFromDirector(mine, theirs) : joinNotes(base.notes, other.notes),
    createdAt: Math.min(mine.createdAt, theirs.createdAt),
  }
}

const sameTry = (a: Attempt) => `${a.at}|${a.mode}|${a.score}|${a.said}`

export function mergeProgress(mine: LineProgress | undefined, theirs: LineProgress): LineProgress {
  if (!mine) return theirs
  const have = new Set(mine.attempts.map(sameTry)), theirKeys = new Set(theirs.attempts.map(sameTry))
  const extra = theirs.attempts.filter(a => !have.has(sameTry(a)))
  if (!extra.length) return mine
  if (mine.attempts.every(a => theirKeys.has(sameTry(a)))) return theirs
  // Work was done on both devices: replay it in order to find where the line stands now.
  return [...mine.attempts, ...extra].sort((a, b) => a.at - b.at)
    .reduce<LineProgress | undefined>((p, a) => recordAttempt(p, mine.lineId, a), undefined)!
}

/** The cast's copy, on a phone that can't make voices: script and voices must match its clips, so they come from the file. The part and progress stay. */
const takeCastCopy = (mine: Play, theirs: Play): Play => {
  const me = mine.me?.filter(id => theirs.characters.some(c => c.id === id))
  return { ...theirs, narrator: { ...theirs.narrator, ...keepPace(mine.narrator, theirs.narrator) }, characters: theirs.characters.map(c => ({ ...c, ...keepLook(mine.characters.find(x => x.id === c.id), c), ...keepPace(mine.characters.find(x => x.id === c.id), c) })), notes: notesFromDirector(mine, theirs), ...(me?.length && { me }), view: mine.view }
}

export type ImportOptions = {
  /** Counts the voices being stored. Ends short of the total when the device runs out of room. */
  onProgress?: (done: number, total: number) => void
  /** Something they should know, though the play is in. */
  onWarning?: (message: string) => void
}

/** Told by what is inside, because mail and phones rename things. A Word file is a zip too. */
export async function isPlayFile(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  if (head[0] === 0x50 && head[1] === 0x4b) {
    let found = false
    try { unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: f => { if (f.name === 'play.json') found = true; return false } }) } catch { /* not one of ours */ }
    return found
  }
  return /^\s*\{[\s\S]{0,200}"offbook-play"/.test(await file.slice(0, 400).text())
}

export async function importFile(file: Blob, { onProgress, onWarning }: ImportOptions = {}): Promise<Play> {
  if (file.size > MAX_ZIP) throw new PlayFileError(TOO_BIG)
  if (!file.size) throw new PlayFileError('This file is empty.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b
  if (!zipped && file.size > MAX_JSON) throw new PlayFileError(TOO_BIG)
  const { file: data, sounds } = zipped ? readZip(bytes) : { file: cleanFile(parse(bytes)), sounds: [] }

  const adopt = data.madeWith && !getKeys().elevenlabs ? data.madeWith : undefined
  const mine = await getPlay(data.play.id)
  const play = !mine ? data.play : adopt ? takeCastCopy(mine, data.play) : mergePlays(mine, data.play, !!data.madeWith)
  const progress = await getProgress(play.id)
  await savePlay(play)
  await saveProgress(play.id, data.progress.map(p => mergeProgress(progress.get(p.lineId), p)))
  if (adopt) setSettings(adopt)

  const have = await audioKeys()
  const todo = sounds.filter(s => !have.has(s.key))
  if (data.madeWith && !sounds.length) onWarning?.('This file came without the recorded voices. If you unzipped it, add the original file instead.')
  let done = 0
  onProgress?.(0, todo.length)
  for (let i = 0; i < todo.length; i += 40) {
    const batch = todo.slice(i, i + 40), files = unpack(bytes, new Set(batch.map(s => s.file)))
    for (const s of batch) {
      const sound = files[s.file]
      if (sound?.length && !await putAudio(s.key, new Blob([sound as Uint8Array<ArrayBuffer>], { type: s.mime }), { chars: s.chars, playId: play.id, at: s.at })) return play // no room: voices can be made again
      onProgress?.(++done, todo.length)
    }
  }
  return play
}
