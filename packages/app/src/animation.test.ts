import {
  axisCurves,
  migrate,
  setSceneWorkArea,
  emptyDocument,
  setSceneTiming,
  type Character,
  type Transform,
  type TransformKey,
  type TransformLayer,
  type CurveAxis,
} from '@dilemma/core'
import { afterEach, expect, it, vi } from 'vitest'
import {
  activeClip,
  beginTransform,
  keySelection,
  editSelectedLayer,
  newAnimationLayer,
  selectedLayers,
  selectJoints,
  selectObjects,
  deleteObjects,
  selectLayerHeader,
  keyProperty,
  togglePropertyKey,
  toggleObjectHidden,
  toggleAxisKey,
  toggleLayers,
  moveCamera,
  selectLayer,
} from './animation.ts'
import { compileClip, compileSkeleton, sampleClip } from '@dilemma/solve'
import { timelineRows } from './components/timeline-tracks.ts'
import { notify } from './components/viewport-notice.tsx'
import { editor, stepEditHistory } from './editor.ts'
import { useUi } from './ui-store.ts'

vi.mock('./components/viewport-notice.tsx', () => ({ notify: vi.fn() }))

afterEach(() => {
  vi.mocked(notify).mockClear()
  editor.load(emptyDocument())
  useUi.setState(useUi.getInitialState())
})

it('keys edits to animated properties and stages the rest until keyed or a seek', () => {
  const character: Character = {
    id: 'rig',
    name: 'Rig',
    source: { uri: 'rig.glb' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Root',
          parent: -1,
          rest: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  const joint = { characterId: character.id, joint: 0 }
  editor.load({ ...emptyDocument(), characters: [character] })
  selectJoints([joint])
  const ui = useUi.getState()
  ui.setAutoKey(false)
  const sceneTiming = { fps: 24, start: 7, end: 48 }
  editor.run(setSceneTiming(sceneTiming))

  function pose(key: TransformKey) {
    const edit = beginTransform(joint)
    edit.preview(key)
    edit.finish(true)
  }

  pose({ channel: 'translations', value: [1, 2, 3] })
  pose({ channel: 'scales', value: [2, 2, 2] })
  expect(activeClip()).toBeUndefined()
  const posed = useUi.getState().unkeyedTransforms
  const doc = editor.getState().doc
  expect(stepEditHistory('undo')).toBe(true)
  expect(useUi.getState().unkeyedTransforms).toEqual(posed.slice(0, 1))
  expect(editor.getState().doc).toBe(doc)
  expect(stepEditHistory('redo')).toBe(true)
  expect(useUi.getState().unkeyedTransforms).toEqual(posed)

  keySelection()
  expect(activeClip()).toMatchObject(sceneTiming)
  expect(activeClip()?.tracks).toEqual([
    {
      joint: 0,
      translations: { frames: [7], values: [1, 2, 3] },
      scales: { frames: [7], values: [2, 2, 2] },
    },
  ])
  expect(useUi.getState().unkeyedTransforms).toHaveLength(0)

  // Translation has keys now, so editing it keys at once.
  pose({ channel: 'translations', value: [10, 20, 30] })
  expect(activeClip()?.tracks[0]?.translations).toEqual({ frames: [7], values: [10, 20, 30] })
  expect(useUi.getState().unkeyedTransforms).toHaveLength(0)
  // Rotation has none, so the edit stays staged and a seek discards it.
  pose({ channel: 'rotations', value: [0, 0, 1, 0] })
  expect(useUi.getState().unkeyedTransforms).toHaveLength(1)
  expect(activeClip()?.tracks[0]?.rotations).toBeUndefined()
  editor.setPlayhead({ frame: 8 })
  expect(useUi.getState().unkeyedTransforms).toHaveLength(0)
  keySelection()
  expect(activeClip()?.tracks[0]?.translations).toEqual({ frames: [7], values: [10, 20, 30] })
  expect(activeClip()?.tracks[0]?.rotations?.frames).toEqual([8])
  expect(editor.undo()).toBe(true)
  expect(editor.undo()).toBe(true)
  expect(editor.undo()).toBe(true)
  expect(activeClip()).toBeUndefined()
})

it('adds and removes a key on one axis at the playhead', () => {
  const character: Character = {
    id: 'rig',
    name: 'Rig',
    source: { uri: 'rig.glb' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Root',
          parent: -1,
          rest: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  const joint = { characterId: character.id, joint: 0 }
  editor.load({ ...emptyDocument(), characters: [character] })
  selectJoints([joint])
  const edit = beginTransform(joint)
  edit.preview({ channel: 'translations', value: [0, 2, 0] })
  edit.finish(true, true)
  editor.setPlayhead({ frame: 5 })
  const target = { layerId: undefined, joint: 0, property: 'translations', axis: 1 } as const
  toggleAxisKey(target)
  expect(positionY()?.map(({ frame, value }) => [frame, value])).toEqual([
    [0, 2],
    [5, 2],
  ])
  expect(editor.getState().history.steps.at(-1)).toBe('Key position Y at frame 5')
  toggleAxisKey(target)
  expect(positionY()?.map(({ frame }) => frame)).toEqual([0])
})

it('keys a property with no keys at the value it shows, and clears its staged edit', () => {
  const character: Character = {
    id: 'ball',
    name: 'Ball',
    source: { uri: 'primitive:sphere' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Root',
          parent: -1,
          rest: { translation: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  const joint = { characterId: character.id, joint: 0 }
  const clip = {
    id: 'take',
    name: 'Ball',
    characterId: character.id,
    ...emptyDocument().sceneTiming,
    tracks: [],
  }
  editor.load({ ...emptyDocument(), characters: [character], clips: [clip] })
  editor.setPlayhead({ clipId: clip.id, frame: 4 })
  selectJoints([joint])
  const edit = beginTransform(joint)
  edit.preview({ channel: 'translations', value: [2, 1, 0] })
  edit.finish(true)
  expect(useUi.getState().unkeyedTransforms).toHaveLength(1)

  keyProperty({ layerId: undefined, joint: 0, property: 'translations' })
  const position = axisCurves(activeClip()?.tracks[0]?.translations, 'translations')
  expect(position.map((axis) => axis.map(({ frame, value }) => [frame, value]))).toEqual([
    [[4, 2]],
    [[4, 1]],
    [[4, 0]],
  ])
  expect(useUi.getState().unkeyedTransforms).toEqual([])

  // Keying one property leaves another's staged edit in place.
  const rotate = beginTransform(joint)
  rotate.preview({ channel: 'rotations', value: [0, 0.6, 0, 0.8] })
  rotate.finish(true)
  expect(useUi.getState().unkeyedTransforms).toHaveLength(1)
  keyProperty({ layerId: undefined, joint: 0, property: 'scales' })
  expect(useUi.getState().unkeyedTransforms.map(({ key }) => key.channel)).toEqual(['rotations'])
  editor.undo()
  useUi.getState().setUnkeyedTransforms([])

  keyProperty({ layerId: undefined, joint: 0, property: 'scales' })
  const scale = axisCurves(activeClip()?.tracks[0]?.scales, 'scales')
  expect(scale.map((axis) => axis.map(({ value }) => value))).toEqual([[1], [1], [1]])
  expect(editor.getState().history.steps.at(-1)).toBe('Key scale at frame 4')

  // A keyed property's toggle keys every axis at a new frame, then removes them again.
  editor.setPlayhead({ frame: 9 })
  togglePropertyKey({ layerId: undefined, joint: 0, property: 'scales' })
  expect(scaleFrames()).toEqual([
    [4, 9],
    [4, 9],
    [4, 9],
  ])
  togglePropertyKey({ layerId: undefined, joint: 0, property: 'scales' })
  expect(scaleFrames()).toEqual([[4], [4], [4]])
  expect(editor.getState().history.steps.at(-1)).toBe('Remove scale at frame 9')
})

it('hides an object through an undoable command and keeps the lock in UI state', () => {
  const character: Character = {
    id: 'box',
    name: 'Box',
    source: { uri: 'primitive:cube' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Root',
          parent: -1,
          rest: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  editor.load({ ...emptyDocument(), characters: [character] })
  toggleObjectHidden('box')
  expect(editor.getState().doc.characters[0]?.hidden).toBe(true)
  expect(editor.getState().history.steps.at(-1)).toBe('Hide object')
  toggleObjectHidden('box')
  expect(editor.getState().doc.characters[0]?.hidden).toBeUndefined()
  useUi.getState().toggleObjectLock('box')
  expect(useUi.getState().lockedObjects).toEqual(['box'])
  expect(editor.getState().doc.characters[0]).toEqual(character)
  useUi.getState().toggleObjectLock('box')
  expect(useUi.getState().lockedObjects).toEqual([])
})

const scaleFrames = () =>
  axisCurves(activeClip()?.tracks[0]?.scales, 'scales').map((axis) => axis.map((k) => k.frame))

function positionY() {
  return activeClip()?.tracks[0]?.translations?.curves?.[1]
}

it('records the destination clip and frame for first-key and new-layer history steps', () => {
  const character: Character = {
    id: 'rig',
    name: 'Rig',
    source: { uri: 'rig.glb' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Root',
          parent: -1,
          rest: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  editor.load({ ...emptyDocument(), characters: [character] })
  selectJoints([{ characterId: character.id, joint: 0 }])
  editor.setPlayhead({ frame: 13 })
  keySelection()
  const first = activeClip()!
  newAnimationLayer()
  const second = activeClip()!
  expect(second.id).toBe(first.id)
  expect(second.layers?.at(-1)?.name).toBe('Layer 1')
  editor.jump(1)
  expect(editor.getState().playhead).toEqual({ clipId: first.id, frame: 13 })
  editor.jump(2)
  expect(editor.getState().playhead).toEqual({ clipId: second.id, frame: 13 })
})

it('keeps each object’s take and its manual edits when selection changes', () => {
  const cube: Character = {
    id: 'cube',
    name: 'Cube',
    source: { uri: 'primitive:cube' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Object',
          parent: -1,
          rest: { translation: [0, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  const sphere = { ...cube, id: 'sphere', name: 'Sphere', source: { uri: 'primitive:sphere' } }
  const clips = [cube, cube, sphere].map((object, i) => ({
    ...emptyDocument().sceneTiming,
    characterId: object.id,
    id: String(i),
    name: 'Take ' + i,
    tracks: [],
  }))
  editor.load({ ...emptyDocument(), characters: [cube, sphere], clips })
  editor.setPlayhead({ clipId: '1', frame: 42 })
  const joint = { characterId: cube.id, joint: 0 }
  selectJoints([joint])
  useUi.getState().setAutoKey(false)
  const edit = beginTransform(joint)
  edit.preview({ channel: 'scales', value: [2, 1, 1] })
  edit.finish(true)
  editor.run(setSceneWorkArea({ start: 1, end: 20 }))
  selectJoints([{ characterId: sphere.id, joint: 0 }])
  expect(editor.getState().playhead).toEqual({ clipId: '2', frame: 42 })
  expect(migrate(JSON.parse(JSON.stringify(editor.getState().doc))).workArea).toEqual({
    start: 1,
    end: 20,
  })
  expect(useUi.getState().unkeyedTransforms).toHaveLength(1)
  selectJoints([joint])
  expect(editor.getState().playhead).toEqual({ clipId: '1', frame: 42 })
  keySelection()
  expect(activeClip()?.tracks[0]?.scales).toEqual({ frames: [42], values: [2, 1, 1] })
})

const rootOf = (object: Character) => ({ characterId: object.id, joint: 0 })

it('keeps editing a selected object when another joins the selection', () => {
  const cube: Character = {
    id: 'cube',
    name: 'Cube',
    source: { uri: 'primitive:cube' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Object',
          parent: -1,
          rest: { translation: [0, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  const sphere = { ...cube, id: 'sphere', name: 'Sphere', source: { uri: 'primitive:sphere' } }
  const cone = { ...cube, id: 'cone', name: 'Cone', source: { uri: 'primitive:cube' } }
  const clips = [cube, sphere, cone].map((object) => ({
    ...emptyDocument().sceneTiming,
    characterId: object.id,
    id: object.id + '-take',
    name: object.name,
    tracks: [],
  }))
  editor.load({ ...emptyDocument(), characters: [cube, sphere, cone], clips })
  selectJoints([rootOf(sphere)])
  expect(activeClip()?.id).toBe('sphere-take')
  selectJoints([rootOf(sphere), rootOf(cube)])
  expect(activeClip()?.id).toBe('sphere-take')
  // A selection without the edited object switches to the first object picked.
  selectJoints([rootOf(cone), rootOf(cube)])
  expect(activeClip()?.id).toBe('cone-take')
})

it('picks layers with Shift and Cmd and edits them together', () => {
  const character: Character = {
    id: 'rig',
    name: 'Rig',
    source: { uri: 'rig.glb' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Root',
          parent: -1,
          rest: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  editor.load({ ...emptyDocument(), characters: [character] })
  selectJoints([{ characterId: character.id, joint: 0 }])
  for (let n = 0; n < 4; n++) newAnimationLayer()
  // The timeline lists the newest layer first.
  const [d, c, b, a] = activeClip()!
    .layers!.map((layer) => layer.id)
    .toReversed()
  const order = [d!, c!, b!, a!]

  selectLayerHeader(order[0]!)
  selectLayerHeader(order[2]!, 'range')
  expect(selectedLayers()).toEqual(order.slice(0, 3))
  selectLayerHeader(order[1]!, 'toggle')
  expect(selectedLayers()).toEqual([order[0], order[2]])
  selectLayerHeader(order[3]!, 'toggle')
  expect(selectedLayers()).toEqual([order[0], order[2], order[3]])
  expect(useUi.getState().activeTimelineRow?.rowId).toBe(`layer:${order[3]}`)
  selectLayerHeader(order[1]!, 'range')
  expect(selectedLayers()).toEqual(order.slice(1))
  selectLayerHeader(order[1]!)
  expect(selectedLayers()).toEqual([order[1]])

  selectLayerHeader(order[2]!, 'range')
  toggleLayers(order[1]!)
  expect(
    activeClip()!
      .layers!.filter((layer) => layer.muted)
      .map((layer) => layer.id),
  ).toEqual([order[2], order[1]])
  expect(stepEditHistory('undo')).toBe(true)
  expect(activeClip()!.layers!.some((layer) => layer.muted)).toBe(false)

  expect(editSelectedLayer('duplicateLayer')).toBe(true)
  expect(activeClip()!.layers).toHaveLength(6)
  expect(selectedLayers()).toHaveLength(2)
  expect(selectedLayers()).not.toContain(order[1])

  expect(editSelectedLayer('deleteLayer')).toBe(true)
  expect(
    activeClip()!
      .layers!.map((layer) => layer.id)
      .toReversed(),
  ).toEqual(order)
  expect(stepEditHistory('undo')).toBe(true)
  expect(activeClip()!.layers).toHaveLength(6)
})

it('lets go of timeline picks on a joint once any panel picks another joint', () => {
  const character: Character = {
    id: 'rig',
    name: 'Rig',
    source: { uri: 'rig.glb' },
    skeleton: {
      joints: [
        { id: 'root', name: 'Root', parent: -1, rest: rest() },
        { id: 'arm', name: 'Arm', parent: 0, rest: rest() },
      ],
    },
  }
  const clip = {
    id: 'take',
    name: 'Take',
    characterId: character.id,
    ...emptyDocument().sceneTiming,
    tracks: [],
  }
  editor.load({ ...emptyDocument(), characters: [character], clips: [clip] })
  editor.setPlayhead({ clipId: clip.id, frame: 4 })
  const root = { characterId: character.id, joint: 0 }
  const arm = { characterId: character.id, joint: 1 }
  for (const joint of [root, arm]) {
    selectJoints([joint])
    keyProperty({ layerId: undefined, joint: joint.joint, property: 'translations' })
  }
  const row = timelineRows(character, activeClip()!).find((entry) => entry.joint === 0)!
  const pick = () => {
    useUi.setState({
      activeTimelineRow: { clipId: clip.id, rowId: row.id },
      timelineRange: { clipId: clip.id, rowId: row.id, anchor: 4, edge: 4 },
    })
  }

  // The timeline picks the root's row and key, then the root, the way a row click does.
  pick()
  selectJoints([root])
  expect(picks().every(Boolean)).toBe(true)
  // Adding the arm in the viewport or outliner keeps them.
  selectJoints([root, arm])
  expect(picks().every(Boolean)).toBe(true)
  // Picking the arm alone lets them go.
  selectJoints([arm])
  expect(picks()).toEqual([null, null])

  // Picking the whole object lets the joints go, keeps the object's own row, and outlines it.
  pick()
  useUi.setState({ activeTimelineRow: { clipId: clip.id, rowId: 'character' } })
  selectObjects([character.id])
  expect(editor.getState().selection).toEqual({ joints: [], objects: [character.id] })
  expect(picks()).toEqual([{ clipId: clip.id, rowId: 'character' }, null])

  // A scene without the take lets go of picks on its rows.
  selectJoints([root])
  pick()
  editor.load({ ...emptyDocument(), characters: [character] })
  expect(picks()).toEqual([null, null])
})

it('keeps one selected property across the timeline, inspector and viewport tool', () => {
  expect([useUi.getState().selectedProperty, useUi.getState().transformMode]).toEqual([
    'rotations',
    'rotate',
  ])
  // A tool in the viewport picks the property it edits.
  useUi.getState().setTransformMode('translate')
  expect(useUi.getState().selectedProperty).toBe('translations')
  // A property row in the timeline or a section in the inspector picks its tool.
  useUi.getState().selectProperty('scales')
  expect(useUi.getState().transformMode).toBe('scale')
  // The IK row has no tool of its own, so the tool stays.
  useUi.getState().selectProperty('ikTarget')
  expect([useUi.getState().selectedProperty, useUi.getState().transformMode]).toEqual([
    'ikTarget',
    'scale',
  ])
  // Rig setup holds the rotate tool.
  useUi.setState({ transformMode: 'rotate', rigSetup: {} as never })
  useUi.getState().selectProperty('translations')
  expect([useUi.getState().selectedProperty, useUi.getState().transformMode]).toEqual([
    'translations',
    'rotate',
  ])
})

it('lets go of picked curve keys when another take opens', () => {
  const box: Character = {
    id: 'box',
    name: 'Box',
    source: { uri: 'primitive:cube' },
    skeleton: { joints: [{ id: 'root', name: 'Object', parent: -1, rest: rest() }] },
  }
  const ball = { ...box, id: 'ball', name: 'Ball' }
  const clips = [box, ball].map((object) => ({
    ...emptyDocument().sceneTiming,
    characterId: object.id,
    id: object.id + '-take',
    name: 'Take',
    tracks: [],
  }))
  editor.load({ ...emptyDocument(), characters: [box, ball], clips })
  selectJoints([{ characterId: box.id, joint: 0 }])
  // Both objects have a root at joint 0, so the same point would land on the ball's curve.
  const point = { curve: JSON.stringify([null, 0, 'rotations', 0]), frame: 4 }
  useUi.getState().setCurveSelection([point])
  selectJoints([{ characterId: box.id, joint: 0 }])
  expect(useUi.getState().curveSelection).toEqual([point])
  selectJoints([{ characterId: ball.id, joint: 0 }])
  expect(editor.getState().playhead.clipId).toBe('ball-take')
  expect(useUi.getState().curveSelection).toEqual([])
})

it('deletes the objects picked in the outliner or the timeline', () => {
  const box: Character = {
    id: 'box',
    name: 'Box',
    source: { uri: 'primitive:cube' },
    skeleton: {
      joints: [
        {
          id: 'root',
          name: 'Root',
          parent: -1,
          rest: { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
  const rig: Character = { ...box, id: 'rig', name: 'Rig', source: { uri: 'rig.glb' } }
  editor.load({ ...emptyDocument(), characters: [box, rig] })
  expect(deleteObjects()).toBe(false)
  selectObjects(['rig'])
  expect(deleteObjects()).toBe(true)
  expect(editor.getState().doc.characters.map(({ id }) => id)).toEqual(['box'])
  expect(editor.getState().selection.objects).toEqual([])
})

const rest = (): Transform => ({ translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] })

const picks = () => [useUi.getState().activeTimelineRow, useUi.getState().timelineRange]

it('keeps an unkeyed camera move as its rest and keys an animated camera at the move start', () => {
  const cameraRest = {
    translation: [0, 1, 5],
    rotation: [0, 0, 0, 1],
    scale: [1, 1, 1],
  } as Transform
  const camera: Character = {
    id: 'cam',
    name: 'Camera',
    source: { uri: 'primitive:camera' },
    skeleton: { joints: [{ id: 'object', name: 'Object', parent: -1, rest: cameraRest }] },
  }
  const take = { id: 'take', name: 'Camera', characterId: 'cam', fps: 30, start: 0, end: 60 }
  editor.load({ ...emptyDocument(), characters: [camera], clips: [{ ...take, tracks: [] }] })
  moveCamera('cam', [1, 2, 3], [0, 0, 0, 1], 0)
  expect(editor.getState().doc.characters[0]?.skeleton.joints[0]?.rest.translation).toEqual([
    1, 2, 3,
  ])
  editor.undo()
  expect(editor.getState().doc.characters[0]).toEqual(camera)

  // Keys in a lower layer, an empty layer on top: the move keys, the rest stays.
  editor.load({
    ...emptyDocument(),
    characters: [camera],
    clips: [
      {
        ...take,
        tracks: [],
        layers: [
          {
            id: 'base',
            name: 'Base',
            muted: false,
            tracks: [{ joint: 0, translations: { frames: [0], values: [0, 1, 5] } }],
          },
          { id: 'top', name: 'Top', muted: false, tracks: [] },
        ],
      },
    ],
  })
  editor.setPlayhead({ clipId: 'take', frame: 9 })
  moveCamera('cam', [4, 5, 6], [0, 0, 0, 1], 3)
  const { doc } = editor.getState()
  expect(doc.characters[0]?.skeleton.joints[0]?.rest).toEqual(cameraRest)
  const top = doc.clips[0]?.layers?.find(({ id }) => id === 'top')
  const keyed = axisCurves(top?.tracks[0]?.translations, 'translations')
  expect(keyed.map((axis) => axis.map(({ frame, value }) => [frame, value]))).toEqual([
    [[3, 4]],
    [[3, 5]],
    [[3, 6]],
  ])
})

/** A turn about Z, as a quaternion. */
function turn(degrees: number) {
  const half = (degrees * Math.PI) / 360
  return [0, 0, Math.sin(half), Math.cos(half)] as const
}

const layered: Character = {
  id: 'rig',
  name: 'Rig',
  source: { uri: 'rig.glb' },
  skeleton: {
    joints: [
      {
        id: 'root',
        name: 'Root',
        parent: -1,
        rest: { translation: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      },
    ],
  },
}

const blocking = {
  joint: 0,
  translations: { frames: [0], values: [1, 1, 0] },
  rotations: { frames: [0], values: [...turn(90)] },
}

/** Drag the joint through `keys` in a 'Polish' layer over the blocking, and solve the result. */
function dragInLayer(
  polish: Partial<TransformLayer>,
  keys: TransformKey[],
  field?: { axis: CurveAxis; value: number },
) {
  editor.load({
    ...emptyDocument(),
    characters: [layered],
    clips: [
      {
        id: 'take',
        name: 'Take',
        characterId: 'rig',
        fps: 30,
        start: 0,
        end: 10,
        tracks: [],
        layers: [
          { id: 'blocking', name: 'Blocking', muted: false, tracks: [blocking] },
          { id: 'polish', name: 'Polish', muted: false, tracks: [], ...polish },
        ],
      },
    ],
  })
  editor.setPlayhead({ clipId: 'take', frame: 0 })
  const joint = { characterId: 'rig', joint: 0 }
  selectJoints([joint])
  selectLayer('polish')
  useUi.getState().setAutoKey(true)
  for (const key of keys) {
    const edit = beginTransform(joint)
    edit.preview(key)
    edit.finish(true, false, field)
  }
  const clip = activeClip()!
  expect(clip.layers![0]!.tracks).toEqual([blocking])
  const skeleton = compileSkeleton(layered.skeleton)
  const local = skeleton.rest.slice()
  sampleClip(compileClip(clip, skeleton.count), 0, local)
  return {
    keyed: clip.layers![1]!.tracks[0]!,
    translation: [...local.subarray(0, 3)],
    rotation: [...local.subarray(3, 7)],
  }
}

function expectTurn(actual: readonly number[], degrees: number) {
  turn(degrees).forEach((value, axis) => expect(actual[axis]).toBeCloseTo(value, 12))
}

const dragged = [
  { channel: 'translations', value: [2, 1, 0] },
  { channel: 'rotations', value: [...turn(120)] },
] as TransformKey[]

it('keys the offset from the pose below into an additive layer, so the pose stays where it was dragged', () => {
  const { keyed, translation, rotation } = dragInLayer({ mode: 'additive', weight: 0.5 }, dragged)
  // One meter and 30 degrees past the blocking, which a half-weight layer keys twice over.
  expect(keyed.translations).toEqual({ frames: [0], values: [2, 0, 0] })
  expectTurn(keyed.rotations!.values!, 60)
  expect(translation).toEqual([2, 1, 0])
  expectTurn(rotation, 120)
  expect(notify).not.toHaveBeenCalled()
})

it('keys a weighted override layer past the drag, so its blend lands where it was dragged', () => {
  const { keyed, translation, rotation } = dragInLayer({ weight: 0.5 }, dragged)
  // Halfway from the blocking's X of 1 and 90 degrees lands on 2 and 120.
  expect(keyed.translations).toEqual({ frames: [0], values: [3, 1, 0] })
  expectTurn(keyed.rotations!.values!, 150)
  expect(translation).toEqual([2, 1, 0])
  expectTurn(rotation, 120)
})

it('keys an inspector field edit in a weighted layer so the field shows the value typed', () => {
  const typed = [{ channel: 'translations', value: [2, 1, 0] }] as TransformKey[]
  const { keyed, translation } = dragInLayer({ weight: 0.5 }, typed, { axis: 0, value: 2 })
  expect(keyed.translations).toEqual({ frames: [0], values: [3, 1, 0] })
  expect(translation).toEqual([2, 1, 0])
})

it('caps a turn past what a weighted layer can show, keys what plays back, and says so', () => {
  // 120 degrees past the blocking needs a 240 degree offset at half weight, which would blend
  // the short way round to -60. The layer keys its 179 degree cap and plays back half of it.
  const past = [{ channel: 'rotations', value: [...turn(210)] }] as TransformKey[]
  const { keyed, rotation } = dragInLayer({ mode: 'additive', weight: 0.5 }, past)
  expectTurn(keyed.rotations!.values!, 179)
  expectTurn(rotation, 90 + 89.5)
  expect(notify).toHaveBeenCalledWith(
    'Polish at weight 0.5 turns a joint at most 89.5° from the layers below',
  )
})
