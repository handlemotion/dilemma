import { type Skeleton } from './document.ts'
import type { JointRef } from './editor.ts'

/**
 * A rig is a list of typed components fitted to the character's skeleton. A component owns a
 * run of joints, each parent of the next, and its type decides the controls it adds. Control IDs
 * are stable `component/control` strings, so keys keep their meaning when the rig is fitted
 * again to an updated skeleton.
 *
 * - `spine`: the hips, which move the whole body, and the chest when it runs past the hips.
 * - `neck`: the head, and a look-at target that aims it.
 * - `limb`: a two-bone IK limb with a bend control and an FK ring per joint. An optional
 *   first joint, such as a clavicle, sits above the two bones. Any number of limbs solve with
 *   the body, so a rig can have four legs, wings or extra arms.
 * - `chain`: an FK ring per joint, for fingers, toes, tails and spine segments.
 */

export const COMPONENT_TYPES = ['spine', 'neck', 'limb', 'chain'] as const
export type ComponentType = (typeof COMPONENT_TYPES)[number]

/** What a limb ends in. A hand grips props, a foot plants on the ground. */
export const LIMB_ENDS = ['hand', 'foot'] as const
export type LimbEnd = (typeof LIMB_ENDS)[number]

export interface RigComponent {
  /** Unique in the rig. The spine and the neck use their type as their id. */
  id: string
  type: ComponentType
  /** The name a person reads, such as "Left arm" or "Tail". */
  name: string
  /** The component's joints from root to tip. Each joint is the parent of the next. */
  joints: number[]
  /** A limb's end. Other types have none. */
  end?: LimbEnd
}

export interface Rig {
  confirmed: boolean
  components: RigComponent[]
}

export type ControlId = `${string}/${string}`
/** A limb's IK control, which moves its hand or foot. */
export type Effector = `${string}/ik`
export type ControlKind = 'translation' | 'rotation' | 'target' | 'bend' | 'fk'

/** Where the head looks. It aims the head joint, so it needs no pick of its own. */
export const LOOK_CONTROL = 'neck/look'

/** The longest chain a rig accepts, well past a tail or a tentacle. */
export const MAX_CHAIN_JOINTS = 64
/** A limb is its two IK bones, with one optional joint above them. */
export const MIN_LIMB_JOINTS = 3
export const MAX_LIMB_JOINTS = 4

const ID = /^[a-z0-9][a-z0-9._-]*$/i

function split(id: string): [string, string] {
  const slash = id.indexOf('/')
  return [id.slice(0, slash), id.slice(slash + 1)]
}

/** The controls a component adds, in order, with the joint each one drives. */
export function componentControls(component: RigComponent): [ControlId, number][] {
  const { id, type, joints } = component
  const tip = joints.at(-1)!
  const rings = joints.map((joint, index): [ControlId, number] => [`${id}/${index + 1}`, joint])
  switch (type) {
    case 'spine':
      return joints.length > 1
        ? [
            [`${id}/hips`, joints[0]!],
            [`${id}/chest`, tip],
          ]
        : [[`${id}/hips`, joints[0]!]]
    case 'neck':
      return [
        [`${id}/head`, tip],
        [`${id}/look`, tip],
      ]
    case 'limb':
      return [[`${id}/ik`, tip], [`${id}/pole`, joints.at(-2)!], ...rings]
    case 'chain':
      return rings
  }
}

/** What a control does, read from its name. */
export function controlKind(id: ControlId): ControlKind {
  const name = split(id)[1]
  if (name === 'hips') return 'translation'
  if (name === 'chest' || name === 'head') return 'rotation'
  if (name === 'ik' || name === 'look') return 'target'
  if (name === 'pole') return 'bend'
  return 'fk'
}

/** FK rings key their joint's rotation track. Every other control keys a channel of its own. */
export function isFkControl(id: ControlId): boolean {
  return controlKind(id) === 'fk'
}

export function isEffector(id: string): id is Effector {
  return /^[^/]+\/ik$/.test(id)
}

export function bendControl(effector: Effector): ControlId {
  return `${split(effector)[0]}/pole`
}

/** The rig's component a control belongs to. */
export function controlComponent(rig: Rig | undefined, id: ControlId): RigComponent | undefined {
  const [component] = split(id)
  return rig?.components.find((entry) => entry.id === component)
}

/** The limb a hand, foot, bend or limb FK control belongs to. */
export function controlLimb(rig: Rig | undefined, id: ControlId): RigComponent | undefined {
  const component = controlComponent(rig, id)
  return component?.type === 'limb' ? component : undefined
}

export function rigLimbs(rig: Rig | undefined): RigComponent[] {
  return rig?.confirmed ? rig.components.filter(({ type }) => type === 'limb') : []
}

/** The IK control of every limb, in rig order. */
export function rigEffectors(rig: Rig | undefined): Effector[] {
  return rigLimbs(rig).map(({ id }) => `${id}/ik` as const)
}

/** Whether an effector is a hand, which grips props, rather than a foot, which plants. */
export function handEffector(rig: Rig | undefined, effector: Effector): boolean {
  return controlLimb(rig, effector)?.end === 'hand'
}

export function controlJoint(_skeleton: Skeleton, rig: Rig | undefined, id: ControlId) {
  if (!rig?.confirmed) return undefined
  const component = controlComponent(rig, id)
  return component && componentControls(component).find(([control]) => control === id)?.[1]
}

/** Every control of a confirmed rig, component by component. */
export function rigControls(rig: Rig | undefined): ControlId[] {
  if (!rig?.confirmed) return []
  return rig.components.flatMap((component) => componentControls(component).map(([id]) => id))
}

const SIDES: Record<string, string> = { L: 'Left', R: 'Right' }
const ARM_RINGS = ['clavicle', 'shoulder', 'elbow', 'wrist']
const LEG_RINGS = ['hip', 'knee', 'ankle']

/** The label a person reads for a control, such as "Left hand" or "Left index 2". */
export function controlLabel(rig: Rig | undefined, id: ControlId): string {
  const [componentId, name] = split(id)
  const component = controlComponent(rig, id)
  if (name === 'hips') return 'Hips'
  if (name === 'chest') return 'Chest'
  if (name === 'head') return 'Head'
  if (name === 'look') return 'Look at'
  const title = component?.name ?? componentId
  // The humanoid's limbs read as hands, feet, elbows and knees.
  if (HUMANOID_LIMBS.some((limb) => limb === componentId) && component?.type !== 'chain') {
    const side = SIDES[componentId.split('.').at(-1)!]!
    const arm = componentId.startsWith('arm')
    const part = (word: string) => `${side} ${word}`
    if (name === 'ik') return part(arm ? 'hand' : 'foot')
    if (name === 'pole') return part(arm ? 'elbow bend' : 'knee bend')
    const rings = arm ? ARM_RINGS : LEG_RINGS
    const index = Number(name) - 1 + rings.length - (component?.joints.length ?? 3)
    if (rings[index]) return part(rings[index])
  }
  if (name === 'ik') return `${title} IK`
  if (name === 'pole') return `${title} bend`
  return component?.joints.length === 1 ? title : `${title} ${name}`
}

export function selectedControl(
  skeleton: Skeleton,
  rig: Rig | undefined,
  { joint, control }: JointRef,
): ControlId | undefined {
  if (control) return controlJoint(skeleton, rig, control) === joint ? control : undefined
  return rigControls(rig).find((id) => controlJoint(skeleton, rig, id) === joint)
}

/** Joints from `ancestor` down to `joint`, or undefined when `ancestor` is not above it. */
function chain(skeleton: Skeleton, ancestor: number, joint: number): number[] | undefined {
  const path = [joint]
  for (let at = joint; at !== ancestor; path.unshift(at)) {
    at = skeleton.joints[at]?.parent ?? -1
    if (at < 0) return undefined
  }
  return path
}

/** The joints a chain runs through, root first, or undefined when the root is not above the tip. */
export function chainJoints(skeleton: Skeleton, root: number, tip: number): number[] | undefined {
  if (!skeleton.joints[root] || !skeleton.joints[tip]) return undefined
  return chain(skeleton, root, tip)
}

const hasLength = (skeleton: Skeleton, joint: number) =>
  Math.hypot(...skeleton.joints[joint]!.rest.translation) > 0

/** Why a component cannot join the rig as it is, or undefined when it can. */
export function componentProblem(skeleton: Skeleton, component: RigComponent): string | undefined {
  const { id, type, name, joints, end } = component
  if (!COMPONENT_TYPES.includes(type)) return 'Unknown component type.'
  if (typeof id !== 'string' || !ID.test(id)) return 'The component needs its own id.'
  const named = type === 'spine' || type === 'neck'
  if (named ? id !== type : id === 'spine' || id === 'neck')
    return 'Only the spine and the neck use their type as their id.'
  if (typeof name !== 'string' || !name.trim()) return 'The component needs a name.'
  if (
    !Array.isArray(joints) ||
    !joints.length ||
    !joints.every((joint) => Number.isInteger(joint) && skeleton.joints[joint])
  )
    return 'The component needs joints from the skeleton.'
  if (
    joints.some((joint, index) => index > 0 && skeleton.joints[joint]!.parent !== joints[index - 1])
  )
    return 'Each joint must be the parent of the next.'
  if ((type === 'limb') !== (end !== undefined)) return 'Only a limb has an end.'
  if (type === 'limb') {
    if (!LIMB_ENDS.includes(end!)) return 'A limb ends in a hand or a foot.'
    if (joints.length < MIN_LIMB_JOINTS || joints.length > MAX_LIMB_JOINTS)
      return 'A limb has two bones and at most one joint above them.'
    if (!joints.slice(-2).every((joint) => hasLength(skeleton, joint)))
      return 'The limb bones need some length.'
  }
  if (joints.length > MAX_CHAIN_JOINTS) return `A chain holds at most ${MAX_CHAIN_JOINTS} joints.`
  return undefined
}

/** Why a rig is not valid, or undefined when it is. */
export function rigProblem(skeleton: Skeleton, rig: Rig): string | undefined {
  if (!rig || typeof rig.confirmed !== 'boolean' || !Array.isArray(rig.components))
    return 'The rig has no components.'
  const ids = new Set<string>()
  const driven = new Set<number>()
  for (const component of rig.components) {
    const problem = component ? componentProblem(skeleton, component) : 'Missing component.'
    if (problem) return problem
    if (ids.has(component.id)) return `Two components use the id ${component.id}.`
    ids.add(component.id)
    // A joint turns with one control. The look aims the head the head control already turns.
    const joints = new Set(componentControls(component).map(([, joint]) => joint))
    for (const joint of joints) {
      if (driven.has(joint))
        return `${component.name} drives a joint another control already turns.`
      driven.add(joint)
    }
  }
  const spine = rig.components.find(({ type }) => type === 'spine')
  const neck = rig.components.find(({ type }) => type === 'neck')
  if (spine && neck && !chain(skeleton, spine.joints.at(-1)!, neck.joints[0]!))
    return 'The neck must sit under the spine.'
  return undefined
}

export function validRig(skeleton: Skeleton, rig: Rig): boolean {
  return !rigProblem(skeleton, rig)
}

/**
 * Fitting a humanoid. The rig setup picks a joint for each role, then builds the spine, the neck,
 * the arms and the legs from those picks. Chains are added on top.
 */
export const HUMANOID_LIMBS = ['arm.L', 'arm.R', 'leg.L', 'leg.R'] as const
export const RIG_ROLES = [
  'spine/hips',
  'spine/chest',
  'neck/head',
  'arm.L/ik',
  'arm.R/ik',
  'leg.L/ik',
  'leg.R/ik',
] as const
export type RigRole = (typeof RIG_ROLES)[number]

/** The joint picked for each role while fitting the rig. */
export type RigPicks = Partial<Record<RigRole, number>>

/**
 * A chain is any run of joints posed with one FK ring per joint: fingers, toes, a tail, a
 * spine segment. Its rings key the joints' rotation tracks, the same as a limb's FK rings.
 */
export interface RigChain {
  id: string
  name: string
  /** The first and last joints. The root is an ancestor of the tip, or the tip itself. */
  root: number
  tip: number
  /** Set, the chain fits as an IK limb ending in a hand or a foot, such as a quadruped's leg. */
  end?: LimbEnd
}

const LIMB_NAMES: Record<(typeof HUMANOID_LIMBS)[number], string> = {
  'arm.L': 'Left arm',
  'arm.R': 'Right arm',
  'leg.L': 'Left leg',
  'leg.R': 'Right leg',
}

export function canMapJoint(skeleton: Skeleton, role: RigRole, joint: number): boolean {
  if (!Number.isInteger(joint) || !skeleton.joints[joint]) return false
  if (!isEffector(role)) return true
  const middle = skeleton.joints[joint]!.parent
  const root = skeleton.joints[middle]?.parent ?? -1
  return root >= 0 && [joint, middle].every((index) => hasLength(skeleton, index))
}

export function validRigPicks(skeleton: Skeleton, picks: RigPicks): boolean {
  const matched = new Set<number>()
  for (const [role, joint] of Object.entries(picks)) {
    if (
      !RIG_ROLES.some((id) => id === role) ||
      !canMapJoint(skeleton, role as RigRole, joint) ||
      matched.has(joint)
    )
      return false
    matched.add(joint)
  }
  const hips = picks['spine/hips']
  const chest = picks['spine/chest']
  // The chest sits above the hips, so the spine is one chain between them.
  if (chest !== undefined && (hips === undefined || !chain(skeleton, hips, chest))) return false
  return validRig(skeleton, buildRig(skeleton, picks))
}

/** Fit the humanoid components to the picked joints. Chains follow the skeleton's hierarchy. */
export function buildRig(
  skeleton: Skeleton,
  picks: RigPicks,
  confirmed = true,
  chains: readonly RigChain[] = [],
): Rig {
  const components: RigComponent[] = []
  const hips = picks['spine/hips']
  const chest = picks['spine/chest']
  const head = picks['neck/head']
  let spine: number[] = []
  if (hips !== undefined) {
    spine = (chest !== undefined && chain(skeleton, hips, chest)) || [hips]
    components.push({ id: 'spine', type: 'spine', name: 'Spine', joints: spine })
  }
  if (head !== undefined) {
    const top = spine.at(-1)
    const neck =
      top !== undefined && top !== head ? chain(skeleton, top, head)?.slice(1) : undefined
    components.push({ id: 'neck', type: 'neck', name: 'Neck', joints: neck ?? [head] })
  }
  for (const id of HUMANOID_LIMBS) {
    const tip = picks[`${id}/ik`]
    if (tip === undefined) continue
    const middle = skeleton.joints[tip]!.parent
    const root = skeleton.joints[middle]!.parent
    const joints = [root, middle, tip]
    const arm = id.startsWith('arm')
    // An arm starts at the clavicle when one sits between the upper arm and the spine.
    const clavicle = skeleton.joints[root]!.parent
    if (
      arm &&
      clavicle >= 0 &&
      !spine.includes(clavicle) &&
      spine.some((joint) => chain(skeleton, joint, clavicle))
    )
      joints.unshift(clavicle)
    components.push({ id, type: 'limb', name: LIMB_NAMES[id], joints, end: arm ? 'hand' : 'foot' })
  }
  for (const { id, name, root, tip, end } of chains) {
    const joints = chain(skeleton, root, tip) ?? [tip]
    components.push(
      end ? { id, type: 'limb', name, joints, end } : { id, type: 'chain', name, joints },
    )
  }
  return { confirmed, components }
}

/** The chains a rig was fitted with, read back from its components, with limbs past the humanoid's. */
export function rigChains(rig: Rig): RigChain[] {
  return rig.components.flatMap(({ id, type, name, joints, end }): RigChain[] => {
    if (!joints.length) return []
    const span = { id, name, root: joints[0]!, tip: joints.at(-1)! }
    if (type === 'chain') return [span]
    const humanoid = HUMANOID_LIMBS.some((limb) => limb === id)
    return type === 'limb' && !humanoid && end ? [{ ...span, end }] : []
  })
}

/** The joint picked for each role, read back from a rig. */
export function rigPicks(rig: Rig): RigPicks {
  const picks: RigPicks = {}
  for (const component of rig.components) {
    for (const [control, joint] of componentControls(component)) {
      if (RIG_ROLES.some((role) => role === control)) picks[control as RigRole] = joint
    }
  }
  return picks
}

/** Why a chain cannot join the rig, or undefined when it can. */
export function chainProblem(
  skeleton: Skeleton,
  picks: RigPicks,
  chains: readonly RigChain[],
  candidate: RigChain,
): string | undefined {
  const { id, name, root, tip } = candidate
  if (
    !ID.test(id) ||
    HUMANOID_LIMBS.some((limb) => limb === id) ||
    buildRig(skeleton, picks).components.some((entry) => entry.id === id)
  )
    return 'The chain needs its own id.'
  if (typeof name !== 'string' || !name.trim()) return 'The chain needs a name.'
  if (chains.some((other) => other !== candidate && other.id === id))
    return 'Another chain already uses that id.'
  const joints = chainJoints(skeleton, root, tip)
  if (!joints) return 'The first joint must sit above the last one in the hierarchy.'
  if (joints.length > MAX_CHAIN_JOINTS) return `A chain holds at most ${MAX_CHAIN_JOINTS} joints.`
  const { end } = candidate
  const limb = end && componentProblem(skeleton, { id, type: 'limb', name, joints, end })
  if (limb) return limb
  const owned = new Set(
    buildRig(skeleton, picks).components.flatMap((component) =>
      componentControls(component).map(([, joint]) => joint),
    ),
  )
  if (joints.some((joint) => owned.has(joint)))
    return 'A chain cannot include a joint another control already turns.'
  for (const other of chains) {
    if (other === candidate || other.id === id) continue
    const taken = chainJoints(skeleton, other.root, other.tip) ?? []
    if (joints.some((joint) => taken.includes(joint))) return `That overlaps ${other.name}.`
  }
  return undefined
}

export function validChains(
  skeleton: Skeleton,
  picks: RigPicks,
  chains: readonly RigChain[],
): boolean {
  return chains.every((entry) => !chainProblem(skeleton, picks, chains, entry))
}

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const

/**
 * Chains a fitted rig most likely wants: each finger under a hand, the toes under a foot and
 * a tail. A chain follows single children down from its first joint and leaves out a final
 * leaf joint, the end marker most exporters add, since turning it moves nothing.
 */
export function suggestChains(skeleton: Skeleton, picks: RigPicks): RigChain[] {
  const children = skeleton.joints.map(() => [] as number[])
  skeleton.joints.forEach(({ parent }, joint) => parent >= 0 && children[parent]!.push(joint))
  const words = (joint: number) =>
    skeleton.joints[joint]!.name.split(/[:|]/)
      .at(-1)!
      .replace(/([a-z])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter(Boolean)
  const run = (root: number) => {
    const joints = [root]
    while (children[joints.at(-1)!]!.length === 1) joints.push(children[joints.at(-1)!]![0]!)
    if (!children[joints.at(-1)!]!.length) joints.pop()
    return joints
  }
  const helper = (joint: number) =>
    words(joint).some((word) => /^(?:corrective|corr|twist|roll|helper|partial)$/.test(word))
  const chains: RigChain[] = []
  function add(id: string, name: string, joints: number[]) {
    if (!joints.length) return
    let unique = id
    for (let n = 2; chains.some((entry) => entry.id === unique); n++) unique = `${id}${n}`
    const candidate = { id: unique, name, root: joints[0]!, tip: joints.at(-1)! }
    if (!chainProblem(skeleton, picks, [...chains, candidate], candidate)) chains.push(candidate)
  }
  for (const limb of HUMANOID_LIMBS) {
    const tip = picks[`${limb}/ik`]
    if (tip === undefined) continue
    const side = limb.endsWith('.L') ? 'L' : 'R'
    const sideName = side === 'L' ? 'Left' : 'Right'
    const hand = limb.startsWith('arm')
    const branches = children[tip]!.filter((joint) => !helper(joint)).map(run)
    const digits = branches.filter((joints) => joints.length)
    digits.forEach((joints, index) => {
      if (!hand) {
        const name = digits.length === 1 ? 'toes' : `toe ${index + 1}`
        add(`toe.${side}`, `${sideName} ${name}`, joints)
        return
      }
      const finger = FINGERS.find((word) =>
        words(joints[0]!).some((part) => part === word || (word === 'pinky' && part === 'little')),
      )
      add(`${finger ?? 'finger'}.${side}`, `${sideName} ${finger ?? `finger ${index + 1}`}`, joints)
    })
  }
  skeleton.joints.forEach(({ parent }, joint) => {
    if (!words(joint).includes('tail') || (parent >= 0 && words(parent).includes('tail'))) return
    add('tail', 'Tail', run(joint))
  })
  return chains
}

export function suggestRig(skeleton: Skeleton): { confirmed: boolean; joints: RigPicks } {
  const names = skeleton.joints.map(({ name }) => {
    const short = name.split(/[:|]/).at(-1)!
    return short
      .replace(/([a-z])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .replace(/(?:[._ -]+(?:joint|jnt|bnd|bind|def|deform|skn))+$/, '')
  })
  const parents = new Set(skeleton.joints.map(({ parent }) => parent))
  const joints: RigPicks = {}
  for (const role of RIG_ROLES) {
    const scores = names.map((name, joint) =>
      canMapJoint(skeleton, role, joint) ? matchScore(name, role, !parents.has(joint)) : 0,
    )
    const best = scores.reduce((highest, score) => Math.max(highest, score), 0)
    const joint = scores.indexOf(best)
    if (best > 0 && joint === scores.lastIndexOf(best) && !Object.values(joints).includes(joint)) {
      joints[role] = joint
    }
  }
  return { joints, confirmed: RIG_ROLES.every((role) => joints[role] !== undefined) }
}

/** The words that name a finger or a toe. */
const DIGIT = /^(?:thumb|index|middle|ring|pinky|little|finger|toe|toes)\d*$|^(?:toe_?base)$/

function matchScore(name: string, role: RigRole, leaf: boolean): number {
  const words = name.split(/[^a-z0-9]+/).filter(Boolean)
  const compact = words.join('').replace(/^mixamorig/, '')
  if (role === 'spine/hips') {
    if (/^(hips?|pelvis)\d*$/.test(compact)) return 4
    if (
      words.some((w) => /^(hips?|pelvis)$/.test(w)) &&
      !words.some((word) => /^(?:l|r|left|right|partial|helper)$/.test(word))
    )
      return 2
    return /torsojoint0?1$/.test(compact) ? 1 : 0
  }
  if (role === 'spine/chest') {
    if (/^(upperchest|chestup|chestupper)(?:joint)?$/.test(compact)) return 4
    if (words.includes('chest') || words.includes('chestroot') || compact === 'chest') return 3
    if (/spine0?3/.test(compact)) return 2
    return /torsojoint0?3$|spine0?2/.test(compact) ? 1 : 0
  }
  if (role === 'neck/head') {
    if (/^head\d*$/.test(compact)) return 2
    // The end marker above the head, such as Mixamo's HeadTop_End, is not the head.
    if (words.some((word) => /^(?:end|top|nub|tip|site)$/.test(word))) return 0
    return words.includes('head') ? 1 : 0
  }
  const side = role.includes('.L') ? 'left' : 'right'
  const short = side[0]!
  const hand = role.startsWith('arm')
  const primary = hand ? 'hand' : 'foot'
  const secondary = hand ? 'wrist' : 'ankle'
  if (words.some((word) => /^(?:corrective|corr|twist|roll|helper|partial)$/.test(word))) return 0
  const exact = (part: string) =>
    new RegExp(`^(?:${side}|${short})${part}(?:0?1)?$|^${part}(?:${side}|${short})$`).test(compact)
  if (exact(primary)) return 5
  if (exact(secondary)) return 4
  if (!words.some((word) => word === side || word === short)) return 0
  // A digit named after the hand or foot, such as HumanIK's RightHandThumb1, is not the hand.
  if (words.some((word) => DIGIT.test(word))) return 0
  if (words.some((word) => new RegExp(`^${primary}(?:0?1)?$`).test(word))) return 3
  if (words.some((word) => new RegExp(`^${secondary}(?:0?1)?$`).test(word))) return 2
  if (!hand) return new RegExp(`legjoint${short}0?3$`).test(compact) ? 1 : 0
  return leaf && /armjoint/.test(compact) ? 1 : 0
}
