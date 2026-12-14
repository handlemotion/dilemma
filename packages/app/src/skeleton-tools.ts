import {
  addCharacter,
  addJointAt,
  buildRig,
  descendants,
  editSkeleton,
  humanoidSkeleton,
  insertJoint,
  isAuthoredSkeleton,
  mirrorSkeletonJoints,
  moveJoint,
  orientJoints,
  removeJoints,
  renameJoint,
  reparentJoint,
  SKELETON_SOURCE,
  suggestChains,
  suggestRig,
  worldRest,
  type Character,
  type DilemmaDocument,
  type EditorState,
  type Skeleton,
  type SkeletonEdit,
  type Vec3,
} from '@dilemma/core'
import { skeletonAssets } from '@dilemma/io'
import { selectJoints } from './animation.ts'
import { editor } from './editor.ts'
import { closeRigSetup } from './rig-setup.ts'
import { useUi } from './ui-store.ts'

/** The skeleton each skeleton character's bones were built for, so an edit rebuilds them once. */
const built = new Map<string, Skeleton>()

/** Bones for a skeleton made here, remembered against the skeleton they match. */
function assetsFor(character: Character) {
  built.set(character.id, character.skeleton)
  return skeletonAssets(character)
}

/**
 * Rebuild the bones of every skeleton made here whose joints changed, after an edit, an undo
 * or a redo. Characters loaded from files keep the bones their file gave them.
 */
export function syncSkeletonAssets(doc: DilemmaDocument): void {
  const ui = useUi.getState()
  for (const character of doc.characters) {
    if (!isAuthoredSkeleton(character)) continue
    if (built.get(character.id) === character.skeleton && ui.assets.has(character.id)) continue
    ui.addAssets(character.id, assetsFor(character))
  }
}

function freeName(names: Iterable<string>, base: string): string {
  const taken = new Set(names)
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

/**
 * A humanoid skeleton standing at the origin, rigged already: arms and legs with IK, spine,
 * neck and every finger, ready to pose or to fit to a character.
 */
export function addHumanoidSkeleton(): void {
  const { doc } = editor.getState()
  const name = freeName(
    doc.characters.map((character) => character.name),
    'Skeleton',
  )
  const skeleton = humanoidSkeleton(() => crypto.randomUUID())
  const { joints } = suggestRig(skeleton)
  const rig = buildRig(skeleton, joints, true, suggestChains(skeleton, joints))
  const character: Character = {
    id: crypto.randomUUID(),
    name,
    source: { uri: SKELETON_SOURCE },
    skeleton,
    rig,
  }
  const clip = {
    id: crypto.randomUUID(),
    name,
    characterId: character.id,
    ...doc.sceneTiming,
    tracks: [],
  }
  const ui = useUi.getState()
  ui.setPlaying(false)
  closeRigSetup()
  ui.addAssets(character.id, assetsFor(character))
  editor.run(addCharacter(character, [clip]))
  selectJoints([{ characterId: character.id, joint: 0 }])
  ui.setTimelineObjectExpanded(character.id, true)
}

/** The skeleton made here that the selection is on, and its selected joints, in order. */
export function skeletonSelection(
  state: Pick<EditorState, 'doc' | 'selection'>,
): { character: Character; joints: number[] } | null {
  const refs = state.selection.joints
  const id = refs[0]?.characterId
  if (!id || refs.some((ref) => ref.characterId !== id)) return null
  const character = state.doc.characters.find((entry) => entry.id === id)
  if (!character || !isAuthoredSkeleton(character)) return null
  const joints = [...new Set(refs.map((ref) => ref.joint))].filter(
    (joint) => character.skeleton.joints[joint],
  )
  return joints.length ? { character, joints } : null
}

/** Whether two picks of the same selection are the same character and joints. */
export function sameSkeletonSelection(
  a: ReturnType<typeof skeletonSelection>,
  b: ReturnType<typeof skeletonSelection>,
): boolean {
  if (!a || !b) return a === b
  return (
    a.character === b.character &&
    a.joints.length === b.joints.length &&
    a.joints.every((joint, i) => joint === b.joints[i])
  )
}

/** Why the joint tools can't run now, or nothing when they can. */
export function skeletonEditBlocked(state: Pick<EditorState, 'doc' | 'selection'>) {
  return skeletonSelection(state) ? undefined : 'Select joints of a skeleton made in Dilemma'
}

/**
 * Run a skeleton edit on the selection's character. The selection follows the joints it was
 * on, or moves to the joints `select` picks from the edited skeleton.
 */
function run(
  label: string,
  edit: (skeleton: Skeleton, joints: number[]) => SkeletonEdit,
  select?: (edit: SkeletonEdit, joints: number[]) => number[],
): boolean {
  const selection = skeletonSelection(editor.getState())
  if (!selection) return false
  const { character, joints } = selection
  let result: SkeletonEdit | undefined
  try {
    editor.run(editSkeleton(character.id, label, (skeleton) => (result = edit(skeleton, joints))))
  } catch (error) {
    useUi.getState().setError(error instanceof Error ? error.message : String(error))
    return false
  }
  syncSkeletonAssets(editor.getState().doc)
  const picked = select
    ? select(result!, joints)
    : joints.map((joint) => result!.remap[joint]!).filter((joint) => joint >= 0)
  selectJoints(picked.map((joint) => ({ characterId: character.id, joint })))
  return true
}

const indexOf = (edit: SkeletonEdit, id: string) =>
  edit.skeleton.joints.findIndex((joint) => joint.id === id)

/** A new joint below the first selected one, a bone's length further down the same way. */
export function addChildJoint(): boolean {
  const id = crypto.randomUUID()
  return run(
    'Add Joint',
    (skeleton, [parent]) => {
      const worlds = worldRest(skeleton)
      const at = worlds[parent!]!.translation
      const above = skeleton.joints[parent!]!.parent
      let direction: Vec3 = [0, 1, 0]
      let length = 0.1
      if (above >= 0) {
        const from = worlds[above]!.translation
        const bone = at.map((value, axis) => value - from[axis]!) as Vec3
        const size = Math.hypot(...bone)
        if (size > 1e-6) {
          direction = bone.map((value) => value / size) as Vec3
          length = size
        }
      }
      const name = freeName(
        skeleton.joints.map((joint) => joint.name),
        'Joint',
      )
      const position = at.map((value, axis) => value + direction[axis]! * length) as Vec3
      return addJointAt(skeleton, { id, name, parent: parent! }, position)
    },
    (edit) => [indexOf(edit, id)],
  )
}

/** A new joint halfway up the bone into the first selected joint. */
export function insertJointAbove(): boolean {
  const id = crypto.randomUUID()
  return run(
    'Insert Joint',
    (skeleton, [child]) => {
      const name = freeName(
        skeleton.joints.map((joint) => joint.name),
        'Joint',
      )
      return insertJoint(skeleton, child!, { id, name })
    },
    (edit) => [indexOf(edit, id)],
  )
}

/** Remove the selected joints; the selection moves to the nearest joint above them that stays. */
export function removeSelectedJoints(): boolean {
  let parents: number[] = []
  return run(
    'Remove Joints',
    (skeleton, joints) => {
      const removed = new Set(joints)
      parents = joints.map((joint) => {
        let parent = skeleton.joints[joint]!.parent
        while (parent >= 0 && removed.has(parent)) parent = skeleton.joints[parent]!.parent
        return parent
      })
      return removeJoints(skeleton, joints)
    },
    (edit) => {
      const above = parents.find((parent) => parent >= 0)
      return above === undefined ? [] : [edit.remap[above]!]
    },
  )
}

/** Copy the selected joints, and what is below them, to the other side. */
export function mirrorSelectedJoints(): boolean {
  return run(
    'Mirror Joints',
    (skeleton, joints) => {
      const below = new Set<number>()
      for (const joint of joints)
        for (const child of descendants(skeleton, joint)) if (child !== joint) below.add(child)
      const roots = joints.filter((joint) => !below.has(joint))
      return mirrorSkeletonJoints(skeleton, roots, { newId: () => crypto.randomUUID() })
    },
    (edit, joints) => joints.map((joint) => edit.remap[joint]!),
  )
}

/**
 * Turn the selected joints and every joint below them so each bone runs down its Y axis with
 * Z forward, the convention the humanoid template uses.
 */
export function orientSelectedJoints(): boolean {
  return run('Orient Joints', (skeleton, joints) => {
    const all = new Set<number>()
    for (const joint of joints) for (const below of descendants(skeleton, joint)) all.add(below)
    return orientJoints(skeleton, [...all], { aim: '+y', up: '+z', worldUp: [0, 0, 1] })
  })
}

export function renameSelectedJoint(name: string): boolean {
  return run('Rename Joint', (skeleton, [joint]) => renameJoint(skeleton, joint!, name))
}

/** Move the first selected joint to a point in the world; the joints right below it stay put. */
export function moveSelectedJoint(position: Vec3): boolean {
  return run('Move Joint', (skeleton, [joint]) => moveJoint(skeleton, joint!, position))
}

/** Hang the first selected joint from another joint, or from nothing with -1. */
export function reparentSelectedJoint(parent: number): boolean {
  return run('Reparent Joint', (skeleton, [joint]) => reparentJoint(skeleton, joint!, parent))
}
