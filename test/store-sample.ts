import type { Character, Play } from '../src/core/types'

const who = (id: string, name: string, more: Partial<Character> = {}): Character => ({ id, name, brief: { gender: 'female', age: 'middle', traits: ['dry'] }, colour: 1, ...more })
export const samplePlay = (more: Partial<Play> = {}): Play => ({
  id: 'p1', title: 'The Lamp: A Play', author: 'A. Nobody', me: ['c1'],
  characters: [who('c1', 'Mr. Hale'), who('c2', 'Agnes', { voice: { provider: 'elevenlabs', voiceId: 'v1', name: 'Ada', previewUrl: 'https://example.com/a.mp3', labels: { accent: 'british' } } })],
  scenes: [{
    id: 's1', act: 'Act One', title: 'The kitchen', items: [
      { id: 'd1', kind: 'dir', text: 'Morning.' },
      { id: 'l1', kind: 'line', who: ['c2'], segs: [{ k: 'dir', t: '(Reading)' }, { k: 'say', t: 'Dear sir.' }], page: 3 },
      { id: 'l2', kind: 'line', who: ['c1'], segs: [{ k: 'say', t: 'Is that all it says?' }] },
      { id: 'l3', kind: 'line', who: ['c1', 'c2'], segs: [{ k: 'say', t: 'Oh.' }] },
    ],
  }],
  narrator: { brief: { gender: 'neutral', age: 'middle', traits: [] } },
  createdAt: 100, updatedAt: 200, ...more,
})
