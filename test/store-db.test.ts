import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { audioKeys, audioUsage, clearAudio, close, deletePlay, getAudio, getPlay, getProgress, getStoredAudio, keepStorage, listPlays, putAudio, savePlay, saveProgress } from '../src/store/db'
import { samplePlay as play } from './store-sample'

const sound = (s: string) => new Blob([s], { type: 'audio/mpeg' })
beforeEach(async () => { for (const p of await listPlays()) await deletePlay(p.id); await clearAudio() })

describe('db', () => {
  it('keeps plays, newest change first', async () => {
    await savePlay(play({ id: 'a', updatedAt: 1 })); await savePlay(play({ id: 'b', updatedAt: 5 })); await savePlay(play({ id: 'a', updatedAt: 9, title: 'Changed' }))
    expect((await listPlays()).map(p => p.id)).toEqual(['a', 'b'])
    expect((await getPlay('a'))?.title).toBe('Changed')
    expect(await getPlay('zzz')).toBeUndefined()
  })
  it('keeps progress apart for each play', async () => {
    await saveProgress('a', { lineId: 'l1', attempts: [], box: 1, due: 2 })
    await saveProgress('a', [{ lineId: 'l2', attempts: [], box: 2, due: 2 }, { lineId: 'l1', attempts: [], box: 3, due: 2 }])
    await saveProgress('b', { lineId: 'l1', attempts: [], box: 5, due: 2 })
    const p = await getProgress('a')
    expect(p.size).toBe(2)
    expect(p.get('l1')).toEqual({ lineId: 'l1', attempts: [], box: 3, due: 2 })
  })
  it('gives audio back as it went in, type included', async () => {
    expect(await putAudio('k1', sound('hello'), { chars: 5, playId: 'a', at: 7 })).toBe(true)
    await putAudio('k2', sound('hi'), { chars: 2, playId: 'b' })
    const a = (await getStoredAudio('k1'))!
    expect(await (await getAudio('k1'))!.text()).toBe('hello')
    expect([await a.blob.text(), a.blob.type, a.chars, a.playId, a.at]).toEqual(['hello', 'audio/mpeg', 5, 'a', 7])
    expect(await getAudio('nope')).toBeUndefined()
    expect(await audioKeys()).toEqual(new Set(['k1', 'k2']))
    expect(await audioKeys('b')).toEqual(new Set(['k2']))
    expect(await audioUsage()).toEqual({ bytes: 7, count: 2 })
    await clearAudio('a')
    expect(await audioUsage()).toEqual({ bytes: 2, count: 1 })
    expect(await getAudio('k1')).toBeUndefined()
  })
  it('deletes a play with everything that belongs to it, and nothing else', async () => {
    for (const id of ['a', 'b']) {
      await savePlay(play({ id })); await saveProgress(id, { lineId: 'l1', attempts: [], box: 1, due: 0 }); await putAudio(id + 'k', sound('x'), { chars: 1, playId: id })
    }
    await deletePlay('a')
    expect([(await listPlays()).length, (await getProgress('a')).size, (await getProgress('b')).size, [...await audioKeys()]]).toEqual([1, 0, 1, ['bk']])
  })
  it('survives a dropped connection', async () => {
    await savePlay(play({ id: 'a' }))
    await close()
    expect((await listPlays()).length).toBe(1)
  })
  it('does not fail where storage cannot be kept', async () => { expect(typeof await keepStorage()).toBe('boolean') })
})

it('keeps clips that another copy of the script still uses when one is deleted', async () => {
  await savePlay(play({ id: 'a' })); await savePlay(play({ id: 'b' }))
  await putAudio('shared', sound('x'), { chars: 1, playId: 'a' }); await putAudio('only-a', sound('y'), { chars: 1, playId: 'a' })
  await deletePlay('a', new Map([['shared', 'b']]))
  expect([...await audioKeys()]).toEqual(['shared'])
  expect([...await audioKeys('b')]).toEqual(['shared'])
})
