import { expect, it } from 'vitest'
import { setAxisCurves, setControlKey, setTransformKeys } from './commands.ts'
import { axisCurves, keyChannel, rotationProperty } from './curves.ts'
import { DOCUMENT_VERSION, emptyDocument, type Character, type Skeleton } from './document.ts'
import { Editor } from './editor.ts'
import { migrate } from './migrate.ts'
import { buildRig } from './rig.ts'

const names: [string, number][] = [
  ['root', -1],
  ['hips', 0],
  ['chest', 1],
  ['head', 2],
  ['upperArm', 2],
  ['forearm', 4],
  ['hand', 5],
]
const skeleton: Skeleton = {
  joints: names.map(([name, parent], i) => ({
    id: `j${i}`,
    name,
    parent,
    rest: { translation: [0, 0.2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  })),
}
const rig = buildRig(
  skeleton,
  { 'spine/hips': 1, 'spine/chest': 2, 'neck/head': 3, 'arm.L/ik': 6 },
  true,
)
const character: Character = { id: 'a', name: 'a', source: { uri: 'a.glb' }, skeleton, rig }

function editor() {
  const doc = emptyDocument()
  return new Editor({
    ...doc,
    characters: [character],
    clips: [{ id: 'c', name: 'c', characterId: 'a', fps: 30, start: 0, end: 20, tracks: [] }],
  })
}

const clip = (e: Editor) => e.getState().doc.clips[0]!

function turn(degrees: number): [number, number, number, number] {
  const half = (degrees * Math.PI) / 360
  return [0, Math.sin(half), 0, Math.cos(half)]
}

it('edits a control as curves and keeps keying it as curves', () => {
  const e = editor()
  e.run(setControlKey('c', 0, { channel: 'control', control: 'arm.L/ik', value: [0, 0, 0] }))
  e.run(setControlKey('c', 10, { channel: 'control', control: 'arm.L/ik', value: [1, 2, 3] }))
  const curves = axisCurves(keyChannel(clip(e), 6, 'arm.L/ik'), 'arm.L/ik')
  expect(curves[1].map((key) => key.value)).toEqual([0, 2])

  const eased = curves.map((axis) =>
    axis.map((key) => ({ ...key, interpolation: 'bezier' as const })),
  ) as typeof curves
  e.run(setAxisCurves('c', 6, 'arm.L/ik', eased))
  expect(clip(e).controls?.['arm.L/ik']).toEqual({ curves: eased })

  e.run(setControlKey('c', 20, { channel: 'control', control: 'arm.L/ik', value: [4, 5, 6] }))
  const keyed = clip(e).controls?.['arm.L/ik']
  expect(keyed?.curves?.[2].map(({ frame, value }) => [frame, value])).toEqual([
    [0, 0],
    [10, 3],
    [20, 6],
  ])
  expect(keyed?.curves?.[0][2]?.interpolation).toBe('bezier')

  // Saved and loaded as is, and one undo per edit.
  const doc = e.getState().doc
  expect(migrate(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
  e.undo()
  e.undo()
  expect(clip(e).controls?.['arm.L/ik']?.curves).toBeUndefined()
})

it('keys a rotation control as XYZ degrees nearest the curve it lands on', () => {
  expect(rotationProperty('neck/head')).toBe(true)
  expect(rotationProperty('spine/hips')).toBe(false)
  const e = editor()
  e.run(setControlKey('c', 0, { channel: 'control', control: 'neck/head', value: turn(0) }))
  e.run(setControlKey('c', 10, { channel: 'control', control: 'neck/head', value: turn(170) }))
  const curves = axisCurves(clip(e).controls?.['neck/head'], 'neck/head')
  e.run(setAxisCurves('c', 3, 'neck/head', curves))
  // 190° is -170° as a quaternion, but the key continues the curve instead of flipping.
  e.run(
    setTransformKeys('c', 20, [], [{ channel: 'control', control: 'neck/head', value: turn(190) }]),
  )
  const y = clip(e).controls?.['neck/head']?.curves?.[1].map(({ value }) => value)
  expect(y?.map((value) => Math.round(value))).toEqual([0, 170, 190])
})

it('refuses curves for a control the rig does not map', () => {
  const e = new Editor({
    ...emptyDocument(),
    characters: [{ ...character, rig: buildRig(skeleton, { 'spine/hips': 1 }, true) }],
    clips: [{ id: 'c', name: 'c', characterId: 'a', fps: 30, start: 0, end: 20, tracks: [] }],
  })
  const curves = [[{ frame: 0, value: 1, interpolation: 'linear' }], [], []] as const
  expect(() => e.run(setAxisCurves('c', 3, 'neck/head', structuredClone(curves) as never))).toThrow(
    'Confirm the rig',
  )
})

it('loads a version-fourteen scene with sampled control keys unchanged', () => {
  const controls = { 'spine/hips': { frames: [0, 4], values: [0, 1, 0, 0, 1.2, 0] } }
  const raw = {
    version: 14,
    sceneTiming: { fps: 30, start: 0, end: 10 },
    characters: [character],
    clips: [
      { id: 'c', name: 'c', characterId: 'a', fps: 30, start: 0, end: 10, tracks: [], controls },
    ],
    shots: [{ id: 'shot-1', name: 'SH010', start: 0, end: 10 }],
  }
  const doc = migrate(structuredClone(raw))
  expect(doc.version).toBe(DOCUMENT_VERSION)
  expect(doc.clips[0]?.controls).toEqual(controls)
})
