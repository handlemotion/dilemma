import { expect, it } from 'vitest'
import { setContact } from './commands.ts'
import { validContacts, type Contact } from './contact.ts'
import { DOCUMENT_VERSION, emptyDocument, type Character, type Skeleton } from './document.ts'
import { Editor } from './editor.ts'
import { migrate } from './migrate.ts'
import { buildRig } from './rig.ts'

const skeleton: Skeleton = {
  joints: ['hips', 'thigh', 'shin', 'foot'].map((name, i) => ({
    id: name,
    name,
    parent: i - 1,
    rest: { translation: [0, i ? -0.4 : 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  })),
}
const character: Character = {
  id: 'a',
  name: 'a',
  source: { uri: 'a.glb' },
  skeleton,
  rig: buildRig(skeleton, { 'spine/hips': 0, 'leg.L/ik': 3 }, true),
}
const plant: Contact = {
  id: 'plant',
  effector: 'leg.L/ik',
  start: 4,
  end: 8,
  anchor: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
}
const range = { start: 0, end: 20 }

it('accepts whole-frame blends from 0 to 24 and nothing else', () => {
  for (const blendIn of [0, 6, 24]) {
    expect(
      validContacts(
        { ...range, contacts: [{ ...plant, blendIn, blendOut: blendIn }] },
        character.rig,
      ),
    ).toBe(true)
  }
  for (const blend of [-1, 25, 2.5, Number.NaN]) {
    expect(
      validContacts({ ...range, contacts: [{ ...plant, blendIn: blend }] }, character.rig),
    ).toBe(false)
    expect(
      validContacts({ ...range, contacts: [{ ...plant, blendOut: blend }] }, character.rig),
    ).toBe(false)
  }
})

it('edits a contact’s blends as one undoable step and saves them', () => {
  const e = new Editor({
    ...emptyDocument(),
    characters: [character],
    clips: [
      { id: 'c', name: 'c', characterId: 'a', fps: 30, ...range, tracks: [], contacts: [plant] },
    ],
  })
  e.run(setContact('c', 'plant', { ...plant, blendIn: 0, blendOut: 12 }))
  expect(e.getState().doc.clips[0]?.contacts).toEqual([{ ...plant, blendIn: 0, blendOut: 12 }])
  expect(() => e.run(setContact('c', 'plant', { ...plant, blendOut: 30 }))).toThrow()
  const doc = e.getState().doc
  expect(migrate(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
  e.undo()
  expect(e.getState().doc.clips[0]?.contacts).toEqual([plant])
})

it.each([DOCUMENT_VERSION])(
  'loads a version-%i scene whose contacts blend over the default length',
  (version) => {
    const raw = {
      version,
      sceneTiming: { fps: 30, ...range },
      characters: [character],
      clips: [
        { id: 'c', name: 'c', characterId: 'a', fps: 30, ...range, tracks: [], contacts: [plant] },
      ],
      shots: [{ id: 'shot-1', name: 'SH010', ...range }],
    }
    const doc = migrate(structuredClone(raw))
    expect(doc.version).toBe(DOCUMENT_VERSION)
    expect(doc.clips[0]?.contacts).toEqual([plant])
    expect(doc.clips[0]?.lookWeight).toBeUndefined()
    expect(() =>
      migrate({ ...raw, clips: [{ ...raw.clips[0], contacts: [{ ...plant, blendIn: 40 }] }] }),
    ).toThrow()
  },
)
