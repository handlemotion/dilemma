import { hypotInto } from '@dilemma/core'
import { multiplyQuaternion, rotate } from './limb.ts'
import { computeWorld, type PosePreview } from './pose.ts'
import {
  PARENT_STRIDE,
  WORLD_STRIDE,
  type CompiledClip,
  type CompiledParents,
  type CompiledSkeleton,
  type Pose,
} from './skeleton.ts'

/** The parent's solved pose at a frame, or null when it isn't in the scene. */
export type ParentPose = (characterId: string, frame: number) => Pose | null

/**
 * The span that places the prop at `frame`, or -1 where it plays its own keys. Inside a span it
 * rides on the joint. After the span ends it stays where it was dropped, until its next own key.
 */
export function parentSpan({ spans, keys }: CompiledParents, frame: number): number {
  let span = -1
  for (let i = 0; i * PARENT_STRIDE < spans.length && spans[i * PARENT_STRIDE]! <= frame; i++)
    span = i
  if (span < 0) return -1
  const end = spans[span * PARENT_STRIDE + 1]!
  if (frame <= end) return span
  for (let i = 0; i < keys.length; i++) if (keys[i]! > end) return keys[i]! <= frame ? -1 : span
  return span
}

/**
 * Ride a prop that `solvePose` has solved at `frame` on its parent, after the parent has been
 * solved. A dropped prop asks for its parent at the span's last frame. A `preview` that moves or
 * turns a dropped prop is a key in waiting, so it takes over as the key will; one that only
 * scales it leaves it where it was dropped. Returns whether it rides.
 */
export function placeOnParent(
  skeleton: CompiledSkeleton,
  clip: CompiledClip | null,
  frame: number,
  pose: Pose,
  parentPose: ParentPose,
  preview?: PosePreview,
): boolean {
  const parents = clip?.parents
  if (!parents) return false
  const span = parentSpan(parents, frame)
  if (span < 0) return false
  const o = span * PARENT_STRIDE
  const { spans } = parents
  const end = spans[o + 1]!
  if (frame > end && movesRoot(preview)) return false
  // Riding passes `frame` itself, never a new number V8 would have to box for the call.
  const character = parents.characters[span]!
  const parent = frame > end ? parentPose(character, end) : parentPose(character, frame)
  if (!parent) return false
  attachToParent(parent.world, spans[o + 2]!, spans, o + 3, pose.local, 0)
  for (let i = 0; i < 7; i++) {
    pose.authored[i] = pose.local[i]!
    pose.controlLocal[i] = pose.local[i]!
  }
  computeWorld(skeleton, pose)
  return true
}

/** Whether a preview sets the root's position or rotation, the channels a drop holds. */
export function movesRoot(preview: PosePreview | undefined): boolean {
  if (!preview) return false
  for (let i = 0; i < 7; i++) if (!Number.isNaN(preview.local[i]!)) return true
  return false
}

const turn = new Float64Array(4)
const point = new Float64Array(3)
/** A matrix's column lengths, then a quaternion's length, kept in memory rather than boxed. */
const scales = new Float64Array(4)

/**
 * Write a prop root's local translation and rotation at `local[to]`: the joint's solved world
 * transform, without its scale, times the offset at `offset[at]`. The prop keeps its own scale.
 */
export function attachToParent(
  world: Float64Array,
  joint: number,
  offset: Float64Array,
  at: number,
  local: Float64Array,
  to: number,
): void {
  rigidRotation(world, joint * WORLD_STRIDE, turn)
  for (let i = 0; i < 3; i++) point[i] = offset[at + i]!
  rotate(point, turn)
  const w = joint * WORLD_STRIDE + 12
  for (let i = 0; i < 3; i++) local[to + i] = world[w + i]! + point[i]!
  multiplyQuaternion(local, to + 3, turn, 0, offset, at + 3)
}

/** The offset that keeps a prop's root where it is in `local` when it rides on `joint`. */
export function parentOffset(
  world: Float64Array,
  joint: number,
  local: Float64Array,
  out: Float64Array,
): void {
  rigidRotation(world, joint * WORLD_STRIDE, turn)
  const w = joint * WORLD_STRIDE + 12
  for (let i = 0; i < 3; i++) point[i] = local[i]! - world[w + i]!
  rotate(point, turn, 0, -1)
  out.set(point)
  turn[0] = -turn[0]!
  turn[1] = -turn[1]!
  turn[2] = -turn[2]!
  multiplyQuaternion(out, 3, turn, 0, local, 3)
  hypotInto(out, 3, 4, scales, 3)
  const length = scales[3]! || 1
  for (let i = 3; i < 7; i++) out[i] = out[i]! / length
}

/** The rotation of a column-major matrix whose columns may carry scale. */
function rigidRotation(m: Float64Array, o: number, out: Float64Array): void {
  hypotInto(m, o, 3, scales, 0)
  hypotInto(m, o + 4, 3, scales, 1)
  hypotInto(m, o + 8, 3, scales, 2)
  const sx = scales[0]! || 1
  const sy = scales[1]! || 1
  const sz = scales[2]! || 1
  const m00 = m[o]! / sx,
    m10 = m[o + 1]! / sx,
    m20 = m[o + 2]! / sx
  const m01 = m[o + 4]! / sy,
    m11 = m[o + 5]! / sy,
    m21 = m[o + 6]! / sy
  const m02 = m[o + 8]! / sz,
    m12 = m[o + 9]! / sz,
    m22 = m[o + 10]! / sz
  const trace = m00 + m11 + m22
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1)
    out[0] = (m21 - m12) * s
    out[1] = (m02 - m20) * s
    out[2] = (m10 - m01) * s
    out[3] = 0.25 / s
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    out[0] = 0.25 * s
    out[1] = (m01 + m10) / s
    out[2] = (m02 + m20) / s
    out[3] = (m21 - m12) / s
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    out[0] = (m01 + m10) / s
    out[1] = 0.25 * s
    out[2] = (m12 + m21) / s
    out[3] = (m02 - m20) / s
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
    out[0] = (m02 + m20) / s
    out[1] = (m12 + m21) / s
    out[2] = 0.25 * s
    out[3] = (m10 - m01) / s
  }
  hypotInto(out, 0, 4, scales, 3)
  const length = scales[3]! || 1
  for (let i = 0; i < 4; i++) out[i] = out[i]! / length
}
