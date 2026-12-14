import {
  addClip,
  groupCommands,
  removeCharacter,
  primitiveShape,
  isCamera,
  evaluatedTracks,
  setJointRest,
  type Quat,
  type Vec3,
  type Command,
  addTransformLayer,
  removeTransformLayer,
  duplicateTransformLayer,
  toggleTransformLayer,
  clipForLayer,
  CURVE_AXES,
  controlKind,
  controlLabel,
  controlKeyFrames,
  isFkControl,
  controlLimb,
  rigControls,
  contactAt,
  handEffector,
  setContact,
  type Contact,
  type Character,
  type Effector,
  isEffector,
  selectedControl,
  sceneClip,
  setControlKey,
  setEffectorPin,
  type ControlId,
  type ControlKey,
  type EffectorPin,
  axisCurves,
  deleteClipKeys,
  retimeClipKeys,
  retimeCurveKeys,
  type KeyRetime,
  findCharacter,
  keyFrames,
  keyChannel,
  parentSpanAt,
  setAxisCurves,
  setLimbTargetKey,
  setLookWeightKey,
  setTransformKeys,
  setCharacterHidden,
  TRANSFORM_CHANNELS,
  type Clip,
  type EditorState,
  type AxisCurves,
  type CurveAxis,
  type JointKey,
  type JointRef,
  type TransformKey,
  type TransformChannel,
  type PoseKey,
  type KeyChannel,
  layerKeyValue,
  MAX_LAYER_TURN,
  type TransformLayer,
  IDENTITY_TRANSFORM,
  isAdditiveLayer,
} from '@dilemma/core'
import {
  canSolveLimb,
  compileClip,
  compilePosePreview,
  compileSkeleton,
  controlIndex,
  createPose,
  jointPosition,
  jointRotation,
  LOCAL_STRIDE,
  placeOnParent,
  sampleClip,
  solvePose,
} from '@dilemma/solve'
import { cachedClip, cachedPose, cachedSkeleton } from './compiled-cache.ts'
import { bakeLimbDrag, bakesToFk } from './bake.ts'
import {
  channelEdits,
  channelGroups,
  channelId,
  curveEditCommand,
  eulerFilterEdits,
  groupKey,
  hasPoint,
} from './components/curve-channels.ts'
import { channelValue } from './components/curve-channels.ts'
import { restAxes, timelineRows } from './components/timeline-tracks.ts'
import { notify } from './components/viewport-notice.tsx'
import { debugLog } from './debug-log.ts'
import { editor } from './editor.ts'
import { parentPoses } from './parent-poses.ts'
import { editingLayer, selectedLayerIds, useUi, type TransformDraft } from './ui-store.ts'

/**
 * Select joints and controls from any panel. The outliner, timeline and viewport all pick
 * through here, so the editor's selection is the one every panel reads.
 */
export function selectJoints(joints: JointRef[]): void {
  const ui = useUi.getState()
  if (ui.activeTimelineRow?.rowId.startsWith('layer:')) ui.setActiveTimelineRow(null)
  const contact = selectedContact(activeClip(), ui.selectedContact)
  if (contact && (joints.length !== 1 || joints[0]?.control !== contact.effector))
    ui.setSelectedContact(null)
  showObjects(joints.map((joint) => joint.characterId))
  editor.select(joints)
}

/** Select whole objects by character id, as the outliner's object rows and the timeline's object row do. */
export function selectObjects(ids: string[]): void {
  const ui = useUi.getState()
  if (ui.activeTimelineRow?.rowId.startsWith('layer:')) ui.setActiveTimelineRow(null)
  if (ui.selectedContact) ui.setSelectedContact(null)
  showObjects(ids)
  editor.selectObjects(ids)
}

/**
 * Keep the timeline on one of the selected objects: the one it edits while it stays picked,
 * or else the first object picked. The timeline lists every selected object.
 */
function showObjects(ids: readonly string[]) {
  const first = ids[0]
  if (first === undefined) return
  const { doc, playhead } = editor.getState()
  const active = doc.clips.find((clip) => clip.id === playhead.clipId)
  if (active && ids.includes(active.characterId)) return
  const clip = sceneClip(editor.getState(), first)
  editor.setPlayhead({ clipId: clip?.id ?? null, frame: playhead.frame })
}

export function selectLayer(id: string): void {
  const clip = activeClip()
  if (!clip) return
  const { doc, selection } = editor.getState()
  const character = doc.characters.find((item) => item.id === clip.characterId)
  if (
    character &&
    !selection.objects.includes(character.id) &&
    !selection.joints.some((ref) => ref.characterId === character.id)
  ) {
    const joint = clip.layers?.find((l) => l.id === id)?.tracks[0]?.joint ?? 0
    if (character.skeleton.joints[joint]) selectJoints([{ characterId: character.id, joint }])
  }
  const { selectedLayer: selected, layerDisclosure } = useUi.getState()
  if (selected?.clipId === clip.id && selected.id === id) return
  // The editing layer opens by default. Keep it open once another layer takes over.
  const previous = editingLayer(clip, selected)?.id
  const shown = JSON.stringify([clip.id, previous])
  useUi.setState({
    layerDisclosure:
      previous && layerDisclosure[shown] === undefined
        ? { ...layerDisclosure, [shown]: true }
        : layerDisclosure,
    selectedLayer: { clipId: clip.id, id },
    poseUndo: [],
    poseRedo: [],
    curveSelection: [],
    curveDraft: null,
    transformDraft: null,
    timelineRange: null,
    unkeyedTransforms: useUi
      .getState()
      .unkeyedTransforms.filter((edit) => edit.joint.characterId !== clip.characterId),
  })
}
/** How a click picks layers: alone, Cmd or Ctrl to add or remove one, Shift for a run. */
export type LayerPick = 'replace' | 'toggle' | 'range'

export function layerPick(event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) {
  return event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'replace'
}

/** The layer ids selected on the active clip, in timeline order. */
export function selectedLayers(clip = activeClip()): readonly string[] {
  const ui = useUi.getState()
  const ids = selectedLayerIds(clip?.id, ui.activeTimelineRow, ui.layerSelection)
  return ids.filter((id) => clip?.layers?.some((layer) => layer.id === id))
}

export function selectLayerHeader(id: string, pick: LayerPick = 'replace') {
  const clip = activeClip()
  if (!clip) return
  const ui = useUi.getState()
  const current = selectedLayers(clip)
  const order = (clip.layers ?? []).map((layer) => layer.id).toReversed()
  let picked = [id]
  let anchor = id
  let lead = id
  if (pick === 'toggle' && current.length) {
    if (!current.includes(id)) picked = [...current, id]
    else if (current.length > 1) {
      picked = current.filter((other) => other !== id)
      lead = anchor = picked.at(-1)!
    }
  } else if (pick === 'range' && current.length) {
    const kept = ui.layerSelection
    anchor = kept?.clipId === clip.id && current.includes(kept.anchor) ? kept.anchor : current[0]!
    const [from, to] = [order.indexOf(anchor), order.indexOf(id)].toSorted((a, b) => a - b)
    picked = order.slice(from, to! + 1)
  }
  selectLayer(lead)
  useUi.setState({
    activeTimelineRow: { clipId: clip.id, rowId: `layer:${lead}` },
    layerSelection: { clipId: clip.id, ids: order.filter((x) => picked.includes(x)), anchor },
    timelineRange: null,
    selectedContact: null,
    curveSelection: [],
  })
}

export function editSelectedLayer(action: 'deleteLayer' | 'duplicateLayer'): boolean {
  const clip = activeClip()
  const ids = selectedLayers(clip)
  if (!clip || !ids.length) return false
  useUi.getState().setPlaying(false)
  if (action === 'duplicateLayer') {
    const lead = useUi.getState().activeTimelineRow!.rowId.slice('layer:'.length)
    const copies = new Map<string, string>(ids.map((id) => [id, crypto.randomUUID()]))
    const commands = [...copies].map(([id, copy]) => duplicateTransformLayer(clip.id, id, copy))
    editor.run(
      commands.length === 1 ? commands[0]! : groupCommands('Duplicate animation layers', commands),
    )
    selectLayerHeader(copies.get(lead)!)
    const order =
      activeClip()
        ?.layers?.map((layer) => layer.id)
        .toReversed() ?? []
    const picked = [...copies.values()]
    useUi.setState({
      layerSelection: {
        clipId: clip.id,
        ids: order.filter((id) => picked.includes(id)),
        anchor: copies.get(lead)!,
      },
    })
  } else {
    const commands = ids.map((id) => removeTransformLayer(clip.id, id))
    editor.run(
      commands.length === 1 ? commands[0]! : groupCommands('Delete animation layers', commands),
    )
    useUi.setState({
      activeTimelineRow: null,
      selectedLayer: null,
      layerSelection: null,
      timelineRange: null,
      selectedContact: null,
      curveSelection: [],
    })
  }
  return true
}

/** Mute or unmute a layer, and every other selected layer with it when it is part of the selection. */
export function toggleLayers(id: string): void {
  const clip = activeClip()
  const layer = clip?.layers?.find((entry) => entry.id === id)
  if (!clip || !layer) return
  const ids = selectedLayers(clip)
  const targets = (ids.includes(id) ? ids : [id]).filter(
    (other) => clip.layers?.find((entry) => entry.id === other)?.muted === layer.muted,
  )
  const commands = targets.map((other) => toggleTransformLayer(clip.id, other))
  editor.run(
    commands.length === 1
      ? commands[0]!
      : groupCommands(layer.muted ? 'Unmute animation layers' : 'Mute animation layers', commands),
  )
}

export function newAnimationLayer(): void {
  let clip = activeClip()
  const id = crypto.randomUUID()
  const ui = useUi.getState()
  ui.setPlaying(false)
  if (!clip) {
    const { doc, selection, playhead } = editor.getState()
    const owner = selection.joints[0]?.characterId ?? doc.characters[0]?.id
    if (!owner) return
    clip = {
      ...blankClip(owner),
      layers: [{ id, name: 'Layer 1', base: false, tracks: [], muted: false }],
    }
    editor.run(addClip(clip), { clipId: clip.id, frame: playhead.frame })
  } else editor.run(addTransformLayer(clip.id, id))
  selectLayerHeader(id)
  useUi.getState().setTimelineObjectExpanded(clip.characterId, true)
}

export function activeClip(): Clip | undefined {
  const { doc, playhead } = editor.getState()
  return doc.clips.find((clip) => clip.id === playhead.clipId)
}

export function blankClip(characterId: string): Clip {
  const { doc } = editor.getState()
  const names = new Set(doc.clips.map((clip) => clip.name))
  let number = 1
  while (names.has(`Animation ${number}`)) number++
  return {
    id: crypto.randomUUID(),
    characterId,
    name: `Animation ${number}`,
    ...doc.sceneTiming,
    tracks: [],
  }
}

function keyFrame(): number {
  return editor.getState().playhead.frame
}

type PoseEdit = { joint: number; key: Exclude<PoseKey, TransformKey> }

export function runKey(
  characterId: string,
  frame: number,
  changes: readonly JointKey[] | PoseEdit,
  controlKeys: readonly ControlKey[] = [],
  label?: string,
): void {
  const clip = activeClip()
  const target = clip?.characterId === characterId ? clip.id : blankClip(characterId)
  const ui = useUi.getState()
  const keyed = 'key' in changes ? [changes] : changes
  const layerId = editingLayer(typeof target === 'string' ? clip : target)?.id
  const remaining = ui.unkeyedTransforms.filter(({ joint, key }) =>
    joint.characterId === characterId
      ? !keyed.some((change) => change.joint === joint.joint && sameChannel(change.key, key)) &&
        !controlKeys.some((change) => sameChannel(change, key))
      : typeof target === 'string',
  )
  editor.run(
    'key' in changes
      ? changes.key.channel === 'control'
        ? label
          ? setTransformKeys(target, frame, [], [changes.key], label)
          : setControlKey(target, frame, changes.key)
        : setLimbTargetKey(target, changes.joint, frame, changes.key.value)
      : setTransformKeys(
          target,
          frame,
          typeof target === 'string' ? layerKeys(clip!, layerId, frame, changes, true) : changes,
          controlKeys,
          label,
          layerId,
        ),
    typeof target === 'string' ? undefined : { clipId: target.id, frame },
  )
  if (remaining.length) ui.setUnkeyedTransforms(remaining)
}

/** Whether a layer plays its keys as they are, so an edit keys the pose it shows. */
function keysAsShown(layer: TransformLayer): boolean {
  return layer.mode !== 'additive' && (layer.weight ?? 1) === 1
}

/** The layers above `layer` that play: they blend over whatever it keys. */
export function layersAbove(clip: Clip, layer: TransformLayer): TransformLayer[] {
  const layers = clip.layers ?? []
  return layers
    .slice(layers.indexOf(layer) + 1)
    .filter((upper) => !upper.muted && (upper.weight ?? 1) !== 0)
}

/**
 * The keys that make a layer show an edit's pose. The layers above blend over it, so the value
 * the edit shows is first taken back through them, top down. Then an additive layer keys offsets
 * from the pose below it, and a weighted layer keys past its target so its blend lands there.
 * `warn` tells the user when a turn is more than the layer's weight can show, or when a layer
 * above hides the edit.
 */
export function layerKeys(
  clip: Clip,
  layerId: string | undefined,
  frame: number,
  keys: readonly JointKey[],
  warn = false,
): readonly JointKey[] {
  const layer = clip.layers?.find((entry) => entry.id === layerId)
  const character = findCharacter(editor.getState().doc, clip.characterId)
  if (!layer || !character || !keys.length) return keys
  // A muted layer or one at weight 0 plays none of its keys, so the edit can't show until it's
  // dialed back in. Key the whole value for then, and say why the pose doesn't hold.
  if (warn && layer.muted) notify(`${layer.name} is muted, so its keys don't play`)
  else if (warn && layer.weight === 0) notify(`${layer.name} at weight 0 plays none of its keys`)
  const above = layer.muted || layer.weight === 0 ? [] : layersAbove(clip, layer)
  const covered = (joint: number, channel: TransformChannel) =>
    above.some((upper) => upper.tracks.some((track) => track.joint === joint && track[channel]))
  if (keysAsShown(layer) && !keys.some(({ joint, key }) => covered(joint, key.channel))) return keys
  const skeleton = cachedSkeleton({ skeleton: character.skeleton })
  const below = skeleton.rest.slice()
  sampleClip(compileClip({ ...clipForLayer(clip, layer.id), tracks: [] }, skeleton), frame, below)
  const mode = layer.mode ?? 'override'
  const weight = layer.weight ?? 1
  let clamped = false
  let hidden: TransformLayer | undefined
  const converted = keys.map(({ joint, key }) => {
    let shown: readonly number[] = key.value
    for (const upper of above.toReversed()) {
      if (!covered(joint, key.channel)) break
      const through = beneathLayer(upper, skeleton, frame, joint, key.channel, shown)
      if (!through) {
        hidden ??= upper
        break
      }
      shown = through
    }
    if (keysAsShown(layer))
      return { joint, key: { channel: key.channel, value: [...shown] } as TransformKey }
    const o = joint * LOCAL_STRIDE + CHANNEL_OFFSETS[key.channel]
    const base = [...below.subarray(o, o + key.value.length)]
    const result = layerKeyValue(mode, key.channel, base, shown, weight)
    clamped ||= result.clamped
    return { joint, key: { channel: key.channel, value: result.value } as TransformKey }
  })
  if (hidden && warn)
    notify(`${hidden.name} overrides this joint, so ${layer.name} can't show the edit`)
  else if (clamped && warn) {
    const most = Math.round(MAX_LAYER_TURN * weight * 10) / 10
    notify(`${layer.name} at weight ${weight} turns a joint at most ${most}° from the layers below`)
  }
  return converted
}

const CHANNEL_OFFSETS = { translations: 0, rotations: 3, scales: 7 } as const

/**
 * The value under `upper` that it blends into `shown`, or undefined when nothing under it can:
 * a full-weight override keys the channel itself, and a weighted override of only some rotation
 * axes mixes them with the pose below in a way no single rotation undoes.
 */
function beneathLayer(
  upper: TransformLayer,
  skeleton: ReturnType<typeof compileSkeleton>,
  frame: number,
  joint: number,
  channel: TransformChannel,
  shown: readonly number[],
): number[] | undefined {
  const track = upper.tracks.find((entry) => entry.joint === joint)
  const keys = track?.[channel]
  if (!track || !keys) return [...shown]
  const additive = upper.mode === 'additive'
  const weight = upper.weight ?? 1
  // Sample the layer alone, as the solve plays it: an override at full weight, so its own value
  // lands, and an additive layer at its weight from no offset, so its weighted offset lands.
  const o = joint * LOCAL_STRIDE + CHANNEL_OFFSETS[channel]
  const size = channel === 'rotations' ? 4 : 3
  const local = skeleton.rest.slice()
  if (channel === 'rotations') local.set([0, 0, 0, 1], o)
  else local.fill(additive ? (channel === 'scales' ? 1 : 0) : NaN, o, o + size)
  const alone: TransformLayer = { ...upper, muted: false, tracks: [{ joint, [channel]: keys }] }
  if (!additive) alone.weight = 1
  sampleClip(
    compileClip(
      {
        ...clipForLayer(
          {
            id: '',
            name: '',
            characterId: '',
            fps: 30,
            start: 0,
            end: 0,
            tracks: [],
            layers: [alone],
          },
          undefined,
        ),
        tracks: [],
      },
      skeleton,
    ),
    frame,
    local,
  )
  const value = [...local.subarray(o, o + size)]
  if (channel !== 'rotations') {
    const result: number[] = []
    for (let axis = 0; axis < 3; axis++) {
      const target = shown[axis]!
      const own = value[axis]!
      if (additive) result.push(channel === 'scales' ? target / own : target - own)
      else if (Number.isNaN(own)) result.push(target)
      else if (weight === 1) return undefined
      else result.push((target - own * weight) / (1 - weight))
    }
    return result.every(Number.isFinite) ? result : undefined
  }
  if (additive) return multiplyQuat(shown, conjugateQuat(value))
  if (weight === 1 || keys.curves?.some((axis) => !axis.length)) return undefined
  return extendTurn(value, shown, 1 / (1 - weight))
}

function multiplyQuat(a: readonly number[], b: readonly number[]): number[] {
  const [ax, ay, az, aw] = a as Quat
  const [bx, by, bz, bw] = b as Quat
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

function conjugateQuat([x, y, z, w]: readonly number[]): number[] {
  return [-x!, -y!, -z!, w!]
}

/**
 * The rotation `scale` times as far from `from` as `to` is, along the short way: what a weighted
 * override at weight 1 - 1 / scale blends from to land on `to`. Past half a turn the blend would
 * go the other way round, so that has no answer.
 */
function extendTurn(from: readonly number[], to: readonly number[], scale: number) {
  let turn = multiplyQuat(conjugateQuat(from), to)
  if (turn[3]! < 0) turn = turn.map((value) => -value)
  const sin = Math.hypot(turn[0]!, turn[1]!, turn[2]!)
  const half = Math.atan2(sin, turn[3]!) * scale
  if (half >= Math.PI / 2) return undefined
  const k = sin < 1e-15 ? scale : Math.sin(half) / sin
  return multiplyQuat(from, [turn[0]! * k, turn[1]! * k, turn[2]! * k, Math.cos(half)])
}

/** The joints whose rotations an FK ring or a baked limb control owns. */
function fkReset(
  character: Character,
  clip: Clip | undefined,
  control: ControlId,
  joint: number,
): number[] | undefined {
  const kind = controlKind(control)
  if (kind === 'fk') return [joint]
  if (kind !== 'target' && kind !== 'bend') return undefined
  if (!bakesToFk(clip?.characterId === character.id ? clip : undefined, control)) return undefined
  return limbJoints(character, control)
}

export function limbJoints(character: Character, control: ControlId): number[] {
  return controlLimb(character.rig, control)?.joints ?? []
}

const EDIT_VERBS: Partial<Record<PoseKey['channel'], string>> = {
  translations: 'Move',
  rotations: 'Rotate',
  scales: 'Scale',
}

function describeEdit(
  character: Character,
  joint: JointRef,
  channel: PoseKey['channel'],
  frame: number,
): string | undefined {
  const verb = EDIT_VERBS[channel]
  if (!verb) return undefined
  const name = joint.control
    ? controlLabel(character.rig, joint.control).toLowerCase()
    : character.skeleton.joints[joint.joint]?.name
  return `${verb} ${name} at frame ${frame}`
}

function controlJoint(rig: NonNullable<Character['rig']>): number {
  return rig.components.find(({ type }) => type === 'spine')?.joints[0] ?? -1
}

function sameChannel(a: PoseKey, b: PoseKey): boolean {
  return (
    a.channel === b.channel &&
    (a.channel !== 'control' || (b.channel === 'control' && a.control === b.control))
  )
}

export function resetTarget(state: EditorState) {
  const { doc, selection, playhead } = state
  const clip = doc.clips.find(({ id }) => id === playhead.clipId)
  const lead =
    selection.joints.find(({ characterId }) => characterId === clip?.characterId) ??
    selection.joints[0]
  const character = lead && findCharacter(doc, lead.characterId)
  if (!lead || !character) return undefined
  const control =
    selection.joints.length === 1
      ? selectedControl(character.skeleton, character.rig, lead)
      : undefined
  if (!lead.control || !control) return { lead, character, control: undefined }
  if (
    isEffector(control) &&
    clip?.characterId === character.id &&
    effectorHeld(clip, control, playhead.frame)
  )
    return undefined
  return { lead, character, control }
}

/** Keys every channel of the selection back to the rig's rest pose. */
export function resetSelection(): void {
  const state = editor.getState()
  const ui = useUi.getState()
  const target = resetTarget(state)
  if (!target || ui.rigSetup || ui.transformDraft) return

  const { lead, character, control } = target
  const frame = keyFrame()
  const name = control
    ? controlLabel(character.rig, control).toLowerCase()
    : state.selection.joints.length === 1
      ? character.skeleton.joints[lead.joint]?.name
      : `${state.selection.joints.length} joints`
  const label = `Reset ${name} at frame ${frame}`
  const fkJoints = control && fkReset(character, activeClip(), control, lead.joint)
  if (fkJoints) {
    // FK rings and baked limbs reset their rotation tracks, never an IK channel.
    const keys: JointKey[] = fkJoints.map((joint) => ({
      joint,
      key: { channel: 'rotations', value: character.skeleton.joints[joint]!.rest.rotation },
    }))
    ui.setPlaying(false)
    commitEdits(character.id, frame, keys, [], label, lead, true)
    return
  }
  if (control && !isFkControl(control)) {
    const rest = character.skeleton.joints[lead.joint]!.rest
    const type = controlKind(control)
    let value: ControlKey['value'] = type === 'rotation' ? rest.rotation : rest.translation
    if (type === 'target' || type === 'bend') {
      const skeleton = cachedSkeleton(character)
      const pose = cachedPose(character)
      solvePose(skeleton, null, frame, pose)
      const offset = controlIndex(skeleton, control) * 3
      const positions = pose.controlPositions
      value = [positions[offset]!, positions[offset + 1]!, positions[offset + 2]!]
    }
    // A rotation control keys its rotation; the others key their position here
    // and, for hands, feet and the hips, their own rotation track below.
    const controlKeys: ControlKey[] = [{ channel: 'control', control, value }]
    const keys: JointKey[] =
      type === 'translation' || isEffector(control)
        ? [{ joint: lead.joint, key: { channel: 'rotations', value: rest.rotation } }]
        : []
    ui.setPlaying(false)
    commitEdits(character.id, frame, keys, controlKeys, label, lead)
    return
  }

  const joints = new Set(
    state.selection.joints
      .filter(({ characterId }) => characterId === character.id)
      .map(({ joint }) => joint),
  )
  const keys: JointKey[] = []
  for (const joint of joints) {
    const { translation, rotation, scale } = character.skeleton.joints[joint]!.rest
    keys.push(
      { joint, key: { channel: 'translations', value: translation } },
      { joint, key: { channel: 'rotations', value: rotation } },
      { joint, key: { channel: 'scales', value: scale } },
    )
  }
  ui.setPlaying(false)
  commitEdits(character.id, frame, keys, [], label, lead)
}

/** Adds a key at the playhead to one axis of a property, or removes the key already there. */
export function toggleAxisKey(target: {
  layerId: string | undefined
  joint: number
  property: TransformChannel
  axis: CurveAxis
}): void {
  const clip = activeClip()
  const character = clip && findCharacter(editor.getState().doc, clip.characterId)
  const ui = useUi.getState()
  if (!clip || !character || ui.rigSetup || ui.transformDraft) return
  const { layerId, joint, property, axis } = target
  const frame = keyFrame()
  const curves: AxisCurves = [
    ...axisCurves(keyChannel(clipForLayer(clip, layerId), joint, property), property),
  ]
  const keys = curves[axis]
  const name = `${{ translations: 'position', rotations: 'rotation', scales: 'scale' }[property]} ${'XYZ'[axis]}`
  let label: string
  if (keys.some((key) => key.frame === frame)) {
    curves[axis] = keys.filter((key) => key.frame !== frame)
    label = `Remove ${name} key at frame ${frame}`
  } else {
    const value = channelValue(clip, character.skeleton.joints[joint]!.rest, target, frame)
    const previous = keys.findLast((key) => key.frame <= frame)
    const entry = { frame, value, interpolation: previous?.interpolation ?? ('linear' as const) }
    curves[axis] = [...keys, entry].toSorted((a, b) => a.frame - b.frame)
    label = `Key ${name} at frame ${frame}`
  }
  const remaining = ui.unkeyedTransforms
  ui.setPlaying(false)
  editor.run(setAxisCurves(clip.id, joint, property, curves, label, layerId))
  if (remaining.length) ui.setUnkeyedTransforms(remaining)
}

/** Hides an object from the viewport and its renders, or shows it again. One undo step. */
export function toggleObjectHidden(id: string): void {
  const character = findCharacter(editor.getState().doc, id)
  if (character) editor.run(setCharacterHidden(id, !character.hidden))
}

/**
 * The key toggle of a property row: removes every axis key at the playhead, or keys all three
 * axes at the values shown. A property with no keys at all goes through `keyProperty`.
 */
export function togglePropertyKey(target: {
  layerId: string | undefined
  joint: number
  property: TransformChannel
}): void {
  const clip = activeClip()
  const character = clip && findCharacter(editor.getState().doc, clip.characterId)
  const ui = useUi.getState()
  if (!clip || !character || ui.rigSetup || ui.transformDraft) return
  const { layerId, joint, property } = target
  const rest = character.skeleton.joints[joint]?.rest
  if (!rest) return
  const curves: AxisCurves = [
    ...axisCurves(keyChannel(clipForLayer(clip, layerId), joint, property), property),
  ]
  if (curves.every((keys) => !keys.length)) return keyProperty(target)
  const frame = keyFrame()
  const name = { translations: 'position', rotations: 'rotation', scales: 'scale' }[property]
  const keyedHere = curves.some((keys) => keys.some((key) => key.frame === frame))
  const staged = keyedHere
    ? undefined
    : ui.unkeyedTransforms.find(
        (edit) =>
          edit.joint.characterId === character.id &&
          edit.joint.joint === joint &&
          edit.key.channel === property,
      )
  const shown =
    staged &&
    restAxes(
      rest,
      property,
      layerKeys(clip, layerId, frame, [{ joint, key: staged.key as TransformKey }], true)[0]!.key
        .value,
    )
  for (const axis of CURVE_AXES) {
    const keys = curves[axis]
    if (keyedHere) {
      curves[axis] = keys.filter((key) => key.frame !== frame)
      continue
    }
    const value = shown?.[axis] ?? channelValue(clip, rest, { ...target, axis }, frame)
    const previous = keys.findLast((key) => key.frame <= frame)
    const entry = { frame, value, interpolation: previous?.interpolation ?? ('linear' as const) }
    curves[axis] = [...keys, entry].toSorted((a, b) => a.frame - b.frame)
  }
  const remaining = ui.unkeyedTransforms.filter((edit) => edit !== staged)
  ui.setPlaying(false)
  editor.run(
    setAxisCurves(
      clip.id,
      joint,
      property,
      curves,
      `${keyedHere ? 'Remove' : 'Key'} ${name} at frame ${frame}`,
      layerId,
    ),
  )
  if (remaining.length) ui.setUnkeyedTransforms(remaining)
}

/** Lists only keyed properties in the timeline, or every Transform property again, and opens the object. */
export function toggleAnimatedProperties(): void {
  const ui = useUi.getState()
  ui.toggleAnimatedPropertiesOnly()
  const clip = activeClip()
  if (clip) ui.setTimelineObjectExpanded(clip.characterId, true)
}

/** Keys every axis of a property with no keys yet, at the value it shows, in the given layer. */
export function keyProperty(target: {
  layerId: string | undefined
  joint: number
  property: TransformChannel
}): void {
  const clip = activeClip()
  const character = clip && findCharacter(editor.getState().doc, clip.characterId)
  const ui = useUi.getState()
  if (!clip || !character || ui.rigSetup || ui.transformDraft) return
  const { layerId, joint, property } = target
  const rest = character.skeleton.joints[joint]?.rest
  if (!rest) return
  const staged = ui.unkeyedTransforms.find(
    (edit) =>
      edit.joint.characterId === character.id &&
      edit.joint.joint === joint &&
      edit.key.channel === property,
  )
  const additive = isAdditiveLayer(clip, layerId)
  const unkeyed = additive ? IDENTITY_TRANSFORM : rest
  const value =
    staged?.key.channel === property
      ? staged.key.value
      : { translations: unkeyed.translation, rotations: unkeyed.rotation, scales: unkeyed.scale }[
          property
        ]
  const key = { channel: property, value } as TransformKey
  const frame = keyFrame()
  const name = { translations: 'position', rotations: 'rotation', scales: 'scale' }[property]
  // Editing the clip drops every staged edit on this object: put back the ones not keyed here.
  const remaining = ui.unkeyedTransforms.filter((edit) => edit !== staged)
  ui.setPlaying(false)
  editor.run(
    setTransformKeys(
      clip.id,
      frame,
      staged ? layerKeys(clip, layerId, frame, [{ joint, key }], true) : [{ joint, key }],
      [],
      `Key ${name} at frame ${frame}`,
      layerId,
    ),
    { clipId: clip.id, frame },
  )
  ui.setUnkeyedTransforms(remaining)
}

function channelHasKeys(channel: KeyChannel | undefined): boolean {
  return !!(channel?.curves?.some((axis) => axis.length) || channel?.frames?.length)
}

/** Key All Changes keys every edit. Otherwise an edit keys only a property that already has keys. */
export function keysEdit(characterId: string, joint: number, key: PoseKey): boolean {
  if (useUi.getState().autoKey) return true
  const clip = activeClip()
  if (clip?.characterId !== characterId) return false
  if (key.channel === 'control') return channelHasKeys(clip.controls?.[key.control])
  if (key.channel === 'ikTarget')
    return clip.limb?.tip === joint && channelHasKeys(clip.limb.targets)
  const tracks = (editingLayer(clip) ?? clip).tracks
  return channelHasKeys(tracks.find((track) => track.joint === joint)?.[key.channel])
}

/**
 * Keys the edits to animated properties and stages the rest. `together` keys or stages
 * the whole group at once, so a limb never ends up half keyed.
 */
function commitEdits(
  characterId: string,
  frame: number,
  keys: readonly JointKey[],
  controlKeys: readonly ControlKey[],
  label: string | undefined,
  controlRef: JointRef,
  together = false,
): void {
  const keyed = (joint: number, key: PoseKey) => keysEdit(characterId, joint, key)
  const any =
    keys.some(({ joint, key }) => keyed(joint, key)) ||
    controlKeys.some((key) => keyed(controlRef.joint, key))
  const keyNow = together ? (any ? keys : []) : keys.filter(({ joint, key }) => keyed(joint, key))
  const controlNow = together
    ? any
      ? controlKeys
      : []
    : controlKeys.filter((key) => keyed(controlRef.joint, key))
  if (keyNow.length || controlNow.length) runKey(characterId, frame, keyNow, controlNow, label)
  const staged = [
    ...keys
      .filter((edit) => !keyNow.includes(edit))
      .map(({ joint, key }) => ({ joint: { characterId, joint }, key })),
    ...controlKeys
      .filter((key) => !controlNow.includes(key))
      .map((key) => ({ joint: controlRef, key })),
  ]
  if (staged.length) stageTransforms(staged)
}

function stageTransforms(edits: readonly { joint: JointRef; key: PoseKey }[]): void {
  const ui = useUi.getState()
  const remaining = ui.unkeyedTransforms.filter(
    (edit) =>
      !edits.some(
        ({ joint, key }) =>
          edit.joint.characterId === joint.characterId &&
          sameChannel(edit.key, key) &&
          (key.channel === 'ikTarget' || edit.joint.joint === joint.joint),
      ),
  )
  editor.discardRedo()
  useUi.setState({
    unkeyedTransforms: [...remaining, ...edits],
    poseUndo: [...ui.poseUndo, ui.unkeyedTransforms],
    poseRedo: [],
  })
}

export function pinSelection(state = editor.getState()) {
  const { doc, selection, playhead } = state
  const selected = selection.joints.length === 1 ? selection.joints[0] : undefined
  const character = selected && findCharacter(doc, selected.characterId)
  if (!selected || !character) return undefined
  const control = selectedControl(character.skeleton, character.rig, selected)
  if (!control || !isEffector(control)) return undefined
  const clip = doc.clips.find(
    ({ id, characterId }) => id === playhead.clipId && characterId === character.id,
  )
  return { character, selected, control, clip, pinned: !!clip?.pins?.[control] }
}

export function toggleEffectorPin(): void {
  if (useUi.getState().rigSetup) return
  const selection = pinSelection()
  if (!selection) return
  const { character, selected, control, clip, pinned } = selection
  const ui = useUi.getState()
  if (ui.transformDraft) return
  ui.setPlaying(false)
  const frame = keyFrame()
  const target = clip?.id ?? blankClip(character.id)
  let pin: EffectorPin | undefined
  if (!pinned) {
    pin = captureEffector(character, selected, clip, frame)
    if (!pin) return
  }
  const remaining = ui.unkeyedTransforms.filter(
    ({ joint, key }) =>
      joint.characterId !== character.id || key.channel !== 'control' || key.control !== control,
  )
  editor.run(
    setEffectorPin(target, control, pin),
    typeof target === 'string' ? undefined : { clipId: target.id, frame },
  )
  if (remaining.length) ui.setUnkeyedTransforms(remaining)
}

function captureEffector(
  character: Character,
  selected: JointRef,
  clip: Clip | undefined,
  frame: number,
): EffectorPin | undefined {
  const ui = useUi.getState()
  const skeleton = cachedSkeleton(character)
  const pose = cachedPose(character)
  const edits =
    frame === keyFrame()
      ? ui.unkeyedTransforms
          .filter(({ joint }) => joint.characterId === character.id)
          .map(({ joint, key }) => ({ joint: joint.joint, key }))
      : []
  solvePose(
    skeleton,
    clip ? cachedClip(clip, skeleton) : null,
    frame,
    pose,
    edits.length ? compilePosePreview(skeleton, edits) : undefined,
  )
  if (!canSolveLimb(skeleton, pose, selected.joint)) {
    ui.setError('This limb cannot be held in the current pose.')
    return
  }
  const position: EffectorPin['position'] = [0, 0, 0]
  const rotation = new Float64Array(4)
  jointPosition(pose, selected.joint, position)
  jointRotation(skeleton, pose, selected.joint, rotation)
  return { position, rotation: [rotation[0]!, rotation[1]!, rotation[2]!, rotation[3]!] }
}

export function addEffectorContact(): void {
  const selection = pinSelection()
  const ui = useUi.getState()
  if (!selection || ui.rigSetup || ui.transformDraft) return
  const { character, selected, control, clip } = selection
  const target = clip ?? blankClip(character.id)
  const frame = keyFrame()
  const range = ui.timelineRange?.clipId === target.id ? ui.timelineRange : null
  const start = range ? Math.min(range.anchor, range.edge) : frame
  const end = range ? Math.max(range.anchor, range.edge) : Math.min(frame + 11, target.end)
  const pose = captureEffector(character, selected, clip, start)
  if (!pose) return
  const id = crypto.randomUUID()
  const contact: Contact = { id, effector: control, start, end, anchor: pose }
  if (handEffector(character.rig, control)) {
    const [x, y, z] = pose.position
    contact.prop = { position: [x, y - 0.065, z], rotation: [0, 0, 0, 1] }
    contact.anchor = { position: [0, 0.065, 0], rotation: pose.rotation }
  }
  try {
    ui.setPlaying(false)
    editor.run(setContact(clip?.id ?? target, id, contact), { clipId: target.id, frame: start })
    ui.setTimelineRange(null)
    ui.setTimelineObjectExpanded(character.id, true)
    ui.setActiveTimelineRow({ clipId: target.id, rowId: `contact:${control}` })
    ui.setSelectedContact({ clipId: target.id, id })
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
  }
}

/** Keys how far the head turns toward its look target at the playhead. */
export function keyLookWeight(characterId: string, weight: number): void {
  const ui = useUi.getState()
  if (ui.rigSetup || ui.transformDraft) return
  const clip = activeClip()
  const target = clip?.characterId === characterId ? clip.id : blankClip(characterId)
  const frame = keyFrame()
  try {
    ui.setPlaying(false)
    editor.run(
      setLookWeightKey(target, frame, weight),
      typeof target === 'string' ? undefined : { clipId: target.id, frame },
    )
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
  }
}

export function editEffectorContact(clipId: string, id: string, contact?: Contact): void {
  const ui = useUi.getState()
  try {
    ui.setPlaying(false)
    editor.run(setContact(clipId, id, contact))
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
  }
}

export function selectedContact(
  clip: Clip | undefined,
  selection: ReturnType<typeof useUi.getState>['selectedContact'],
) {
  if (!clip || selection?.clipId !== clip.id) return undefined
  return clip.contacts?.find(({ id }) => id === selection.id)
}

export function effectorHeld(clip: Clip | undefined, effector: Effector, frame: number): boolean {
  return !!clip?.pins?.[effector] || !!contactAt(clip, effector, frame)
}

export function keySelection(): void {
  if (useUi.getState().rigSetup) return
  const { doc, selection } = editor.getState()
  const clip = activeClip()
  const lead =
    selection.joints.find((joint) => joint.characterId === clip?.characterId) ?? selection.joints[0]
  const character = lead && findCharacter(doc, lead.characterId)
  const ui = useUi.getState()
  if (!lead || !character || ui.transformDraft) return
  ui.setPlaying(false)
  const frame = keyFrame()
  const skeleton = cachedSkeleton(character)
  const compiled = clip?.characterId === character.id ? cachedClip(clip, skeleton) : null
  const unkeyed = ui.unkeyedTransforms
    .filter(({ joint }) => joint.characterId === character.id)
    .map(({ joint, key }) => ({ joint: joint.joint, key }))
  const selectedPose =
    selection.joints.length === 1 && lead.control
      ? selectedControl(character.skeleton, character.rig, lead)
      : undefined
  if (selectedPose) {
    const control = selectedPose
    if (isEffector(control) && effectorHeld(clip, control, frame)) return
    const pose = createPose(skeleton)
    solvePose(
      skeleton,
      compiled,
      frame,
      pose,
      unkeyed.length ? compilePosePreview(skeleton, unkeyed) : undefined,
    )
    const sameClip = clip?.characterId === character.id ? clip : undefined
    const fkKind = control && controlKind(control)
    if (
      control &&
      (fkKind === 'fk' ||
        ((fkKind === 'target' || fkKind === 'bend') && bakesToFk(sameClip, control)))
    ) {
      // FK rings and baked limbs key rotation tracks: commit what is staged, or the limb as shown.
      const staged = unkeyed.filter(
        (edit): edit is JointKey =>
          edit.key.channel !== 'ikTarget' && edit.key.channel !== 'control',
      )
      const stagedControls = unkeyed.flatMap(({ key }) => (key.channel === 'control' ? [key] : []))
      const joints = fkKind === 'fk' ? [lead.joint] : limbJoints(character, control)
      const keys = staged.length
        ? staged
        : joints.map((joint): JointKey => {
            // The rotation the joint's own track feeds the solve. A pin, contact or IK handle
            // turns the limb from there, and keying its result would move what they solve from.
            const o = joint * LOCAL_STRIDE + 3
            const q = pose.authored
            return {
              joint,
              key: { channel: 'rotations', value: [q[o]!, q[o + 1]!, q[o + 2]!, q[o + 3]!] },
            }
          })
      runKey(character.id, frame, keys, stagedControls)
      return
    }
    if (isFkControl(control)) return
    const kind = controlKind(control)
    const offset =
      kind === 'translation' || kind === 'rotation'
        ? lead.joint * LOCAL_STRIDE
        : controlIndex(skeleton, control) * 3
    const source =
      kind === 'translation' || kind === 'rotation' ? pose.controlLocal : pose.controlPositions
    const value: ControlKey['value'] =
      kind === 'rotation'
        ? [source[offset + 3]!, source[offset + 4]!, source[offset + 5]!, source[offset + 6]!]
        : [source[offset]!, source[offset + 1]!, source[offset + 2]!]
    runKey(character.id, frame, {
      joint: lead.joint,
      key: { channel: 'control', control, value },
    })
    return
  }
  // Sample the authored FK channels rather than keying the IK-adjusted pose.
  const local = skeleton.rest.slice()
  if (compiled) sampleClip(compiled, frame, local)
  // A prop keys where it is drawn, on a joint or where it was dropped.
  let dropped = false
  if (compiled?.parents) {
    const pose = createPose(skeleton)
    solvePose(skeleton, compiled, frame, pose)
    if (placeOnParent(skeleton, compiled, frame, pose, parentPoses(editor.getState()))) {
      local.set(pose.local.subarray(0, LOCAL_STRIDE))
      dropped = !parentSpanAt(clip, frame)
    }
  }
  const keys = selection.joints
    .filter(({ characterId }) => characterId === character.id)
    .flatMap(({ joint }): JointKey[] => {
      const edits = unkeyed.flatMap((edit): JointKey[] =>
        edit.joint === joint && edit.key.channel !== 'ikTarget' && edit.key.channel !== 'control'
          ? [{ joint, key: edit.key }]
          : [],
      )
      if (edits.length) return edits
      const o = joint * LOCAL_STRIDE
      const position: TransformKey = {
        channel: 'translations',
        value: [local[o]!, local[o + 1]!, local[o + 2]!],
      }
      const turned: TransformKey = {
        channel: 'rotations',
        value: [local[o + 3]!, local[o + 4]!, local[o + 5]!, local[o + 6]!],
      }
      // A position or rotation key ends a drop's hold on both, so a dropped prop keys both.
      if (dropped && joint === 0 && ui.transformMode !== 'scale')
        return [
          { joint, key: position },
          { joint, key: turned },
        ]
      const key: TransformKey =
        ui.transformMode === 'translate'
          ? { channel: 'translations', value: [local[o]!, local[o + 1]!, local[o + 2]!] }
          : ui.transformMode === 'scale'
            ? { channel: 'scales', value: [local[o + 7]!, local[o + 8]!, local[o + 9]!] }
            : {
                channel: 'rotations',
                value: [local[o + 3]!, local[o + 4]!, local[o + 5]!, local[o + 6]!],
              }
      return [{ joint, key }]
    })
  runKey(character.id, frame, keys)
}

function keyDeletion(
  clip: Clip,
  range: NonNullable<ReturnType<typeof useUi.getState>['timelineRange']>,
) {
  if (!range || range.clipId !== clip.id || range.rowId === 'preview') return undefined

  const start = Math.min(range.anchor, range.edge)
  const end = Math.max(range.anchor, range.edge)
  const { doc } = editor.getState()
  const property = TRANSFORM_CHANNELS.find((channel) => range.rowId === `property:${channel}`)
  const channels = property ? [property] : TRANSFORM_CHANNELS
  const joints = property
    ? [0]
    : range.rowId === 'character'
      ? clip.tracks.map((track) => track.joint)
      : range.rowId === 'ik' || range.rowId.startsWith('control:')
        ? []
        : [
            findCharacter(doc, clip.characterId)?.skeleton.joints.findIndex(
              (joint) => `joint:${joint.id}` === range.rowId,
            ) ?? -1,
          ]
  const rig = findCharacter(doc, clip.characterId)?.rig
  const controls: ControlId[] = rigControls(rig).filter(
    (id) => range.rowId === 'character' || range.rowId === `control:${id}`,
  )
  const hasControlKeys = controls.some((id) =>
    controlKeyFrames(clip, id).some((frame) => frame >= start && frame <= end),
  )
  const limb = range.rowId === 'character' || range.rowId === 'ik'
  const hasLimbKeys =
    limb && keyFrames(clip.limb?.targets).some((frame) => frame >= start && frame <= end)
  if (
    !hasLimbKeys &&
    !hasControlKeys &&
    !clip.tracks.some(
      (track) =>
        joints.includes(track.joint) &&
        channels.some((channel) =>
          keyFrames(track[channel]).some((frame) => frame >= start && frame <= end),
        ),
    )
  )
    return undefined
  return { clipId: clip.id, joints, start, end, limb, controls, channels }
}

export function deleteKeys(): boolean {
  const ui = useUi.getState()
  const clip = activeClip()
  if (ui.timelineMode === 'curves' && ui.curveTarget) {
    const { clipId, channels } = ui.curveTarget
    if (clip?.id !== clipId || !ui.curveSelection.length) return false
    const groups = channelGroups(clip, channels)
    const next = channels.map((channel) =>
      groups
        .get(groupKey(channel))!
        .curves[channel.axis].filter(
          (key) => !hasPoint(ui.curveSelection, channelId(channel), key.frame),
        ),
    )
    const edits = channelEdits(channels, groups, next)
    if (!edits.length) return false
    ui.setPlaying(false)
    editor.run(curveEditCommand(clipId, edits, 'Delete curve keys'))
    ui.setCurveSelection([])
    return true
  }
  const contact = selectedContact(clip, ui.selectedContact)
  if (clip && contact) {
    editEffectorContact(clip.id, contact.id)
    return true
  }
  const range = ui.timelineRange
  if (!clip || range?.clipId !== clip.id) return false
  const character = findCharacter(editor.getState().doc, clip.characterId)
  if (!character) return false
  const commands = rangeKeyCommands(clip, character, range)
  if (!commands.length) return false
  ui.setPlaying(false)
  editor.run(groupCommands('Delete keys', commands))
  ui.setTimelineRange(null)
  return true
}

/** Euler-filters the authored rotation curves the graph editor shows, as one undo step. */
export function filterEulerCurves(): boolean {
  const ui = useUi.getState()
  const clip = activeClip()
  const target = ui.timelineMode === 'curves' ? ui.curveTarget : null
  if (!clip || target?.clipId !== clip.id) return false
  const edits = eulerFilterEdits(clip, target.channels)
  if (!edits.length) return false
  ui.setPlaying(false)
  editor.run(curveEditCommand(clip.id, edits, 'Euler filter'))
  return true
}

/**
 * Move or scale the keys selected in the keys timeline: the selected keys spanning `retime.from`
 * land on `retime.to`. They stay selected.
 */
export function retimeSelectedKeys(retime: KeyRetime): boolean {
  const ui = useUi.getState()
  const clip = activeClip()
  const range = ui.timelineRange
  const [c, d] = retime.to
  if ((retime.from[0] === c && retime.from[1] === d) || !clip || range?.clipId !== clip.id)
    return false
  const character = findCharacter(editor.getState().doc, clip.characterId)
  if (!character) return false
  const commands = rangeKeyCommands(clip, character, range, retime)
  if (!commands.length) return false
  ui.setPlaying(false)
  try {
    editor.run(
      groupCommands(
        retime.from[1] - retime.from[0] === d - c ? 'Move keys' : 'Scale keys',
        commands,
      ),
    )
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
    return false
  }
  // The selection now spans the retimed keys.
  ui.setTimelineRange({ ...range, anchor: c, edge: d })
  return true
}

/** Commands that delete the keys in a timeline selection, or move them by `move` frames. */
function rangeKeyCommands(
  clip: Clip,
  character: Character,
  range: NonNullable<ReturnType<typeof useUi.getState>['timelineRange']>,
  retime?: KeyRetime,
): Command[] {
  const ids = new Set(range.marquee?.rows ?? [range.rowId])
  const start = Math.min(range.anchor, range.edge)
  const end = Math.max(range.anchor, range.edge)
  const commands: Command[] = []
  const groups = new Map<
    string,
    { joint: number; property: TransformChannel; owner: string | undefined; curves: AxisCurves }
  >()
  const summary = ids.has('character')
  for (const layer of clip.layers ?? []) {
    if (!summary && !ids.has(`layer:${layer.id}`)) continue
    if (
      !layer.tracks.some((t) =>
        TRANSFORM_CHANNELS.some((c) => keyFrames(t[c]).some((f) => f >= start && f <= end)),
      )
    )
      continue
    commands.push(
      retime === undefined
        ? deleteClipKeys(
            clip.id,
            layer.tracks.map((t) => t.joint),
            start,
            end,
            { layerId: layer.id },
          )
        : retimeClipKeys(
            clip.id,
            layer.tracks.map((t) => t.joint),
            start,
            end,
            retime,
            { layerId: layer.id },
          ),
    )
  }
  const selected = editor
    .getState()
    .selection.joints.filter((ref) => ref.characterId === character.id)
    .map((ref) => ref.joint)
  for (const row of timelineRows(character, clip, { selected })) {
    // A property row of the Transform group stands for its X, Y and Z rows.
    const picked = ids.has(row.id) || (row.group !== undefined && ids.has(row.group))
    if (!picked || (summary && row.id !== 'character')) continue
    if (row.axis !== undefined && row.joint !== null && row.property) {
      if (row.owner && ids.has(`layer:${row.owner}`)) continue
      if (!row.frames.some((f) => f >= start && f <= end)) continue
      const id = JSON.stringify([row.owner, row.joint, row.property])
      const group = groups.get(id) ?? {
        joint: row.joint,
        property: row.property,
        owner: row.owner,
        curves: [
          ...axisCurves(
            keyChannel(clipForLayer(clip, row.owner), row.joint, row.property),
            row.property,
          ),
        ] as AxisCurves,
      }
      group.curves[row.axis] =
        retime === undefined
          ? group.curves[row.axis].filter((k) => k.frame < start || k.frame > end)
          : retimeCurveKeys(group.curves[row.axis], start, end, retime)
      groups.set(id, group)
      continue
    }
    const target = keyDeletion(clip, { ...range, rowId: row.id })
    if (target)
      commands.push(
        retime === undefined
          ? deleteClipKeys(clip.id, target.joints, start, end, target)
          : retimeClipKeys(clip.id, target.joints, start, end, retime, target),
      )
  }
  for (const group of groups.values()) {
    commands.push(
      setAxisCurves(
        clip.id,
        group.joint,
        group.property,
        group.curves,
        retime === undefined ? 'Delete axis keys' : 'Retime axis keys',
        group.owner,
      ),
    )
  }
  return commands
}

/** Delete the selected objects, and the primitives whose joint is selected. */
export function deleteObjects(): boolean {
  const { doc, selection } = editor.getState()
  const ids = new Set(selection.objects)
  for (const ref of selection.joints) {
    const character = findCharacter(doc, ref.characterId)
    if (character && primitiveShape(character.source.uri)) ids.add(character.id)
  }
  if (!ids.size) return false
  useUi.getState().setPlaying(false)
  editor.run(groupCommands('Delete objects', Array.from(ids, removeCharacter)))
  return true
}

export function beginTransform(joint: JointRef) {
  const ui = useUi.getState()
  ui.setPlaying(false)
  if (parentSpanAt(sceneClip(editor.getState(), joint.characterId), keyFrame())) {
    ui.setError('The prop rides on a joint here. Unparent it to move it on its own.')
    return { preview() {}, finish() {} }
  }
  let draft: TransformDraft = { joint, frame: keyFrame(), key: null }
  ui.setTransformDraft(draft)
  debugLog('transform start', { joint: joint.joint, control: joint.control, frame: draft.frame })
  return {
    preview(key: PoseKey | null) {
      if (useUi.getState().transformDraft !== draft) return
      draft = { ...draft, key }
      ui.setTransformDraft(draft)
    },
    finish(commit: boolean, forceKey = false, field?: { axis: CurveAxis; value: number }) {
      const current = useUi.getState()
      if (current.transformDraft !== draft) {
        debugLog('transform lost', { reason: 'draft replaced or cleared before release', commit })
        return
      }
      current.setTransformDraft(null)
      const key = draft.key
      debugLog('transform end', { commit, channel: key?.channel, autoKey: current.autoKey })
      if (!commit || !key) return
      const clip = activeClip()
      const character = findCharacter(editor.getState().doc, joint.characterId)
      const layer = editingLayer(clip)
      // An additive or weighted layer keys the whole property through runKey, which works out
      // the values that show the edit.
      if (
        field &&
        layer &&
        keysAsShown(layer) &&
        !layer.muted &&
        !layersAbove(clip!, layer).length &&
        clip?.characterId === joint.characterId &&
        (forceKey || keysEdit(joint.characterId, joint.joint, key)) &&
        key.channel !== 'control' &&
        key.channel !== 'ikTarget'
      ) {
        const channel = layer.tracks.find((track) => track.joint === joint.joint)?.[key.channel]
        if (!channel || channel.curves) {
          const curves: AxisCurves = [...axisCurves(channel, key.channel)]
          const keys = curves[field.axis]
          const previous = keys.findLast((k) => k.frame <= draft.frame)
          const entry =
            previous?.frame === draft.frame
              ? { ...previous, value: field.value }
              : {
                  frame: draft.frame,
                  value: field.value,
                  interpolation: previous?.interpolation ?? ('linear' as const),
                }
          curves[field.axis] = [...keys.filter((k) => k.frame !== draft.frame), entry].toSorted(
            (a, b) => a.frame - b.frame,
          )
          const staged = current.unkeyedTransforms.filter(
            (edit) =>
              edit.joint.characterId !== joint.characterId ||
              edit.joint.joint !== joint.joint ||
              !sameChannel(edit.key, key),
          )
          editor.run(
            setAxisCurves(
              clip.id,
              joint.joint,
              key.channel,
              curves,
              character && describeEdit(character, joint, key.channel, draft.frame),
              layer.id,
            ),
          )
          // Writing the curve rebuilds the clip, which drops staged edits; keep the others.
          if (staged.length) useUi.getState().setUnkeyedTransforms(staged)
          return
        }
      }
      if (key.channel === 'control' && character && bakesToFk(clip, key.control)) {
        // A hand, foot or pole drag lands in the same FK keys as the rings.
        const staged = current.unkeyedTransforms
          .filter((edit) => edit.joint.characterId === character.id)
          .map((edit) => ({ joint: edit.joint.joint, key: edit.key }))
        const sameClip = clip?.characterId === character.id ? clip : undefined
        const { keys, controlKeys } = bakeLimbDrag(character, sameClip, draft.frame, staged, {
          joint: joint.joint,
          key,
        })
        debugLog('bake', {
          joints: keys.map(({ joint: index }) => index),
          controls: controlKeys.length,
        })
        if (!keys.length && !controlKeys.length) return
        const label = `Pose ${controlLabel(character.rig, key.control).toLowerCase()} at frame ${draft.frame}`
        if (forceKey) runKey(character.id, draft.frame, keys, controlKeys, label)
        else {
          const hips = character.rig && controlKeys.length ? controlJoint(character.rig) : -1
          const ref = { characterId: character.id, joint: hips }
          commitEdits(character.id, draft.frame, keys, controlKeys, label, ref, true)
        }
        return
      }
      if (forceKey || keysEdit(joint.characterId, joint.joint, key)) {
        runKey(
          joint.characterId,
          draft.frame,
          key.channel === 'ikTarget' || key.channel === 'control'
            ? { joint: joint.joint, key }
            : [{ joint: joint.joint, key }],
          [],
          character && describeEdit(character, joint, key.channel, draft.frame),
        )
        return
      }
      if (
        character &&
        isCamera(character) &&
        key.channel !== 'control' &&
        key.channel !== 'ikTarget'
      ) {
        // Keys in a lower layer would hide a new rest: key the edit into the current layer.
        if (cameraAnimates(sceneClip(editor.getState(), character.id), key.channel)) {
          runKey(
            character.id,
            draft.frame,
            [{ joint: joint.joint, key }],
            [],
            describeEdit(character, joint, key.channel, draft.frame),
          )
        } else restCamera(character, [{ joint: joint.joint, key }])
        return
      }
      stageTransforms([{ joint, key }])
    },
  }
}

/**
 * Put a camera where the view moved it. Animated, it keys both channels on its own take at the
 * playhead; otherwise the move becomes where it rests, so it stays put on every frame.
 */
export function moveCamera(
  characterId: string,
  translation: Vec3,
  rotation: Quat,
  frame = keyFrame(),
): void {
  const state = editor.getState()
  const character = findCharacter(state.doc, characterId)
  if (!character || !isCamera(character)) return
  useUi.getState().setPlaying(false)
  const keys: JointKey[] = [
    { joint: 0, key: { channel: 'translations', value: translation } },
    { joint: 0, key: { channel: 'rotations', value: rotation } },
  ]
  const clip = sceneClip(state, characterId)
  const animated =
    useUi.getState().autoKey || keys.some(({ key }) => cameraAnimates(clip, key.channel))
  if (!animated) {
    restCamera(character, keys)
    return
  }
  const layerId = clip && editingLayer(clip)?.id
  editor.run(
    setTransformKeys(
      clip ?? blankClip(characterId),
      frame,
      clip ? layerKeys(clip, layerId, frame, keys, true) : keys,
      [],
      `Move ${character.name} at frame ${frame}`,
      layerId,
    ),
  )
}

/** Whether any layer that plays keys this channel of a camera, so its rest would be hidden. */
function cameraAnimates(clip: Clip | undefined, channel: TransformChannel): boolean {
  return Boolean(
    clip &&
    evaluatedTracks(clip).some((track) => track.joint === 0 && channelHasKeys(track[channel])),
  )
}

/** A camera has no pose to fall back on: a move it doesn't key becomes where it rests. */
function restCamera(character: Character, edits: readonly JointKey[]): void {
  const joint = character.skeleton.joints[0]
  if (!joint) return
  const rest = { ...joint.rest }
  for (const { key } of edits) {
    if (key.channel === 'translations') rest.translation = key.value
    else if (key.channel === 'rotations') rest.rotation = key.value
    else rest.scale = key.value
  }
  editor.run(setJointRest(character.id, 0, rest, `Move ${character.name}`))
}
