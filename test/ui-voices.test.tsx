// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addPlay, clips, fakeEleven, fill, heard, maybe, nameOf, open, page, pause, phone, press, say, see, send, until, wipe } from './ui-helpers'
import { getPlay, listPlays, putAudio, savePlay } from '../src/store/db'
import { getKeys, setKeys } from '../src/store/settings'
import { planScene } from '../src/voice/lineaudio'
import { cleanPlay } from '../src/store/validate'
import { voiceKit } from '../src/ui/hooks'
import { briefWords } from '../src/ui/voices'

beforeEach(wipe)
afterEach(async () => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.cast li')].find(e => e.querySelector('h3')!.textContent!.startsWith(name))
const voiceOf = (name: string) => row(name)?.querySelector('.voice b')?.textContent

describe('a voice in words', () => {
  const v = (gender: 'female' | 'male' | 'neutral', age: 'child' | 'young' | 'middle' | 'old', traits: string[] = [], accent?: string) => briefWords({ gender, age, traits, accent })
  it('reads as a phrase', () => {
    expect(v('female', 'child', ['bright', 'precise'], 'Canadian')).toBe('A bright, precise girl’s voice, Canadian')
    expect(v('male', 'old', ['Weary', 'soft-spoken'])).toBe('A weary, soft-spoken older man’s voice')
    expect(v('male', 'old')).toBe('An older man’s voice')
    expect(v('female', 'middle', ['anxious'], 'British')).toBe('An anxious woman’s voice, British')
    expect(v('neutral', 'middle')).toBe('A voice')
    expect(v('neutral', 'young', ['honest'])).toBe('An honest young voice')
    expect(v('female', 'young', ['unique'])).toBe('A unique young woman’s voice')
    expect(v('male', 'middle', ['dry', 'a slight lisp', ' '], 'Welsh')).toBe('A dry man’s voice, Welsh, a slight lisp')
  })
})

describe('voices', () => {
  it('works without a key: device voices, and a description to edit', async () => {
    await addPlay()
    await press('Cast')
    await see('Add your ElevenLabs key and I’ll cast everyone')
    heard.length = 0
    await press('Hear a line from Mara')
    await until(() => heard.length)
    await press('Edit description for Mara')
    await fill('Qualities, with commas', 'gruff, patient')
    await press('Save description')
    await see(/A gruff, patient .*voice/)
  })
  it('casts everyone on the first visit, and keeps a voice picked by hand', async () => {
    await addPlay()
    const { calls } = fakeEleven()
    setKeys({ elevenlabs: 'sk_test_1234' })
    await press('Cast')
    await until(() => voiceOf('Mara') && voiceOf('Tobin') && voiceOf('Stage directions'))
    await press('Change voice for Mara')
    await until(() => document.querySelectorAll('.picks li').length > 3)
    const other = await until(() => [...document.querySelectorAll('.picks li:not(.on) .btn')].map(nameOf).find(n => n.startsWith('Use Voice')))
    await press(other)
    const picked = other.replace('Use ', '')
    await until(() => voiceOf('Mara') === picked)
    expect(row('Mara')!.textContent).toContain('(your choice)')
    await press('Cast everyone again')
    await until(() => maybe('Cast everyone again')?.hasAttribute('disabled') === false)
    await pause(20)
    expect(voiceOf('Mara')).toBe(picked)
    clips.length = 0
    await press('Hear a line from Mara')
    await until(() => clips.length)
    expect(calls.some(c => c.startsWith('/v1/text-to-speech/'))).toBe(true)
  })
  it('keeps a voice picked while casting was still going on, even after leaving and coming back', async () => {
    await addPlay()
    let free = () => {}
    const wait = new Promise<void>(ok => { free = ok })
    fakeEleven()
    const real = globalThis.fetch
    vi.stubGlobal('fetch', async (u: string, i: RequestInit) => { if (String(u).includes('shared-voices')) await wait; return real(u, i) })
    setKeys({ elevenlabs: 'sk_slow_1234' })
    const [p] = await listPlays()
    await until(() => page().includes('Finding voices'))
    await open(`#/play/${p.id}/cast`) // away and back again
    const fresh = (await getPlay(p.id))!
    fresh.characters[0].voice = { provider: 'elevenlabs', voiceId: 'mine', name: 'By Hand', chosen: true }
    await savePlay(fresh)
    free()
    await until(() => voiceOf('Tobin'))
    const after = (await getPlay(p.id))!
    expect(after.characters[0].voice!.name).toBe('By Hand')
  })
  it('won’t start a scene until the voices are chosen, then uses them', async () => {
    await addPlay()
    let free = () => {}
    const wait = new Promise<void>(ok => { free = ok })
    const { calls } = fakeEleven()
    const real = globalThis.fetch
    vi.stubGlobal('fetch', async (u: string, i: RequestInit) => { if (String(u).includes('shared-voices')) await wait; return real(u, i) })
    const [p] = await listPlays()
    await open(`#/play/${p.id}/scene/${p.scenes[0].id}`)
    await until(() => maybe('Start the scene'))
    setKeys({ elevenlabs: 'sk_wait_1234' })
    const button = await until(() => maybe('Finding voices…'))
    expect(button).toHaveProperty('disabled', true)
    free()
    heard.length = 0
    await press('Start the scene')
    await until(() => calls.some(c => c.startsWith('/v1/text-to-speech/')))
    expect(heard).toEqual([])
  })
  it('says so when the key is wrong, and still rehearses', async () => {
    await addPlay()
    fakeEleven(() => new Response(JSON.stringify({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } }), { status: 401 }))
    setKeys({ elevenlabs: 'sk_bad_9999' })
    await see('ElevenLabs didn’t recognise this key'.replace('’', "'"))
    await press(/Scene Two/i)
    await press(/^Listen/)
    await press('Play it')
    await see('End of section')
  })
})

describe('settings', () => {
  it('saves, replaces and removes a key, and can change its mind', async () => {
    fakeEleven()
    await open('#/settings')
    await fill('ElevenLabs key', '  sk_live_abcd ')
    await send()
    await see('ElevenLabs key saved, ending abcd')
    await see('The key works.')
    await see('1,000 of 1,100 ElevenLabs credits left.')
    await press('Change ElevenLabs key')
    await press('Keep the old one')
    expect(getKeys().elevenlabs).toBe('sk_live_abcd')
    await press('Remove ElevenLabs key')
    expect(getKeys().elevenlabs).toBe('')
    await see('Press Create key')
  })
  it('shows what is left at home, in the play, and again once more is spent', async () => {
    let used = 100
    fakeEleven(path => (path.includes('subscription') ? new Response(JSON.stringify({ character_count: used, character_limit: 1100, next_character_count_reset_unix: 1799900000 })) : undefined))
    await addPlay()
    setKeys({ elevenlabs: 'sk_live_wxyz' })
    await press('Cast')
    await see('1,000 of 1,100 ElevenLabs credits left. Refills on')
    await see(/You have 1,000 left/)
    used = 1050
    await voiceKit()!.client.transcribe(new Blob(['x']))
    await see('50 of 1,100 ElevenLabs credits left')
    expect(document.querySelector('.credits.low')).toBeTruthy()
    await open()
    await see('50 of 1,100 ElevenLabs credits left')
  })
  it('says how to let the key show them', async () => {
    fakeEleven(path => (path.includes('subscription') ? new Response(JSON.stringify({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission user_read' } }), { status: 401 }) : undefined))
    await addPlay()
    setKeys({ elevenlabs: 'sk_live_qqqq' })
    await press('Cast')
    await see('allow User (read)')
  })
  it('gives one character their own speed, and keeps it', async () => {
    const id = await addPlay().then(async () => (await listPlays())[0].id), pace = async (n: string) => (await getPlay(id))!.characters.find(c => c.name.toLowerCase() === n)?.pace
    await press('Cast')
    await press(/^Faster: Mara/i); await press(/^Faster: Mara/i)
    await see('1.2×')
    await vi.waitFor(async () => expect(await pace('mara')).toBe(1.2))
    expect(await pace('tobin')).toBeUndefined()
    // Three taps faster than the first can be saved.
    const plus = maybe(/^Faster: Mara/i)!
    await act(async () => { plus.click(); plus.click(); plus.click() })
    await vi.waitFor(async () => expect(await pace('mara')).toBe(1.5))
    await act(async () => { const minus = maybe(/^Slower: Mara/i)!; for (let i = 0; i < 3; i++) minus.click() })
    await see('1.2×')
    await press(/^Slower: Mara/i); await press(/^Slower: Mara/i)
    await vi.waitFor(async () => expect(await pace('mara')).toBeUndefined())
    await press('Slower: Stage directions')
    await vi.waitFor(async () => expect((await getPlay(id))!.narrator.pace).toBe(.9))
    expect(cleanPlay(JSON.parse(JSON.stringify(await getPlay(id)))).narrator.pace).toBe(.9)
  })
  it('explains a key that ElevenLabs refuses', async () => {
    fakeEleven(() => new Response(JSON.stringify({ detail: { status: 'invalid_api_key' } }), { status: 401 }))
    await open('#/settings')
    await fill('ElevenLabs key', 'nonsense')
    await send()
    await see("ElevenLabs didn't recognise this key")
  })
  it('warns when the browser won’t remember the key', async () => {
    fakeEleven()
    await open('#/settings')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    await fill('ElevenLabs key', 'sk_live_abcd')
    await send()
    await see('This browser won’t keep the key')
  })
})

describe('moving to another device', () => {
  const grab = () => {
    const files: Blob[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { files.push(clips.at(-1)!) })
    return files
  }
  it('exports and brings back the play with its progress, and plays its saved voices with no key', async () => {
    await addPlay()
    await press(/Scene Two/i)
    await press(/^Cues only/)
    await press('Start the cues')
    await say('no idea')
    await until(() => maybe('Next'))
    const [p] = await listPlays()
    for (const c of p.characters) c.voice = { provider: 'elevenlabs', voiceId: `v-${c.id}`, name: c.name }
    await savePlay(p)
    for (const c of planScene(p.scenes[1].items, p, { voiceModel: 'eleven_v4', readDirections: false })) await putAudio(c.key, new Blob([new Uint8Array([7])], { type: 'audio/mpeg' }), { chars: 1, playId: p.id })
    await open()
    const files = grab()
    await press(/^More for/)
    await press('Save with voices')
    await until(() => files.length)
    const file = new File([await files[0].arrayBuffer()], 'IMG_0042.bin') // mail and phones rename things
    await press('Delete from this device…')
    await press('Delete for good')
    await until(() => page().includes('It plays everyone else'))
    await press(/^Add a script/)
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await see('This copy was set up for Tobin')
    await press(/^Tobin/i)
    await see('1 line to go over')
    await press(/Scene Two/i)
    await press(/^Listen/)
    clips.length = heard.length = 0
    await press(/Leave a gap/)
    await press('Play it')
    await until(() => clips.length)
    expect(heard.join()).not.toContain('floating')
    // Somebody has recorded the voices, so there's no need to go on about keys.
    await open()
    await until(() => maybe(/^More for/))
    expect(page()).not.toContain('ElevenLabs')
  })
  it('asks for a part when a play first arrives, whoever sent it, but not when it is brought up to date', async () => {
    await addPlay()
    const [p] = await listPlays()
    const { exportPlay } = await import('../src/store/backup')
    const own = new File([(await exportPlay(p.id)).blob], 'x')
    const cast = new File([(await exportPlay(p.id, { forCast: true })).blob], 'cast.offbook')
    await wipe()
    await open('#/add')
    const add = async (file: File) => {
      const input = await until(() => document.querySelector<HTMLInputElement>('input[type=file]'))
      Object.defineProperty(input, 'files', { value: [file], configurable: true })
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
    await add(own)
    await see('Who are you playing?')
    expect((await getPlay(p.id))!.me).toBeUndefined() // leaving now mustn't make them Tobin
    await press(/^Mara/i)
    await see(/You’re playing Mara/i)
    await open('#/add')
    await add(own)
    await see(/You’re playing Mara/i)
    // A cast file with no voices in it says so, before going on.
    await open('#/add')
    await add(cast)
    await see('This file came without the recorded voices')
    await press('Open the play')
    await see(/You’re playing Mara/i)
  })
  it('puts what works first, and doesn’t push scans on a typed script', async () => {
    await open('#/add')
    await press('Paste text instead')
    await fill('Paste the script', 'NORA\nYou are late again.\n\nTOM\nThe bridge was up, as you well know.')
    await press('Next')
    await until(() => document.querySelector('.choices'))
    const heads = () => [...document.querySelectorAll('.choices h2')].map(h => h.textContent)
    expect(heads()).toEqual(['Quick read', 'Have Claude read it'])
    expect(page()).not.toContain('Best for scans')
    setKeys({ anthropic: 'sk-ant' })
    await until(() => heads()[0] === 'Have Claude read it')
  })
  it('makes the cast’s file, says where it went, and gives instructions that match the app', async () => {
    await addPlay()
    const files = grab()
    await press('Share with the cast')
    await press('Make the cast’s file')
    await press(/^Save the file/)
    await see('Saved to your downloads. Attach it to a message.')
    expect(files).toHaveLength(1)
    let text = ''
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (x: { text: string }) => { text = x.text } })
    await press('Send the instructions')
    delete (navigator as any).share
    expect(text).toMatch(/iPhone: .*Save to Files/)
    expect(text).toMatch(/Android: .*Download/)
    const asked = text.match(/Tap “(.+?)”/)![1]
    await press('Close')
    await open()
    await until(() => maybe(new RegExp(`^${asked}`)))
  })
  it('asks for a second tap when a phone won’t share without one', async () => {
    await addPlay()
    await open()
    phone.coarse = true
    let tries = 0
    Object.assign(navigator, { canShare: () => true, share: async () => { if (!tries++) throw Object.assign(new Error('no'), { name: 'NotAllowedError' }) } })
    await press(/^More for/)
    await press('Save without voices')
    await press('It’s packed. Choose where to put it')
    await until(() => !maybe('It’s packed. Choose where to put it'))
    expect(tries).toBe(2)
  })
  it('refuses a file that isn’t one, in words', async () => {
    await open('#/add')
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { value: [new File(['{"a":1}'], 'x.json')], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await see('This is not an OffBook play file')
    await until(() => maybe(/^Choose a file/))
  })
})

it('goes home from Settings when that was the first page opened', async () => {
  location.hash = '#/settings'
  await pause(20)
  vi.resetModules()
  await open('#/settings')
  await press('Back')
  await until(() => maybe(/^Add a script/))
})
