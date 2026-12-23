import { describe, expect, it } from 'vitest'
import { echoes, mayDouble, oneGo, secondGo, wav } from '../src/voice/onetake'

const RATE = 16000
/** A voiced sound whose resonances slide from one pair to another, which is roughly what a vowel does. */
function word(secs: number, pitch: number, [a, b]: [number, number], [c, d]: [number, number]): Float32Array {
  const n = Math.round(RATE * secs), out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / n, f1 = a + (c - a) * t, f2 = b + (d - b) * t
    for (let h = 1; h * pitch < 5000; h++) {
      const f = h * pitch, near = (x: number) => Math.exp(-(((f - x) / 180) ** 2))
      out[i] += (near(f1) + .6 * near(f2) + .01) * Math.sin(2 * Math.PI * f * i / RATE) * .1 * Math.sin(Math.PI * t) ** .5
    }
  }
  return out
}
const hush = (secs: number) => new Float32Array(Math.round(RATE * secs))
const join = (...xs: Float32Array[]) => { const out = new Float32Array(xs.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of xs) { out.set(x, at); at += x.length } return out }
const WHY: [[number, number], [number, number]] = [[750, 1150], [320, 2300]], EE: [[number, number], [number, number]] = [[300, 2400], [300, 2500]], AH: [[number, number], [number, number]] = [[800, 1200], [750, 1150]]
const sigh = Float32Array.from({ length: RATE * .4 }, (_, i) => Math.sin(i * i * 7.7) * .08)

describe('a word said twice', () => {
  it('is cut after the first go, however the second is said', () => {
    for (const [secs, pitch, gap] of [[.4, 120, .25], [.55, 150, .4], [.3, 100, .15]]) {
      const end = secondGo(join(hush(.1), word(.4, 120, ...WHY), hush(gap), word(secs, pitch, ...WHY), hush(.2)), RATE)!
      expect(end).toBeGreaterThan(.45); expect(end).toBeLessThan(.5 + gap)
    }
  })
  it('keeps a sigh that comes first', () => {
    const end = secondGo(join(sigh, hush(.2), word(.4, 120, ...WHY), hush(.3), word(.4, 130, ...WHY)), RATE)!
    expect(end).toBeGreaterThan(.95); expect(end).toBeLessThan(1.3)
  })
  it('leaves one go, two different words, and silence alone', () => {
    expect(secondGo(join(word(.5, 120, ...WHY), hush(.4)), RATE)).toBeUndefined()
    expect(secondGo(join(word(.4, 120, ...EE), hush(.3), word(.4, 120, ...AH)), RATE)).toBeUndefined()
    expect(secondGo(join(sigh, hush(.2), word(.4, 120, ...AH)), RATE)).toBeUndefined()
    expect(secondGo(hush(1), RATE)).toBeUndefined()
  })
  it('only looks at short lines, and never at ones that repeat themselves', () => {
    expect(['Why?', 'Right here.', 'I found him outside.'].map(mayDouble)).toEqual([true, true, true])
    expect(['Mm-hm.', 'No. No.', 'Come on, come on.', 'Knock knock.', 'One two three four five six.', ''].map(mayDouble)).toEqual([false, false, false, false, false, false])
  })
  it('cuts a couple of words said twice, and leaves them alone said once', () => {
    const line = (pitch: number, slow = 1) => join(word(.32 * slow, pitch, ...WHY), hush(.07), word(.3 * slow, pitch * .9, ...EE))
    const end = secondGo(join(hush(.1), line(120), hush(.45), line(140, 1.2), hush(.2)), RATE, 2)!
    expect(end).toBeGreaterThan(.75); expect(end).toBeLessThan(1.2)
    expect(secondGo(join(hush(.1), line(120), hush(.4)), RATE, 2)).toBeUndefined()
    // A breath between the two words isn't a second go.
    expect(secondGo(join(word(.35, 120, ...WHY), hush(.5), word(.35, 110, ...EE)), RATE, 2)).toBeUndefined()
  })
  it('cuts one word said twice with a hum after it', () => {
    expect(secondGo(join(word(.4, 120, ...WHY), hush(.3), word(.4, 130, ...WHY), hush(.3), word(.5, 110, ...EE)), RATE)).toBeLessThan(.75)
  })
  it('gives the clip back as it came when this browser can’t open it', async () => {
    const clip = new Blob(['x'])
    expect(await oneGo(clip, 'Why?')).toBe(clip)
  })
  it('writes a file a browser can play', async () => {
    const b = wav(new Float32Array(100).fill(.5), RATE), v = new DataView(await b.arrayBuffer())
    expect(b.size).toBe(244); expect(v.getUint32(24, true)).toBe(RATE); expect(v.getInt16(44, true)).toBe(16384)
    expect(Math.abs(v.getInt16(242, true))).toBeLessThan(200)
  })
})

describe('a laugh before the word', () => {
  const ha = word(.2, 180, ...AH)
  it('is not taken for the word said twice', () => {
    expect(secondGo(join(ha, hush(.12), ha, hush(.12), ha, hush(.3), word(.45, 120, ...WHY)), RATE)).toBeUndefined()
  })
  it('three goes at the word still leave one, and a breath at the end changes nothing', () => {
    const why = word(.4, 120, ...WHY), breath = sigh.map(v => v * .1)
    for (const x of [join(why, hush(.3), why, hush(.3), why), join(why, hush(.3), why, hush(.3), breath)]) expect(secondGo(x, RATE)).toBeLessThan(.75)
  })
})
it('leaves lines alone whose halves rhyme: cut, they would lose a word', () => {
  expect(['Oh, no.', 'No, Joe.', 'Who? You?', 'You, too.', 'Come on. Hold on.', 'Go on, Owen.', 'Where? There?'].filter(mayDouble)).toEqual([])
  expect(['All right. Good night.', 'Bye. Goodbye.', 'Oh, Owen.'].map(l => !mayDouble(l) || echoes(l))).toEqual([true, true, true])
})
