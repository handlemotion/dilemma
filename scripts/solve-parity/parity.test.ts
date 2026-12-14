import { bezierInto, hypotInto, rotationAxisInto } from '@dilemma/core'
import {
  CURVE_STRIDE,
  compilePosePreview,
  createPose,
  type Pose,
  LOCAL_STRIDE,
  setSolverBackend,
  solverBackend,
  solvePose,
  sceneRange,
  solveRange,
  solveRangeInThread,
  solveScene,
  solveWasm,
  WORLD_STRIDE,
  type SolveWasm,
} from '@dilemma/solve'
import { FRAMES, scene } from '@dilemma/solve/fixture'
import { MeshPicker } from '@dilemma/view/picking'
import { MeshBVH, StaticGeometryGenerator } from 'three-mesh-bvh'
import { Ray, Vector3 } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MathGolden, PoseGolden } from './cases.ts'
import { collisionScene } from './collision-scene.ts'
import { firstMismatch, loadSolveWasm, readGolden, SOLVE_TOLERANCE, TOLERANCE } from './parity.ts'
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

/** Every field of the pose a caller can read, flattened, in a fixed order. */
function snapshot(pose: Pose): number[] {
  return [
    ...pose.local,
    ...pose.world,
    ...pose.authored,
    ...pose.controlLocal,
    ...pose.targets.flatMap((t) => [...t]),
    ...pose.targetWeights,
    ...pose.pinTransforms.flatMap((t) => [...t]),
    ...pose.pinWeights,
    ...pose.controlPositions,
    ...pose.pinned,
    pose.ik.tip,
    Number(pose.ik.applied),
    ...pose.ik.target,
    ...pose.ik.fkRotations,
    pose.look.weight,
    ...pose.look.authored,
    ...pose.look.target,
    ...pose.look.forward,
  ]
}

describe('solvePose through wasm', () => {
  it.each([70, 150])('matches TypeScript on every frame of a %i joint rig', (count) => {
    const { skeleton, clip } = scene(count)
    const expected = createPose(skeleton)
    const actual = createPose(skeleton)
    for (const frame of [0, ...FRAMES, 200]) {
      solvePose(skeleton, clip, frame, expected)
      setSolverBackend('wasm', wasm)
      solvePose(skeleton, clip, frame, actual)
      setSolverBackend('ts')
      expect(firstMismatch(snapshot(actual), snapshot(expected), SOLVE_TOLERANCE)).toBeNull()
    }
  })

  it.each([70, 150])('matches the goldens of a %i joint rig', (count) => {
    const golden = readGolden<PoseGolden>(`pose-combined-${count}`)
    const { skeleton, clip } = scene(golden.count)
    const pose = createPose(skeleton)
    setSolverBackend('wasm', wasm)
    golden.frames.forEach((frame, i) => {
      solvePose(skeleton, clip, frame, pose)
      expect(firstMismatch(pose.world, golden.world[i]!, SOLVE_TOLERANCE)).toBeNull()
    })
    setSolverBackend('ts')
  })

  it('matches without a clip and with a preview', () => {
    const { skeleton, clip } = scene(70)
    const expected = createPose(skeleton)
    const actual = createPose(skeleton)
    const edits = [{ joint: 5, key: { channel: 'rotations', value: [0.2, 0.1, 0, 0.97] } }] as const
    const preview = compilePosePreview(skeleton, edits as never)
    for (const [c, p] of [
      [null, undefined],
      [clip, preview],
    ] as const) {
      solvePose(skeleton, c, 12, expected, p)
      setSolverBackend('wasm', wasm)
      solvePose(skeleton, c, 12, actual, p)
      setSolverBackend('ts')
      expect(firstMismatch(snapshot(actual), snapshot(expected), SOLVE_TOLERANCE)).toBeNull()
    }
  })
})

describe('collide and parenting through wasm', () => {
  it.each([70, 150])('solveScene matches TypeScript on a %i joint rig', (count) => {
    const s = collisionScene(count)
    const expected = createPose(s.skeleton)
    const actual = createPose(s.skeleton)
    const options = { collisions: s.collisions, objects: s.objects }
    let moved = 0
    for (const frame of [0, ...FRAMES, 200]) {
      solveScene(s.skeleton, s.clip, frame, expected, options)
      solvePose(s.skeleton, s.clip, frame, actual)
      if (firstMismatch(actual.world, expected.world, 1e-12) !== null) moved++
      setSolverBackend('wasm', wasm)
      solveScene(s.skeleton, s.clip, frame, actual, options)
      setSolverBackend('ts')
      expect(firstMismatch(snapshot(actual), snapshot(expected), SOLVE_TOLERANCE)).toBeNull()
    }
    // The collisions really move the pose, or this proves nothing.
    expect(moved).toBeGreaterThan(5)
  })

  it('rides the sword on the hand and lifts it off the ground', () => {
    const s = collisionScene(70)
    const hero = createPose(s.skeleton)
    const expected = createPose(s.prop)
    const actual = createPose(s.prop)
    for (const frame of [0, 5, 12, 30, 119, 120, 150]) {
      solvePose(s.skeleton, s.clip, frame, hero)
      const options = { parentPose: () => hero, collisions: s.swordCollisions }
      solveScene(s.prop, s.propClip, frame, expected, options)
      setSolverBackend('wasm', wasm)
      solveScene(s.prop, s.propClip, frame, actual, options)
      setSolverBackend('ts')
      expect(firstMismatch(snapshot(actual), snapshot(expected), TOLERANCE)).toBeNull()
    }
    // It rode, and was lifted to the floor's height.
    expect(expected.world[13]).toBeGreaterThan(1.2)
  })
})

describe('solveRange', () => {
  const frames = Float64Array.from([0, 1.25, 5, 12.5, 30, 119, 120, 150, 200])
  const joints = Int32Array.from([0, 3, 10, 20, 40])

  it.each([70, 150])('matches solveScene frame by frame on a %i joint rig', (count) => {
    const s = collisionScene(count)
    const request = { skeleton: s.skeleton, clip: s.clip, frames, joints, matrices: true }
    const collisions = { ...request, collisions: s.collisions }
    const ranged = sceneRange(s.clip, frames, s.collisions, undefined, s.objects)
    // A worker gets a structured clone of the skeleton, the clip and the collisions.
    const sent = structuredClone(collisions)
    setSolverBackend('wasm', wasm)
    const actual = solveRange(sent, structuredClone(ranged))
    // The same code in one thread: bit for bit.
    const sameCode = solveRangeInThread(collisions, { objects: s.objects })
    setSolverBackend('ts')
    const expected = solveRangeInThread(collisions, { objects: s.objects })
    expect(firstMismatch(actual, sameCode, 0)).toBeNull()
    expect(firstMismatch(actual, expected, SOLVE_TOLERANCE)).toBeNull()
    const plain = solveRangeInThread(request)
    expect(firstMismatch(actual, plain, 1e-12)).not.toBeNull()
  })

  it('gives positions, and rides a prop on its parent', () => {
    const s = collisionScene(70)
    const hero = createPose(s.skeleton)
    const parentPose = () => hero
    solvePose(s.skeleton, s.clip, 30, hero)
    const request = {
      skeleton: s.prop,
      clip: s.propClip,
      frames: Float64Array.from([0, 30, 119, 120, 150]),
      joints: Int32Array.from([0]),
      matrices: false,
      collisions: s.swordCollisions,
    }
    const ranged = sceneRange(s.propClip, request.frames, s.swordCollisions, parentPose)
    expect(ranged.rides).not.toBeNull()
    setSolverBackend('wasm', wasm)
    const actual = solveRange(request, ranged)
    setSolverBackend('ts')
    const expected = solveRangeInThread(request, { parentPose })
    expect(actual.length).toBe(request.frames.length * 3)
    expect(firstMismatch(actual, expected, TOLERANCE)).toBeNull()
  })
})
