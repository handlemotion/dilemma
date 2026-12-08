import { buildRig, type Clip, type CurveKey, type Skeleton } from '@dilemma/core'
import { expect, it } from 'vitest'
import { solvePose } from './pose.ts'
import { compileClip, compileSkeleton, createPose, LOCAL_STRIDE } from './skeleton.ts'

const skeleton: Skeleton = {
  joints: ['root', 'hips', 'chest', 'head'].map((name, i) => ({
    id: name,
    name,
    parent: i - 1,
    rest: { translation: [0, 0.3, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  })),
}
const compiled = compileSkeleton(
  skeleton,
  buildRig(skeleton, { 'spine/hips': 1, 'spine/chest': 2, 'neck/head': 3 }, true),
)

function hipsHeight(height: CurveKey[], frame: number): number {
  const clip: Clip = {
    id: 'c',
    name: 'c',
    characterId: 'a',
    fps: 30,
    start: 0,
    end: 10,
    tracks: [],
    controls: { 'spine/hips': { curves: [[], height, []] } },
  }
  const pose = createPose(compiled)
  solvePose(compiled, compileClip(clip, compiled.count), frame, pose)
  return pose.local[1 * LOCAL_STRIDE + 1]!
}

function keys(interpolation: CurveKey['interpolation']): CurveKey[] {
  return [
    { frame: 0, value: 0, interpolation },
    { frame: 10, value: 1, interpolation },
  ]
}

it('eases a control keyed as curves, and holds axes it has no keys on', () => {
  expect(hipsHeight(keys('linear'), 2)).toBeCloseTo(0.2)
  // Automatic tangents flatten at both ends, so the move eases out of the first key.
  expect(hipsHeight(keys('bezier'), 2)).toBeLessThan(0.15)
  expect(hipsHeight(keys('bezier'), 5)).toBeCloseTo(0.5)
  expect(hipsHeight(keys('constant'), 9)).toBe(0)
})

function footClip(controls: NonNullable<Clip['controls']>): Clip {
  return { id: 'c', name: 'c', characterId: 'a', fps: 30, start: 0, end: 10, tracks: [], controls }
}

it('solves a foot target with a missing axis the same on a fresh or a reused pose', () => {
  const legs: Skeleton = {
    joints: [
      ['root', -1, [0, 0, 0]],
      ['hips', 0, [0, 1, 0]],
      ['thigh', 1, [0.1, 0, 0]],
      ['shin', 2, [0, -0.45, 0]],
      ['foot', 3, [0, -0.45, 0]],
    ].map(([name, parent, translation]) => ({
      id: name as string,
      name: name as string,
      parent: parent as number,
      rest: {
        translation: translation as [number, number, number],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
    })),
  }
  const rigged = compileSkeleton(legs, buildRig(legs, { 'spine/hips': 1, 'leg.L/ik': 4 }, true))
  const partial = compileClip(
    footClip({
      'leg.L/ik': { curves: [[{ frame: 0, value: 0.2, interpolation: 'linear' }], [], []] },
    }),
    rigged.count,
  )
  const fresh = createPose(rigged)
  solvePose(rigged, partial, 5, fresh)
  const reused = createPose(rigged)
  const elsewhere = compileClip(
    footClip({ 'leg.L/ik': { frames: [0], values: [0.4, 0.6, 0.3] } }),
    rigged.count,
  )
  solvePose(rigged, elsewhere, 5, reused)
  solvePose(rigged, partial, 5, reused)
  expect(Array.from(reused.world)).toEqual(Array.from(fresh.world))
})
