/* oxlint-disable unicorn/require-post-message-target-origin, unicorn/prefer-add-event-listener -- a worker's postMessage has no origin */
import {
  sceneRange,
  setSolverBackend,
  SolveWasm,
  solveRangeInThread,
  type ColliderPose,
  type ParentPose,
  type RangeRequest,
} from '@dilemma/solve'
import type { FromWorker, ToWorker } from './solve-worker.ts'

/**
 * Range solves for the UI: motion paths, onion skins. The frames are solved in a worker and come
 * back as one buffer, so the main thread only compiles the request and reads the result. Where
 * no worker runs (tests, a failed start) the same range is solved on the calling thread.
 *
 * Each channel keeps one request in flight. A newer generation on a channel drops what is still
 * waiting, and the result of an older one resolves null, so the latest request wins.
 */

export interface RangeJob {
  request: RangeRequest
  /** Where the parent and the collision targets are, which only the main thread can look up. */
  parentPose?: ParentPose | undefined
  objects?: ColliderPose | undefined
}

interface Pending {
  job: RangeJob
  generation: number
  resolve: (out: Float64Array | null) => void
}

interface Channel {
  generation: number
  waiting: Pending[]
  busy: boolean
}

const channels = new Map<string, Channel>()
const resolvers = new Map<number, (message: FromWorker) => void>()
const ids = new WeakMap<object, number>()
const forgotten = new FinalizationRegistry<number>((id) =>
  worker?.postMessage({ kind: 'drop', id }),
)
let worker: Worker | null = null
let nextId = 1
let nextSeq = 1

/** `?solver=ts` or localStorage `solver=ts` keeps the TypeScript solver, for comparing. */
function wantsTs(): boolean {
  try {
    return (
      new URLSearchParams(location.search).get('solver') === 'ts' ||
      localStorage.getItem('solver') === 'ts'
    )
  } catch {
    return false
  }
}

/** Make the wasm solver the default, here and in a worker. The TypeScript solver stays as the fallback. */
export async function startSolver(): Promise<void> {
  if (wantsTs()) return
  try {
    // Loaded here, not imported, so tests that never start the solver need no wasm file.
    const url = (await import('../../solve/wasm/solve.wasm?url')).default
    const wasm = await (await fetch(url)).arrayBuffer()
    setSolverBackend('wasm', await SolveWasm.load(wasm.slice(0)))
    if (typeof Worker === 'undefined') return
    const started = new Worker(new URL('./solve-worker.ts', import.meta.url), { type: 'module' })
    started.onmessage = ({ data }: { data: FromWorker }) => {
      if (data.kind !== 'ready') resolvers.get(data.seq)?.(data)
    }
    started.onerror = () => stopWorker()
    started.postMessage({ kind: 'init', bytes: wasm } satisfies ToWorker, [wasm])
    worker = started
  } catch (error) {
    console.error('The wasm solver did not start; solving in TypeScript.', error)
    setSolverBackend('ts')
  }
}

function stopWorker(): void {
  worker?.terminate()
  worker = null
  for (const resolve of resolvers.values()) resolve({ kind: 'error', seq: 0, message: 'stopped' })
}

/** Start a new generation on a channel; anything older that is still waiting is dropped. */
export function beginRange(channel: string): number {
  let state = channels.get(channel)
  if (!state) channels.set(channel, (state = { generation: 0, waiting: [], busy: false }))
  state.generation++
  for (const { resolve } of state.waiting.splice(0)) resolve(null)
  return state.generation
}

/** Solve a range in the worker, or null when a newer generation took over. */
export function solveRangeAsync(
  channel: string,
  generation: number,
  job: RangeJob,
): Promise<Float64Array | null> {
  const state = channels.get(channel)
  if (!state || state.generation !== generation) return Promise.resolve(null)
  return new Promise((resolve) => {
    state.waiting.push({ job, generation, resolve })
    void pump(state)
  })
}

async function pump(state: Channel): Promise<void> {
  if (state.busy) return
  const next = state.waiting.shift()
  if (!next) return
  state.busy = true
  let out: Float64Array | null = null
  try {
    out = await run(next.job)
  } catch (error) {
    console.error('A range solve failed.', error)
  }
  state.busy = false
  next.resolve(state.generation === next.generation ? out : null)
  void pump(state)
}

function run({ request, parentPose, objects }: RangeJob): Promise<Float64Array> {
  const active = worker
  if (!active) return Promise.resolve(solveRangeInThread(request, { parentPose, objects }))
  const { skeleton, clip, collisions, frames, joints, matrices } = request
  const scene = sceneRange(clip, frames, collisions, parentPose, objects)
  const fresh: [number, unknown][] = []
  const idOf = (value: object | null | undefined): number => {
    if (!value) return 0
    let id = ids.get(value)
    if (id === undefined) {
      ids.set(value, (id = nextId++))
      forgotten.register(value, id)
      fresh.push([id, value])
    }
    return id
  }
  const seq = nextSeq++
  const message: ToWorker = {
    kind: 'range',
    seq,
    skeleton: idOf(skeleton),
    clip: idOf(clip),
    collisions: idOf(collisions?.length ? collisions : null),
    objects: fresh,
    frames,
    joints,
    matrices,
    scene,
  }
  const transfer: Transferable[] = []
  if (scene.rides) transfer.push(scene.rides.buffer as ArrayBuffer)
  if (scene.colliders) transfer.push(scene.colliders.buffer as ArrayBuffer)
  return new Promise((resolve, reject) => {
    resolvers.set(seq, (reply) => {
      resolvers.delete(seq)
      if (reply.kind === 'range') resolve(reply.out)
      else if (worker) reject(new Error(reply.kind === 'error' ? reply.message : 'no reply'))
      else resolve(solveRangeInThread(request, { parentPose, objects }))
    })
    active.postMessage(message, transfer)
  })
}
