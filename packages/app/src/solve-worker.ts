/* oxlint-disable unicorn/require-post-message-target-origin, unicorn/prefer-add-event-listener -- a worker's postMessage has no origin */
import {
  setSolverBackend,
  solveRange,
  SolveWasm,
  type CompiledCollision,
  type CompiledClip,
  type CompiledSkeleton,
  type RangeScene,
} from '@dilemma/solve'

/**
 * The solve off the main thread. It loads the wasm module, keeps the compiled skeletons, clips
 * and collisions it was sent by id, and answers range requests with one buffer each.
 */

export type ToWorker =
  | { kind: 'init'; bytes: ArrayBuffer }
  | { kind: 'drop'; id: number }
  | {
      kind: 'range'
      seq: number
      skeleton: number
      clip: number
      collisions: number
      /** Objects the worker has not seen yet, by id. */
      objects: [number, unknown][]
      frames: Float64Array
      joints: Int32Array
      matrices: boolean
      scene: RangeScene
    }

export type FromWorker =
  | { kind: 'ready' }
  | { kind: 'range'; seq: number; out: Float64Array }
  | { kind: 'error'; seq: number; message: string }

interface Scope {
  onmessage: ((event: { data: ToWorker }) => void) | null
  postMessage(message: FromWorker, transfer?: Transferable[]): void
}
declare const self: Scope

const objects = new Map<number, unknown>()
let ready: Promise<void> | null = null

self.onmessage = ({ data }) => {
  if (data.kind === 'init') {
    ready = SolveWasm.load(data.bytes).then((module) => {
      setSolverBackend('wasm', module)
      self.postMessage({ kind: 'ready' })
    })
    return
  }
  if (data.kind === 'drop') {
    objects.delete(data.id)
    return
  }
  const { seq } = data
  void (ready ?? Promise.reject(new Error('the solve worker was not started')))
    .then(() => {
      for (const [id, value] of data.objects) objects.set(id, value)
      const out = solveRange(
        {
          skeleton: objects.get(data.skeleton) as CompiledSkeleton,
          clip: (objects.get(data.clip) as CompiledClip | undefined) ?? null,
          collisions: objects.get(data.collisions) as CompiledCollision[] | undefined,
          frames: data.frames,
          joints: data.joints,
          matrices: data.matrices,
        },
        data.scene,
      )
      self.postMessage({ kind: 'range', seq, out }, [out.buffer])
    })
    .catch((error: unknown) =>
      self.postMessage({
        kind: 'error',
        seq,
        message: error instanceof Error ? error.message : String(error),
      }),
    )
}
