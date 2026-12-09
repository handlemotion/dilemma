import {
  canMapJoint,
  chainJoints,
  chainProblem,
  controlLabel,
  RIG_ROLES,
  buildRig,
  rigChains,
  rigPicks,
  setRig,
  suggestChains,
  suggestRig,
  validChains,
  validRigPicks,
  type Character,
  type JointRef,
  type RigChain,
  type RigPicks,
  type RigRole,
  type Skeleton,
} from '@dilemma/core'
import { selectJoints } from './animation.ts'
import { editor } from './editor.ts'
import { useUi, type RigSetupDraft } from './ui-store.ts'

export const rigSetupSteps = [
  {
    title: 'Body',
    focusHeight: 0.74,
    roles: ['spine/hips', 'spine/chest', 'neck/head'],
  },
  {
    title: 'Hands',
    focusHeight: 0.59,
    roles: ['arm.L/ik', 'arm.R/ik'],
  },
  {
    title: 'Feet',
    focusHeight: 0.12,
    roles: ['leg.L/ik', 'leg.R/ik'],
  },
  { title: 'Chains', focusHeight: null, roles: [] },
  { title: 'Review', focusHeight: null, roles: [] },
] as const satisfies readonly {
  title: string
  focusHeight: number | null
  roles: readonly RigRole[]
}[]

export const reviewStep = rigSetupSteps.length - 1
export const chainsStep = reviewStep - 1

/** Keeps the chains that still fit after the picks change, or suggests them again if untouched. */
function fitChains(
  skeleton: Skeleton,
  joints: RigPicks,
  chains: readonly RigChain[],
  edited: boolean,
): readonly RigChain[] {
  if (!edited) return suggestChains(skeleton, joints)
  return chains.filter((chain) => !chainProblem(skeleton, joints, chains, chain))
}

export function openRigSetup(character: Character): void {
  const ui = useUi.getState()
  if (ui.rigSetup?.characterId === character.id) return
  ui.setPlaying(false)
  const joints = character.rig?.confirmed
    ? rigPicks(character.rig)
    : suggestRig(character.skeleton).joints
  // A rig fitted before chains existed gets suggestions; one with chains keeps its own.
  const saved = character.rig?.confirmed ? rigChains(character.rig) : []
  useUi.setState({
    rigSetup: {
      characterId: character.id,
      step: null,
      confirmedSteps: character.rig?.confirmed
        ? rigSetupSteps.flatMap(({ roles }, index) =>
            index === reviewStep ||
            (index === chainsStep && saved.length) ||
            roles.some((role) => joints[role] !== undefined)
              ? [index]
              : [],
          )
        : [],
      joints: { ...joints },
      chains: saved.length ? saved : suggestChains(character.skeleton, joints),
      chainsEdited: saved.length > 0,
      chainPick: null,
      previewRole: null,
      pickRole: null,
      error: null,
    },
  })
}

export function closeRigSetup(): void {
  useUi.setState({ rigSetup: null })
}

export function skipRigSetup(character: Character): void {
  closeRigSetup()
  useUi.getState().setTransformMode('rotate')
  selectJoints([{ characterId: character.id, joint: 0 }])
}

export function updateRigSetup(
  patch: Partial<Omit<RigSetupDraft, 'characterId' | 'joints' | 'chains' | 'chainsEdited'>>,
): void {
  useUi.setState(({ rigSetup }) => (rigSetup ? { rigSetup: { ...rigSetup, ...patch } } : {}))
}

export function confirmRigSetupStep(): void {
  const setup = useUi.getState().rigSetup
  if (!setup || setup.step === null || setup.step === reviewStep) return
  const { step, confirmedSteps } = setup
  updateRigSetup({
    step: step + 1,
    confirmedSteps: confirmedSteps.includes(step) ? confirmedSteps : [...confirmedSteps, step],
    previewRole: null,
    pickRole: null,
    chainPick: null,
    error: null,
  })
}

export function assignRigJoint(role: RigRole, joint: number | undefined): void {
  const { rigSetup } = useUi.getState()
  const character = editor
    .getState()
    .doc.characters.find((item) => item.id === rigSetup?.characterId)
  if (!character || !rigSetup) return
  if (joint !== undefined && !canMapJoint(character.skeleton, role, joint)) {
    updateRigSetup({
      error: `Choose a joint that can drive the ${controlLabel(undefined, role).toLowerCase()}.`,
    })
    return
  }
  const owner = RIG_ROLES.find((other) => other !== role && rigSetup.joints[other] === joint)
  if (joint !== undefined && owner) {
    updateRigSetup({
      error: `That joint is already assigned to ${controlLabel(undefined, owner).toLowerCase()}.`,
    })
    return
  }
  const joints = { ...rigSetup.joints }
  if (joint === undefined) delete joints[role]
  else joints[role] = joint
  const group = rigSetupSteps.findIndex(({ roles }) => roles.some((entry) => entry === role))
  const chains = fitChains(character.skeleton, joints, rigSetup.chains, rigSetup.chainsEdited)
  // New picks can change the suggested chains too, and then those need another look.
  const chainsChanged = JSON.stringify(chains) !== JSON.stringify(rigSetup.chains)
  const confirmedSteps =
    joint === rigSetup.joints[role]
      ? rigSetup.confirmedSteps
      : rigSetup.confirmedSteps.filter(
          (step) =>
            step !== group && step !== reviewStep && (!chainsChanged || step !== chainsStep),
        )
  useUi.setState({
    rigSetup: {
      ...rigSetup,
      joints,
      chains,
      confirmedSteps,
      previewRole: role,
      pickRole: null,
      error: null,
    },
  })
}

export function pickRigJoint(ref: JointRef): void {
  const { rigSetup } = useUi.getState()
  if (!rigSetup || ref.characterId !== rigSetup.characterId) return
  if (rigSetup.pickRole) assignRigJoint(rigSetup.pickRole, ref.joint)
  else if (rigSetup.chainPick) pickChainJoint(ref.joint)
}

function setupCharacter() {
  const { rigSetup } = useUi.getState()
  const character = editor
    .getState()
    .doc.characters.find((item) => item.id === rigSetup?.characterId)
  return rigSetup && character ? { rigSetup, character } : undefined
}

function setChains(chains: readonly RigChain[], patch: Partial<RigSetupDraft> = {}): void {
  const setup = setupCharacter()
  if (!setup) return
  const { rigSetup } = setup
  useUi.setState({
    rigSetup: {
      ...rigSetup,
      chains,
      chainsEdited: true,
      confirmedSteps: rigSetup.confirmedSteps.filter(
        (step) => step !== chainsStep && step !== reviewStep,
      ),
      chainPick: null,
      error: null,
      ...patch,
    },
  })
}

/** Fits a chain as FK rings, or as an IK limb ending in a hand or a foot. */
export function setRigChainEnd(id: string, end: RigChain['end']): void {
  const setup = setupCharacter()
  if (!setup) return
  const { rigSetup, character } = setup
  const chains = rigSetup.chains.map((chain) => {
    if (chain.id !== id) return chain
    const next = { ...chain }
    if (end) next.end = end
    else delete next.end
    return next
  })
  const edited = chains.find((chain) => chain.id === id)
  const problem = edited && chainProblem(character.skeleton, rigSetup.joints, chains, edited)
  if (problem) updateRigSetup({ error: problem })
  else setChains(chains)
}

export function removeRigChain(id: string): void {
  const chains = setupCharacter()?.rigSetup.chains
  if (chains) setChains(chains.filter((chain) => chain.id !== id))
}

/** Starts picking a new chain in the viewport, or stops when it is already picking. */
export function toggleChainPick(): void {
  const setup = setupCharacter()?.rigSetup
  if (!setup) return
  updateRigSetup({
    chainPick: setup.chainPick ? null : { root: null },
    pickRole: null,
    previewRole: null,
    error: null,
  })
}

/** A chain's name, from its first joint: "LeftHandIndex1" reads "Left Hand Index1". */
function chainName(skeleton: Skeleton, joint: number): string {
  // Exporter prefixes such as Mixamo's say nothing about the chain.
  const name = skeleton.joints[joint]!.name.split(/[:|]/)
    .at(-1)!
    .replace(/^mixamorig_?/i, '')
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .trim()
  return words || `Chain ${joint}`
}

function chainId(name: string, chains: readonly RigChain[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'chain'
  let id = base
  for (let n = 2; chains.some((chain) => chain.id === id); n++) id = `${base}-${n}`
  return id
}

function pickChainJoint(joint: number): void {
  const setup = setupCharacter()
  const pick = setup?.rigSetup.chainPick
  if (!setup || !pick) return
  const { rigSetup, character } = setup
  const { skeleton } = character
  const root = pick.root
  if (root === null) {
    updateRigSetup({ chainPick: { root: joint }, error: null })
    return
  }
  // Either end may be picked first: the chain runs from whichever sits higher.
  const [first, last] = chainJoints(skeleton, joint, root) ? [joint, root] : [root, joint]
  const name = chainName(skeleton, first)
  const chain = { id: chainId(name, rigSetup.chains), name, root: first, tip: last }
  const problem = chainProblem(skeleton, rigSetup.joints, rigSetup.chains, chain)
  if (problem) {
    updateRigSetup({ chainPick: { root: null }, error: problem })
    return
  }
  setChains([...rigSetup.chains, chain])
}

export function finishRigSetup(): void {
  const { rigSetup } = useUi.getState()
  const character = editor
    .getState()
    .doc.characters.find((item) => item.id === rigSetup?.characterId)
  if (!character || !rigSetup) return
  const { joints, chains } = rigSetup
  const first = RIG_ROLES.find((role) => joints[role] !== undefined)
  if (
    (!first && !chains.length) ||
    !validRigPicks(character.skeleton, joints) ||
    !validChains(character.skeleton, joints, chains)
  )
    return
  const rig = buildRig(character.skeleton, joints, true, chains)
  if (JSON.stringify(rig) !== JSON.stringify(character.rig)) editor.run(setRig(character.id, rig))
  closeRigSetup()
  selectJoints([
    first
      ? { characterId: character.id, joint: joints[first]!, control: first }
      : { characterId: character.id, joint: chains[0]!.root },
  ])
}
