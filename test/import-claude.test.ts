import { afterEach, describe, expect, test, vi } from 'vitest'
import { type ReadProgress, type SavedRead, chunkRequest, estimateCost, fixPages, readScript, readSections, surveyPages } from '../src/importer/claude'
import { renderText } from '../src/importer/prompts'
import type { RawItem } from '../src/importer/assemble'
import { type Row, char, lines, makePdf, outline } from './import-helpers'

type Body = { model: string; stream: boolean; max_tokens: number; fallbacks: unknown; thinking: unknown; system: string; output_config: { effort: string; format: { type: string; schema: { properties: Record<string, unknown> } } }; messages: { content: { type: string; text?: string; source?: { data: string } }[] }[] }
type Kind = 'survey' | 'chunk' | 'sections'
type Call = { kind: Kind; body: Body; headers: Headers; from: number; to: number; prompt: string }
type Answer = { json?: unknown; stop?: string; status?: number; error?: { type: string; message: string }; network?: boolean }

/** A pretend api.anthropic.com. `answer` sees each request and decides what comes back. */
function pretend(answer: (c: Call, n: number) => Answer | Promise<Answer>) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (url: string | URL | Request, init: RequestInit) => {
    expect(String(url)).toContain('https://api.anthropic.com/v1/messages')
    const body = JSON.parse(init.body as string) as Body
    const props = Object.keys(body.output_config.format.schema.properties)
    const prompt = body.messages[0].content.at(-1)!.text!
    const m = /Transcribe pages? (\d+)(?: to (\d+))?/.exec(prompt)
    const call: Call = { kind: props.includes('narrator') ? 'survey' : props.includes('continues') ? 'chunk' : 'sections', body, headers: new Headers(init.headers), from: Number(m?.[1]), to: Number(m?.[2] ?? m?.[1]), prompt }
    calls.push(call)
    const a = await answer(call, calls.length)
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    if (a.network) throw new TypeError('fetch failed')
    if (a.status) return new Response(JSON.stringify({ type: 'error', error: a.error }), { status: a.status, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' } })
    const text = a.json === undefined ? '' : JSON.stringify(a.json)
    const events = [
      { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      ...(text.match(/[\s\S]{1,200}/g) ?? []).map(t => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: t } })),
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: a.stop ?? 'end_turn', stop_sequence: null }, usage: { output_tokens: 500 } },
      { type: 'message_stop' },
    ]
    return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
  })
  return calls
}
afterEach(() => vi.unstubAllGlobals())

const NOUNS = 'anchor barrel candle door engine feather gate hammer island jacket kettle ladder mirror needle orchard pillow quarry ribbon saddle table umbrella violin window yard zipper basket curtain drawer'.split(' ')
const speech = (page: number, k: number) => `Page ${page} says the ${NOUNS[page - 1]} is ${['mine', 'yours', 'nobody’s'][k]}, whatever they told you.`
const LAST = 27
/** Page 1 is a title page; pages 2 to 27 have three speeches each, the last running on to the next page. */
const script = () => makePdf(Array.from({ length: LAST }, (_, i): Row[] => {
  const p = i + 1
  if (p === 1) return [{ x: 100, t: 'THE LOST PROPERTY OFFICE' }, { x: 100, t: 'by Ann Vole' }]
  return [
    ...(p === 2 ? [{ x: 160, t: 'ACT ONE' }] : []), ...(p === 15 ? [{ x: 160, t: 'ACT TWO' }] : []),
    ...(p > 2 && p !== 15 ? [{ x: 90, t: `and that is that for ${NOUNS[p - 2]}s.` }] : []),
    ...[0, 1, 2].flatMap((k): Row[] => [{ x: 50, t: k % 2 ? 'BO' : 'MISS ASH', up: 4 }, { x: 90, t: speech(p, k) }]),
    { x: 90, t: `I told the ${NOUNS[i]} man` },
  ]
}))
const survey = {
  kind: 'script', title: 'The Lost Property Office', author: 'Ann Vole', first_page: 2, last_page: LAST, conventions: 'Names in capitals above the speech.',
  characters: [
    { name: 'Miss Ash', aliases: ['MISS ASH', 'ASH'], description: 'Runs the office.', gender: 'female', age: 'old', accent: 'Scottish', traits: ['dry', 'brisk'], evidence: '“Miss”' },
    { name: 'Bo', aliases: ['BO'], description: 'Has lost something.', gender: 'neutral', age: 'young', accent: null, traits: ['anxious'], evidence: 'short, unfinished sentences' },
  ],
  narrator: { gender: 'neutral', age: 'middle', accent: 'British', traits: ['even'], evidence: 'plain directions' },
}
const spoken = (page: number, who: string, text: string) => ({ kind: 'line', page, speakers: [who], parts: [{ is: 'spoken', text }], unsure: null })
const chunk = (from: number, to: number) => {
  const items: unknown[] = []
  let open = from > 2 && from !== 15
  if (open) items.push(spoken(from, 'Miss Ash', `and that is that for ${NOUNS[from - 2]}s.`))
  const continues = open
  for (let p = from; p <= to; p++) {
    if (p === 2 || p === 15) items.push({ kind: 'act', page: p, text: p === 2 ? 'Act One' : 'Act Two' })
    for (const k of [0, 1]) items.push(spoken(p, k ? 'Bo' : 'Miss Ash', speech(p, k)))
    const rest = p < to && p + 1 !== 15 ? ` and that is that for ${NOUNS[p - 1]}s.` : ''
    items.push(spoken(p, 'Miss Ash', `${speech(p, 2)} I told the ${NOUNS[p - 1]} man${rest}`))
    open = !rest
  }
  return { continues, items }
}
const sections = { sections: [{ start: 1, title: 'Miss Ash guards the anchor', summary: 'She will not give it up.' }, { start: 20, title: 'Bo wants the engine', summary: 'Bo asks again.' }, { start: 41, title: 'The office reopens', summary: 'A new day.' }] }
const honest = (c: Call): Answer => ({ json: c.kind === 'survey' ? survey : c.kind === 'chunk' ? chunk(c.from, c.to) : sections })

const read = async (over: Partial<Parameters<typeof readScript>[1]> = {}, bytes?: Uint8Array) => {
  const saves: SavedRead[] = [], progress: ReadProgress[] = []
  const run = readScript({ name: 'lost.pdf', bytes: bytes ?? await script() }, { apiKey: 'sk-test', onChunk: s => saves.push(s), onProgress: p => progress.push(p), ...over })
  return { run, saves, progress }
}

describe('reading a whole script', () => {
  test('survey, parts, sections, then a play that matches the page', async () => {
    const calls = pretend(honest)
    const { run, saves, progress } = await read()
    const { play, warnings } = await run
    expect(calls.map(c => c.kind)).toEqual(['survey', 'chunk', 'chunk', 'chunk', 'sections'])
    expect(calls.filter(c => c.kind === 'chunk').map(c => [c.from, c.to])).toEqual([[2, 10], [11, 19], [20, 27]])
    expect(warnings).toEqual([])
    expect(lines(play)).toHaveLength((LAST - 1) * 3)
    expect(lines(play).filter(l => l.flag)).toEqual([])
    // The speech that crosses from the first part into the second is whole.
    expect(outline(play).find(t => t.includes('for jackets'))).toBe('miss-ash: Page 10 says the jacket is nobody’s, whatever they told you. I told the jacket man and that is that for jackets.')
    expect(play).toMatchObject({ title: 'The Lost Property Office', author: 'Ann Vole', source: { readBy: 'claude', file: 'lost.pdf' }, narrator: { brief: { accent: 'British' } } })
    expect(char(play, 'miss-ash')).toMatchObject({ name: 'Miss Ash', description: 'Runs the office.', brief: { gender: 'female', age: 'old', accent: 'Scottish' } })
    expect(char(play, 'bo').brief).not.toHaveProperty('accent')
    expect(play.scenes.map(s => [s.act, s.title, s.proposed])).toEqual([['Act One', 'Miss Ash guards the anchor', undefined], ['Act One', 'Bo wants the engine', true], ['Act Two', 'The office reopens', undefined]])
    expect(saves).toHaveLength(5)
    expect(progress.at(-1)).toMatchObject({ stage: 'done', fraction: 1, done: 3, total: 3 })
    expect(progress.at(-1)!.spent).toBeCloseTo(5 * (1000 * 4e-6 + 500 * 20e-6), 6)
    const fractions = progress.map(p => p.fraction)
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b))
  })

  test('requests say what the API needs', async () => {
    const calls = pretend(honest)
    await (await read()).run
    for (const c of calls) {
      expect(c.body).toMatchObject({ model: 'claude-opus-5-6', stream: true, fallbacks: 'default', thinking: { type: 'adaptive' }, output_config: { format: { type: 'json_schema' } } })
      expect(c.body.output_config.effort).toMatch(/^(medium|high)$/)
      expect(c.body).not.toHaveProperty('temperature')
      expect(c.body).not.toHaveProperty('betas')
      expect(c.headers.get('anthropic-beta')).toBe('server-side-fallback-2026-07-01')
      expect(c.headers.get('authorization')).toBe('Bearer sk-test')
      expect(c.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true')
    }
    // Text costs far less than page images, so the survey reads the text where there is some.
    expect(calls[0].body.messages[0].content[0].type).toBe('text')
    const part = calls[2]
    expect(part.body.messages[0].content[0]).toMatchObject({ type: 'document', source: { type: 'base64', media_type: 'application/pdf' } })
    expect(part.prompt).toContain('Its first page is file page 10')
    expect(part.prompt).toContain('Miss Ash (printed as MISS ASH, ASH)')
  })

  test('schemas stay inside what structured outputs accept', () => {
    const calls: unknown[] = []
    const visit = (s: unknown) => {
      if (Array.isArray(s)) return s.forEach(visit)
      if (typeof s !== 'object' || !s) return
      const o = s as Record<string, unknown>
      if (o.type === 'object') {
        expect(o.additionalProperties).toBe(false)
        expect(o.required).toEqual(Object.keys(o.properties as object))
        Object.values(o.properties as object).forEach(visit)
        return
      }
      for (const k of Object.keys(o)) expect(['type', 'items', 'enum', 'const', 'anyOf', 'description']).toContain(k)
      visit(o.items); visit(o.anyOf)
      calls.push(o)
    }
    const r = chunkRequest({ from: 1, to: 2, context: 0, scanned: false, conventions: '', characters: [], attachment: { lines: [] } })
    visit((r.output_config!.format as { schema: unknown }).schema)
    expect(calls.length).toBeGreaterThan(5)
  })

  test('pasted text goes as text, and gets no invented page numbers', async () => {
    const calls = pretend(c => c.kind === 'survey' ? { json: { ...survey, first_page: 1, last_page: 1 } }
      : c.kind === 'chunk' ? { json: { continues: false, items: [spoken(1, 'Bo', 'Is this yours?'), spoken(1, 'Miss Ash', 'It is now.')] } }
      : { json: { sections: [{ start: 0, title: 'A swap', summary: 'They trade.' }] } })
    const { play, warnings } = await readScript({ text: 'BO: Is this yours?\nMISS ASH: It is now.' }, { apiKey: 'k' })
    expect(calls[1].body.messages[0].content[0].text).toContain('BO: Is this yours?')
    expect(lines(play)[0]).not.toHaveProperty('page')
    expect(warnings).toEqual([])
  })
})

describe('when things go wrong', () => {
  test('a dropped connection keeps the parts already paid for, and carrying on buys only the rest', async () => {
    pretend(c => (c.kind === 'chunk' && c.from === 20 ? { status: 529, error: { type: 'overloaded_error', message: 'Overloaded' } } : honest(c)))
    const first = await read()
    await expect(first.run).rejects.toMatchObject({ code: 'busy' })
    const kept = JSON.parse(JSON.stringify(first.saves.at(-1))) as SavedRead
    expect(Object.keys(kept.parts).sort()).toEqual(['11', '2'])
    const calls = pretend(honest)
    const { play } = await (await read({ resume: kept })).run
    expect(calls.map(c => [c.kind, c.from])).toEqual([['chunk', 20], ['sections', NaN]])
    expect(lines(play)).toHaveLength((LAST - 1) * 3)
  })
  test('work saved from another file is not mixed in', async () => {
    const calls = pretend(honest)
    await (await read({ resume: { key: 'other', parts: { 2: { items: [] } }, spent: 3 } })).run
    expect(calls[0].kind).toBe('survey')
  })
  test('an answer that runs out of room is asked for again in halves', async () => {
    const calls = pretend(c => (c.kind === 'chunk' && c.to - c.from > 5 ? { json: { continues: false }, stop: 'max_tokens' } : honest(c)))
    const { play, warnings } = await (await read()).run
    expect(calls.filter(c => c.kind === 'chunk').length).toBe(9)
    expect(lines(play)).toHaveLength((LAST - 1) * 3)
    expect(warnings).toEqual([])
  })
  test('one page Claude declines is read by rule and marked, and the rest is kept', async () => {
    pretend(c => (c.kind === 'chunk' && c.from <= 7 && c.to >= 7 ? { json: { half: 1 }, stop: 'refusal' } : honest(c)))
    const { play, warnings } = await (await read()).run
    expect(warnings[0]).toContain('pages 2–10')
    const marked = lines(play).filter(l => l.flag)
    expect(marked.map(l => l.page)).toEqual([7, 7, 7])
    expect(outline(play).join('\n')).toContain(speech(7, 1))
  })
  test('schema_enforcement_failed is thrown away and asked again', async () => {
    let once = true
    const calls = pretend(c => {
      if (c.kind === 'survey' && once) { once = false; return { json: { kind: 'script' }, stop: 'schema_enforcement_failed' } }
      return honest(c)
    })
    await (await read()).run
    expect(calls.filter(c => c.kind === 'survey')).toHaveLength(2)
  })
  test('no scene suggestions: the play still arrives', async () => {
    pretend(c => (c.kind === 'sections' ? { status: 500, error: { type: 'api_error', message: 'x' } } : honest(c)))
    const { play, warnings } = await (await read()).run
    expect(play.scenes.length).toBeGreaterThan(1)
    expect(warnings.join()).toContain('cut by length')
  })
  test('a passage Claude skipped is reported', async () => {
    pretend(c => {
      if (c.kind !== 'chunk' || c.from !== 11) return honest(c)
      const j = chunk(c.from, c.to)
      return { json: { ...j, items: j.items.filter(i => (i as { page: number }).page !== 13) } }
    })
    const { warnings } = await (await read()).run
    expect(warnings.join()).toMatch(/Page 13: a passage may be missing/)
  })
  test.each([
    ['a wrong key', { status: 401, error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'key'],
    ['no credit', { status: 400, error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'credit'],
    ['a limit', { status: 429, error: { type: 'rate_limit_error', message: 'slow down' } }, 'busy'],
    ['a refusal of the whole script', { stop: 'refusal' }, 'refused'],
    ['the wrong file', { json: { ...survey, kind: 'other' } }, 'not_a_script'],
    ['another bad request', { status: 400, error: { type: 'invalid_request_error', message: 'Something odd' } }, 'failed'],
  ])('%s has its own message', async (_, a, code) => {
    pretend(() => a)
    await expect((await read()).run).rejects.toMatchObject({ name: 'ScriptError', code })
  })
  test('no key at all never reaches the network', async () => {
    const calls = pretend(honest)
    await expect((await read({ apiKey: ' ' })).run).rejects.toMatchObject({ code: 'key' })
    expect(calls).toHaveLength(0)
  })
  test('stopping stops', async () => {
    const stop = new AbortController()
    const calls = pretend(c => { if (c.kind === 'chunk') stop.abort(); return honest(c) })
    const r = await read({ signal: stop.signal })
    await expect(r.run).rejects.toMatchObject({ code: 'cancelled' })
    expect(calls.filter(c => c.kind === 'sections')).toHaveLength(0)
    expect(r.saves.at(-1)!.survey?.title).toBe('The Lost Property Office')
  })
})

describe('small parts', () => {
  test('page numbers counted from the attachment are put right', () => {
    const items = [1, 2, 3].map((page): RawItem => ({ kind: 'dir', text: 'x', page }))
    expect(fixPages(items, 20, 28, 1).map(i => i.page)).toEqual([19, 20, 21])
    expect(fixPages(items, 1, 9, 0)).toBe(items)
    expect(fixPages(items.map(i => ({ ...i, page: 300 })), 20, 28, 1).map(i => i.page)).toEqual([undefined, undefined, undefined])
  })
  test('sections always cover every act from its first line', () => {
    const line = (t: string): RawItem => ({ kind: 'line', speakers: ['A'], segs: [{ k: 'say', t }] })
    const items: RawItem[] = [{ kind: 'act', text: 'One' }, line('a'), line('b'), { kind: 'act', text: 'Two' }, line('c'), line('d')]
    expect(readSections({ sections: [{ start: 2, title: 'Late.', summary: '' }, { start: 3, title: 'On the heading', summary: '' }, { start: 99, title: 'Beyond', summary: '' }] }, items).map(s => [s.start, s.title]))
      .toEqual([[1, 'Late'], [4, 'On the heading']])
  })
  test('a long scan is sampled from front to back', () => {
    const p = surveyPages(136)
    expect(p.length).toBeLessThanOrEqual(40)
    expect(p.slice(0, 18)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1))
    expect(p.at(-1)).toBe(136)
    expect(Math.max(...p.slice(1).map((n, i) => n - p[i]))).toBeLessThan(9)
    expect(surveyPages(12)).toHaveLength(12)
  })
  test('layout survives as text', () => {
    expect(renderText([
      { text: 'IDA', page: 3, x: 50, gap: true }, { text: 'Hello.', page: 3, x: 92, gap: false }, { text: 'She waits.', page: 3, x: 116, gap: true, italic: true }, { text: 'Well?', page: 4, x: 92, gap: true },
    ])).toBe('[[page 3]]\nIDA\n       Hello.\n\n           _She waits._\n\n[[page 4]]\nWell?')
  })
  test('the price is in a sensible range', () => {
    const full = estimateCost({ pages: 120 })
    expect(full).toBeGreaterThan(1.5)
    expect(full).toBeLessThan(6)
    expect(estimateCost({ chars: 110_000 })).toBeLessThan(full)
  })
})
