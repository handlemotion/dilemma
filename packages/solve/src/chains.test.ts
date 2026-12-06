import { buildRig, type Clip, type Skeleton } from '@dilemma/core'
import { expect, it } from 'vitest'
import { compileClip, compileSkeleton, controlIndex, createPose } from './skeleton.ts'
import { solvePose } from './pose.ts'

// A root with a three-joint tail along +Y, 0.1 m apart.
const skeleton: Skeleton = {
  joints: ['root', 'tail1', 'tail2', 'tail3'].map((name, i) => ({
    id: name,
    name,
    parent: i - 1,
    rest: { translation: [0, i ? 0.1 : 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  })),
}
const rig = buildRig(skeleton, {}, true, [{ id: 'tail', name: 'Tail', root: 1, tip: 2 }])

it('places each chain ring on its joint after the built-in controls', () => {
  const compiled = compileSkeleton(skeleton, rig)
  expect(compiled.controlIds.slice(-2)).toEqual(['tail/1', 'tail/2'])
  const pose = createPose(compiled)
  expect(pose.controlPositions).toHaveLength(compiled.controlIds.length * 3)

  // A quarter turn about Z on the first tail joint swings the rest of the tail toward -X.
  const s = Math.SQRT1_2
  const clip: Clip = {
    id: 'c',
    name: 'c',
    characterId: 'a',
    fps: 30,
    start: 0,
    end: 0,
    tracks: [{ joint: 1, rotations: { frames: [0], values: [0, 0, s, s] } }],
  }
  solvePose(compiled, compileClip(clip, compiled.count), 0, pose)
  const ring = controlIndex(compiled, 'tail/2') * 3
  const at = Array.from(pose.controlPositions.slice(ring, ring + 3))
  expect(at[0]).toBeCloseTo(-0.1)
  expect(at[1]).toBeCloseTo(0.1)
  expect(at[2]).toBeCloseTo(0)
})
