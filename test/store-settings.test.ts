// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/core/types'

const fresh = async () => { vi.resetModules(); return import('../src/store/settings') }
beforeEach(() => { localStorage.clear(); vi.restoreAllMocks() })

describe('settings', () => {
  it('starts from the defaults and remembers changes', async () => {
    const s = await fresh()
    expect(s.getSettings()).toEqual(DEFAULT_SETTINGS)
    expect(s.setSettings({ speed: 1.25 })).toBe(true)
    s.setKeys({ elevenlabs: '  abc \n' })
    const t = await fresh()
    expect(t.getSettings()).toEqual({ ...DEFAULT_SETTINGS, speed: 1.25 })
    expect(t.getKeys()).toEqual({ elevenlabs: 'abc', anthropic: '' })
  })
  it('gives React a snapshot that only changes when something does', async () => {
    const s = await fresh(), f = vi.fn(), off = s.subscribe(f)
    const a = s.getSettings(), k = s.getKeys()
    expect(s.getSettings()).toBe(a)
    s.setSettings({ strict: 'sense' })
    expect(s.getSettings()).not.toBe(a)
    expect(s.getKeys()).toBe(k)
    off(); s.setSettings({ strict: 'word' })
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('hears about changes from another tab', async () => {
    const s = await fresh(), f = vi.fn()
    s.subscribe(f); s.getSettings()
    localStorage.setItem('offbook.settings', JSON.stringify({ speed: .8 }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'offbook.settings' }))
    expect(f).toHaveBeenCalled()
    expect(s.getSettings().speed).toBe(.8)
  })
  it('shrugs off rubbish', async () => {
    localStorage.setItem('offbook.settings', JSON.stringify({ speed: 99, patience: 'long', voiceModel: 'x', strict: null, extra: 1 }))
    localStorage.setItem('offbook.keys', '{not json')
    const s = await fresh()
    expect(s.getSettings()).toEqual({ ...DEFAULT_SETTINGS, speed: 1.5 })
    expect(s.getKeys()).toEqual({ elevenlabs: '', anthropic: '' })
  })
  it('works for the visit when nothing can be saved', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('no', 'SecurityError') })
    const s = await fresh()
    expect(s.setSettings({ speed: 1.1 })).toBe(false)
    expect(s.getSettings().speed).toBe(1.1)
  })
})
