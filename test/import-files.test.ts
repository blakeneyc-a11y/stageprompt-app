import { describe, expect, test } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { MAX_BYTES, detectKind, openSource, pageCount, planParts, splitPdf } from '../src/importer/files'
import { quickRead } from '../src/importer/quick'
import { makeDocx, makePdf, outline, par, run } from './import-helpers'
import { NEEDS_PASSWORD, NO_COPYING } from './import-locked'

const bytes = (...n: number[]) => new Uint8Array(n)
const ascii = (s: string) => new TextEncoder().encode(s)
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

describe('telling files apart by what is in them', () => {
  test('kinds', async () => {
    expect(detectKind(await makePdf([[{ x: 40, t: 'Hi' }]]), 'wrong.txt')).toBe('pdf')
    expect(detectKind(makeDocx(par(run('Hi'))), 'noname')).toBe('docx')
    expect(detectKind(ascii('ADA: Hello'), 'x.pdf')).toBe('text')
  })
  test.each([
    ['an empty file', bytes(), 'empty', /empty/],
    ['an old Word file', bytes(0xd0, 0xcf, 0x11, 0xe0, 1), 'unsupported', /older Word/],
    ['RTF', ascii('{\\rtf1 x}'), 'unsupported', /RTF/],
    ['a photo', bytes(0xff, 0xd8, 0xff, 0xe0), 'unsupported', /picture/],
    ['another zip', bytes(0x50, 0x4b, 3, 4, 0, 0), 'unsupported', /PDF, a Word file or plain text/],
    ['Final Draft', ascii('<?xml version="1.0"?><FinalDraft>'), 'unsupported', /Final Draft/],
    ['a program', bytes(1, 0, 2, 0), 'unsupported', /isn’t a script/],
  ])('%s gets a plain explanation', (_, b, code, message) => {
    try { detectKind(b); throw new Error('no error') } catch (e) { expect(e).toMatchObject({ code }); expect((e as Error).message).toMatch(message) }
  })
  test('too big', async () => {
    await expect(openSource({ name: 'big.pdf', bytes: new Uint8Array(MAX_BYTES + 1) })).rejects.toMatchObject({ code: 'too_big' })
  })
  test('text with nothing in it', async () => {
    await expect(openSource({ text: ' \n\n ' })).rejects.toMatchObject({ code: 'empty' })
  })
  test('damaged PDF and damaged Word file', async () => {
    await expect(openSource({ name: 'a.pdf', bytes: ascii('%PDF-1.7 nothing here') })).rejects.toMatchObject({ code: 'broken' })
    await expect(openSource({ name: 'a.docx', bytes: new Uint8Array([0x50, 0x4b, 3, 4, ...ascii('word/document.xml')]) })).rejects.toMatchObject({ code: 'broken' })
  })
  test('a File object works, and old encodings are read', async () => {
    const f = new File([new Uint8Array([...ascii('ZO: Caf'), 0xe9, ...ascii('.\n')])], 'cafe.txt')
    expect((await openSource(f)).lines[0].text).toBe('ZO: Café.')
  })
})

describe('locked PDFs', () => {
  test('one that needs a password says so', async () => {
    await expect(openSource({ name: 'x.pdf', bytes: unb64(NEEDS_PASSWORD) })).rejects.toMatchObject({ code: 'password' })
    await expect(pageCount(unb64(NEEDS_PASSWORD))).rejects.toMatchObject({ code: 'password' })
  })
  test('one that only forbids copying is still read, from its text', async () => {
    const s = await openSource({ name: 'x.pdf', bytes: unb64(NO_COPYING) })
    expect(s.locked).toBe(true)
    const { play } = await quickRead({ name: 'x.pdf', bytes: unb64(NO_COPYING) })
    expect(outline(play)).toEqual(['moth: Is it locked?', 'fern: It is only stuck.', 'moth: Push it then.', 'fern: I am pushing.', 'moth: Pull.', 'fern: Oh.'])
  })
})

describe('cutting PDFs up', () => {
  test('parts overlap by the pages asked for, and hold the right ones', async () => {
    const pdf = await makePdf(Array.from({ length: 23 }, (_, i) => [{ x: 40, t: `This is leaf ${i + 1}.` }]))
    expect(await pageCount(pdf)).toBe(23)
    const parts = await splitPdf(pdf, 10, 1)
    expect(parts.map(p => [p.from, p.to, p.context])).toEqual([[1, 10, 0], [11, 20, 1], [21, 23, 1]])
    const second = await openSource({ name: 'p.pdf', bytes: parts[1].bytes })
    expect(second.pages).toBe(11)
    expect(second.lines[0].text).toBe('This is leaf 10.')
    expect(second.lines.at(-1)!.text).toBe('This is leaf 20.')
  })
  test('a short tail joins the part before it', () => {
    expect(planParts(14, 32, 9, 1).map(p => [p.from, p.to])).toEqual([[14, 22], [23, 32]])
    expect(planParts(3, 3, 9, 1)).toEqual([{ from: 3, to: 3, context: 1 }])
  })
  test('a scan with no text behind it is recognised', async () => {
    const doc = await PDFDocument.create()
    const png = await doc.embedPng(unb64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='))
    doc.addPage([300, 400]).drawImage(png, { x: 0, y: 0, width: 300, height: 400 })
    await expect(quickRead({ name: 'scan.pdf', bytes: await doc.save() })).rejects.toMatchObject({ code: 'needs_claude' })
  })
})
