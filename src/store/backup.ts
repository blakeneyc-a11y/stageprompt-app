/** Moving a play between devices: one file out, one file in. */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { recordAttempt } from '../core/practice'
import type { Attempt, CastVoice, LineProgress, Play } from '../core/types'
import { audioKeys, getStoredAudio, getPlay, getProgress, putAudio, savePlay, saveProgress } from './db'
import { cleanFile, PlayFileError, type PlayFile } from './validate'

const MAX_JSON = 40e6, MAX_ZIP = 600e6, MAX_SOUND = 50e6
type AudioIndex = { file: string; key: string; mime: string; chars: number; at: number }[]

const fileName = (title: string) => title.normalize('NFC').replace(/[\\/:*?"<>|\p{C}]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'Untitled'

export async function exportPlay(playId: string, { withAudio = false }: { withAudio?: boolean } = {}): Promise<{ name: string; blob: Blob }> {
  const play = await getPlay(playId)
  if (!play) throw new Error('That play is no longer on this device.')
  // Built from the same whitelist that guards imports, so nothing private can ride along.
  const file: PlayFile = cleanFile({ format: 'offbook-play', version: 1, play, progress: [...(await getProgress(playId)).values()] })
  const name = `${fileName(play.title)}.play`, json = JSON.stringify(file)
  if (!withAudio) return { name: `${name}.json`, blob: new Blob([json], { type: 'application/json' }) }

  const zip: Zippable = { 'play.json': [strToU8(json), { level: 6 }] }
  const index: AudioIndex = []
  for (const key of await audioKeys(playId)) {
    const a = await getStoredAudio(key)
    if (!a) continue
    const path = `audio/${index.length}.${a.blob.type.includes('wav') ? 'wav' : 'mp3'}`
    index.push({ file: path, key, mime: a.blob.type, chars: a.chars, at: a.at })
    zip[path] = [new Uint8Array(await a.blob.arrayBuffer()), { level: 0 }] // already compressed
  }
  zip['audio/index.json'] = strToU8(JSON.stringify(index))
  return { name: `${name}.zip`, blob: new Blob([zipSync(zip) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }) }
}

const parse = (bytes: Uint8Array): unknown => {
  try { return JSON.parse(strFromU8(bytes).replace(/^\uFEFF/, '')) } catch { return undefined }
}
const TOO_BIG = 'This file is too big to be a play.'

function readZip(bytes: Uint8Array): { file: PlayFile; sounds: { key: string; mime: string; chars: number; at: number; data: Uint8Array }[] } {
  let total = 0
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, {
      filter: f => {
        const json = f.name === 'play.json' || f.name === 'audio/index.json'
        if (!json && !/^audio\/\d+\.(mp3|wav)$/.test(f.name)) return false
        if (f.originalSize > (json ? MAX_JSON : MAX_SOUND) || (total += f.originalSize) > MAX_ZIP) throw new PlayFileError(TOO_BIG)
        return true
      },
    })
  } catch (e) {
    if (e instanceof PlayFileError) throw e
    throw new PlayFileError('This zip file could not be opened. It may not have finished downloading or copying: try sending it again.')
  }
  const file = cleanFile(files['play.json'] && parse(files['play.json']))
  const index = files['audio/index.json'] ? parse(files['audio/index.json']) : []
  const sounds = (Array.isArray(index) ? index : []).flatMap(x => {
    const s = (x && typeof x === 'object' ? x : {}) as AudioIndex[number]
    const data = typeof s.file === 'string' && Object.prototype.hasOwnProperty.call(files, s.file) && s.file.startsWith('audio/') && !s.file.endsWith('.json') ? files[s.file] : undefined
    if (!data?.length || typeof s.key !== 'string' || !s.key || s.key.length > 1000) return []
    const mime = typeof s.mime === 'string' && /^audio\/[\w.+-]{1,40}$/.test(s.mime) ? s.mime : 'audio/mpeg'
    return [{ key: s.key, mime, chars: Number.isFinite(s.chars) ? Math.max(0, s.chars) : 0, at: Number.isFinite(s.at) ? s.at : 0, data }]
  })
  return { file, sounds }
}

const handPicked = (mine?: CastVoice, theirs?: CastVoice) => {
  const v = mine?.chosen ? mine : theirs?.chosen ? theirs : mine ?? theirs
  return v ? { voice: v } : {}
}

/** The more recently edited script wins; a voice chosen by hand on either side is kept.
 * Otherwise this device's voices stay, since their audio is already here. */
export function mergePlays(mine: Play, theirs: Play): Play {
  const base = theirs.updatedAt >= mine.updatedAt ? theirs : mine
  const byId = (p: Play) => new Map(p.characters.map(c => [c.id, c]))
  const a = byId(mine), b = byId(theirs)
  const me = [mine.me, theirs.me].find(id => id && base.characters.some(c => c.id === id))
  return {
    ...base,
    characters: base.characters.map(c => ({ ...c, ...handPicked(a.get(c.id)?.voice, b.get(c.id)?.voice) })),
    narrator: { brief: base.narrator.brief, ...handPicked(mine.narrator.voice, theirs.narrator.voice) },
    ...(me && { me }),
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

export async function importFile(file: Blob): Promise<Play> {
  if (file.size > MAX_ZIP) throw new PlayFileError(TOO_BIG)
  if (!file.size) throw new PlayFileError('This file is empty.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b
  if (!zipped && file.size > MAX_JSON) throw new PlayFileError(TOO_BIG)
  const { file: data, sounds } = zipped ? readZip(bytes) : { file: cleanFile(parse(bytes)), sounds: [] }

  const mine = await getPlay(data.play.id)
  const play = mine ? mergePlays(mine, data.play) : data.play
  const progress = await getProgress(play.id)
  await savePlay(play)
  await saveProgress(play.id, data.progress.map(p => mergeProgress(progress.get(p.lineId), p)))

  const have = await audioKeys()
  for (const s of sounds) {
    if (have.has(s.key)) continue
    if (!await putAudio(s.key, new Blob([s.data as Uint8Array<ArrayBuffer>], { type: s.mime }), { chars: s.chars, playId: play.id, at: s.at })) break // no room: voices can be made again
  }
  return play
}
