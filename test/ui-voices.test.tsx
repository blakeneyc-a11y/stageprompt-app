// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addPlay, clips, fakeEleven, fill, heard, maybe, nameOf, open, page, pause, phone, press, say, see, send, until, wipe } from './ui-helpers'
import { getPlay, listPlays, putAudio, savePlay } from '../src/store/db'
import { getKeys, setKeys } from '../src/store/settings'
import { planScene } from '../src/voice/lineaudio'

beforeEach(wipe)
afterEach(async () => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.cast li')].find(e => e.querySelector('h3')!.textContent!.startsWith(name))
const voiceOf = (name: string) => row(name)?.querySelector('.voice b')?.textContent

describe('voices', () => {
  it('works without a key: device voices, and a description to edit', async () => {
    await addPlay()
    await press('Voices')
    await see('Add your ElevenLabs key and I’ll cast everyone')
    heard.length = 0
    await press('Hear a line from Mara')
    await until(() => heard.length)
    await press('Edit description for Mara')
    await fill('Qualities, with commas', 'gruff, patient')
    await press('Save description')
    await see(/gruff, patient/)
  })
  it('casts everyone on the first visit, and keeps a voice picked by hand', async () => {
    await addPlay()
    const { calls } = fakeEleven()
    setKeys({ elevenlabs: 'sk_test_1234' })
    await press('Voices')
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
    await see('The key works. 1,000 credits left')
    await press('Change ElevenLabs key')
    await press('Keep the old one')
    expect(getKeys().elevenlabs).toBe('sk_live_abcd')
    await press('Remove ElevenLabs key')
    expect(getKeys().elevenlabs).toBe('')
    await see('Press Create key')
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
    const file = new File([await files[0].arrayBuffer()], 'The Ferry Light.play.zip')
    await press('Delete from this device…')
    await press('Delete for good')
    await until(() => page().includes('Learn your lines'))
    await press(/^Add a script/)
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await see('1 line to go over')
    await press(/Scene Two/i)
    await press(/^Listen/)
    clips.length = heard.length = 0
    await press(/Leave a gap/)
    await press('Play it')
    await until(() => clips.length)
    expect(heard.join()).not.toContain('floating')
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
