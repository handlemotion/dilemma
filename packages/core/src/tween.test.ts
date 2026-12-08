import { describe, expect, it } from 'vitest'
import type { CurveKey } from './document.ts'
import { accentCurveKeys, curveTweenBias, tweenCurveKeys, tweenSampledValue } from './tween.ts'

const keys: CurveKey[] = [
  { frame: 0, value: 0, interpolation: 'bezier' },
  { frame: 10, value: 20, interpolation: 'linear' },
]

it('sets an in-between that favors the key before or after', () => {
  expect(tweenCurveKeys(keys, 4, 0.5)).toEqual([
    keys[0],
    { frame: 4, value: 10, interpolation: 'bezier' },
    keys[1],
  ])
  expect(tweenCurveKeys(keys, 4, 0)?.[1]?.value).toBe(0)
  expect(tweenCurveKeys(keys, 4, 1)?.[1]?.value).toBe(20)
})

it('retweens an existing in-between and keeps its interpolation and tangent', () => {
  const tangent = { mode: 'free' as const, inDx: -1, inDy: 0, outDx: 1, outDy: 0 }
  const tweened = tweenCurveKeys(
    [keys[0]!, { frame: 4, value: 3, interpolation: 'constant', tangent }, keys[1]!],
    4,
    0.75,
  )
  expect(tweened?.[1]).toEqual({ frame: 4, value: 15, interpolation: 'constant', tangent })
  expect(curveTweenBias(tweened!, 4)).toBe(0.75)
})

it('needs a key on both sides of the frame', () => {
  expect(tweenCurveKeys(keys, 0, 0.5)).toBeUndefined()
  expect(tweenCurveKeys(keys, 12, 0.5)).toBeUndefined()
  expect(tweenCurveKeys(keys.slice(0, 1), 5, 0.5)).toBeUndefined()
})

it('blends sampled positions and rotations the short way', () => {
  expect(tweenSampledValue({ frames: [0, 8], values: [0, 0, 0, 4, 8, -2] }, 3, 2, 0.25)).toEqual([
    1, 2, -0.5,
  ])
  // A quarter turn about Y, with its end key stored on the far hemisphere.
  const half = Math.SQRT1_2
  const rotation = tweenSampledValue(
    { frames: [0, 10], values: [0, 0, 0, 1, 0, -half, 0, -half] },
    4,
    5,
    0.5,
  )!
  const angle = 2 * Math.acos(Math.abs(rotation[3]!)) * (180 / Math.PI)
  expect(angle).toBeCloseTo(45)
  expect(Math.hypot(...rotation)).toBeCloseTo(1)
})

function key(frame: number, value: number): CurveKey {
  return { frame, value, interpolation: 'bezier' }
}

function values(accented: CurveKey[] | undefined) {
  return accented?.map(({ frame, value }) => [frame, value])
}

describe('accentCurveKeys', () => {
  it('overshoots past the key before, the way the move into it went, and settles back', () => {
    const poses = [key(0, 0), key(10, 4)]
    expect(values(accentCurveKeys(poses, 14, 0.25, 0, 40))).toEqual([
      [0, 0],
      [10, 4],
      [14, 5],
      [18, 4],
    ])
    // A pose already after the overshoot is where it settles, so no settle key is added.
    expect(values(accentCurveKeys([...poses, key(20, 6)], 14, 0.5, 0, 40))).toEqual([
      [0, 0],
      [10, 4],
      [14, 6],
      [20, 6],
    ])
  })

  it('anticipates against the move leaving the key after, winding up from rest', () => {
    const poses = [key(10, 2), key(20, 6)]
    expect(values(accentCurveKeys(poses, 6, -0.5, 0, 40))).toEqual([
      [2, 2],
      [6, 0],
      [10, 2],
      [20, 6],
    ])
  })

  it('rewrites an accent already on the frame and keeps settle poses inside the range', () => {
    const poses = [key(0, 0), key(10, 4), key(14, 5)]
    expect(values(accentCurveKeys(poses, 14, 0.5, 0, 16))).toEqual([
      [0, 0],
      [10, 4],
      [14, 6],
    ])
  })

  it('leaves an axis that does not move, or has no move to accent', () => {
    expect(accentCurveKeys([key(0, 1), key(10, 1)], 14, 0.5, 0, 40)).toBeUndefined()
    expect(accentCurveKeys([key(10, 1)], 14, 0.5, 0, 40)).toBeUndefined()
    expect(accentCurveKeys([key(0, 0), key(10, 4)], 5, -0.5, 0, 40)).toBeUndefined()
  })
})
