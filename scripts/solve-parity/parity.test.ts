import { bezierInto, hypotInto, rotationAxisInto } from '@dilemma/core'
import {
  CURVE_STRIDE,
  createPose,
  LOCAL_STRIDE,
  setSolverBackend,
  solverBackend,
  solvePose,
  solveWasm,
  WORLD_STRIDE,
  type SolveWasm,
} from '@dilemma/solve'
import { scene } from '@dilemma/solve/fixture'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MathGolden, PoseGolden } from './cases.ts'
import { firstMismatch, loadSolveWasm, readGolden } from './parity.ts'

let wasm: SolveWasm
beforeAll(async () => {
  wasm = await loadSolveWasm()
})

/** Run `call` on a copy of `input` in wasm memory, with the one-slot result. */
function viaWasm(input: number[], call: (at: Float64Array, out: Float64Array) => void) {
  wasm.arena.reset()
  const at = wasm.arena.copy(Float64Array.from(input))
  const out = wasm.arena.f64(1)
  call(at, out)
  return out[0]!
}

describe('wasm math against the goldens', () => {
  const golden = readGolden<MathGolden>('math')

  it('bezierInto', () => {
    const got = golden.bezier.map(({ args }) =>
      viaWasm(args, (a, o) => wasm.bezierInto(a, 0, o, 0)),
    )
    expect(
      firstMismatch(
        got,
        golden.bezier.map((c) => c.out),
      ),
    ).toBeNull()
  })

  it('hypotInto', () => {
    const got = golden.hypot.map(({ values }) =>
      viaWasm(values, (a, o) => wasm.hypotInto(a, 0, values.length, o, 0)),
    )
    expect(
      firstMismatch(
        got,
        golden.hypot.map((c) => c.out),
      ),
    ).toBeNull()
  })

  it('rotationAxisInto', () => {
    const got = golden.rotationAxis.map(({ q, axis }) =>
      viaWasm(q, (a, o) => wasm.rotationAxisInto(a, 0, axis, o, 0)),
    )
    expect(
      firstMismatch(
        got,
        golden.rotationAxis.map((c) => c.out),
      ),
    ).toBeNull()
  })

  it('hypotInto matches Math.hypot on infinities and NaN', () => {
    for (const values of [
      [Infinity, NaN, 1],
      [NaN, 2, 3],
      [0, 0, 0],
      [-4, 3, 0],
    ]) {
      const expected = new Float64Array(1)
      hypotInto(Float64Array.from(values), 0, 3, expected, 0)
      const got = viaWasm(values, (a, o) => wasm.hypotInto(a, 0, 3, o, 0))
      expect(firstMismatch([got], expected)).toBeNull()
    }
  })

  it('the goldens are what the TypeScript solve gives today', () => {
    const out = new Float64Array(1)
    for (const { args, out: want } of golden.bezier) {
      bezierInto(Float64Array.from(args), 0, out, 0)
      expect(out[0]).toBe(want)
    }
    for (const { q, axis, out: want } of golden.rotationAxis) {
      rotationAxisInto(Float64Array.from(q), 0, axis as 0 | 1 | 2, out, 0)
      expect(out[0]).toBe(want)
    }
  })
})

describe('the combined fixture', () => {
  it('still solves to its golden world poses', () => {
    const golden = readGolden<PoseGolden>('pose-combined-70')
    const { skeleton, clip } = scene(golden.count)
    const pose = createPose(skeleton)
    golden.frames.forEach((frame, i) => {
      solvePose(skeleton, clip, frame, pose)
      expect(firstMismatch(pose.world, golden.world[i]!)).toBeNull()
    })
  })
})

describe('layout and backend flag', () => {
  it('strides match skeleton.ts', () => {
    expect([LOCAL_STRIDE, WORLD_STRIDE, CURVE_STRIDE]).toEqual([10, 16, 7])
    expect(wasm.exports.local_stride()).toBe(LOCAL_STRIDE)
    expect(wasm.exports.world_stride()).toBe(WORLD_STRIDE)
    expect(wasm.exports.curve_stride()).toBe(CURVE_STRIDE)
  })

  it('copies arrays into wasm memory without moving them', () => {
    wasm.arena.reset()
    const rest = wasm.arena.copy(new Int32Array([-1, 0, 1]))
    expect(Array.from(rest)).toEqual([-1, 0, 1])
    expect(rest.buffer).toBe(wasm.exports.memory.buffer)
  })

  it('defaults to TypeScript and needs a module for wasm', () => {
    expect(solverBackend()).toBe('ts')
    expect(solveWasm()).toBeNull()
    expect(() => (setSolverBackend as (b: string) => void)('wasm')).toThrow()
    setSolverBackend('wasm', wasm)
    expect(solveWasm()).toBe(wasm)
    setSolverBackend('ts')
    expect(solveWasm()).toBeNull()
  })
})
