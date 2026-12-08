import type {
  CurveKey,
  Quat,
  SampledKeyChannel,
  Skeleton,
  Transform,
  TransformChannel,
  Vec3,
} from './document.ts'
import type { Rig } from './rig.ts'

/**
 * Pose tools: mirroring across a character's left and right sides, holding the previous key,
 * matching one transform to another and keying through a layer's weight and mode. Plain math on
 * document values, no solver.
 */

const SIDES: Record<string, string> = {
  L: 'R',
  R: 'L',
  l: 'r',
  r: 'l',
  Left: 'Right',
  Right: 'Left',
  left: 'right',
  right: 'left',
  LEFT: 'RIGHT',
  RIGHT: 'LEFT',
}

/** Side markers, from the most to the least specific, each swapped wherever it appears. */
const SIDE_PATTERNS = [
  // A whole word: `mixamorig:LeftArm`, `left_hand`, `Bip01 Right Foot`.
  /(?<=^|[^A-Za-z])(Left|Right|left|right|LEFT|RIGHT)(?=$|[^a-z])/g,
  // A camel-case suffix: `HandLeft`, `armRight`.
  /(?<=[a-z0-9])(Left|Right)(?=$|[^a-z])/g,
  // A single letter set off by separators: `arm.L`, `L_arm`, `hand_r`, `Bip01 L Thigh`.
  /(?<=^|[._\-\s:|])(L|R|l|r)(?=$|[._\-\s:|0-9])/g,
  // A lowercase prefix before a capital: `lArm`, `rFoot`.
  /^(l|r)(?=[A-Z])/g,
]

/** Names a joint's counterpart could have on the other side, most likely first. */
export function mirrorNames(name: string): string[] {
  const names: string[] = []
  for (const pattern of SIDE_PATTERNS) {
    const swapped = name.replace(pattern, (side) => SIDES[side]!)
    if (swapped !== name && !names.includes(swapped)) names.push(swapped)
  }
  return names
}

/** A control or chain id on the other side, such as `arm.R/ik` for `arm.L/ik`. */
export function mirrorControlId<T extends string>(id: T): T {
  const slash = id.indexOf('/')
  const component = slash < 0 ? id : id.slice(0, slash)
  const other = mirrorNames(component)[0]
  return (other === undefined ? id : other + id.slice(component.length)) as T
}

/**
 * The counterpart of every joint: the joint on the other side, or itself for a joint on the
 * middle line. The rig's left and right components pair their joints first, then side names
 * under parents that are counterparts themselves.
 */
export function mirrorJoints(skeleton: Skeleton, rig?: Rig): number[] {
  const map = skeleton.joints.map((_, index) => index)
  const paired = new Set<number>()
  const pair = (a: number, b: number) => {
    if (a === b || paired.has(a) || paired.has(b) || !skeleton.joints[a] || !skeleton.joints[b])
      return
    map[a] = b
    map[b] = a
    paired.add(a).add(b)
  }
  for (const component of rig?.components ?? []) {
    const other = rig!.components.find(
      (entry) => entry.id !== component.id && entry.id === mirrorControlId(component.id),
    )
    if (other?.joints.length === component.joints.length)
      component.joints.forEach((joint, index) => pair(joint, other.joints[index]!))
  }
  // A name pairs two joints only when their parents are counterparts too, which keeps a rig
  // whose side numbers run out of step from pairing a forearm with the other upper arm.
  const byName = new Map(skeleton.joints.map(({ name }, index) => [name, index]))
  const parentOf = (joint: number) => skeleton.joints[joint]!.parent
  skeleton.joints.forEach(({ name }, index) => {
    for (const other of mirrorNames(name)) {
      const match = byName.get(other)
      const parent = parentOf(index)
      if (match === undefined || (parent < 0 ? -1 : map[parent]) !== parentOf(match)) continue
      return pair(index, match)
    }
  })
  return map
}

/** The plane a character mirrors across, in the space its root joints sit in. */
export interface MirrorPlane {
  /** Unit normal, pointing from the right side to the left. */
  normal: Vec3
  /** Signed distance of the plane from the origin along the normal. */
  offset: number
}

/** World rest rotations and positions, parents before children. */
export function restWorld(skeleton: Skeleton): { rotations: Quat[]; positions: Vec3[] } {
  const rotations: Quat[] = []
  const positions: Vec3[] = []
  const scales: Vec3[] = []
  for (const { parent, rest } of skeleton.joints) {
    if (parent < 0) {
      rotations.push(normalize(rest.rotation))
      positions.push([...rest.translation])
      scales.push([...rest.scale])
      continue
    }
    const scale = scales[parent]!
    const offset = rest.translation.map((value, axis) => value * scale[axis]!) as Vec3
    positions.push(add(positions[parent]!, rotate(rotations[parent]!, offset)))
    rotations.push(normalize(multiply(rotations[parent]!, rest.rotation)))
    scales.push(rest.scale.map((value, axis) => value * scale[axis]!) as Vec3)
  }
  return { rotations, positions }
}

/**
 * The rig's mirror plane: halfway between each pair of counterparts at rest, facing from the
 * right side to the left. A character with no pairs mirrors across the YZ plane through its
 * first joint, the glTF convention for a character facing +Z.
 */
export function mirrorPlane(skeleton: Skeleton, counterparts: readonly number[]): MirrorPlane {
  const { positions } = restWorld(skeleton)
  const sum: Vec3 = [0, 0, 0]
  const middles: Vec3[] = []
  counterparts.forEach((other, joint) => {
    if (other <= joint) return
    let gap = sub(positions[joint]!, positions[other]!)
    if (Math.hypot(...gap) < 1e-9) return
    if (dot(gap, sum) < 0 || (dot(sum, sum) === 0 && gap[0] < 0)) gap = scaleVec(gap, -1)
    sum[0] += gap[0]
    sum[1] += gap[1]
    sum[2] += gap[2]
    middles.push(scaleVec(add(positions[joint]!, positions[other]!), 0.5))
  })
  const length = Math.hypot(...sum)
  if (!length) return { normal: [1, 0, 0], offset: positions[0]?.[0] ?? 0 }
  const normal = scaleVec(sum, 1 / length)
  const offset = middles.reduce((total, point) => total + dot(normal, point), 0) / middles.length
  return { normal, offset }
}

/**
 * The plane carried from where a character's root rests to where it stands now, so a world-space
 * handle mirrors across the body rather than across the spot the character was built on.
 */
export function movePlane(
  plane: MirrorPlane,
  from: { translation: Vec3; rotation: Quat },
  to: { translation: Vec3; rotation: Quat },
): MirrorPlane {
  const turn = normalize(multiply(normalize(to.rotation), conjugate(normalize(from.rotation))))
  const normal = rotate(turn, plane.normal)
  const point = rotate(turn, sub(scaleVec(plane.normal, plane.offset), from.translation))
  return { normal, offset: dot(normal, add(point, to.translation)) }
}

/** A point reflected across the plane. */
export function reflectPoint(plane: MirrorPlane, point: Vec3): Vec3 {
  const distance = dot(plane.normal, point) - plane.offset
  return sub(point, scaleVec(plane.normal, 2 * distance))
}

/** A direction reflected across the plane. */
function reflectDirection(normal: Vec3, direction: Vec3): Vec3 {
  return sub(direction, scaleVec(normal, 2 * dot(normal, direction)))
}

/** A rotation seen in a mirror: the axis is a pseudovector, so it flips the other way. */
function reflectRotation(normal: Vec3, [x, y, z, w]: Quat): Quat {
  const [rx, ry, rz] = reflectDirection(normal, [x, y, z])
  return [-rx, -ry, -rz, w]
}

/** The rest data the mirror of one joint needs, see `mirrorRest`. */
export interface MirrorRest {
  plane: MirrorPlane
  counterparts: readonly number[]
  /** World rest rotation of each joint's parent, identity for a root. */
  parentRotations: readonly Quat[]
}

export function mirrorRest(skeleton: Skeleton, rig?: Rig): MirrorRest {
  const counterparts = mirrorJoints(skeleton, rig)
  const { rotations } = restWorld(skeleton)
  return {
    plane: mirrorPlane(skeleton, counterparts),
    counterparts,
    parentRotations: skeleton.joints.map(({ parent }) =>
      parent < 0 ? [0, 0, 0, 1] : rotations[parent]!,
    ),
  }
}

/**
 * The local transform the counterpart of `joint` takes so it mirrors `local`. Each joint's
 * change from rest is carried into the world through its parent's rest frame, reflected there,
 * and laid on the counterpart's rest, for rotation and translation alike. A rig that is
 * symmetric at rest mirrors exactly, whatever axes each side's joints use, and mirroring twice
 * gives back the pose. Scale carries over as is.
 */
export function mirrorLocal(
  skeleton: Skeleton,
  rest: MirrorRest,
  joint: number,
  local: Transform,
): Transform {
  const other = rest.counterparts[joint] ?? joint
  const from = skeleton.joints[joint]!.rest
  const to = skeleton.joints[other]!.rest
  const fromParent = rest.parentRotations[joint]!
  const toParent = rest.parentRotations[other]!
  const { normal } = rest.plane
  const change = multiply(
    multiply(fromParent, multiply(local.rotation, conjugate(from.rotation))),
    conjugate(fromParent),
  )
  const rotation = normalize(
    multiply(
      multiply(conjugate(toParent), multiply(reflectRotation(normal, change), toParent)),
      to.rotation,
    ),
  )
  const move = reflectDirection(
    normal,
    rotate(fromParent, sub(local.translation, from.translation)),
  )
  return {
    translation: add(to.translation, rotate(conjugate(toParent), move)),
    rotation: closest(rotation, to.rotation),
    scale: [...local.scale],
  }
}

/**
 * The local translation and rotation that put a joint at a world position and rotation, given
 * its parent's world transform. A root's parent is the identity.
 */
export function localFromWorld(
  parent: { translation: Vec3; rotation: Quat; scale: Vec3 } | undefined,
  world: { translation: Vec3; rotation: Quat },
): { translation: Vec3; rotation: Quat } {
  if (!parent) return { translation: [...world.translation], rotation: normalize(world.rotation) }
  const inverse = conjugate(normalize(parent.rotation))
  const offset = rotate(inverse, sub(world.translation, parent.translation))
  return {
    translation: offset.map((value, axis) => value / (parent.scale[axis]! || 1)) as Vec3,
    rotation: normalize(multiply(inverse, world.rotation)),
  }
}

/** One axis keyed at `frame` with the value of its previous key, or undefined without one. */
export function holdCurveKeys(keys: readonly CurveKey[], frame: number): CurveKey[] | undefined {
  const before = keys.findLast((key) => key.frame < frame)
  if (!before) return undefined
  const existing = keys.find((key) => key.frame === frame)
  const key: CurveKey = existing
    ? { ...existing, value: before.value }
    : { frame, value: before.value, interpolation: before.interpolation }
  return [...keys.filter((entry) => entry.frame !== frame), key].toSorted(
    (a, b) => a.frame - b.frame,
  )
}

/** The value of a sampled channel's previous key, or undefined without one. */
export function holdSampledValue(
  channel: SampledKeyChannel,
  stride: 3 | 4,
  frame: number,
): number[] | undefined {
  const index = channel.frames.findLastIndex((at) => at < frame)
  return index < 0 ? undefined : channel.values.slice(index * stride, (index + 1) * stride)
}

/**
 * The largest turn, in degrees, a layer below full weight keys away from the pose below it. The
 * solve blends such a layer along the shortest arc, so a stored turn past 180 degrees would blend
 * the other way round; 179 leaves a clear margin.
 */
export const MAX_LAYER_TURN = 179

/**
 * What a layer keys so a channel shows `shown` over the pose `below` it: the inverse of how the
 * solve blends an override layer, or adds an additive one, at `weight`. A layer at weight 0 shows
 * none of its keys, so it keeps the whole value for when it is dialed back in. `clamped` reports
 * a turn the weighted blend cannot reach, keyed at MAX_LAYER_TURN instead.
 */
export function layerKeyValue(
  mode: 'override' | 'additive',
  channel: TransformChannel,
  below: readonly number[],
  shown: readonly number[],
  weight: number,
): { value: Vec3 | Quat; clamped: boolean } {
  const scale = 1 / (weight || 1)
  const additive = mode === 'additive'
  if (!additive && scale === 1) return { value: [...shown] as Vec3 | Quat, clamped: false }
  if (channel !== 'rotations') {
    const value = shown.map((target, axis) => {
      const base = below[axis]!
      if (!additive) return base + (target - base) * scale
      if (channel === 'translations') return (target - base) * scale
      return 1 + ((base ? target / base : 1) - 1) * scale
    }) as Vec3
    return { value, clamped: false }
  }
  const from = normalize(below as Quat)
  const turn = normalize(multiply(conjugate(from), shown as Quat))
  // Take the short way round, then stretch the turn so the weighted slerp lands on it.
  const [x, y, z, w] = turn[3] < 0 ? (turn.map((value) => -value) as Quat) : turn
  const sin = Math.hypot(x, y, z)
  let half = Math.atan2(sin, w) * scale
  const limit = (MAX_LAYER_TURN * Math.PI) / 360
  const clamped = scale !== 1 && half > limit
  if (clamped) half = limit
  const k = sin < 1e-12 ? 0 : Math.sin(half) / sin
  const offset: Quat = scale === 1 ? [x, y, z, w] : [x * k, y * k, z * k, Math.cos(half)]
  return { value: additive ? offset : normalize(multiply(from, offset)), clamped }
}

/** The sign of a quaternion nearest `reference`, so a key does not spin the long way. */
function closest(q: Quat, reference: Quat): Quat {
  const d = q[0] * reference[0] + q[1] * reference[1] + q[2] * reference[2] + q[3] * reference[3]
  return d < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q
}

function multiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

function conjugate([x, y, z, w]: Quat): Quat {
  return [-x, -y, -z, w]
}

function normalize(q: Quat): Quat {
  const length = Math.hypot(...q) || 1
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length]
}

function rotate(q: Quat, [x, y, z]: Vec3): Vec3 {
  const [rx, ry, rz] = multiply(multiply(q, [x, y, z, 0]), conjugate(q))
  return [rx, ry, rz]
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function scaleVec(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s]
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
