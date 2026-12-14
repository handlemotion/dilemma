import { bezierInto, hypotInto, rotationAxisInto } from '@dilemma/core'
import { solvePose, createPose } from '@dilemma/solve'
import { FRAMES, scene } from '@dilemma/solve/fixture'

/**
 * Golden cases: each returns plain JSON that `dump-goldens.ts` writes to
 * `packages/solve/goldens/<name>.json`. A section adds its cases here, from the TypeScript solve,
 * and its parity test reads them back with `readGolden`. Keep values finite: JSON has no NaN.
 */
export const cases: Record<string, () => unknown> = {
  math,
  'pose-combined-70': () => poses(70),
  'pose-combined-150': () => poses(150),
}

function generator(seed: number) {
  let s = seed >>> 0
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32
}

export interface MathGolden {
  bezier: { args: number[]; out: number }[]
  hypot: { values: number[]; out: number }[]
  rotationAxis: { q: number[]; axis: number; out: number }[]
}

function math(): MathGolden {
  const random = generator(1)
  const span = (lo: number, hi: number) => lo + (hi - lo) * random()
  const out = new Float64Array(1)
  const bezier = Array.from({ length: 300 }, (_, i) => {
    // Every fifth case has the default thirds handles, which skip the solve for t.
    const thirds = i % 5 === 0
    const args = [
      random(),
      thirds ? 1 / 3 : span(-0.2, 1.2),
      thirds ? -1 / 3 : span(-1.2, 0.2),
      span(-90, 90),
      span(-30, 30),
      span(-30, 30),
      span(-90, 90),
    ]
    bezierInto(Float64Array.from(args), 0, out, 0)
    return { args, out: out[0]! }
  })
  const hypot = Array.from({ length: 300 }, (_, i) => {
    const values = Array.from({ length: i % 2 ? 4 : 3 }, () => span(-3, 3) * 10 ** span(-3, 3))
    hypotInto(Float64Array.from(values), 0, values.length, out, 0)
    return { values, out: out[0]! }
  })
  const rotationAxis = Array.from({ length: 300 }, (_, i) => {
    let q = [random() - 0.5, random() - 0.5, random() - 0.5, random() - 0.5]
    // Gimbal lock, a zero quaternion and a non-unit one.
    if (i % 10 === 0) q = [0.5, 0.5, 0.5, 0.5]
    if (i % 10 === 1) q = [0, 0, 0, 0]
    if (i % 10 === 2) q = q.map((v) => v * 7)
    const axis = i % 3
    rotationAxisInto(Float64Array.from(q), 0, axis as 0 | 1 | 2, out, 0)
    return { q, axis, out: out[0]! }
  })
  return { bezier, hypot, rotationAxis }
}

export interface PoseGolden {
  count: number
  frames: number[]
  /** WORLD_STRIDE floats per joint, one array per frame. */
  world: number[][]
}

function poses(count: number): PoseGolden {
  const { skeleton, clip } = scene(count)
  const pose = createPose(skeleton)
  const world = FRAMES.map((frame) => {
    solvePose(skeleton, clip, frame, pose)
    return Array.from(pose.world)
  })
  return { count, frames: FRAMES, world }
}
