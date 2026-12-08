import {
  CURVE_AXES,
  controlJoint,
  controlKind,
  controlLabel,
  findCharacter,
  groupCommands,
  holdCurveKeys,
  holdSampledValue,
  isBuiltinControl,
  isEffector,
  LOOK_CONTROL,
  localFromWorld,
  mirrorControlId,
  mirrorLocal,
  mirrorRest,
  movePlane,
  reflectPoint,
  sceneClip,
  selectedControl,
  setTransformKeys,
  type BuiltinControlId,
  type Character,
  type Clip,
  type Command,
  type ControlKey,
  type EditorState,
  type JointKey,
  type JointRef,
  type PoseKey,
  type Quat,
  type Transform,
  type Vec3,
} from '@dilemma/core'
import {
  compileClip,
  compilePosePreview,
  compileSkeleton,
  controlIndex,
  createPose,
  jointPosition,
  jointRotation,
  LOCAL_STRIDE,
  placeOnParent,
  solvePose,
  WORLD_STRIDE,
  type CompiledSkeleton,
  type Pose,
} from '@dilemma/solve'
import { activeClip, limbJoints, runKey } from './animation.ts'
import { bakeLimbDrag, bakesToFk } from './bake.ts'
import {
  channelGroups,
  controlChannels,
  curveEditCommand,
  groupKey,
  jointChannels,
  type ChannelEdit,
  type CurveChannel,
} from './components/curve-channels.ts'
import { editor } from './editor.ts'
import { parentPoses } from './parent-poses.ts'
import { busyReason, editingLayer, useUi, type PoseClipboard } from './ui-store.ts'

/**
 * Copy, Paste, Mirror, Hold and Match on the selected joints and controls. Each keys the
 * playhead as one undo step; the copied pose is UI state, never part of the document.
 */

const NEEDS_JOINT = 'Select a joint or control first'

/** What a selection keys: joints with all their channels or only rotation, and control channels. */
interface Parts {
  joints: Map<number, 'all' | 'rotation'>
  controls: BuiltinControlId[]
}

/** The character a pose tool works on and its picked joints and controls. */
interface PoseTarget {
  character: Character
  /** The character's take at the playhead, if it has one. */
  clip: Clip | undefined
  refs: JointRef[]
  frame: number
}

function poseTarget(state: EditorState): PoseTarget | undefined {
  const { doc, selection, playhead } = state
  const clip = doc.clips.find(({ id }) => id === playhead.clipId)
  const lead =
    selection.joints.find(({ characterId }) => characterId === clip?.characterId) ??
    selection.joints[0]
  const character = lead && findCharacter(doc, lead.characterId)
  if (!character) return undefined
  return {
    character,
    clip: clip?.characterId === character.id ? clip : undefined,
    refs: selection.joints.filter(({ characterId }) => characterId === character.id),
    frame: playhead.frame,
  }
}

/**
 * The channels a selection stands for, as Set Key keys them: FK rings and IK limbs baked to FK
 * turn joints, the hips and the hands and feet key their own rotation beside their control.
 */
function selectionParts({ character, clip, refs }: PoseTarget): Parts {
  const parts: Parts = { joints: new Map(), controls: [] }
  const add = (joint: number, mode: 'all' | 'rotation') => {
    if (parts.joints.get(joint) !== 'all') parts.joints.set(joint, mode)
  }
  for (const ref of refs) {
    const control = ref.control && selectedControl(character.skeleton, character.rig, ref)
    if (!control) {
      add(ref.joint, 'all')
      continue
    }
    const kind = controlKind(control)
    if (kind === 'fk') add(ref.joint, 'rotation')
    else if ((kind === 'target' || kind === 'bend') && bakesToFk(clip, control))
      for (const joint of limbJoints(character, control)) add(joint, 'rotation')
    else if (isBuiltinControl(control)) {
      if (!parts.controls.includes(control)) parts.controls.push(control)
      if (kind === 'translation' || isEffector(control)) add(ref.joint, 'rotation')
    }
  }
  return parts
}

/**
 * The pose at the playhead as the viewport shows it, staged edits included, or only what the
 * clip keys when `staged` is false. A prop rides on its parent as drawn.
 */
export function solveShown(
  character: Character,
  clip: Clip | undefined,
  frame: number,
  extra: readonly { joint: number; key: PoseKey }[] = [],
  staged = true,
) {
  const skeleton = compileSkeleton(character.skeleton, character.rig)
  const pose = createPose(skeleton)
  const edits = [
    ...(staged ? useUi.getState().unkeyedTransforms : [])
      .filter(({ joint }) => joint.characterId === character.id)
      .map(({ joint, key }) => ({ joint: joint.joint, key })),
    ...extra,
  ]
  const compiled = clip ? compileClip(clip, skeleton.count) : null
  const preview = edits.length ? compilePosePreview(skeleton.count, edits) : undefined
  solvePose(skeleton, compiled, frame, pose, preview)
  placeOnParent(skeleton, compiled, frame, pose, parentPoses(editor.getState()), preview)
  return { skeleton, pose }
}

/** A joint's local transform: authored for a plain joint, as solved for one a control turns. */
function localTransform(pose: Pose, joint: number, mode: 'all' | 'rotation'): Transform {
  const source = mode === 'all' ? pose.authored : pose.local
  const o = joint * LOCAL_STRIDE
  return {
    translation: [source[o]!, source[o + 1]!, source[o + 2]!],
    rotation: [source[o + 3]!, source[o + 4]!, source[o + 5]!, source[o + 6]!],
    scale: [source[o + 7]!, source[o + 8]!, source[o + 9]!],
  }
}

/** A control's own channel value: local for the hips, chest and head, world for IK handles. */
export function controlValue(
  skeleton: CompiledSkeleton,
  pose: Pose,
  control: BuiltinControlId,
  joint: number,
): Vec3 | Quat {
  const kind = controlKind(control)
  const o = joint * LOCAL_STRIDE
  const local = pose.controlLocal
  if (kind === 'translation') return [local[o]!, local[o + 1]!, local[o + 2]!]
  if (kind === 'rotation') return [local[o + 3]!, local[o + 4]!, local[o + 5]!, local[o + 6]!]
  const c = controlIndex(skeleton, control) * 3
  const positions = pose.controlPositions
  return [positions[c]!, positions[c + 1]!, positions[c + 2]!]
}

const differs = (a: readonly number[], b: readonly number[]) =>
  a.some((value, axis) => Math.abs(value - b[axis]!) > 1e-6)

/**
 * Keys for a joint taking `next`: always its rotation, and its position and scale too where
 * they differ from what the clip keys, so a pose lands without filling every track with flat
 * keys. `keyed` leaves staged edits out, so a staged value the pose matches still gets keyed.
 */
function transformKeys(
  joint: number,
  next: Transform,
  keyed: Transform,
  mode: 'all' | 'rotation',
): JointKey[] {
  const keys: JointKey[] = [{ joint, key: { channel: 'rotations', value: next.rotation } }]
  if (mode === 'rotation') return keys
  if (differs(next.translation, keyed.translation))
    keys.push({ joint, key: { channel: 'translations', value: next.translation } })
  if (differs(next.scale, keyed.scale))
    keys.push({ joint, key: { channel: 'scales', value: next.scale } })
  return keys
}

function run(
  characterId: string,
  frame: number,
  keys: JointKey[],
  controls: ControlKey[],
  label: string,
) {
  const ui = useUi.getState()
  if (!keys.length && !controls.length) return
  ui.setPlaying(false)
  try {
    runKey(characterId, frame, keys, controls, label)
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
  }
}

// Copy and Paste

export function copyBlocked(state: EditorState): string | undefined {
  return busyReason(useUi.getState()) ?? (poseTarget(state)?.refs.length ? undefined : NEEDS_JOINT)
}

/** Puts the selection's local transforms at the playhead on the pose clipboard. */
export function copyPose(state = editor.getState()): void {
  const target = poseTarget(state)
  if (!target || copyBlocked(state)) return
  const { character, clip, frame } = target
  const { skeleton, pose } = solveShown(character, clip, frame)
  const parts = selectionParts(target)
  const clipboard: PoseClipboard = {
    characterId: character.id,
    joints: [...parts.joints].map(([joint, mode]) => ({
      name: character.skeleton.joints[joint]!.name,
      mode,
      transform: localTransform(pose, joint, mode),
    })),
    controls: parts.controls.map((control) => ({
      channel: 'control',
      control,
      value: controlValue(
        skeleton,
        pose,
        control,
        controlJoint(character.skeleton, character.rig, control)!,
      ),
    })),
  }
  useUi.getState().setPoseClipboard(clipboard)
}

/** The character a paste lands on: the selected one, or the one the pose came from. */
function pasteCharacter(state: EditorState, clipboard: PoseClipboard) {
  return poseTarget(state)?.character ?? findCharacter(state.doc, clipboard.characterId)
}

export function pasteBlocked(state: EditorState): string | undefined {
  const ui = useUi.getState()
  const busy = busyReason(ui)
  if (busy) return busy
  const clipboard = ui.poseClipboard
  if (!clipboard) return 'Copy a pose first'
  const character = pasteCharacter(state, clipboard)
  if (!character) return 'Select a character to paste onto'
  const names = new Set(character.skeleton.joints.map(({ name }) => name))
  const fits =
    clipboard.joints.some(({ name }) => names.has(name)) ||
    clipboard.controls.some(
      ({ control }) => controlJoint(character.skeleton, character.rig, control) !== undefined,
    )
  return fits ? undefined : `${character.name} has none of the copied joints`
}

/** Keys the copied pose at the playhead, on the joints of the same names. */
export function pastePose(state = editor.getState()): void {
  const clipboard = useUi.getState().poseClipboard
  if (!clipboard || pasteBlocked(state)) return
  const character = pasteCharacter(state, clipboard)!
  const frame = state.playhead.frame
  const clip = activeClip()?.characterId === character.id ? activeClip() : undefined
  const { pose } = solveShown(character, clip, frame, [], false)
  const names = new Map(character.skeleton.joints.map(({ name }, index) => [name, index]))
  const keys = clipboard.joints.flatMap(({ name, mode, transform }) => {
    const joint = names.get(name)
    return joint === undefined
      ? []
      : transformKeys(joint, transform, localTransform(pose, joint, mode), mode)
  })
  const controls = clipboard.controls.filter(
    ({ control }) => controlJoint(character.skeleton, character.rig, control) !== undefined,
  )
  run(character.id, frame, keys, controls, `Paste pose at frame ${frame}`)
}

// Mirror

export const mirrorBlocked = copyBlocked

/** Keys the counterpart of every selected joint and control with its mirror image. */
export function mirrorPose(state = editor.getState()): void {
  const target = poseTarget(state)
  if (!target || mirrorBlocked(state)) return
  const { character, clip, frame } = target
  const { skeleton, pose } = solveShown(character, clip, frame)
  const parts = selectionParts(target)
  const keyed = solveShown(character, clip, frame, [], false).pose
  const rest = mirrorRest(character.skeleton, character.rig)
  const keys: JointKey[] = []
  for (const [joint, mode] of parts.joints) {
    const other = rest.counterparts[joint]!
    const next = mirrorLocal(character.skeleton, rest, joint, localTransform(pose, joint, mode))
    keys.push(...transformKeys(other, next, localTransform(keyed, other, mode), mode))
  }
  // World-space handles mirror across the body where it stands, carried by its root.
  const plane = movePlane(
    rest.plane,
    character.skeleton.joints[0]!.rest,
    worldTransform(skeleton, pose, 0),
  )
  const controls: ControlKey[] = []
  for (const control of parts.controls) {
    const other = mirrorControlId(control)
    const from = controlJoint(character.skeleton, character.rig, control)!
    const to = controlJoint(character.skeleton, character.rig, other)
    if (to === undefined) continue
    const value = controlValue(skeleton, pose, control, from)
    const kind = controlKind(control)
    const local = localTransform(pose, from, 'rotation')
    controls.push({
      channel: 'control',
      control: other,
      value:
        kind === 'translation'
          ? mirrorLocal(character.skeleton, rest, from, { ...local, translation: value as Vec3 })
              .translation
          : kind === 'rotation'
            ? mirrorLocal(character.skeleton, rest, from, { ...local, rotation: value as Quat })
                .rotation
            : reflectPoint(plane, value as Vec3),
    })
  }
  const label = `Mirror pose at frame ${frame}`
  run(character.id, frame, keys, controls, label)
}

// Hold

/** What Hold Pose keys: the selection's channels that have a key before the playhead. */
function holdTarget(state: EditorState) {
  const target = poseTarget(state)
  if (!target?.clip || !target.refs.length) return undefined
  const { clip, frame } = target
  const layerId = editingLayer(clip)?.id
  const parts = selectionParts(target)
  const channels: CurveChannel[] = []
  for (const [joint, mode] of parts.joints) {
    if (mode === 'all') channels.push(...jointChannels(clip, joint, layerId))
    else
      for (const axis of CURVE_AXES) channels.push({ layerId, joint, property: 'rotations', axis })
  }
  for (const control of parts.controls) {
    if (!clip.controls?.[control]?.curves) continue
    const joint = controlJoint(target.character.skeleton, target.character.rig, control)
    if (joint !== undefined) channels.push(...controlChannels(control, joint))
  }
  const groups = channelGroups(clip, channels)
  const edits = new Map<string, ChannelEdit>()
  for (const channel of channels) {
    const key = groupKey(channel)
    const group = groups.get(key)!
    const held = holdCurveKeys(group.curves[channel.axis], frame)
    if (!held) continue
    const edit = edits.get(key) ?? { ...group, curves: [...group.curves] }
    edit.curves[channel.axis] = held
    edits.set(key, edit)
  }
  const controls = parts.controls.flatMap((control): ControlKey[] => {
    const channel = clip.controls?.[control]
    const stride = controlKind(control) === 'rotation' ? 4 : 3
    const value = channel && !channel.curves && holdSampledValue(channel, stride, frame)
    return value ? [{ channel: 'control', control, value: value as Vec3 | Quat }] : []
  })
  if (!edits.size && !controls.length) return undefined
  return { ...target, clip, edits: [...edits.values()], controls }
}

export function holdBlocked(state: EditorState): string | undefined {
  return (
    busyReason(useUi.getState()) ??
    (holdTarget(state) ? undefined : 'Select a joint or control with a key before the playhead')
  )
}

/** Keys the previous key's values at the playhead, so the selection holds still until here. */
export function holdPose(state = editor.getState()): void {
  const target = holdTarget(state)
  if (!target || holdBlocked(state)) return
  const { clip, frame, edits, controls } = target
  const label = `Hold pose at frame ${frame}`
  const commands: Command[] = []
  if (edits.length) commands.push(curveEditCommand(clip.id, edits, label))
  if (controls.length) commands.push(setTransformKeys(clip.id, frame, [], controls, label))
  const ui = useUi.getState()
  const held = (joint: number, channel: string) =>
    edits.some((edit) => edit.joint === joint && edit.property === channel)
  const kept = ui.unkeyedTransforms.filter(
    ({ joint, key }) =>
      joint.characterId !== target.character.id ||
      (key.channel === 'control'
        ? !controls.some(({ control }) => control === key.control) &&
          !edits.some((edit) => edit.property === key.control)
        : !held(joint.joint, key.channel)),
  )
  ui.setPlaying(false)
  try {
    editor.run(commands.length === 1 ? commands[0]! : groupCommands(label, commands))
  } catch (error) {
    return void ui.setError(error instanceof Error ? error.message : String(error))
  }
  if (kept.length) useUi.getState().setUnkeyedTransforms(kept)
}

// Match World Transform

export function matchBlocked(state: EditorState): string | undefined {
  return (
    busyReason(useUi.getState()) ??
    (state.selection.joints.length === 2
      ? undefined
      : 'Select a control, then the joint or control to match it to')
  )
}

/** A joint's solved world transform. */
function worldTransform(skeleton: CompiledSkeleton, pose: Pose, joint: number) {
  const translation: Vec3 = [0, 0, 0]
  const rotation = new Float64Array(4)
  jointPosition(pose, joint, translation)
  jointRotation(skeleton, pose, joint, rotation)
  const o = joint * WORLD_STRIDE
  const scale = [0, 4, 8].map((c) =>
    Math.hypot(pose.world[o + c]!, pose.world[o + c + 1]!, pose.world[o + c + 2]!),
  ) as Vec3
  return {
    translation,
    rotation: [rotation[0]!, rotation[1]!, rotation[2]!, rotation[3]!] as Quat,
    scale,
  }
}

/** The local transform that puts `joint` at a world transform, under its solved parent. */
function matchLocal(
  skeleton: CompiledSkeleton,
  pose: Pose,
  joint: number,
  world: { translation: Vec3; rotation: Quat },
) {
  const parent = skeleton.parents[joint]!
  return localFromWorld(parent < 0 ? undefined : worldTransform(skeleton, pose, parent), world)
}

/** Moves and turns the first selected control onto the second selection, keyed at the playhead. */
export function matchWorldTransform(state = editor.getState()): void {
  if (matchBlocked(state)) return
  const [source, goal] = state.selection.joints as [JointRef, JointRef]
  const frame = state.playhead.frame
  const clipOf = (character: Character) =>
    state.doc.clips.find(
      ({ id, characterId }) => id === state.playhead.clipId && characterId === character.id,
    )
  const goalCharacter = findCharacter(state.doc, goal.characterId)
  const character = findCharacter(state.doc, source.characterId)
  if (!goalCharacter || !character) return
  // Where the goal is, as the viewport draws it.
  const solvedGoal = solveShown(
    goalCharacter,
    clipOf(goalCharacter) ?? sceneClip(state, goalCharacter.id),
    frame,
  )
  const world = worldTransform(solvedGoal.skeleton, solvedGoal.pose, goal.joint)
  const goalControl =
    goal.control && selectedControl(goalCharacter.skeleton, goalCharacter.rig, goal)
  if (goalControl && controlKind(goalControl) === 'bend') {
    const c = controlIndex(solvedGoal.skeleton, goalControl) * 3
    world.translation = Array.from(solvedGoal.pose.controlPositions.subarray(c, c + 3)) as Vec3
  }

  const clip = clipOf(character)
  const control = source.control && selectedControl(character.skeleton, character.rig, source)
  const kind = control && controlKind(control)
  const joint = source.joint
  let keys: JointKey[] = []
  let controls: ControlKey[] = []
  // First the position, then the rotation under the parent that position leaves.
  if (control && (kind === 'target' || kind === 'bend') && isBuiltinControl(control)) {
    const drag: ControlKey = { channel: 'control', control, value: world.translation }
    if (bakesToFk(clip, control)) {
      const staged = useUi
        .getState()
        .unkeyedTransforms.filter((edit) => edit.joint.characterId === character.id)
        .map((edit) => ({ joint: edit.joint.joint, key: edit.key }))
      ;({ keys, controlKeys: controls } = bakeLimbDrag(character, clip, frame, staged, {
        joint,
        key: drag,
      }))
    } else controls = [drag]
  } else if (control && kind === 'translation' && isBuiltinControl(control)) {
    const { skeleton, pose } = solveShown(character, clip, frame)
    controls = [
      {
        channel: 'control',
        control,
        value: matchLocal(skeleton, pose, joint, world).translation,
      },
    ]
  } else if (!control || kind === 'fk' || kind === 'rotation') {
    // A root moves onto the target. A joint inside a chain only turns, so its bone keeps its length.
    if (character.skeleton.joints[joint]!.parent < 0) {
      const { skeleton, pose } = solveShown(character, clip, frame)
      keys = [
        {
          joint,
          key: {
            channel: 'translations',
            value: matchLocal(skeleton, pose, joint, world).translation,
          },
        },
      ]
    }
  }
  // A bend handle and the look target are points: they take the goal's position alone.
  if (kind !== 'bend' && control !== LOOK_CONTROL) {
    const preview = [...keys, ...controls.map((key) => ({ joint, key }))]
    const { skeleton, pose } = solveShown(character, clip, frame, preview)
    const rotation = matchLocal(skeleton, pose, joint, world).rotation
    if (kind === 'rotation' && control && isBuiltinControl(control))
      controls = [
        ...controls.filter((key) => key.control !== control),
        { channel: 'control', control, value: rotation },
      ]
    else
      keys = [
        ...keys.filter((key) => key.joint !== joint || key.key.channel !== 'rotations'),
        { joint, key: { channel: 'rotations', value: rotation } },
      ]
  }
  const name = control
    ? controlLabel(character.rig, control)
    : character.skeleton.joints.length === 1
      ? character.name
      : character.skeleton.joints[joint]!.name
  const label = `Match ${name} at frame ${frame}`
  run(character.id, frame, keys, controls, label)
}
