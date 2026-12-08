import { hypotInto, limbRoot } from '@dilemma/core'
import { multiplyQuaternion, toParentSpace } from './limb.ts'
import { LOCAL_STRIDE, WORLD_STRIDE, type CompiledSkeleton, type Pose } from './skeleton.ts'

/**
 * Bring the limb roots into reach before the analytic limb pass. A bounded,
 * damped coordinate solve distributes correction across the shoulders, spine
 * and pelvis. In-range targets leave the authored body pose alone.
 */
export function solveBody(skeleton: CompiledSkeleton, pose: Pose, updateWorld: UpdateWorld): void {
  const hips = skeleton.hips < 0 ? -1 : skeleton.controls[skeleton.hips]!
  if (hips < 0 || !anyWeight(pose.targetWeights)) return
  reachCost(skeleton, pose, pose.body.errors)
  if (scalars[COST]! < 1e-14) return
  descend(skeleton, pose, updateWorld, hips)
  // Probes only kept the joints the reach cost reads up to date.
  updateWorld(skeleton, pose)
}

/**
 * Numbers the body solve's helpers hand each other through memory rather than as arguments or
 * results. V8 boxes a double argument or result on the heap for a call it doesn't inline, and
 * the descent calls these hundreds of times a solve.
 */
const scalars = new Float64Array(3)
/** The weighted reach cost `reachCost` last measured. */
const COST = 0
/** A length `hypotInto` worked out. */
const LENGTH = 1
/** A difference of two points, for its length. */
const difference = new Float64Array(3)

/** Whether any limb has a target to reach. A loop, since a callback would allocate per solve. */
export function anyWeight(weights: Float64Array): boolean {
  for (let i = 0; i < weights.length; i++) if (weights[i]! > 0) return true
  return false
}

/** Recompose all world matrices, or only `joints[start..end)`, listed parents first. */
type UpdateWorld = (
  skeleton: CompiledSkeleton,
  pose: Pose,
  joints?: Int32Array,
  start?: number,
  end?: number,
) => void

function descend(
  skeleton: CompiledSkeleton,
  pose: Pose,
  updateWorld: UpdateWorld,
  hips: number,
): void {
  const { errors, probe, parameters } = pose.body
  let cost = scalars[COST]!
  const { probeJoints, probeStarts } = skeleton
  parameters.fill(0)
  // The world-space limb lengths set a translation limit for the pelvis.
  let reach = 0
  for (let limb = 0; limb < errors.length; limb++) {
    if (!pose.targetWeights[limb]) continue
    const tip = skeleton.limbTips[limb]!
    const root = limbRoot(skeleton.parents, tip) * WORLD_STRIDE
    const middle = skeleton.parents[tip]! * WORLD_STRIDE
    const end = tip * WORLD_STRIDE
    segmentLength(pose.world, root, middle)
    const upper = scalars[LENGTH]!
    segmentLength(pose.world, middle, end)
    reach = Math.max(reach, upper + scalars[LENGTH]!)
  }
  const hipParent = skeleton.parents[hips]! * WORLD_STRIDE

  for (let pass = 0; pass < 7; pass++) {
    const previousCost = cost
    for (let index = 0; index < parameters.length; index++) {
      const slot = Math.floor(index / 3)
      const joint = skeleton.bodyJoints[slot] ?? hips
      const from = probeStarts[slot]!
      const to = probeStarts[slot + 1]!
      const axis = index % 3
      const basis = hipParent + axis * 4
      if (hipParent >= 0) hypotInto(pose.world, basis, 3, scalars, LENGTH)
      const scale = hipParent < 0 ? 1 : scalars[LENGTH]!
      const limit = joint === hips ? (scale > 1e-12 ? (0.55 * reach) / scale : 0) : 0.28
      if (!limit) continue
      const old = parameters[index]!
      const step = (old >= 0 ? -1 : 1) * limit * 0.002
      parameters[index] = old + step
      applyBodyParameter(pose, joint, hips, index)
      updateWorld(skeleton, pose, probeJoints, from, to)
      reachCost(skeleton, pose, probe)

      let slope = 0
      let curvature = 0
      for (let limb = 0; limb < errors.length; limb++) {
        const derivative = (probe[limb]! - errors[limb]!) / step
        const weight = pose.targetWeights[limb]!
        slope += weight * derivative * errors[limb]!
        curvature += weight * derivative * derivative
      }
      const delta = -slope / (curvature + 1e-5)
      const desired = Math.max(-limit, Math.min(limit, old + delta))
      let accepted = false
      for (let retry = 0; retry < 5; retry++) {
        if (desired === old) break
        parameters[index] = old + (desired - old) * 0.5 ** retry
        applyBodyParameter(pose, joint, hips, index)
        updateWorld(skeleton, pose, probeJoints, from, to)
        reachCost(skeleton, pose, probe)
        const nextCost = scalars[COST]!
        if (nextCost >= cost) continue
        cost = nextCost
        errors.set(probe)
        accepted = true
        break
      }
      if (!accepted) {
        parameters[index] = old
        applyBodyParameter(pose, joint, hips, index)
        updateWorld(skeleton, pose, probeJoints, from, to)
      }
      if (cost < 1e-14) return
    }
    if (previousCost - cost < Math.max(1e-14, cost * 1e-5)) return
  }
}

/** Write the distance between two joints' world positions to `scalars[LENGTH]`. */
function segmentLength(world: Float64Array, from: number, to: number): void {
  for (let i = 0; i < 3; i++) difference[i] = world[from + 12 + i]! - world[to + 12 + i]!
  hypotInto(difference, 0, 3, scalars, LENGTH)
}

function applyBodyParameter(pose: Pose, joint: number, hips: number, index: number): void {
  const {
    controlLocal,
    local,
    body: { parameters, rotation },
  } = pose
  const offset = joint * LOCAL_STRIDE
  const axis = index % 3
  if (joint === hips) {
    local[offset + axis] = controlLocal[offset + axis]! + parameters[index]!
    return
  }
  const x = parameters[index - axis]!
  const y = parameters[index - axis + 1]!
  const z = parameters[index - axis + 2]!
  hypotInto(parameters, index - axis, 3, scalars, LENGTH)
  const angle = scalars[LENGTH]!
  const scale = angle ? Math.sin(angle / 2) / angle : 0
  rotation[0] = x * scale
  rotation[1] = y * scale
  rotation[2] = z * scale
  rotation[3] = Math.cos(angle / 2)
  multiplyQuaternion(local, offset + 3, controlLocal, offset + 3, rotation, 0)
}

/** Write each limb's normalized reach error to `errors` and their weighted sum to `scalars[COST]`. */
function reachCost(skeleton: CompiledSkeleton, pose: Pose, errors: Float64Array): void {
  const { parents, limbTips } = skeleton
  const {
    local,
    world,
    body: { point },
  } = pose
  let cost = 0
  for (let limb = 0; limb < errors.length; limb++) {
    errors[limb] = 0
    const weight = pose.targetWeights[limb]!
    if (!weight) continue
    const tip = limbTips[limb]!
    const middle = parents[tip]!
    const root = parents[middle]!
    const parent = parents[root]!
    const r = root * LOCAL_STRIDE
    const m = middle * LOCAL_STRIDE
    const t = tip * LOCAL_STRIDE
    point.set(pose.targets[limb]!)
    if (parent >= 0 && !toParentSpace(point, world, parent * WORLD_STRIDE)) continue
    for (let i = 0; i < 3; i++) difference[i] = point[i]! - local[r + i]!
    hypotInto(difference, 0, 3, scalars, LENGTH)
    const distance = scalars[LENGTH]!
    const scale = local[r + 7]!
    hypotInto(local, m, 3, scalars, LENGTH)
    const upper = scale * scalars[LENGTH]!
    for (let i = 0; i < 3; i++) difference[i] = local[t + i]! * local[m + 7 + i]!
    hypotInto(difference, 0, 3, scalars, LENGTH)
    const lower = scale * scalars[LENGTH]!
    const error = distance - Math.max(Math.abs(upper - lower), Math.min(distance, upper + lower))
    // Normalize each constraint to its own limb length, including scaled rigs.
    errors[limb] = error / (upper + lower)
    cost += weight * errors[limb]! ** 2
  }
  scalars[COST] = cost
}
