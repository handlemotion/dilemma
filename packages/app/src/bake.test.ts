import { buildRig, rigControls, type Character, type Clip, type Skeleton } from '@dilemma/core'
import {
  compileClip,
  compilePosePreview,
  compileSkeleton,
  createPose,
  LOCAL_STRIDE,
  solvePose,
} from '@dilemma/solve'
import { expect, it } from 'vitest'
import { bakeLimbDrag, bakesToFk } from './bake.ts'

type Vec3 = [number, number, number]

/** A biped with a right arm. `head` adds a head above the chest and fits it to the rig. */
function character(head = false): Character {
  const joints: [parent: number, translation: Vec3][] = [
    [-1, [0, 1, 0]],
    [0, [-0.16, 0, 0]],
    [1, [0, -0.45, 0.09]],
    [2, [0, -0.43, -0.09]],
    [0, [0.16, 0, 0]],
    [4, [0, -0.45, 0.09]],
    [5, [0, -0.43, -0.09]],
    [0, [0, 0.23, 0]],
    [7, [0, 0.23, 0]],
    [8, [0.16, 0, 0]],
    [9, [0.27, -0.08, 0.07]],
    [10, [0.23, -0.07, -0.07]],
    ...(head ? [[8, [0, 0.25, 0]] as [number, Vec3]] : []),
  ]
  const skeleton: Skeleton = {
    joints: joints.map(([parent, translation], index) => ({
      parent,
      id: String(index),
      name: String(index),
      rest: { translation, rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    })),
  }
  const rig = buildRig(skeleton, {
    'spine/hips': 0,
    'spine/chest': 8,
    'leg.L/ik': 3,
    'leg.R/ik': 6,
    'arm.R/ik': 11,
    ...(head && { 'neck/head': 12 }),
  })
  return { id: 'c', name: 'C', source: { uri: 'c.glb' }, skeleton, rig }
}

const clip: Clip = { id: 'k', name: 'A', characterId: 'c', fps: 30, start: 0, end: 30, tracks: [] }

function solved(target: Character, source: Clip | undefined, frame: number) {
  const skeleton = compileSkeleton(target.skeleton, target.rig)
  const pose = createPose(skeleton)
  solvePose(skeleton, source ? compileClip(source, skeleton) : null, frame, pose)
  return { skeleton, pose }
}

function withKeys(keys: ReturnType<typeof bakeLimbDrag>['keys'], base = clip): Clip {
  const tracks = new Map<number, Clip['tracks'][number]>()
  for (const { joint, key } of keys) {
    const track = tracks.get(joint) ?? { joint }
    track[key.channel as 'rotations' | 'translations'] = { frames: [4], values: [...key.value] }
    tracks.set(joint, track)
  }
  return { ...base, tracks: [...tracks.values()] }
}

it('bakes a hand drag into FK keys that play back the dragged pose', () => {
  const target = character()
  const { pose: rest } = solved(target, undefined, 4)
  const hand = rigControls(target.rig).indexOf('arm.R/ik')
  const goal: Vec3 = [
    rest.controlPositions[hand * 3]! - 0.1,
    rest.controlPositions[hand * 3 + 1]! + 0.25,
    rest.controlPositions[hand * 3 + 2]! + 0.1,
  ]
  const baked = bakeLimbDrag(target, undefined, 4, [], {
    joint: 11,
    key: { channel: 'control', control: 'arm.R/ik', value: goal },
  })
  expect(baked.keys.some(({ joint }) => joint === 9 || joint === 10)).toBe(true)
  // The legs belong to other limbs and keep their own FK.
  expect(baked.keys.some(({ joint }) => [1, 2, 3, 4, 5, 6].includes(joint))).toBe(false)
  expect(baked.controlKeys).toEqual([])

  const { pose } = solved(target, withKeys(baked.keys), 4)
  const o = 11 * 16 + 12
  const reached = Math.hypot(
    pose.world[o]! - goal[0],
    pose.world[o + 1]! - goal[1],
    pose.world[o + 2]! - goal[2],
  )
  expect(reached).toBeLessThan(1e-3)
})

it('leaves the look turn out of a limb drag, so playback matches the drag', () => {
  const target = character(true)
  // Half a turn toward a target off to the side: the solve adds this on top of the head's keys.
  const looking: Clip = {
    ...clip,
    controls: { 'neck/look': { frames: [0], values: [0.8, 1.6, 0.4] } },
    lookWeight: [{ frame: 0, value: 0.5, interpolation: 'linear' }],
  }
  const { pose: before } = solved(target, looking, 4)
  const hand = rigControls(target.rig).indexOf('arm.R/ik')
  // Far enough that the chest leans into the reach and carries the head with it.
  const goal: Vec3 = [
    before.controlPositions[hand * 3]! + 0.3,
    before.controlPositions[hand * 3 + 1]! + 0.45,
    before.controlPositions[hand * 3 + 2]! + 0.35,
  ]
  const drag = { joint: 11, key: { channel: 'control', control: 'arm.R/ik', value: goal } } as const
  const skeleton = compileSkeleton(target.skeleton, target.rig)
  const preview = createPose(skeleton)
  solvePose(
    skeleton,
    compileClip(looking, skeleton),
    4,
    preview,
    compilePosePreview(skeleton, [drag]),
  )
  const baked = bakeLimbDrag(target, looking, 4, [], drag)
  expect(baked.keys.some(({ joint }) => joint === 8)).toBe(true)
  expect(baked.keys.some(({ joint }) => joint === 12)).toBe(false)

  const { pose } = solved(target, withKeys(baked.keys, looking), 4)
  // The head's world rotation columns, as the drag showed them.
  for (let i = 12 * 16; i < 12 * 16 + 11; i++)
    expect(pose.world[i]).toBeCloseTo(preview.world[i]!, 6)
})

it('lets an FK edit and an IK drag share the same rotation track', () => {
  const target = character()
  const elbow = 10
  const bent: Clip = {
    ...clip,
    tracks: [{ joint: elbow, rotations: { frames: [4], values: [0, 0, 0.38268343, 0.92387953] } }],
  }
  const { pose: before } = solved(target, bent, 4)
  const hand = rigControls(target.rig).indexOf('arm.R/ik')
  const goal: Vec3 = [
    before.controlPositions[hand * 3]!,
    before.controlPositions[hand * 3 + 1]! + 0.1,
    before.controlPositions[hand * 3 + 2]!,
  ]
  const baked = bakeLimbDrag(target, bent, 4, [], {
    joint: 11,
    key: { channel: 'control', control: 'arm.R/ik', value: goal },
  })
  const elbowKey = baked.keys.find(({ joint }) => joint === elbow)
  expect(elbowKey?.key.channel).toBe('rotations')
  const { pose } = solved(target, withKeys(baked.keys), 4)
  const o = elbow * LOCAL_STRIDE + 3
  elbowKey?.key.value.forEach((value, axis) => expect(pose.local[o + axis]).toBeCloseTo(value, 12))
})

it('keeps legacy clips that animate the IK handle on control keys', () => {
  expect(bakesToFk(undefined, 'arm.R/ik')).toBe(true)
  expect(bakesToFk(undefined, 'arm.R/elbow')).toBe(false)
  const legacy: Clip = {
    ...clip,
    controls: { 'arm.R/ik': { frames: [0], values: [0, 1, 0] } },
  }
  expect(bakesToFk(legacy, 'arm.R/pole')).toBe(false)
  expect(bakesToFk(legacy, 'leg.L/ik')).toBe(true)
})

it('keys FK rotations, not the IK handle, when a hand drag is released', async () => {
  const { editor } = await import('./editor.ts')
  const { useUi } = await import('./ui-store.ts')
  const { activeClip, beginTransform, selectJoints } = await import('./animation.ts')
  const { emptyDocument } = await import('@dilemma/core')
  const target = character()
  editor.load({ ...emptyDocument(), characters: [target] })
  const joint = { characterId: target.id, joint: 11, control: 'arm.R/ik' as const }
  selectJoints([joint])
  useUi.getState().setAutoKey(true)
  const { pose } = solved(target, undefined, 0)
  const hand = rigControls(target.rig).indexOf('arm.R/ik') * 3
  const edit = beginTransform(joint)
  edit.preview({
    channel: 'control',
    control: 'arm.R/ik',
    value: [
      pose.controlPositions[hand]!,
      pose.controlPositions[hand + 1]! + 0.2,
      pose.controlPositions[hand + 2]!,
    ],
  })
  edit.finish(true)
  const keyed = activeClip()
  expect(keyed?.controls?.['arm.R/ik']).toBeUndefined()
  expect(keyed?.tracks.some((track) => track.joint === 10 && track.rotations)).toBe(true)
  editor.load(emptyDocument())
  useUi.setState(useUi.getInitialState())
})

it('keys a chest the clip drives through its control on that control', () => {
  const target = character()
  const chestDriven: Clip = {
    ...clip,
    controls: { 'spine/chest': { frames: [4], values: [0, 0, 0, 1] } },
  }
  const { pose: before } = solved(target, chestDriven, 4)
  const hand = rigControls(target.rig).indexOf('arm.R/ik') * 3
  const goal: Vec3 = [
    before.controlPositions[hand]! + 0.4,
    before.controlPositions[hand + 1]! + 0.3,
    before.controlPositions[hand + 2]!,
  ]
  const baked = bakeLimbDrag(target, chestDriven, 4, [], {
    joint: 11,
    key: { channel: 'control', control: 'arm.R/ik', value: goal },
  })
  expect(baked.keys.some(({ joint }) => joint === 8)).toBe(false)
  const replay: Clip = { ...withKeys(baked.keys), controls: { ...chestDriven.controls } }
  for (const key of baked.controlKeys) {
    replay.controls![key.control] = { frames: [4], values: [...key.value] }
  }
  const { pose: after } = solved(target, replay, 4)
  const preview = createPose(compileSkeleton(target.skeleton, target.rig))
  const skeleton = compileSkeleton(target.skeleton, target.rig)
  solvePose(
    skeleton,
    compileClip(chestDriven, skeleton),
    4,
    preview,
    compilePosePreview(skeleton, [
      { joint: 11, key: { channel: 'control', control: 'arm.R/ik', value: goal } },
    ]),
  )
  const o = 11 * 16 + 12
  const drift = Math.hypot(
    after.world[o]! - preview.world[o]!,
    after.world[o + 1]! - preview.world[o + 1]!,
    after.world[o + 2]! - preview.world[o + 2]!,
  )
  expect(drift).toBeLessThan(1e-3)
})

it('commits a staged hand drag as FK keys when the handle is keyed by hand', async () => {
  const { editor } = await import('./editor.ts')
  const { useUi } = await import('./ui-store.ts')
  const { activeClip, beginTransform, keySelection, selectJoints } = await import('./animation.ts')
  const { emptyDocument } = await import('@dilemma/core')
  const target = character()
  editor.load({ ...emptyDocument(), characters: [target] })
  const joint = { characterId: target.id, joint: 11, control: 'arm.R/ik' as const }
  selectJoints([joint])
  useUi.getState().setAutoKey(false)
  useUi.getState().setTransformMode('ik')
  const { pose } = solved(target, undefined, 0)
  const hand = rigControls(target.rig).indexOf('arm.R/ik') * 3
  const edit = beginTransform(joint)
  edit.preview({
    channel: 'control',
    control: 'arm.R/ik',
    value: [
      pose.controlPositions[hand]!,
      pose.controlPositions[hand + 1]! + 0.2,
      pose.controlPositions[hand + 2]!,
    ],
  })
  edit.finish(true)
  expect(activeClip()).toBeUndefined()
  expect(useUi.getState().unkeyedTransforms.length).toBeGreaterThan(0)
  keySelection()
  const keyed = activeClip()
  expect(keyed?.controls?.['arm.R/ik']).toBeUndefined()
  expect(keyed?.tracks.some((track) => track.joint === 10 && track.rotations)).toBe(true)
  editor.load(emptyDocument())
  useUi.setState(useUi.getInitialState())
})

it('leaves joints the drag did not move unkeyed when their rest rotation is not unit length', () => {
  const target = character()
  const s = Math.SQRT1_2 * 0.99995
  target.skeleton.joints.push({
    parent: 8,
    id: 'helper',
    name: 'helper',
    rest: { translation: [0.1, 0, 0], rotation: [0, 0, s, s], scale: [1, 1, 1] },
  })
  const { pose: rest } = solved(target, undefined, 4)
  const foot = rigControls(target.rig).indexOf('leg.L/ik')
  const baked = bakeLimbDrag(target, undefined, 4, [], {
    joint: 3,
    key: {
      channel: 'control',
      control: 'leg.L/ik',
      value: [
        rest.controlPositions[foot * 3]!,
        rest.controlPositions[foot * 3 + 1]! + 0.2,
        rest.controlPositions[foot * 3 + 2]! + 0.1,
      ],
    },
  })
  expect(baked.keys.length).toBeGreaterThan(0)
  expect(baked.keys.map(({ joint }) => joint)).not.toContain(12)
})

it('resets a hips rotation made with E, and labels the step', async () => {
  const { editor } = await import('./editor.ts')
  const { useUi } = await import('./ui-store.ts')
  const { activeClip, beginTransform, resetSelection, resetTarget, selectJoints } =
    await import('./animation.ts')
  const { emptyDocument } = await import('@dilemma/core')
  const target = character()
  editor.load({ ...emptyDocument(), characters: [target] })
  const joint = { characterId: target.id, joint: 0, control: 'spine/hips' as const }
  selectJoints([joint])
  useUi.getState().setAutoKey(true)
  const edit = beginTransform(joint)
  edit.preview({ channel: 'rotations', value: [0, Math.SQRT1_2, 0, Math.SQRT1_2] })
  edit.finish(true)
  const hips = () => activeClip()?.tracks.find((track) => track.joint === 0)?.rotations?.values
  expect(hips()?.[1]).toBeCloseTo(Math.SQRT1_2)
  expect(resetTarget(editor.getState())).toBeDefined()
  resetSelection()
  expect(hips()).toEqual([0, 0, 0, 1])
  expect(editor.getState().history.steps.at(-1)).toBe('Reset hips at frame 0')
  editor.load(emptyDocument())
  useUi.setState(useUi.getInitialState())
})
