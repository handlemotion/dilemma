import { expect, it } from 'vitest'
import type { CurveKey } from './document.ts'
import { curveTweenBias, tweenCurveKeys, tweenSampledValue } from './tween.ts'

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
