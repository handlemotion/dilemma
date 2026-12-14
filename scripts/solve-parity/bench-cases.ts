import { bezierInto, hypotInto, rotationAxisInto } from '@dilemma/core'
import { createPose, solvePose } from '@dilemma/solve'
import { FRAMES, scene } from '@dilemma/solve/fixture'
import { loadSolveWasm } from './parity.ts'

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

  const { skeleton, clip } = scene(70)
  const pose = createPose(skeleton)

  return [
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
    {
      // A motion path refresh: hundreds of solves in a row.
      name: 'solvePose 70 joints x400 (motion path)',
      heavy: true,
      ts: () => {
        for (let i = 0; i < 400; i++) solvePose(skeleton, clip, FRAMES[i % FRAMES.length]!, pose)
      },
    },
  ]
}
