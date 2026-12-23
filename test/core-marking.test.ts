import { describe, expect, it } from 'vitest'
import { grade } from '../src/core/grade'
import { restOf } from '../src/stage/session'
import { joinPieces } from '../src/voice/listen'

describe('the words still to come when somebody dries', () => {
  const line = 'I took the boat out past the point, and when the wind dropped I sat there under the blanket and the oars in the bottom knocked like somebody wanting in.'
  it.each([
    ['I took the boat out past the point and when the', 'wind dropped'],
    ['I took the boat out past the point um', 'and when'],
    ['took a boat past the point', 'and when'],
    ['uh', 'I took'],
  ])('after “%s” comes “%s”', (had, next) => expect(restOf(line, had).startsWith(next)).toBe(true))
  it('isn’t fooled by a stammer printed later on', () => expect(restOf('We went down past the mill and I—I never saw him again.', 'We went down')).toMatch(/^past the mill/))
  it('has nothing left once it’s all said', () => expect(restOf(line, line)).toBe(''))
})

describe('what recognisers do to a line', () => {
  it.each([
    ['Get out, you old bastard, and shut the fucking door.', 'Get out you old b****** and shut the f****** door'],
    ['Two and a half miles.', '2 1/2 miles'], ['Two and a half miles.', '2 and 1/2 miles'],
    ['Wait ’til Tuesday.', 'Wait until Tuesday'],
  ])('%s heard as %s is right', (t, said) => expect(grade(t, said).score).toBe(100))
  it('still leaves out a note about a noise', () => expect(grade('Come in.', '*door slams* Come in').score).toBe(100))
  it.each(['We looked in the, uh, looked in the shed.', 'Father left the, um, left the keys behind.'])('%s started again from the top is nearly free', t => {
    const w = t.replace(/[.,]/g, '')
    expect(grade(t, `${w.split(' ').slice(0, -1).join(' ')} ${w}`).score).toBeGreaterThanOrEqual(95)
  })
  it('takes a corrected version of everything so far in place of the last one', () => {
    expect(joinPieces(['I want 2', 'I want to go', 'I want to go hope', 'I want to go home now'], true)).toBe('I want to go home now')
    expect(joinPieces(['I want to go home now.', 'I never said that.'])).toBe('I want to go home now. I never said that.')
  })
})

describe('words printed with letters left out', () => {
  it.each([['I lov’d him.', 'I loved him'], ['He’s gone o’er the hill.', "he's gone over the hill"], ['You ne’er came back.', 'you never came back'], ['Y’know, I like it here.', 'you know I like it here'],
    ['It’s jus’ me.', "it's just me"], ['Dammit, Jack.', 'damn it Jack'], ['C’mere.', 'come here'], ['He cry’d for ev’ry pow’r.', 'he cried for every power'], ['G’night.', 'good night'], ['G’night.', 'goodnight'],
  ])('%s heard as %s is right', (t, said) => expect(grade(t, said).score).toBe(100))
  it.each([['He’s here.', 'hers here'], ['I lov’d him.', 'I love him'], ['He can’t.', 'he cant not']])('%s heard as %s is not', (t, said) => expect(grade(t, said).score).toBeLessThan(90))
  it('doesn’t let the same extra word pass twice as a restart', () => expect(grade('Rich, poor, it makes no difference to me.', 'not rich, not poor, it makes no difference to me').score).toBeLessThan(80))
})

describe('accents as they are printed', () => {
  it.each([
    ['’Ello, love. ’Ow’s yer ’ead this mornin’?', 'Hello, love. How’s your head this morning?'],
    ['’E left ’is ’at at ’ome.', 'He left his hat at home.'],
    ['She shoulda told somebody ’fore she went.', 'She should’ve told somebody before she went.'],
    ['He tole me yer leavin’.', 'He told me you’re leaving.'],
    ['You ’member it, ’less I’m wrong.', 'You remember it, unless I’m wrong.'],
    ['I didnae see him, and I cannae help ye.', 'I didn’t see him, and I can’t help you.'],
  ])('%s', (line, said) => { expect(grade(line, said).score).toBeGreaterThanOrEqual(96) })
  it('still minds a different word', () => {
    expect(grade('I left it at the shop.', 'I left it hat the shop.').score).toBeLessThan(100)
    expect(grade('‘Happy birthday,’ he said.', 'Unhappy birthday, he said.').score).toBeLessThan(100)
  })
})

it.each([['He wrote two cheques.', 'He wrote two checks.'], ['Marvellous!', 'Marvelous!'], ['The tyres are flat.', 'The tires are flat.'], ['I practised all night.', 'I practiced all night.'], ['There are draughts everywhere.', 'There are drafts everywhere.'], ['Afterwards we ploughed on.', 'Afterward we plowed on.'], ['We made enquiries.', 'We made inquiries.']])('British on the page, American from the recogniser: %s', (line, said) => {
  expect(grade(line, said).score).toBe(100); expect(grade(said, line).score).toBe(100)
})
