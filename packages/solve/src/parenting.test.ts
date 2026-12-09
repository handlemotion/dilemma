import type { Clip, ParentSpan, PoseKey, Quat, Skeleton, Vec3 } from '@dilemma/core'
import { expect, it } from 'vitest'
import { parentOffset, placeOnParent } from './parenting.ts'
import { compilePosePreview, solvePose, type PosePreview } from './pose.ts'
import { compileClip, compileSkeleton, createPose, WORLD_STRIDE } from './skeleton.ts'

function bone(name: string, parent: number, translation: Vec3) {
  return {
    id: name,
    name,
    parent,
    rest: { translation, rotation: [0, 0, 0, 1] as Quat, scale: [1, 1, 1] as Vec3 },
  }
}

// A body that walks two meters along X and turns a quarter around Y, carrying both hands.
const body: Skeleton = {
  joints: [
    bone('root', -1, [0, 1, 0]),
    bone('arm.L', 0, [0.2, 0.3, 0]),
    bone('hand.L', 1, [0.3, 0, 0.1]),
    bone('arm.R', 0, [-0.2, 0.3, 0]),
    bone('hand.R', 3, [-0.3, 0, 0.1]),
  ],
}
const HAND_L = 2
const HAND_R = 4
const quarter = Math.SQRT1_2
const walk: Clip = {
  id: 'walk',
  name: 'walk',
  characterId: 'body',
  fps: 30,
  start: 0,
  end: 30,
  tracks: [
    {
      joint: 0,
      translations: { frames: [0, 20], values: [0, 1, 0, 2, 1, 0] },
      rotations: { frames: [0, 20], values: [0, 0, 0, 1, 0, quarter, 0, quarter] },
    },
    { joint: 1, rotations: { frames: [0, 20], values: [0, 0, 0, 1, quarter, 0, 0, quarter] } },
  ],
}
const cube: Skeleton = { joints: [bone('object', -1, [0.6, 1.2, 0.2])] }

const bodySkeleton = compileSkeleton(body)
const cubeSkeleton = compileSkeleton(cube)

/** The body solved at a frame, the way the viewport and export solve parents before props. */
function bodyAt(frame: number) {
  const pose = createPose(bodySkeleton)
  solvePose(bodySkeleton, compileClip(walk, bodySkeleton), frame, pose)
  return pose
}

function propAt(clip: Clip, frame: number, pose = createPose(cubeSkeleton), preview?: PosePreview) {
  solvePose(cubeSkeleton, compileClip(clip, cubeSkeleton), frame, pose, preview)
  placeOnParent(
    cubeSkeleton,
    compileClip(clip, cubeSkeleton),
    frame,
    pose,
    (id, at) => (id === 'body' ? bodyAt(at) : null),
    preview,
  )
  return pose
}

const staged = (key: PoseKey) => compilePosePreview(cubeSkeleton, [{ joint: 0, key }])

function cubeClip(parents: ParentSpan[], tracks: Clip['tracks'] = []): Clip {
  return {
    id: 'cube',
    name: 'cube',
    characterId: 'cube',
    fps: 30,
    start: 0,
    end: 30,
    tracks,
    parents,
  }
}

/** The span that keeps the cube where it is at `frame` when it starts riding on `hand` there. */
function grab(prop: Clip, hand: number, start: number, end: number, id = 'grab'): ParentSpan {
  const offset = new Float64Array(7)
  parentOffset(bodyAt(start).world, hand, propAt(prop, start).local, offset)
  return {
    id,
    start,
    end,
    characterId: 'body',
    joint: hand,
    offset: {
      position: [...offset.subarray(0, 3)] as Vec3,
      rotation: [...offset.subarray(3)] as Quat,
    },
  }
}

const position = (world: Float64Array) => [...world.subarray(12, 15)]
const matrix = (world: Float64Array, at = 0) => [
  ...world.subarray(at * WORLD_STRIDE, at * WORLD_STRIDE + 16),
]

/** The axes of a matrix scaled by 2, back at unit length. */
const unit = (m: number[]) => [0, 4, 8].flatMap((c) => m.slice(c, c + 3).map((v) => v / 2))

function expectClose(actual: number[], expected: number[]) {
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 9))
}

const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!

/** The prop's world matrix in the hand's space, which a carried prop keeps. */
function inHand(prop: Float64Array, hand: Float64Array, at: number): number[] {
  const h = matrix(hand, at)
  const p = matrix(prop)
  const d = [p[12]! - h[12]!, p[13]! - h[13]!, p[14]! - h[14]!]
  const axes = [0, 4, 8].map((c) => [h[c]!, h[c + 1]!, h[c + 2]!])
  return [
    ...axes.map((axis) => dot(axis, d)),
    ...[0, 4, 8].flatMap((c) => axes.map((axis) => dot(axis, p.slice(c, c + 3)))),
  ]
}

it('carries a prop on a moving hand at the offset captured when it was picked up', () => {
  const free = cubeClip([])
  const span = grab(free, HAND_L, 0, 30)
  const carried = cubeClip([span])
  // No pop on the frame it is picked up.
  expectClose(position(propAt(carried, 0).world), position(propAt(free, 0).world))
  const held = inHand(propAt(carried, 0).world, bodyAt(0).world, HAND_L)
  for (const frame of [5, 10, 17.5, 20]) {
    const prop = propAt(carried, frame).world
    expectClose(inHand(prop, bodyAt(frame).world, HAND_L), held)
  }
  // It travels with the body, two meters along X.
  expect(
    position(propAt(carried, 20).world)[0]! - position(propAt(carried, 0).world)[0]!,
  ).toBeGreaterThan(1)
})

it('hands a prop from one hand to the other without a jump at the switch frame', () => {
  const free = cubeClip([])
  const left = grab(free, HAND_L, 0, 30, 'left')
  const before = propAt(cubeClip([left]), 12).world
  // The handoff ends the left span the frame before and captures the right hand at 12.
  const ended = { ...left, end: 11 }
  const right = grab(cubeClip([left]), HAND_R, 12, 30, 'right')
  const handed = cubeClip([ended, right])
  expectClose(matrix(propAt(handed, 12).world), matrix(before))
  expectClose(matrix(propAt(handed, 11).world), matrix(propAt(cubeClip([left]), 11).world))
  // From there the right hand carries it.
  const held = inHand(before, bodyAt(12).world, HAND_R)
  expectClose(inHand(propAt(handed, 18).world, bodyAt(18).world, HAND_R), held)
})

it('leaves a dropped prop where it was let go until its next own key', () => {
  const tracks: Clip['tracks'] = [
    { joint: 0, translations: { frames: [0, 25, 30], values: [0.6, 1.2, 0.2, 3, 0, 0, 4, 0, 0] } },
  ]
  const span = grab(cubeClip([], tracks), HAND_L, 0, 10)
  const dropped = cubeClip([span], tracks)
  const letGo = position(propAt(dropped, 10).world)
  for (const frame of [11, 15, 24.5]) expectClose(position(propAt(dropped, frame).world), letGo)
  expectClose(position(propAt(dropped, 25).world), [3, 0, 0])
  expectClose(position(propAt(dropped, 27.5).world), [3.5, 0, 0])
  // A drag that moves the dropped prop shows at once, as the key it will make.
  const moved = staged({ channel: 'translations', value: [7, 0, 0] })
  expectClose(position(propAt(dropped, 15, undefined, moved).world), [7, 0, 0])
  expectClose(
    position(propAt(dropped, 5, undefined, moved).world),
    position(propAt(dropped, 5).world),
  )
  // Before it is picked up, it plays its own keys.
  const early = cubeClip([{ ...span, start: 5, end: 10 }], tracks)
  expectClose(position(propAt(early, 2).world), position(propAt(cubeClip([], tracks), 2).world))
})

it('keeps a dropped prop where it was let go while it is only scaled', () => {
  const span = grab(cubeClip([]), HAND_L, 0, 10)
  const letGo = matrix(propAt(cubeClip([span]), 10).world)
  // Scaling it, staged and then keyed, neither moves nor turns it.
  const grown = matrix(
    propAt(cubeClip([span]), 15, undefined, staged({ channel: 'scales', value: [2, 2, 2] })).world,
  )
  const scaleKey: Clip['tracks'] = [{ joint: 0, scales: { frames: [15], values: [2, 2, 2] } }]
  const keyed = matrix(propAt(cubeClip([span], scaleKey), 15).world)
  for (const shown of [grown, keyed]) {
    expectClose(shown.slice(12, 15), letGo.slice(12, 15))
    expectClose(
      unit(shown),
      [0, 4, 8].flatMap((c) => letGo.slice(c, c + 3)),
    )
  }
})

it('gives the same prop transform for the same frame, whatever was solved before', () => {
  const free = cubeClip([])
  const left = { ...grab(free, HAND_L, 0, 30, 'left'), end: 11 }
  const right = grab(cubeClip([left]), HAND_R, 12, 20, 'right')
  const clip = cubeClip([left, right])
  const frames = [0, 7, 11, 12, 16.25, 20, 26]
  const fresh = frames.map((frame) => matrix(propAt(clip, frame).world))
  const reused = createPose(cubeSkeleton)
  const shuffled = frames.toReversed().map((frame) => matrix(propAt(clip, frame, reused).world))
  expect(shuffled.toReversed()).toEqual(fresh)
  expect(frames.map((frame) => matrix(propAt(clip, frame).world))).toEqual(fresh)
})
