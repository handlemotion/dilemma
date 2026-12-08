import {
  controlKind,
  isEffector,
  type Character,
  type Clip,
  type ControlId,
  type ControlKey,
  type JointKey,
  type PoseKey,
} from '@dilemma/core'
import {
  compileClip,
  compilePosePreview,
  compileSkeleton,
  createPose,
  LOCAL_STRIDE,
  solvePose,
  type Pose,
} from '@dilemma/solve'

export interface BakedDrag {
  keys: JointKey[]
  controlKeys: ControlKey[]
}

/**
 * Whether a drag on this control should land in FK keys. Clips that already
 * animate the limb's IK handle or pole keep keying those channels, so older
 * animation plays back as it was made.
 */
export function bakesToFk(clip: Clip | undefined, control: ControlId): boolean {
  if (!isEffector(control) && controlKind(control) !== 'bend') return false
  const limb = control.slice(0, control.indexOf('/'))
  return !clip?.controls?.[`${limb}/ik`] && !clip?.controls?.[`${limb}/pole`]
}

/**
 * Turns an IK drag into plain FK keys: solve the frame with and without the
 * drag, then key every joint the drag moved. Playback solves those keys back
 * to the same pose, so releasing the handle never pops, and an FK edit later
 * on the same limb works on the same rotation tracks.
 */
export function bakeLimbDrag(
  character: Character,
  clip: Clip | undefined,
  frame: number,
  staged: readonly { joint: number; key: PoseKey }[],
  drag: { joint: number; key: ControlKey },
): BakedDrag {
  const skeleton = compileSkeleton(character.skeleton, character.rig)
  const compiled = clip?.characterId === character.id ? compileClip(clip, skeleton) : null
  const before = createPose(skeleton)
  const after = createPose(skeleton)
  solvePose(
    skeleton,
    compiled,
    frame,
    before,
    staged.length ? compilePosePreview(skeleton, staged) : undefined,
  )
  solvePose(skeleton, compiled, frame, after, compilePosePreview(skeleton, [...staged, drag]))

  // The other limbs hold their own FK or pins; only this limb and the body take the drag.
  const limb = drag.key.control.slice(0, drag.key.control.indexOf('/'))
  const held = new Set<number>()
  for (const component of character.rig?.components ?? []) {
    if (component.id !== limb && component.type === 'limb') {
      for (const joint of component.joints) held.add(joint)
    }
  }

  // Joints a clip already drives through a rotation control keep their motion on that control.
  const jointOf = (index: number) => (index < 0 ? -1 : skeleton.controls[index]!)
  const owners = new Map<number, ControlId>()
  for (const control of ['spine/chest', 'neck/head'] as const) {
    const joint = jointOf(skeleton.controlIds.indexOf(control))
    if (joint >= 0 && clip?.controls?.[control]) owners.set(joint, control)
  }

  // The look turns the head on top of its keys at every solve, so bake the head as it was
  // before that turn. Baking the turn would apply it twice on playback.
  const head = jointOf(skeleton.look)
  const rotation = (pose: Pose, joint: number) =>
    joint === head
      ? pose.look.authored
      : pose.local.subarray(joint * LOCAL_STRIDE + 3, joint * LOCAL_STRIDE + 7)

  const keys: JointKey[] = []
  const controlKeys: ControlKey[] = []
  for (let joint = 0; joint < skeleton.count; joint++) {
    if (held.has(joint)) continue
    const a = rotation(before, joint)
    const b = rotation(after, joint)
    // The solve is deterministic, so a joint the drag left alone comes out bit for bit the same.
    // Any other change, however small, is part of the pose on screen and gets keyed.
    if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]) continue
    const value: [number, number, number, number] = [b[0]!, b[1]!, b[2]!, b[3]!]
    const owner = owners.get(joint)
    if (owner) controlKeys.push({ channel: 'control', control: owner, value })
    else keys.push({ joint, key: { channel: 'rotations', value } })
  }

  const hips = jointOf(skeleton.hips)
  if (hips >= 0) {
    const o = hips * LOCAL_STRIDE
    const moved = [0, 1, 2].some((axis) => after.local[o + axis] !== before.local[o + axis])
    if (moved) {
      const value: [number, number, number] = [
        after.local[o]!,
        after.local[o + 1]!,
        after.local[o + 2]!,
      ]
      // A clip that already animates the hips control keeps its hips motion there.
      if (clip?.controls?.['spine/hips']) {
        controlKeys.push({ channel: 'control', control: 'spine/hips', value })
      } else keys.push({ joint: hips, key: { channel: 'translations', value } })
    }
  }

  // FK keys play back as the drag showed only when nothing solves on top of them again: a hold
  // on this limb would blend it a second time, and a body solve for other held limbs starts
  // from the keyed body. Solve the keys as they will play, and key the handle itself when they
  // would not land where the drag did.
  const replay = createPose(skeleton)
  solvePose(
    skeleton,
    compiled,
    frame,
    replay,
    compilePosePreview(skeleton.count, [
      ...staged,
      ...keys,
      ...controlKeys.map((key) => ({ joint: drag.joint, key })),
    ]),
  )
  for (let i = 0; i < replay.world.length; i++) {
    // A nanometer: far below what shows, far above float64 rounding in the solve.
    if (Math.abs(replay.world[i]! - after.world[i]!) > 1e-9)
      return { keys: [], controlKeys: [drag.key] }
  }
  return { keys, controlKeys }
}
