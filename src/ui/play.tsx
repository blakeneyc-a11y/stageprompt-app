import { useMemo, useRef, useState, type CSSProperties } from 'react'
import { asStaged, countWords, myLines, pickCues, sceneStats, speeches, status } from '../core/practice'
import { called } from '../core/director'
import { isLine, isMine, spoken, uid, type Item, type LineItem, type Play, type Scene } from '../core/types'
import { MyPart, myViews } from './bio'
import { myParts, named, Tile, Who } from './cast'
import { Notes, RunSheet, WhosHere } from './director'
import { gel, PLAIN } from './gels'
import { longest, go, playPath, plural, useKeepScroll, useKeys, usePlay, type Loaded } from './hooks'
import { Bar, Btn, Icon, IconBtn, Note, Segmented, Sheet } from './kit'
import { overall } from './library'
import { lipsFor, Mouth } from './mouth'
import { lastRun, lastScene, StartDrill, useStart } from './scene'
import { ShareSheet } from './share'
import { actingFits } from '../importer/direct'
import { Cast, useBeingCast, useCasting, useHear } from './voices'
import { ItemText } from './words'

const ACTING = [['sections', 'Sections'], ['part', ''], ['speeches', 'Speeches'], ['cast', 'Cast'], ['script', 'Script']] as const
const DIRECTING = [['sections', 'Running order'], ['here', 'Who’s here'], ['notes', 'Notes'], ['cast', 'Cast'], ['script', 'Script']] as const
/** Playing someone, or directing. The part is kept while directing, to go back to. */
const asActor = (me: string[]) => (p: Play): Play => ({ ...p, me, view: undefined })
const asDirector = (p: Play): Play => ({ ...p, view: 'director' })

const NOT_SAVED = 'That couldn’t be saved. This device may be out of room.'

export function PlayPage({ id, tab: asked }: { id: string; tab: string }) {
  const { data, update } = usePlay(id)
  const casting = useCasting(data?.play, update)
  const [swap, setSwap] = useState(false)
  const [share, setShare] = useState(false)
  const [lost, setLost] = useState(false)
  const become = (f: (p: Play) => Play) => { setSwap(false); update(f).then(() => setLost(false), () => setLost(true)) }
  if (data === undefined) return <div className="page"><p className="muted">Opening…</p></div>
  if (!data) return <Gone />
  const { progress } = data, directing = data.play.view === 'director'
  // A director has no lines, so nothing below should treat any as theirs.
  const play = directing ? { ...data.play, me: undefined } : data.play
  const parts = myParts(play), me = parts[0], TABS = directing ? DIRECTING : ACTING
  // An actor has no Notes tab, and a director no Speeches, so switching lands on the first one.
  const tab = TABS.some(([k]) => k === asked) ? asked : 'sections'
  if (!me && !directing) return (
    <div className="page narrow"><header className="top"><IconBtn icon="back" label="Back" onClick={() => go('')} /><h1>Who are you playing?</h1></header>
      {lost && <Note kind="warn">{NOT_SAVED}</Note>}
      <Who play={play} warnings={[]} onPick={me => become(asActor(me))} onDirect={() => become(asDirector)} /></div>
  )
  const t = overall(play, progress)
  const flags = play.scenes.reduce((n, s) => n + s.items.filter(i => i.flag && !i.cut).length, 0)
  return (
    <div className="page" style={{ '--gel': gel(me?.colour ?? 0) } as CSSProperties}>
      <div className={`banner ${TABS.slice(1).some(([k]) => k === tab) ? 'slim' : ''}`}>
        <header className="top"><IconBtn icon="back" label="All plays" onClick={() => go('')} /><span className="spacer" /><IconBtn icon="share" label="Share with the cast" onClick={() => setShare(true)} /><IconBtn icon="gear" label="Settings" onClick={() => go('settings')} /></header>
        <div className="face">{me ? <Mouth lips={lipsFor(me)} colour={me.colour} open={.55} /> : <Mouth colour={0} open={.7} />}</div>
        <h1 style={{ '--long': longest(play.title) } as CSSProperties}>{play.title}</h1>
        <button type="button" className="part" onClick={() => setSwap(true)}>{directing ? <b>You’re directing</b> : <>You’re playing <b>{named(parts.map(c => c.name))}</b></>}</button>
        <div className="sofar">
          {!directing && <><div className="learned"><Bar pct={t.pct} label="Learned so far" /><span>{t.solid} of {plural(t.lines, 'line')} solid</span></div>
          <details className="solid"><summary>What’s solid?</summary><p>{SOLID}</p></details></>}
          <BackTo play={play} progress={progress} />
        </div>
      </div>
      <nav className="tabs" aria-label="Play" ref={showTab}>
        {TABS.map(([k, name]) => <a key={k} href={`#/${playPath(id, k)}`} aria-current={tab === k ? 'page' : undefined}>{name || (parts.length > 1 ? 'My parts' : parts[0].name)}{k === 'script' && flags > 0 && <span className="count">{flags}<span className="vh"> to check</span></span>}</a>)}
      </nav>
      {lost && <Note kind="warn">{NOT_SAVED}</Note>}
      {casting.busy && tab !== 'cast' && <Note>{casting.busy}</Note>}
      {casting.problem && tab !== 'cast' && <Note kind="warn">{casting.problem}</Note>}
      {tab === 'cast' ? <Cast play={play} update={update} casting={casting} /> : tab === 'script' ? <Script play={play} progress={progress} update={update} />
        : directing ? (tab === 'here' ? <WhosHere play={play} /> : tab === 'notes' ? <Notes play={play} update={update} /> : <RunSheet play={play} />)
        : tab === 'speeches' ? <Speeches {...data} /> : tab === 'part' ? <MyPart play={play} update={update} /> : <Sections {...data} />}
      {swap && <Sheet title="Who are you playing?" onClose={() => setSwap(false)}><Who play={play} warnings={[]} onPick={me => become(asActor(me))} onDirect={() => become(asDirector)} /></Sheet>}
      {share && <ShareSheet play={play} onClose={() => setShare(false)} />}
    </div>
  )
}
/** Must match recordAttempt and status in core/practice. */
const SOLID = 'You’ve got the line right, or very nearly, two or three times, and at least once with no prompt and without all the words in front of you. Get it wrong or need a prompt, and it has to be earned back.'

/** Straight back into the run they left, or to the section they were last in. */
function BackTo({ play, progress }: Loaded) {
  const staged = useMemo(() => asStaged(play), [play]), scene = staged.scenes.find(s => s.id === lastScene(play.id))
  const { start, wait, sheet } = useStart(play.id), finding = useBeingCast(play.id)
  // The last section may be one that only the part they had before is in.
  if (!scene || (play.me?.length && !myLines(scene, play.me).length)) return null
  const run = lastRun(staged, scene, progress)
  if (!run) return <a className="btn main carry" href={`#/${playPath(play.id, `scene/${encodeURIComponent(scene.id)}`)}`}><Icon name="play" size={18} /><span>Back to “{called(play, scene)}”</span></a>
  return <><Btn kind="main" className="carry" disabled={wait || finding} onClick={() => void start(run)}><Icon name="play" size={18} /><span>Carry on with “{called(play, scene)}”</span></Btn>{sheet}</>
}
/** An old address for a section the script no longer has. */
export const NoSection = ({ id }: { id: string }) => <div className="page narrow"><h1>That section isn’t in the script any more</h1><Btn kind="main" onClick={() => go(playPath(id), true)}>See all the sections</Btn></div>
export const Gone = () => <div className="page narrow"><h1>That play isn’t on this device</h1><p>If it’s on another one, save it there from the ⋯ menu and add the file here.</p><Btn kind="main" onClick={() => go('')}>Back to your plays</Btn></div>

function Sections({ play, progress }: Loaded) {
  useKeepScroll(`${play.id}/sections`)
  const staged = useMemo(() => asStaged(play), [play])
  const [all, setAll] = useState(false)
  const rows = staged.scenes.map(scene => ({ scene, t: sceneStats(scene, play.me, progress) }))
  const mine = rows.filter(r => r.t.lines), hidden = rows.length - mine.length
  const weak = useMemo(() => {
    const lines = staged.scenes.flatMap(s => myLines(s, play.me).map(line => ({ scene: s, line }))).filter(x => progress.get(x.line.id)?.attempts.length)
    const due = lines.filter(x => status(progress.get(x.line.id)) === 'shaky' || progress.get(x.line.id)!.due <= Date.now())
    const pick = new Set(pickCues(due.map(x => x.line), progress, Date.now(), 12).map(l => l.id))
    return due.filter(x => pick.has(x.line.id))
  }, [staged, progress])
  const face = (id: string) => play.characters.find(c => c.id === id)
  let act = ''
  return (
    <section>
      {weak.length > 0 && (
        <div className="due"><div><h2>{plural(weak.length, 'line')} to go over</h2><p>{weak.length === 1 ? 'You missed it last time, or haven’t said it in a while.' : 'The ones you’ve missed, and some you haven’t said in a while.'}</p></div>
          <StartDrill play={staged} lines={weak} title="Lines to go over" kind="main">{weak.length === 1 ? 'Run it' : 'Run them'}</StartDrill></div>
      )}
      <ol className="sections">
        {(all ? rows : mine).map(({ scene, t }) => {
          const head = scene.act && scene.act !== act ? (act = scene.act) : undefined
          return (
            <li key={scene.id}>
              {head && <h2 className="act">{head}</h2>}
              <a href={`#/${playPath(play.id, `scene/${encodeURIComponent(scene.id)}`)}`} className={t.lines ? '' : 'off'}>
                <h3>{scene.title}</h3>
                {/* As my character sees it. */}
                {(myViews(play, scene)[0]?.view.t ?? scene.summary) && <p>{myViews(play, scene)[0]?.view.t ?? scene.summary}</p>}
                <div className="foot">
                  <span className="faces" aria-hidden="true">{[...new Set(scene.items.filter(isLine).flatMap(l => l.who))].sort((a, b) => Number(!!play.me?.includes(b)) - Number(!!play.me?.includes(a))).slice(0, 6).map(w => { const c = face(w); return c && <Tile key={w} c={c} /> })}</span>
                  {t.lines ? <span className="stat"><Bar pct={t.pct} label="Learned" /><b>{plural(t.lines, 'line')}</b></span> : <span className="muted small">You’re not in it</span>}
                </div>
              </a>
            </li>
          )
        })}
      </ol>
      {hidden > 0 && <Btn onClick={() => setAll(!all)}>{all ? 'Only show sections I’m in' : `Show ${plural(hidden, 'section')} without you`}</Btn>}
    </section>
  )
}

function Speeches({ play, progress }: Loaded) {
  useKeepScroll(`${play.id}/speeches`)
  const staged = useMemo(() => asStaged(play), [play])
  const list = speeches(staged).sort((a, b) => b.words - a.words)
  if (!list.length) return <p>You don’t have any speeches over 40 words. Everything of yours is under Sections.</p>
  return (
    <ul className="speeches">
      {list.map(({ scene, line, words }) => (
        <li key={line.id}>
          <blockquote>{spoken(line)}</blockquote>
          <p className="muted small">{words} words, in “{called(play, scene)}”{line.page ? `, page ${line.page}` : ''}. {status(progress.get(line.id)) === 'solid' ? 'Solid.' : ''}</p>
          <div className="row">
            <StartDrill play={staged} lines={[{ scene, line }]} title="Build it up" mode="build" kind="main" keep>Build it up</StartDrill>
            <StartDrill play={staged} lines={[{ scene, line }]} title="From memory">Try it from memory</StartDrill>
          </div>
        </li>
      ))}
    </ul>
  )
}

function Script({ play, progress, update }: Loaded & { update: (f: (p: Play) => Play) => Promise<void> }) {
  const [want, setOnly] = useState<'all' | 'mine' | 'flags'>('all')
  const [edit, setEdit] = useState<{ scene: Scene; item: Item; after?: string }>()
  const [find, setFind] = useState('')
  const flags = play.scenes.reduce((n, s) => n + s.items.filter(i => i.flag && !i.cut).length, 0)
  // Once the last one is dealt with there is nothing left to filter by.
  // The same goes for "My lines" after switching to directing.
  const only = (want === 'flags' && !flags) || (want === 'mine' && !play.me?.length) ? 'all' : want
  const words = find.trim().toLowerCase()
  const text = (i: Item) => (isLine(i) ? i.segs.map(s => s.t).join(' ') : i.text)
  const show = (i: Item) => (only === 'all' || (only === 'flags' ? !!i.flag && !i.cut : isMine(i, play.me))) && (!words || text(i).toLowerCase().replace(/’/g, "'").includes(words.replace(/’/g, "'")))
  const name = (id: string) => play.characters.find(c => c.id === id)
  return (
    <section className="script">
      <div className="tools">
        <input type="search" placeholder="Find in the script" aria-label="Find in the script" value={find} onChange={e => setFind(e.target.value)} />
        <Segmented label="Show" value={only} onChange={setOnly} options={[{ v: 'all', t: 'Everything' }, ...(play.me ? [{ v: 'mine' as const, t: 'My lines' }] : []), ...(flags ? [{ v: 'flags' as const, t: `To check (${flags})` }] : [])]} />
      </div>
      <p className="muted small">Tap any line to change it, cut it, or fix who says it. Handy when the director’s copy differs from this one.</p>
      {play.scenes.map(s => {
        const items = s.items.filter(show)
        if (!items.length) return null
        return (
          <div key={s.id} className="scene">
            <h2>{s.title}</h2>
            {items.map(i => {
              const st = isMine(i, play.me) ? status(progress.get(i.id)) : undefined
              return (
                <button type="button" key={i.id} className={`it ${i.kind} ${isMine(i, play.me) ? 'mine' : ''} ${i.cut ? 'cut' : ''} ${i.flag ? 'flagged' : ''}`} style={{ '--gel': isLine(i) ? gel(name(i.who[0])?.colour) : PLAIN } as CSSProperties} onClick={() => setEdit({ scene: s, item: i })}>
                  {isLine(i) && <b>{i.who.map(w => name(w)?.name).join(' & ')}{st === 'solid' && <Icon name="check" size={14} />}</b>}
                  <span className="t"><ItemText item={i} /></span>
                  {i.flag && <small className="flag"><Icon name="flag" size={14} />{i.flag}</small>}
                </button>
              )
            })}
          </div>
        )
      })}
      {!play.scenes.some(s => s.items.some(show)) && <p>{words ? 'Nothing in the script matches that.' : 'Nothing to show.'}</p>}
      {edit && <Editor key={edit.item.id} play={play} {...edit} onClose={() => setEdit(undefined)} update={update}
        onAdd={(who, page) => setEdit({ scene: edit.scene, after: edit.item.id, item: { id: uid(), kind: 'line', who: [who], segs: [], page } })} />}
    </section>
  )
}

/** On a narrow phone the tabs run off the side, so the one they're on is brought into view. */
const showTab = (nav: HTMLElement | null) => { const on = nav?.querySelector<HTMLElement>('[aria-current]'); if (nav && on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2 }

/** In the editor, directions inside a line are written in [square brackets]. */
const toText = (l: LineItem) => l.segs.map(s => (s.k === 'dir' ? `[${s.t.replace(/^\s*[([]|[)\]]\s*$/g, '')}]` : s.t)).join(' ')
export const toSegs = (t: string): LineItem['segs'] => t.split(/(\[[^\]]*\])/).map(x => x.trim()).filter(Boolean).map(x => (/^\[.*\]$/s.test(x) ? { k: 'dir' as const, t: `(${x.slice(1, -1).trim()})` } : { k: 'say' as const, t: x }))

/** `after` is set when the line is a new one, to go in below that item. Nothing is added until it's saved. */
function Editor({ play, scene, item, after, onClose, onAdd, update }: { play: Play; scene: Scene; item: Item; after?: string; onClose: () => void; onAdd: (who: string, page?: number) => void; update: (f: (p: Play) => Play) => Promise<void> }) {
  const [text, setText] = useState(isLine(item) ? toText(item) : item.text)
  const [who, setWho] = useState(isLine(item) ? item.who[0] : '')
  const [acting, setActing] = useState(isLine(item) ? item.acting ?? spoken(item) : '')
  const { hear, busy, said } = useHear(play), keys = useKeys()
  const [tries, setTries] = useState(0)
  const [problem, setProblem] = useState('')
  const change = (f: (items: Item[]) => Item[], then = onClose) => update(p => ({ ...p, scenes: p.scenes.map(s => (s.id === scene.id ? { ...s, items: f(s.items) } : s)) }))
    .then(then, () => setProblem('That couldn’t be saved. This device may be out of room.'))
  /** Whatever else they had changed goes in too. */
  const swap = (next: Partial<Item>) => change(items => items.map(i => (i.id === item.id ? { ...(touched && text.trim() ? edited(i) : i), ...next, flag: undefined } as Item : i)))
  const same = isLine(item) && text.trim() === toText(item), take = (isLine(item) ? item.take ?? 0 : 0) + tries
  const sameWords = isLine(item) ? same && who === item.who[0] : !who && text.trim() === item.text.trim()
  const touched = !sameWords || (isLine(item) && acting.trim() !== (item.acting ?? spoken(item)).trim()) || tries > 0
  /** One tap, one change: a second before the first is saved would add a line twice, or pay for two takes. */
  const working = useRef(false)
  const once = (f: () => unknown) => async () => { if (working.current) return; working.current = true; try { await f() } finally { working.current = false } }
  const edited = (i: Item): Item => {
    const t = text.trim(), base = { id: i.id, page: i.page, cut: i.cut }
    if (!who) return { ...base, kind: 'dir', text: t }
    const next: LineItem = { ...base, kind: 'line', who: isLine(item) && who === item.who[0] ? item.who : [who], segs: isLine(item) && same ? item.segs : toSegs(t), ...(take && { take }) }
    // The box starts as the plain words. Saved like that, a line that has never had notes would count as having them.
    const noted = (isLine(item) && !!item.acting) || ![spoken(next), isLine(item) && spoken(item)].includes(acting.trim())
    return noted && actingFits(next, acting) ? { ...next, acting: acting.trim() } : next
  }
  const save = () => {
    if (after) return text.trim() ? change(items => (items.some(i => i.id === item.id) ? items : items.flatMap(i => (i.id === after ? [i, edited(item)] : [i])))) : onClose()
    if (!text.trim()) return swap({ cut: true })
    return change(items => items.map(i => (i.id === item.id ? edited(i) : i)))
  }
  /** The voice has another go at it, and the sheet stays open to judge it. */
  const retake = async () => {
    const next = { ...edited(item), take: take + 1 } as LineItem
    // Only once the new one is in: with no credits or no signal the old take is still the one to use.
    await hear(next, item.id, async () => {
      setTries(tries + 1)
      // New words wait for Save.
      if (sameWords) await change(items => items.map(i => (i.id === item.id && isLine(i) ? { ...i, take: next.take, ...(next.acting && { acting: next.acting }) } : i)), () => {})
    })
  }
  const addAfter = () => {
    const next = () => onAdd(who || (play.me?.[0] ?? play.characters[0].id), item.page)
    // Whatever they had already changed here is kept.
    return !touched || !text.trim() ? next() : change(items => items.map(i => (i.id === item.id ? edited(i) : i)), next)
  }
  return (
    <Sheet title={after ? 'Add a line' : isLine(item) ? 'Edit this line' : 'Edit this direction'} onClose={onClose}>
      {problem && <Note kind="warn">{problem}</Note>}
      {item.flag && <Note><b>Check this:</b> {item.flag}</Note>}
      {!!item.page && !after && <p className="muted small">Page {item.page}.</p>}
      <label className="field"><span>Who says it</span><select value={who} onChange={e => setWho(e.target.value)}>{play.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="">Nobody: it’s a stage direction</option></select></label>
      <label className="field"><span>{who ? 'The words. Put directions in [square brackets].' : 'The direction'}</span><textarea rows={Math.min(12, 3 + Math.ceil(countWords(text) / 9))} value={text} onChange={e => setText(e.target.value)} /></label>
      {who && !after && !!text.trim() && (
        <details className="acting">
          <summary>How the voice plays it</summary>
          <label className="field"><span>Put acting notes in [square brackets], anywhere in the line.</span><textarea rows={Math.min(10, 2 + Math.ceil(countWords(acting) / 9))} value={acting} onChange={e => setActing(e.target.value)} /></label>
          {!actingFits({ id: '', kind: 'line', who: [who], segs: toSegs(text) }, acting) && <p className="small near">The words here don’t match the line, so the voice will play it without notes.</p>}
          <div className="row"><Btn icon="ear" disabled={busy} onClick={() => void hear(edited(item))}>{busy ? 'Fetching…' : 'Hear it'}</Btn>{!!item.id && keys.elevenlabs && <Btn icon="again" disabled={busy} onClick={once(retake)}>Another take</Btn>}</div>
          {said && <Note kind="warn">{said}</Note>}
        </details>
      )}
      <div className="row">
        <Btn kind="main" onClick={once(save)}>Save</Btn>
        {item.flag && <Btn onClick={once(() => swap({}))}>It’s right as it is</Btn>}
        {!after && <Btn onClick={once(() => swap({ cut: !item.cut }))}>{item.cut ? 'Put it back' : 'Cut it'}</Btn>}
        {!after && <Btn icon="plus" onClick={once(addAfter)}>Add a line after</Btn>}
      </div>
    </Sheet>
  )
}
