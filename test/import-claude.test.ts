import { afterEach, describe, expect, test, vi } from 'vitest'
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib'
import type { LineItem } from '../src/core/types'
import { type ReadProgress, type SavedRead, chunkRequest, estimateCost, fixPages, readScript, readSections, readSheets, surveyPages, surveyRequest } from '../src/importer/claude'
import { type DirectProgress, type Notes, actingFits, directPlay, estimateDirecting, withNotes, withoutNotes } from '../src/importer/direct'
import { extractPages } from '../src/importer/files'
import { notesRequest, renderText } from '../src/importer/prompts'
import { type RawItem, assemble } from '../src/importer/assemble'
import { type Row, char, lines, makePdf, outline } from './import-helpers'

type Body = { model: string; stream: boolean; max_tokens: number; fallbacks: unknown; thinking: unknown; system: string; output_config: { effort: string; format: { type: string; schema: { properties: Record<string, unknown> } } }; messages: { content: { type: string; text?: string; source?: { data: string } }[] }[] }
type Kind = 'survey' | 'chunk' | 'sections' | 'notes'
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
    const call: Call = { kind: props.includes('narrator') ? 'survey' : props.includes('continues') ? 'chunk' : props.includes('notes') ? 'notes' : 'sections', body, headers: new Headers(init.headers), from: Number(m?.[1]), to: Number(m?.[2] ?? m?.[1]), prompt }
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
  kind: 'script', turn: 0, two_up: false, fold: 50, title: 'The Lost Property Office', author: 'Ann Vole', first_page: 2, last_page: LAST, conventions: 'Names in capitals above the speech.',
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
/** Gives every line it is shown the same note. */
const rowsOf = (c: Call) => [.../<script>\n([\s\S]*)\n<\/script>/.exec(c.body.messages[0].content[0].text!)![1].matchAll(/^\[(\w+)\] [^:]+: (.*)$/gm)].map(m => ({ id: m[1], text: m[2] }))
const noted = (c: Call) => ({ notes: rowsOf(c).map(r => ({ id: r.id, acting: `[briskly] ${r.text}` })) })
const honest = (c: Call): Answer => ({ json: c.kind === 'survey' ? survey : c.kind === 'chunk' ? chunk(c.from, c.to) : c.kind === 'notes' ? noted(c) : sections })

const read = async (over: Partial<Parameters<typeof readScript>[1]> = {}, bytes?: Uint8Array) => {
  const saves: SavedRead[] = [], progress: ReadProgress[] = []
  const run = readScript({ name: 'lost.pdf', bytes: bytes ?? await script() }, { apiKey: 'sk-test', onChunk: s => saves.push(s), onProgress: p => progress.push(p), acting: false, ...over })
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
    for (const r of [
      chunkRequest({ from: 1, to: 2, context: 0, scanned: false, conventions: '', characters: [], attachment: { lines: [] } }),
      surveyRequest({ name: 'x', pages: 2, paged: true, scanned: true, attachment: { pdf: '', pages: [1, 2] } }),
      notesRequest({ title: 'x', cast: [], scenes: [], before: [], rows: [] }),
    ]) visit((r.output_config!.format as { schema: unknown }).schema)
    expect(calls.length).toBeGreaterThan(5)
  })

  test('pasted text goes as text, and gets no invented page numbers', async () => {
    const calls = pretend(c => c.kind === 'survey' ? { json: { ...survey, first_page: 1, last_page: 1 } }
      : c.kind === 'chunk' ? { json: { continues: false, items: [spoken(1, 'Bo', 'Is this yours?'), spoken(1, 'Miss Ash', 'It is now.')] } }
      : { json: { sections: [{ start: 0, title: 'A swap', summary: 'They trade.' }] } })
    const { play, warnings } = await readScript({ text: 'BO: Is this yours?\nMISS ASH: It is now.' }, { apiKey: 'k', acting: false })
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
    expect(full).toBeGreaterThan(4)
    expect(full).toBeLessThan(9)
    expect(estimateCost({ pages: 120, acting: false })).toBeLessThan(full * 0.7)
    expect(estimateCost({ pages: 60, twoUp: true })).toBe(full)
    expect(estimateCost({ chars: 110_000 })).toBeLessThan(full)
  })
})

// ---------- sheets ----------

/** A sheet of paper as the copier left it: words placed upright, then the whole sheet turned `turn` anticlockwise. */
async function sheetPdf(sheets: { t: string; x: number }[][], o: { turn?: number; rotate?: number; offset?: number } = {}) {
  const flat = await PDFDocument.create(), font = await flat.embedFont(StandardFonts.TimesRoman)
  for (const words of sheets) {
    const page = flat.addPage([800, 600])
    for (const w of words) page.drawText(w.t, { x: w.x, y: 300, size: 12, font })
  }
  const by = o.turn ?? 0, off = o.offset ?? 0
  const out = await PDFDocument.create()
  for (const p of await out.embedPdf(await flat.save(), sheets.map((_, i) => i))) {
    const [W, H] = by % 180 ? [600, 800] : [800, 600]
    const page = out.addPage([W + off * 2, H + off * 2])
    if (off) { page.setMediaBox(-off, -off, W + off * 2, H + off * 2); page.setCropBox(0, 0, W, H) }
    page.drawPage(p, { rotate: degrees(by), x: by === 90 ? W : by === 180 ? W : 0, y: by === 180 ? H : by === 270 ? H : 0 })
    if (o.rotate) page.setRotation(degrees(o.rotate))
  }
  return out.save()
}
/** Words on each page that fall inside its edges and read left to right. */
async function readable(bytes: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const out: string[][] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), v = page.getViewport({ scale: 1 })
    const items = (await page.getTextContent()).items.filter(i => 'str' in i && i.str.trim()) as { str: string; transform: number[]; width: number }[]
    out.push(items.filter(i => {
      const [x, y] = v.convertToViewportPoint(i.transform[4], i.transform[5])
      const [right, down] = v.convertToViewportPoint(i.transform[4] + i.transform[0], i.transform[5] + i.transform[1])
      expect(right - x).toBeCloseTo(12, 3); expect(down - y).toBeCloseTo(0, 3)
      return x >= 0 && x + i.width <= v.width && y >= 0 && y <= v.height
    }).map(i => i.str))
  }
  return out
}

describe('sheets that are turned, or hold two pages', () => {
  const words = [[{ t: 'Left one', x: 100 }, { t: 'Right one', x: 600 }, { t: 'fold', x: 390 }], [{ t: 'Left two', x: 100 }, { t: 'Right two', x: 600 }]]
  test.each([[90, 0, 0], [180, 0, 0], [270, 0, 0], [0, 0, 0], [90, 0, 25], [90, 90, 0], [180, 270, 30]])('turned %i, with /Rotate %i and a margin of %i outside the crop', async (turn, rotate, offset) => {
    const pdf = await sheetPdf(words, { turn, rotate, offset })
    // What still has to be done once the viewer has obeyed /Rotate.
    const left = ((turn - rotate + 360) % 360) as 0 | 90 | 180 | 270
    const halves = await extractPages(pdf, [1, 2], { turn: left, twoUp: true, fold: 0.5 })
    expect(await readable(halves)).toEqual([['Left one', 'fold'], ['Right one', 'fold'], ['Left two'], ['Right two']])
    expect((await PDFDocument.load(halves)).getPage(0).getSize()).toEqual({ width: expect.closeTo(440, 6), height: 600 })
    expect(await readable(await extractPages(pdf, [2], { turn: left, twoUp: false, fold: 0.5 }))).toEqual([['Left two', 'Right two']])
  })
  test('the cut follows the fold, and an empty sheet keeps its place', async () => {
    const doc = await PDFDocument.load(await sheetPdf([[{ t: 'Late words', x: 400 }]]))
    doc.insertPage(0, [800, 600])
    const pdf = await doc.save()
    expect(await readable(await extractPages(pdf, [1, 2], { turn: 0, twoUp: true, fold: 0.6 }))).toEqual([[], [], ['Late words'], []])
  })
  test('nonsense from the survey means leave the pages alone', () => {
    expect(readSheets({ turn: 45, two_up: 'yes', fold: 'x' })).toBeUndefined()
    expect(readSheets({})).toBeUndefined()
    expect(readSheets({ turn: 90, two_up: true, fold: 3 })).toEqual({ turn: 90, twoUp: true, fold: 0.5 })
    expect(readSheets({ turn: 0, two_up: true, fold: 58 })).toEqual({ turn: 0, twoUp: true, fold: 0.58 })
  })
  test('a scan of open books is read in pairs, with sheet numbers for pages', async () => {
    // One word a sheet is too little to count as a text layer.
    const pdf = await sheetPdf(Array.from({ length: 12 }, (_, i) => [{ t: `L${i + 1}`, x: 100 }, { t: `R${i + 1}`, x: 600 }]), { turn: 90 })
    const calls = pretend(c => c.kind === 'survey' ? { json: { ...survey, turn: 90, two_up: true, fold: 50, first_page: 2, last_page: 12 } }
      : c.kind === 'chunk' ? { json: { continues: false, items: Array.from({ length: c.to - c.from + 1 }, (_, i) => spoken(c.from + i, 'Bo', `Sheet ${c.from + i} has a line on it.`)) } }
      : honest(c))
    const { play } = await (await read({}, pdf)).run
    const chunks = calls.filter(c => c.kind === 'chunk').sort((a, b) => a.from - b.from)
    expect(calls[0].prompt).toContain('If their tops point to the left edge of the page, it needs 90 degrees clockwise')
    expect(chunks.map(c => [c.from, c.to])).toEqual([[2, 6], [7, 12]])
    expect(chunks[1].prompt).toContain('the first two are the left and right halves of file page 6')
    const cut = Uint8Array.from(atob(chunks[1].body.messages[0].content[0].source!.data), x => x.charCodeAt(0))
    expect((await readable(cut)).flat()).toEqual([6, 7, 8, 9, 10, 11, 12].flatMap(n => [`L${n}`, `R${n}`]))
    expect(lines(play).map(l => l.page)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  })
  test('with a text layer the pages go as they are', async () => {
    const calls = pretend(c => (c.kind === 'survey' ? { json: { ...survey, turn: 90, two_up: true } } : honest(c)))
    const { run, saves } = await read()
    await run
    expect(saves[0].survey).not.toHaveProperty('sheets')
    expect(calls.filter(c => c.kind === 'chunk')).toHaveLength(3)
  })
  test('pages numbered by the half are put right', () => {
    const items = Array.from({ length: 10 }, (_, i): RawItem => ({ kind: 'dir', text: 'x', page: i + 3 }))
    expect(fixPages(items, 21, 25, 1, true).map(i => i.page)).toEqual([21, 21, 22, 22, 23, 23, 24, 24, 25, 25])
  })
})

describe('doubling', () => {
  const brief = { gender: 'neutral', age: 'middle', traits: ['dry'] } as const
  const line = (who: string): RawItem => ({ kind: 'line', speakers: [who], segs: [{ k: 'say', t: 'Here.' }] })
  const tracks = (cast: { name: string; playedBy?: string; aliases?: string[] }[], speak: string[]) =>
    assemble({ title: 'x', cast: cast.map(c => ({ ...c, brief: { ...brief, traits: ['dry'] } })), items: speak.map(line) }).play.characters.map(c => [c.name, c.track])
  test('the player and all their parts share a track', () => {
    expect(tracks([{ name: 'Player Two' }, { name: 'Nell', playedBy: 'PLAYER TWO', aliases: ['NELL', 'PLAYER TWO'] }, { name: 'The Judge', playedBy: 'Player Two' }, { name: 'Ida', playedBy: 'Player One' }],
      ['PLAYER TWO', 'NELL', 'THE JUDGE', 'IDA'])).toEqual([['Player Two', 'Player Two'], ['Nell', 'Player Two'], ['The Judge', 'Player Two'], ['Ida', undefined]])
  })
  test('only people who speak count', () => {
    expect(tracks([{ name: 'Nell', playedBy: 'Player Two' }, { name: 'A Dog', playedBy: 'Player Two' }], ['NELL'])).toEqual([['Nell', undefined]])
  })
  test('the survey carries it through', async () => {
    pretend(c => (c.kind === 'survey' ? { json: { ...survey, characters: survey.characters.map(x => ({ ...x, played_by: 'WOMAN 1' })) } } : honest(c)))
    expect((await (await read()).run).play.characters.map(c => c.track)).toEqual(['Woman 1', 'Woman 1'])
  })
})

// ---------- acting notes ----------

describe('acting notes', () => {
  const say = (t: string, more: Partial<LineItem> = {}): LineItem => ({ id: 'i1', kind: 'line', who: ['bo'], segs: [{ k: 'say', t }], ...more })
  test('the words have to be the line’s own', () => {
    const l = say('Wait—I’m not… no. We’re late!')
    for (const ok of ['[flat] Wait — I\'m NOT, no. [short pause] We’re late', 'wait I’m not no we’re late', '[a, b] Wait... I’m not no… [sighs] We’re late.']) expect(actingFits(l, ok), ok).toBe(true)
    for (const no of ['[flat] Wait, I’m not. We’re late!', 'Wait I am not no we’re late', 'Wait I’m not no were late', '[flat Wait I’m not no we’re late', '(flat) Wait I’m not no we’re late', 'Wait I’m not no we’re late now', '', '[sighs]']) expect(actingFits(l, no), no).toBe(false)
    expect(actingFits({ ...l, segs: [{ k: 'dir', t: '(Nods.)' }] }, '[nods]')).toBe(false)
    expect(actingFits({ ...l, segs: [{ k: 'say', t: 'One.' }, { k: 'dir', t: '(Turning)' }, { k: 'say', t: 'Two.' }] }, '[low] One. [warmer] Two.')).toBe(true)
  })

  /** `sizes` lines to a scene. */
  const playOf = (...sizes: number[]) => {
    let n = 0
    const { play } = assemble({
      title: 'Stairs', cast: [{ name: 'Bo', description: 'Lives upstairs.', brief: { gender: 'male', age: 'old', accent: 'Welsh', traits: ['gruff'] } }, { name: 'Ash', brief: { gender: 'female', age: 'young', traits: [] } }],
      items: sizes.flatMap((size, s): RawItem[] => [{ kind: 'scene', text: `Scene ${s + 1}` }, { kind: 'dir', text: `Lights up on ${NOUNS[s]}.` },
        ...Array.from({ length: size }, (_, k): RawItem => ({ kind: 'line', speakers: [k % 2 ? 'ASH' : 'BO'], segs: [{ k: 'say', t: `This is line ${++n}, about the ${NOUNS[n % 28]}.` }] }))]),
    })
    return play
  }
  const direct = (play: Parameters<typeof directPlay>[0], over: Partial<Parameters<typeof directPlay>[1]> = {}) => {
    const parts: Notes[] = [], progress: DirectProgress[] = []
    return { parts, progress, run: directPlay(play, { apiKey: 'k', onPart: n => parts.push(n), onProgress: p => progress.push(p), ...over }) }
  }

  test('neighbouring scenes share a request, a long one is cut, and each sees what came before', async () => {
    const calls = pretend(honest)
    const { run, progress, parts } = direct(playOf(30, 40, 20, 10, 250))
    const play = await run
    expect(calls.map(c => rowsOf(c).length).sort((a, b) => b - a)).toEqual([125, 125, 90, 10])
    expect(lines(play).every(l => l.acting === `[briskly] ${l.segs[0].t}`)).toBe(true)
    expect(parts).toHaveLength(4)
    expect(progress.at(-1)).toMatchObject({ fraction: 1, done: 4, total: 4, rejected: 0 })
    expect(progress.at(-1)!.spent).toBeCloseTo(4 * 0.014, 6)
    const first = calls.find(c => rowsOf(c).length === 90)!.body.messages[0].content[0].text!
    expect(first).toContain('- Bo: male, old, Welsh, gruff. Lives upstairs.')
    expect(first).toContain('5. Scene 5')
    expect(first).toContain('(Lights up on anchor.)')
    expect(first).not.toContain('<just_before>')
    expect(calls.find(c => rowsOf(c).length === 10)!.body.messages[0].content[0].text).toMatch(/<just_before>\n(\[\w+\] .+\n){6}<\/just_before>/)
    expect(calls[0].body.system).toContain('You direct the voices')
  })
  test('wrong words are dropped, clean lines are settled, and neither is paid for again', async () => {
    const play = playOf(4)
    const [a, b, c, d] = lines(play).map(l => l.id)
    pretend(x => ({ json: { notes: [{ id: a, acting: '[wry] This is line 1, about the barrel.' }, { id: `[${b}]`, acting: '[wry] This was line 2.' }, { id: 'zz', acting: 'x' }, { id: d, acting: rowsOf(x)[3].text }] } }))
    const { run, progress } = direct(play)
    const done = await run
    expect(lines(done).map(l => l.acting)).toEqual(['[wry] This is line 1, about the barrel.', ...lines(play).slice(1).map(l => l.segs[0].t)])
    expect(progress.at(-1)!.rejected).toBe(1)
    expect(withoutNotes(done)).toBe(0)
    const calls = pretend(honest)
    expect(await direct(done).run).toBe(done)
    expect(calls).toHaveLength(0)
    // Editing a line makes its note stale, so that one is asked for again.
    const edited = structuredClone(done)
    lines(edited)[2].segs = [{ k: 'say', t: 'New words.' }]
    expect(lines(await direct(edited).run).map(l => l.acting)[2]).toBe('[briskly] New words.')
    expect(calls[0].prompt).toContain(`no others: ${c}.`)
  })
  test('one line can be asked for again, and hears what it was', async () => {
    const play = withNotes(playOf(4, 4), { i2: '[wry] This is line 1, about the barrel.' })
    expect(lines(play)[0].acting).toContain('[wry]')
    const calls = pretend(honest)
    const done = await direct(play, { only: ['i2'], again: true }).run
    expect(calls).toHaveLength(1)
    expect(calls[0].prompt).toContain('[i2] [wry] This is line 1')
    expect(rowsOf(calls[0])).toHaveLength(4)
    expect(lines(done).filter(l => l.acting)).toHaveLength(1)
    expect(lines(done)[0].acting).toMatch(/^\[briskly\]/)
  })
  test('cut and silent lines are left out', async () => {
    const play = playOf(4)
    lines(play)[0].cut = true
    lines(play)[1].segs = [{ k: 'dir', t: '(…)' }]
    const calls = pretend(honest)
    const done = await direct(play).run
    expect(calls[0].body.messages[0].content[0].text).not.toContain('line 1,')
    expect(lines(done).map(l => !!l.acting)).toEqual([false, false, true, true])
  })
  test('a request that can’t be answered is tried in smaller pieces, then left plain', async () => {
    const calls = pretend(c => (c.body.messages[0].content[0].text!.split('<script>')[1].includes('line 3,') ? { stop: 'refusal' } : honest(c)))
    const done = await direct(playOf(60, 40)).run
    expect(calls.map(c => rowsOf(c).length)).toEqual([100, 60, 30, 15, 15, 30, 40].filter(Boolean))
    expect(withoutNotes(done)).toBe(15)
  })
  test('a failure throws, with the finished parts already handed over', async () => {
    let n = 0
    pretend(c => (++n === 3 ? { status: 400, error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } } : honest(c)))
    const { run, parts } = direct(playOf(100, 100, 100, 100, 100))
    await expect(run).rejects.toMatchObject({ code: 'credit' })
    expect(parts).toHaveLength(2)
  })
  test('the price follows the work left', () => {
    const play = playOf(100, 100, 100)
    const all = estimateDirecting(play)
    expect(all).toBeGreaterThan(0.2)
    expect(all).toBeLessThan(1.5)
    expect(estimateDirecting(play, { only: ['i2'] })).toBeLessThan(all / 3)
    expect(estimateDirecting(withNotes(play, Object.fromEntries(lines(play).map(l => [l.id, l.segs[0].t]))))).toBe(0)
  })

  test('reading a script ends with them', async () => {
    const calls = pretend(honest)
    const { run, progress, saves } = await read({ acting: true })
    const { play, warnings } = await run
    expect(warnings).toEqual([])
    expect(calls.map(c => c.kind)).toEqual(['survey', 'chunk', 'chunk', 'chunk', 'sections', 'notes'])
    expect(withoutNotes(play)).toBe(0)
    expect(progress.filter(p => p.stage === 'acting').at(-1)).toMatchObject({ message: 'Giving the cast their notes', done: 1, total: 1 })
    expect(progress.at(-1)!.spent).toBeCloseTo(6 * 0.014, 6)
    const fractions = progress.map(p => p.fraction)
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b))
    // Carrying on from the last save buys nothing twice.
    const more = pretend(honest)
    const again = await (await read({ acting: true, resume: saves.at(-1) })).run
    expect(more).toHaveLength(0)
    expect(lines(again.play).map(l => l.acting)).toEqual(lines(play).map(l => l.acting))
  })
  test('without them the reading still arrives, with a warning', async () => {
    pretend(c => (c.kind === 'notes' ? { status: 529, error: { type: 'overloaded_error', message: 'Overloaded' } } : honest(c)))
    const { play, warnings } = await (await read({ acting: true })).run
    expect(lines(play)).toHaveLength((LAST - 1) * 3)
    expect(warnings).toEqual([expect.stringMatching(/^78 lines have no acting notes yet.*Claude is busy/)])
  })
})

test('a short speech that went missing is noticed', async () => {
  pretend(c => {
    const j = c.kind === 'survey' ? { ...survey, first_page: 1, last_page: 1 } : c.kind === 'chunk' ? { continues: false, items: [spoken(1, 'Bo', 'Did you take the umbrella?'), spoken(1, 'Bo', 'I only asked.')] } : { sections: [{ start: 0, title: 'A swap', summary: 'x' }] }
    return { json: j }
  })
  const { warnings } = await readScript({ text: 'BO: Did you take the umbrella?\nMISS ASH: No.\nBO: I only asked.' }, { apiKey: 'k', acting: false })
  expect(warnings).toEqual(['A passage may be missing: “MISS ASH: No.”.'])
})
