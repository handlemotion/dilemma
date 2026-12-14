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
  preview?: PosePreview
  /** Where the parent object is, for a prop riding on it. */
  parentPose?: ParentPose
  collisions?: readonly CompiledCollision[]
  /** Where each collision's target object is. */
  objects?: ColliderPose
}

/** Slots of a collider block: present, shape, the target's world matrix. */
const COLLIDER_WORDS = 18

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
  let ride: Float64Array | null = null
  const parents = clip?.parents
  const span = parents && parentPose ? parentSpan(parents, frame) : -1
  if (parents && span >= 0) {
    const o = span * PARENT_STRIDE
    const end = parents.spans[o + 1]!
    const dropped = frame > end
    const parent =
      dropped && movesRoot(preview)
        ? null
        : parentPose!(parents.characters[span]!, dropped ? end : frame)
    if (parent) {
      ride = new Float64Array(23)
      const joint = parents.spans[o + 2]! * WORLD_STRIDE
      ride.set(parent.world.subarray(joint, joint + 16))
      ride.set(parents.spans.subarray(o + 3, o + 10), 16)
    }
  }
  const colliders = new Float64Array(collisions.length * COLLIDER_WORDS)
  collisions.forEach(({ target }, c) => {
    const collider = target === null ? null : objects?.(target, frame)
    if (!collider) return
    const at = c * COLLIDER_WORDS
    colliders[at] = 1
    colliders[at + 1] = collider.shape === 'box' ? 1 : 2
    colliders.set(collider.pose.world.subarray(0, 16), at + 2)
  })
  wasm.solvePose(skeleton, clip, frame, pose, preview, { ride, collisions, colliders })
}
