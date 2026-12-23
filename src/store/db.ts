/** Everything that stays on the device: plays, progress, and generated audio. */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { LineProgress, Play } from '../core/types'

export type AudioMeta = { chars: number; playId: string; at: number }
export type StoredAudio = AudioMeta & { blob: Blob }

interface Schema extends DBSchema {
  plays: { key: string; value: Play }
  progress: { key: [string, string]; value: LineProgress & { playId: string }; indexes: { play: string } }
  // Safari has lost Blobs kept in IndexedDB, so the bytes are kept and the Blob rebuilt.
  audio: { key: string; value: { buf: ArrayBuffer; mime: string } }
  // Apart from the bytes, so that listing keys or adding up sizes never loads the sound itself.
  audioMeta: { key: string; value: AudioMeta & { bytes: number }; indexes: { play: string } }
}

let opening: Promise<IDBPDatabase<Schema>> | undefined

function open() {
  return opening ??= openDB<Schema>('offbook', 1, {
    upgrade(db) {
      db.createObjectStore('plays', { keyPath: 'id' })
      db.createObjectStore('progress', { keyPath: ['playId', 'lineId'] }).createIndex('play', 'playId')
      db.createObjectStore('audio')
      db.createObjectStore('audioMeta').createIndex('play', 'playId')
    },
    blocking() { void close() },
    terminated() { opening = undefined },
  }).catch(e => { opening = undefined; throw e })
}

export async function close() {
  const db = await opening?.catch(() => undefined)
  opening = undefined
  db?.close()
}

/** iPhone Safari drops the connection when the app has been in the background; one fresh start fixes it. */
async function use<T>(work: (db: IDBPDatabase<Schema>) => Promise<T>): Promise<T> {
  try {
    return await work(await open())
  } catch (e) {
    const name = e instanceof Error || e instanceof DOMException ? e.name : ''
    if (name !== 'InvalidStateError' && name !== 'UnknownError') throw e
    await close()
    return work(await open())
  }
}

// ---- plays ----

/** Most recently changed first. */
/** Plays kept before parts could be doubled hold one name, not a list. */
const upToDate = (p: Play): Play => (typeof p.me === 'string' ? { ...p, me: [p.me] } : p)
export const listPlays = () => use(async db => (await db.getAll('plays')).map(upToDate).sort((a, b) => b.updatedAt - a.updatedAt))
export const getPlay = (id: string) => use(async db => { const p = await db.get('plays', id); return p && upToDate(p) })
/** Stored exactly as given: the caller sets updatedAt. */
export const savePlay = (play: Play) => use(async db => { await db.put('plays', play) })

/** `needed`: clips that other plays here also use, and which of them to file those under. Two readings of one script share theirs. */
export const deletePlay = (id: string, needed = new Map<string, string>()) => use(async db => {
  const tx = db.transaction(['plays', 'progress', 'audio', 'audioMeta'], 'readwrite')
  const [lines, sounds] = await Promise.all([tx.objectStore('progress').index('play').getAllKeys(id), tx.objectStore('audioMeta').index('play').getAllKeys(id)])
  await Promise.all([
    tx.objectStore('plays').delete(id),
    ...lines.map(k => tx.objectStore('progress').delete(k)),
    ...sounds.filter(k => !needed.has(k)).flatMap(k => [tx.objectStore('audio').delete(k), tx.objectStore('audioMeta').delete(k)]),
    ...sounds.filter(k => needed.has(k)).map(async k => { const m = await tx.objectStore('audioMeta').get(k); if (m) await tx.objectStore('audioMeta').put({ ...m, playId: needed.get(k)! }, k) }),
    tx.done,
  ])
})

// ---- progress ----

export const getProgress = (playId: string) => use(async db => {
  const rows = await db.getAllFromIndex('progress', 'play', playId)
  return new Map(rows.map(({ playId: _, ...p }): [string, LineProgress] => [p.lineId, p]))
})

export const saveProgress = (playId: string, p: LineProgress | LineProgress[]) => use(async db => {
  const tx = db.transaction('progress', 'readwrite')
  await Promise.all([...[p].flat().map(x => tx.store.put({ ...x, playId })), tx.done])
})

// ---- audio ----

export const getStoredAudio = (key: string): Promise<StoredAudio | undefined> => use(async db => {
  const tx = db.transaction(['audio', 'audioMeta'])
  const [sound, meta] = await Promise.all([tx.objectStore('audio').get(key), tx.objectStore('audioMeta').get(key), tx.done])
  if (!sound || !meta) return undefined
  return { blob: new Blob([sound.buf], { type: sound.mime }), chars: meta.chars, playId: meta.playId, at: meta.at }
})

export const getAudio = async (key: string): Promise<Blob | undefined> => (await getStoredAudio(key))?.blob

/** False when the device is out of room: the sound can still be played, it just is not kept. */
const listening = new Set<() => void>()
/** Told each time a clip is saved, wherever that was asked for. */
export const onClipSaved = (f: () => void) => { listening.add(f); return () => { listening.delete(f) } }

export async function putAudio(key: string, blob: Blob, meta: { chars: number; playId: string; at?: number }): Promise<boolean> {
  const buf = await blob.arrayBuffer() // before the transaction, which would close while waiting
  try {
    await use(async db => {
      const tx = db.transaction(['audio', 'audioMeta'], 'readwrite')
      await Promise.all([
        tx.objectStore('audio').put({ buf, mime: blob.type || 'audio/mpeg' }, key),
        tx.objectStore('audioMeta').put({ chars: meta.chars, playId: meta.playId, at: meta.at ?? Date.now(), bytes: buf.byteLength }, key),
        tx.done,
      ])
    })
    for (const f of [...listening]) f()
    return true
  } catch (e) {
    if ((e as Error)?.name === 'QuotaExceededError') return false
    throw e
  }
}

export const audioKeys = (playId?: string): Promise<Set<string>> =>
  use(async db => new Set(playId === undefined ? await db.getAllKeys('audioMeta') : await db.getAllKeysFromIndex('audioMeta', 'play', playId)))

export const audioUsage = (playId?: string): Promise<{ bytes: number; count: number }> => use(async db => {
  const rows = playId === undefined ? await db.getAll('audioMeta') : await db.getAllFromIndex('audioMeta', 'play', playId)
  return { bytes: rows.reduce((a, r) => a + r.bytes, 0), count: rows.length }
})

export const clearAudio = (playId?: string) => use(async db => {
  const tx = db.transaction(['audio', 'audioMeta'], 'readwrite')
  const audio = tx.objectStore('audio'), meta = tx.objectStore('audioMeta')
  if (playId === undefined) await Promise.all([audio.clear(), meta.clear(), tx.done])
  else {
    const keys = await meta.index('play').getAllKeys(playId)
    await Promise.all([...keys.flatMap(k => [audio.delete(k), meta.delete(k)]), tx.done])
  }
})

/** Asks the browser not to clear our data when space runs low. */
export async function keepStorage(): Promise<boolean> {
  try {
    return await navigator.storage.persisted() || await navigator.storage.persist()
  } catch { return false }
}
