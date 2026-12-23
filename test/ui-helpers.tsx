/** Drives the real app in jsdom the way a person would: by what's on the page. */
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'

vi.setConfig({ testTimeout: 20_000 })
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

/** Everything the device's own voices said, and every clip played, in order. */
export const heard: string[] = []
export const clips: Blob[] = []
export const phone = { coarse: false }

class FakeUtterance { onend?: () => void; onerror?: () => void; volume = 1; constructor(public text: string) {} }
class FakeAudio extends EventTarget {
  paused = true; ended = false; src = ''; preload = ''; playbackRate = 1; defaultPlaybackRate = 1; preservesPitch = true
  play() { this.paused = false; const src = this.src; setTimeout(() => { if (!this.paused && this.src === src) { this.ended = true; this.dispatchEvent(new Event('ended')) } }, 2); return Promise.resolve() }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')) }
  load() {} removeAttribute() { this.src = '' }
}
const g = globalThis as any
g.SpeechSynthesisUtterance = FakeUtterance
g.speechSynthesis = {
  speaking: false,
  getVoices: () => [{ name: 'Samantha', lang: 'en-US' }, { name: 'Daniel', lang: 'en-GB' }],
  speak(u: FakeUtterance) { if (u.volume) heard.push(u.text); setTimeout(() => u.onend?.(), 2) }, cancel() {}, pause() {}, resume() {},
}
g.Audio = FakeAudio
g.scrollTo = () => {}
g.matchMedia = (q: string) => ({ matches: q.includes('coarse') && phone.coarse, addEventListener() {}, removeEventListener() {} })
URL.createObjectURL = b => { clips.push(b as Blob); return `blob:${clips.length}` }
URL.revokeObjectURL = () => {}
HTMLDialogElement.prototype.showModal = function () { this.open = true }
HTMLDialogElement.prototype.close = function () { this.open = false }

let root: Root | undefined
export const pause = (ms = 0) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
export async function open(hash = '') {
  await shut()
  location.hash = hash
  document.body.innerHTML = '<div id="root"></div>'
  const { App } = await import('../src/ui/app')
  root = createRoot(document.getElementById('root')!)
  await act(async () => { root!.render(<App />) })
  await pause(5)
}
export async function shut() { if (root) await act(async () => { root!.unmount() }); root = undefined }
/** A clean device. */
export async function wipe() {
  await shut()
  const { close } = await import('../src/store/db')
  await close()
  await new Promise(ok => { const r = indexedDB.deleteDatabase('offbook'); r.onsuccess = r.onerror = r.onblocked = ok })
  const { setKeys, setSettings } = await import('../src/store/settings')
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  setKeys({ elevenlabs: '', anthropic: '' }); setSettings(DEFAULT_SETTINGS)
  localStorage.clear(); sessionStorage.clear()
  heard.length = clips.length = 0
  phone.coarse = false
}

export const page = () => document.body.textContent!.replace(/\s+/g, ' ')
export const nameOf = (e: Element) => (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim()
const visible = () => { const sheet = document.querySelector('dialog'); return [...(sheet ?? document).querySelectorAll<HTMLElement>('button, a, summary, input[type=checkbox]')] }
export const maybe = (name: string | RegExp) => visible().find(e => { const n = e instanceof HTMLInputElement ? e.closest('label')!.textContent! : nameOf(e); return typeof name === 'string' ? n === name : name.test(n) })
export async function until<T>(f: () => T, what = f.toString(), ms = 6000): Promise<NonNullable<T>> {
  const t = Date.now()
  for (;;) {
    let v: T | undefined
    try { v = f() } catch { /* not there yet */ }
    if (v) return v as NonNullable<T>
    if (Date.now() - t > ms) throw new Error(`Never happened: ${what}\nOn the page: ${page()}\nButtons: ${visible().map(nameOf).join(' | ')}`)
    await pause(5)
  }
}
export const see = (text: string | RegExp) => until(() => (typeof text === 'string' ? page().includes(text) : text.test(page())), `see ${text}`)
export async function press(name: string | RegExp) {
  const b = await until(() => { const e = maybe(name); return e && !(e as HTMLButtonElement).disabled ? e : undefined }, `press ${name}`)
  await act(async () => { b.click(); if (b instanceof HTMLAnchorElement && b.getAttribute('href')?.startsWith('#')) location.hash = b.getAttribute('href')! })
  await pause(3)
}
export async function key(k: string, on: Element = document.body) { await act(async () => { on.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })) }); await pause(3) }
export async function fill(label: string | RegExp, value: string) {
  const el = await until(() => [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')].find(e => {
    const n = e.getAttribute('aria-label') ?? e.closest('label')?.querySelector('span')?.textContent ?? ''
    return typeof label === 'string' ? n === label : label.test(n)
  }), `field ${label}`)
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
  return el
}
export async function send() { const f = document.querySelector('form')!; await act(async () => { f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) }); await pause(3) }
/** Waits for my turn and types a line. */
export async function say(text: string) { await until(() => document.querySelector('.typing input[placeholder^=Type]'), 'my turn'); await fill('Type your line', text); await send() }

/** A stand-in for ElevenLabs. */
export function fakeEleven(over: (path: string, init: RequestInit) => Response | undefined = () => undefined) {
  const calls: string[] = []
  const voice = (i: number) => ({ voice_id: `lib${i}`, public_owner_id: `own${i}`, name: `Voice ${i}`, gender: i % 2 ? 'male' : 'female', age: ['young', 'middle_aged', 'old'][i % 3], accent: 'american', descriptive: 'warm', use_case: 'characters_animation', category: 'professional', language: 'en', preview_url: `https://example.com/${i}.mp3`, usage_character_count_1y: 1000 * i })
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } })
  const f = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const path = String(url).replace('https://api.elevenlabs.io', '')
    calls.push(path)
    const special = over(path, init)
    if (special) return special
    if (path.startsWith('/v1/shared-voices')) return json({ voices: Array.from({ length: 24 }, (_, i) => voice(i + 1)) })
    if (path.startsWith('/v2/voices')) return json({ voices: [] })
    if (path.startsWith('/v1/user/subscription')) return json({ tier: 'creator', character_count: 100, character_limit: 1100 })
    if (path.startsWith('/v1/text-to-speech')) return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } })
    if (path.startsWith('/v1/speech-to-text')) return json({ text: 'hello' })
    return new Response(new Uint8Array([9]), { headers: { 'content-type': 'audio/mpeg' } })
  })
  vi.stubGlobal('fetch', f)
  return { calls, json }
}

export const SCRIPT = `THE FERRY LIGHT

SCENE ONE

A kitchen by the water. Evening.

MARA
Did you bring the lantern up from the boat?

TOBIN
It went over the side with the oars.

MARA
Then how did you find the harbour in the dark?

TOBIN
(Sitting) I rowed toward the smell of your cooking.

MARA
You always were a flatterer, Tobin.

TOBIN
And you always burn the onions.

SCENE TWO

The jetty. Morning.

MARA
There is something floating by the post.

TOBIN
That will be my good hat and I am not going in after it, because the last time I went into that water for something I owned I came out with a cold that lasted until the spring and the hat was never the same shape again, nor was I if you ask my sister.

MARA
Leave it, then.

TOBIN
I intend to.
`
/** From an empty device to playing Tobin. */
export async function addPlay() {
  await open()
  await press(/^Add a script/)
  await press('Paste text instead')
  await fill('Paste the script', SCRIPT)
  await press('Next')
  await press('Quick read')
  await press(/^Tobin/i)
  await until(() => document.querySelector('.sections'))
}
