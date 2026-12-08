import { describe, expect, it } from 'vitest'
import type { AxisCurves, CurveKey, Quat, Vec3 } from './document.ts'
import { CURVE_AXES, curveValue, eulerFilter, rotationAxes } from './curves.ts'

/** XYZ degrees to a quaternion, the way the solve composes rotation curves. */
function quaternion([x, y, z]: Vec3): Quat {
  const h = Math.PI / 360
  const [sx, sy, sz] = [Math.sin(x * h), Math.sin(y * h), Math.sin(z * h)]
  const [cx, cy, cz] = [Math.cos(x * h), Math.cos(y * h), Math.cos(z * h)]
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ]
}

const at = (curves: AxisCurves, frame: number) =>
  CURVE_AXES.map((axis) => curveValue(curves[axis], frame) ?? 0) as Vec3

/** The orientation at every frame any axis keys, compared up to the quaternion's sign. */
function expectSameOrientation(before: AxisCurves, after: AxisCurves) {
  const frames = new Set(before.flat().map(({ frame }) => frame))
  for (const frame of frames) {
    const a = quaternion(at(before, frame))
    const b = quaternion(at(after, frame))
    const dot = a.reduce((sum, value, i) => sum + value * b[i]!, 0)
    expect(Math.abs(dot), `frame ${frame}`).toBeCloseTo(1, 9)
  }
}

const key = (frame: number, value: number): CurveKey => ({ frame, value, interpolation: 'linear' })
const steps = (keys: readonly CurveKey[]) =>
  keys.slice(1).map(({ value }, i) => Math.abs(value - keys[i]!.value))

describe('eulerFilter', () => {
  it('unwraps whole turns and keeps the tangent handles', () => {
    const tangent = { mode: 'free', inDx: -2, inDy: 5, outDx: 2, outDy: -3 } as const
    const curves: AxisCurves = [
      [key(0, 170), { ...key(10, -170), interpolation: 'bezier', tangent }, key(20, -150)],
      [key(0, 0), key(10, 0), key(20, 0)],
      [key(0, -10), key(10, 710), key(20, 0)],
    ]
    const filtered = eulerFilter(curves)
    expect(filtered[0].map(({ value }) => value)).toEqual([170, 190, 210])
    expect(filtered[0][1]!.tangent).toEqual(tangent)
    expect(filtered[2].map(({ value }) => value)).toEqual([-10, -10, 0])
    expectSameOrientation(curves, filtered)
  })

  it('takes the flipped solution across a gimbal flip', () => {
    // A smooth turn whose Y passes 90 degrees, read back the way a sampled import is.
    const curves: AxisCurves = [[], [], []]
    for (let frame = 0; frame <= 12; frame++) {
      const angles = rotationAxes(quaternion([30 + 4 * frame, 60 + 5 * frame, 20 - 3 * frame]))
      for (const axis of CURVE_AXES) curves[axis].push(key(frame, angles[axis]))
    }
    expect(Math.max(...curves.flatMap(steps))).toBeGreaterThan(100)
    const filtered = eulerFilter(curves)
    expect(Math.max(...filtered.flatMap(steps))).toBeLessThan(6)
    expect(filtered[1].at(-1)!.value).toBeCloseTo(120, 9)
    expectSameOrientation(curves, filtered)
  })

  it('leaves a span alone when another axis keys inside it', () => {
    const curves: AxisCurves = [
      [key(0, 170), key(10, -170)],
      [key(0, 0), key(10, 0)],
      [key(0, 0), key(10, 0)],
    ]
    expect(eulerFilter(curves)[0][1]!.value).toBe(190)
    curves[1].splice(1, 0, key(5, 20))
    const filtered = eulerFilter(curves)
    expect(filtered[0][1]!.value).toBe(-170)
    expectSameOrientation(curves, filtered)
  })

  it('keeps the orientation at every keyed frame of mixed curves', () => {
    let seed = 7
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
    const modes = ['constant', 'linear', 'bezier'] as const
    for (let run = 0; run < 300; run++) {
      const curves = CURVE_AXES.map(() => {
        const keys: CurveKey[] = []
        for (let frame = 0; frame < 24; frame++) {
          if (random() > 0.45) continue
          const next: CurveKey = {
            frame,
            value: (random() - 0.5) * 1440,
            interpolation: modes[Math.floor(random() * 3)]!,
          }
          if (random() < 0.3) {
            next.tangent = { mode: 'free', inDx: -1, inDy: random() * 40 - 20, outDx: 1, outDy: 7 }
          }
          keys.push(next)
        }
        return keys
      }) as AxisCurves
      const filtered = eulerFilter(curves)
      expect(filtered.map((keys) => keys.map(({ frame }) => frame))).toEqual(
        curves.map((keys) => keys.map(({ frame }) => frame)),
      )
      expectSameOrientation(curves, filtered)
    }
  })
})
