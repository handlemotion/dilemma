import {
  bezierInto,
  hypotInto,
  rotationAxisInto,
  type CurveAxis,
  type PoseKey,
} from '@dilemma/core'
import { sampleContact, blendRotation } from './contacts.ts'
import { solveWasm } from './wasm.ts'
import { anyWeight, solveBody } from './body.ts'
import { applyLimb, canSolveLimb, multiplyQuaternion, rotate } from './limb.ts'
import {
  CONTROL_KINDS,
  LOCAL_STRIDE,
  WORLD_STRIDE,
  CURVE_STRIDE,
  type CompiledClip,
  type CompiledSkeleton,
  type CompiledChannel,
  type CompiledLayer,
  type CompiledTrack,
  type Pose,
} from './skeleton.ts'

export interface PosePreview {
  local: Float64Array
  ik: Pick<Pose['ik'], 'tip' | 'target'> | null
  controls: (Float64Array | undefined)[]
}

export function compilePosePreview(
  skeleton: Pick<CompiledSkeleton, 'count' | 'controlIds'>,
  edits: readonly { joint: number; key: PoseKey }[],
): PosePreview {
  const local = new Float64Array(skeleton.count * LOCAL_STRIDE).fill(NaN)
  let ik: PosePreview['ik'] = null
  const controls: PosePreview['controls'] = []
  for (const { joint, key } of edits) {
    if (key.channel === 'ikTarget') ik = { tip: joint, target: Float64Array.from(key.value) }
    else if (key.channel === 'control')
      controls[skeleton.controlIds.indexOf(key.control)] = Float64Array.from(key.value)
    else local.set(key.value, joint * LOCAL_STRIDE + localOffsets[key.channel])
  }
  return { local, ik, controls }
}

const localOffsets = { translations: 0, rotations: 3, scales: 7 } as const

/**
 * Full pose solve: sample the clip at `frame` into local transforms, then
 * compose world matrices. Deterministic: same inputs, same output. Allocates
 * nothing. `frame` is a clip frame; fractional values interpolate between keys.
 */
export function solvePose(
  skeleton: CompiledSkeleton,
  clip: CompiledClip | null,
  frame: number,
  pose: Pose,
  preview?: PosePreview,
): void {
  const wasm = solveWasm()
  if (wasm) return wasm.solvePose(skeleton, clip, frame, pose, preview)
  pose.local.set(skeleton.rest)
  if (clip) sampleClip(clip, frame, pose.local)
  if (preview) {
    const { local } = preview
    for (let i = 0; i < local.length; i++) {
      const value = local[i]!
      if (!Number.isNaN(value)) pose.local[i] = value
    }
  }
  pose.authored.set(pose.local)
  bodyControl(skeleton, skeleton.hips, clip, frame, pose, preview)
  bodyControl(skeleton, skeleton.chest, clip, frame, pose, preview)
  bodyControl(skeleton, skeleton.head, clip, frame, pose, preview)
  pose.controlLocal.set(pose.local)
  computeWorld(skeleton, pose)
  pose.ik.tip = -1
  if (preview?.ik) {
    pose.ik.tip = preview.ik.tip
    pose.ik.target.set(preview.ik.target)
  } else if (clip?.limb) {
    pose.ik.tip = clip.limb.tip
    const o = pose.ik.tip * WORLD_STRIDE + 12
    for (let i = 0; i < 3; i++) pose.ik.target[i] = pose.world[o + i]!
    sampleChannel(clip.limb.targets, frame, pose.ik.target, 0, false)
  }
  const legacyLimb = pose.ik.tip < 0 ? -1 : skeleton.limbTips.indexOf(pose.ik.tip)
  const legacyTarget = skeleton.limbTargets[legacyLimb] ?? -1
  const legacyBend = skeleton.limbBends[legacyLimb] ?? -1
  const legacyOverridden =
    legacyLimb >= 0 &&
    !!(
      clip?.controls[legacyTarget] ||
      preview?.controls[legacyTarget] ||
      clip?.pins[legacyLimb] ||
      clip?.controls[legacyBend] ||
      preview?.controls[legacyBend]
    )
  pose.ik.applied = pose.ik.tip >= 0 && !legacyOverridden && applyLimb(skeleton, pose)
  if (pose.ik.applied) computeWorld(skeleton, pose)
  solveControls(skeleton, clip, frame, pose, preview)
}

/** The hips move and the chest and head turn by their own keys, before any limb solves. */
function bodyControl(
  skeleton: CompiledSkeleton,
  index: number,
  clip: CompiledClip | null,
  frame: number,
  pose: Pose,
  preview?: PosePreview,
): void {
  if (index < 0) return
  const translation = index === skeleton.hips
  const offset = skeleton.controls[index]! * LOCAL_STRIDE + (translation ? 0 : 3)
  const edit = preview?.controls[index]
  const channel = clip?.controls[index]
  if (edit) pose.local.set(edit, offset)
  else if (channel) sampleChannel(channel, frame, pose.local, offset, !translation)
}

function solveControls(
  skeleton: CompiledSkeleton,
  clip: CompiledClip | null,
  frame: number,
  pose: Pose,
  preview?: PosePreview,
): void {
  const {
    controlPositions,
    pinned,
    ik: { scratch },
  } = pose
  const { targetWeights, pinWeights, pinTransforms } = pose
  pinned.fill(0)
  targetWeights.fill(0)
  pinWeights.fill(0)
  for (let limb = 0; limb < skeleton.limbTips.length; limb++) {
    const index = skeleton.limbTargets[limb]!
    const tip = skeleton.limbTips[limb]!
    if (!canSolveLimb(skeleton, pose, tip)) continue
    const pin = clip?.pins[limb]
    const contactTrack = clip?.contacts[limb]
    const pinTransform = pinTransforms[limb]!
    if (contactTrack?.length) sampleContact(contactTrack, frame, pinTransform, pinWeights, limb)
    const weight = pinWeights[limb]!
    if (pin && weight < 1) {
      if (!weight) pinTransform.set(pin)
      else {
        for (let axis = 0; axis < 3; axis++)
          pinTransform[axis] = pin[axis]! + weight * (pinTransform[axis]! - pin[axis]!)
        blendRotation(pinTransform, 3, pin, 3, pinTransform, 3, pinWeights, limb)
      }
    }
    const strength = pin ? 1 : weight
    pinWeights[limb] = strength
    pinned[index] = Number(strength === 1)
    const edit = preview?.controls[index]
    const channel = clip?.controls[index]
    const legacy = pose.ik.tip === tip && strength > 0
    if (!strength && !edit && !channel && !legacy) continue
    const target = pose.targets[limb]!
    if (edit) target.set(edit)
    else if (channel) {
      // An axis with no keys holds where the hand or foot is now, never a value from another solve.
      if (channel.curves) worldPoint(pose, tip, target, 0)
      sampleChannel(channel, frame, target, 0, false)
    } else if (legacy) target.set(pose.ik.target)
    else worldPoint(pose, tip, target, 0)
    if (strength > 0) {
      for (let axis = 0; axis < 3; axis++) {
        target[axis] =
          strength === 1
            ? pinTransform[axis]!
            : target[axis]! + strength * (pinTransform[axis]! - target[axis]!)
      }
    }
    targetWeights[limb] = 1 + 9_999 * strength ** 2
  }
  if (pose.ik.applied && anyWeight(targetWeights)) {
    const limb = skeleton.limbTips.indexOf(pose.ik.tip)
    if (limb >= 0 && !targetWeights[limb]) {
      pose.targets[limb]!.set(pose.ik.target)
      targetWeights[limb] = 1
    }
  }
  solveBody(skeleton, pose, computeWorld)
  for (let limb = 0; limb < skeleton.limbTips.length; limb++) {
    const index = skeleton.limbTargets[limb]!
    const bendIndex = skeleton.limbBends[limb]!
    const tip = skeleton.limbTips[limb]!
    const { effectorTarget: target, effectorPole: pole } = scratch
    const strength = pinWeights[limb]!
    const bendEdit = preview?.controls[bendIndex]
    const bendChannel = clip?.controls[bendIndex]
    if (targetWeights[limb]) target.set(pose.targets[limb]!)
    else if (pose.ik.tip === tip) target.set(pose.ik.target)
    else worldPoint(pose, tip, target, 0)

    if (bendEdit) pole.set(bendEdit)
    else if (bendChannel) {
      if (bendChannel.curves) {
        bendMarker(skeleton, pose, tip, bendIndex * 3)
        for (let axis = 0; axis < 3; axis++) pole[axis] = controlPositions[bendIndex * 3 + axis]!
      }
      sampleChannel(bendChannel, frame, pole, 0, false)
    }

    if (targetWeights[limb] || bendEdit || bendChannel) {
      const solved = applyLimb(
        skeleton,
        pose,
        tip,
        target,
        bendEdit || bendChannel ? pole : undefined,
      )
      if (strength > 0) {
        const localRotation = tip * LOCAL_STRIDE + 3
        jointRotation(skeleton, pose, skeleton.parents[tip]!, scratch.ancestor)
        for (let axis = 0; axis < 3; axis++) scratch.ancestor[axis] = -scratch.ancestor[axis]!
        multiplyQuaternion(scratch.swing, 0, scratch.ancestor, 0, pinTransforms[limb]!, 3)
        blendRotation(
          pose.local,
          localRotation,
          pose.local,
          localRotation,
          scratch.swing,
          0,
          pinWeights,
          limb,
        )
      }
      if (solved || strength > 0) computeWorld(skeleton, pose)
    }
    controlPositions.set(target, index * 3)
    if (bendEdit || bendChannel) controlPositions.set(pole, bendIndex * 3)
    else bendMarker(skeleton, pose, tip, bendIndex * 3)
  }
  solveLook(skeleton, clip, frame, pose, preview)
  // Targets and bends sit where they were solved. Every other control sits on its joint.
  for (let i = 0; i < skeleton.controls.length; i++) {
    const kind = skeleton.kinds[i]!
    if (kind !== TARGET && kind !== BEND)
      worldPoint(pose, skeleton.controls[i]!, controlPositions, i * 3)
  }
}

const TARGET = CONTROL_KINDS.indexOf('target')
const BEND = CONTROL_KINDS.indexOf('bend')
/** The most the head turns from its authored rotation toward the target. */
const MAX_LOOK = (80 * Math.PI) / 180
/** Past this angle the turn eases into MAX_LOOK instead of stopping hard. */
const LOOK_KNEE = MAX_LOOK * 0.6
/** The unkeyed look target sits this many neck lengths ahead of the face. */
const LOOK_REACH = 4

/**
 * Turn the head's forward axis toward the look target, after the body and limbs have solved.
 * The turn is measured from the authored head, eased to at most MAX_LOOK and scaled by the
 * weight. Without keys the target rests ahead of the face, so a first drag starts in place.
 */
function solveLook(
  skeleton: CompiledSkeleton,
  clip: CompiledClip | null,
  frame: number,
  pose: Pose,
  preview?: PosePreview,
): void {
  const { look } = pose
  look.weight = 0
  if (skeleton.look < 0) return
  const head = skeleton.controls[skeleton.look]!
  const { target, forward, axis, rotation, parent, swing } = look
  for (let i = 0; i < 4; i++) look.authored[i] = pose.local[head * LOCAL_STRIDE + 3 + i]!
  const neck = skeleton.parents[head]!
  const offset = head * WORLD_STRIDE + 12
  jointRotation(skeleton, pose, head, rotation)
  forward.set(skeleton.lookForward)
  rotate(forward, rotation)

  const edit = preview?.controls[skeleton.look]
  const channel = clip?.controls[skeleton.look]
  if (edit) target.set(edit)
  else {
    let reach = 0
    if (neck >= 0) {
      const n = neck * WORLD_STRIDE + 12
      for (let i = 0; i < 3; i++) axis[i] = pose.world[offset + i]! - pose.world[n + i]!
      hypotInto(axis, 0, 3, scalars, LENGTH)
      reach = scalars[LENGTH]!
    }
    reach = reach * LOOK_REACH || 0.5
    for (let i = 0; i < 3; i++) target[i] = pose.world[offset + i]! + forward[i]! * reach
    // An axis with no keys holds where the head faces, like a hand's unkeyed axis.
    if (channel) sampleChannel(channel, frame, target, 0, false)
  }
  pose.controlPositions.set(target, skeleton.look * 3)
  if (!edit && !channel) return

  let weight = 1
  if (clip?.lookWeight && sampleCurve(clip.lookWeight, frame))
    weight = Math.min(1, Math.max(0, scalars[VALUE]!))
  look.weight = weight
  if (!weight) return

  for (let i = 0; i < 3; i++) axis[i] = target[i]! - pose.world[offset + i]!
  hypotInto(axis, 0, 3, scalars, LENGTH)
  const distance = scalars[LENGTH]!
  if (!(distance > 1e-9)) return
  const cos = Math.min(
    1,
    Math.max(
      -1,
      (forward[0]! * axis[0]! + forward[1]! * axis[1]! + forward[2]! * axis[2]!) / distance,
    ),
  )
  const angle = Math.acos(cos)
  // The turn axis is forward × aim. A target straight behind turns the head about world up.
  const ax = forward[1]! * axis[2]! - forward[2]! * axis[1]!
  const ay = forward[2]! * axis[0]! - forward[0]! * axis[2]!
  const az = forward[0]! * axis[1]! - forward[1]! * axis[0]!
  axis[0] = ax
  axis[1] = ay
  axis[2] = az
  hypotInto(axis, 0, 3, scalars, LENGTH)
  if (scalars[LENGTH]! <= distance * 1e-9) {
    if (cos > 0) return
    axis[0] = -forward[1]! * forward[0]!
    axis[1] = 1 - forward[1]! * forward[1]!
    axis[2] = -forward[1]! * forward[2]!
    hypotInto(axis, 0, 3, scalars, LENGTH)
    if (scalars[LENGTH]! < 1e-9) {
      axis[0] = 1
      axis[1] = 0
      axis[2] = 0
    }
  }
  hypotInto(axis, 0, 3, scalars, LENGTH)
  const size = scalars[LENGTH]!
  const span = MAX_LOOK - LOOK_KNEE
  const turn =
    weight *
    (angle <= LOOK_KNEE ? angle : LOOK_KNEE + span * (1 - Math.exp((LOOK_KNEE - angle) / span)))
  const sin = Math.sin(turn / 2) / size
  for (let i = 0; i < 3; i++) swing[i] = axis[i]! * sin
  swing[3] = Math.cos(turn / 2)

  // A world turn W on a head under parent P is the local turn P⁻¹ W P.
  if (neck >= 0) jointRotation(skeleton, pose, neck, parent)
  else {
    parent.fill(0)
    parent[3] = 1
  }
  multiplyQuaternion(swing, 0, swing, 0, parent, 0)
  for (let i = 0; i < 3; i++) parent[i] = -parent[i]!
  multiplyQuaternion(swing, 0, parent, 0, swing, 0)
  const local = head * LOCAL_STRIDE + 3
  multiplyQuaternion(pose.local, local, swing, 0, pose.local, local)
  computeWorld(skeleton, pose)
}

function worldPoint(pose: Pose, joint: number, out: Float64Array, offset: number): void {
  for (let axis = 0; axis < 3; axis++)
    out[offset + axis] = pose.world[joint * WORLD_STRIDE + 12 + axis]!
}

/** Place the bend handle beyond the middle joint along its current bend direction. */
function bendMarker(skeleton: CompiledSkeleton, pose: Pose, tip: number, offset: number): void {
  const middle = skeleton.parents[tip]!
  const root = skeleton.parents[middle]!
  const {
    controlPositions,
    ik: {
      scratch: { upper, aim },
    },
  } = pose
  worldPoint(pose, root, upper, 0)
  worldPoint(pose, tip, aim, 0)
  for (let i = 0; i < 3; i++) aim[i] = aim[i]! - upper[i]!
  hypotInto(aim, 0, 3, scalars, LENGTH)
  const length = scalars[LENGTH]!
  if (length > 0) {
    for (let i = 0; i < 3; i++) aim[i] = aim[i]! / length
  }
  worldPoint(pose, middle, controlPositions, offset)
  for (let i = 0; i < 3; i++) upper[i] = controlPositions[offset + i]! - upper[i]!
  const projection = upper[0]! * aim[0]! + upper[1]! * aim[1]! + upper[2]! * aim[2]!
  hypotInto(upper, 0, 3, scalars, LENGTH)
  const upperLength = scalars[LENGTH]!
  for (let i = 0; i < 3; i++) upper[i] = upper[i]! - aim[i]! * projection
  hypotInto(upper, 0, 3, scalars, LENGTH)
  let bend = scalars[LENGTH]!
  if (bend <= upperLength * 1e-6) {
    const axis = Math.abs(aim[2]!) > 0.9 ? 1 : 2
    for (let i = 0; i < 3; i++) upper[i] = Number(i === axis) - aim[i]! * aim[axis]!
    hypotInto(upper, 0, 3, scalars, LENGTH)
    bend = scalars[LENGTH]!
  }
  if (bend > 0) {
    for (let i = 0; i < 3; i++) {
      controlPositions[offset + i] =
        controlPositions[offset + i]! + upper[i]! * ((upperLength * 0.45) / bend)
    }
  }
}

export function jointRotation(
  skeleton: CompiledSkeleton,
  pose: Pose,
  joint: number,
  out: Float64Array,
): void {
  out.fill(0)
  out[3] = 1
  for (let i = joint; i >= 0; i = skeleton.parents[i]!) {
    multiplyQuaternion(out, 0, pose.local, i * LOCAL_STRIDE + 3, out, 0)
  }
  normalizeQuaternion(out, 0)
}

export function sampleClip(clip: CompiledClip, frame: number, local: Float64Array): void {
  for (let l = 0; l < clip.layers.length; l++) {
    const layer = clip.layers[l]!
    if (layer.weight === 0) continue
    if (layer.additive) addTracks(layer, frame, local)
    else if (layer.weight === 1) sampleTracks(layer.tracks, frame, local)
    else blendTracks(layer, frame, local)
  }
  sampleTracks(clip.tracks, frame, local)
}

function sampleTracks(tracks: readonly CompiledTrack[], frame: number, local: Float64Array) {
  for (let k = 0; k < tracks.length; k++) {
    const track = tracks[k]!
    const o = track.joint * LOCAL_STRIDE
    if (track.translations) sampleChannel(track.translations, frame, local, o, false)
    if (track.rotations) sampleChannel(track.rotations, frame, local, o + 3, true)
    if (track.scales) sampleChannel(track.scales, frame, local, o + 7, false)
  }
}

/**
 * Layer scratch: the pose below at 0, the layer's value at 4. Sampling into a copy of the pose
 * below lets a curve's unkeyed axes keep what is underneath, as they do at full weight.
 */
const layerValue = new Float64Array(8)

/**
 * Numbers the sampling helpers hand each other through memory rather than as arguments or
 * results. V8 boxes a double argument or result on the heap for a call it doesn't inline, and
 * which calls it inlines is up to its budget, so this keeps every sample allocation-free.
 */
const scalars = new Float64Array(3 + 7)
/** A slerp's fraction. */
const FRACTION = 0
/** The value `sampleCurve` found. */
const VALUE = 1
/** A quaternion's length. */
const LENGTH = 2
/** `bezierInto`'s seven inputs. */
const BEZIER = 3
/** A rotation curve's three angles in degrees, before they become a quaternion. */
const angles = new Float64Array(3)
/** A slerp's two chords: the difference and the sum of its quaternions, then their lengths. */
const chords = new Float64Array(8 + 2)
const CHORD_LENGTHS = 8

/** An override layer below full weight: blend each keyed channel from the pose below to its own. */
function blendTracks({ tracks, weight }: CompiledLayer, frame: number, local: Float64Array) {
  for (let k = 0; k < tracks.length; k++) {
    const track = tracks[k]!
    const o = track.joint * LOCAL_STRIDE
    for (let v = 0; v < VECTOR_OFFSETS.length; v++) {
      const offset = VECTOR_OFFSETS[v]!
      const channel = offset ? track.scales : track.translations
      if (!channel) continue
      for (let i = 0; i < 3; i++) layerValue[4 + i] = local[o + offset + i]!
      sampleChannel(channel, frame, layerValue, 4, false)
      for (let i = 0; i < 3; i++) {
        const below = local[o + offset + i]!
        local[o + offset + i] = below + (layerValue[4 + i]! - below) * weight
      }
    }
    if (!track.rotations) continue
    for (let i = 0; i < 4; i++) layerValue[i] = layerValue[4 + i] = local[o + 3 + i]!
    sampleChannel(track.rotations, frame, layerValue, 4, true)
    scalars[FRACTION] = weight
    slerpInto(layerValue, 0, 1, local, o + 3)
  }
}

/**
 * An additive layer offsets the pose below: translation adds, rotation turns after the rotation
 * below and scale multiplies. Unkeyed axes hold no offset, and the weight scales the offset.
 */
function addTracks({ tracks, weight }: CompiledLayer, frame: number, local: Float64Array) {
  for (let k = 0; k < tracks.length; k++) {
    const track = tracks[k]!
    const o = track.joint * LOCAL_STRIDE
    if (track.translations) {
      layerValue.fill(0, 4, 7)
      sampleChannel(track.translations, frame, layerValue, 4, false)
      for (let i = 0; i < 3; i++) local[o + i] = local[o + i]! + layerValue[4 + i]! * weight
    }
    if (track.scales) {
      layerValue.fill(1, 4, 7)
      sampleChannel(track.scales, frame, layerValue, 4, false)
      for (let i = 0; i < 3; i++)
        local[o + 7 + i] = local[o + 7 + i]! * (1 + (layerValue[4 + i]! - 1) * weight)
    }
    if (track.rotations) {
      layerValue.fill(0)
      layerValue[3] = layerValue[7] = 1
      sampleChannel(track.rotations, frame, layerValue, 4, true)
      if (weight !== 1) {
        scalars[FRACTION] = weight
        slerpInto(layerValue, 0, 1, layerValue, 4)
      }
      multiplyQuaternion(local, o + 3, local, o + 3, layerValue, 4)
    }
  }
}

const VECTOR_OFFSETS = [0, 7] as const

/** Sample a vector channel, or with `rotation` a quaternion one, into `out` at `offset`. */
function sampleChannel(
  channel: CompiledChannel,
  frame: number,
  out: Float64Array,
  offset: number,
  rotation: boolean,
): void {
  const { curves } = channel
  if (curves) {
    if (rotation) {
      // An axis with no keys keeps its angle from the rotation underneath.
      for (let axis = 0; axis < 3; axis++) {
        if (sampleCurve(curves[axis]!, frame)) angles[axis] = scalars[VALUE]!
        else rotationAxisInto(out, offset, axis as CurveAxis, angles, axis)
      }
      const halfRadians = Math.PI / 360
      const ax = angles[0]! * halfRadians
      const ay = angles[1]! * halfRadians
      const az = angles[2]! * halfRadians
      const sx = Math.sin(ax)
      const sy = Math.sin(ay)
      const sz = Math.sin(az)
      const cx = Math.cos(ax)
      const cy = Math.cos(ay)
      const cz = Math.cos(az)
      out[offset] = sx * cy * cz + cx * sy * sz
      out[offset + 1] = cx * sy * cz - sx * cy * sz
      out[offset + 2] = cx * cy * sz + sx * sy * cz
      out[offset + 3] = cx * cy * cz - sx * sy * sz
    } else {
      for (let axis = 0; axis < 3; axis++)
        if (sampleCurve(curves[axis]!, frame)) out[offset + axis] = scalars[VALUE]!
    }
    return
  }
  const { frames, values } = channel
  const n = frames.length
  if (n === 0) return
  // Find the key span [a, b] holding the frame, clamped at both ends.
  let a = 0
  let b = 0
  let t = 0
  if (frame <= frames[0]!) {
    a = b = 0
  } else if (frame >= frames[n - 1]!) {
    a = b = n - 1
  } else {
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (frames[mid]! <= frame) lo = mid
      else hi = mid
    }
    a = lo
    b = hi
    t = (frame - frames[a]!) / (frames[b]! - frames[a]!)
  }
  if (rotation) {
    scalars[FRACTION] = t
    slerpInto(values, a, b, out, offset)
    return
  }
  const ia = a * 3
  const ib = b * 3
  for (let i = 0; i < 3; i++)
    out[offset + i] = values[ia + i]! + (values[ib + i]! - values[ia + i]!) * t
}

/** Write a curve's value at `frame` to `scalars[VALUE]`, or return false when it has no keys. */
function sampleCurve(data: Float64Array, frame: number): boolean {
  if (!data.length) return false
  if (frame <= data[0]!) {
    scalars[VALUE] = data[1]!
    return true
  }
  let lo = 0
  let hi = data.length / CURVE_STRIDE
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (data[mid * CURVE_STRIDE]! <= frame) lo = mid
    else hi = mid
  }
  const a = lo * CURVE_STRIDE
  const b = hi * CURVE_STRIDE
  const start = data[a + 1]!
  const mode = data[a + 2]!
  if (b === data.length || frame === data[a] || mode === 0) {
    scalars[VALUE] = start
    return true
  }
  const end = data[b + 1]!
  const span = data[b]! - data[a]!
  const t = (frame - data[a]!) / span
  if (mode === 1) {
    scalars[VALUE] = start + (end - start) * t
    return true
  }
  scalars[BEZIER] = t
  scalars[BEZIER + 1] = data[a + 5]! / span
  scalars[BEZIER + 2] = data[b + 3]! / span
  scalars[BEZIER + 3] = start
  scalars[BEZIER + 4] = data[a + 6]!
  scalars[BEZIER + 5] = data[b + 4]!
  scalars[BEZIER + 6] = end
  bezierInto(scalars, BEZIER, scalars, VALUE)
  return true
}

/** Shortest-arc quaternion slerp, normalized. */
export function slerp(
  q: Float64Array,
  a: number,
  b: number,
  t: number,
  out: Float64Array,
  o: number,
): void {
  scalars[FRACTION] = t
  slerpInto(q, a, b, out, o)
}

/** `slerp` by the fraction in `scalars[FRACTION]`. `out` may overlap `q`. */
function slerpInto(q: Float64Array, a: number, b: number, out: Float64Array, o: number): void {
  const t = scalars[FRACTION]!
  const ia = a * 4
  const ib = b * 4
  const ax = q[ia]!
  const ay = q[ia + 1]!
  const az = q[ia + 2]!
  const aw = q[ia + 3]!
  let bx = q[ib]!
  let by = q[ib + 1]!
  let bz = q[ib + 2]!
  let bw = q[ib + 3]!
  let cos = ax * bx + ay * by + az * bz + aw * bw
  if (cos < 0) {
    cos = -cos
    bx = -bx
    by = -by
    bz = -bz
    bw = -bw
  }
  // The angle between them from the chord lengths, which stays accurate for nearby rotations
  // where acos loses half its digits. A blend between rotations a few degrees apart is still a
  // true slerp, so a weighted layer keyed to show a pose lands on it exactly.
  chords[0] = ax - bx
  chords[1] = ay - by
  chords[2] = az - bz
  chords[3] = aw - bw
  chords[4] = ax + bx
  chords[5] = ay + by
  chords[6] = az + bz
  chords[7] = aw + bw
  hypotInto(chords, 0, 4, chords, CHORD_LENGTHS)
  hypotInto(chords, 4, 4, chords, CHORD_LENGTHS + 1)
  const theta = 2 * Math.atan2(chords[CHORD_LENGTHS]!, chords[CHORD_LENGTHS + 1]!)
  let wa: number
  let wb: number
  if (theta < 1e-9) {
    wa = 1 - t
    wb = t
  } else {
    const sin = Math.sin(theta)
    wa = Math.sin((1 - t) * theta) / sin
    wb = Math.sin(t * theta) / sin
  }
  out[o] = ax * wa + bx * wb
  out[o + 1] = ay * wa + by * wb
  out[o + 2] = az * wa + bz * wb
  out[o + 3] = aw * wa + bw * wb
  normalizeQuaternion(out, o)
}

/** Scale the quaternion at `q[o]` to unit length, leaving a zero quaternion as it is. */
function normalizeQuaternion(q: Float64Array, o: number): void {
  hypotInto(q, o, 4, scalars, LENGTH)
  const length = scalars[LENGTH]! || 1
  for (let i = 0; i < 4; i++) q[o + i] = q[o + i]! / length
}

/**
 * World matrix per joint = parent world × local TRS. Column-major. With
 * `joints`, recompose only `joints[start..end)`, listed parents first.
 */
export function computeWorld(
  skeleton: CompiledSkeleton,
  pose: Pose,
  joints?: Int32Array,
  start = 0,
  end = joints ? joints.length : skeleton.count,
): void {
  const { local, world } = pose
  const parents = skeleton.parents
  for (let k = start; k < end; k++) {
    const i = joints ? joints[k]! : k
    const l = i * LOCAL_STRIDE
    const w = i * WORLD_STRIDE
    composeTRS(local, l, world, w)
    const p = parents[i]!
    if (p >= 0) multiplyInPlaceLeft(world, p * WORLD_STRIDE, w)
  }
}

function composeTRS(src: Float64Array, s: number, out: Float64Array, o: number): void {
  const tx = src[s]!
  const ty = src[s + 1]!
  const tz = src[s + 2]!
  const x = src[s + 3]!
  const y = src[s + 4]!
  const z = src[s + 5]!
  const w = src[s + 6]!
  const sx = src[s + 7]!
  const sy = src[s + 8]!
  const sz = src[s + 9]!
  const x2 = x + x
  const y2 = y + y
  const z2 = z + z
  const xx = x * x2
  const xy = x * y2
  const xz = x * z2
  const yy = y * y2
  const yz = y * z2
  const zz = z * z2
  const wx = w * x2
  const wy = w * y2
  const wz = w * z2
  out[o] = (1 - (yy + zz)) * sx
  out[o + 1] = (xy + wz) * sx
  out[o + 2] = (xz - wy) * sx
  out[o + 3] = 0
  out[o + 4] = (xy - wz) * sy
  out[o + 5] = (1 - (xx + zz)) * sy
  out[o + 6] = (yz + wx) * sy
  out[o + 7] = 0
  out[o + 8] = (xz + wy) * sz
  out[o + 9] = (yz - wx) * sz
  out[o + 10] = (1 - (xx + yy)) * sz
  out[o + 11] = 0
  out[o + 12] = tx
  out[o + 13] = ty
  out[o + 14] = tz
  out[o + 15] = 1
}

/** m[b] = m[a] × m[b], both column-major 4x4 inside the same buffer. */
function multiplyInPlaceLeft(m: Float64Array, a: number, b: number): void {
  for (let col = 0; col < 4; col++) {
    const c = b + col * 4
    const b0 = m[c]!
    const b1 = m[c + 1]!
    const b2 = m[c + 2]!
    const b3 = m[c + 3]!
    for (let row = 0; row < 4; row++) {
      m[c + row] =
        m[a + row]! * b0 + m[a + 4 + row]! * b1 + m[a + 8 + row]! * b2 + m[a + 12 + row]! * b3
    }
  }
}

/** World-space position of a joint, read from its matrix. */
export function jointPosition(pose: Pose, joint: number, out: [number, number, number]): void {
  const o = joint * WORLD_STRIDE
  out[0] = pose.world[o + 12]!
  out[1] = pose.world[o + 13]!
  out[2] = pose.world[o + 14]!
}
