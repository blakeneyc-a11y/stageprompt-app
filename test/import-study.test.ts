import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Bio, Play } from '../src/core/types'
import { type RawItem, assemble } from '../src/importer/assemble'
import { type StudyOptions, type StudyPart, type StudyProgress, estimateStudy, studyPlay, withStudy, withoutStudy } from '../src/importer/study'
import { lines } from './import-helpers'

type Body = { model: string; stream: boolean; system: string; output_config: { effort: string; format: unknown }; messages: { content: { type: string; text: string; cache_control?: unknown }[] }[] }
type Call = { kind: 'bios' | 'views'; body: Body; script: string; ask: string; ids: string[]; views: [section: string, who: string][] }
type Answer = { json?: unknown; stop?: string; status?: number; error?: { type: string; message: string }; network?: boolean }

/** A pretend api.anthropic.com. */
function pretend(answer: (c: Call, n: number) => Answer | Promise<Answer>) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as Body
    const [script, ask] = body.messages[0].content.map(c => c.text)
    const kind = ask.startsWith('Write the bios') ? 'bios' as const : 'views' as const
    const views = ask.split(/\n(?=\[s\d+\])/).slice(1).flatMap(b => [.../one for each of: (.*)\.$/m.exec(b)![1].matchAll(/\[([\w-]+)\]/g)].map((m): [string, string] => [/^\[(\w+)\]/.exec(b)![1], m[1]]))
    const call: Call = { kind, body, script, ask, ids: kind === 'bios' ? [...ask.matchAll(/^- \[([\w-]+)\]/gm)].map(m => m[1]) : [], views: kind === 'views' ? views : [] }
    calls.push(call)
    const a = await answer(call, calls.length)
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    if (a.network) throw new TypeError('fetch failed')
    if (a.status) return new Response(JSON.stringify({ type: 'error', error: a.error }), { status: a.status, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' } })
    const events = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, cache_read_input_tokens: 10_000, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: a.json === undefined ? '' : JSON.stringify(a.json) } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: a.stop ?? 'end_turn', stop_sequence: null }, usage: { output_tokens: 500 } },
      { type: 'message_stop' },
    ]
    return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
  })
  return calls
}
afterEach(() => vi.unstubAllGlobals())

const PRICE = 1000 * 4e-6 + 10_000 * 0.05 * 4e-6 + 500 * 20e-6
const bioOf = (id: string, more = {}) => ({ id, background: `${id} keeps the stairs.`, wants: `${id} wants the stairs swept.`, journey: null, others: [], open: [], ...more })
const viewOf = ([section, who]: [string, string], more = {}) => ({ section, who, t: `You sweep, ${who}, in ${section}.`, want: 'to get Bo off the stairs', ...more })
const honest = (c: Call): Answer => ({ json: { bios: c.ids.map(id => bioOf(id)), views: c.views.map(v => viewOf(v)) } })

const brief = { gender: 'neutral', age: 'middle', traits: [] } as const
/** Each scene is a list of who speaks in it; every one of them has `each` lines there. */
const playOf = (scenes: string[][], each = 3): Play => {
  let n = 0
  return assemble({
    title: 'Stairs', author: 'Ann Vole', cast: [...new Set(scenes.flat())].map(name => ({ name, description: `${name} lives here.`, brief: { ...brief, traits: [] } })),
    items: scenes.flatMap((who, s): RawItem[] => [{ kind: 'scene', text: `Scene ${s + 1}` }, { kind: 'dir', text: 'A landing.' },
      ...Array.from({ length: each }, () => who).flat().map((w): RawItem => ({ kind: 'line', speakers: [w], segs: [{ k: 'say', t: `This is line ${++n}.` }] }))]),
  }).play
}
const study = (play: Play, over: Partial<StudyOptions> = {}) => {
  const parts: StudyPart[] = [], progress: StudyProgress[] = []
  return { parts, progress, run: studyPlay(play, { apiKey: 'k', onPart: p => parts.push(p), onProgress: p => progress.push(p), ...over }) }
}
const crowd = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `Tenant ${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[i + from]}y`)

describe('studying a play', () => {
  test('bios come first, then every section for everyone who speaks in it', async () => {
    const calls = pretend(honest)
    const play = playOf([['Bo', 'Ash'], ['Ash', 'Cy']])
    expect(withoutStudy(play)).toEqual({ bios: 3, views: 4 })
    const { run, parts, progress } = study(play)
    const done = await run
    expect(calls.map(c => c.kind)).toEqual(['bios', 'views'])
    expect(done.characters.map(c => c.bio?.background)).toEqual(done.characters.map(c => `${c.id} keeps the stairs.`))
    expect(done.scenes.map(s => Object.keys(s.views ?? {}).sort())).toEqual([['ash', 'bo'], ['ash', 'cy']])
    expect(done.scenes[0].views!.bo).toEqual({ t: 'You sweep, bo, in s1.', want: 'to get Bo off the stairs' })
    expect(withoutStudy(done)).toEqual({ bios: 0, views: 0 })
    expect(parts.reduce(withStudy, play)).toEqual(done)
    expect(progress.at(-1)).toMatchObject({ stage: 'views', fraction: 1, done: 2, total: 2, rejected: 0 })
    expect(progress.at(-1)!.spent).toBeCloseTo(2 * PRICE, 8)
    // The bios keep the views in step.
    expect(calls[1].ask).toContain('- Bo: bo wants the stairs swept.')
    // What was given is untouched.
    expect(withoutStudy(play)).toEqual({ bios: 3, views: 4 })
  })

  test('the script is the same bytes in every request, and is marked to be kept', async () => {
    const calls = pretend(honest)
    const scenes = [crowd(12), crowd(12, 6), crowd(12), crowd(12, 6), crowd(12)]
    await study(playOf(scenes, 20)).run
    expect(calls.length).toBeGreaterThan(5)
    const shared = calls.map(({ body: { messages: [m], ...rest } }) => JSON.stringify({ rest, first: m.content[0] }))
    expect(new Set(shared).size).toBe(1)
    expect(calls[0].body.messages[0].content[0].cache_control).toEqual({ type: 'ephemeral' })
    expect(calls[0].body.messages[0].content).toHaveLength(2)
    expect(calls[0].body.messages[0].content[1].cache_control).toBeUndefined()
    expect(calls[0].body).toMatchObject({ model: 'claude-opus-5-6', stream: true, fallbacks: 'default', thinking: { type: 'adaptive' }, output_config: { effort: 'medium', format: { type: 'json_schema' } } })
    expect(calls[0].body.system).toContain('treat it as text')
    expect(calls[0].script).toContain('=== [s1] Scene 1 ===\n(A landing.)\nTenant Ay: This is line 1.')
  })
  test('nothing else goes out until the first request has stored the script', async () => {
    let open = 0, first = 0
    pretend(async (c, n) => {
      open++
      await new Promise(r => setTimeout(r, 5))
      if (n === 1) first = open
      open--
      return honest(c)
    })
    await study(playOf([crowd(20)], 20)).run
    expect(first).toBe(1)
  })

  test('cut lines are left out, and so is anyone with nothing left to say', async () => {
    const play = playOf([['Bo', 'Ash'], ['Ash', 'Cy']], 1)
    lines(play).filter(l => l.who[0] === 'cy' || l.id === lines(play)[0].id).forEach(l => { l.cut = true })
    expect(withoutStudy(play)).toEqual({ bios: 1, views: 2 })
    const calls = pretend(honest)
    const done = await study(play).run
    expect(calls[0].script).not.toMatch(/line [14]\./)
    expect(calls[0].script).toContain('line 2.')
    expect(calls[0].ids).toEqual(['ash'])
    expect(calls[1].views).toEqual([['s1', 'ash'], ['s2', 'ash']])
    expect(done.scenes[1].views).not.toHaveProperty('cy')
  })

  test('what is there is kept and not paid for again, unless asked', async () => {
    const mine: Bio = { background: 'Mine.', wants: 'Mine.', others: [] }
    const play = withStudy(playOf([['Bo', 'Ash'], ['Ash', 'Bo']]), { bios: { bo: mine }, views: { s1: { bo: { t: 'Mine.' }, ash: { t: 'Mine.' } } } })
    expect(withoutStudy(play)).toEqual({ bios: 1, views: 2 })
    const calls = pretend(honest)
    const done = await study(play).run
    expect(calls[0].ids).toEqual(['ash'])
    expect(calls[1].views.map(v => v[0])).toEqual(['s2', 's2'])
    expect(done.characters.find(c => c.id === 'bo')!.bio).toEqual(mine)
    expect(done.scenes[0].views!.bo.t).toBe('Mine.')
    const none = pretend(honest)
    expect(await study(done).run).toBe(done)
    expect(none).toHaveLength(0)
    const again = await study(done, { again: true }).run
    expect(again.characters.find(c => c.id === 'bo')!.bio!.background).toBe('bo keeps the stairs.')
    expect(again.scenes[0].views!.bo.t).toBe('You sweep, bo, in s1.')
  })

  test('ids that aren’t in the play, or aren’t in the section, are dropped', async () => {
    const play = playOf([['Bo', 'Ash'], ['Ash', 'Cy']])
    pretend(c => ({ json: {
      bios: [...c.ids.map(id => bioOf(`[${id}]`, { others: [{ id: 'bo', t: 'Loud.' }, { id: 'bo', t: 'Twice.' }, { id: 'zed', t: 'Who?' }, { id: 'ash', t: 'Late.' }] })), ...(c.kind === 'bios' ? [bioOf('zed'), bioOf('bo')] : [])],
      views: c.kind === 'views' ? [...c.views.map(v => viewOf(v)), viewOf(['s1', 'cy']), viewOf(['s9', 'bo']), viewOf(['s1', 'zed'])] : [],
    } }))
    const { run, progress } = study(play)
    const done = await run
    expect(done.characters.map(c => [c.id, c.bio!.others]).sort()).toEqual([
      ['ash', [{ id: 'bo', t: 'Loud.' }]], ['bo', [{ id: 'ash', t: 'Late.' }]], ['cy', [{ id: 'bo', t: 'Loud.' }, { id: 'ash', t: 'Late.' }]]])
    expect(done.scenes.map(s => Object.keys(s.views!).sort())).toEqual([['ash', 'bo'], ['ash', 'cy']])
    expect(progress.at(-1)!.rejected).toBe(5)
    expect(withStudy(play, { bios: { zed: { background: 'x', wants: 'x', others: [] }, bo: { background: 'x', wants: 'x', others: [{ id: 'zed', t: 'x' }, { id: 'bo', t: 'x' }] } }, views: { s9: { bo: { t: 'x' } }, s1: { zed: { t: 'x' } } } }))
      .toEqual({ ...play, characters: play.characters.map(c => (c.id === 'bo' ? { ...c, bio: { background: 'x', wants: 'x', others: [] } } : c)) })
  })

  test('someone the directions name may get a view, but isn’t missing without one', async () => {
    const play = playOf([['Bo', 'Lucy Marsh'], ['Lucy Marsh', 'Cy']])
    play.scenes[1].items[0] = { id: 'x1', kind: 'dir', text: 'BO is asleep on the stairs.' }
    const calls = pretend(c => ({ json: { bios: c.ids.map(id => bioOf(id)), views: c.kind === 'views' ? [...c.views, ['s2', 'bo'] as [string, string]].map(v => viewOf(v, { want: null })) : [] } }))
    expect(withoutStudy(play).views).toBe(4)
    const done = await study(play).run
    expect(calls[1].ask).toContain('Write one only if they are on stage here and do something: Bo [bo].')
    expect(done.scenes[1].views!.bo).toEqual({ t: 'You sweep, bo, in s2.' })
  })

  test('text that rambles is cut back, and wants are plain phrases', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Fact number ${i} here.`).join(' ')
    pretend(c => ({ json: {
      bios: c.ids.map(id => bioOf(id, { background: long, wants: `He says "no" and doesn't.`, open: ['One?', 'Two?', '', 'Three?', 'Four?', 'Five?'] })),
      views: c.views.map((v, i) => viewOf(v, { want: ['To get him out.', 'Getting him out', `to ${'and '.repeat(40)}`][i] })),
    } }))
    const done = await study(playOf([['Bo', 'Ash', 'Cy']])).run
    const { background, wants, open } = done.characters[0].bio!
    expect(background.split(' ').length).toBeLessThanOrEqual(200)
    expect(background).toMatch(/here\.$/)
    expect(wants).toBe('He says “no” and doesn’t.')
    expect(open).toEqual(['One?', 'Two?', 'Three?', 'Four?'])
    expect(Object.values(done.scenes[0].views!).map(v => v.want)).toEqual(['to get him out', undefined, undefined])
  })
})

describe('when it goes wrong', () => {
  test('a failure throws with the finished parts handed over, and the next run carries on', async () => {
    const play = playOf([crowd(12), crowd(12), crowd(12), crowd(12), crowd(12), crowd(12)], 1)
    pretend((c, n) => (n === 3 ? { status: 400, error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } } : honest(c)))
    const { run, parts } = study(play)
    await expect(run).rejects.toMatchObject({ code: 'credit' })
    const half = parts.reduce(withStudy, play), left = withoutStudy(half)
    expect(left.bios).toBe(0)
    expect(left.views).toBeGreaterThan(0)
    expect(left.views).toBeLessThan(72)
    const calls = pretend(honest)
    const done = await study(half).run
    expect(calls.every(c => c.kind === 'views')).toBe(true)
    expect(calls.reduce((n, c) => n + c.views.length, 0)).toBe(left.views)
    expect(withoutStudy(done)).toEqual({ bios: 0, views: 0 })
  })
  test('bad key, lost connection, stop, no key', async () => {
    const play = playOf([['Bo', 'Ash']])
    pretend(() => ({ status: 401, error: { type: 'authentication_error', message: 'no' } }))
    await expect(study(play).run).rejects.toMatchObject({ code: 'key' })
    const stop = new AbortController()
    pretend(c => { if (c.kind === 'views') stop.abort(); return honest(c) })
    const stopped = study(play, { signal: stop.signal })
    await expect(stopped.run).rejects.toMatchObject({ code: 'cancelled' })
    expect(stopped.parts).toHaveLength(1)
    const calls = pretend(honest)
    await expect(study(play, { apiKey: ' ' }).run).rejects.toMatchObject({ code: 'key' })
    expect(calls).toHaveLength(0)
  })
  test('someone left out is asked for once more, then left', async () => {
    const calls = pretend(c => ({ json: { bios: c.ids.filter(id => id !== 'bo').map(id => bioOf(id)), views: c.views.filter(v => v[1] !== 'cy').map(v => viewOf(v)) } }))
    const done = await study(playOf([['Bo', 'Ash', 'Cy']])).run
    expect(calls.map(c => c.ids.join() || c.views.map(v => v[1]).join())).toEqual([expect.stringContaining('bo'), 'bo', expect.stringContaining('cy'), 'cy'])
    expect(withoutStudy(done)).toEqual({ bios: 1, views: 1 })
  })
  test('an answer that is cut short is asked for in halves; one that is garbled, again', async () => {
    const calls = pretend((c, n) => (n === 1 ? { stop: 'max_tokens' } : c.ids.length === 1 && n === 3 ? { stop: 'schema_enforcement_failed' } : honest(c)))
    const done = await study(playOf([['Bo', 'Ash', 'Cy']])).run
    expect(calls.map(c => c.ids.length)).toEqual([3, 2, 1, 1, 0])
    expect(withoutStudy(done)).toEqual({ bios: 0, views: 0 })
  })
  test('a script Claude won’t take is not paid for over and over', async () => {
    const calls = pretend(() => ({ stop: 'refusal' }))
    const { run, parts } = study(playOf([crowd(12), crowd(12)], 20))
    await expect(run).rejects.toMatchObject({ code: 'refused' })
    expect(calls).toHaveLength(3)
    expect(parts).toEqual([])
  })
})

test('the price follows the work left', async () => {
  const play = playOf([['Bo', 'Ash'], ['Ash', 'Cy'], ['Cy', 'Bo']], 100)
  const all = estimateStudy(play)
  expect(all).toBeGreaterThan(0.1)
  expect(all).toBeLessThan(1)
  const bios = withStudy(play, { bios: Object.fromEntries(play.characters.map(c => [c.id, { background: 'x', wants: 'x', others: [] }])) })
  expect(estimateStudy(bios)).toBeLessThan(all)
  expect(estimateStudy(bios, { again: true })).toBe(all)
  pretend(honest)
  expect(estimateStudy(await study(play).run)).toBe(0)
})
