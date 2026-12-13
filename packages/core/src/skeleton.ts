import {
  primitiveShape,
  type Character,
  type Joint,
  type Quat,
  type Skeleton,
  type Transform,
  type Vec3,
} from './document.ts'
import {
  add,
  conjugate,
  cross,
  dot,
  multiply,
  normalize,
  quatFromBasis,
  reflectRotation,
  rotate,
  scaleVec,
  sub,
  unit,
} from './math.ts'
import { mirrorNames } from './pose.ts'

/**
 * Skeleton editing: plain functions from one skeleton to the next. Each edit keeps parents
 * before children and says where every joint went, so the commands that run it can carry the
 * keys, the rig and the props riding on the joints along. Edits that move a joint in the
 * hierarchy keep it where it is in the world at rest.
 */

/** The source of a skeleton made in Dilemma rather than loaded from a file. It has no mesh. */
export const SKELETON_SOURCE = 'dilemma:skeleton'

/** A skeleton made in Dilemma: every joint can be added, moved, renamed or removed. */
export function isAuthoredSkeleton(character: Pick<Character, 'source'>): boolean {
  return character.source.uri === SKELETON_SOURCE
}

/** Whether the character loads from a file: neither a primitive nor a skeleton made here. */
export function hasSourceFile(character: Pick<Character, 'source'>): boolean {
  return !primitiveShape(character.source.uri) && !isAuthoredSkeleton(character)
}

export interface SkeletonEdit {
  skeleton: Skeleton
  /** For each joint before the edit, its index after it, or -1 when the edit removed it. */
  remap: number[]
}

/** A joint's rest transform in the world. Scale composes per axis, as the solve does. */
export interface WorldRest {
  translation: Vec3
  rotation: Quat
  scale: Vec3
}

/** A new joint: its id and name, and where it hangs. */
export interface NewJoint {
  id: string
  name: string
  /** Index of the parent joint, or -1 for a root. */
  parent: number
}

export type JointAxis = '+x' | '-x' | '+y' | '-y' | '+z' | '-z'

export interface OrientOptions {
  /** The axis that points down the bone, at the joint's child. */
  aim: JointAxis
  /** The axis that points as near `worldUp` as the aim allows. */
  up: JointAxis
  worldUp: Vec3
}

/** What a skeleton can't be, or undefined when it is sound. */
export function skeletonProblem(skeleton: Skeleton): string | undefined {
  const { joints } = skeleton
  if (joints.length === 0) return 'A skeleton needs at least one joint.'
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const [index, joint] of joints.entries()) {
    if (typeof joint.id !== 'string' || !joint.id) return `Joint ${index} has no id.`
    if (ids.has(joint.id)) return `Two joints share the id ${joint.id}.`
    ids.add(joint.id)
    const name = joint.name.trim()
    if (!name) return `Joint ${index} has no name.`
    if (names.has(name)) return `Two joints are named ${name}.`
    names.add(name)
    if (!Number.isInteger(joint.parent) || joint.parent < -1 || joint.parent >= index) {
      return `${name} has to come after its parent.`
    }
    const { translation, rotation, scale } = joint.rest
    if (![...translation, ...rotation, ...scale].every(Number.isFinite)) {
      return `${name} has a rest transform that isn't a number.`
    }
    if (Math.hypot(...rotation) < 1e-9) return `${name} has no rest rotation.`
    if (scale.some((value) => value === 0)) return `${name} has a zero rest scale.`
  }
  return undefined
}

/** Every joint's rest transform in the world, parents before children. */
export function worldRest(skeleton: Skeleton): WorldRest[] {
  const worlds: WorldRest[] = []
  for (const { parent, rest } of skeleton.joints) {
    const above = worlds[parent]
    worlds.push(above ? compose(above, rest) : copyRest(rest))
  }
  return worlds
}

function compose(parent: WorldRest, local: Transform): WorldRest {
  const scaled = local.translation.map((value, axis) => value * parent.scale[axis]!) as Vec3
  return {
    translation: add(parent.translation, rotate(parent.rotation, scaled)),
    rotation: normalize(multiply(parent.rotation, local.rotation)),
    scale: local.scale.map((value, axis) => value * parent.scale[axis]!) as Vec3,
  }
}

/** The local rest that puts a joint at `world` under `parent`, or at the root without one. */
export function localRest(parent: WorldRest | undefined, world: WorldRest): Transform {
  if (!parent) return copyRest(world)
  const inverse = conjugate(normalize(parent.rotation))
  const offset = rotate(inverse, sub(world.translation, parent.translation))
  return {
    translation: offset.map((value, axis) => value / parent.scale[axis]!) as Vec3,
    rotation: normalize(multiply(inverse, world.rotation)),
    scale: world.scale.map((value, axis) => value / parent.scale[axis]!) as Vec3,
  }
}

function copyRest(rest: Transform | WorldRest): Transform {
  return {
    translation: [...rest.translation],
    rotation: [...rest.rotation],
    scale: [...rest.scale],
  }
}

/** Joints `parents` hangs from, each one's rest set so it keeps its place in the world. */
function rebuild(
  skeleton: Skeleton,
  order: readonly number[],
  parents: readonly number[],
  worlds: readonly WorldRest[],
): SkeletonEdit {
  const remap = skeleton.joints.map(() => -1)
  order.forEach((old, index) => (remap[old] = index))
  const joints = order.map((old): Joint => {
    const joint = skeleton.joints[old]!
    const parent = parents[old]!
    return {
      ...joint,
      parent: parent < 0 ? -1 : remap[parent]!,
      rest: localRest(parent < 0 ? undefined : worlds[parent], worlds[old]!),
    }
  })
  return { skeleton: { joints }, remap }
}

/** Joints in an order that puts every parent before its children, keeping the given order otherwise. */
function parentsFirst(count: number, parents: readonly number[], keep: (joint: number) => boolean) {
  const order: number[] = []
  const placed = new Set<number>()
  const place = (joint: number, path: Set<number>) => {
    if (placed.has(joint) || !keep(joint)) return
    if (path.has(joint)) throw new Error('A joint cannot hang from itself.')
    path.add(joint)
    const parent = parents[joint]!
    if (parent >= 0) place(parent, path)
    placed.add(joint)
    order.push(joint)
  }
  for (let joint = 0; joint < count; joint++) place(joint, new Set())
  return order
}

/** A joint and everything below it. */
export function descendants(skeleton: Skeleton, joint: number): Set<number> {
  const below = new Set([joint])
  skeleton.joints.forEach(({ parent }, index) => {
    if (below.has(parent)) below.add(index)
  })
  return below
}

function checkJoint(skeleton: Skeleton, joint: number, what = 'joint'): void {
  if (!Number.isInteger(joint) || !skeleton.joints[joint]) {
    throw new Error(`There is no ${what} ${joint}.`)
  }
}

function freeName(skeleton: Skeleton, name: string, except = -1): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('A joint needs a name.')
  if (skeleton.joints.some((joint, index) => index !== except && joint.name.trim() === trimmed)) {
    throw new Error(`There is already a joint named ${trimmed}.`)
  }
  return trimmed
}

function freeId(skeleton: Skeleton, id: string): string {
  if (!id) throw new Error('A joint needs an id.')
  if (skeleton.joints.some((joint) => joint.id === id)) {
    throw new Error(`There is already a joint with the id ${id}.`)
  }
  return id
}

/**
 * Add a joint. It goes right after the last joint below its parent, so a limb's joints stay
 * together in the list. Its rest is local to the parent.
 */
export function addJoint(skeleton: Skeleton, joint: NewJoint, rest: Transform): SkeletonEdit {
  if (joint.parent !== -1) checkJoint(skeleton, joint.parent, 'parent joint')
  const id = freeId(skeleton, joint.id)
  const name = freeName(skeleton, joint.name)
  const count = skeleton.joints.length
  const at = joint.parent < 0 ? count : Math.max(...descendants(skeleton, joint.parent)) + 1
  const remap = skeleton.joints.map((_, index) => (index < at ? index : index + 1))
  const joints = skeleton.joints.map((existing) => ({
    ...existing,
    parent: existing.parent < 0 ? -1 : remap[existing.parent]!,
  }))
  joints.splice(at, 0, {
    id,
    name,
    parent: joint.parent < 0 ? -1 : remap[joint.parent]!,
    rest: copyRest(rest),
  })
  return { skeleton: { joints }, remap }
}

/** Add a joint at a point in the world, turned as its parent is. */
export function addJointAt(skeleton: Skeleton, joint: NewJoint, position: Vec3): SkeletonEdit {
  if (joint.parent !== -1) checkJoint(skeleton, joint.parent, 'parent joint')
  const parent = joint.parent < 0 ? undefined : worldRest(skeleton)[joint.parent]
  const local = localRest(parent, {
    translation: position,
    rotation: parent ? parent.rotation : [0, 0, 0, 1],
    scale: parent ? parent.scale : [1, 1, 1],
  })
  return addJoint(skeleton, joint, local)
}

/**
 * Remove joints. What hung from a removed joint hangs from the nearest joint above it that
 * stays, where it was in the world. At least one joint has to stay.
 */
export function removeJoints(skeleton: Skeleton, joints: readonly number[]): SkeletonEdit {
  for (const joint of joints) checkJoint(skeleton, joint)
  const removed = new Set(joints)
  if (removed.size >= skeleton.joints.length)
    throw new Error('A skeleton needs at least one joint.')
  const worlds = worldRest(skeleton)
  const parents = skeleton.joints.map(({ parent }) => {
    while (parent >= 0 && removed.has(parent)) parent = skeleton.joints[parent]!.parent
    return parent
  })
  const order = skeleton.joints.map((_, index) => index).filter((index) => !removed.has(index))
  return rebuild(skeleton, order, parents, worlds)
}

/** Hang a joint, and everything below it, from another joint or from nothing, where it was. */
export function reparentJoint(skeleton: Skeleton, joint: number, parent: number): SkeletonEdit {
  checkJoint(skeleton, joint)
  if (parent !== -1) checkJoint(skeleton, parent, 'parent joint')
  if (parent !== -1 && descendants(skeleton, joint).has(parent)) {
    throw new Error('A joint cannot hang from itself or a joint below it.')
  }
  const worlds = worldRest(skeleton)
  const parents = skeleton.joints.map((existing, index) =>
    index === joint ? parent : existing.parent,
  )
  const order = parentsFirst(skeleton.joints.length, parents, () => true)
  return rebuild(skeleton, order, parents, worlds)
}

export function renameJoint(skeleton: Skeleton, joint: number, name: string): SkeletonEdit {
  checkJoint(skeleton, joint)
  const next = freeName(skeleton, name, joint)
  const joints = skeleton.joints.map((existing, index) =>
    index === joint ? { ...existing, name: next } : existing,
  )
  return { skeleton: { joints }, remap: identity(skeleton) }
}

/**
 * Move a joint to a point in the world. With `keepChildren`, the joints right below it stay
 * where they are, as a rigger placing joints expects; without, everything below moves along.
 */
export function moveJoint(
  skeleton: Skeleton,
  joint: number,
  position: Vec3,
  keepChildren = true,
): SkeletonEdit {
  checkJoint(skeleton, joint)
  if (!position.every(Number.isFinite)) throw new Error('A joint needs a position in numbers.')
  const worlds = worldRest(skeleton)
  const moved: WorldRest = { ...worlds[joint]!, translation: [...position] }
  const parent = skeleton.joints[joint]!.parent
  const joints = skeleton.joints.map((existing, index): Joint => {
    if (index === joint) {
      return { ...existing, rest: localRest(parent < 0 ? undefined : worlds[parent], moved) }
    }
    if (keepChildren && existing.parent === joint) {
      return { ...existing, rest: localRest(moved, worlds[index]!) }
    }
    return existing
  })
  return { skeleton: { joints }, remap: identity(skeleton) }
}

/**
 * Put a new joint on the bone into `child`, `at` of the way from the parent (0) to the child
 * (1). The child then hangs from the new joint, where it was.
 */
export function insertJoint(
  skeleton: Skeleton,
  child: number,
  joint: Omit<NewJoint, 'parent'>,
  at = 0.5,
): SkeletonEdit {
  checkJoint(skeleton, child)
  const parent = skeleton.joints[child]!.parent
  if (parent < 0) throw new Error('A root joint has no bone to split.')
  if (!(at > 0 && at < 1)) throw new Error('A new joint goes between its parent and child.')
  const worlds = worldRest(skeleton)
  const from = worlds[parent]!.translation
  const to = worlds[child]!.translation
  const position = add(from, scaleVec(sub(to, from), at))
  const added = addJointAt(skeleton, { ...joint, parent }, position)
  const inserted = added.skeleton.joints.findIndex(({ id }) => id === joint.id)
  const moved = reparentJoint(added.skeleton, added.remap[child]!, inserted)
  return { skeleton: moved.skeleton, remap: chain(added.remap, moved.remap) }
}

const AXES: Record<JointAxis, Vec3> = {
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
}

/**
 * The child a joint's bone runs to: the one that carries on most straight from the bone into
 * the joint, as the middle finger does from a forearm, or the first child of a root.
 */
function aimChild(
  worlds: readonly WorldRest[],
  joint: number,
  parent: number,
  children: readonly number[],
): number {
  if (children.length < 2 || parent < 0) return children[0] ?? -1
  const at = worlds[joint]!.translation
  const along = unit(sub(at, worlds[parent]!.translation))
  let best = children[0]!
  let straightest = -Infinity
  for (const child of children) {
    const straight = dot(unit(sub(worlds[child]!.translation, at)), along)
    if (straight > straightest + 1e-9) {
      straightest = straight
      best = child
    }
  }
  return best
}

/**
 * Turn joints so `aim` points down the bone at the child it runs to (see `aimChild`) and `up` as near `worldUp` as
 * it can. A joint with no child takes its parent's turn. Every joint stays where it is in the
 * world, and so does every joint below, turned or not: only the joints' own axes change.
 */
export function orientJoints(
  skeleton: Skeleton,
  joints: readonly number[],
  { aim, up, worldUp }: OrientOptions,
): SkeletonEdit {
  for (const joint of joints) checkJoint(skeleton, joint)
  const aimAxis = AXES[aim]
  const upAxis = AXES[up]
  if (Math.abs(dot(aimAxis, upAxis)) > 0.5) throw new Error('The aim and up axes have to differ.')
  if (!worldUp.every(Number.isFinite) || Math.hypot(...worldUp) < 1e-9) {
    throw new Error('The up direction needs a length.')
  }
  const worlds = worldRest(skeleton)
  const turned = new Set(joints)
  const children = skeleton.joints.map((): number[] => [])
  skeleton.joints.forEach(({ parent }, index) => children[parent]?.push(index))
  // The joint's own frame: aim, up and their cross product, as a rotation from X, Y and Z.
  const own = quatFromBasis(aimAxis, upAxis, cross(aimAxis, upAxis))
  const next = worlds.map((world) => ({ ...world }))
  for (let joint = 0; joint < skeleton.joints.length; joint++) {
    if (!turned.has(joint)) continue
    const parent = skeleton.joints[joint]!.parent
    const child = aimChild(worlds, joint, parent, children[joint]!)
    if (child < 0) {
      if (parent >= 0) next[joint]!.rotation = [...next[parent]!.rotation]
      continue
    }
    const direction = unit(sub(worlds[child]!.translation, worlds[joint]!.translation))
    if (Math.hypot(...direction) === 0) continue
    // Up as near the world's up as the aim allows; straight along it, the next best axis.
    const ups: Vec3[] = [worldUp, [0, 1, 0], [0, 0, 1], [1, 0, 0]]
    let side: Vec3 = [0, 0, 0]
    for (const candidate of ups) {
      const flat = sub(candidate, scaleVec(direction, dot(candidate, direction)))
      if (Math.hypot(...flat) > 1e-4) {
        side = unit(flat)
        break
      }
    }
    // The world frame those axes take on, back through the joint's own frame.
    const world = quatFromBasis(direction, side, cross(direction, side))
    next[joint]!.rotation = normalize(multiply(world, conjugate(own)))
  }
  return rebuild(
    skeleton,
    identity(skeleton),
    skeleton.joints.map(({ parent }) => parent),
    next,
  )
}

export interface MirrorOptions {
  /** Ids for the new joints, in the order the mirrored joints appear. */
  newId: () => string
  /** The mirror plane's normal through the origin. Absent, the YZ plane: left and right. */
  normal?: Vec3
}

/**
 * Copy joints and everything below them to the other side, named for that side, as Maya's
 * Mirror Joint does with Behavior: posing a copy with the same rotations moves it as the mirror
 * image of the original. A copy hangs from the other side's counterpart of the original's
 * parent where there is one, otherwise from the same parent.
 */
export function mirrorSkeletonJoints(
  skeleton: Skeleton,
  roots: readonly number[],
  { newId, normal = [1, 0, 0] }: MirrorOptions,
): SkeletonEdit {
  for (const root of roots) checkJoint(skeleton, root)
  const plane = unit(normal)
  if (Math.hypot(...plane) === 0) throw new Error('A mirror needs a plane.')
  const copied = new Set<number>()
  for (const root of roots) for (const joint of descendants(skeleton, root)) copied.add(joint)
  const worlds = worldRest(skeleton)
  const byName = new Map(skeleton.joints.map(({ name }, index) => [name.trim(), index]))
  const names = new Set(byName.keys())
  const joints: Joint[] = [...skeleton.joints]
  const copies = new Map<number, number>()
  const copyWorlds: WorldRest[] = [...worlds]
  for (let joint = 0; joint < skeleton.joints.length; joint++) {
    if (!copied.has(joint)) continue
    const original = skeleton.joints[joint]!
    const name = mirrorNames(original.name.trim())[0]
    if (!name) throw new Error(`${original.name} has no side in its name to mirror.`)
    if (names.has(name)) throw new Error(`There is already a joint named ${name}.`)
    names.add(name)
    let parent = original.parent
    if (copies.has(parent)) parent = copies.get(parent)!
    else if (parent >= 0) {
      const counterpart = mirrorNames(skeleton.joints[parent]!.name.trim())
        .map((other) => byName.get(other))
        .find((index) => index !== undefined)
      if (counterpart !== undefined) parent = counterpart
    }
    const world = worlds[joint]!
    const reflected: WorldRest = {
      translation: sub(world.translation, scaleVec(plane, 2 * dot(plane, world.translation))),
      rotation: reflectRotation(plane, world.rotation),
      scale: [...world.scale],
    }
    const index = joints.length
    copies.set(joint, index)
    copyWorlds.push(reflected)
    joints.push({
      id: newId(),
      name,
      parent,
      rest: localRest(parent < 0 ? undefined : copyWorlds[parent], reflected),
    })
  }
  const next = { joints }
  if (skeletonProblem(next)) {
    throw new Error(skeletonProblem(next))
  }
  return { skeleton: next, remap: identity(skeleton) }
}

/** The index changes of one edit and then another, as one. */
export function chain(first: readonly number[], second: readonly number[]): number[] {
  return first.map((index) => (index < 0 ? -1 : (second[index] ?? -1)))
}

function identity(skeleton: Skeleton): number[] {
  return skeleton.joints.map((_, index) => index)
}
