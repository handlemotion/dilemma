import type { AxisCurves, Vec3 } from '@dilemma/core'
import { expect, test } from 'vitest'
import { curveValue } from '@dilemma/core'
import { editPathCurves, handleOffset, splitCurve, type PathEditStart } from './motion-path.ts'

const linear = (keys: [number, number][]) =>
  keys.map(([frame, value]) => ({ frame, value, interpolation: 'linear' as const }))

// A move from the origin to (3, 0, 0) at frame 30, then up to (3, 3, 0) at frame 60, with Z unkeyed.
const curves: AxisCurves = [
  linear([
    [0, 0],
    [30, 3],
    [60, 3],
  ]),
  linear([
    [0, 0],
    [30, 0],
    [60, 3],
  ]),
  [],
]
const rest: Vec3 = [0, 0, 0]
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1] as PathEditStart['toLocal']

function start(part: PathEditStart['part']): PathEditStart {
  const neighbor = part === 'in' ? 0 : 60
  return {
    clipId: 'clip',
    layerId: undefined,
    joint: 0,
    frame: 30,
    part,
    curves,
    value: [3, 0, 0],
    inherited: new Map([
      [0, [0, 0, 0]],
      [30, [3, 0, 0]],
      [60, [3, 3, 0]],
    ]),
    prev: 0,
    next: 60,
    handle: part === 'key' ? [0, 0, 0] : handleOffset(curves, rest, 30, neighbor),
    toLocal: IDENTITY,
  }
}

const close = (actual: readonly number[], expected: readonly number[]) =>
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 4))

test('a linear segment puts its handles a third of the way to the next key', () => {
  close(handleOffset(curves, rest, 30, 60), [0, 1, 0])
  close(handleOffset(curves, rest, 30, 0), [-1, 0, 0])
})

test('moving a key moves it on every axis, holding an unkeyed axis at its other keys', () => {
  const next = editPathCurves(start('key'), [0.5, 0.25, -1], false)
  expect(next[0].find((key) => key.frame === 30)?.value).toBeCloseTo(3.5)
  expect(next[1].find((key) => key.frame === 30)?.value).toBeCloseTo(0.25)
  expect(next[2].map(({ frame, value }) => [frame, value])).toEqual([
    [0, 0],
    [30, -1],
    [60, 0],
  ])
})

test('dragging a handle shapes the path there and keeps the other handle in line', () => {
  const next = editPathCurves(start('out'), [1, 0, 0], false)
  // The out handle lands where it was dragged.
  close(handleOffset(next, rest, 30, 60), [1, 1, 0])
  // The in handle turns to stay opposite, and both segments become Bézier.
  const opposite = handleOffset(next, rest, 30, 0)
  close(opposite, [-1, -1, 0])
  expect(next[0].find((key) => key.frame === 0)?.interpolation).toBe('bezier')
  expect(next[1].find((key) => key.frame === 30)?.interpolation).toBe('bezier')
  expect(next[1].find((key) => key.frame === 30)?.tangent?.mode).toBe('aligned')
})

test('Alt breaks the handles, so the other side keeps its shape', () => {
  const next = editPathCurves(start('in'), [0, -1, 0], true)
  close(handleOffset(next, rest, 30, 0), [-1, -1, 0])
  close(handleOffset(next, rest, 30, 60), [0, 1, 0])
  expect(next[1].find((key) => key.frame === 30)?.tangent?.mode).toBe('free')
  // X, which the drag doesn't move, keeps its keys.
  expect(next[0]).toBe(curves[0])
})

test('a handle follows the parent space it is dragged in', () => {
  // A parent turned a quarter around Y: world +X is local +Z.
  const turned = {
    ...start('out'),
    toLocal: [0, 0, 1, 0, 1, 0, -1, 0, 0] as PathEditStart['toLocal'],
  }
  const next = editPathCurves(turned, [1, 0, 0], false)
  close(handleOffset(next, rest, 30, 60), [0, 1, 1])
})

test('an axis the drag does not move keeps its keys', () => {
  const next = editPathCurves(start('key'), [0, 0.5, 0], false)
  expect(next[0]).toBe(curves[0])
  expect(next[2]).toEqual([])
})

test('an unkeyed axis starts from what it inherits from the layers below', () => {
  const below: PathEditStart = {
    ...start('key'),
    value: [3, 0, 2.5],
    inherited: new Map<number, [number, number, number]>([
      [0, [0, 0, 2]],
      [30, [3, 0, 2.5]],
      [60, [3, 3, 2]],
    ]),
  }
  const next = editPathCurves(below, [0, 0, 1], false)
  expect(next[2].map(({ frame, value }) => [frame, value])).toEqual([
    [0, 2],
    [30, 3.5],
    [60, 2],
  ])
})

test('a key added to a Bézier segment leaves its shape alone', () => {
  const keys = [
    { frame: 0, value: 0, interpolation: 'bezier' as const },
    { frame: 60, value: 6, interpolation: 'bezier' as const },
  ]
  const split = splitCurve(keys, 30)
  expect(split.map(({ frame }) => frame)).toEqual([0, 30, 60])
  for (const frame of [5, 20, 29, 31, 45, 59])
    expect(curveValue(split, frame)).toBeCloseTo(curveValue(keys, frame)!, 6)
})
