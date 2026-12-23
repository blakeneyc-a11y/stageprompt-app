/** The real session, clip store and ElevenLabs client together: nothing is paid for twice. */
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type LineItem, type Play, type Scene } from '../src/core/types'
import { createSession } from '../src/stage/session'
import { createClient, resetRoute } from '../src/voice/elevenlabs'
import { createLineAudio } from '../src/voice/lineaudio'

afterEach(() => vi.unstubAllGlobals())
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const brief = { gender: 'neutral' as const, age: 'middle' as const, traits: [] }

it('pressing pause, back and play again while clips are being made doesn’t buy them again', async () => {
  resetRoute()
  const L = (i: number, who: string, t: string): LineItem => ({ id: `l${i}`, kind: 'line', who: [who], segs: [{ k: 'say', t }] })
  const scene: Scene = { id: 's', title: 'S', items: [L(1, 'ned', 'Mine to say here.'), L(2, 'ada', 'The second one is hers.'), L(3, 'ada', 'The third one is too.'), L(4, 'ada', 'The fourth as well.')] }
  const play: Play = { id: 'p', title: 'P', me: ['ned'], characters: ['ned', 'ada'].map((id, colour) => ({ id, name: id, brief, colour, voice: { provider: 'elevenlabs' as const, voiceId: id, name: id } })), scenes: [scene], narrator: { brief }, createdAt: 0, updatedAt: 0 }
  const bought: string[] = [], kept = new Map<string, Blob>()
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => { bought.push(JSON.parse(init.body as string).text); await wait(60); return new Response(new Uint8Array([1])) })
  const audio = createLineAudio(createClient('k'), { getAudio: async k => kept.get(k), putAudio: async (k, b) => { kept.set(k, b); return true }, audioKeys: async () => new Set(kept.keys()) })
  let cancel = () => {}
  const s = createSession({ play, scene, mode: 'run', help: 'full', settings: DEFAULT_SETTINGS }, {
    audio, sleep: async () => { await wait(0) }, player: { play: async () => 'ended', speak: async () => 'ended', stop() {}, pause() {}, resume() {} },
    listener: { start: () => new Promise(ok => { cancel = () => ok({ said: '', ms: 0, cancelled: true }) }), finish() {}, cancel: () => cancel() },
  })
  s.start(); await wait(15)
  s.pause(); await wait(5); s.resume(); await wait(5); s.pause(); s.resume()
  await wait(350)
  s.stop()
  expect(bought.length).toBeGreaterThan(1)
  expect(bought).toEqual([...new Set(bought)])
})
