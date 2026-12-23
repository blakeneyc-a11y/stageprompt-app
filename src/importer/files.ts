import { ScriptError } from './errors'

export type SourceKind = 'pdf' | 'docx' | 'text'
/** What people hand over: a file they picked, bytes, or pasted text. */
export type ScriptInput = File | { name: string; bytes: Uint8Array } | { name?: string; text: string }

/** One printed line (PDF, plain text) or one paragraph (Word). */
export type TextLine = {
  text: string
  /** 1-based. Text without real pages is cut into even stretches so it can still be read in parts. */
  page: number
  /** Left edge: points in a PDF, about 6 per leading space in plain text. */
  x: number
  /** Right edge, where it is known. */
  right?: number
  /** Extra white space above this line. */
  gap: boolean
  italic?: boolean
  bold?: boolean
  /** Word paragraph style ("Dialogue") or alignment. */
  style?: string
  /** Opening words set in a different face from the rest, as when **Jack** starts his line in bold. */
  lead?: string
  leadItalic?: boolean
  /** "**Jack** *goes to the door.*": what follows the bold name is slanted and carries on its sentence, so nobody is speaking. */
  acts?: boolean
  /** The words after the name are in italics, as songs often are. */
  sings?: number
  centred?: boolean
  /** Stretches of print with a wide space between them, as when two people speak side by side. */
  cells?: { x: number; t: string }[]
}

export type Source = {
  kind: SourceKind
  name: string
  bytes: Uint8Array
  pages: number
  /** False when `page` numbers are only our own stretches of a text. */
  paged: boolean
  lines: TextLine[]
  /** Pages are pictures. Any text comes from OCR and will have mistakes. */
  scanned: boolean
  /** Enough text to read without looking at the page images. */
  hasText: boolean
  /** The PDF opens but forbids copying, so its pages can't be split out. */
  locked: boolean
}

export const MAX_BYTES = 32 * 1024 * 1024
const LINES_PER_STRETCH = 55
const WIDE = /^([\p{Lu}\d][\p{Lu}\d.'’-]*(?: [\p{Lu}\d.'’-]+)*) {2,}(?=\S)/u

const ascii = (b: Uint8Array, n: number) => String.fromCharCode(...b.subarray(0, n))
const starts = (b: Uint8Array, ...sig: number[]) => sig.every((v, i) => b[i] === v)

export function detectKind(bytes: Uint8Array, name = ''): SourceKind {
  if (!bytes.length) throw new ScriptError('empty', 'That file is empty.')
  // Some PDFs carry a few stray bytes before the header.
  if (ascii(bytes, Math.min(1024, bytes.length)).includes('%PDF-')) return 'pdf'
  if (starts(bytes, 0x50, 0x4b, 3, 4)) {
    // Zip entry names are stored uncompressed, so this needs no unzip.
    if (includesAscii(bytes, 'word/document')) return 'docx'
    if (/\.pages$/i.test(name) || includesAscii(bytes, 'Index/Document.iwa'))
      throw new ScriptError('unsupported', 'That’s a Pages document. In Pages, choose File > Export To > Word or PDF, then add that file.')
    throw new ScriptError('unsupported', 'That file isn’t a script this app can open. Try a PDF, a Word file or plain text.')
  }
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0))
    throw new ScriptError('unsupported', 'That’s an older Word file. Open it, save it as .docx or PDF, then add that file.')
  if (ascii(bytes, 5) === '{\\rtf')
    throw new ScriptError('unsupported', 'That’s an RTF file. Open it, save it as .docx or PDF, then add that file.')
  if (starts(bytes, 0xff, 0xd8, 0xff) || starts(bytes, 0x89, 0x50, 0x4e, 0x47) || ascii(bytes, 12).slice(4, 8) === 'ftyp')
    throw new ScriptError('unsupported', 'That’s a picture. Put the pages together in one PDF, then add that file.')
  if (ascii(bytes, 400).includes('<FinalDraft'))
    throw new ScriptError('unsupported', 'That’s a Final Draft file. In Final Draft, export it as a PDF, then add that file.')
  const utf16 = starts(bytes, 0xff, 0xfe) || starts(bytes, 0xfe, 0xff)
  if (!utf16 && bytes.subarray(0, 4000).includes(0))
    throw new ScriptError('unsupported', 'That file isn’t a script this app can open. Try a PDF, a Word file or plain text.')
  return 'text'
}

function includesAscii(b: Uint8Array, s: string) {
  const first = s.charCodeAt(0)
  outer: for (let i = b.indexOf(first); i >= 0; i = b.indexOf(first, i + 1)) {
    for (let j = 1; j < s.length; j++) if (b[i + j] !== s.charCodeAt(j)) continue outer
    return true
  }
  return false
}

export async function openSource(input: ScriptInput): Promise<Source> {
  if ('text' in input && typeof input.text === 'string')
    return textSource(input.name ?? 'Pasted script', new TextEncoder().encode(input.text), input.text)
  const file = input as File | { name: string; bytes: Uint8Array }
  const size = 'bytes' in file ? (file as { bytes: Uint8Array }).bytes.length : (file as File).size
  if (size > MAX_BYTES)
    throw new ScriptError('too_big', `That file is ${Math.round(size / 1048576)} MB. The limit is 32 MB, so save a smaller copy or split it in two.`)
  const bytes = 'arrayBuffer' in file ? new Uint8Array(await file.arrayBuffer()) : file.bytes
  const kind = detectKind(bytes, file.name)
  if (kind === 'text') return textSource(file.name, bytes, decode(bytes))
  if (kind === 'docx') return docxSource(file.name, bytes)
  return pdfSource(file.name, bytes)
}

function decode(bytes: Uint8Array) {
  if (starts(bytes, 0xff, 0xfe)) return new TextDecoder('utf-16le').decode(bytes)
  if (starts(bytes, 0xfe, 0xff)) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

// ---------- plain text ----------

export function textLines(text: string): TextLine[] {
  const out: TextLine[] = []
  let gap = true, page = 1, onPage = 0
  const paged = text.includes('\f')
  for (const raw of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    let line = raw
    while (line.startsWith('\f')) { line = line.slice(1); page++; onPage = 0; gap = true }
    if (!line.trim()) { gap = true; continue }
    if (!paged && (onPage >= LINES_PER_STRETCH && gap || onPage >= LINES_PER_STRETCH * 1.5)) { page++; onPage = 0 }
    const lead = /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length
    const t = line.trim().replace(/ {3,}/g, '\t').replace(/^([\p{Lu}\d][\p{Lu}\d.'’ -]*[\p{Lu}\d.]) {2,}(?=\S)/u, '$1\t')
    const marked = unmark(t)
    if (!marked.text) { gap = true; continue }
    const cells = [...line.replace(/\t/g, '    ').matchAll(/\S+(?: {1,2}\S+)*/g)].map(m => ({ x: m.index * 6, t: m[0] }))
    out.push({ ...marked, page, x: lead * 6, right: lead * 6 + marked.text.length * 6, gap, ...(cells.length > 1 && { cells }) })
    gap = false
    onPage++
  }
  return out
}

/** Reads the marks of Markdown and Fountain, then takes them out. */
function unmark(raw: string): Pick<TextLine, 'text' | 'italic' | 'bold' | 'lead' | 'style' | 'centred'> {
  if (/^(?:[-*_=]\s*){3,}$/.test(raw)) return { text: '' }
  if (/^@\p{L}/u.test(raw)) return { text: raw.slice(1).trim(), style: 'Character' }
  if (/^>.*<$/.test(raw)) return { ...unmark(raw.slice(1, -1).trim()), centred: true }
  let t = raw.replace(/^>\s+/, '').replace(/^~\s*(?=\p{L})/u, '')
  const heading = /^#{1,6}\s+/.test(t)
  if (heading) t = t.replace(/^#{1,6}\s+/, '').replace(/\s+#+$/, '')
  const strip = (s: string) => s.replace(/(\*{1,3}|_{1,3})(?=\S)(.+?)(?<=\S)\1/g, (all, m: string, inner: string) => (m[0] === '_' && /\w_\w/.test(all) && m.length === 1 && inner.length < 2 ? all : inner))
  const wrapped = (m: string) => t.startsWith(m) && t.endsWith(m) && t.length > m.length * 2 && !t.slice(m.length, -m.length).includes(m)
  const bold = heading || wrapped('**') || wrapped('__')
  const italic = !bold && (wrapped('*') || wrapped('_'))
  const lead = bold ? undefined : /^(\*{1,3}|__?)(?=\S)([^*_]{1,40}?)\1/.exec(t)?.[2]
  return { text: strip(t).trim(), ...(bold && { bold }), ...(italic && { italic }), ...(lead && !italic && { lead: lead.trim() }) }
}

function textSource(name: string, bytes: Uint8Array, text: string): Source {
  const lines = textLines(text)
  if (!lines.length) throw new ScriptError('empty', 'There’s no text in that script.')
  return {
    kind: 'text', name, bytes, lines, pages: lines.at(-1)!.page, paged: text.includes('\f'),
    scanned: false, hasText: true, locked: false,
  }
}

// ---------- Word ----------

type Node = {
  type: string; children?: Node[]; value?: string; isBold?: boolean; isItalic?: boolean; isAllCaps?: boolean; isSmallCaps?: boolean; isStrikethrough?: boolean
  styleName?: string | null; alignment?: string | null; indent?: { start?: string | null; firstLine?: string | null } | null
}

async function docxSource(name: string, bytes: Uint8Array): Promise<Source> {
  const mod = await import('mammoth')
  const mammoth = (mod as unknown as { default?: typeof mod }).default ?? mod
  const copy = bytes.slice().buffer
  // Browser builds of mammoth take arrayBuffer, the Node build takes buffer. Passing both suits either.
  const NodeBuffer = (globalThis as { Buffer?: { from(b: ArrayBuffer): unknown } }).Buffer
  const input = { arrayBuffer: copy, ...(NodeBuffer && { buffer: NodeBuffer.from(copy) }) }
  let lines: TextLine[] = []
  try {
    // Walk the parsed document itself: the HTML mammoth writes has already lost indents and alignment.
    await mammoth.convertToHtml(input, { transformDocument: (doc: Node) => { lines = docxLines(doc); return doc } })
  } catch (cause) {
    throw new ScriptError('broken', 'That Word file wouldn’t open. Try saving it again, or save it as a PDF.', { cause })
  }
  if (!lines.length) throw new ScriptError('empty', 'There’s no text in that Word file. If its pages are pictures, save it as a PDF.')
  return { kind: 'docx', name, bytes, lines, pages: lines.at(-1)!.page, paged: false, scanned: false, hasText: true, locked: false }
}

function docxLines(doc: Node): TextLine[] {
  const out: TextLine[] = []
  let gap = true, page = 1, weight = 0
  type Run = { t: string; i: boolean; b: boolean }
  const runs = (n: Node, i = false, b = false): Run[] => {
    if (n.type === 'text') return [{ t: n.value ?? '', i, b }]
    if (n.type === 'tab') return [{ t: '\t', i, b }]
    if (n.type === 'break') return [{ t: '\n', i, b }]
    if (n.type === 'run') {
      // Crossed out in Word is out of the play.
      if (n.isStrikethrough) return []
      const caps = n.isAllCaps || n.isSmallCaps
      const inner = (n.children ?? []).flatMap(c => runs(c, !!n.isItalic, !!n.isBold))
      return caps ? inner.map(r => ({ ...r, t: r.t.toUpperCase() })) : inner
    }
    return (n.children ?? []).flatMap(c => runs(c, i, b))
  }
  const push = (rs: Run[], n: Node) => {
    const rows: Run[][] = [[]]
    for (const r of rs) r.t.split('\n').forEach((t, k) => { if (k) rows.push([]); rows.at(-1)!.push({ ...r, t }) })
    for (const row of rows) {
      const text = row.map(r => r.t).join('').replace(/\s*\t\s*/g, '\t').trim()
        // Names lined up with spaces, as on a typewriter.
        .replace(/[\u2002\u2003]/g, '  ').replace(/^([^\t]{1,30}?)[ \u00a0]{3,}(?=\S)/, '$1\t').replace(WIDE, '$1\t').replace(/[ \u00a0]+/g, ' ')
      if (!text) { gap = true; continue }
      if (weight > 3000 && gap || weight > 4500) { page++; weight = 0 }
      const solid = row.filter(r => /[\p{L}\d]/u.test(r.t))
      out.push({
        text, page, gap,
        x: (Number(n.indent?.start ?? 0) + Number(n.indent?.firstLine ?? 0)) / 20 || 0,
        italic: solid.length > 0 && (solid.every(r => r.i) || named(row.map(r => ({ t: r.t, italic: r.i, bold: r.b })))),
        bold: solid.length > 0 && solid.every(r => r.b),
        ...withLead(row.map(r => ({ t: r.t, face: /[\p{L}\d]/u.test(r.t) ? `${r.i}${r.b}` : '', italic: r.i, bold: r.b })).map((r, k, all) => (r.face ? r : { ...r, face: all.slice(0, k).findLast(x => x.face)?.face ?? all.find(x => x.face)?.face ?? '' })).filter(r => /[\p{L}\d]/u.test(r.t) || !r.t.trim()), silence(row.map(r => ({ t: r.t, bold: r.b }))), named(row.map(r => ({ t: r.t, italic: r.i, bold: r.b })))),
        ...sings(row.map(r => ({ t: r.t, italic: r.i }))),
        centred: n.alignment === 'center' || undefined,
        style: n.styleName ?? undefined,
      })
      gap = false
      weight += text.length + 40
    }
  }
  const walk = (n: Node) => {
    if (n.type === 'paragraph') return push(runs(n), n)
    // A whole script laid out inside a table cell is still a page of paragraphs.
    const paras = (c: Node): Node[] => (c.children ?? []).flatMap(p => (p.type === 'paragraph' ? [p] : paras(p)))
    if (n.type === 'tableRow' && (n.children ?? []).filter(c => paras(c).some(p => runs(p).some(r => r.t.trim()))).length === 1 && Math.max(...n.children!.map(c => paras(c).length)) > 1) return n.children!.forEach(walk)
    if (n.type === 'tableRow') {
      // Scripts typed in a two-column table: name in one cell, speech in the next.
      const cells = (n.children ?? []).map(c => {
        const ps = (c.children ?? []).map(p => runs(p))
        return ps.flatMap((p, i) => (i ? [{ t: ' ', i: false, b: false }, ...p] : p))
      })
      return push(cells.flatMap((c, i) => (i ? [{ t: '\t', i: false, b: false }, ...c] : c)), n)
    }
    ;(n.children ?? []).forEach(walk)
  }
  walk(doc)
  return out
}

// ---------- PDF ----------

type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
let pdfjs: Promise<Pdfjs> | undefined

/** The legacy build, because the modern one needs a newer Safari than many phones have. */
function loadPdfjs(): Promise<Pdfjs> {
  return (pdfjs ??= (async () => {
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
    // In Node (tests) pdf.js finds its own worker file.
    if (typeof Worker !== 'undefined')
      lib.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default
    return lib
  })().catch(e => { pdfjs = undefined; throw e }))
}

async function openPdf(bytes: Uint8Array) {
  const lib = await loadPdfjs()
  try {
    // pdf.js takes ownership of the buffer it is given, so hand it a copy.
    // Without the extra properties it keeps font names to itself, and with them which print is italic.
    return await lib.getDocument({ data: bytes.slice(), verbosity: 0, fontExtraProperties: true }).promise
  } catch (cause) {
    if ((cause as Error)?.name === 'PasswordException')
      throw new ScriptError('password', 'That PDF has a password. Open it, save or print a copy without the password, then add that copy.', { cause })
    throw new ScriptError('broken', 'That PDF wouldn’t open. It may be damaged, so try downloading or saving it again.', { cause })
  }
}

export async function pageCount(bytes: Uint8Array): Promise<number> {
  const doc = await openPdf(bytes)
  try { return doc.numPages } finally { await doc.loadingTask.destroy() }
}

async function pdfSource(name: string, bytes: Uint8Array): Promise<Source> {
  const doc = await openPdf(bytes)
  try {
    const pages = doc.numPages
    if (!pages) throw new ScriptError('empty', 'That PDF has no pages.')
    const shape = await pdfShape(bytes, pages)
    const print: Run[][] = []
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n)
      const content = await page.getTextContent()
      const items = content.items.filter((i): i is Extract<typeof i, { str: string }> => 'str' in i && !!i.str.trim())
      // Font names (for italics) only load with the drawing instructions; in a scan they say nothing useful.
      const fonts = new Map<string, string>()
      if (!shape.scanned && items.length) {
        try {
          await page.getOperatorList()
          for (const id of new Set(items.map(i => i.fontName)))
            if (page.commonObjs.has(id)) fonts.set(id, faceOf(page.commonObjs.get(id)))
        } catch { /* italics are only a hint */ }
      }
      print.push(items.map(i => ({
        t: i.str, x: i.transform[4], y: i.transform[5], w: i.width,
        // OCR layers stretch glyphs sideways, so trust the height.
        h: i.height || Math.abs(i.transform[3]) || 10, // Where a font has no italic of its own, the letters are simply slanted.
        font: `${fonts.get(i.fontName) ?? ''}${!shape.scanned && Math.abs(i.transform[1]) < 0.01 && Math.abs(i.transform[2]) > Math.abs(i.transform[3]) * 0.1 ? ' italic' : ''}`,
      })))
      page.cleanup()
    }
    const usual = usualLeading(print)
    const lines = print.flatMap((runs, n) => pageLines(runs, n + 1, usual))
    const words = lines.reduce((n, l) => n + l.text.split(/\s+/).length, 0)
    return { kind: 'pdf', name, bytes, pages, paged: true, lines, scanned: shape.scanned, locked: shape.locked, hasText: words / pages > (shape.scanned ? 25 : 3) }
  } finally {
    await doc.loadingTask.destroy()
  }
}

const faceOf = (f: { name?: string; bold?: boolean; black?: boolean; italic?: boolean } | undefined) =>
  `${f?.name ?? ''}${f?.bold || f?.black ? ' bold' : ''}${f?.italic ? ' italic' : ''}`

/** Are the pages pictures, and can they be copied out? */
async function pdfShape(bytes: Uint8Array, pages: number): Promise<{ scanned: boolean; locked: boolean }> {
  const { PDFDocument, PDFName, PDFDict, PDFRawStream, PDFNumber } = await import('pdf-lib')
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
    const step = Math.max(1, Math.floor(pages / 12))
    let seen = 0, pictures = 0
    for (let i = 0; i < doc.getPageCount(); i += step) {
      seen++
      const x = doc.getPage(i).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
      const big = x?.keys().some(k => {
        const o = x.lookup(k)
        if (!(o instanceof PDFRawStream) || o.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) return false
        const w = o.dict.lookup(PDFName.of('Width')), h = o.dict.lookup(PDFName.of('Height'))
        return w instanceof PDFNumber && h instanceof PDFNumber && w.asNumber() * h.asNumber() > 500_000
      })
      if (big) pictures++
    }
    return { scanned: pictures > seen / 2, locked: doc.isEncrypted }
  } catch {
    return { scanned: false, locked: true }
  }
}

function leadOf(runs: { t: string; face: string; italic?: boolean; bold?: boolean }[]): string | undefined {
  const end = runs.findIndex(r => r.face !== runs[0].face)
  // "(singing) One for the baker" and "Hm. (She writes.)" change face too, but the change is the direction's.
  if (end <= 0 || /^\s*[([]/.test(runs[0].t) || (/^\s*[([]/.test(runs[end].t) && !runs[0].bold) || (!runs[0].bold && !runs[0].italic && runs[end].italic)) return undefined
  const text = runs.slice(0, end).map(r => r.t).join('').replace(/\s+/g, ' ').trim()
  return text.length <= 40 ? text : undefined
}

function usualLeading(pages: Run[][]): number | undefined {
  const drops = pages.flatMap(runs => {
    const ys = runs.map(r => Math.round(r.y)).filter((y, i, all) => y !== all[i - 1])
    return ys.length < 10 ? [] : ys.slice(1).map((y, i) => ys[i] - y).filter(d => d > 4)
  }).sort((a, b) => a - b)
  return drops.find(d => drops.filter(x => x >= d && x <= d + 1).length > drops.length * 0.08) ?? drops[Math.floor(drops.length * 0.35)]
}

const ITALIC = /italic|oblique|slanted|-It\b/i, BOLD = /bold|black|heavy/i
/** "**Nora** …": the name is bold and all that follows it is a silence. */
const silence = <T extends { t: string; bold?: boolean }>(row: T[]) => { const last = row.filter(r => r.t.trim()).at(-1); return last && !last.bold && /^\W*(?:…|\.{2,}|[—–?!-])\W*$/.test(last.t) ? row.slice(0, row.indexOf(last)).map(r => r.t).join('').trim() : undefined }
/** "*Everyone looks at* **CLIVE** *and waits.*": a direction with its names set upright. */
const named = (row: { t: string; italic?: boolean; bold?: boolean }[]) => { const s = row.filter(r => /[\p{L}\d]/u.test(r.t)), up = s.filter(r => !r.italic || r.bold), first = s.find(r => r.italic && !r.bold); return !!first && up.length > 0 && up.length < s.length && up.every(r => r.t.trim().length < 40 && (r.bold || (r.t === r.t.toUpperCase() && /\p{Lu}{2}/u.test(r.t)))) && !/^\s*[([]/.test(s[0].t) && !row.some(r => /[:\t]/.test(r.t)) && (first === s[0] || (/^[\s,'’]*\p{Ll}/u.test(first.t) && !row.slice(row.indexOf(s[0]), row.indexOf(first)).some(r => /[([]/.test(r.t)))) }
const withLead = (runs: Parameters<typeof leadOf>[0], quiet: string | undefined, direction: boolean) => { const lead = leadOf(runs) ?? (runs.length && runs.every(r => r.bold || !r.t.trim()) && quiet && quiet.length <= 40 ? quiet : undefined); const next = lead && runs.find(r => r.face !== runs[0].face && /[\p{L}\d]/u.test(r.t)); return lead ? { lead, ...(runs[0].italic && !runs[0].bold && { leadItalic: true }), ...(direction && next && next.italic && !next.bold && /^[\s,'’]*\p{Ll}/u.test(next.t) && { acts: true }) } : {} }

/** Upright (or bold) to start with, slanted to the end. */
const sings = (row: { t: string; italic?: boolean }[]) => { const s = row.filter(r => /[\p{L}\d]/u.test(r.t)), at = row.findIndex(r => r.italic && /[\p{L}\d]/u.test(r.t)); return s.length > 1 && !s[0].italic && at > 0 && s.slice(s.indexOf(row[at])).every(r => r.italic) && !/[)\]]\W*$/.test(row.map(r => r.t).join('').trim()) ? { sings: row.slice(0, at).map(r => r.t).join('').replace(/\s+/g, ' ').trim().length } : {} }

/** "O'D" with "OWD" straight after it in smaller print: the middle of a name set in small capitals. */
const smallCaps = (r: Run, next?: Run) => !!next && !/\p{Ll}/u.test(r.t) && /^\p{Lu}/u.test(next.t) && next.h < r.h * 0.95 && next.x - (r.x + r.w) < r.h * 0.12

type Run = { t: string; x: number; y: number; w: number; h: number; font: string }

/** `usual` is the distance between lines elsewhere, for pages with too few lines to measure. */
export function pageLines(runs: Run[], page: number, usual?: number): TextLine[] {
  if (!runs.length) return []
  const rows: Run[][] = []
  for (const r of runs) {
    const last = rows.at(-1)?.at(-1)
    if (last && Math.abs(last.y - r.y) < Math.max(last.h, r.h) * 0.45 && r.x >= last.x) rows.at(-1)!.push(r)
    else rows.push([r])
  }
  const y = (row: Run[]) => row[0].y
  // Two columns of print run down the page and jump back up. Anything else reads best from the top.
  let jumps = 0
  for (let i = 1; i < rows.length; i++) if (y(rows[i]) - y(rows[i - 1]) > 200 && rows[i][0].x > rows[i - 1][0].x + 60) jumps++
  let ordered = rows
  if (!jumps || rows.length < 30) {
    const merged: Run[][] = []
    for (const row of [...rows].sort((a, b) => y(b) - y(a))) {
      const prev = merged.at(-1)
      if (prev && Math.abs(y(prev) - y(row)) < Math.max(prev[0].h, row[0].h) * 0.45) prev.push(...row)
      else merged.push([...row])
    }
    ordered = merged.map(m => m.sort((a, b) => a.x - b.x))
  }
  // Everything after goes by how far in from the margin a line starts, so each column is measured from its own.
  const shift = new Map<Run[], number>()
  if (ordered === rows && jumps) {
    const cols: Run[][][] = [[]]
    rows.forEach((row, i) => { if (i && y(row) - y(rows[i - 1]) > 200 && row[0].x > rows[i - 1][0].x + 60) cols.push([]); cols.at(-1)!.push(row) })
    // Not the very furthest out: that may be a page number.
    const edge = (c: Run[][]) => c.map(r => r[0].x).sort((a, b) => a - b)[Math.floor(c.length / 10)], first = edge(cols[0])
    for (const c of cols.slice(1)) for (const r of c) shift.set(r, edge(c) - first)
  }
  const drops = ordered.slice(1).map((r, i) => y(ordered[i]) - y(r)).filter(d => d > 0).sort((a, b) => a - b)
  const own = drops[Math.floor(drops.length * 0.35)], leading = drops.length < 10 ? usual ?? own ?? 12 : Math.min(own, usual ?? own)
  return ordered.map((row, i): TextLine => {
    let text = ''
    const cells: { x: number; t: string }[] = [], before = new Map<Run, string>()
    row.forEach((r, k) => {
      if (k) {
        const prev = row[k - 1], space = r.x - (prev.x + prev.w)
        const between = space > r.h * 1.8 ? '\t' : space > r.h * 0.12 && !text.endsWith(' ') ? ' ' : ''
        text += between
        before.set(r, between.replace('\t', ' '))
        // After a long name the tab may leave no room at all: "ROSS" and "The king" touch, but were set apart.
        const labelled = cells.length === 1 && /^[\p{Lu}\d][\p{Lu}\d.'’ -]{1,28}:?$/u.test(cells[0].t.trim()) && /^\W?\p{Lu}(?!\p{Lu}+\b)/u.test(r.t) && !(/^-?\p{Lu}$/u.test(r.t.trim()) && !/^\s*\p{Ll}/u.test(row[k + 1]?.t ?? '')) && !smallCaps(r, row[k + 1]) && !/^(?:\p{Lu}['’]|Ma?c)\p{Lu}{2,}(?!\p{Ll})/u.test(r.t.trim())
        if (space > r.h * 0.9 || labelled) cells.push({ x: r.x, t: r.t })
        else cells.at(-1)!.t += between + r.t
      } else cells.push({ x: r.x, t: r.t })
      text += r.t
    })
    const last = row.at(-1)!, over = shift.get(row) ?? 0
    const drop = i ? y(ordered[i - 1]) - y(row) : Infinity
    const solid = row.filter(r => /[\p{L}\d]/u.test(r.t))
    const every = (re: RegExp) => solid.length > 0 && solid.every(r => re.test(r.font))
    return {
      text: text.replace(/[\u2002\u2003]/g, '  ').replace(/ *\t[ \t]*/g, '\t').trim().replace(WIDE, '$1\t').replace(/ {2,}/g, ' '),
      page, x: row[0].x - over, right: last.x + last.w - over,
      gap: drop > leading * 1.22 || drop < 0,
      italic: every(ITALIC) || named(row.map(r => ({ t: r.t, italic: ITALIC.test(r.font), bold: BOLD.test(r.font) }))), bold: every(BOLD),
      ...withLead(solid.map(r => ({ t: (before.get(r) ?? '') + r.t, face: r.font, italic: ITALIC.test(r.font), bold: BOLD.test(r.font) })), silence(row.map(r => ({ t: (before.get(r) ?? '') + r.t, bold: BOLD.test(r.font) }))), named(row.map(r => ({ t: r.t, italic: ITALIC.test(r.font), bold: BOLD.test(r.font) })))),
      ...sings(row.map(r => ({ t: r.t, italic: ITALIC.test(r.font) }))),
      ...(cells.length > 1 && { cells: cells.map(c => ({ ...c, x: c.x - over })) }),
    }
  }).filter(l => l.text)
}

export type PdfPart = {
  bytes: Uint8Array
  /** Pages this part is responsible for, 1-based and inclusive. */
  from: number
  to: number
  /** Pages before `from` that are included only so the reader can see what came before. */
  context: number
}

/** The plan alone, so text and PDFs are cut the same way. */
export function planParts(first: number, last: number, perPart: number, overlap: number): Omit<PdfPart, 'bytes'>[] {
  const parts: Omit<PdfPart, 'bytes'>[] = []
  for (let from = first; from <= last; from += perPart)
    parts.push({ from, to: Math.min(last, from + perPart - 1), context: Math.min(overlap, from - 1) })
  // A one-page tail costs a whole call for very little.
  const tail = parts.at(-1)
  if (parts.length > 1 && tail && tail.to - tail.from + 1 <= Math.floor(perPart / 4)) { parts.pop(); parts.at(-1)!.to = tail.to }
  return parts
}

/** How the sheets of a scan sit in the file. */
export type Sheets = {
  /** Degrees clockwise that bring a sheet upright. */
  turn: 0 | 90 | 180 | 270
  /** Once upright, each sheet holds two script pages side by side. */
  twoUp: boolean
  /** Where the fold between those two lies, as a share of the width. An open book is rarely laid dead centre on the glass. */
  fold: number
}

/** With `sheets`, each page comes out upright, and a sheet of two script pages becomes two pages, left then right. */
export async function extractPages(bytes: Uint8Array, pages: number[], sheets?: Sheets): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib')
  const src = await PDFDocument.load(bytes, { updateMetadata: false })
  return sheets && (sheets.turn || sheets.twoUp) ? uprightPages(src, pages, sheets) : copyPages(src, pages)
}

/**
 * The fold drifts from sheet to sheet, so each half reaches this share of the width past it. Whatever one half
 * still cuts off shows at the edge of the other, and the two always travel together.
 */
const OVERLAP = 0.05

async function uprightPages(src: import('pdf-lib').PDFDocument, pages: number[], { turn, twoUp, fold }: Sheets) {
  const { PDFDocument, degrees } = await import('pdf-lib')
  const out = await PDFDocument.create()
  const from = pages.map(n => src.getPage(n - 1))
  // A page with nothing drawn on it can't be embedded. It stays as a blank, so the count holds.
  const inked = from.filter(p => p.node.Contents())
  const boxes = inked.map(p => { const b = shown(p); return { left: b.x, bottom: b.y, right: b.x + b.width, top: b.y + b.height } })
  const drawn = new Map((await out.embedPages(inked, boxes)).map((e, i) => [inked[i], e]))
  for (const p of from) {
    const { width: w, height: h } = shown(p)
    // The page may already ask viewers for a turn of its own, and `turn` is judged from what they show.
    const by = (((p.getRotation().angle + turn) % 360) + 360) % 360
    const [W, H] = by % 180 ? [h, w] : [w, h]
    // Turning is about the bottom left corner, so the page is then slid back into view.
    const [x, y] = by === 90 ? [0, H] : by === 180 ? [W, H] : by === 270 ? [W, 0] : [0, 0]
    const art = drawn.get(p)
    for (const [start, end] of twoUp ? [[0, fold + OVERLAP], [fold - OVERLAP, 1]] : [[0, 1]]) {
      const page = out.addPage([W * (end - start), H])
      if (art) page.drawPage(art, { x: x - start * W, y, rotate: degrees(-by) })
    }
  }
  return out.save({ useObjectStreams: true })
}

/** The part of a page a viewer shows: its crop box, kept inside the paper. */
function shown(p: import('pdf-lib').PDFPage) {
  const m = p.getMediaBox(), c = p.getCropBox()
  const x = Math.max(m.x, c.x), y = Math.max(m.y, c.y)
  const width = Math.min(m.x + m.width, c.x + c.width) - x, height = Math.min(m.y + m.height, c.y + c.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : m
}

async function copyPages(src: import('pdf-lib').PDFDocument, pages: number[]) {
  const { PDFDocument } = await import('pdf-lib')
  const out = await PDFDocument.create()
  for (const p of await out.copyPages(src, pages.map(n => n - 1))) out.addPage(p)
  return out.save({ useObjectStreams: true })
}

export async function splitPdf(bytes: Uint8Array, pagesPerChunk: number, overlap = 0, range?: { from: number; to: number }): Promise<PdfPart[]> {
  const { PDFDocument } = await import('pdf-lib')
  const src = await PDFDocument.load(bytes, { updateMetadata: false })
  const parts: PdfPart[] = []
  for (const p of planParts(range?.from ?? 1, range?.to ?? src.getPageCount(), pagesPerChunk, overlap)) {
    const pages = Array.from({ length: p.to - p.from + 1 + p.context }, (_, i) => p.from - p.context + i)
    parts.push({ ...p, bytes: await copyPages(src, pages) })
  }
  return parts
}
