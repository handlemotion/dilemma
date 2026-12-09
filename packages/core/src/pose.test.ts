import { describe, expect, it } from 'vitest'
import type { CurveKey, Joint, Quat, Skeleton, Transform, Vec3 } from './document.ts'
import type { Rig } from './rig.ts'
import {
  holdCurveKeys,
  holdSampledValue,
  localFromWorld,
  mirrorControlId,
  mirrorJoints,
  mirrorLocal,
  mirrorNames,
  mirrorPlane,
  mirrorRest,
  movePlane,
  reflectPoint,
  restWorld,
} from './pose.ts'

const IDENTITY: Quat = [0, 0, 0, 1]

function axisAngle(axis: Vec3, degrees: number): Quat {
  const half = (degrees * Math.PI) / 360
  const length = Math.hypot(...axis)
  const s = Math.sin(half) / length
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)]
}

function multiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

const joint = (name: string, parent: number, translation: Vec3, rotation = IDENTITY): Joint => ({
  id: name,
  name,
  parent,
  rest: { translation, rotation, scale: [1, 1, 1] },
})

/** A rotation seen in a mirror across the YZ plane. */
const mirrorRotation = ([x, y, z, w]: Quat): Quat => [x, -y, -z, w]

/**
 * A symmetric upper body whose right arm uses different joint axes from its left: each right
 * joint is the mirror image of its left one, turned half a turn about its own X.
 */
function body(): Skeleton {
  const flip: Quat = [1, 0, 0, 0]
  const shoulder = axisAngle([0.3, 0.2, 1], -70)
  const mirrorOffset = ([x, y, z]: Vec3): Vec3 => {
    // The offset in the right joint's own axes: mirrored, then seen through the flip.
    const [rx, ry, rz] = multiply(
      multiply([-flip[0], -flip[1], -flip[2], flip[3]], [-x, y, z, 0]),
      flip,
    )
    return [rx, ry, rz]
  }
  return {
    joints: [
      joint('Hips', -1, [0, 1, 0]),
      joint('Chest', 0, [0, 0.4, 0]),
      joint('mixamorig:LeftArm', 1, [0.2, 0.2, 0], shoulder),
      joint('mixamorig:LeftForeArm', 2, [0.3, 0, 0.02]),
      joint('mixamorig:LeftHand', 3, [0.25, 0.01, 0]),
      joint('mixamorig:RightArm', 1, [-0.2, 0.2, 0], multiply(mirrorRotation(shoulder), flip)),
      joint('mixamorig:RightForeArm', 5, mirrorOffset([0.3, 0, 0.02])),
      joint('mixamorig:RightHand', 6, mirrorOffset([0.25, 0.01, 0])),
    ],
  }
}

/** World positions of a skeleton posed with `locals` in place of its rest. */
function posed(skeleton: Skeleton, locals: Map<number, Transform>): Vec3[] {
  const joints = skeleton.joints.map((entry, index) => ({
    ...entry,
    rest: locals.get(index) ?? entry.rest,
  }))
  return restWorld({ joints }).positions
}

const close = (a: readonly number[], b: readonly number[]) =>
  a.forEach((value, index) => expect(value).toBeCloseTo(b[index]!, 9))

describe('side names', () => {
  it('swaps the side markers rigs commonly use', () => {
    expect(mirrorNames('mixamorig:LeftHand')).toContain('mixamorig:RightHand')
    expect(mirrorNames('left_foot')).toContain('right_foot')
    expect(mirrorNames('HandLeft')).toContain('HandRight')
    expect(mirrorNames('arm.L')).toContain('arm.R')
    expect(mirrorNames('L_Clavicle')).toContain('R_Clavicle')
    expect(mirrorNames('thigh_r')).toContain('thigh_l')
    expect(mirrorNames('Bip01 L Thigh')).toContain('Bip01 R Thigh')
    expect(mirrorNames('lShldr')).toContain('rShldr')
    expect(mirrorNames('LEFT_EYE')).toContain('RIGHT_EYE')
  })

  it('leaves middle names alone', () => {
    for (const name of ['Hips', 'Spine1', 'root', 'Leftover', 'Head', 'neck_01'])
      expect(mirrorNames(name)).toEqual([])
  })

  it('maps controls and chains to the other side', () => {
    expect(mirrorControlId('arm.L/ik')).toBe('arm.R/ik')
    expect(mirrorControlId('leg.R/knee')).toBe('leg.L/knee')
    expect(mirrorControlId('index.L/2')).toBe('index.R/2')
    expect(mirrorControlId('spine/hips')).toBe('spine/hips')
    expect(mirrorControlId('tail/3')).toBe('tail/3')
  })

  it('pairs joints by the rig first and by name after', () => {
    const skeleton = body()
    expect(mirrorJoints(skeleton)).toEqual([0, 1, 5, 6, 7, 2, 3, 4])
    // A rig pairs its limbs even where names say nothing about sides.
    const renamed: Skeleton = {
      joints: skeleton.joints.map((entry, index) => ({ ...entry, name: `bone${index}` })),
    }
    const rig: Rig = {
      confirmed: true,
      components: [
        { id: 'arm.L', type: 'limb', name: 'Left arm', joints: [2, 3, 4], end: 'hand' },
        { id: 'arm.R', type: 'limb', name: 'Right arm', joints: [5, 6, 7], end: 'hand' },
      ],
    }
    expect(mirrorJoints(renamed, rig)).toEqual([0, 1, 5, 6, 7, 2, 3, 4])
  })

  it('does not pair side names whose parents are not counterparts', () => {
    // Numbered the way some exports number them: the left forearm is 3, the right one 2.
    const names = ['spine', 'arm_L_4', 'arm_R', 'arm_L_3', 'arm_R_2', 'arm_L_2', 'arm_R_3']
    const parents = [-1, 0, 0, 1, 2, 3, 4]
    const skeleton: Skeleton = {
      joints: names.map((name, index) => joint(name, parents[index]!, [0, 0, 0])),
    }
    expect(mirrorJoints(skeleton)).toEqual([0, 1, 2, 3, 4, 5, 6])
  })
})

describe('mirror', () => {
  it('finds the plane halfway between the sides', () => {
    const skeleton = body()
    const plane = mirrorPlane(skeleton, mirrorJoints(skeleton))
    close(plane.normal, [1, 0, 0])
    expect(plane.offset).toBeCloseTo(0, 9)
  })

  it('poses the other arm as the mirror image, whatever its joint axes', () => {
    const skeleton = body()
    const rest = mirrorRest(skeleton)
    const source = new Map<number, Transform>([
      [2, { ...skeleton.joints[2]!.rest, rotation: axisAngle([0.2, 1, 0.4], 50) }],
      [3, { ...skeleton.joints[3]!.rest, rotation: axisAngle([0, 0.3, 1], 80) }],
    ])
    const mirrored = new Map<number, Transform>()
    for (const [index, local] of source)
      mirrored.set(rest.counterparts[index]!, mirrorLocal(skeleton, rest, index, local))
    const left = posed(skeleton, source)
    const right = posed(skeleton, mirrored)
    for (const [l, r] of [
      [3, 6],
      [4, 7],
    ] as const) {
      const [x, y, z] = left[l]!
      close(right[r]!, [-x, y, z])
    }
  })

  it('leaves a rest pose at rest and gives the pose back when mirrored twice', () => {
    const skeleton = body()
    const rest = mirrorRest(skeleton)
    for (const [index, entry] of skeleton.joints.entries()) {
      const other = rest.counterparts[index]!
      const atRest = mirrorLocal(skeleton, rest, index, entry.rest)
      close(atRest.translation, skeleton.joints[other]!.rest.translation)
      close(atRest.rotation, skeleton.joints[other]!.rest.rotation)
    }
    const local: Transform = {
      translation: [0.2, 0.31, -0.05],
      rotation: axisAngle([1, 2, 3], 40),
      scale: [1, 1.2, 1],
    }
    const once = mirrorLocal(skeleton, rest, 2, local)
    const twice = mirrorLocal(skeleton, rest, 5, once)
    close(twice.translation, local.translation)
    close(twice.rotation, local.rotation)
    expect(twice.scale).toEqual(local.scale)
  })

  it('turns a middle joint the other way and moves it across the plane', () => {
    const skeleton = body()
    const rest = mirrorRest(skeleton)
    const hips = mirrorLocal(skeleton, rest, 0, {
      translation: [0.1, 1, 0.2],
      rotation: axisAngle([0, 1, 0], 30),
      scale: [1, 1, 1],
    })
    close(hips.translation, [-0.1, 1, 0.2])
    close(hips.rotation, axisAngle([0, 1, 0], -30))
  })

  it('carries the plane with the character root', () => {
    const plane = { normal: [1, 0, 0] as Vec3, offset: 0.5 }
    const moved = movePlane(
      plane,
      { translation: [0.5, 0, 0], rotation: IDENTITY },
      { translation: [2, 0, 3], rotation: axisAngle([0, 1, 0], 90) },
    )
    close(moved.normal, [0, 0, -1])
    expect(moved.offset).toBeCloseTo(-3, 9)
    close(reflectPoint(moved, [2, 1, 4]), [2, 1, 2])
  })
})

describe('hold', () => {
  const keys: CurveKey[] = [
    { frame: 0, value: 4, interpolation: 'bezier' },
    { frame: 10, value: 20, interpolation: 'linear' },
  ]

  it('keys the previous value at the frame', () => {
    expect(holdCurveKeys(keys, 6)).toEqual([
      keys[0],
      { frame: 6, value: 4, interpolation: 'bezier' },
      keys[1],
    ])
    expect(holdCurveKeys(keys, 14)?.[2]).toEqual({ frame: 14, value: 20, interpolation: 'linear' })
  })

  it('rewrites a key already on the frame and keeps its tangent', () => {
    const tangent = { mode: 'free' as const, inDx: -1, inDy: 0, outDx: 1, outDy: 0 }
    const held = holdCurveKeys(
      [...keys, { frame: 12, value: 3, interpolation: 'constant', tangent }],
      12,
    )
    expect(held?.[2]).toEqual({ frame: 12, value: 20, interpolation: 'constant', tangent })
  })

  it('needs a key before the frame', () => {
    expect(holdCurveKeys(keys, 0)).toBeUndefined()
    expect(holdSampledValue({ frames: [5], values: [1, 2, 3] }, 3, 5)).toBeUndefined()
    expect(holdSampledValue({ frames: [0, 5], values: [1, 2, 3, 4, 5, 6] }, 3, 9)).toEqual([
      4, 5, 6,
    ])
  })
})

describe('match', () => {
  it('finds the local transform that lands on a world transform', () => {
    const parent = {
      translation: [1, 2, 3] as Vec3,
      rotation: axisAngle([0, 1, 0], 90),
      scale: [2, 2, 2] as Vec3,
    }
    const world = { translation: [1, 2, 1] as Vec3, rotation: axisAngle([0, 1, 0], 120) }
    const local = localFromWorld(parent, world)
    close(local.translation, [1, 0, 0])
    close(local.rotation, axisAngle([0, 1, 0], 30))
    expect(localFromWorld(undefined, world)).toEqual({
      translation: world.translation,
      rotation: world.rotation,
    })
  })
})
