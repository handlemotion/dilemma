import { type Skeleton } from './document.ts'
import type { JointRef } from './editor.ts'

/**
 * A rig is a list of components fitted to the character's skeleton. Each
 * component owns a chain of joints and a few controls. Control IDs are stable
 * `component/control` strings, so keys keep their meaning when the rig is
 * fitted again to an updated skeleton.
 */

export const LIMBS = ['arm.L', 'arm.R', 'leg.L', 'leg.R'] as const
export type Limb = (typeof LIMBS)[number]

export const EFFECTORS = ['arm.L/ik', 'arm.R/ik', 'leg.L/ik', 'leg.R/ik'] as const
export type Effector = (typeof EFFECTORS)[number]

export const RIG_ROLES = ['spine/hips', 'spine/chest', 'neck/head', ...EFFECTORS] as const
export type RigRole = (typeof RIG_ROLES)[number]

const BENDS = ['arm.L/pole', 'arm.R/pole', 'leg.L/pole', 'leg.R/pole'] as const

/**
 * FK rings rotate one limb joint. They key that joint's rotation track, the same
 * keys a hand or foot drag writes, so FK and IK edits never fight over a limb.
 */
export const FK_CONTROLS = [
  'arm.L/clavicle',
  'arm.R/clavicle',
  'arm.L/shoulder',
  'arm.R/shoulder',
  'arm.L/elbow',
  'arm.R/elbow',
  'arm.L/wrist',
  'arm.R/wrist',
  'leg.L/hip',
  'leg.R/hip',
  'leg.L/knee',
  'leg.R/knee',
  'leg.L/ankle',
  'leg.R/ankle',
] as const
export type FkControl = (typeof FK_CONTROLS)[number]

/** Where the head looks. It aims the head joint, so it needs no pick of its own. */
export const LOOK_CONTROL = 'neck/look'

/**
 * The built-in controls, in the order the solver indexes them. Every rig has these slots.
 * New slots go at the end so the indices the solver and stored previews use stay put.
 */
export const CONTROL_IDS = [...RIG_ROLES, ...BENDS, ...FK_CONTROLS, LOOK_CONTROL] as const
export type BuiltinControlId = (typeof CONTROL_IDS)[number]
/** One FK ring of a chain, numbered from the chain's root: `index.L/1`, `tail/4`. */
export type ChainControlId = `${string}/${number}`
export type ControlId = BuiltinControlId | ChainControlId

export const CONTROL_LABELS: Record<BuiltinControlId, string> = {
  'spine/hips': 'Hips',
  'spine/chest': 'Chest',
  'neck/head': 'Head',
  'arm.L/ik': 'Left hand',
  'arm.R/ik': 'Right hand',
  'leg.L/ik': 'Left foot',
  'leg.R/ik': 'Right foot',
  'arm.L/pole': 'Left elbow bend',
  'arm.R/pole': 'Right elbow bend',
  'leg.L/pole': 'Left knee bend',
  'leg.R/pole': 'Right knee bend',
  'arm.L/clavicle': 'Left clavicle',
  'arm.R/clavicle': 'Right clavicle',
  'arm.L/shoulder': 'Left shoulder',
  'arm.R/shoulder': 'Right shoulder',
  'arm.L/elbow': 'Left elbow',
  'arm.R/elbow': 'Right elbow',
  'arm.L/wrist': 'Left wrist',
  'arm.R/wrist': 'Right wrist',
  'leg.L/hip': 'Left hip',
  'leg.R/hip': 'Right hip',
  'leg.L/knee': 'Left knee',
  'leg.R/knee': 'Right knee',
  'leg.L/ankle': 'Left ankle',
  'leg.R/ankle': 'Right ankle',
  'neck/look': 'Look at',
}

export const COMPONENT_IDS = ['spine', 'neck', ...LIMBS] as const
export type ComponentId = (typeof COMPONENT_IDS)[number]

export interface RigComponent {
  /** A built-in component id, or a chain's own id. */
  id: string
  /** A chain's display name, such as "Left index". Built-in components have none. */
  name?: string
  /** The component's joints from root to tip. Each joint is the parent of the next. */
  joints: number[]
  /** The joint each control drives, keyed by the control's name inside the component. */
  controls: Partial<Record<string, number>>
}

export interface Rig {
  confirmed: boolean
  components: RigComponent[]
}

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
}

/** The longest chain a rig accepts, well past a tail or a tentacle. */
export const MAX_CHAIN_JOINTS = 64

function split(id: string): [string, string] {
  const slash = id.indexOf('/')
  return [id.slice(0, slash), id.slice(slash + 1)]
}

export function isChainControl(id: ControlId): id is ChainControlId {
  return /^[^/]+\/[1-9]\d*$/.test(id)
}

/** Built-in controls are the only ones with channels of their own in a clip. */
export function isBuiltinControl(id: ControlId): id is BuiltinControlId {
  return !isChainControl(id)
}

function isBuiltinComponent(id: string): id is ComponentId {
  return COMPONENT_IDS.some((component) => component === id)
}

export function isEffector(id: ControlId): id is Effector {
  return EFFECTORS.some((effector) => effector === id)
}

export function bendControl(effector: Effector): (typeof BENDS)[number] {
  return BENDS[EFFECTORS.indexOf(effector)]!
}

/** A limb's FK ring. Chain rings are FK too, see `isChainControl`. */
export function isFkControl(id: ControlId): id is FkControl {
  return FK_CONTROLS.some((control) => control === id)
}

export function controlKind(id: ControlId): 'translation' | 'rotation' | 'target' | 'bend' | 'fk' {
  if (id === 'spine/hips') return 'translation'
  if (id === 'spine/chest' || id === 'neck/head') return 'rotation'
  if (isFkControl(id) || isChainControl(id)) return 'fk'
  return isEffector(id) || id === LOOK_CONTROL ? 'target' : 'bend'
}

/** The limb component a hand, foot, bend or FK control belongs to. */
export function controlLimb(id: ControlId): Limb | undefined {
  const component = split(id)[0]
  return LIMBS.find((limb) => limb === component)
}

export function controlJoint(_skeleton: Skeleton, rig: Rig | undefined, id: ControlId) {
  if (!rig?.confirmed) return undefined
  const [component, name] = split(id === LOOK_CONTROL ? 'neck/head' : id)
  return rig.components.find((entry) => entry.id === component)?.controls[name]
}

/**
 * Every control a rig can show: the built-in slots first, in solver order, then each
 * chain's rings from root to tip. A built-in slot the rig leaves unfitted has no joint.
 */
export function rigControls(rig: Rig | undefined): ControlId[] {
  const controls: ControlId[] = [...CONTROL_IDS]
  for (const component of rig?.components ?? []) {
    if (isBuiltinComponent(component.id)) continue
    component.joints.forEach((_, index) => controls.push(`${component.id}/${index + 1}`))
  }
  return controls
}

/** The label a person reads for a control, such as "Left hand" or "Left index 2". */
export function controlLabel(rig: Rig | undefined, id: ControlId): string {
  if (!isChainControl(id)) return CONTROL_LABELS[id]
  const [component, index] = split(id)
  const owner = rig?.components.find((entry) => entry.id === component)
  const name = owner?.name ?? component
  return owner?.joints.length === 1 ? name : `${name} ${index}`
}

export function selectedControl(
  skeleton: Skeleton,
  rig: Rig | undefined,
  { joint, control }: JointRef,
): ControlId | undefined {
  if (control) return controlJoint(skeleton, rig, control) === joint ? control : undefined
  return rigControls(rig).find((id) => controlJoint(skeleton, rig, id) === joint)
}

export function canMapJoint(skeleton: Skeleton, role: RigRole, joint: number): boolean {
  if (!Number.isInteger(joint) || !skeleton.joints[joint]) return false
  if (!isEffector(role)) return true
  const middle = skeleton.joints[joint]!.parent
  const root = skeleton.joints[middle]?.parent ?? -1
  return (
    root >= 0 &&
    [joint, middle].every((index) => Math.hypot(...skeleton.joints[index]!.rest.translation) > 0)
  )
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
  return hips === undefined || chest === undefined || !!chain(skeleton, hips, chest)
}

/** Fit the components to the picked joints. Chains follow the skeleton's hierarchy. */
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
  if (hips !== undefined || chest !== undefined) {
    const between = hips !== undefined && chest !== undefined && chain(skeleton, hips, chest)
    spine = between || [hips ?? chest!]
    const controls: RigComponent['controls'] = {}
    if (hips !== undefined) controls['hips'] = hips
    if (chest !== undefined && (between || hips === undefined)) controls['chest'] = chest
    components.push({ id: 'spine', joints: spine, controls })
  }
  if (head !== undefined) {
    const neck = chest !== undefined ? chain(skeleton, chest, head)?.slice(1) : undefined
    components.push({ id: 'neck', joints: neck ?? [head], controls: { head } })
  }
  LIMBS.forEach((id, index) => {
    const tip = picks[EFFECTORS[index]!]
    if (tip === undefined) return
    const middle = skeleton.joints[tip]!.parent
    const root = skeleton.joints[middle]!.parent
    const joints = [root, middle, tip]
    const arm = id.startsWith('arm')
    const controls: RigComponent['controls'] = arm
      ? { ik: tip, pole: middle, shoulder: root, elbow: middle, wrist: tip }
      : { ik: tip, pole: middle, hip: root, knee: middle, ankle: tip }
    // An arm starts at the clavicle when one sits between the upper arm and the spine.
    const clavicle = skeleton.joints[root]!.parent
    if (
      arm &&
      clavicle >= 0 &&
      !spine.includes(clavicle) &&
      spine.some((joint) => chain(skeleton, joint, clavicle))
    ) {
      joints.unshift(clavicle)
      controls['clavicle'] = clavicle
    }
    components.push({ id, joints, controls })
  })
  for (const { id, name, root, tip } of chains) {
    const joints = chain(skeleton, root, tip) ?? [tip]
    const controls: RigComponent['controls'] = {}
    joints.forEach((joint, index) => (controls[String(index + 1)] = joint))
    components.push({ id, name, joints, controls })
  }
  return { confirmed, components }
}

/** The chains a rig was fitted with, read back from its components. */
export function rigChains(rig: Rig): RigChain[] {
  return rig.components.flatMap(({ id, name, joints }) =>
    isBuiltinComponent(id) || !joints.length
      ? []
      : [{ id, name: name ?? id, root: joints[0]!, tip: joints.at(-1)! }],
  )
}

/** The joints a chain runs through, root first, or undefined when the root is not above the tip. */
export function chainJoints(skeleton: Skeleton, root: number, tip: number): number[] | undefined {
  if (!skeleton.joints[root] || !skeleton.joints[tip]) return undefined
  return chain(skeleton, root, tip)
}

/** Why a chain cannot join the rig, or undefined when it can. */
export function chainProblem(
  skeleton: Skeleton,
  picks: RigPicks,
  chains: readonly RigChain[],
  candidate: RigChain,
): string | undefined {
  const { id, name, root, tip } = candidate
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id) || isBuiltinComponent(id))
    return 'The chain needs its own id.'
  if (typeof name !== 'string' || !name.trim()) return 'The chain needs a name.'
  if (chains.some((other) => other !== candidate && other.id === id))
    return 'Another chain already uses that id.'
  const joints = chainJoints(skeleton, root, tip)
  if (!joints) return 'The first joint must sit above the last one in the hierarchy.'
  if (joints.length > MAX_CHAIN_JOINTS) return `A chain holds at most ${MAX_CHAIN_JOINTS} joints.`
  const owned = new Set(
    buildRig(skeleton, picks).components.flatMap(({ controls }) => Object.values(controls)),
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

/** The joint picked for each role, read back from a rig. */
export function rigPicks(rig: Rig): RigPicks {
  const picks: RigPicks = {}
  for (const role of RIG_ROLES) {
    const [component, name] = split(role)
    const joint = rig.components.find((entry) => entry.id === component)?.controls[name]
    if (joint !== undefined) picks[role] = joint
  }
  return picks
}

/** A rig is valid when it is exactly what fitting its own picks and chains produces. */
export function validRig(skeleton: Skeleton, rig: Rig): boolean {
  if (!Array.isArray(rig.components)) return false
  if (
    rig.components.some(
      (component) =>
        !component ||
        typeof component.id !== 'string' ||
        !Array.isArray(component.joints) ||
        !component.joints.every((joint) => Number.isInteger(joint)),
    )
  )
    return false
  const picks = rigPicks(rig)
  const chains = rigChains(rig)
  return (
    validRigPicks(skeleton, picks) &&
    validChains(skeleton, picks, chains) &&
    JSON.stringify(buildRig(skeleton, picks, rig.confirmed, chains)) === JSON.stringify(rig)
  )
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
  for (const effector of EFFECTORS) {
    const tip = picks[effector]
    if (tip === undefined) continue
    const [limb] = split(effector)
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
  if (role === 'neck/head') return words.includes('head') || /^head\d*$/.test(compact) ? 1 : 0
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
  if (words.some((word) => new RegExp(`^${primary}(?:0?1)?$`).test(word))) return 3
  if (words.some((word) => new RegExp(`^${secondary}(?:0?1)?$`).test(word))) return 2
  if (!hand) return new RegExp(`legjoint${short}0?3$`).test(compact) ? 1 : 0
  return leaf && /armjoint/.test(compact) ? 1 : 0
}
