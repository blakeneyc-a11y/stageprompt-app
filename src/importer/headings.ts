/** Lines that are neither speech nor direction: acts, scenes, endings. */

const COUNT = 'ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE|THIRTEEN|FOURTEEN|FIFTEEN|SIXTEEN|SEVENTEEN|EIGHTEEN|NINETEEN|TWENTY'
const ORDINAL = 'FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|LAST|FINAL|PREMIER|PREMIÈRE|DEUXIÈME|TROISIÈME|QUATRIÈME|CINQUIÈME|PRIMER[OA]?|SEGUND[OA]|TERCER[OA]?|ERSTER?|ZWEITER?|DRITTER?|PRIM[OA]|SECOND[OA]|TERZ[OA]'
const NUM = `(?:${COUNT}|[IVXL]+|\\d{1,3}[A-Z]?)`
const ACT = new RegExp(`^(?:THE\\s+)?(?:(?:ACTE|ACTO|ACT|AKT|ATTO|PART|EPISODE)\\s+(?:THE\\s+)?(?:${NUM}|${ORDINAL})|(?:${ORDINAL})\\s+(?:ACTE|ACTO|ACT|AKT|ATTO|PART|EPISODE))(?=$|[\\s.:,;(\\-–—\\t])`, 'i')
const SCENE = new RegExp(`^(?:THE\\s+)?(?:(?:SCENE|SCÈNE|ESCENA|SZENE|SCENA|SC\\.|TABLEAU)\\s+(?:THE\\s+)?(?:${NUM}|${ORDINAL})|(?:${ORDINAL})\\s+(?:SCENE|SCÈNE|ESCENA|SZENE|SCENA|TABLEAU))(?=$|[\\s.:,;(\\-–—\\t])`, 'i')
const NAMED = /^(?:THE\s+)?(?:PROLOGUE|EPILOGUE|INTERLUDE|INDUCTION|ENTR['’]?ACTE)\b/i
const SLUG = /^(?:\d+[A-Z]?\.?\s+)?(?:INT|EXT|INT\.?\/EXT|I\/E)[.\s/]\s*\S/

const COUNTS = COUNT.split('|')
const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 }
/** "TWO", "ii." or "3" alone on a line: the scene number it could be. */
export function bareNumber(line: string): number | undefined {
  const t = line.trim().replace(/^[\W_]+|[\W_]+$/g, '').toUpperCase()
  if (/^\d{1,3}$/.test(t)) return Number(t)
  const n = COUNTS.indexOf(t.replace(/[ -]/g, '')) + 1
  if (n) return n
  if (!/^(?:X{0,3}|XL)(?:IX|IV|V?I{0,3})$/.test(t) || !t) return undefined
  return [...t].reduce((sum, c, i) => sum + (ROMAN[c] < (ROMAN[t[i + 1]] ?? 0) ? -ROMAN[c] : ROMAN[c]), 0)
}

export type Heading = { act?: string; scene?: string }

const capital = (s: string) => /^[^\p{L}]*[\p{Lu}]/u.test(s)

export function headingOf(line: string): Heading | undefined {
  let t = line.replace(/\t/g, ' ').replace(/\s+/g, ' ').trim()
  if (t.length > 110 || !capital(t)) return undefined
  // "Act Two ........ 41" in a contents list, or a running header with its page number.
  t = t.replace(/\s*[.\s…]{3,}\d+$/, '').replace(/(?<!\b(?:act|part|episode|scene|tableau|sc\.))\s+\d{1,3}$/i, '')
  if (SLUG.test(t) && t === t.toUpperCase()) return { scene: t }
  const a = ACT.exec(t)
  if (a) {
    if (!wellFormed(a[0])) return undefined
    const rest = t.slice(a[0].length).replace(/^[\s.:,;\-–—]+/, '')
    const s = SCENE.exec(rest) ?? NAMED.exec(rest)
    if (s) return { act: a[0], scene: rest }
    if (!rest) return { act: a[0] }
    // "Act One: The Garden" is a heading; "Act two was better, I thought." is somebody talking.
    return rest.length < 60 && !/[.?!]$/.test(rest) && capital(rest) && /^[\s.]*[:.\-–—(]/.test(t.slice(a[0].length)) ? { act: t } : undefined
  }
  const s = SCENE.exec(t)
  if (s) {
    if (!wellFormed(s[0])) return undefined
    const after = t.slice(s[0].length)
    return !after.trim() || /^\s*[.:,\-–—(]/.test(after) || t === t.toUpperCase() ? { scene: t } : undefined
  }
  if (NAMED.test(t) && t.length < 40 && !/[?!]$/.test(t) && (t === t.toUpperCase() || t.split(' ').length <= 3)) return { scene: t }
  return undefined
}

/** "Act One" and "ACT ONE" and "Act I", but not "Act one of these days". */
const wellFormed = (s: string) => s.split(' ').filter(w => !/^the$/i.test(w)).every(w => /^[\p{Lu}\d]/u.test(w) || /^(?:premi|deuxi|troisi|quatri|cinqui|primer|segund|tercer|prim[ao]$|second[ao]$|terz)/.test(w))

export const isEnding = (t: string) =>
  /^\W*(?:THE\s+)?(?:END|FINIS|FIN)(?:\s+OF\s+(?:THE\s+)?(?:PLAY|SCRIPT|SHOW|MUSICAL|SCREENPLAY))?\W*$/i.test(t.trim())

/** "End of Act One", "Intermission": worth keeping as a direction, never a speaker. */
export const isBreak = (t: string) =>
  /^\W*(?:(?:THE\s+)?END\s+OF\s+(?:ACT|SCENE|PART)\b.*|INTERMISSION|INTERVAL|(?:SLOW\s+|QUICK\s+)?CURTAIN|BLACK\s?OUT|FADE\s+(?:OUT|IN|TO\s+BLACK)|LIGHTS?\s+(?:UP|DOWN|OUT|FADE).*)\W*$/i.test(t.trim())

export const isCastHeading = (t: string) =>
  /^\W*(?:(?:THE\s+)?(?:CHARACTERS?|CAST(?:\s+OF\s+CHARACTERS)?|PERSONS?|PEOPLE|ROLES)|DRAMATIS\s+PERSON(?:AE|Æ|AÉ)?|(?:THE\s+)?(?:PERSONS|PEOPLE|CHARACTERS)\s+(?:OF|IN)\s+THE\s+(?:PLAY|DRAMA))(?:[\s,(].{0,30})?\W*$/i.test(t.trim())
  && t.trim().length < 50

export const isSettingHeading = (t: string) => /^\W*(?:(?:THE\s+)?(?:SETTING|SCENE|SCENES|TIME|PLACE|SET|SYNOPSIS|NOTES?|MUSICAL NUMBERS|PRODUCTION HISTORY))\W*(?::.*)?$/i.test(t.trim())
