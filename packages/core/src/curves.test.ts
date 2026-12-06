import { describe, expect, it } from 'vitest'
import { bezierValue } from './curves.ts'

function cubic(p1: number, p2: number, t: number): number {
  return 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3
}

/** The time curve solved by plain bisection to full double precision. */
function reference(fraction: number, x1: number, x2: number, v1: number, v2: number): number {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if (cubic(x1, x2, mid) < fraction) lo = mid
    else hi = mid
  }
  return cubic(v1, v2, (lo + hi) / 2)
}

describe('bezierValue', () => {
  it('matches a bisection solve for every handle shape, including flat spots', () => {
    const handles: [number, number][] = [
      [0.4, 0.75],
      [0.01, 0.99],
      [1, 0],
      [0, 1],
      [0.9, 0.95],
      [0.05, 0.1],
      [0.5, 0.5],
    ]
    for (const [x1, x2] of handles) {
      for (let i = 0; i <= 500; i++) {
        const fraction = i / 500
        // start 0, end 1, so the out handle is v1 and the in handle is v2 - 1.
        const value = bezierValue(fraction, x1, x2 - 1, 0, 0.3, -0.2, 1)
        // Where time stands still (at the midpoint for x1 = 1, x2 = 0; at an end for x1 = 0 or
        // x2 = 1) neither solve can place the parameter to full precision.
        const digits = x1 === 1 && x2 === 0 ? 5 : x1 === 0 || x2 === 1 ? 7 : 9
        expect(value).toBeCloseTo(reference(fraction, x1, x2, 0.3, 0.8), digits)
      }
    }
  })

  it('hits both ends exactly and is deterministic', () => {
    expect(bezierValue(0, 0.2, -0.6, 2, 1, -1, 5)).toBe(2)
    expect(bezierValue(1, 0.2, -0.6, 2, 1, -1, 5)).toBe(5)
    expect(bezierValue(0.37, 0.2, -0.6, 2, 1, -1, 5)).toBe(
      bezierValue(0.37, 0.2, -0.6, 2, 1, -1, 5),
    )
  })
})
