import type { CompiledCollision, ColliderPose } from './collide.ts'
import type { ParentPose } from './parenting.ts'
import {
  COLLIDER_WORDS,
  sceneColliders,
  sceneRide,
  solveScene,
  type SceneOptions,
} from './scene.ts'
import { createPose, WORLD_STRIDE, type CompiledClip, type CompiledSkeleton } from './skeleton.ts'
import { solveWasm } from './wasm.ts'

/** Slots per frame of the ride blocks in `RangeScene`: a present flag, then 23. */
export const RIDE_WORDS = 24

/** Many frames of one clip. Each frame gives `joints` as 3 slots (position) or 16 (world matrix). */
export interface RangeRequest {
  skeleton: CompiledSkeleton
  clip: CompiledClip | null
  frames: Float64Array
  joints: Int32Array
  matrices: boolean
  collisions?: readonly CompiledCollision[] | undefined
}

/**
 * What a range needs of the scene, resolved in JS for every frame so the solve itself needs no
 * callbacks and can run in a worker: `rides` holds `RIDE_WORDS` per frame (null when nothing
 * rides), `colliders` one `COLLIDER_WORDS` block per collision per frame.
 */
export interface RangeScene {
  rides: Float64Array | null
  colliders: Float64Array | null
}

/** The parent and collider poses for each frame of a range. */
export function sceneRange(
  clip: CompiledClip | null,
  frames: Float64Array,
  collisions: readonly CompiledCollision[] = [],
  parentPose?: ParentPose,
  objects?: ColliderPose,
): RangeScene {
  let rides: Float64Array | null = null
  if (clip?.parents && parentPose) {
    rides = new Float64Array(frames.length * RIDE_WORDS)
    frames.forEach((frame, i) => {
      const ride = sceneRide(clip, frame, parentPose)
      if (!ride) return
      rides![i * RIDE_WORDS] = 1
      rides!.set(ride, i * RIDE_WORDS + 1)
    })
  }
  let colliders: Float64Array | null = null
  if (collisions.length) {
    const width = collisions.length * COLLIDER_WORDS
    colliders = new Float64Array(frames.length * width)
    frames.forEach((frame, i) =>
      colliders!.set(sceneColliders(collisions, objects, frame), i * width),
    )
  }
  return { rides, colliders }
}

/** The whole range in one wasm call. Needs `setSolverBackend('wasm', module)`. */
export function solveRange(request: RangeRequest, scene?: RangeScene): Float64Array {
  const wasm = solveWasm()
  if (!wasm) throw new Error('solveRange needs the wasm solver')
  return wasm.solveRange(request, scene)
}

/** The same range one `solveScene` per frame, on whichever backend is set. */
export function solveRangeInThread(
  { skeleton, clip, frames, joints, matrices, collisions = [] }: RangeRequest,
  options: Omit<SceneOptions, 'preview' | 'collisions'> = {},
): Float64Array {
  const width = matrices ? 16 : 3
  const out = new Float64Array(frames.length * joints.length * width)
  const pose = createPose(skeleton)
  frames.forEach((frame, i) => {
    solveScene(skeleton, clip, frame, pose, { ...options, collisions })
    joints.forEach((joint, j) => {
      const from = joint * WORLD_STRIDE + (matrices ? 0 : 12)
      out.set(pose.world.subarray(from, from + width), (i * joints.length + j) * width)
    })
  })
  return out
}
