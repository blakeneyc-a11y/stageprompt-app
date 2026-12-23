import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient, elFetch, keyterms, resetRoute, toVoiceError, VoiceError } from '../src/voice/elevenlabs'

type Call = { url: string; init: RequestInit; body?: any }
let calls: Call[]
let answer: (c: Call, n: number) => Response | Promise<Response>

const ok = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const bad = (status: number, detail: unknown, headers = {}) => new Response(JSON.stringify({ detail }), { status, headers })
const mp3 = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } })
const make = () => createClient('k', { backoffMs: 1 })
const line = { voiceId: 'v1', text: 'Hello', model: 'eleven_v4' as const }
const kindOf = (p: Promise<unknown>) => p.then(() => 'no error', (e: VoiceError) => e.kind)

beforeEach(() => {
  resetRoute()
  calls = []
  answer = () => mp3()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const c: Call = { url, init, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body }
    calls.push(c)
    return answer(c, calls.length)
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('reaching the API', () => {
  it('falls back to the relay when blocked, and stays with it', async () => {
    answer = c => { if (c.url.startsWith('https')) throw new TypeError('Failed to fetch'); return ok({}) }
    await elFetch('/v1/x')
    await elFetch('/v1/y')
    expect(calls.map(c => c.url)).toEqual(['https://api.elevenlabs.io/v1/x', '/el/v1/x', '/el/v1/y'])
  })
  it('reports a network problem when both fail, or the relay is only the app page', async () => {
    answer = () => { throw new TypeError('x') }
    expect(await kindOf(elFetch('/a'))).toBe('network')
    answer = c => { if (c.url.startsWith('https')) throw new TypeError('x'); return new Response('<html>', { headers: { 'content-type': 'text/html' } }) }
    expect(await kindOf(elFetch('/a'))).toBe('network')
  })
})

describe('errors', () => {
  it.each([
    [401, { status: 'invalid_api_key', message: 'Invalid API key' }, 'bad-key'],
    [401, { status: 'missing_permissions', message: 'missing the permission user_read' }, 'no-permission'],
    [403, { code: 'insufficient_permissions', type: 'authorization_error' }, 'no-permission'],
    [401, { status: 'quota_exceeded', message: 'This request exceeds your quota' }, 'out-of-credits'],
    [402, { code: 'insufficient_credits', type: 'payment_required' }, 'out-of-credits'],
    [402, { code: 'paid_plan_required', message: 'Free users cannot use library voices via the API' }, 'needs-paid-plan'],
    [403, { code: 'subscription_required' }, 'needs-paid-plan'],
    [429, { code: 'concurrent_limit_exceeded', message: 'Too many requests. Please upgrade your plan' }, 'rate-limited'],
    [404, { code: 'voice_not_found', message: 'A voice with voice_id x was not found.' }, 'voice-missing'],
    [400, { code: 'text_too_long', type: 'validation_error' }, 'too-long'],
    [500, 'boom', 'other'],
  ])('%s %j is %s', (status, detail, kind) => {
    const e = toVoiceError(status, JSON.stringify({ detail }))
    expect(e.kind).toBe(kind)
    expect(e.message).toMatch(/^[A-Z].*\.$/)
  })
  it('survives a body that is not JSON', () => expect(toVoiceError(502, '<html>').kind).toBe('other'))
})

describe('tts', () => {
  it('sends what the API expects', async () => {
    const blob = await make().tts({ ...line, seed: 7, previousText: 'Before', nextText: 'After' })
    expect(blob.type).toBe('audio/mpeg')
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/text-to-speech/v1?output_format=mp3_44100_64')
    expect(calls[0].body).toEqual({ text: 'Hello', model_id: 'eleven_v4', voice_settings: { stability: 0.5, similarity_boost: 0.75 }, seed: 7, previous_text: 'Before', next_text: 'After' })
    expect((calls[0].init.headers as Record<string, string>)['xi-api-key']).toBe('k')
  })
  it('drops context the model refuses, and remembers', async () => {
    answer = c => (c.body.previous_text ? bad(400, { message: 'previous_text is not supported' }) : mp3())
    const c = make()
    await c.tts({ ...line, previousText: 'x' })
    await c.tts({ ...line, previousText: 'x' })
    expect(calls).toHaveLength(3)
  })
  it('retries when busy or down, not when out of credits', async () => {
    answer = (_, n) => (n === 1 ? bad(429, { code: 'concurrent_limit_exceeded' }) : n === 2 ? bad(503, 'down') : mp3())
    await make().tts(line)
    expect(calls).toHaveLength(3)
    calls = []
    answer = () => bad(402, { code: 'insufficient_credits' })
    expect(await kindOf(make().tts(line))).toBe('out-of-credits')
    expect(calls).toHaveLength(1)
  })
  it('gives up after a few tries', async () => {
    answer = () => bad(429, { code: 'rate_limit_exceeded' })
    expect(await kindOf(make().tts(line))).toBe('rate-limited')
    expect(calls).toHaveLength(4)
  })
  it('never has more than two under way, and lets an urgent line jump ahead', async () => {
    let now = 0, most = 0
    const order: string[] = []
    answer = async c => { order.push(c.body.text); most = Math.max(most, ++now); await new Promise(r => setTimeout(r, 5)); now--; return mp3() }
    const c = make(), later = { now: false }
    const jobs = ['a', 'b', 'c', 'd'].map(text => c.tts({ ...line, text, urgency: later }))
    jobs.push(c.tts({ ...line, text: 'urgent', urgency: { now: true } }))
    await Promise.all(jobs)
    expect(most).toBe(2)
    expect(order.indexOf('urgent')).toBe(2)
  })
  it('adds a missing library voice once, even for two lines at once', async () => {
    let added = false
    answer = c => {
      if (c.url.includes('/voices/add/')) { added = true; return ok({ voice_id: 'v1' }) }
      return added ? mp3() : bad(404, { code: 'voice_not_found' })
    }
    const c = make()
    await Promise.all([c.tts({ ...line, ownerId: 'o', voiceName: 'Nell' }), c.tts({ ...line, ownerId: 'o', voiceName: 'Nell' })])
    const adds = calls.filter(x => x.url.includes('/add/'))
    expect(adds).toHaveLength(1)
    expect(adds[0].url).toContain('/v1/voices/add/o/v1')
    expect(adds[0].body).toEqual({ new_name: 'Nell' })
  })
  it('finds the owner by name, uses the id it is given, and says so when the voice is gone', async () => {
    answer = c =>
      c.url.includes('shared-voices') ? ok({ voices: [{ voice_id: 'v1', public_owner_id: 'own', name: 'Nell - Warm' }] })
      : c.url.includes('/add/') ? ok({ voice_id: 'new' })
      : c.url.includes('/new?') ? mp3() : bad(404, { code: 'voice_not_found' })
    await make().tts({ ...line, voiceName: 'Nell - Warm' })
    expect(calls.map(c => new URL(c.url).pathname)).toEqual(['/v1/text-to-speech/v1', '/v1/shared-voices', '/v1/voices/add/own/v1', '/v1/text-to-speech/new'])
    expect(calls[1].url).toMatch(/search=Nell$/)
    answer = c => (c.url.includes('shared-voices') ? ok({ voices: [] }) : bad(404, { code: 'voice_not_found' }))
    expect(await kindOf(make().tts({ ...line, voiceName: 'Nell' }))).toBe('voice-missing')
  })
  it('stops when told to, including while queued', async () => {
    answer = (c) => new Promise((_, no) => c.init.signal!.addEventListener('abort', () => no(new DOMException('', 'AbortError'))))
    const c = make(), ctl = new AbortController()
    const jobs = [1, 2, 3].map(() => c.tts({ ...line, signal: ctl.signal }).catch(e => e.name))
    ctl.abort()
    expect(await Promise.all(jobs)).toEqual(['AbortError', 'AbortError', 'AbortError'])
  })
  it('times out instead of hanging', async () => {
    answer = (c) => new Promise((_, no) => c.init.signal!.addEventListener('abort', () => no(new DOMException('', 'AbortError'))))
    expect(await kindOf(createClient('k', { timeoutMs: 10 }).tts(line))).toBe('network')
  })
})

describe('checkKey', () => {
  it('reads the balance', async () => {
    answer = () => ok({ tier: 'starter', character_count: 10, character_limit: 100, next_character_count_reset_unix: 5 })
    expect(await make().checkKey()).toEqual({ ok: true, tier: 'starter', used: 10, limit: 100, resetsAt: 5000, note: undefined })
  })
  it('accepts a restricted key, refuses a wrong one or one that cannot speak', async () => {
    const no = () => bad(401, { status: 'missing_permissions' })
    answer = c => (c.url.includes('subscription') ? no() : ok({ voices: [] }))
    expect(await make().checkKey()).toMatchObject({ ok: true })
    answer = c => (c.url.includes('text-to-speech') ? bad(404, { code: 'voice_not_found' }) : no())
    expect(await make().checkKey()).toMatchObject({ ok: true, note: expect.stringContaining('Voices') })
    answer = no
    expect(await make().checkKey()).toMatchObject({ ok: false, kind: 'no-permission' })
    answer = () => bad(401, { status: 'invalid_api_key' })
    expect(await make().checkKey()).toMatchObject({ ok: false, kind: 'bad-key' })
    expect(await createClient(' ').checkKey()).toMatchObject({ ok: false })
  })
})

describe('transcribe', () => {
  const rec = new Blob(['x'], { type: 'audio/mp4' })
  it('sends the recording with only usable names', async () => {
    answer = () => ok({ text: ' Hello  there ' })
    expect(await make().transcribe(rec, { names: ['Pim', 'pim', 'a b c d e f', 'x'.repeat(60)] })).toBe('Hello there')
    const f = calls[0].body as FormData
    expect(f.get('model_id')).toBe('scribe_v3')
    expect(f.getAll('keyterms')).toEqual(['pim'])
    expect(f.get('timestamps_granularity')).toBe('none')
    expect((f.get('file') as File).name).toBe('line.m4a')
  })
  it('drops an option the service refuses', async () => {
    answer = c => ((c.body as FormData).has('timestamps_granularity') ? bad(422, [{ loc: ['body', 'timestamps_granularity'], msg: 'invalid' }]) : ok({ text: 'yes' }))
    expect(await make().transcribe(rec)).toBe('yes')
  })
  it('hears nothing in a blip', async () => {
    answer = () => bad(400, { code: 'audio_too_short' })
    expect(await make().transcribe(rec)).toBe('')
  })
  it('cleans names', () => expect(keyterms(['[The] Guard', ''])).toEqual(['The Guard']))
})

describe('voices', () => {
  it('pages through the account and marks its own voices', async () => {
    answer = c => (c.url.includes('next_page_token=t')
      ? ok({ voices: [{ voice_id: 'b', name: 'B', category: 'cloned' }], has_more: false })
      : ok({ voices: [{ voice_id: 'a', name: 'A', labels: { gender: 'Female', age: 'middle_aged' } }], has_more: true, next_page_token: 't' }))
    const v = await make().listVoices()
    expect(v.map(x => [x.voiceId, x.gender, x.mine])).toEqual([['a', 'female', false], ['b', undefined, true]])
  })
  it('searches the library once per question', async () => {
    answer = () => ok({ voices: [] })
    const c = make()
    await c.searchLibrary({ gender: 'male', search: 'dry' })
    await c.searchLibrary({ gender: 'male', search: 'dry' })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('include_custom_rates=false')
  })
})

describe('a dropped answer that may already have been charged for', () => {
  it('is not asked for again by the other way in once this one is known to work', async () => {
    const c = make()
    await c.tts(line)
    answer = () => { throw new TypeError('dropped') }
    expect(await kindOf(c.tts(line))).toBe('network')
    expect(calls.map(x => x.url.startsWith('https'))).toEqual([true, true])
  })
  it('tries the relay when nothing has ever got through, since then the direct way may be blocked', async () => {
    answer = x => { if (x.url.startsWith('https')) throw new TypeError('blocked'); return mp3() }
    await make().tts(line)
    expect(calls).toHaveLength(2)
  })
  it('asks for something free first after a failure, and goes through the relay when the way that worked is now blocked', async () => {
    const c = make()
    await c.tts(line)
    answer = x => { if (x.url.startsWith('https')) throw new TypeError('blocked'); return x.url.includes('text-to-speech') ? mp3() : ok({ voices: [] }) }
    expect(await kindOf(c.tts(line))).toBe('network')
    await c.tts(line)
    expect(calls.map(x => x.url.replace(/\?.*/, ''))).toEqual([
      expect.stringContaining('https://api.elevenlabs.io/v1/text-to-speech'), expect.stringContaining('https://api.elevenlabs.io/v1/text-to-speech'),
      'https://api.elevenlabs.io/v1/voices', '/el/v1/voices', expect.stringContaining('/el/v1/text-to-speech'),
    ])
  })
  it('gives a line being marked one more try, not four', async () => {
    const c = make()
    answer = () => ok({ text: 'hello' })
    await c.transcribe(new Blob(['x']))
    answer = () => { throw new TypeError('dropped') }
    expect(await kindOf(c.transcribe(new Blob(['x'])))).toBe('network')
    expect(calls.filter(x => x.url.includes('speech-to-text'))).toHaveLength(2)
    answer = () => ok({ text: 'hello' })
    expect(await c.transcribe(new Blob(['x']))).toBe('hello')
  })
})
