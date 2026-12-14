/* oxlint-disable unicorn/require-post-message-target-origin, unicorn/prefer-add-event-listener -- a worker's postMessage has no origin */
import {
  sceneRange,
  setSolverBackend,
  SolveWasm,
  solveRangeInThread,
  type ColliderPose,
  type ParentPose,
  RIDE_WORDS,
  type RangeRequest,
  type RangeScene,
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
const forgotten = new FinalizationRegistry<number>((id) => {
  for (const { worker, known } of pool) {
    known.delete(id)
    worker.postMessage({ kind: 'drop', id })
  }
})
/** The workers a range is split across, each with the ids of the objects it already holds. */
interface Member {
  worker: Worker
  known: Set<number>
}
let pool: Member[] = []
/** Frames below this are not worth splitting across workers. */
const MIN_CHUNK = 48
const MAX_WORKERS = 4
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
    const size = Math.max(1, Math.min(MAX_WORKERS, (navigator.hardwareConcurrency || 2) - 1))
    pool = Array.from({ length: size }, () => {
      const started = new Worker(new URL('./solve-worker.ts', import.meta.url), { type: 'module' })
      started.onmessage = ({ data }: { data: FromWorker }) => {
        if (data.kind !== 'ready') resolvers.get(data.seq)?.(data)
      }
      started.onerror = () => stopWorker()
      started.postMessage({ kind: 'init', bytes: wasm.slice(0) } satisfies ToWorker)
      return { worker: started, known: new Set<number>() }
    })
  } catch (error) {
    console.error('The wasm solver did not start; solving in TypeScript.', error)
    setSolverBackend('ts')
  }
}

function stopWorker(): void {
  for (const { worker } of pool) worker.terminate()
  pool = []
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

function idOf(value: object | null | undefined): number {
  if (!value) return 0
  let id = ids.get(value)
  if (id === undefined) {
    ids.set(value, (id = nextId++))
    forgotten.register(value, id)
  }
  return id
}

/** Solve a range, split by frames across the workers; each frame solves alone, so the result is the same. */
async function run(job: RangeJob): Promise<Float64Array> {
  const { request, parentPose, objects } = job
  const members = pool
  if (!members.length) return solveRangeInThread(request, { parentPose, objects })
  const { skeleton, clip, collisions, frames, joints, matrices } = request
  const scene = sceneRange(clip, frames, collisions, parentPose, objects)
  const chunks = Math.max(1, Math.min(members.length, Math.floor(frames.length / MIN_CHUNK)))
  const per = Math.ceil(frames.length / chunks)
  const rideWidth = RIDE_WORDS
  const colliderWidth = scene.colliders ? scene.colliders.length / frames.length : 0
  const [skeletonId, clipId, collisionsId] = [
    idOf(skeleton),
    idOf(clip),
    idOf(collisions?.length ? collisions : null),
  ]
  const values = new Map<number, unknown>([
    [skeletonId, skeleton],
    [clipId, clip],
    [collisionsId, collisions],
  ])
  const parts = Array.from({ length: chunks }, (_, c) => {
    const [from, to] = [c * per, Math.min(frames.length, (c + 1) * per)]
    const part: RangeRequest = { ...request, frames: frames.slice(from, to) }
    const sub: RangeScene = {
      rides: scene.rides && scene.rides.slice(from * rideWidth, to * rideWidth),
      colliders: scene.colliders && scene.colliders.slice(from * colliderWidth, to * colliderWidth),
    }
    const { worker, known } = members[c]!
    const fresh = [skeletonId, clipId, collisionsId]
      .filter((id) => id && !known.has(id))
      .map((id): [number, unknown] => [id, values.get(id)])
    for (const [id] of fresh) known.add(id)
    const seq = nextSeq++
    const message: ToWorker = {
      kind: 'range',
      seq,
      skeleton: skeletonId,
      clip: clipId,
      collisions: collisionsId,
      objects: fresh,
      frames: part.frames,
      joints,
      matrices,
      scene: sub,
    }
    const transfer: Transferable[] = []
    if (sub.rides) transfer.push(sub.rides.buffer as ArrayBuffer)
    if (sub.colliders) transfer.push(sub.colliders.buffer as ArrayBuffer)
    return new Promise<Float64Array>((resolve, reject) => {
      resolvers.set(seq, (reply) => {
        resolvers.delete(seq)
        if (reply.kind === 'range') resolve(reply.out)
        else if (pool.length) reject(new Error(reply.kind === 'error' ? reply.message : 'no reply'))
        else resolve(solveRangeInThread(part, { parentPose, objects }))
      })
      worker.postMessage(message, transfer)
    })
  })
  const outs = await Promise.all(parts)
  if (outs.length === 1) return outs[0]!
  const out = new Float64Array(outs.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of outs) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}
