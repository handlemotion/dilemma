import { bezierInto, hypotInto, rotationAxisInto } from '@dilemma/core'
import { createPose, solvePose, solveScene } from '@dilemma/solve'
import { FRAMES, scene } from '@dilemma/solve/fixture'
import { MeshPicker } from '@dilemma/view/picking'
import { Ray, Vector3 } from 'three'
import { setSolverBackend } from '@dilemma/solve'
import { collisionScene } from './collision-scene.ts'
import { loadSolveWasm } from './parity.ts'
import { skinnedSheet } from './skin-mesh.ts'

export interface Bench {
  name: string
  ts: () => void
  /** Absent until the section is ported. */
  wasm?: () => void
  /** A run takes long enough (tens of ms) that it gets fewer repeats. */
  heavy?: boolean
}

function input(length: number) {
  const data = new Float64Array(length)
  for (let i = 0; i < length; i++) data[i] = Math.sin(i * 12.9898) * 0.5 + 0.5
  return data
}

/**
 * Add a case per ported section: `ts` and `wasm` do the same work, with the wasm side's arrays
 * taken from `wasm.arena` before the run, so a run allocates nothing.
 */
export async function cases(): Promise<Bench[]> {
  const wasm = await loadSolveWasm()
  const N = 1000
  // The same inputs, in JS memory for the TypeScript functions and in wasm memory for Rust.
  const pair = (data: Float64Array) => [data, wasm.arena.copy(data)] as const
  const [args, wargs] = pair(input(N * 7))
  const [vecs, wvecs] = pair(input(N * 4))
  const [out, wout] = pair(new Float64Array(N))

  // One pick on a heavy mesh (300 x 300 = 90k vertices, 70 bones): the pose changes each run.
  const sheet = skinnedSheet(300)
  const tsPicker = new MeshPicker(sheet.mesh, sheet.bones)
  setSolverBackend('wasm', wasm)
  const rustPicker = new MeshPicker(sheet.mesh, sheet.bones)
  rustPicker.pick(new Ray(new Vector3(0, 1, 5), new Vector3(0, 0, -1)))
  setSolverBackend('ts')
  const ray = new Ray(new Vector3(0, 1, 5), new Vector3(0, 0, -1))
  let t = 0
  const pick = (picker: MeshPicker) => () => {
    sheet.pose((t += 0.1))
    picker.pick(ray)
  }

  return [
    {
      name: 'MeshPicker.pick 90k vertices',
      heavy: true,
      ts: pick(tsPicker),
      wasm: pick(rustPicker),
    },
    {
      name: `bezierInto x${N}`,
      ts: () => {
        for (let i = 0; i < N; i++) bezierInto(args, i * 7, out, i)
      },
      wasm: () => {
        for (let i = 0; i < N; i++) wasm.bezierInto(wargs, i * 7, wout, i)
      },
    },
    {
      name: `hypotInto x${N}`,
      ts: () => {
        for (let i = 0; i < N; i++) hypotInto(vecs, i * 4, 3, out, i)
      },
      wasm: () => {
        for (let i = 0; i < N; i++) wasm.hypotInto(wvecs, i * 4, 3, wout, i)
      },
    },
    {
      name: `rotationAxisInto x${N}`,
      ts: () => {
        for (let i = 0; i < N; i++) rotationAxisInto(vecs, i * 4, (i % 3) as 0 | 1 | 2, out, i)
      },
      wasm: () => {
        for (let i = 0; i < N; i++) wasm.rotationAxisInto(wvecs, i * 4, i % 3, wout, i)
      },
    },
    ...[70, 150].map((count): Bench => {
      // The same solves with a ground and a ball colliding, as the viewport runs them.
      const s = collisionScene(count)
      const pose = createPose(s.skeleton)
      const options = { collisions: s.collisions, objects: s.objects }
      const run = () => {
        for (let i = 0; i < 400; i++)
          solveScene(s.skeleton, s.clip, FRAMES[i % FRAMES.length]!, pose, options)
      }
      return {
        name: `solvePose with collisions ${count} joints x400`,
        heavy: true,
        ts: run,
        wasm: () => {
          setSolverBackend('wasm', wasm)
          run()
          setSolverBackend('ts')
        },
      }
    }),
    ...[70, 150].map((count): Bench => {
      // A motion path refresh: hundreds of solves in a row.
      const { skeleton, clip } = scene(count)
      const pose = createPose(skeleton)
      const run = (solve: typeof solvePose) => () => {
        for (let i = 0; i < 400; i++) solve(skeleton, clip, FRAMES[i % FRAMES.length]!, pose)
      }
      return {
        name: `solvePose ${count} joints x400 (motion path)`,
        heavy: true,
        ts: run(solvePose),
        wasm: run(wasm.solvePose),
      }
    }),
  ]
}
