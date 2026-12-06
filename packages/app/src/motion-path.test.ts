import type { AxisCurves, Vec3 } from '@dilemma/core'
import { expect, test } from 'vitest'
import { editPathCurves, handleOffset, type PathEditStart } from './motion-path.ts'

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
  expect(next[0].find((key) => key.frame === 30)?.tangent?.mode).toBe('free')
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
