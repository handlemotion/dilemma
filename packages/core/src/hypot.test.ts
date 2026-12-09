import { expect, it } from 'vitest'
import { hypotInto } from './hypot.ts'

/** A seeded generator, so every run checks the same numbers. */
function generator(seed: number) {
  let state = seed
  return () => ((state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
}

const SPECIAL = [0, -0, NaN, Infinity, -Infinity, 5e-324, 1e-310, 1e308, Number.MAX_VALUE, 1, -1]

it('measures lengths exactly as Math.hypot does, bit for bit', () => {
  const random = generator(3)
  const pick = () =>
    random() > 0.8
      ? SPECIAL[Math.floor(((random() + 1) / 2) * SPECIAL.length) % SPECIAL.length]!
      : random() * 10 ** Math.round(random() * 30)
  const values = new Float64Array(4)
  const out = new Float64Array(1)
  for (let n = 0; n < 50_000; n++) {
    for (let i = 0; i < 4; i++) values[i] = pick()
    const [x, y, z, w] = values as unknown as [number, number, number, number]
    hypotInto(values, 0, 3, out, 0)
    expect(Object.is(out[0], Math.hypot(x, y, z))).toBe(true)
    hypotInto(values, 0, 4, out, 0)
    expect(Object.is(out[0], Math.hypot(x, y, z, w))).toBe(true)
  }
})

it('writes its result into the slot it reads from when asked', () => {
  const values = Float64Array.of(9, 3, 4, 12)
  hypotInto(values, 1, 3, values, 1)
  expect(values[1]).toBe(Math.hypot(3, 4, 12))
})
