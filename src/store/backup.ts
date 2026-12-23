/** Moving a play between devices: one file out, one file in. */
import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { keysFor } from '../voice/lineaudio'
import { recordAttempt, relearn, reworded, sameScript } from '../core/practice'
import { isLine, spoken, type Attempt, type CastVoice, type Character, type DirectorNote, type Item, type LineProgress, type Play } from '../core/types'
import { audioKeys, getStoredAudio, getPlay, getProgress, putAudio, savePlay, saveProgress } from './db'
import { getKeys, getSettings, setSettings, settingsFor } from './settings'
import { cleanFile, PlayFileError, type PlayFile } from './validate'

const MAX_JSON = 40e6, MAX_ZIP = 600e6, MAX_SOUND = 50e6
type AudioIndex = { file: string; key: string; mime: string; chars: number; at: number }[]

const fileName = (title: string) => title.normalize('NFC').replace(/[\\/:*?"<>|\p{C}]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'Untitled'

export type ExportOptions = {
  withAudio?: boolean
  /** A copy for the rest of the cast: always with the voices, never with this person's part or progress. */
  forCast?: boolean
  /** Clips the play uses now. A cast copy holds only these. A copy for another device has everything filed under the play as well, old takes too. */
  keys?: Set<string>
  onProgress?: (done: number, total: number) => void
}

export async function exportPlay(playId: string, { withAudio = false, forCast = false, keys, onProgress }: ExportOptions = {}): Promise<{ name: string; blob: Blob }> {
  const play = await getPlay(playId)
  if (!play) throw new Error('That play is no longer on this device.')
  const { voiceModel, acting, readDirections } = settingsFor(play)
  // Built from the same whitelist that guards imports, so nothing private can ride along.
  const file: PlayFile = cleanFile({
    format: 'offbook-play', version: 1,
    ...(forCast ? { play: { ...play, me: undefined, view: undefined,
      // Finished and deleted notes go from the cast's phones too.
      binned: [...(play.binned ?? []), ...(play.notes ?? []).filter(n => n.done || n.private).map(n => n.id)].slice(-1000),
      // Passed on by a castmate, it is still the director's copy of that day.
      ...(play.received && play.view !== 'director' && play.copyAt !== undefined && (play.scriptAt ?? 0) <= play.copyAt && { updatedAt: play.copyAt }), received: undefined, copyAt: play.copyAt, notesAt: play.view === 'director' ? undefined : play.received ? play.copyAt : play.notesAt, madeWith: undefined, notes: play.notes?.filter(n => !n.private && !n.done).map(n => ({ ...n, own: undefined })) }, madeWith: { voiceModel, acting, readDirections } } : { play: withAudio ? { ...play, madeWith: { voiceModel, acting } } : play, progress: [...(await getProgress(playId)).values()] }),
  })
  const name = `${fileName(play.title)}${forCast ? ' for the cast' : ''}`, json = JSON.stringify(file)
  if (!withAudio && !forCast) return { name: `${name}.play.json`, blob: new Blob([json], { type: 'application/json' }) }

  const zip = zipToBlob()
  zip.add('play.json', strToU8(json), true)
  const index: AudioIndex = []
  // Another reading of the same script may be the one a shared clip is filed under.
  const have = keys ? await audioKeys() : undefined, used = keys ? [...keys].filter(k => have!.has(k)) : []
  const wanted = [...new Set([...used, ...(forCast && keys ? [] : await audioKeys(playId))])]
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

/** A voice picked by hand comes first, the one from the newer copy if both were. */
const handPicked = (mine?: CastVoice, theirs?: CastVoice, newer?: 'theirs', voiced = false) => {
  // Otherwise the voices whose recordings came with the file, if any did, and then the ones here.
  const [a, b] = newer ? [theirs, mine] : [mine, theirs], v = a?.chosen ? a : b?.chosen ? b : newer && voiced ? theirs ?? mine : mine ?? theirs
  return v ? { voice: v } : {}
}
/** From the director's copy: its voices are the ones its recordings are in. Only one the actor picked here stands against them. */
const directorsVoice = (mine?: CastVoice, theirs?: CastVoice) => { const v = mine?.chosen ? mine : theirs ?? mine; return v ? { voice: v } : {} }

const known = <K extends string, T>(k: K, v: T | undefined) => (v === undefined ? {} : { [k]: v }) as { [P in K]?: T }
/** Notes on both sides are kept, the later wording where both have one, except any thrown away on either. */
const joinNotes = (first: DirectorNote[] = [], rest: DirectorNote[] = [], binned: string[] = []) => {
  const have = new Set(first.map(n => n.id)), other = new Map(rest.map(n => [n.id, n])), when = (n?: DirectorNote) => n?.changedAt ?? 0
  const all = [...first.map(n => (when(other.get(n.id)) > when(n) ? { ...other.get(n.id)!, ...(n.own && { own: true }) } : n)), ...rest.filter(n => !have.has(n.id))].filter(n => !binned.includes(n.id))
  return all.length ? all : undefined
}
/** Only someone directing can delete a note. For an actor these are the director's, who may have put one back on the list since. */
const binnedAfter = (mine: Play, theirs: Play) => (mine.view === 'director' ? mine.binned : [...new Set([...(mine.binned ?? []), ...(theirs.binned ?? [])])].filter(id => !mine.notes?.some(n => n.id === id && (n.private || (n.own && n.done))) && !theirs.notes?.some(n => n.id === id && (mine.received || (n.changedAt ?? 0) > (mine.notesAt ?? mine.updatedAt)))))
/** A copy for the cast never holds the director's private or finished notes, so opening one mustn't lose them here. Nor one put back since the copy the sender had. */
const notesFromDirector = (mine: Play, theirs: Play) =>
  !mine.received || mine.view === 'director' ? joinNotes(theirs.notes, mine.notes?.filter(n => n.private || n.done || !theirs.binned?.includes(n.id) || (n.changedAt ?? 0) > (theirs.notesAt ?? Infinity)), binnedAfter(mine, theirs))
    : joinNotes(theirs.notes, mine.notes?.filter(n => n.private || n.done || n.own), binnedAfter(mine, theirs))
/** Acting notes and takes made on one device and not yet on the other were paid for once. Where both have one, the later take stands, then the later copy. */
const keepActing = (other: Play, newer: boolean, own: boolean) => {
  const by = new Map(other.scenes.flatMap(s => s.items).filter(isLine).filter(l => l.acting || l.take).map(l => [l.id, l]))
  return (i: Item): Item => { 
    const o = isLine(i) ? by.get(i.id) : undefined
    if (!o || !isLine(i) || spoken(o) !== spoken(i)) return i
    const more = (o.take ?? 0) - (i.take ?? 0), theirs = own && (more > 0 || (!more && newer))
    return { ...i, ...known('acting', theirs ? o.acting ?? i.acting : i.acting ?? o.acting), ...known('take', own ? Math.max(o.take ?? 0, i.take ?? 0) || undefined : i.take ?? (i.acting ? undefined : o.take)) }
  }
}
const keepPace = (mine?: { pace?: number }, theirs?: { pace?: number }) => known('pace', mine?.pace ?? theirs?.pace)
/** The mouth somebody made, colour and all. */
const keepLook = (first?: Character, second?: Character) => { const c = first?.look || !second?.look ? first ?? second : second; return { ...known('look', c?.look), ...known('colour', c?.colour) } }

/** The more recently edited script wins, or the director's when this one came from the director too; a voice chosen by hand on either side is kept.
 * Otherwise this device's voices stay, since their audio is already here. */
/** Someone directing a play an actor set up: their cuts are the later ones, whoever's copy this is. */
const ownCuts = (mine: Play, theirs: Play) => mine.view === 'director' && (mine.scriptAt ?? 0) > (theirs.scriptAt ?? 0)
export function mergePlays(mine: Play, theirs: Play, fromDirector = false, voiced = false): Play {
  const newer = theirs.updatedAt >= mine.updatedAt ? theirs : mine, taken = fromDirector && mine.received
  // A mouth changed on the laptop shouldn't undo a line put right on the phone, so it goes by when the script was changed, where that is known.
  // Between an actor's own devices, the one with the director's later copy.
  const ahead = (!fromDirector && mine.view !== 'director' && theirs.view !== 'director' && !!mine.received && !!theirs.received && (theirs.copyAt ?? 0) - (mine.copyAt ?? 0)) || (theirs.scriptAt ?? 0) - (mine.scriptAt ?? 0)
  const base = (taken && !ownCuts(mine, theirs)) || ahead > 0 ? theirs : ahead < 0 ? mine : newer, other = base === mine ? theirs : mine, older = newer === mine ? theirs : mine
  // Between someone's own devices the newer speed stands. The director's choice doesn't replace theirs.
  const speed = (m?: { pace?: number }, t?: { pace?: number }) => ({ pace: undefined, ...(fromDirector ? keepPace(m, t) : known('pace', newer === mine ? m?.pace ?? t?.pace : t?.pace ?? m?.pace)) })
  const voice = (m?: CastVoice, t?: CastVoice) => (taken ? directorsVoice(m, t) : handPicked(m, t, !fromDirector && newer === theirs ? 'theirs' : undefined, voiced))
  const gone = fromDirector ? binnedAfter(mine, theirs) ?? [] : [...new Set([...(mine.binned ?? []), ...(theirs.binned ?? [])])]
  const byId = (p: Play) => new Map(p.characters.map(c => [c.id, c]))
  const a = byId(mine), b = byId(theirs)
  const me = [mine.me, theirs.me].map(ids => ids?.filter(id => base.characters.some(c => c.id === id))).find(ids => ids?.length)
  const merged: Play = {
    ...base,
    characters: base.characters.map(c => ({ ...c, ...voice(a.get(c.id)?.voice, b.get(c.id)?.voice), ...(!fromDirector && newer === theirs ? keepLook(b.get(c.id), a.get(c.id)) : keepLook(a.get(c.id), b.get(c.id))), ...speed(a.get(c.id), b.get(c.id)), ...known('bio', (taken ? c.bio : byId(newer).get(c.id)?.bio) ?? a.get(c.id)?.bio ?? b.get(c.id)?.bio) })),
    // Written up on one device and not yet on the other: it was paid for once.
    scenes: base.scenes.map(s => ({ ...s, items: s.items.map(keepActing(other, other === newer, !fromDirector)), ...known('views', s.views ?? other.scenes.find(x => x.id === s.id)?.views) })),
    narrator: { brief: base.narrator.brief, ...voice(mine.narrator.voice, theirs.narrator.voice), ...speed(mine.narrator, theirs.narrator) },
    ...(me && { me }),
    view: mine.view,
    // Whoever made the play here has recordings of their own to go on using.
    madeWith: undefined, ...known('madeWith', fromDirector && mine.received ? theirs.madeWith : mine.madeWith), received: undefined, ...known('received', mine.received), copyAt: undefined, ...known('copyAt', taken ? (ownCuts(mine, theirs) ? mine.copyAt : theirs.copyAt) : !mine.received ? (fromDirector && base === theirs ? theirs.scriptAt : base.copyAt ?? mine.copyAt) : base.copyAt ?? mine.copyAt),
    notesAt: undefined, ...known('notesAt', fromDirector && !mine.received ? Math.max(mine.notesAt ?? 0, theirs.updatedAt) : Math.max(mine.notesAt ?? 0, theirs.notesAt ?? 0) || undefined),
    binned: undefined, ...(gone.length && { binned: gone }),
    notes: fromDirector ? notesFromDirector(mine, theirs) : joinNotes(newer.notes, older.notes, gone),
    createdAt: Math.min(mine.createdAt, theirs.createdAt), updatedAt: newer.updatedAt,
  }
  // Neither copy as it was, so it is a new one. Whoever has the old one would otherwise be told there is nothing new in it.
  const said = (p: Play) => JSON.stringify([p.title, p.scenes, p.characters, p.narrator, p.notes])
  return { ...merged, updatedAt: Math.max(said(merged) === said(newer) ? newer.updatedAt : newer.updatedAt + 1, merged.scriptAt ?? 0) }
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
  const was = (id: string) => mine.characters.find(x => x.id === id)
  // Bios and views written here were paid for, and don't touch the voices.
  return { ...theirs, narrator: { ...theirs.narrator, ...keepPace(mine.narrator, theirs.narrator) }, characters: theirs.characters.map(c => ({ ...c, ...keepLook(was(c.id), c), ...keepPace(was(c.id), c), ...known('bio', c.bio ?? was(c.id)?.bio) })),
    scenes: theirs.scenes.map(s => ({ ...s, ...known('views', s.views ?? mine.scenes.find(x => x.id === s.id)?.views) })), binned: binnedAfter(mine, theirs), notes: notesFromDirector(mine, theirs), ...(me?.length && { me }), view: mine.view }
}

/** The same script, voiced since by somebody else in the cast. */
const voicesFrom = (mine: Play, theirs: Play): Play => ({ ...mine, characters: mine.characters.map(c => ({ ...c, ...known('voice', c.voice ?? theirs.characters.find(x => x.id === c.id)?.voice) })), narrator: { ...mine.narrator, ...known('voice', mine.narrator.voice ?? theirs.narrator.voice) } })

/** The rest of what they sent, around the words and cuts as they are here. */
const keepScript = (mine: Play, theirs: Play): Play['scenes'] => theirs.scenes.map(s => {
  const m = mine.scenes.find(x => x.id === s.id), by = new Map(s.items.map(i => [i.id, i]))
  return m ? { ...s, items: m.items.map(i => { const t = by.get(i.id); return t && isLine(t) && isLine(i) && spoken(t) === spoken(i) ? { ...t, who: i.who, segs: i.segs, cut: i.cut } : i }) } : s
})

export type ImportOptions = {
  /** Counts the voices being stored. Ends short of the total when the device runs out of room. */
  onProgress?: (done: number, total: number) => void
  /** Something they should know, though the play is in. */
  onWarning?: (message: string) => void
  /** Whose part a play new to this device came with. It may be whoever sent it, so it isn't kept. */
  onPart?: (names: string[]) => void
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

export async function importFile(file: Blob, { onProgress, onWarning, onPart }: ImportOptions = {}): Promise<Play> {
  if (file.size > MAX_ZIP) throw new PlayFileError(TOO_BIG)
  if (!file.size) throw new PlayFileError('This file is empty.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b
  if (!zipped && file.size > MAX_JSON) throw new PlayFileError(TOO_BIG)
  if (!zipped && /^\s*(?:\uFEFF)?\{/.test(strFromU8(bytes.slice(0, 20))) && !parse(bytes)) throw new PlayFileError('This file is only part of a play. It may not have finished downloading or copying: try sending it again.')
  const { file: data, sounds } = zipped ? readZip(bytes) : { file: cleanFile(parse(bytes)), sounds: [] }
  const basedOn = data.play.copyAt
  if (data.madeWith) {
    const { voiceModel, acting } = getSettings()
    Object.assign(data.play, { received: true, copyAt: data.play.updatedAt, madeWith: { voiceModel: data.madeWith.voiceModel, acting: data.madeWith.acting, when: { voiceModel, acting } } })
    // The director picked these. On this device "picked by hand" is for what is picked here.
    for (const x of [...data.play.characters, data.play.narrator]) if (x.voice) x.voice = { ...x.voice, chosen: undefined }
  } else if (sounds.length && data.play.madeWith) {
    const { voiceModel, acting } = getSettings()
    data.play.madeWith = { ...data.play.madeWith, when: { voiceModel, acting } }
  }

  const adopt = data.madeWith && !getKeys().elevenlabs ? data.madeWith : undefined
  const mine = await getPlay(data.play.id)
  // The same copy again, usually for the rest of its voices, or one from before. What they have done to the script since stands.
  const had = !!data.madeWith && !!mine?.received && mine.copyAt !== undefined && data.play.updatedAt <= mine.copyAt
  if (had && data.play.updatedAt < mine!.copyAt!) onWarning?.('You already have a newer copy than this one, so your script stays as it is.')
  // Put right here since the copy they have, in a script the sender hasn't touched: only the rest is new.
  const own = !!data.madeWith && !!mine && !had && (mine.received ? (mine.scriptAt ?? 0) > (mine.copyAt ?? 0) : basedOn !== undefined && (mine.scriptAt ?? 0) > basedOn && mine.scriptAt !== mine.copyAt)
  if (own && mine!.received && (data.play.scriptAt ?? 0) <= (mine!.copyAt ?? 0)) Object.assign(data.play, { scriptAt: Math.max(mine!.scriptAt!, data.play.updatedAt + 1), scenes: keepScript(mine!, data.play) })
  const play = !mine ? data.play : had ? (sounds.length ? voicesFrom(mine, data.play) : mine) : adopt && mine.received && mine.view !== 'director' ? takeCastCopy(mine, data.play) : mergePlays(mine, data.play, !!data.madeWith, !!sounds.length)
  if (data.madeWith && mine && !had && (mine.received ? ownCuts(mine, data.play) : data.play.scriptAt !== undefined && data.play.scriptAt !== mine.copyAt) && !sameScript(play, data.play)) onWarning?.('Your script has been changed since the one in this copy, so yours stays as it is. Any cuts or corrections in this file weren’t taken.')
  else if (own && basedOn !== mine!.scriptAt && !sameScript(play, mine!)) onWarning?.('The script in this copy was changed after yours, so it has replaced yours. What you corrected or cut since the last copy may not be in it.')
  // Only good for telling which notes to drop from a copy already here.
  if (!mine && data.madeWith) delete play.binned
  // With no key here, the recordings in the file are all there is, so they have to be findable.
  if (sounds.length && !getKeys().elevenlabs && !play.madeWith && data.play.madeWith) play.madeWith = data.play.madeWith
  if (!mine && play.me) {
    onPart?.(play.characters.filter(c => play.me!.includes(c.id)).map(c => c.name))
    delete play.me
  }
  const have = await audioKeys()
  // Recordings can be made again another way without a word of the play changing. Whichever way finds more of them on this device is the one to use.
  if (mine && data.play.madeWith) {
    const here = new Set([...have, ...sounds.map(s => s.key)]), short = (madeWith?: Play['madeWith']) => [...keysFor(play, settingsFor({ madeWith }))].filter(k => !here.has(k)).length
    const now = short(play.madeWith), then = short(data.play.madeWith), later = data.madeWith ? play.received && data.play.updatedAt === play.copyAt : play.madeWith && data.play.updatedAt >= mine.updatedAt
    if (then < now || (then === now && later)) play.madeWith = data.play.madeWith
    if (mine.madeWith && short(mine.madeWith) < Math.min(now, then)) play.madeWith = mine.madeWith
  }
  const progress = await getProgress(play.id)
  await savePlay(play)
  // Marks earned on other words don't count for these: neither this device's, nor the file's.
  const changedHere = mine ? reworded(mine, play) : new Set<string>(), changedThere = reworded(data.play, play), given = new Map(data.progress.map(p => [p.lineId, p]))
  const now = new Map(data.progress.filter(p => !changedThere.has(p.lineId)).map(p => [p.lineId, changedHere.has(p.lineId) ? p : mergeProgress(progress.get(p.lineId), p)]))
  for (const id of changedHere) { const p = progress.get(id); if (p && !given.has(id)) now.set(id, relearn(p)) }
  await saveProgress(play.id, [...now.values()])
  if (adopt) setSettings({ readDirections: adopt.readDirections })

  const todo = sounds.filter(s => !have.has(s.key))
  if (data.madeWith && !sounds.length) onWarning?.('This file came without the recorded voices. If you unzipped it, add the original file instead.')
  let done = 0
  onProgress?.(0, todo.length)
  for (let i = 0; i < todo.length; i += 40) {
    const batch = todo.slice(i, i + 40), files = unpack(bytes, new Set(batch.map(s => s.file)))
    for (const s of batch) {
      const sound = files[s.file]
      if (sound?.length && !await putAudio(s.key, new Blob([sound as Uint8Array<ArrayBuffer>], { type: s.mime }), { chars: s.chars, playId: play.id, at: s.at })) {
        onWarning?.(`This device ran out of room, so only ${done.toLocaleString('en')} of the ${todo.length.toLocaleString('en')} recorded voices were kept. Free some space, then add the file again for the rest.`)
        return play
      }
      onProgress?.(++done, todo.length)
    }
  }
  return play
}
