/**
 * Runs a rehearsal: plays everyone else, waits for the actor, marks what they said, and decides what comes next.
 * No React and no browser APIs here; sound, microphone and clock are handed in, so whole scenes can be tested.
 */
import { grade, type Grade } from '../core/grade'
import { chunkSpeech, countWords, cueFor } from '../core/practice'
import { isLine, spoken, type Attempt, type Help, type Item, type LineItem, type Mode, type Play, type Scene, type Settings } from '../core/types'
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
  /** How much has been given away: nothing, the opening phrase, all of it. */
  reveal: 0 | 1 | 2
  at: number
  total: number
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
  /** Absent without an ElevenLabs key: the device's own voices are used. */
  audio?: Pick<LineAudio, 'ensure' | 'prefetch'>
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
  const me = play.me ?? ''
  const sleep = deps.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const now = deps.now ?? Date.now
  const { settings } = cfg
  const drill = mode === 'cues' || mode === 'build'
  const items = cfg.scene.items
  const queue = [...(cfg.lines ?? [])]
  const tries = new Map<string, number>()

  let help: Help = mode === 'offbook' ? 'hidden' : cfg.help
  let run = 0
  let at = cfg.from ?? 0
  let stepAt = 0
  let deviceOnly = !deps.audio
  let held: 'playing' | 'yours' | undefined
  let answer: ((how: 'again' | 'next') => void) | undefined
  let typedLine: ((t: string) => void) | undefined
  const watchers = new Set<() => void>(), ears = new Set<(n: number) => void>()
  let view: View = { phase: 'ready', reveal: 0, at: 0, total: drill ? queue.length : items.length, partial: '', results: [], item: drill ? queue[0]?.line : items[at] }

  const set = (v: Partial<View>) => { view = { ...view, ...v }; for (const f of [...watchers]) f() }
  const level = (n: number) => { for (const f of [...ears]) f(n) }
  const mine = (i: Item): i is LineItem => isLine(i) && i.who.includes(me) && !!spoken(i)

  const quiet = () => {
    run++
    answer = undefined
    typedLine = undefined
    held = undefined
    deps.player.stop()
    deps.listener?.cancel()
    level(0)
  }
  const check = (r: number) => { if (r !== run) throw new Stale() }
  /** Starts a fresh run, dropping whatever was going on. */
  const launch = (work: (r: number) => Promise<void>) => {
    quiet()
    const r = run
    work(r).catch(e => {
      if (e instanceof Stale || r !== run) return
      set({ phase: 'trouble', trouble: e instanceof Error && e.message ? e.message : 'Something went wrong. Try that line again.' })
    })
  }

  // ---- sound ----

  const clips = (list: Item[], includeMe: boolean, directions = settings.readDirections) =>
    planScene(list, play, { ...settings, readDirections: directions }, { includeMe })

  async function sound(p: PlanItem, r: number) {
    if (!deviceOnly && p.voice) {
      let blob: Blob | undefined
      const slow = setTimeout(() => { if (r === run && view.phase === 'playing') set({ phase: 'loading' }) }, 350)
      try {
        blob = await deps.audio!.ensure(p)
      } catch (e) {
        check(r)
        const kind = (e as { kind?: string }).kind
        // A bad key or no credits won't mend itself mid-scene, so stop asking and keep the scene going.
        if (kind && ['bad-key', 'no-permission', 'out-of-credits', 'needs-paid-plan', 'network'].includes(kind)) deviceOnly = true
        set({ notice: `${(e as Error).message} Using this device’s own voice for now.` })
      } finally { clearTimeout(slow) }
      check(r)
      if (view.phase === 'loading') set({ phase: 'playing' })
      if (blob) { await deps.player.play(blob, { rate: settings.speed }); check(r); return }
    }
    await deps.player.speak(p.plain, p.brief, p.voiceIndex, settings.speed)
    check(r)
  }
  async function perform(item: Item, r: number, includeMe = false) {
    for (const p of clips([item], includeMe)) await sound(p, r)
  }
  const readyAhead = (from: number) => {
    if (deviceOnly || !deps.audio) return
    void deps.audio.prefetch(clips(items.slice(from, from + 10), mode === 'listen' && !cfg.gap), 4)
  }

  // ---- listening ----

  /** Waits for the actor. Resolves with what was heard, or typed. */
  async function hearThem(line: LineItem, text: string, r: number, onSpoken?: (ms: number) => void): Promise<string> {
    set({ phase: 'yours', partial: '' })
    if (!deps.listener) return new Promise<string>(ok => { typedLine = ok })
    const heard = await deps.listener.start({
      expectedWords: Math.max(1, countWords(text)), names: namesIn(spoken(line), play),
      onLevel: n => { if (r === run) level(n) },
      onPartial: t => { if (r === run) set({ partial: t }) },
      onSpoken: ms => { if (r === run) { onSpoken ? onSpoken(ms) : set({ phase: 'checking' }) } },
    })
    if (heard.cancelled) throw new Stale()
    return heard.said
  }

  const record = (line: LineItem, g: Grade, prompted: boolean) => {
    const result: Result = { line, grade: g, prompted }
    cfg.onAttempt?.(line, { at: now(), mode, score: g.score, said: g.said, help, prompted }, g)
    set({ last: result, results: [...view.results.filter(x => x.line.id !== line.id || drill), result] })
    return result
  }
  const mark = (text: string, said: string) => grade(text, said, { strict: settings.strict, names: namesIn(text, play) })

  async function feedback(r: number): Promise<'again' | 'next'> {
    set({ phase: 'feedback' })
    const how = await new Promise<'again' | 'next'>(ok => { answer = ok })
    check(r)
    return how
  }

  /** Speaks the opening phrase, or the whole line the second time, and shows it. */
  async function giveLine(line: LineItem, text: string, r: number) {
    const next = Math.min(2, view.reveal + 1) as 1 | 2
    set({ reveal: next, phase: 'playing' })
    const words = next === 1 ? opening(text) : text
    for (const p of clips([{ ...line, segs: [{ k: 'say', t: words }] }], true, false)) await sound(p, r)
  }

  // ---- a scene, straight through ----

  async function scene(r: number, prompted = false, carried = '') {
    let nudged = false, keep = false
    for (; at < items.length; at++) {
      const item = items[at]
      if (!prompted) set({ item, before: lineBefore(items, at), at, reveal: keep ? view.reveal : 0, partial: '', target: undefined })
      keep = false
      if (!isLine(item)) {
        set({ phase: 'playing' })
        if (settings.readDirections) await perform(item, r)
        else if (isBeat(item.text)) { await sleep(700); check(r) }
        continue
      }
      if (!mine(item)) {
        set({ phase: 'playing' })
        readyAhead(at + 1)
        await perform(item, r)
        continue
      }
      if (mode === 'listen') {
        set({ phase: 'playing' })
        if (cfg.gap) { await sleep(1000 * countWords(spoken(item)) / PACE / settings.speed + 500); check(r) }
        else await perform(item, r, true)
        continue
      }

      // "Beat." between two of my speeches isn't a place to stop: they get said in one go, so they are heard in one go.
      const { lines: turn, end } = settings.readDirections ? { lines: [item], end: at } : turnFrom(at)
      const text = turn.map(spoken).join(' '), here = at, wasPrompted = prompted, had = carried
      prompted = false
      carried = ''
      if (turn.length > 1) set({ target: text })
      readyAhead(end + 1)
      const settle = (said: string) => {
        const full = had ? `${had} ${said}` : said
        const g = mark(text, full)
        if (g.calledForLine || (said && mark(text, said).calledForLine)) return 'line' as const
        // "What is it… line?" Keep the part they had and give them the rest.
        if (LINE_AT_END.test(said) && !LINE_AT_END.test(text) && g.score < SLIP) return { kept: said.replace(LINE_AT_END, '') }
        if (!said && !had) return 'nothing' as const
        if (turn.length === 1) return record(item, g, wasPrompted)
        const parts = shareOut(turn.map(spoken), full).map((mineOnly, n) => record(turn[n], mark(spoken(turn[n]), mineOnly), wasPrompted))
        return parts.reduce((a, b) => (b.grade.score < a.grade.score ? b : a))
      }
      const giveUpAndPrompt = (kept = '') => launch(async r2 => {
        at = here
        set({ item, before: lineBefore(items, here), at: here, partial: '', reveal: wasPrompted ? view.reveal : 0 })
        await giveLine(item, text, r2)
        await scene(r2, true, kept)
      })

      if (cfg.stopOnSlip || !deps.listener) {
        const out = settle(await hearThem(item, text, r))
        check(r)
        if (out === 'line') return giveUpAndPrompt(had)
        if (out === 'nothing') { if (nudge()) return; at--; prompted = wasPrompted; continue }
        if ('kept' in out) return giveUpAndPrompt(out.kept)
        if (cfg.stopOnSlip && out.grade.score < SLIP) { set({ last: out }); if (await feedback(r) === 'again') { at--; continue } }
        at = end
        continue
      }

      // The scene moves on the moment they stop. Their marks catch up while the next line plays;
      // if it turns out they were asking for the line, the scene comes back to them.
      const moved = await new Promise<'on' | 'nothing' | 'stale'>((ok, no) => {
        hearThem(item, text, r, () => ok('on')).then(said => {
          if (r !== run && run !== r) return ok('stale')
          const out = settle(said)
          if (out === 'line') { giveUpAndPrompt(had); ok('stale') }
          else if (out === 'nothing') ok('nothing')
          else if ('kept' in out) { giveUpAndPrompt(out.kept); ok('stale') }
          else ok('on')
        }, e => {
          if (e instanceof Stale) return ok('stale')
          if (r !== run) return
          // One line that couldn't be checked shouldn't stop a run.
          if ((e as { audio?: Blob }).audio) { set({ notice: `${(e as Error).message} That line wasn’t marked.` }); ok('on') } else no(e)
        })
      })
      if (moved === 'stale') throw new Stale()
      check(r)
      if (moved === 'nothing') { if (nudge()) return; at--; prompted = wasPrompted; continue }
      at = end
    }
    // Let the last line's marks arrive before showing the summary.
    const last = [...items].reverse().find(mine)
    if (mode !== 'listen' && deps.listener && last) for (let n = 0; n < 40 && !view.results.some(x => x.line.id === last.id); n++) { set({ phase: 'checking' }); await sleep(150); check(r) }
    set({ phase: 'finished', at: items.length })

    /** First silence: show how it starts. Second: they've probably walked away. */
    function nudge(): boolean {
      if (nudged) { set({ phase: 'paused', notice: 'I stopped because I couldn’t hear you. Press play when you’re ready.' }); held = undefined; return true }
      nudged = keep = true
      set({ reveal: Math.max(1, view.reveal) as 1 | 2, notice: 'I didn’t hear anything, so here’s how it starts.' })
      return false
    }
  }

  // ---- one line at a time ----

  async function cues(r: number, skipCue = false, prompted = false) {
    for (; at < queue.length; at++) {
      const { scene: from, line } = queue[at], text = spoken(line)
      const cue = cueFor(from, line.id, me)
      if (!prompted) set({ item: line, before: cue.at(-1), at, total: queue.length, reveal: 0, partial: '' })
      if (!skipCue) for (const c of cue) {
        set({ phase: 'playing', item: c, before: undefined })
        await (isLine(c) ? perform(c, r, true) : settings.readDirections ? perform(c, r) : sleep(400))
        check(r)
      }
      skipCue = false
      set({ item: line, before: cue.at(-1) })
      const said = await hearThem(line, text, r)
      check(r)
      const g = mark(text, said)
      if (!said || g.calledForLine) {
        await giveLine(line, text, r)
        skipCue = true; prompted = true; at--
        continue
      }
      const out = record(line, g, prompted)
      prompted = false
      if (g.score >= 95 && !out.prompted) { set({ phase: 'feedback' }); await sleep(900); check(r); continue }
      if (await feedback(r) === 'again') { at--; continue }
      const n = tries.get(line.id) ?? 0
      if (n < 2) { tries.set(line.id, n + 1); queue.push(queue[at]) }
    }
    set({ phase: 'finished', at: queue.length })
  }

  async function build(r: number) {
    for (; at < queue.length; at++, stepAt = 0) {
      const { scene: from, line } = queue[at]
      const steps = buildSteps(spoken(line)), cue = cueFor(from, line.id, me)
      for (; stepAt < steps.length; stepAt++) {
        const s = steps[stepAt], final = stepAt === steps.length - 1
        set({ item: line, before: cue.at(-1), at, total: queue.length, target: s.text, fade: s.fade, reveal: 0, partial: '', step: { at: stepAt, total: steps.length, label: s.label } })
        if (final) for (const c of cue) if (isLine(c)) { set({ phase: 'playing' }); await perform(c, r, true) }
        let said = await hearThem(line, s.text, r)
        check(r)
        let g = mark(s.text, said), prompted = false
        while (!said || g.calledForLine) {
          prompted = true
          await giveLine(line, s.text, r)
          said = await hearThem(line, s.text, r)
          check(r)
          g = mark(s.text, said)
        }
        if (final) record(line, g, prompted)
        else set({ last: { line, grade: g, prompted } })
        if (g.score >= 92) { set({ phase: 'feedback' }); await sleep(700); check(r) }
        else if (await feedback(r) === 'again') stepAt--
      }
    }
    set({ phase: 'finished', at: queue.length })
  }

  /** My speech at i, plus any more of mine that follow with nothing but unread directions between. */
  function turnFrom(i: number): { lines: LineItem[]; end: number } {
    const lines = [items[i] as LineItem]
    let end = i
    for (let j = i + 1; j < items.length; j++) {
      const x = items[j]
      if (mine(x)) { lines.push(x); end = j } else if (isLine(x)) break
    }
    return { lines, end }
  }
  /** Splits what was heard between consecutive speeches, at whichever word makes both come out best. */
  function shareOut(texts: string[], said: string): string[] {
    if (texts.length === 1) return [said]
    const words = said.split(/\s+/).filter(Boolean), [first, ...rest] = texts
    const whole = texts.reduce((n, t) => n + countWords(t), 0), guess = Math.round(words.length * countWords(first) / whole)
    let best = { cut: guess, score: -1 }
    for (let cut = Math.max(0, guess - 12); cut <= Math.min(words.length, guess + 12); cut++) {
      const a = mark(first, words.slice(0, cut).join(' ')).score, b = mark(rest.join(' '), words.slice(cut).join(' ')).score
      const score = a + b - Math.abs(cut - guess) * .01
      if (score > best.score) best = { cut, score }
    }
    return [words.slice(0, best.cut).join(' '), ...shareOut(rest, words.slice(best.cut).join(' '))]
  }

  const main = (r: number) => mode === 'cues' ? cues(r) : mode === 'build' ? build(r) : scene(r)
  const current = () => drill ? queue[at]?.line : items[at]

  return {
    view: () => view,
    subscribe(f) { watchers.add(f); return () => { watchers.delete(f) } },
    onLevel(f) { ears.add(f); return () => { ears.delete(f) } },
    start() { launch(main) },
    pause() {
      if (view.phase === 'playing' || view.phase === 'loading') {
        held = 'playing'
        deps.player.pause()
        set({ phase: 'paused' })
      } else if (view.phase !== 'finished' && view.phase !== 'feedback') { quiet(); set({ phase: 'paused' }) }
    },
    resume() {
      if (held === 'playing') { held = undefined; deps.player.resume(); set({ phase: 'playing', notice: undefined }) }
      else { set({ notice: undefined }); launch(main) }
    },
    next() {
      set({ notice: undefined })
      if (view.phase === 'feedback' && answer) { const a = answer; answer = undefined; return a('next') }
      if (mode === 'build') { stepAt++; const line = queue[at]; if (line && stepAt >= buildSteps(spoken(line.line)).length) { at++; stepAt = 0 } } else at++
      launch(main)
    },
    back() {
      set({ notice: undefined })
      if (mode === 'build' && stepAt > 0) stepAt--
      else if (drill) { at = Math.max(0, at - 1); stepAt = 0 }
      else do at = Math.max(0, at - 1); while (at > 0 && !isLine(items[at]))
      launch(main)
    },
    done() { deps.listener?.finish() },
    prompt() {
      const line = current()
      if (!line || !mine(line)) return
      const text = view.target ?? spoken(line)
      launch(async r => {
        await giveLine(line, text, r)
        if (mode === 'cues') await cues(r, true, true)
        else if (mode === 'build') {
          // Told once, then the same step again without credit for it.
          await build(r)
        } else await scene(r, true)
      })
    },
    again() {
      if (answer) { const a = answer; answer = undefined; a('again') }
      else launch(main)
    },
    hear() {
      const line = view.last?.line ?? current()
      if (!line || !isLine(line)) return
      const text = mode === 'build' ? view.target ?? spoken(line) : spoken(line)
      const r = run
      deps.player.stop()
      void (async () => { for (const p of clips([{ ...line, segs: [{ k: 'say', t: text }] }], true, false)) await sound(p, r) })().catch(() => {})
      if (view.phase === 'feedback') set({ phase: 'feedback' })
    },
    typed(text) { const t = typedLine; typedLine = undefined; t?.(text) },
    setHelp(h) { if (mode !== 'offbook') { help = h; set({}) } },
    stop() { quiet(); watchers.clear(); ears.clear() },
  }
}

const LINE_AT_END = /[\s,.?!…—-]+(line|line please|prompt)[.?!]*$/i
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
