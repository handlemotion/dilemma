import { collide, type CompiledCollision, type ColliderPose } from './collide.ts'
import { parentSpan, movesRoot, placeOnParent, type ParentPose } from './parenting.ts'
import { solvePose, type PosePreview } from './pose.ts'
import {
  PARENT_STRIDE,
  WORLD_STRIDE,
  type CompiledClip,
  type CompiledSkeleton,
  type Pose,
} from './skeleton.ts'
import { solveWasm } from './wasm.ts'

/** What rides on a parent and what collides, beyond the pose solve itself. */
export interface SceneOptions {
  preview?: PosePreview | undefined
  /** Where the parent object is, for a prop riding on it. */
  parentPose?: ParentPose | undefined
  collisions?: readonly CompiledCollision[] | undefined
  /** Where each collision's target object is. */
  objects?: ColliderPose | undefined
}

/** Slots of a collider block: present, shape, the target's world matrix. */
export const COLLIDER_WORDS = 18

/**
 * What the wasm solve needs of the parent at a frame, resolved in JS: the parent joint's world
 * matrix then the span's offset (23 slots), or null when the prop rides on nothing.
 */
export function sceneRide(
  clip: CompiledClip | null,
  frame: number,
  parentPose: ParentPose | undefined,
  preview?: PosePreview,
): Float64Array | null {
  const parents = clip?.parents
  const span = parents && parentPose ? parentSpan(parents, frame) : -1
  if (!parents || span < 0) return null
  const o = span * PARENT_STRIDE
  const end = parents.spans[o + 1]!
  const dropped = frame > end
  const parent =
    dropped && movesRoot(preview)
      ? null
      : parentPose!(parents.characters[span]!, dropped ? end : frame)
  if (!parent) return null
  const ride = new Float64Array(23)
  const joint = parents.spans[o + 2]! * WORLD_STRIDE
  ride.set(parent.world.subarray(joint, joint + 16))
  ride.set(parents.spans.subarray(o + 3, o + 10), 16)
  return ride
}

/** A collider block per collision at a frame, where its target object is. */
export function sceneColliders(
  collisions: readonly CompiledCollision[],
  objects: ColliderPose | undefined,
  frame: number,
): Float64Array {
  const colliders = new Float64Array(collisions.length * COLLIDER_WORDS)
  collisions.forEach(({ target }, c) => {
    const collider = target === null ? null : objects?.(target, frame)
    if (!collider) return
    const at = c * COLLIDER_WORDS
    colliders[at] = 1
    colliders[at + 1] = collider.shape === 'box' ? 1 : 2
    colliders.set(collider.pose.world.subarray(0, 16), at + 2)
  })
  return colliders
}

/**
 * `solvePose`, then `placeOnParent`, then `collide`. On the wasm backend the parent and the
 * target objects are looked up first, and the whole frame runs in one wasm call.
 */
export function solveScene(
  skeleton: CompiledSkeleton,
  clip: CompiledClip | null,
  frame: number,
  pose: Pose,
  { preview, parentPose, collisions = [], objects }: SceneOptions = {},
): void {
  const wasm = solveWasm()
  if (!wasm) {
    solvePose(skeleton, clip, frame, pose, preview)
    if (parentPose) placeOnParent(skeleton, clip, frame, pose, parentPose, preview)
    if (collisions.length) collide(skeleton, collisions, frame, pose, objects)
    return
  }
  const ride = sceneRide(clip, frame, parentPose, preview)
  const colliders = sceneColliders(collisions, objects, frame)
  wasm.solvePose(skeleton, clip, frame, pose, preview, { ride, collisions, colliders })
}
