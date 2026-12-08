import { expect, it } from 'vitest'
import {
  deleteClipKeys,
  moveClipKeys,
  setClipTiming,
  setControlKey,
  setLookWeightKey,
} from './commands.ts'
import { controlKeyFrames, lookWeightAt } from './curves.ts'
import { DOCUMENT_VERSION, emptyDocument, type Character, type Skeleton } from './document.ts'
import { Editor } from './editor.ts'
import { migrate } from './migrate.ts'
import {
  buildRig,
  CONTROL_IDS,
  controlJoint,
  controlKind,
  FK_CONTROLS,
  selectedControl,
} from './rig.ts'

const skeleton: Skeleton = {
  joints: ['hips', 'chest', 'neck', 'head'].map((name, i) => ({
    id: name,
    name,
    parent: i - 1,
    rest: { translation: [0, i ? 0.2 : 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  })),
}
const rig = buildRig(skeleton, { 'spine/hips': 0, 'spine/chest': 1, 'neck/head': 3 }, true)
const character: Character = { id: 'a', name: 'a', source: { uri: 'a.glb' }, skeleton, rig }

function editor() {
  return new Editor({
    ...emptyDocument(),
    characters: [character],
    clips: [{ id: 'c', name: 'c', characterId: 'a', fps: 30, start: 0, end: 20, tracks: [] }],
  })
}

const clip = (e: Editor) => e.getState().doc.clips[0]!
const look = (frame: number, value: [number, number, number]) =>
  setControlKey('c', frame, { channel: 'control', control: 'neck/look', value })

it('adds the look target after every slot the solver already indexes', () => {
  expect(CONTROL_IDS.indexOf('neck/look')).toBe(CONTROL_IDS.length - 1)
  expect(CONTROL_IDS.indexOf(FK_CONTROLS.at(-1)!)).toBe(CONTROL_IDS.length - 2)
  expect(controlKind('neck/look')).toBe('target')
  // It aims the head, so the head pick is all it needs.
  expect(controlJoint(skeleton, rig, 'neck/look')).toBe(3)
  expect(controlJoint(skeleton, buildRig(skeleton, { 'spine/hips': 0 }), 'neck/look')).toBe(
    undefined,
  )
  const ref = { characterId: 'a', joint: 3 }
  expect(selectedControl(skeleton, rig, ref)).toBe('neck/head')
  expect(selectedControl(skeleton, rig, { ...ref, control: 'neck/look' })).toBe('neck/look')
})

it('keys the look target and its weight, and carries the weight with the target’s keys', () => {
  const e = editor()
  e.run(look(0, [0, 1.6, 1]))
  e.run(look(10, [1, 1.6, 1]))
  expect(lookWeightAt(clip(e), 5)).toBe(1)
  e.run(setLookWeightKey('c', 10, 0))
  e.run(setLookWeightKey('c', 4, 1))
  expect(clip(e).lookWeight?.map(({ frame, value }) => [frame, value])).toEqual([
    [4, 1],
    [10, 0],
  ])
  expect(lookWeightAt(clip(e), 7)).toBeCloseTo(0.5, 12)
  expect(controlKeyFrames(clip(e), 'neck/look')).toEqual([0, 4, 10])
  expect(() => e.run(setLookWeightKey('c', 2, 1.5))).toThrow('0 to 1')
  expect(() => e.run(setClipTiming('c', { end: 8 }))).toThrow('include all keys')

  e.run(moveClipKeys('c', [], 4, 10, 2, { controls: ['neck/look'] }))
  expect(clip(e).lookWeight?.map(({ frame }) => frame)).toEqual([6, 12])
  expect(controlKeyFrames(clip(e), 'neck/look')).toEqual([0, 6, 12])

  const doc = e.getState().doc
  expect(migrate(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
  expect(() =>
    migrate({
      ...doc,
      clips: [{ ...clip(e), lookWeight: [{ frame: 0, value: 2, interpolation: 'linear' }] }],
    }),
  ).toThrow()

  e.run(deleteClipKeys('c', [], 5, 20, { controls: ['neck/look'] }))
  expect(clip(e).lookWeight).toBeUndefined()
  expect(controlKeyFrames(clip(e), 'neck/look')).toEqual([0])
  e.undo()
  expect(clip(e).lookWeight).toHaveLength(2)
  expect(clip(e).controls?.['neck/look']).toBeDefined()
  expect(doc.version).toBe(DOCUMENT_VERSION)
})

it('keys a look weight only on a rig with a head', () => {
  const e = new Editor({
    ...emptyDocument(),
    characters: [{ ...character, rig: buildRig(skeleton, { 'spine/hips': 0 }, true) }],
    clips: [{ id: 'c', name: 'c', characterId: 'a', fps: 30, start: 0, end: 20, tracks: [] }],
  })
  expect(() => e.run(setLookWeightKey('c', 0, 1))).toThrow('head')
})
