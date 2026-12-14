import { CONTACT_TRANSITION_FRAMES, evaluatedTracks, keyFrames } from '@dilemma/core'
import { multiplyQuaternion, rotate } from './limb.ts'
import {
  componentControls,
  rigLimbs,
  type ControlId,
  type ControlKind,
  controlKind,
  type Effector,
  curveHandles,
  type CurveKey,
  type Clip,
  type JointTrack,
  type KeyChannel,
  type Rig,
  type Skeleton,
  limbRoot,
} from '@dilemma/core'

/** Floats per joint in a local pose: translation (3), rotation quaternion xyzw (4), scale (3). */
export const LOCAL_STRIDE = 10
/** Floats per joint in a world pose: a column-major 4x4 matrix, as in glTF. */
export const WORLD_STRIDE = 16

/** Control kinds as the solver indexes them in `CompiledSkeleton.kinds`. */
export const CONTROL_KINDS: readonly ControlKind[] = [
  'translation',
  'rotation',
  'target',
  'bend',
  'fk',
]

export interface CompiledSkeleton {
  count: number
  /** Parent index per joint, -1 for roots. Parents precede children. */
  parents: Int32Array
  /** Rest pose, LOCAL_STRIDE floats per joint. */
  rest: Float64Array
  /** The rig's controls, component by component. */
  controlIds: readonly ControlId[]
  /** The joint each control in `controlIds` drives. */
  controls: Int32Array
  /** What each control in `controlIds` does, as a `CONTROL_KINDS` index. */
  kinds: Uint8Array
  /** Control indices of the hips, chest, head and look target, -1 when the rig has none. */
  hips: number
  chest: number
  head: number
  look: number
  /** The IK control of each limb, in rig order. Pins and contacts are indexed the same way. */
  effectors: readonly Effector[]
  /** Per limb: its tip joint, the control indices of its IK target and bend, and 1 for a hand. */
  limbTips: Int32Array
  limbTargets: Int32Array
  limbBends: Int32Array
  hands: Uint8Array
  bodyJoints: Int32Array
  /** The way the head faces, as a unit vector in the head joint's own frame. */
  lookForward: Float64Array
  /**
   * The joints a body solve probe recomposes, parents first: for `bodyJoints[k]`
   * (k = bodyJoints.length for the hips), `probeJoints[probeStarts[k]..probeStarts[k + 1])`.
   */
  probeJoints: Int32Array
  probeStarts: Int32Array
}

/** Where a control sits in `controlIds`, `controls` and the pose's control arrays, or -1. */
export function controlIndex(skeleton: CompiledSkeleton, id: ControlId): number {
  return skeleton.controlIds.indexOf(id)
}

export interface Pose {
  local: Float64Array
  world: Float64Array
  authored: Float64Array
  controlLocal: Float64Array
  targets: Float64Array[]
  targetWeights: Float64Array
  pinTransforms: Float64Array[]
  pinWeights: Float64Array
  body: {
    parameters: Float64Array
    /** Each parameter's range: the most it moves either way. */
    limits: Float64Array
    errors: Float64Array
    probe: Float64Array
    /** The reach errors' derivatives, one row of parameters per limb. */
    jacobian: Float64Array
    /** Each limb's root-to-target vector's derivatives, three rows of parameters per limb. */
    aimJacobian: Float64Array
    /** The step's damping of the limb roots' motion, a square of parameters. */
    damping: Float64Array
    /** 1 for a parameter that moves freely in a step, 0 for one held at a value. */
    free: Float64Array
    /** Where a step moves each parameter, in units of its range. */
    delta: Float64Array
    /** The parameters where a step starts. */
    start: Float64Array
    /** The step's answer so far, inside every parameter's range, in units of its range. */
    feasible: Float64Array
    /** The step's regularized matrix, then its Cholesky factor. */
    normal: Float64Array
    gradient: Float64Array
    /** The step's matrix solved against each targeted limb's derivatives. */
    columns: Float64Array
    /** Per-limb scratch for the step's complementarity problem, sized for the rig's limbs. */
    limbs: {
      aims: Float64Array
      probeAims: Float64Array
      sides: Float64Array
      targeted: Int32Array
      coupling: Float64Array
      linearized: Float64Array
      force: Float64Array
      best: Float64Array
      pushes: Float64Array
      small: Float64Array
    }
    point: Float64Array
    rotation: Float64Array
  }
  /** World-space marker positions indexed like `CompiledSkeleton.controlIds`. */
  controlPositions: Float64Array
  pinned: Uint8Array
  look: {
    /** How far the head turned toward the look target this frame, from 0 to 1. */
    weight: number
    /** The head's local rotation before the look turned it, as its keys and the body solve left it. */
    authored: Float64Array
    target: Float64Array
    forward: Float64Array
    axis: Float64Array
    rotation: Float64Array
    parent: Float64Array
    swing: Float64Array
  }
  ik: {
    tip: number
    target: Float64Array
    applied: boolean
    fkRotations: Float64Array
    scratch: ReturnType<typeof createLimbScratch>
  }
}

export interface CompiledTrack {
  joint: number
  translations: CompiledChannel | null
  rotations: CompiledChannel | null
  scales: CompiledChannel | null
}

export const CURVE_STRIDE = 7
export type CompiledChannel =
  | { frames: Int32Array; values: Float64Array; curves?: never }
  | { curves: [Float64Array, Float64Array, Float64Array] }

/** A stored layer: it overrides or adds to the pose below it, scaled by its weight. */
export interface CompiledLayer {
  additive: boolean
  weight: number
  tracks: CompiledTrack[]
}

export interface CompiledClip {
  start: number
  end: number
  /** The unmuted stored layers, bottom to top. */
  layers: CompiledLayer[]
  /** The editing pass, which overrides everything below it. */
  tracks: CompiledTrack[]
  limb: { tip: number; targets: CompiledChannel } | null
  /** Indexed like `CompiledSkeleton.controlIds`. */
  controls: (CompiledChannel | null)[]
  /** Indexed like `CompiledSkeleton.effectors`. */
  pins: (Float64Array | null)[]
  contacts: Float64Array[]
  /** The look weight as a curve, CURVE_STRIDE floats per key. */
  lookWeight: Float64Array | null
  parents: CompiledParents | null
}

export function compileSkeleton(skeleton: Skeleton, rig?: Rig): CompiledSkeleton {
  const count = skeleton.joints.length
  const parents = new Int32Array(count)
  const rest = new Float64Array(count * LOCAL_STRIDE)
  skeleton.joints.forEach((joint, i) => {
    if (joint.parent >= i) {
      throw new Error(`Joint ${joint.name} (${i}) must come after its parent (${joint.parent}).`)
    }
    parents[i] = joint.parent
    const o = i * LOCAL_STRIDE
    rest.set(joint.rest.translation, o)
    rest.set(joint.rest.rotation, o + 3)
    rest.set(joint.rest.scale, o + 7)
  })
  const fitted = rig?.confirmed ? rig.components.flatMap(componentControls) : []
  const controlIds = fitted.map(([id]) => id)
  const controls = Int32Array.from(fitted, ([, joint]) => joint)
  const kinds = Uint8Array.from(controlIds, (id) => CONTROL_KINDS.indexOf(controlKind(id)))
  const find = (id: ControlId) => controlIds.indexOf(id)
  const limbs = rigLimbs(rig)
  const effectors = limbs.map(({ id }) => `${id}/ik` as const)
  const limbTargets = Int32Array.from(effectors, (id) => controlIds.indexOf(id))
  const limbBends = Int32Array.from(limbs, ({ id }) => controlIds.indexOf(`${id}/pole`))
  const limbTips = Int32Array.from(limbTargets, (index) => controls[index]!)
  const hands = Uint8Array.from(limbs, ({ end }) => Number(end === 'hand'))
  const hipsIndex = find('spine/hips')
  const hips = hipsIndex < 0 ? -1 : controls[hipsIndex]!
  const pivots = new Set<number>()
  if (hips >= 0) {
    for (let limb = 0; limb < limbTips.length; limb++) {
      if (!hands[limb]) continue
      const root = limbRoot(parents, limbTips[limb]!)
      if (root < 0) continue
      const shoulder = parents[root]!
      let spine = shoulder
      while (spine >= 0 && spine !== hips && parents[spine] !== hips) spine = parents[spine]!
      if (spine < 0 || spine === hips) continue
      pivots.add(shoulder)
      pivots.add(spine)
    }
  }
  const look = find('neck/look')
  const bodyJoints = Int32Array.from(pivots)
  return {
    count,
    parents,
    rest,
    controlIds,
    controls,
    kinds,
    hips: hipsIndex,
    chest: find('spine/chest'),
    head: find('neck/head'),
    look,
    effectors,
    limbTips,
    limbTargets,
    limbBends,
    hands,
    bodyJoints,
    lookForward: lookForward(parents, rest, look < 0 ? -1 : controls[look]!),
    ...probes(parents, hips, limbTips, bodyJoints),
  }
}

/**
 * The head faces the character's front, glTF's +Z, with the neck's direction taken out so a
 * head tipped in the rest pose still looks level. A neck that runs along Z, as in a Z-up rig,
 * faces -Y instead. The result stays exact rather than snapping to the nearest joint axis, so
 * a head joint whose axes sit at an angle still looks straight ahead.
 */
function lookForward(parents: Int32Array, rest: Float64Array, head: number): Float64Array {
  const forward = Float64Array.of(0, 0, 1)
  if (head < 0) return forward
  const rotation = Float64Array.of(0, 0, 0, 1)
  const parent = Float64Array.of(0, 0, 0, 1)
  for (let joint = parents[head]!; joint >= 0; joint = parents[joint]!)
    multiplyQuaternion(parent, 0, rest, joint * LOCAL_STRIDE + 3, parent, 0)
  normalizeQuaternion(parent)
  multiplyQuaternion(rotation, 0, parent, 0, rest, head * LOCAL_STRIDE + 3)
  normalizeQuaternion(rotation)
  const up = rest.slice(head * LOCAL_STRIDE, head * LOCAL_STRIDE + 3)
  rotate(up, parent)
  const length = Math.hypot(up[0]!, up[1]!, up[2]!)
  if (parents[head]! >= 0 && length > 0) {
    for (let axis = 0; axis < 3; axis++) up[axis] = up[axis]! / length
    if (Math.abs(up[2]!) > 0.9) forward.set([0, -1, 0])
    const along = forward[0]! * up[0]! + forward[1]! * up[1]! + forward[2]! * up[2]!
    for (let axis = 0; axis < 3; axis++) forward[axis] = forward[axis]! - along * up[axis]!
  }
  rotate(forward, rotation, 0, -1)
  const size = Math.hypot(forward[0]!, forward[1]!, forward[2]!)
  for (let axis = 0; axis < 3; axis++) forward[axis] = forward[axis]! / size
  return forward
}

function normalizeQuaternion(q: Float64Array): void {
  const length = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) || 1
  for (let i = 0; i < 4; i++) q[i] = q[i]! / length
}

/**
 * The reach cost reads only the world matrix of each limb root's parent, so a
 * probe on a body joint recomposes just the joints from it down to those.
 */
function probes(parents: Int32Array, hips: number, limbTips: Int32Array, bodyJoints: Int32Array) {
  const read = new Uint8Array(parents.length)
  for (const tip of limbTips) {
    const root = limbRoot(parents, tip)
    for (let joint = root < 0 ? -1 : parents[root]!; joint >= 0; joint = parents[joint]!)
      read[joint] = 1
  }
  const probeStarts = new Int32Array(bodyJoints.length + 2)
  const probeJoints: number[] = []
  for (let slot = 0; slot <= bodyJoints.length; slot++) {
    const moved = bodyJoints[slot] ?? hips
    for (let joint = moved < 0 ? parents.length : moved; joint < parents.length; joint++) {
      if (!read[joint]) continue
      let ancestor = joint
      while (ancestor > moved) ancestor = parents[ancestor]!
      if (ancestor === moved) probeJoints.push(joint)
    }
    probeStarts[slot + 1] = probeJoints.length
  }
  return { probeJoints: Int32Array.from(probeJoints), probeStarts }
}

export function createPose(skeleton: CompiledSkeleton): Pose {
  const parameters = (skeleton.bodyJoints.length + 1) * 3
  return {
    local: new Float64Array(skeleton.count * LOCAL_STRIDE),
    world: new Float64Array(skeleton.count * WORLD_STRIDE),
    authored: new Float64Array(skeleton.count * LOCAL_STRIDE),
    controlLocal: new Float64Array(skeleton.count * LOCAL_STRIDE),
    targets: skeleton.effectors.map(() => new Float64Array(3)),
    targetWeights: new Float64Array(skeleton.effectors.length),
    pinTransforms: skeleton.effectors.map(() => new Float64Array(7)),
    pinWeights: new Float64Array(skeleton.effectors.length),
    body: {
      parameters: new Float64Array(parameters),
      limits: new Float64Array(parameters),
      errors: new Float64Array(skeleton.effectors.length),
      probe: new Float64Array(skeleton.effectors.length),
      jacobian: new Float64Array(skeleton.effectors.length * parameters),
      aimJacobian: new Float64Array(skeleton.effectors.length * 3 * parameters),
      damping: new Float64Array(parameters * parameters),
      free: new Float64Array(parameters),
      delta: new Float64Array(parameters),
      start: new Float64Array(parameters),
      feasible: new Float64Array(parameters),
      normal: new Float64Array(parameters * parameters),
      gradient: new Float64Array(parameters),
      columns: new Float64Array(skeleton.effectors.length * parameters),
      limbs: {
        aims: new Float64Array(skeleton.effectors.length * 3),
        probeAims: new Float64Array(skeleton.effectors.length * 3),
        sides: new Float64Array(skeleton.effectors.length),
        targeted: new Int32Array(skeleton.effectors.length),
        coupling: new Float64Array(skeleton.effectors.length ** 2),
        linearized: new Float64Array(skeleton.effectors.length),
        force: new Float64Array(skeleton.effectors.length),
        best: new Float64Array(skeleton.effectors.length),
        pushes: new Float64Array(skeleton.effectors.length),
        small: new Float64Array(skeleton.effectors.length ** 2),
      },
      point: new Float64Array(3),
      rotation: new Float64Array(4),
    },
    controlPositions: new Float64Array(skeleton.controlIds.length * 3),
    pinned: new Uint8Array(skeleton.controlIds.length),
    look: {
      weight: 0,
      authored: new Float64Array(4),
      target: new Float64Array(3),
      forward: new Float64Array(3),
      axis: new Float64Array(3),
      rotation: new Float64Array(4),
      parent: new Float64Array(4),
      swing: new Float64Array(4),
    },
    ik: {
      tip: -1,
      target: new Float64Array(3),
      applied: false,
      fkRotations: new Float64Array(8),
      scratch: createLimbScratch(),
    },
  }
}

function createLimbScratch() {
  return {
    upper: new Float64Array(3),
    lower: new Float64Array(3),
    aim: new Float64Array(3),
    target: new Float64Array(3),
    normal: new Float64Array(3),
    bend: new Float64Array(3),
    elbow: new Float64Array(3),
    transport: new Float64Array(4),
    swing: new Float64Array(4),
    rootDelta: new Float64Array(4),
    pole: new Float64Array(3),
    effectorTarget: new Float64Array(3),
    effectorPole: new Float64Array(3),
    ancestor: new Float64Array(4),
  }
}

/**
 * Floats per contact in a compiled contact track: start and end frames, the world position (3)
 * and rotation (4) the effector holds, then the blend-in and blend-out lengths in frames.
 */
export const CONTACT_STRIDE = 11
export const CONTACT_BLEND_IN = 9
export const CONTACT_BLEND_OUT = 10

const compiledTracks = new WeakMap<JointTrack, CompiledTrack>()

export function compileClip(
  clip: Clip,
  skeleton: Pick<CompiledSkeleton, 'count' | 'controlIds' | 'effectors'>,
): CompiledClip {
  const jointCount = skeleton.count
  // A command gives an edited track a new object, so an untouched track keeps its compiled copy.
  const compileTracks = (tracks: JointTrack[]) =>
    tracks.map((track): CompiledTrack => {
      if (track.joint < 0 || track.joint >= jointCount) {
        throw new Error(`Clip ${clip.name} has a track for missing joint ${track.joint}.`)
      }
      const known = compiledTracks.get(track)
      if (known) return known
      const compiled: CompiledTrack = {
        joint: track.joint,
        translations: compileChannel(track.translations, 3),
        rotations: compileChannel(track.rotations, 4),
        scales: compileChannel(track.scales, 3),
      }
      compiledTracks.set(track, compiled)
      return compiled
    })
  const layers = (clip.layers ?? [])
    .filter((layer) => !layer.muted)
    .map((layer) => ({
      additive: layer.mode === 'additive',
      weight: layer.weight ?? 1,
      tracks: compileTracks(layer.tracks),
    }))
  const tracks = compileTracks(clip.tracks)
  const targets = compileChannel(clip.limb?.targets, 3)
  const limb = clip.limb && targets ? { tip: clip.limb.tip, targets } : null
  const controls = skeleton.controlIds.map((id) =>
    controlKind(id) === 'fk'
      ? null
      : compileChannel(clip.controls?.[id], controlKind(id) === 'rotation' ? 4 : 3),
  )
  const pins = skeleton.effectors.map((id) => {
    const pin = clip.pins?.[id]
    return pin ? Float64Array.from([...pin.position, ...pin.rotation]) : null
  })
  const contacts = skeleton.effectors.map((effector) => {
    const entries = (clip.contacts ?? []).filter((entry) => entry.effector === effector)
    entries.sort((a, b) => a.start - b.start)
    const data = new Float64Array(entries.length * CONTACT_STRIDE)
    let offset = 0
    for (const { start, end, anchor, prop, blendIn, blendOut } of entries) {
      data[offset] = start
      data[offset + 1] = end
      data[offset + CONTACT_BLEND_IN] = blendIn ?? CONTACT_TRANSITION_FRAMES
      data[offset + CONTACT_BLEND_OUT] = blendOut ?? CONTACT_TRANSITION_FRAMES
      const point = Float64Array.from(anchor.position)
      if (prop) {
        rotate(point, Float64Array.from(prop.rotation))
        for (let axis = 0; axis < 3; axis++) point[axis] = point[axis]! + prop.position[axis]!
        multiplyQuaternion(
          data,
          offset + 5,
          Float64Array.from(prop.rotation),
          0,
          Float64Array.from(anchor.rotation),
          0,
        )
      } else data.set(anchor.rotation, offset + 5)
      data.set(point, offset + 2)
      offset += CONTACT_STRIDE
    }
    return data
  })
  const lookWeight = clip.lookWeight?.length ? compileCurve(clip.lookWeight) : null
  return {
    start: clip.start,
    end: clip.end,
    layers,
    tracks,
    limb,
    controls,
    pins,
    contacts,
    lookWeight,
    parents: compileParents(clip),
  }
}

/** Floats per span: start, end, joint, then the offset's position (3) and rotation (4). */
export const PARENT_STRIDE = 10

export interface CompiledParents {
  spans: Float64Array
  /** The object each span rides on. */
  characters: readonly string[]
  /** The prop's own position and rotation key frames, ascending. */
  keys: Float64Array
}

function compileParents(clip: Clip): CompiledParents | null {
  const parents = clip.parents?.toSorted((a, b) => a.start - b.start)
  if (!parents?.length) return null
  const spans = new Float64Array(parents.length * PARENT_STRIDE)
  parents.forEach(({ start, end, joint, offset }, i) =>
    spans.set([start, end, joint, ...offset.position, ...offset.rotation], i * PARENT_STRIDE),
  )
  const keys = new Set<number>()
  for (const track of evaluatedTracks(clip)) {
    if (track.joint !== 0) continue
    for (const frame of [...keyFrames(track.translations), ...keyFrames(track.rotations)])
      keys.add(frame)
  }
  return {
    spans,
    characters: parents.map(({ characterId }) => characterId),
    keys: Float64Array.from([...keys].toSorted((a, b) => a - b)),
  }
}

function compileChannel(channel: KeyChannel | undefined, width: number): CompiledChannel | null {
  if (!channel) return null
  if (channel.curves) {
    const [x, y, z] = channel.curves
    return { curves: [compileCurve(x), compileCurve(y), compileCurve(z)] }
  }
  const { frames, values } = channel
  for (let k = 0; k < frames.length; k++) {
    const frame = frames[k]!
    if (!Number.isInteger(frame)) throw new Error(`Key frame ${frame} is not an integer.`)
    if (k > 0 && frame <= frames[k - 1]!) throw new Error('Key frames must increase.')
  }
  if (values.length !== frames.length * width) throw new Error('Wrong number of key values.')
  return frames.length
    ? { frames: Int32Array.from(frames), values: Float64Array.from(values) }
    : null
}

function compileCurve(keys: readonly CurveKey[]): Float64Array {
  const data = new Float64Array(keys.length * CURVE_STRIDE)
  keys.forEach((key, index) => {
    const { inDx, inDy, outDx, outDy } = curveHandles(keys, index)
    const mode = key.interpolation === 'constant' ? 0 : key.interpolation === 'linear' ? 1 : 2
    data.set([key.frame, key.value, mode, inDx, inDy, outDx, outDy], index * CURVE_STRIDE)
  })
  return data
}
