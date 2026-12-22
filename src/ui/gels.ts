/** Each character keeps one colour throughout, and lips that stand out against it. Dark ink reads on every one. */
const PAIRS: [ground: string, lip: string][] = [
  ['#FF6A4D', '#A3113A'], // tomato
  ['#FFBE3D', '#E2331F'], // marigold
  ['#8CC2FF', '#D91E4E'], // sky
  ['#FFA3CB', '#D3123F'], // pink
  ['#6FDDB8', '#E5392F'], // mint
  ['#C3A8FF', '#C4124F'], // lilac
  ['#CBE651', '#DD2F2A'], // lime
  ['#FFC6A1', '#CC2136'], // peach
  ['#62D6E6', '#DB2348'], // aqua
  ['#F0A0F5', '#A80F52'], // orchid
  ['#EBD98A', '#CB2A2A'], // sand
  ['#FF9A8C', '#A50F33'], // salmon
]
export const GELS = PAIRS.map(p => p[0])
export const gel = (n: number | undefined) => (n === undefined ? PLAIN : GELS[n % GELS.length])
export const lipOf = (n: number | undefined) => (n === undefined ? '#E0203F' : PAIRS[n % PAIRS.length][1])
export const PLAIN = '#E3DDE4'
