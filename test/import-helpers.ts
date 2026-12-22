import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { strToU8, zipSync } from 'fflate'
import { type LineItem, type Play, isLine, spoken } from '../src/core/types'

export type Row = { x: number; t: string; f?: 'i' | 'b'; /** Extra points of space above. */ up?: number; size?: number }

/** Builds a real PDF: each page is a list of printed lines. */
export async function makePdf(pages: Row[][], opts: { width?: number; footer?: (n: number) => Row } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  // The same pages give the same bytes, whatever the clock says.
  doc.setCreationDate(new Date(0)); doc.setModificationDate(new Date(0))
  const fonts = {
    r: await doc.embedFont(StandardFonts.TimesRoman), i: await doc.embedFont(StandardFonts.TimesRomanItalic), b: await doc.embedFont(StandardFonts.TimesRomanBold),
  }
  pages.forEach((rows, n) => {
    const page = doc.addPage([opts.width ?? 420, 650])
    let y = 600
    for (const r of rows) {
      y -= 14 + (r.up ?? 0)
      page.drawText(r.t, { x: r.x, y, size: r.size ?? 11, font: fonts[r.f ?? 'r'], color: rgb(0, 0, 0) })
    }
    const foot = opts.footer?.(n + 1)
    if (foot) page.drawText(foot.t, { x: foot.x, y: 30, size: 9, font: fonts.r })
  })
  return doc.save()
}

/** A minimal Word file around the given body XML. */
export function makeDocx(body: string): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`),
  })
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
export const run = (t: string, f?: 'i' | 'b') => `<w:r>${f ? `<w:rPr><w:${f}/></w:rPr>` : ''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`
export const par = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`

export const lines = (p: Play): LineItem[] => p.scenes.flatMap(s => s.items).filter(isLine)
/** "Ada: Hello." for each line, directions in brackets: easy to compare by eye. */
export const outline = (p: Play): string[] => p.scenes.flatMap(s => s.items).map(i =>
  isLine(i) ? `${i.who.join('+')}: ${i.segs.map(x => (x.k === 'dir' ? `{${x.t}}` : x.t)).join(' ')}` : `[${i.text}]`)
export const said = (p: Play, id: string) => lines(p).filter(l => l.who.includes(id)).map(spoken)
export const who = (p: Play) => p.characters.map(c => c.name)
export const char = (p: Play, id: string) => p.characters.find(c => c.id === id)!
