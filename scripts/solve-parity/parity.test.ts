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
import { MeshPicker } from '@dilemma/view/picking'
import { MeshBVH, StaticGeometryGenerator } from 'three-mesh-bvh'
import { Ray, Vector3 } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MathGolden, PoseGolden } from './cases.ts'
import { firstMismatch, loadSolveWasm, readGolden } from './parity.ts'
import { skinnedSheet } from './skin-mesh.ts'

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

describe('picking skin', () => {
  // Positions are float32 in the mesh. The Rust skin gives the same float32 values as
  // StaticGeometryGenerator (a 90k vertex mesh matches exactly), so 1e-9 holds.
  const F32 = 1e-9

  it('skins like StaticGeometryGenerator', () => {
    const { mesh, pose } = skinnedSheet(60)
    for (const t of [0, 1.7]) {
      pose(t)
      mesh.skeleton.update()
      const generator = new StaticGeometryGenerator(mesh)
      generator.applyWorldTransforms = true
      const want = generator.generate().attributes['position']!.array as Float32Array

      setSolverBackend('wasm', wasm)
      const picker = new MeshPicker(mesh, mesh.skeleton.bones)
      picker.pick(new Ray(new Vector3(0, 1, 5), new Vector3(0, 0, -1)))
      setSolverBackend('ts')
      const got = (
        picker as unknown as {
          posed: Map<unknown, { geometry: { attributes: { position: { array: Float32Array } } } }>
        }
      ).posed
        .values()
        .next().value!.geometry.attributes.position.array
      expect(firstMismatch(got, want, F32)).toBeNull()
    }
  })

  it('picks the same hits', () => {
    const { mesh, bones, pose } = skinnedSheet(60)
    const ts = new MeshPicker(mesh, bones)
    setSolverBackend('wasm', wasm)
    const rust = new MeshPicker(mesh, bones)
    rust.pick(new Ray(new Vector3(), new Vector3(0, 0, -1)))
    setSolverBackend('ts')
    let hits = 0
    for (const t of [0, 0.9, 2.2]) {
      pose(t)
      for (let i = 0; i < 40; i++) {
        const ray = new Ray(new Vector3(-1 + i * 0.05, 0.1 + i * 0.04, 6), new Vector3(0, 0, -1))
        const a = ts.pick(ray.clone())
        const b = rust.pick(ray.clone())
        expect(b?.joint).toBe(a?.joint)
        expect(b ? b.distance : 0).toBeCloseTo(a ? a.distance : 0, 5)
        if (a) hits++
      }
    }
    expect(hits).toBeGreaterThan(20)
    void MeshBVH
  })
})
