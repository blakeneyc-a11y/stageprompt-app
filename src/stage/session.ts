/**
 * Runs a rehearsal: plays everyone else, waits for the actor, marks what they said, and decides what comes next.
 * No React and no browser APIs here; sound, microphone and clock are handed in, so whole scenes can be tested.
 */
import { grade, type Grade } from '../core/grade'
import { chunkSpeech, countWords, cueFor, leadIn } from '../core/practice'
import { showWords, toTokens } from '../core/tokens'
import { isLine, isMine, rateFor, spoken, type Attempt, type Help, type Item, type LineItem, type Mode, type Play, type Scene, type Settings } from '../core/types'
import type { Listener } from '../voice/listen'
import { planScene, type LineAudio, type PlanItem } from '../voice/lineaudio'
import type { Player } from '../voice/player'

export type Result = { line: LineItem; grade: Grade; prompted: boolean }

export type View = {
  phase: 'ready' | 'loading' | 'playing' | 'yours' | 'checking' | 'feedback' | 'paused' | 'finished' | 'trouble'
  /** What is being said now, or about to be. */
  item?: Item
  /** What came just before, for context. */
  before?: Item
  /** The words the actor should say, when that isn't simply the item: part of a speech (Build), or two of theirs in a row. */
  target?: string
  /** 0 shows every word, 1 none. Build only. */
  fade?: number
  /** True while `item` is being played as the cue for the next line, even if I say it myself. */
  cue?: boolean
  /** How much has been given away: nothing, a few words, all of it. */
  reveal: 0 | 1 | 2
  /** The few words given at reveal 1. `mid` when they pick up part-way through the line. */
  given?: { text: string; mid?: boolean }
  at: number
  total: number
  /** Whether I have anything still to say after this. */
  moreOfMine: boolean
  /** Where Build has got to within a speech. */
  step?: { at: number; total: number; label: string }
  partial: string
  /** The last line marked. In a running scene it arrives while the next one plays. */
  last?: Result
  results: Result[]
  notice?: string
  trouble?: string
}

export type Deps = {
  player: Pick<Player, 'play' | 'speak' | 'stop' | 'pause' | 'resume'>
  /** Absent: the device's own voices are used. */
  audio?: Pick<LineAudio, 'ensure' | 'prefetch'> & Partial<Pick<LineAudio, 'saved'>> & { /** Forget requests not sent yet: they were for lines gone by. */ abandon?(): void }
  /** Absent when lines are typed. */
  listener?: Pick<Listener, 'start' | 'finish' | 'cancel'>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export type Config = {
  play: Play
  scene: Scene
  mode: Mode
  help: Help
  /** Lines to drill, for 'cues' and 'build'. They may come from several scenes. */
  lines?: { scene: Scene; line: LineItem }[]
  /** Start a scene part-way through. */
  from?: number
  /** 'build' only: the step to pick up at. */
  step?: number
  /** `play.me` are the characters whose actors are in the room. The app speaks everyone else, and waits for a tap on theirs. Nothing is marked. */
  live?: boolean
  /** Wait for the actor to fix a slip before going on. */
  stopOnSlip?: boolean
  /** 'listen' only: leave a silence where my lines go, instead of reading them. */
  gap?: boolean
  settings: Settings
  onAttempt?: (line: LineItem, a: Attempt, g: Grade) => void
}

export type Session = {
  view(): View
  subscribe(f: () => void): () => void
  /** Loudness, 0 to 1. Kept out of the view so it doesn't redraw the page 25 times a second. */
  onLevel(f: (n: number) => void): () => void
  start(): void
  pause(): void
  resume(): void
  next(): void
  back(): void
  /** On to my next line, from the cue for it. */
  skipToMine(): void
  /** Stop here and see the marks so far. */
  finish(): void
  /** "I've finished." */
  done(): void
  /** "Line!" */
  prompt(): void
  /** Say it again after feedback. */
  again(): void
  /** Hear the line as written. */
  hear(): void
  typed(text: string): void
  setHelp(h: Help): void
  stop(): void
}

const PACE = 2.6
const SLIP = 90
/** Every step is allowed to be abandoned: pressing anything starts a new run and the old one falls away. */
class Stale extends Error {}

/** Names worth spelling out for the transcriber: capitals that don't open a sentence. */
export function namesIn(text: string, play: Play): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/(?<=[\p{Ll},;]['’"”)]?\s)\p{Lu}[\p{L}'’]+(?:\s+(?:of|the|de|la)\s+\p{Lu}[\p{L}'’]+|\s+\p{Lu}[\p{L}'’]+)*/gu)) if (m[0].length > 2 && !/^I['’]/.test(m[0])) out.add(m[0])
  for (const c of play.characters) for (const n of c.name.split(/\s+/)) if (n.length > 2 && new RegExp(`\\b${n.replace(/[^\p{L}]/gu, '')}\\b`).test(text)) out.add(n)
  return [...out].slice(0, 12)
}

export type BuildStep = { text: string; fade: number; label: string; whole?: boolean }
/** Learn a phrase, tie it to the last couple, then the whole thing with fewer and fewer words showing. */
export function buildSteps(text: string): BuildStep[] {
  // "Right here." needs no building, and being asked for it three times running feels like a fault.
  if (countWords(text) <= 3) return [{ text, fade: 1, label: 'From memory, on your cue', whole: true }]
  const bits = chunkSpeech(text)
  const out: BuildStep[] = []
  if (bits.length > 1) bits.forEach((b, i) => {
    out.push({ text: b, fade: 0, label: `Phrase ${i + 1}` })
    if (i) out.push({ text: bits.slice(Math.max(0, i - 2), i + 1).join(' '), fade: .5, label: `Join it to the last ${Math.min(2, i) === 1 ? 'one' : 'two'}` })
  })
  else out.push({ text, fade: 0, label: 'Read it' })
  out.push({ text, fade: .6, label: 'The whole line, half hidden', whole: true })
  out.push({ text, fade: 1, label: 'From memory, on your cue', whole: true })
  return out
}

const isBeat = (t: string) => /^\W*(a |another )?(long |short |brief )?(beat|pause|silence)\W*$/i.test(t)

export function createSession(cfg: Config, deps: Deps): Session {
  const { play, mode } = cfg
  const me = play.me
  const sleep = deps.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const now = deps.now ?? Date.now
  const { settings } = cfg
  const drill = mode === 'cues' || mode === 'build'
  const items = cfg.scene.items
  /** Two speeches of mine with only a beat between are one turn. */
  const wholeTurns = !drill && mode !== 'listen' && !cfg.live && !settings.readDirections
  const queue = [...(cfg.lines ?? [])]
  const tries = new Map<string, number>()

  let help: Help = mode === 'offbook' ? 'hidden' : cfg.help
  let run = 0
  let at = cfg.from ?? 0
  let stepAt = Math.max(0, cfg.step ?? 0)
  /** The end of the last section has been played, to lead into a scene that opens on me. */
  let ledIn = false
  /** Set once making new clips is hopeless. Ones already on the device still play. */
  let savedOnly = false
  /** Shut while paused part-way through something. Whatever comes next waits here. */
  let gate: { wait: Promise<void>; open: () => void } | undefined
  /** The half of a line they had before calling for the rest. */
  let carry = { id: '', text: '' }
  /** Of several speeches said in one go, the ones they have been given words of. */
  let fed = { id: '', lines: new Set<string>() }
  /** Lines said but still being checked. */
  let pending = 0
  let silences = 0
  let hearing = 0
  /** They spoke, but a word or two on its own can be too little to recognise. */
  let unclear = false
  /** The line that was last sent back because nothing in it could be made out. */
  let missed = ''
  /** Every go at a line has a number, so marks that arrive late never replace a newer go's. */
  let goes = 0
  const newest = new Map<string, number>()
  /** `help` is what they could see: it can change until they have said it. */
  type Go = { n: number; help: Help; said?: boolean }
  const newGo = (): Go => ({ n: ++goes, help })
  /** Next was pressed while a line was still being checked: mark it, and don't stop to show it. */
  let hurry = false
  let answer: ((how: 'again' | 'next') => void) | undefined
  let typedLine: ((t: string) => void) | undefined
  let tapped: (() => void) | undefined
  const watchers = new Set<() => void>(), ears = new Set<(n: number) => void>()
  let view: View = { phase: 'ready', reveal: 0, at: 0, total: drill ? queue.length : items.length, partial: '', results: [], moreOfMine: true, item: drill ? queue[0]?.line : items[at] }

  const more = (i: number) => drill ? i < queue.length - 1 : items.slice((wholeTurns && items[i] && mine(items[i]) ? turnFrom(i).end : i) + 1).some(mine)
  const set = (v: Partial<View>) => { view = { ...view, ...v, ...(v.at !== undefined && { moreOfMine: more(v.at) }) }; for (const f of [...watchers]) f() }
  const level = (n: number) => { for (const f of [...ears]) f(n) }
  const mine = (i: Item): i is LineItem => isMine(i, me) && !!spoken(i)

  const openGate = () => { const g = gate; gate = undefined; g?.open() }
  const quiet = () => {
    run++
    hearing++
    silences = 0
    hurry = false
    answer = undefined
    typedLine = undefined
    tapped = undefined
    openGate()
    deps.audio?.abandon?.()
    deps.player.stop()
    deps.listener?.cancel()
    level(0)
  }
  const check = (r: number) => { if (r !== run) throw new Stale() }
  const steady = async (r: number) => { while (gate) await gate.wait; check(r) }
  /** A silence that a pause can hold. */
  const rest = async (ms: number, r: number) => { for (let left = ms; left > 0; left -= 250) { await sleep(Math.min(250, left)); await steady(r) } }
  /** Starts a fresh run, dropping whatever was going on. */
  const launch = (work: (r: number) => Promise<void>) => {
    quiet()
    if (view.trouble) set({ trouble: undefined })
    const r = run
    work(r).catch(e => {
      if (e instanceof Stale || r !== run) return
      // If this happened during a pause, nothing is waiting behind it any more: playing on means starting the line again.
      openGate()
      set({ phase: 'trouble', trouble: e instanceof Error && e.message ? e.message : 'Something went wrong. Try that line again.' })
    })
  }

  // ---- sound ----

  const clips = (list: Item[], includeMe: boolean, directions = settings.readDirections) =>
    planScene(list, play, { ...settings, readDirections: directions }, { includeMe })

  async function sound(p: PlanItem, r: number, still = () => check(r)) {
    const ready = async () => { while (gate) await gate.wait; still() }
    let blob: Blob | undefined
    if (p.voice && deps.audio && savedOnly) blob = await deps.audio.saved?.(p).catch(() => undefined)
    else if (p.voice && deps.audio) {
      const slow = setTimeout(() => { if (r === run && view.phase === 'playing') set({ phase: 'loading' }) }, 350)
      try {
        blob = await deps.audio.ensure(p)
      } catch (e) {
        still()
        const kind = (e as { kind?: string }).kind
        // A bad key or no credits won't mend itself mid-scene, so stop asking and keep the scene going. A lost connection often does.
        if (kind && ['bad-key', 'no-permission', 'out-of-credits', 'needs-paid-plan'].includes(kind)) savedOnly = true
        blob = await deps.audio.saved?.(p).catch(() => undefined)
        still()
        if (!blob) set({ notice: `${(e as Error).message} Using this device’s own voice for now.` })
      } finally { clearTimeout(slow) }
    }
    await ready()
    still()
    if (view.phase === 'loading') set({ phase: 'playing' })
    const rate = rateFor(settings.speed, p.pace)
    if (blob) await deps.player.play(blob, { rate })
    else await deps.player.speak(p.plain, p.brief, p.voiceIndex, rate)
    still()
  }
  async function perform(item: Item, r: number, includeMe = false) {
    for (const p of clips([item], includeMe)) await sound(p, r)
  }
  const fetchAhead = (list: Item[], includeMe: boolean) => { if (!savedOnly) void deps.audio?.prefetch(clips(list, includeMe), 4) }
  const readyAhead = (from: number) => fetchAhead(items.slice(from, from + 10), mode === 'listen' && !cfg.gap)

  // ---- listening ----

  /** They've probably walked away. */
  const walkedOff = () => set({ phase: 'paused', notice: 'I stopped because I couldn’t hear you. Press play when you’re ready.' })

  /** Waits for the actor. Resolves with what was heard, or typed. */
  async function hearThem(line: LineItem, text: string, r: number, onSpoken?: (ms: number) => void): Promise<string> {
    await steady(r)
    // Whoever else was waiting out the same pause may have taken the scene elsewhere.
    check(r)
    hurry = false
    set({ phase: 'yours', partial: '' })
    if (!deps.listener) return new Promise<string>(ok => { typedLine = ok })
    // A direction in the middle ("He sits.") or a second speech run on is a silence that belongs there.
    const says = line.segs.map(s => s.k === 'say' && !!s.t.trim()), whole = countWords(spoken(line)), many = countWords(text)
    const pauses = many > whole || (many === whole && says.slice(says.indexOf(true), says.lastIndexOf(true)).includes(false))
    const heard = await deps.listener.start({
      expectedWords: Math.max(1, countWords(text)), names: namesIn(text, play), pauses,
      onLevel: n => { if (r === run) level(n) },
      onPartial: t => { if (r === run) set({ partial: t }) },
      onSpoken: ms => { if (r === run) { onSpoken ? onSpoken(ms) : set({ phase: 'checking' }) } },
    })
    if (heard.cancelled) throw new Stale()
    unclear = !heard.said && !!heard.spoke && countWords(text) <= 2
    return saidOnce(heard.said, text)
  }

  const record = (line: LineItem, g: Grade, prompted: boolean, go: Go) => {
    const result: Result = { line, grade: g, prompted }
    // Marks for the line before can land after this one was prompted, and what they had of it still counts.
    if (carry.id === line.id) carry = { id: '', text: '' }
    cfg.onAttempt?.(line, { at: now(), mode, score: g.score, said: g.said, help: go.help, prompted }, g)
    if (go.n < (newest.get(line.id) ?? 0)) return result
    newest.set(line.id, go.n)
    // Being asked to take a line again stays up until that line is in. Marks being read stay put too.
    set({ ...(!answer && { last: result }), ...((view.notice !== AGAIN || missed === line.id) && { notice: undefined }), results: [...view.results.filter(x => x.line.id !== line.id || drill), result] })
    return result
  }
  /** With the part they had before calling for the rest: some carry on from there and some start again. */
  const joined = (line: LineItem, text: string, said: string) => {
    if (!said || carry.id !== line.id) return said
    const full = `${carry.text} ${said}`
    return mark(text, said).score > mark(text, full).score ? said : full
  }
  /** Words I gave them that they didn't say back count as said, if the line comes out better for it. */
  const withGiven = (text: string, full: string, had: string, gave: string, said: string, g: Grade) => {
    const on = gave && said ? [had, gave, said].filter(Boolean).join(' ') : '', x = on ? mark(text, on) : g
    // Most of them said back: they had their own go at those words, slips and all.
    const twice = (y: Grade) => y.extras.reduce((a, e) => a + (e.restart ? countWords(e.said) : 0), 0)
    // Joining in on the last few of them is not that, though: "…sold the horse", "sold the horse to that man".
    const list = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean), theirs = list(gave), mine = list(said)
    const overlaps = theirs.some((_, i) => i > 0 && theirs.slice(i).every((w, k) => mine[k] === w))
    // Said back from the first of them: that is their own go at them.
    const echoed = mine.length > 1 && theirs.length > 1 && theirs.slice(0, 3).every((w, i) => i >= mine.length || mine[i] === w)
    return x.score > g.score && !echoed && (overlaps || twice(x) - twice(g) <= countWords(gave) / 2) ? { g: x, full: on } : { g, full }
  }
  const mark = (text: string, said: string) => grade(text, said, { strict: settings.strict, names: namesIn(text, play) })

  async function feedback(r: number): Promise<'again' | 'next'> {
    if (hurry) { hurry = false; return 'next' }
    set({ phase: 'feedback' })
    const how = await new Promise<'again' | 'next'>(ok => { answer = ok })
    check(r)
    return how
  }

  /** Shows the marks for a moment and goes on, unless they ask to hear the line: then it waits. */
  async function flash(ms: number, r: number): Promise<'again' | 'next'> {
    if (hurry) return feedback(r)
    set({ phase: 'feedback' })
    const h = hearing
    await sleep(ms)
    await steady(r)
    check(r)
    return hearing === h ? 'next' : feedback(r)
  }

  /** The speech as it stands in the script when `text` is all of it, so a recording of it is used again. Otherwise just those words. */
  function asWritten(line: LineItem, text: string): LineItem[] {
    if (text === spoken(line)) return [line]
    const turn = drill ? [] : turnFrom(Math.max(0, items.indexOf(line))).lines
    return turn[0] === line && turn.map(spoken).join(' ') === text ? turn : [{ ...line, segs: [{ k: 'say', t: text }] }]
  }

  /** Speaks the opening phrase (or the next few words, if they had some of it), then the whole line the second time. */
  async function giveLine(line: LineItem, text: string, r: number, had = '') {
    const next = Math.min(2, view.reveal + 1) as 1 | 2
    const left = had && restOf(text, had)
    const words = next === 1 ? opening(left || text) : text
    set({ reveal: next, phase: 'playing', given: { text: words, mid: !!left } })
    for (const p of clips(asWritten(line, words), true, false)) await sound(p, r)
  }

  // ---- a scene, straight through ----

  async function scene(r: number, prompted = false) {
    let nudged = false, keep = false
    const lead = prompted ? undefined : leadingLine()
    if (lead) {
      set({ item: lead, before: undefined, at, reveal: 0, partial: '', target: undefined, cue: true, phase: 'playing' })
      const said = perform(lead, r, true)
      readyAhead(at)
      await said
      ledIn = true
    }
    for (; at < items.length; at++) {
      const item = items[at]
      if (!prompted) set({ item, before: lineBefore(items, at), at, reveal: keep ? view.reveal : 0, partial: '', target: undefined, cue: false })
      keep = false
      if (!isLine(item)) {
        set({ phase: 'playing' })
        if (settings.readDirections) await perform(item, r)
        else if (isBeat(item.text)) await rest(700, r)
        check(r)
        continue
      }
      if (!mine(item)) {
        set({ phase: 'playing' })
        // The one being waited for is asked for first.
        const said = perform(item, r)
        readyAhead(at + 1)
        await said
        continue
      }
      if (mode === 'listen') {
        set({ phase: 'playing' })
        if (cfg.gap) await rest(1000 * countWords(spoken(item)) / PACE / settings.speed + 500, r)
        else await perform(item, r, true)
        continue
      }

      if (cfg.live) {
        set({ phase: 'yours', target: undefined })
        readyAhead(at + 1)
        await new Promise<void>(ok => { tapped = ok })
        check(r)
        continue
      }

      // "Beat." between two of my speeches isn't a place to stop: they get said in one go, so they are heard in one go.
      const { lines: turn, end } = settings.readDirections ? { lines: [item], end: at } : turnFrom(at)
      const text = turn.map(spoken).join(' '), here = at, wasPrompted = prompted, had = carry.id === item.id ? carry.text : ''
      prompted = false
      if (turn.length > 1) set({ target: text })
      readyAhead(end + 1)
      const shown = view.reveal, go = newGo()
      // Several speeches in one go: only the ones whose words they were given count as prompted.
      const count = (t: string) => t.split(/\s+/).filter(Boolean).length
      if (!wasPrompted || fed.id !== item.id) fed = { id: item.id, lines: new Set() }
      if (wasPrompted && !(view.given?.mid && !had && fed.lines.size)) {
        const from = had ? count(text) - count(restOf(text, had) || text) : 0, to = shown === 1 && view.given && !(view.given.mid && !had) ? from + count(view.given.text) : Infinity
        let start = 0
        for (const l of turn) { const end = start + count(spoken(l)); if (start < to && end > from) fed.lines.add(l.id); start = end }
      }
      const told = fed.lines, gave = wasPrompted && shown === 1 && view.given && !!view.given.mid === !!had ? view.given.text : ''
      const settle = (said: string) => {
        if (!go.said && r === run) go.help = help
        let full = had ? `${had} ${said}` : said
        let g = mark(text, full)
        // Given the next few words, some carry on and some start the line again.
        if (had && said) { const alone = mark(text, said); if (alone.score > g.score) { g = alone; full = said } }
        if (g.calledForLine || (said && mark(text, said).calledForLine)) return 'line' as const
        // "What is it… line?" Keep the part they had and give them the rest.
        if (LINE_AT_END.test(said) && !LINE_AT_END.test(text) && (g.score < SLIP || restOf(text, full.replace(LINE_AT_END, '')))) { const k = full.replace(LINE_AT_END, ''); return { kept: withGiven(text, k, had, gave, said.replace(LINE_AT_END, ''), mark(text, k)).full } }
        if (!said) return 'nothing' as const
        ;({ g, full } = withGiven(text, full, had, gave, said, g))
        if (turn.length === 1) return record(item, g, wasPrompted, go)
        const parts = shareOut(turn.map(spoken), full).map((mineOnly, n) => record(turn[n], mark(spoken(turn[n]), mineOnly), told.has(turn[n].id), go))
        return parts.reduce((a, b) => (b.grade.score < a.grade.score ? b : a))
      }
      const giveUpAndPrompt = (kept = had) => launch(async r2 => {
        at = here
        carry = { id: item.id, text: kept }
        fed = { id: item.id, lines: told }
        set({ item, before: lineBefore(items, here), at: here, partial: '', target: turn.length > 1 ? text : undefined, reveal: shown })
        await giveLine(item, text, r2, kept)
        await scene(r2, true)
      })

      if (cfg.stopOnSlip || !deps.listener) {
        const out = settle(await hearThem(item, text, r))
        check(r)
        if (unclear) { set({ notice: UNCLEAR }); nudged = false; at = end; continue }
        if (out === 'line') return giveUpAndPrompt()
        if (out === 'nothing') { if (nudge(text, had)) return; at--; prompted = wasPrompted || help !== 'full'; continue }
        nudged = false
        if ('kept' in out) return giveUpAndPrompt(out.kept)
        if (cfg.stopOnSlip && out.grade.score < SLIP) { set({ last: out }); if (await feedback(r) === 'again') { at--; continue } }
        at = end
        continue
      }

      // The scene moves on the moment they stop. Their marks catch up while the next line plays;
      // if it turns out they were asking for the line, the scene comes back to them.
      const moved = await new Promise<'on' | 'nothing' | 'stale'>((ok, no) => {
        let gone = false
        const comeBack = (kept?: string) => { ok('stale'); if (view.phase !== 'finished') void steady(r).then(() => giveUpAndPrompt(kept), () => {}) }
        hearThem(item, text, r, () => { gone = true; go.help = help; go.said = true; pending++; ok('on') }).finally(() => { if (gone) pending-- }).then(said => {
          const out = settle(said)
          // They have pressed something since. What they said still counts.
          if (r !== run) return ok('stale')
          if (out === 'line') comeBack()
          else if (out === 'nothing') {
            // The scene has gone on already. A word or two is easily lost, but a whole line means it was a cough, or the microphone missed it.
            if (gone && view.phase !== 'finished') {
              if (countWords(text) <= 2 || missed === item.id) set({ notice: UNMARKED })
              else {
                missed = item.id
                void steady(r).then(() => launch(async r2 => {
                  at = here
                  fed = { id: item.id, lines: told }
                  set({ item, before: lineBefore(items, here), at: here, partial: '', target: turn.length > 1 ? text : undefined, reveal: shown, cue: false, notice: AGAIN })
                  await scene(r2, wasPrompted)
                }), () => {})
                return ok('stale')
              }
            }
            ok('nothing')
          }
          else if ('kept' in out) comeBack(out.kept)
          else ok('on')
        }, e => {
          if (e instanceof Stale || r !== run) return ok('stale')
          // One line that couldn't be checked shouldn't stop a run.
          if ((e as { audio?: Blob }).audio) { set({ notice: `${(e as Error).message} That line wasn’t marked.` }); ok('on') } else no(e)
        })
      })
      if (moved === 'stale') throw new Stale()
      check(r)
      if (moved === 'nothing') { if (nudge(text, had)) return; at--; prompted = wasPrompted || help !== 'full'; continue }
      nudged = false
      at = end
    }
    await close(r)

    /** First silence: show how it starts. Second: they've probably walked away. */
    function nudge(text: string, had: string): boolean {
      if (nudged) { walkedOff(); return true }
      nudged = keep = true
      // They have the words to go on with already.
      if (had && view.given && view.reveal) { set({ notice: 'I didn’t hear anything. Carry on from where you were.' }); return false }
      set({ reveal: Math.max(1, view.reveal) as 1 | 2, given: { text: opening(text) }, notice: 'I didn’t hear anything, so here’s how it starts.' })
      return false
    }
  }

  /** Lets the last line's marks arrive before showing the summary. */
  async function close(r: number) {
    for (let n = 0; n < 60 && pending; n++) { set({ phase: 'checking' }); await sleep(150); check(r) }
    set({ phase: 'finished', at: drill ? queue.length : items.length })
  }
  /** When a scene opens on my line, the line that comes before it on the night: the end of the last section. */
  function leadingLine(): LineItem | undefined {
    if (at || ledIn || cfg.live || mode === 'listen') return
    const first = items.find(i => isLine(i) && !!spoken(i))
    return first && mine(first) ? leadIn(play, cfg.scene).at(-1) : undefined
  }

  // ---- one line at a time ----

  async function cues(r: number, skipCue = false, prompted = false) {
    let justSaid = ''
    for (; at < queue.length; at++) {
      const { scene: from, line } = queue[at], text = spoken(line)
      const cue = cueFor(from, line.id, me, play)
      // A short cue brings the line before it. If they have only just said that one, they don't need it said back.
      const toPlay = cue.slice(cue.findIndex(c => c.id === justSaid) + 1)
      if (!prompted) set({ item: line, before: cue.at(-1), at, total: queue.length, reveal: 0, partial: '' })
      if (queue[at + 1]) fetchAhead(cueFor(queue[at + 1].scene, queue[at + 1].line.id, me, play).filter(c => isLine(c) && c.id !== line.id), true)
      if (!skipCue) for (const c of toPlay) {
        set({ phase: 'playing', item: c, before: undefined, cue: true })
        await (isLine(c) ? perform(c, r, true) : settings.readDirections ? perform(c, r) : rest(400, r))
      }
      skipCue = false
      set({ item: line, before: cue.at(-1), cue: false })
      // Once Next has been pressed, a check that fails is no reason to stop.
      const go = newGo(), raw = await hearThem(line, text, r).catch(e => { if (hurry && !(e instanceof Stale)) return ''; throw e }), said = joined(line, text, raw)
      let g = mark(text, said)
      let dried = driedAfter(said, text)
      if (dried && prompted && view.reveal === 1 && view.given) dried = withGiven(text, dried, carry.id === line.id ? carry.text : '', view.given.text, ` ${raw}`.replace(LINE_AT_END, '').trim(), mark(text, dried)).full
      if (!dried && !g.calledForLine && prompted && view.reveal === 1 && view.given) g = withGiven(text, said, carry.id === line.id ? carry.text : '', view.given.text, raw, g).g
      if (dried) g.calledForLine = true
      // They have pressed something since. What they said still counts.
      if (r !== run) { if (said && !g.calledForLine) record(line, g, prompted, go); throw new Stale() }
      if (unclear) { set({ notice: UNCLEAR }); prompted = false; justSaid = line.id; silences = 0; continue }
      if (said) silences = 0
      else if (++silences > 2) return walkedOff()
      if (hurry && (!said || g.calledForLine)) { prompted = false; continue }
      if (!said || g.calledForLine) {
        if (dried) carry = { id: line.id, text: dried }
        await giveLine(line, text, r, dried)
        skipCue = true; prompted = true; at--
        continue
      }
      const out = record(line, g, prompted, go)
      prompted = false
      justSaid = line.id
      const fine = g.score >= 95 && !out.prompted
      if (await (fine ? flash(900, r) : feedback(r)) === 'again') { at--; continue }
      if (fine) continue
      const n = tries.get(line.id) ?? 0
      if (n < 2) { tries.set(line.id, n + 1); queue.push(queue[at]) }
    }
    set({ phase: 'finished', at: queue.length })
  }

  /** `told`: they have just been given this step's words, so it carries on from there and earns no credit. */
  async function build(r: number, told = false) {
    for (; at < queue.length; at++, stepAt = 0) {
      const { scene: from, line } = queue[at]
      const steps = buildSteps(spoken(line))
      stepAt = Math.min(stepAt, steps.length - 1)
      const cue = cueFor(from, line.id, me, play)
      for (; stepAt < steps.length; stepAt++) {
        const s = steps[stepAt], final = stepAt === steps.length - 1
        if (!told) {
          set({ item: line, before: cue.at(-1), at, total: queue.length, target: s.text, fade: s.fade, reveal: 0, partial: '', step: { at: stepAt, total: steps.length, label: s.label } })
          if (final) for (const c of cue) if (isLine(c)) { set({ phase: 'playing' }); await perform(c, r, true) }
        }
        let prompted = told, g: Grade, go: Go
        told = false
        for (;;) {
          go = newGo()
          const raw = await hearThem(line, s.text, r), said = joined(line, s.text, raw)
          g = mark(s.text, said)
          let dried = driedAfter(said, s.text)
          if (dried && prompted && view.reveal === 1 && view.given) dried = withGiven(s.text, dried, carry.id === line.id ? carry.text : '', view.given.text, ` ${raw}`.replace(LINE_AT_END, '').trim(), mark(s.text, dried)).full
          if (!dried && !g.calledForLine && prompted && view.reveal === 1 && view.given) g = withGiven(s.text, said, carry.id === line.id ? carry.text : '', view.given.text, raw, g).g
          if (dried) g.calledForLine = true
          if (r !== run) { if (final && said && !g.calledForLine) record(line, g, prompted, go); throw new Stale() }
          if (said || unclear) silences = 0
          else if (++silences > 2) return walkedOff()
          if (unclear || (said && !g.calledForLine)) break
          prompted = true
          if (dried) carry = { id: line.id, text: dried }
          await giveLine(line, s.text, r, dried)
        }
        if (unclear) { set({ notice: UNCLEAR }); continue }
        carry = { id: '', text: '' }
        if (final) record(line, g, prompted, go)
        else set({ last: { line, grade: g, prompted }, notice: undefined })
        if (await (g.score >= 92 ? flash(700, r) : feedback(r)) === 'again') stepAt--
      }
    }
    set({ phase: 'finished', at: queue.length })
  }

  const sameWho = (a: Item, b: Item) => isLine(a) && isLine(b) && a.who.join() === b.who.join()
  /** My speech at i, plus any more by the same character with nothing but unread directions between. Someone playing two parts answers themselves. */
  function turnFrom(i: number): { lines: LineItem[]; end: number } {
    const lines = [items[i] as LineItem]
    let end = i
    for (let j = i + 1; j < items.length; j++) {
      const x = items[j]
      if (mine(x) && sameWho(x, items[i])) { lines.push(x); end = j } else if (isLine(x)) break
    }
    return { lines, end }
  }
  /** Where the turn that i belongs to begins. */
  function turnStart(i: number): number {
    let start = i
    for (let j = i - 1; j >= 0; j--) if (mine(items[j]) && sameWho(items[j], items[i])) start = j; else if (isLine(items[j])) break
    return start
  }
  /** Splits what was heard between consecutive speeches, at whichever word makes both come out best. */
  function shareOut(texts: string[], said: string): string[] {
    if (texts.length === 1) return [said]
    const words = said.split(/\s+/).filter(Boolean), [first, ...rest] = texts
    // Roughly where, by the words that match exactly, then to the word by marking what lies either side. Marking all of it for every cut would hold the page up for seconds.
    const guess = roughCut(first, rest.join(' '), words), NEAR = 12
    const each = (t: string) => t.split(/\s+|(?<=[—–])(?=\S)/).filter(w => /[\p{L}\p{N}]/u.test(w))
    const ends = each(first).slice(-NEAR).join(' '), starts = each(rest.join(' ')).slice(0, NEAR).join(' ')
    let best = { cut: guess, score: -1 }
    for (let cut = Math.max(0, guess - 4); cut <= Math.min(words.length, guess + 4); cut++) {
      const a = mark(ends, words.slice(Math.max(0, cut - NEAR), cut).join(' ')).score, b = mark(starts, words.slice(cut, cut + NEAR).join(' ')).score
      const score = a + b - Math.abs(cut - guess) * 4
      if (score > best.score) best = { cut, score }
    }
    return [words.slice(0, best.cut).join(' '), ...shareOut(rest, words.slice(best.cut).join(' '))]
  }

  const main = (r: number) => mode === 'cues' ? cues(r) : mode === 'build' ? build(r) : scene(r)
  /** Ends the wait after feedback, along with any replay of the line: the microphone may be about to open. */
  const reply = (how: 'again' | 'next') => {
    if (!answer) return false
    const a = answer
    answer = undefined
    hearing++
    deps.player.stop()
    a(how)
    return true
  }
  const current = () => drill ? queue[at]?.line : items[at]

  return {
    view: () => view,
    subscribe(f) { watchers.add(f); return () => { watchers.delete(f) } },
    onLevel(f) { ears.add(f); return () => { ears.delete(f) } },
    start() { launch(main) },
    pause() {
      if (['paused', 'trouble', 'finished'].includes(view.phase) || (view.phase === 'feedback' && answer)) return
      if (view.phase === 'playing' || view.phase === 'loading' || view.phase === 'feedback') {
        let open = () => {}
        gate = { wait: new Promise<void>(ok => { open = ok }), open: () => open() }
        deps.player.pause()
      } else quiet()
      set({ phase: 'paused' })
    },
    resume() {
      // "Hear it", cut short by a call and carrying on by itself. The marks stay up.
      if (view.phase === 'feedback' && answer) return
      set({ notice: undefined })
      if (gate) { set({ phase: 'playing' }); deps.player.resume(); return openGate() }
      // They had been given the words when they stopped. Those stay up, and it still counts as prompted.
      // A nudge after a silence gives nothing away when the words are showing.
      const line = current(), given = view.reveal > (help === 'full' && mode === 'run' ? 1 : 0) && !view.cue && !!line && view.item === line && mine(line) && mode !== 'listen' && !cfg.live
      launch(!given ? main : r => mode === 'cues' ? cues(r, false, true) : mode === 'build' ? build(r, true) : scene(r, true))
    },
    next() {
      set({ notice: undefined })
      if (view.phase === 'feedback' && reply('next')) return
      if (mode === 'cues' && view.phase === 'checking' && !hurry) { hurry = true; return }
      carry = { id: '', text: '' }
      if (!drill && view.cue && leadingLine()) { ledIn = true; return launch(main) }
      if (mode === 'build') { stepAt++; const line = queue[at]; if (line && stepAt >= buildSteps(spoken(line.line)).length) { at++; stepAt = 0 } }
      else at = (wholeTurns && items[at] && mine(items[at]) ? turnFrom(at).end : at) + 1
      launch(main)
    },
    back() {
      set({ notice: undefined })
      carry = { id: '', text: '' }
      if (mode === 'build' && stepAt > 0) stepAt--
      else if (drill) { at = Math.max(0, at - 1); stepAt = 0 }
      else {
        // A line that is only a dash is over at once, so stopping on it would come straight back here.
        do at = Math.max(0, Math.min(items.length, at) - 1); while (at > 0 && !(isLine(items[at]) && spoken(items[at] as LineItem)))
        if (wholeTurns && items[at] && mine(items[at])) at = turnStart(at)
      }
      if (!at) ledIn = false
      launch(main)
    },
    skipToMine() {
      if (drill) return
      set({ notice: undefined })
      carry = { id: '', text: '' }
      ledIn = true
      const past = wholeTurns && items[at] && mine(items[at]) ? turnFrom(at).end : at
      const mineNext = items.findIndex((x, i) => i > past && mine(x))
      if (mineNext < 0) return launch(close)
      const cue = items.findLastIndex((x, i) => i < mineNext && isLine(x) && !!spoken(x))
      at = cue > past ? cue : mineNext
      launch(main)
    },
    finish() { set({ notice: undefined }); launch(close) },
    done() { const t = tapped; tapped = undefined; if (t) t(); else deps.listener?.finish() },
    prompt() {
      // The scene may have run off its end while the last line is still being checked.
      if (!drill && at >= items.length) at = view.at
      const line = current()
      if (!line || !mine(line)) return
      const text = view.target ?? spoken(line)
      launch(async r => {
        await giveLine(line, text, r)
        if (mode === 'cues') await cues(r, true, true)
        else if (mode === 'build') await build(r, true)
        else await scene(r, true)
      })
    },
    again() {
      if (!reply('again')) launch(main)
    },
    hear() {
      const line = view.last?.line ?? current()
      if (!line || !isLine(line)) return
      const text = mode === 'build' ? view.target ?? spoken(line) : spoken(line)
      const r = run, h = ++hearing
      deps.player.stop()
      const still = () => { check(r); if (h !== hearing) throw new Stale() }
      void (async () => { for (const p of clips(asWritten(line, text), true, false)) await sound(p, r, still) })().catch(() => {})
    },
    typed(text) { const t = typedLine; typedLine = undefined; t?.(text) },
    setHelp(h) { if (mode !== 'offbook') { help = h; set({}) } },
    stop() { quiet(); watchers.clear(); ears.clear() },
  }
}

const AGAIN = 'I heard something, but no words. Take that line again.'
const UNMARKED = 'I couldn’t make out that line, so it isn’t marked.'
const UNCLEAR = 'I heard you, but couldn’t make out the word, so that one isn’t marked.'
/** Recognisers can write a short line down twice. Said once or twice, it is the right word. */
export function saidOnce(said: string, text: string): string {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean), want = plain(text), got = plain(said)
  if (!want.length || want.length > 3 || got.length <= want.length || got.length % want.length || got.some((w, i) => w !== want[i % want.length])) return said
  return said.trim().split(/\s+/).slice(0, want.length).join(' ')
}
/** How many of the words said belong to the first speech: the cut that leaves the most words matching, in order, on both sides. Between equals, the one nearest its share. */
export function roughCut(first: string, rest: string, said: string[]): number {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), list = (s: string) => s.split(/\s+/).map(plain).filter(Boolean)
  const a = list(first), b = list(rest), h = said.map(plain)
  /** For each n, how many of `want` turn up in order in the first n of `got`. */
  const runs = (want: string[], got: string[]) => {
    let row = new Uint16Array(got.length + 1)
    for (const w of want) { const next = new Uint16Array(got.length + 1); for (let j = 1; j <= got.length; j++) next[j] = got[j - 1] === w ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]); row = next }
    return row
  }
  const before = runs(a, h), after = runs([...b].reverse(), [...h].reverse()), share = h.length * a.length / Math.max(1, a.length + b.length)
  let best = 0, most = -1
  for (let cut = 0; cut <= h.length; cut++) { const n = before[cut] + after[h.length - cut] - Math.abs(cut - share) / (h.length + 1) / 2; if (n > most) { most = n; best = cut } }
  return best
}
const LINE_AT_END = /[\s,.?!…—-]+(?:(?:sorry|oh|yes|damn|what[’']?s (?:my|the)(?: next)?|can i have (?:my|the)|give me (?:my|the))[\s,.?!…—-]+)*(line|line,? please|prompt(?:,? please)?)(?:[\s,.?!…—-]+(?:sorry|please|line|prompt))*[.?!]*$/i
/** Half a line, then "line?": what they had of it. */
const driedAfter = (said: string, text: string) => (LINE_AT_END.test(said) && !LINE_AT_END.test(text) && restOf(text, said.replace(LINE_AT_END, '')) ? said.replace(LINE_AT_END, '') : undefined)
/** What was still to come when they stopped. They stopped where the opening of the line best holds what they said: the same word may well come round again later. */
export function restOf(text: string, had: string): string {
  const shown = showWords(text), want = toTokens(shown), got = toTokens(showWords(had)).filter(t => !t.filler)
  let row = new Uint16Array(got.length + 1), best = 0, end = -1
  want.forEach((w, i) => {
    const next = new Uint16Array(got.length + 1)
    for (let j = 1; j <= got.length; j++) next[j] = got[j - 1].key === w.key ? row[j - 1] + 1 : Math.max(row[j], next[j - 1])
    row = next
    const fit = row[got.length] - .45 * (i + 1)
    if (fit > best) { best = fit; end = Math.max(...w.at) }
  })
  return shown.slice(end + 1).map(w => w.t + (w.glue ? '' : ' ')).join('').trim()
}
/** Enough to set them going without handing over the whole thing. */
export function opening(text: string): string {
  const words = text.split(' ')
  if (words.length <= 4) return words.slice(0, Math.max(1, Math.ceil(words.length / 2))).join(' ')
  const first = chunkSpeech(text)[0].split(' ')
  return first.slice(0, Math.min(5, first.length, Math.ceil(words.length / 2))).join(' ')
}
function lineBefore(items: Item[], at: number): Item | undefined {
  for (let i = at - 1; i >= 0; i--) if (isLine(items[i])) return items[i]
  return items[at - 1]
}
