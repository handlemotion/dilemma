import { buildRig, type Clip, type Rig, type Skeleton, type Vec3 } from '@dilemma/core'
import { describe, expect, it } from 'vitest'
import {
  compileClip,
  compileSkeleton,
  createPose,
  jointPosition,
  jointRotation,
  solvePose,
} from './index.ts'

const identity = [0, 0, 0, 1] as const
function humanoid(count = 12) {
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
  ]
  while (joints.length < count) joints.push([8, [0, 0.1, 0]])
  const rig: Skeleton = {
    joints: joints.map(([parent, translation], index) => ({
      parent,
      id: String(index),
      name: String(index),
      rest: { translation, rotation: [...identity], scale: [1, 1, 1] },
    })),
  }
  return compileSkeleton(
    rig,
    buildRig(rig, {
      'spine/hips': 0,
      'spine/chest': 8,
      'leg.L/ik': 3,
      'leg.R/ik': 6,
      'arm.R/ik': 11,
      ...(count > 12 && { 'neck/head': 12 }),
    }),
  )
}

/** 150 joints: toes, three spine joints, clavicles, five four-joint fingers per hand, a tail and hair. */
function denseHumanoid() {
  const joints: [parent: number, translation: Vec3][] = []
  const add = (parent: number, translation: Vec3) => joints.push([parent, translation]) - 1
  const chain = (parent: number, length: number, step: Vec3) => {
    for (let i = 0; i < length; i++) parent = add(parent, step)
    return parent
  }
  const hips = add(-1, [0, 1, 0])
  const feet = [-1, 1].map((side) => {
    const knee = add(add(hips, [side * 0.16, 0, 0]), [0, -0.45, 0.09])
    return add(knee, [0, -0.43, -0.09])
  })
  for (const foot of feet) add(foot, [0, -0.05, 0.12])
  const spine = add(hips, [0, 0.12, 0])
  const chest = add(add(spine, [0, 0.11, 0]), [0, 0.23, 0])
  const head = chain(chest, 2, [0, 0.1, 0])
  const hands = [-1, 1].map((side) => {
    const clavicle = add(chest, [side * 0.04, 0.08, 0])
    const elbow = add(add(clavicle, [side * 0.12, 0, 0]), [side * 0.27, -0.08, 0.07])
    const hand = add(elbow, [side * 0.23, -0.07, -0.07])
    for (let finger = 0; finger < 5; finger++)
      chain(hand, 4, [side * 0.025, 0, 0.01 * (finger - 2)])
    return hand
  })
  chain(hips, 40, [0, 0, -0.03])
  while (joints.length < 150) chain(head, 8, [0, 0.01, -0.02])
  const rig: Skeleton = {
    joints: joints.map(([parent, translation], index) => ({
      parent,
      id: String(index),
      name: String(index),
      rest: { translation, rotation: [...identity], scale: [1, 1, 1] },
    })),
  }
  const skeleton = compileSkeleton(
    rig,
    buildRig(rig, {
      'spine/hips': hips,
      'spine/chest': chest,
      'neck/head': head,
      'arm.L/ik': hands[0]!,
      'arm.R/ik': hands[1]!,
      'leg.L/ik': feet[0]!,
      'leg.R/ik': feet[1]!,
    }),
  )
  return { skeleton, feet, hand: hands[1]!, spine }
}

const base: Clip = {
  id: 'c',
  name: 'Demo',
  characterId: 'test',
  fps: 30,
  start: 0,
  end: 30,
  tracks: [],
}
const left: Vec3 = [-0.16, 0.12, 0]
const right: Vec3 = [0.16, 0.12, 0]

describe('coupled IK and contacts', () => {
  it('shares a long reach across the torso while holding two feet, and solves out of order within budget', () => {
    const skeleton = humanoid(70)
    const pose = createPose(skeleton)
    const reach: Vec3 = [0.77, 1.36, 0.16]
    const clip = compileClip(
      {
        ...base,
        controls: {
          'spine/hips': { frames: [0, 15, 30], values: [0, 1, 0, 0, 0.95, 0.06, 0, 1, 0] },
          'arm.R/ik': { frames: [0, 15, 30], values: [0.66, 1.31, 0, ...reach, 0.66, 1.31, 0] },
          'neck/look': { frames: [0, 30], values: [-0.5, 1.6, 1, 0.8, 1.7, 0.6] },
        },
        lookWeight: [{ frame: 0, value: 0.8, interpolation: 'linear' }],
        pins: {
          'leg.L/ik': { position: left, rotation: [...identity] },
          'leg.R/ik': { position: right, rotation: [...identity] },
        },
      },
      skeleton,
    )
    const point: Vec3 = [0, 0, 0]
    for (let frame = 0; frame <= 30; frame += 0.5) {
      solvePose(skeleton, clip, frame, pose)
      for (const [joint, anchor] of [
        [3, left],
        [6, right],
      ] as const) {
        jointPosition(pose, joint, point)
        expect(
          Math.hypot(point[0] - anchor[0], point[1] - anchor[1], point[2] - anchor[2]),
        ).toBeLessThan(0.001)
      }
    }
    solvePose(skeleton, clip, 15, pose)
    jointPosition(pose, 11, point)
    expect(Math.hypot(point[0] - reach[0], point[1] - reach[1], point[2] - reach[2])).toBeLessThan(
      0.002,
    )
    expect(pose.local.slice(7 * 10 + 3, 7 * 10 + 7)).not.toEqual(
      pose.controlLocal.slice(7 * 10 + 3, 7 * 10 + 7),
    )
    const expected = pose.world.slice()
    for (const frame of [30, 0.5, 21, 8, 15]) solvePose(skeleton, clip, frame, pose)
    expect(pose.world).toEqual(expected)
    for (let n = 0; n < 200; n++) solvePose(skeleton, clip, 15, pose)
    const start = performance.now()
    for (let n = 0; n < 500; n++) solvePose(skeleton, clip, 15, pose)
    expect((performance.now() - start) / 500).toBeLessThan(2)
  })

  it('holds both feet and reaches far on a 150-joint rig with finger and tail chains within budget', () => {
    const { skeleton, feet, hand, spine } = denseHumanoid()
    expect(skeleton.count).toBe(150)
    const pose = createPose(skeleton)
    const reach: Vec3 = [0.85, 1.3, 0.25]
    const clip = compileClip(
      {
        ...base,
        controls: { 'arm.R/ik': { frames: [0], values: reach } },
        pins: {
          'leg.L/ik': { position: left, rotation: [...identity] },
          'leg.R/ik': { position: right, rotation: [...identity] },
        },
      },
      skeleton,
    )
    solvePose(skeleton, clip, 0, pose)
    const point: Vec3 = [0, 0, 0]
    for (const [joint, anchor] of [
      [feet[0]!, left],
      [feet[1]!, right],
    ] as const) {
      jointPosition(pose, joint, point)
      expect(
        Math.hypot(point[0] - anchor[0], point[1] - anchor[1], point[2] - anchor[2]),
      ).toBeLessThan(0.001)
    }
    jointPosition(pose, hand, point)
    expect(Math.hypot(point[0] - reach[0], point[1] - reach[1], point[2] - reach[2])).toBeLessThan(
      0.002,
    )
    expect(pose.local.slice(spine * 10 + 3, spine * 10 + 7)).not.toEqual(
      pose.controlLocal.slice(spine * 10 + 3, spine * 10 + 7),
    )
    for (let n = 0; n < 200; n++) solvePose(skeleton, clip, 0, pose)
    const start = performance.now()
    for (let n = 0; n < 500; n++) solvePose(skeleton, clip, 0, pose)
    expect((performance.now() - start) / 500).toBeLessThan(2)
  })

  it('eases a foot plant in and out and composes a hand grip in the prop’s space', () => {
    const skeleton = humanoid()
    const pose = createPose(skeleton)
    const anchor: Vec3 = [-0.19, 0.14, 0.08]
    const clip = compileClip(
      {
        ...base,
        contacts: [
          {
            id: 'plant',
            effector: 'leg.L/ik',
            start: 10,
            end: 20,
            anchor: { position: anchor, rotation: [...identity] },
          },
          {
            id: 'grip',
            effector: 'arm.R/ik',
            start: 10,
            end: 20,
            anchor: { position: [0.06, 0, 0], rotation: [...identity] },
            prop: { position: [0.63, 1.33, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] },
          },
        ],
      },
      skeleton,
    )
    const point: Vec3 = [0, 0, 0]
    for (const [frame, z] of [
      [0, 0],
      [6, 0],
      [8, 0.04],
      [10, 0.08],
      [15, 0.08],
      [20, 0.08],
      [22, 0.04],
      [24, 0],
    ] as const) {
      solvePose(skeleton, clip, frame, pose)
      jointPosition(pose, 3, point)
      expect(point[2]).toBeCloseTo(z, 7)
    }
    solvePose(skeleton, clip, 10, pose)
    jointPosition(pose, 11, point)
    expect(point[0]).toBeCloseTo(0.63, 6)
    expect(point[1]).toBeCloseTo(1.33, 6)
    expect(point[2]).toBeCloseTo(-0.06, 6)
    const rotation = new Float64Array(4)
    jointRotation(skeleton, pose, 11, rotation)
    expect(Math.abs((rotation[1]! + rotation[3]!) * Math.SQRT1_2)).toBeCloseTo(1, 9)
  })
})

describe('any number of limbs', () => {
  // Hips 0 and a chest 1 along +Z, with a hip, knee and foot under each corner.
  const corners: Vec3[] = [
    [-0.15, 0, 0.3],
    [0.15, 0, 0.3],
    [-0.15, 0, -0.3],
    [0.15, 0, -0.3],
  ]
  const joints: [parent: number, translation: Vec3][] = [
    [-1, [0, 0.6, 0]],
    [0, [0, 0, 0.3]],
  ]
  for (const [x, , z] of corners) {
    joints.push([z > 0 ? 1 : 0, [x, 0, z > 0 ? 0 : z]], [joints.length, [0, -0.3, 0.05]])
    joints.push([joints.length - 1, [0, -0.28, -0.05]])
  }
  const skeleton: Skeleton = {
    joints: joints.map(([parent, translation], index) => ({
      parent,
      id: String(index),
      name: String(index),
      rest: { translation, rotation: [...identity], scale: [1, 1, 1] },
    })),
  }
  const legs = ['front.L', 'front.R', 'back.L', 'back.R']
  const rig: Rig = {
    confirmed: true,
    components: [
      { id: 'spine', type: 'spine', name: 'Spine', joints: [0, 1] },
      ...legs.map((id, index) => ({
        id,
        type: 'limb' as const,
        name: id,
        joints: [2 + index * 3, 3 + index * 3, 4 + index * 3],
        end: 'foot' as const,
      })),
    ],
  }

  it('holds four planted feet while the hips drop', () => {
    const compiled = compileSkeleton(skeleton, rig)
    expect(compiled.effectors).toEqual(legs.map((id) => `${id}/ik`))
    const rest = createPose(compiled)
    solvePose(compiled, null, 0, rest)
    const feet = legs.map((_, index) => {
      const out: Vec3 = [0, 0, 0]
      jointPosition(rest, 4 + index * 3, out)
      return out
    })
    const clip: Clip = {
      ...base,
      controls: { 'spine/hips': { frames: [0], values: [0, 0.5, 0.04] } },
      pins: Object.fromEntries(
        legs.map((id, index) => [`${id}/ik`, { position: feet[index]!, rotation: [...identity] }]),
      ),
    }
    const pose = createPose(compiled)
    solvePose(compiled, compileClip(clip, compiled), 0, pose)
    const hips: Vec3 = [0, 0, 0]
    jointPosition(pose, 0, hips)
    expect(hips[1]).toBeCloseTo(0.5, 6)
    legs.forEach((_, index) => {
      const foot: Vec3 = [0, 0, 0]
      jointPosition(pose, 4 + index * 3, foot)
      for (let axis = 0; axis < 3; axis++) expect(foot[axis]).toBeCloseTo(feet[index]![axis]!, 4)
    })
  })
})
