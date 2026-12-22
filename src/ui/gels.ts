/** Each character is lit in one colour throughout, like a gel over a lamp. Dark ink reads on every one of them. */
export const GELS = [
  '#79D2C8', // sea
  '#F5D056', // straw
  '#86B9F2', // sky
  '#F7A3C2', // rose
  '#F9A76B', // apricot
  '#BDA8F2', // lavender
  '#A9D374', // fern
  '#F48B80', // coral
  '#B4CAD6', // steel
  '#DDE36A', // lime
  '#D3C7B4', // sand
  '#D79FDD', // plum
]
export const gel = (n: number | undefined) => GELS[(n ?? 8) % GELS.length]
export const PLAIN = '#D5D8DC'
