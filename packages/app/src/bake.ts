import {
  CONTROL_IDS,
  LIMBS,
  LOOK_CONTROL,
  controlKind,
  controlLimb,
  type BuiltinControlId,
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
  const kind = controlKind(control)
  const limb = controlLimb(control)
  if (!limb || (kind !== 'target' && kind !== 'bend')) return false
  return (
    !clip?.controls?.[`${limb}/ik` as BuiltinControlId] &&
    !clip?.controls?.[`${limb}/pole` as BuiltinControlId]
  )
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
  const compiled = clip?.characterId === character.id ? compileClip(clip, skeleton.count) : null
  const before = createPose(skeleton)
  const after = createPose(skeleton)
  solvePose(
    skeleton,
    compiled,
    frame,
    before,
    staged.length ? compilePosePreview(skeleton.count, staged) : undefined,
  )
  solvePose(skeleton, compiled, frame, after, compilePosePreview(skeleton.count, [...staged, drag]))

  // The other limbs hold their own FK or pins; only this limb and the body take the drag.
  const limb = controlLimb(drag.key.control)
  const held = new Set<number>()
  for (const component of character.rig?.components ?? []) {
    if (component.id !== limb && (LIMBS as readonly string[]).includes(component.id)) {
      for (const joint of component.joints) held.add(joint)
    }
  }

  // Joints a clip already drives through a rotation control keep their motion on that control.
  const owners = new Map<number, BuiltinControlId>()
  for (const control of ['spine/chest', 'neck/head'] as const) {
    const joint = skeleton.controls[CONTROL_IDS.indexOf(control)]!
    if (joint >= 0 && clip?.controls?.[control]) owners.set(joint, control)
  }

  // The look turns the head on top of its keys at every solve, so bake the head as it was
  // before that turn. Baking the turn would apply it twice on playback.
  const head = skeleton.controls[CONTROL_IDS.indexOf(LOOK_CONTROL)]!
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
    const dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!
    // Imported rest rotations are not always unit length, so compare directions only.
    const lengths = Math.hypot(a[0]!, a[1]!, a[2]!, a[3]!) * Math.hypot(b[0]!, b[1]!, b[2]!, b[3]!)
    // About a hundredth of a degree: below that a change is solver noise, not the drag.
    if (!lengths || 1 - Math.abs(dot) / lengths <= 1e-8) continue
    const value: [number, number, number, number] = [b[0]!, b[1]!, b[2]!, b[3]!]
    const owner = owners.get(joint)
    if (owner) controlKeys.push({ channel: 'control', control: owner, value })
    else keys.push({ joint, key: { channel: 'rotations', value } })
  }

  const hips = skeleton.controls[CONTROL_IDS.indexOf('spine/hips')]!
  if (hips >= 0) {
    const o = hips * LOCAL_STRIDE
    const moved =
      Math.hypot(
        after.local[o]! - before.local[o]!,
        after.local[o + 1]! - before.local[o + 1]!,
        after.local[o + 2]! - before.local[o + 2]!,
      ) > 1e-9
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
  return { keys, controlKeys }
}
