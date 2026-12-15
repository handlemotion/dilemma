import {
  colliderShape,
  type Character,
  type Clip,
  type ColliderShape,
  type Collision,
} from '@dilemma/core'
import { applyLimb, multiplyQuaternion } from './limb.ts'
import { computeWorld, jointRotation } from './pose.ts'
import {
  CURVE_STRIDE,
  LOCAL_STRIDE,
  WORLD_STRIDE,
  type CompiledSkeleton,
  type Pose,
} from './skeleton.ts'

/**
 * Collisions, applied after the pose solve. Each keeps parts of a character out of the ground or
 * another object's shape, and a wrap also curls chains in until they touch it. It changes only
 * the solved pose, never the keys, so turning one off or keying its weight to 0 gives the keyed
 * pose back. Deterministic and allocation-free once compiled.
 *
 * - A limb keeps its hand or foot out: the IK target moves out along the surface's normal and
 *   the limb solves to it, with the hand or foot keeping its world rotation.
 * - Then each joint below the hand or foot, and each joint of a chain, root first, turns about a
 *   hinge axis until its segment clears the surface or, wrapping, touches it.
 * - A rigid object lifts off the ground.
 *
 * On the ground, a part keeps the clearance its joints have in the rest pose, so a character
 * standing on the ground in its rest pose isn't pushed. The thickness adds to that.
 */

/** A collision target's shape and its solved pose, which supplies its world matrix. */
export interface Collider {
  shape: ColliderShape
  pose: Pose
}

/** Where a target object sits at a frame, or null when it isn't in the scene. */
export type ColliderPose = (characterId: string, frame: number) => Collider | null

export interface CompiledCollision {
  /** The object collided with, or null for the ground. */
  target: string | null
  height: number
  wrap: boolean
  thickness: number
  /** The weight curve, CURVE_STRIDE floats per key, or null for a weight of 1. */
  weight: Float64Array | null
  /** A rigid object that lifts off the ground as a whole, and its shape: 1 box, 2 sphere. */
  whole: boolean
  shape: number
  /** Tips of the limbs that keep their hand or foot out, and their clearance on the ground. */
  limbs: Int32Array
  limbClearances: Float64Array
  /** Per limb: the joints to recompose after it solves, from `limbStarts[i]` to `limbStarts[i + 1]`. */
  limbJoints: Int32Array
  limbStarts: Int32Array
  /** Joints that turn to clear or touch the surface, parents first. */
  hinges: Int32Array
  /** The joint each hinge's segment ends at, or -1 for one that runs on past a chain's tip. */
  ends: Int32Array
  /** 1 for a chain joint, which curls when wrapping; 0 for one below a hand or foot, which only clears. */
  curls: Uint8Array
  /** Per hinge: the axis it curls about in its own frame, or zero to turn toward the surface. */
  axes: Float64Array
  /** Per hinge: the ground clearance of its joint and of its segment's end. */
  clearances: Float64Array
  /** Per hinge: the joints to recompose after it turns, from `hingeStarts[i]` to `hingeStarts[i + 1]`. */
  hingeJoints: Int32Array
  hingeStarts: Int32Array
}

/** A clip's collisions, compiled for `collide`. Empty when it has none. */
export function compileCollisions(
  clip: Pick<Clip, 'collisions'> | undefined,
  character: Pick<Character, 'rig' | 'skeleton' | 'source'>,
  skeleton: Pick<CompiledSkeleton, 'count' | 'parents' | 'rest'>,
): CompiledCollision[] {
  const collisions = clip?.collisions ?? []
  if (!collisions.length) return []
  const { count, parents } = skeleton
  const restWorld = new Float64Array(count * WORLD_STRIDE)
  computeWorld(
    skeleton as CompiledSkeleton,
    {
      local: skeleton.rest,
      world: restWorld,
    } as unknown as Pose,
  )
  const children: number[][] = Array.from({ length: count }, () => [])
  for (let joint = 0; joint < count; joint++) {
    const parent = parents[joint]!
    if (parent >= 0) children[parent]!.push(joint)
  }
  const descendants = (joint: number) => {
    const out = [joint]
    for (let i = joint + 1; i < count; i++) if (out.includes(parents[i]!)) out.push(i)
    return out
  }
  const owned = new Set(character.rig?.components.flatMap(({ joints }) => joints) ?? [])
  const height = (joint: number) => restWorld[joint * WORLD_STRIDE + 13]!
  return collisions.map((collision) => compileCollision(collision))

  function compileCollision(collision: Collision): CompiledCollision {
    const ground = collision.target.kind === 'ground'
    const limbs: number[] = []
    const limbClearances: number[] = []
    const limbJoints: number[] = []
    const limbStarts = [0]
    const hinges: number[] = []
    const ends: number[] = []
    const curls: number[] = []
    const axes: number[] = []
    const clearances: number[] = []
    const hingeJoints: number[] = []
    const hingeStarts = [0]
    const components = collision.parts.flatMap(
      (part) => character.rig?.components.filter(({ id }) => id === part) ?? [],
    )
    const hinge = (joint: number, end: number, curl: boolean, axis: number[], floor: number) => {
      if (hinges.includes(joint)) return
      hinges.push(joint)
      ends.push(end)
      curls.push(Number(curl))
      axes.push(...axis)
      const tip = end >= 0 ? height(end) : height(joint)
      clearances.push(
        ground ? Math.max(0, height(joint) - floor) : 0,
        ground ? Math.max(0, tip - floor) : 0,
      )
      hingeJoints.push(...descendants(joint))
      hingeStarts.push(hingeJoints.length)
    }
    for (const component of components) {
      if (component.type === 'limb') {
        const tip = component.joints.at(-1)!
        // The joints below the hand or foot that no other component owns: a foot's ball and toe.
        const below = [tip]
        for (let i = 0; i < below.length; i++)
          for (const child of children[below[i]!]!) if (!owned.has(child)) below.push(child)
        below.sort((a, b) => a - b)
        // The sole is the lowest joint under the hand or foot, toes included.
        const floor = Math.min(...descendants(tip).map(height))
        limbs.push(tip)
        limbClearances.push(ground ? Math.max(0, height(tip) - floor) : 0)
        const root = component.joints.at(-3)!
        limbJoints.push(...descendants(root))
        limbStarts.push(limbJoints.length)
        // Each segment runs to the child farthest along it: a foot to its ball, a hand to its
        // longest finger, even where a chain of its own owns that child.
        for (const joint of below) {
          let end = -1
          let longest = 0
          for (const child of children[joint]!) {
            const length = distance(restWorld, joint, child)
            if (length > longest) {
              longest = length
              end = child
            }
          }
          if (end >= 0) hinge(joint, end, false, [0, 0, 0], floor)
        }
      } else {
        const joints = component.joints
        const floor = Math.min(...joints.map(height))
        const axis = curlAxis(joints, restWorld, children)
        joints.forEach((joint, index) => {
          const end = joints[index + 1] ?? children[joint]![0] ?? -1
          hinge(joint, end, true, axis ? localAxis(restWorld, joint, axis) : [0, 0, 0], floor)
        })
      }
    }
    const weight = collision.weight?.length ? compileWeight(collision.weight) : null
    return {
      target: collision.target.kind === 'object' ? collision.target.id : null,
      height: collision.target.kind === 'ground' ? collision.target.height : 0,
      wrap: collision.mode === 'wrap',
      thickness: collision.thickness,
      weight,
      whole: collision.parts.length === 0,
      shape: colliderShape(character) === 'sphere' ? 2 : 1,
      limbs: Int32Array.from(limbs),
      limbClearances: Float64Array.from(limbClearances),
      limbJoints: Int32Array.from(limbJoints),
      limbStarts: Int32Array.from(limbStarts),
      hinges: Int32Array.from(hinges),
      ends: Int32Array.from(ends),
      curls: Uint8Array.from(curls),
      axes: Float64Array.from(axes),
      clearances: Float64Array.from(clearances),
      hingeJoints: Int32Array.from(hingeJoints),
      hingeStarts: Int32Array.from(hingeStarts),
    }
  }
}

/**
 * The way a chain curls in the rest pose, in world space: the normal of the plane its segments
 * bend in, so turning about it bends each segment further toward the next. Undefined for a
 * chain that is straight in the rest pose, which then curls toward the surface.
 */
function curlAxis(
  joints: readonly number[],
  world: Float64Array,
  children: readonly number[][],
): number[] | undefined {
  const points = joints.map((joint) => position(world, joint))
  const after = children[joints.at(-1)!]![0]
  if (after !== undefined) points.push(position(world, after))
  const sum = [0, 0, 0]
  let scale = 0
  for (let i = 0; i + 2 < points.length; i++) {
    const a = sub(points[i + 1]!, points[i]!)
    const b = sub(points[i + 2]!, points[i + 1]!)
    const c = [
      a[1]! * b[2]! - a[2]! * b[1]!,
      a[2]! * b[0]! - a[0]! * b[2]!,
      a[0]! * b[1]! - a[1]! * b[0]!,
    ]
    for (let axis = 0; axis < 3; axis++) sum[axis] = sum[axis]! + c[axis]!
    scale += Math.hypot(...a) * Math.hypot(...b)
  }
  const length = Math.hypot(...sum)
  // Below about two degrees of bend, the rest pose doesn't say which way the chain curls.
  if (!(scale > 0) || length < scale * 0.035) return undefined
  return sum.map((value) => value / length)
}

const distance = (world: Float64Array, a: number, b: number) =>
  Math.hypot(...sub(position(world, a), position(world, b)))
const position = (world: Float64Array, joint: number) =>
  Array.from(world.subarray(joint * WORLD_STRIDE + 12, joint * WORLD_STRIDE + 15))
const sub = (a: number[], b: number[]) => a.map((value, axis) => value - b[axis]!)

/** A world axis in a joint's rest frame. */
function localAxis(world: Float64Array, joint: number, axis: number[]): number[] {
  const o = joint * WORLD_STRIDE
  const out = [0, 1, 2].map((column) => {
    const c = o + column * 4
    const length = Math.hypot(world[c]!, world[c + 1]!, world[c + 2]!) || 1
    return (world[c]! * axis[0]! + world[c + 1]! * axis[1]! + world[c + 2]! * axis[2]!) / length
  })
  const length = Math.hypot(...out) || 1
  return out.map((value) => value / length)
}

function compileWeight(keys: NonNullable<Collision['weight']>): Float64Array {
  // The weight is sampled like a linear or constant curve between keys, as `collisionWeightAt`.
  const data = new Float64Array(keys.length * CURVE_STRIDE)
  keys.forEach((key, index) =>
    data.set(
      [key.frame, key.value, key.interpolation === 'constant' ? 0 : 1],
      index * CURVE_STRIDE,
    ),
  )
  return data
}

/** The surface a collision tests against this frame: 0 ground, 1 box, 2 sphere. */
const surface = new Float64Array(1 + 3 + 9 + 3 + 1)
const KIND = 0
const CENTER = 1
const AXES = 4
const HALF = 13
const RADIUS = 16
/** `distanceAt`'s answer: the signed distance, then the outward normal. */
const hit = new Float64Array(4)
/** Points and vectors the collision helpers hand each other through memory. */
const point = new Float64Array(3)
const joint = new Float64Array(3)
/** Where along a segment its collision is tested. Its joint is tested by its parent's segment. */
const SAMPLES = [0.25, 0.5, 0.75, 1] as const
const segment = new Float64Array(3 * SAMPLES.length)
const radii = new Float64Array(SAMPLES.length)
/** The segment from its joint to its end. */
const bone = new Float64Array(3)
const axis = new Float64Array(3)
const turn = new Float64Array(4)
const rotation = new Float64Array(4)
const target = new Float64Array(3)
/** Numbers that cross calls: the weight, angles and the search's answers. */
const values = new Float64Array(9)
const WEIGHT = 0
const ANGLE = 1
const DEPTH = 2
const FOUND = 3
const BEST = 4
const BEST_DEPTH = 5
const LEVEL = 6
const REACH = 7

/** A segment that runs past a chain's tip is this long, against the joint's own bone. */
const TIP_LENGTH = 0.8
/** The most a joint turns to clear a surface or wrap around one. */
const MAX_PUSH = (150 * Math.PI) / 180
const MAX_WRAP = (110 * Math.PI) / 180
const STEP = (3 * Math.PI) / 180
const BISECTIONS = 12
/** A part closer than a micrometer into the surface counts as touching, not inside. */
const CLEAR = 1e-6

/**
 * Apply `collisions` to a pose `solvePose` solved at `frame`, after any parent placed it. Target
 * objects come from `objects`; a collision whose target isn't there is skipped. Returns whether
 * the pose changed.
 */
export function collide(
  skeleton: CompiledSkeleton,
  collisions: readonly CompiledCollision[],
  frame: number,
  pose: Pose,
  objects?: ColliderPose,
): boolean {
  let changed = false
  for (let c = 0; c < collisions.length; c++) {
    const collision = collisions[c]!
    sampleWeight(collision.weight, frame)
    if (!(values[WEIGHT]! > 0)) continue
    if (collision.target === null) {
      surface[KIND] = 0
      values[LEVEL] = collision.height
    } else {
      const collider = objects?.(collision.target, frame)
      if (!collider) continue
      readCollider(collider)
    }
    if (collision.whole) {
      if (liftWhole(skeleton, collision, pose)) changed = true
      continue
    }
    for (let l = 0; l < collision.limbs.length; l++)
      if (pushLimb(skeleton, collision, l, pose)) changed = true
    for (let h = 0; h < collision.hinges.length; h++)
      if (turnHinge(skeleton, collision, h, pose)) changed = true
  }
  return changed
}

function sampleWeight(data: Float64Array | null, frame: number): void {
  if (!data) {
    values[WEIGHT] = 1
    return
  }
  const n = data.length / CURVE_STRIDE
  let value = data[1]!
  for (let k = 0; k < n; k++) {
    const o = k * CURVE_STRIDE
    if (data[o]! > frame) {
      if (k > 0 && data[o - CURVE_STRIDE + 2] !== 0) {
        const a = o - CURVE_STRIDE
        const t = (frame - data[a]!) / (data[o]! - data[a]!)
        value = data[a + 1]! + (data[o + 1]! - data[a + 1]!) * t
      }
      break
    }
    value = data[o + 1]!
  }
  values[WEIGHT] = Math.min(1, Math.max(0, value))
}

/** Read a target object's box or sphere from its root's world matrix. */
function readCollider({ shape, pose }: Collider): void {
  const m = pose.world
  surface[KIND] = shape === 'box' ? 1 : 2
  for (let i = 0; i < 3; i++) surface[CENTER + i] = m[12 + i]!
  let product = 1
  for (let column = 0; column < 3; column++) {
    const c = column * 4
    const length = Math.sqrt(m[c]! * m[c]! + m[c + 1]! * m[c + 1]! + m[c + 2]! * m[c + 2]!)
    const safe = length || 1
    for (let i = 0; i < 3; i++) surface[AXES + column * 3 + i] = m[c + i]! / safe
    // A primitive is a unit cube or a sphere of diameter 1 about its joint.
    surface[HALF + column] = length * 0.5
    product *= length * 0.5
  }
  surface[RADIUS] = Math.cbrt(product)
}

/** The signed distance from `point` to the surface, and its outward normal, into `hit`. */
function distanceAt(): void {
  const kind = surface[KIND]!
  if (kind === 0) {
    hit[0] = point[1]! - values[LEVEL]!
    hit[1] = 0
    hit[2] = 1
    hit[3] = 0
    return
  }
  const dx = point[0]! - surface[CENTER]!
  const dy = point[1]! - surface[CENTER + 1]!
  const dz = point[2]! - surface[CENTER + 2]!
  if (kind === 2) {
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz)
    hit[0] = length - surface[RADIUS]!
    if (length > 1e-12) {
      hit[1] = dx / length
      hit[2] = dy / length
      hit[3] = dz / length
    } else {
      hit[1] = 0
      hit[2] = 1
      hit[3] = 0
    }
    return
  }
  // A box: the point in the box's axes, then the distance past its faces.
  let outside = 0
  let inside = -Infinity
  let face = 0
  let faceSign = 1
  let nx = 0
  let ny = 0
  let nz = 0
  for (let a = 0; a < 3; a++) {
    const u = AXES + a * 3
    const q = dx * surface[u]! + dy * surface[u + 1]! + dz * surface[u + 2]!
    const past = Math.abs(q) - surface[HALF + a]!
    const sign = q < 0 ? -1 : 1
    if (past > 0) {
      outside += past * past
      nx += surface[u]! * sign * past
      ny += surface[u + 1]! * sign * past
      nz += surface[u + 2]! * sign * past
    }
    if (past > inside) {
      inside = past
      face = a
      faceSign = sign
    }
  }
  if (outside > 0) {
    const length = Math.sqrt(outside)
    hit[0] = length
    hit[1] = nx / length
    hit[2] = ny / length
    hit[3] = nz / length
    return
  }
  hit[0] = inside
  const u = AXES + face * 3
  hit[1] = surface[u]! * faceSign
  hit[2] = surface[u + 1]! * faceSign
  hit[3] = surface[u + 2]! * faceSign
}

/** Lift a rigid object so its lowest point sits on the ground. Objects only meet the ground. */
function liftWhole(skeleton: CompiledSkeleton, collision: CompiledCollision, pose: Pose): boolean {
  if (collision.target !== null) return false
  const m = pose.world
  // The shape's lowest point below its center: a unit cube's corners or a sphere's radius.
  let product = 1
  let box = 0
  for (let column = 0; column < 3; column++) {
    const c = column * 4
    const length = Math.sqrt(m[c]! * m[c]! + m[c + 1]! * m[c + 1]! + m[c + 2]! * m[c + 2]!)
    box += Math.abs(m[c + 1]!) * 0.5
    product *= length * 0.5
  }
  const reach = collision.shape === 2 ? Math.cbrt(product) : box
  const depth = collision.height + collision.thickness - (m[13]! - reach)
  if (!(depth > CLEAR)) return false
  pose.local[1] = pose.local[1]! + depth * values[WEIGHT]!
  computeWorld(skeleton, pose)
  return true
}

/** Move a limb's hand or foot out of the surface and solve the limb to it. */
function pushLimb(
  skeleton: CompiledSkeleton,
  collision: CompiledCollision,
  limb: number,
  pose: Pose,
): boolean {
  const tip = collision.limbs[limb]!
  const o = tip * WORLD_STRIDE + 12
  for (let i = 0; i < 3; i++) point[i] = pose.world[o + i]!
  distanceAt()
  const depth = collision.thickness + collision.limbClearances[limb]! - hit[0]!
  if (!(depth > CLEAR)) return false
  const move = depth * values[WEIGHT]!
  for (let i = 0; i < 3; i++) target[i] = point[i]! + hit[1 + i]! * move
  jointRotation(skeleton, pose, tip, rotation)
  if (!applyLimb(skeleton, pose, tip, target)) return false
  const start = collision.limbStarts[limb]!
  const end = collision.limbStarts[limb + 1]!
  computeWorld(skeleton, pose, collision.limbJoints, start, end)
  // The hand or foot keeps the world rotation it had: its new local rotation is P⁻¹ R.
  jointRotation(skeleton, pose, skeleton.parents[tip]!, turn)
  turn[0] = -turn[0]!
  turn[1] = -turn[1]!
  turn[2] = -turn[2]!
  multiplyQuaternion(pose.local, tip * LOCAL_STRIDE + 3, turn, 0, rotation, 0)
  computeWorld(skeleton, pose, collision.limbJoints, start, end)
  return true
}

/**
 * Turn one hinge so its segment clears the surface or, for a wrapping chain, touches it. The
 * segment is a capsule of the thickness plus its ground clearance, tested at a few points.
 */
function turnHinge(
  skeleton: CompiledSkeleton,
  collision: CompiledCollision,
  h: number,
  pose: Pose,
): boolean {
  const index = collision.hinges[h]!
  const end = collision.ends[h]!
  const { world, local } = pose
  const o = index * WORLD_STRIDE
  for (let i = 0; i < 3; i++) joint[i] = world[o + 12 + i]!
  // The segment as vectors from the joint to each sample point.
  for (let i = 0; i < 3; i++) {
    if (end >= 0) bone[i] = world[end * WORLD_STRIDE + 12 + i]! - joint[i]!
    else {
      const l = index * LOCAL_STRIDE
      // Past a chain's tip, the segment runs on along the joint's own bone.
      bone[i] =
        (world[o + i]! * local[l]! +
          world[o + 4 + i]! * local[l + 1]! +
          world[o + 8 + i]! * local[l + 2]!) *
        TIP_LENGTH
    }
  }
  const length = Math.sqrt(bone[0]! * bone[0]! + bone[1]! * bone[1]! + bone[2]! * bone[2]!)
  if (!(length > 1e-9)) return false
  const near = collision.clearances[h * 2]!
  const far = collision.clearances[h * 2 + 1]!
  // Too far from the surface to touch it at any angle: every sample stays within the segment's
  // length of the joint, and the distance to the surface changes no faster than the point moves.
  for (let i = 0; i < 3; i++) point[i] = joint[i]!
  distanceAt()
  if (hit[0]! > length + collision.thickness + Math.max(near, far) + 1e-9) return false
  values[REACH] = length
  for (let s = 0; s < SAMPLES.length; s++) {
    const t = SAMPLES[s]!
    for (let i = 0; i < 3; i++) segment[s * 3 + i] = bone[i]! * t
    radii[s] = collision.thickness + near + (far - near) * t
  }
  // The deepest point decides which way is out.
  values[ANGLE] = 0
  depthAt()
  const start = values[DEPTH]!
  const curls = collision.curls[h] === 1
  const wrapping = collision.wrap && curls
  if (start <= CLEAR && !wrapping) return false
  // The hinge axis in world space: the chain's curl axis, or the one that turns the segment
  // straight away from the surface.
  const a = h * 3
  const anatomical =
    collision.axes[a] !== 0 || collision.axes[a + 1] !== 0 || collision.axes[a + 2] !== 0
  if (anatomical) {
    for (let i = 0; i < 3; i++)
      axis[i] =
        world[o + i]! * collision.axes[a]! +
        world[o + 4 + i]! * collision.axes[a + 1]! +
        world[o + 8 + i]! * collision.axes[a + 2]!
  } else {
    // segment × normal turns the segment toward the normal.
    axis[0] = bone[1]! * hit[3]! - bone[2]! * hit[2]!
    axis[1] = bone[2]! * hit[1]! - bone[0]! * hit[3]!
    axis[2] = bone[0]! * hit[2]! - bone[1]! * hit[1]!
  }
  let size = Math.sqrt(axis[0]! * axis[0]! + axis[1]! * axis[1]! + axis[2]! * axis[2]!)
  if (!(size > length * 1e-6)) {
    // The segment points straight into the surface: any axis across it turns it out.
    const pick = Math.abs(bone[0]!) < Math.abs(bone[1]!) ? 0 : 1
    axis[0] = pick === 0 ? 0 : -bone[2]!
    axis[1] = pick === 0 ? bone[2]! : 0
    axis[2] = pick === 0 ? -bone[1]! : bone[0]!
    size = Math.sqrt(axis[0]! * axis[0]! + axis[1]! * axis[1]! + axis[2]! * axis[2]!)
    if (!(size > 0)) return false
  }
  for (let i = 0; i < 3; i++) axis[i] = axis[i]! / size
  // Turning by +θ about the axis moves the segment along axis × segment. Out is the way that
  // moves it along the normal; a chain wraps by curling, +θ about its curl axis.
  const along =
    (axis[1]! * bone[2]! - axis[2]! * bone[1]!) * hit[1]! +
    (axis[2]! * bone[0]! - axis[0]! * bone[2]!) * hit[2]! +
    (axis[0]! * bone[1]! - axis[1]! * bone[0]!) * hit[3]!
  const out = along >= 0 ? 1 : -1
  if (start > CLEAR) {
    search(out, MAX_PUSH, false)
    if (!values[FOUND] && anatomical) search(-out, MAX_PUSH, false)
    if (!values[FOUND]) values[FOUND] = values[BEST_DEPTH]! < start ? 1 : 0
    if (!values[FOUND]) return false
  } else {
    // Clear of the surface: curl in until the segment touches it, if it can within reach.
    search(anatomical ? 1 : -out, MAX_WRAP, true)
    if (!values[FOUND]) return false
  }
  const angle = values[BEST]! * values[WEIGHT]!
  if (angle === 0) return false
  // The world turn about the joint, in its parent's frame, before its local rotation.
  const parent = skeleton.parents[index]!
  if (parent >= 0) {
    const p = parent * WORLD_STRIDE
    for (let column = 0; column < 3; column++) {
      const c = p + column * 4
      const s =
        Math.sqrt(
          world[c]! * world[c]! + world[c + 1]! * world[c + 1]! + world[c + 2]! * world[c + 2]!,
        ) || 1
      point[column] =
        (world[c]! * axis[0]! + world[c + 1]! * axis[1]! + world[c + 2]! * axis[2]!) / s
    }
    size = Math.sqrt(point[0]! * point[0]! + point[1]! * point[1]! + point[2]! * point[2]!) || 1
    for (let i = 0; i < 3; i++) axis[i] = point[i]! / size
  }
  const sine = Math.sin(angle / 2)
  for (let i = 0; i < 3; i++) turn[i] = axis[i]! * sine
  turn[3] = Math.cos(angle / 2)
  const l = index * LOCAL_STRIDE + 3
  multiplyQuaternion(local, l, turn, 0, local, l)
  computeWorld(
    skeleton,
    pose,
    collision.hingeJoints,
    collision.hingeStarts[h]!,
    collision.hingeStarts[h + 1]!,
  )
  return true
}

/**
 * Step the hinge from 0 toward `direction` · `limit` and bisect the first crossing: into the
 * surface when `contact`, out of it otherwise. Sets FOUND and BEST, and BEST_DEPTH to the least
 * depth seen, with BEST at it, when nothing crosses.
 */
function search(direction: number, limit: number, contact: boolean): void {
  values[FOUND] = 0
  values[BEST] = 0
  values[BEST_DEPTH] = Infinity
  let previous = 0
  for (let angle = STEP; angle <= limit + 1e-12; angle += STEP) {
    values[ANGLE] = direction * angle
    depthAt()
    const depth = values[DEPTH]!
    if (contact ? depth >= 0 : depth <= 0) {
      let low = previous
      let high = angle
      for (let i = 0; i < BISECTIONS; i++) {
        const middle = (low + high) / 2
        values[ANGLE] = direction * middle
        depthAt()
        if (contact ? values[DEPTH]! >= 0 : values[DEPTH]! <= 0) high = middle
        else low = middle
      }
      // Clearing stops just outside; wrapping stops just before it would pass in.
      values[BEST] = direction * (contact ? low : high)
      values[FOUND] = 1
      return
    }
    if (contact) {
      // A sample moves at most the segment's length per radian, so the surface can't be reached
      // for this many more steps.
      const skip = Math.min(64, Math.floor(-depth / (values[REACH]! * STEP) - 1e-6))
      for (let i = 0; i < skip; i++) angle += STEP
    }
    if (depth < values[BEST_DEPTH]!) {
      values[BEST_DEPTH] = depth
      values[BEST] = direction * angle
    }
    previous = angle
  }
}

/**
 * How deep the segment, turned by ANGLE about `axis` through its joint, sits in the surface:
 * the most any sample's capsule radius passes it, or a negative gap when it is clear. Leaves
 * the deepest sample's normal in `hit`.
 */
function depthAt(): void {
  const angle = values[ANGLE]!
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const ax = axis[0]!
  const ay = axis[1]!
  const az = axis[2]!
  let deepest = -Infinity
  let nx = 0
  let ny = 1
  let nz = 0
  for (let s = 0; s < SAMPLES.length; s++) {
    const vx = segment[s * 3]!
    const vy = segment[s * 3 + 1]!
    const vz = segment[s * 3 + 2]!
    let x = vx
    let y = vy
    let z = vz
    if (angle !== 0) {
      // Rodrigues: v cos θ + (a × v) sin θ + a (a · v)(1 − cos θ).
      const dot = (ax * vx + ay * vy + az * vz) * (1 - cos)
      x = vx * cos + (ay * vz - az * vy) * sin + ax * dot
      y = vy * cos + (az * vx - ax * vz) * sin + ay * dot
      z = vz * cos + (ax * vy - ay * vx) * sin + az * dot
    }
    point[0] = joint[0]! + x
    point[1] = joint[1]! + y
    point[2] = joint[2]! + z
    distanceAt()
    const depth = radii[s]! - hit[0]!
    if (depth > deepest) {
      deepest = depth
      nx = hit[1]!
      ny = hit[2]!
      nz = hit[3]!
    }
  }
  values[DEPTH] = deepest
  hit[1] = nx
  hit[2] = ny
  hit[3] = nz
}
