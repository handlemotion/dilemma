import { buildRig, type Clip, type CurveKey, type Skeleton, type Vec3 } from '@dilemma/core'
import { describe, expect, it } from 'vitest'
import { jointRotation, solvePose } from './pose.ts'
import { rotate } from './limb.ts'
import {
  compileClip,
  compileSkeleton,
  controlIndex,
  createPose,
  WORLD_STRIDE,
  type CompiledSkeleton,
  type Pose,
} from './skeleton.ts'

const HEAD = 3
const degrees = Math.PI / 180

/** Hips, chest, neck and head up the Y axis. The head joint's own axes turn 90° about Y. */
function upright(): CompiledSkeleton {
  const joints: [parent: number, translation: Vec3][] = [
    [-1, [0, 1, 0]],
    [0, [0, 0.4, 0]],
    [1, [0, 0.15, 0]],
    [2, [0, 0.1, 0]],
  ]
  const skeleton: Skeleton = {
    joints: joints.map(([parent, translation], index) => ({
      parent,
      id: String(index),
      name: String(index),
      rest: {
        translation,
        rotation: index === HEAD ? [0, Math.SQRT1_2, 0, Math.SQRT1_2] : [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
    })),
  }
  return compileSkeleton(
    skeleton,
    buildRig(skeleton, { 'spine/hips': 0, 'spine/chest': 1, 'neck/head': HEAD }),
  )
}

function clip(target: Vec3 | undefined, lookWeight?: CurveKey[]): Clip {
  return {
    id: 'c',
    name: 'c',
    characterId: 'x',
    fps: 30,
    start: 0,
    end: 30,
    tracks: [],
    ...(target && { controls: { 'neck/look': { frames: [0], values: target } } }),
    ...(lookWeight && { lookWeight }),
  }
}

/** The head's facing in world space, and where the head is. */
function facing(skeleton: CompiledSkeleton, pose: Pose) {
  const rotation = new Float64Array(4)
  jointRotation(skeleton, pose, HEAD, rotation)
  const forward = Float64Array.from(skeleton.lookForward)
  rotate(forward, rotation)
  const o = HEAD * WORLD_STRIDE + 12
  return { forward: Array.from(forward), head: Array.from(pose.world.subarray(o, o + 3)) }
}

function angle(a: readonly number[], b: readonly number[]): number {
  const dot = a.reduce((sum, value, axis) => sum + value * b[axis]!, 0)
  return Math.acos(Math.min(1, dot / Math.hypot(...a) / Math.hypot(...b)))
}

function solve(skeleton: CompiledSkeleton, source: Clip, frame = 0): Pose {
  const pose = createPose(skeleton)
  solvePose(skeleton, compileClip(source, skeleton.count), frame, pose)
  return pose
}

describe('head look-at', () => {
  it('faces the character’s front at rest, whatever the head joint’s own axes', () => {
    const skeleton = upright()
    const pose = solve(skeleton, clip(undefined))
    const { forward, head } = facing(skeleton, pose)
    expect(forward[0]).toBeCloseTo(0, 12)
    expect(forward[1]).toBeCloseTo(0, 12)
    expect(forward[2]).toBeCloseTo(1, 12)
    // The unkeyed target waits ahead of the face, so the first drag starts where the head looks.
    const marker = Array.from(
      pose.controlPositions.subarray(controlIndex(skeleton, 'neck/look') * 3).slice(0, 3),
    )
    expect(marker[0]).toBeCloseTo(head[0]!, 12)
    expect(marker[1]).toBeCloseTo(head[1]!, 12)
    expect(marker[2]).toBeGreaterThan(head[2]!)
    expect(pose.look.weight).toBe(0)
  })

  it('aims the head at its target', () => {
    const skeleton = upright()
    const target: Vec3 = [0.6, 1.9, 0.9]
    const pose = solve(skeleton, clip(target))
    const { forward, head } = facing(skeleton, pose)
    const aim = target.map((value, axis) => value - head[axis]!)
    expect(angle(forward, aim)).toBeLessThan(1e-9)
    expect(pose.look.weight).toBe(1)
  })

  it('leaves the head alone at weight 0 and goes halfway at 0.5', () => {
    const skeleton = upright()
    const target: Vec3 = [0.6, 1.65, 0.9]
    const still = solve(skeleton, clip(undefined))
    const off = solve(skeleton, clip(target, [{ frame: 0, value: 0, interpolation: 'linear' }]))
    expect(Array.from(off.world)).toEqual(Array.from(still.world))
    const half = solve(skeleton, clip(target, [{ frame: 0, value: 0.5, interpolation: 'linear' }]))
    const full = solve(skeleton, clip(target))
    const front = facing(skeleton, still).forward
    expect(angle(front, facing(skeleton, half).forward)).toBeCloseTo(
      angle(front, facing(skeleton, full).forward) / 2,
      12,
    )
  })

  it('turns at most about 80° from the authored head, easing into the limit', () => {
    const skeleton = upright()
    const front = facing(skeleton, solve(skeleton, clip(undefined))).forward
    let previous = 0
    for (const bearing of [30, 60, 90, 135, 179, 180]) {
      const target: Vec3 = [Math.sin(bearing * degrees), 1.65, Math.cos(bearing * degrees)]
      const turned = angle(front, facing(skeleton, solve(skeleton, clip(target))).forward)
      if (bearing === 30) expect(turned).toBeCloseTo(30 * degrees, 9)
      expect(turned).toBeLessThan(80 * degrees)
      expect(turned).toBeGreaterThanOrEqual(previous)
      previous = turned
    }
    expect(previous).toBeGreaterThan(75 * degrees)
  })

  it('is deterministic', () => {
    const skeleton = upright()
    const source = {
      ...clip(undefined, [
        { frame: 0, value: 1, interpolation: 'linear' },
        { frame: 30, value: 0.2, interpolation: 'bezier' },
      ]),
      controls: {
        'neck/look': { frames: [0, 15, 30], values: [-1, 1.4, 1, 0.5, 2.2, 0.4, 1, 1.6, -0.2] },
      },
    } satisfies Clip
    const compiled = compileClip(source, skeleton.count)
    const a = createPose(skeleton)
    const b = createPose(skeleton)
    solvePose(skeleton, compiled, 11.5, a)
    for (const frame of [30, 0, 22.25, 11.5]) solvePose(skeleton, compiled, frame, b)
    expect(Array.from(b.world)).toEqual(Array.from(a.world))
    expect(Array.from(b.controlPositions)).toEqual(Array.from(a.controlPositions))
  })
})
