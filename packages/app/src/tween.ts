import {
  CONTROL_LABELS,
  CURVE_AXES,
  controlJoint,
  controlKind,
  propertyControl,
  isBuiltinControl,
  isEffector,
  curveTweenBias,
  findCharacter,
  groupCommands,
  setTransformKeys,
  tweenCurveKeys,
  tweenSampledValue,
  type Character,
  type Clip,
  type Command,
  type BuiltinControlId,
  type ControlKey,
  type EditorState,
  type Quat,
  type SampledKeyChannel,
  type TransformChannel,
  type Vec3,
} from '@dilemma/core'
import { activeClip, limbJoints } from './animation.ts'
import { bakesToFk } from './bake.ts'
import {
  channelGroups,
  channelId,
  controlChannels,
  curveEditCommand,
  groupKey,
  jointChannels,
  rowChannels,
  uniqueChannels,
  type ChannelEdit,
  type CurveChannel,
} from './components/curve-channels.ts'
import { PROPERTY_LABELS, timelineRows, type TimelineRowId } from './components/timeline-tracks.ts'
import { editor, selectedSinceRow } from './editor.ts'
import { editingLayer, useUi } from './ui-store.ts'

type UiState = ReturnType<typeof useUi.getState>

/** What Tween keys at the playhead: the axes and control channels with a key on both sides. */
export interface TweenTarget {
  clip: Clip
  character: Character
  frame: number
  /** Where the target was picked: the graph, the timeline rows, or the outliner and viewport. */
  source: 'curves' | 'timeline' | 'selection'
  name: string
  channels: readonly CurveChannel[]
  controls: readonly BuiltinControlId[]
  /** Where a key already at the playhead sits between its neighbours, from 0 to 1. */
  bias: number | undefined
}

function controlStride(control: BuiltinControlId): 3 | 4 {
  return controlKind(control) === 'rotation' ? 4 : 3
}

/** The object row stands for the whole object, so it defers to the selection. */
function propertyRow(id: TimelineRowId): boolean {
  return id !== 'character' && id !== 'preview'
}

/** Timeline rows picked as tween targets: a marquee's rows, or the active row. */
function pickedRows(clip: Clip, ui: UiState): { ids: TimelineRowId[]; marquee: boolean } {
  const range = ui.timelineRange
  if (range?.clipId === clip.id && range.marquee)
    return { ids: range.marquee.rows.filter(propertyRow), marquee: true }
  const row = ui.activeTimelineRow
  const ids = row?.clipId === clip.id && propertyRow(row.rowId) ? [row.rowId] : []
  return { ids, marquee: false }
}

/** What the playhead tools work on, before each keeps the channels it can key. */
export interface PickedChannels {
  clip: Clip
  character: Character
  frame: number
  /** Where the target was picked: the graph, the timeline rows, or the outliner and viewport. */
  source: 'curves' | 'timeline' | 'selection'
  channels: CurveChannel[]
  controls: BuiltinControlId[]
}

/**
 * The channels picked at the playhead. The graph's picked curves come first, then the property,
 * joint, layer or control rows picked in the timeline, then the joints and controls selected in
 * the outliner or viewport.
 */
export function pickChannels(
  state: EditorState = editor.getState(),
  ui: UiState = useUi.getState(),
): PickedChannels | undefined {
  const { doc, selection, playhead } = state
  const clip = doc.clips.find(({ id }) => id === playhead.clipId)
  const character = clip && findCharacter(doc, clip.characterId)
  if (!clip || !character || ui.rigSetup) return undefined
  const frame = playhead.frame
  const layerId = editingLayer(clip, ui.selectedLayer)?.id
  const refs = selection.joints.filter(({ characterId }) => characterId === character.id)
  const selected = refs.map(({ joint }) => joint)
  const rotations = (joint: number): CurveChannel[] =>
    CURVE_AXES.map((axis) => ({ layerId, joint, property: 'rotations', axis }))

  let channels: CurveChannel[] = []
  let controls: BuiltinControlId[] = []
  let source: PickedChannels['source'] | undefined
  if (ui.timelineMode === 'curves' && ui.curveTarget?.clipId === clip.id) {
    const picked = new Set(ui.curveSelection.map(({ curve }) => curve))
    channels = ui.curveTarget.channels.filter(
      (channel) => !picked.size || picked.has(channelId(channel)),
    )
    source = 'curves'
  } else {
    const { ids, marquee } = pickedRows(clip, ui)
    if (ids.length) {
      const rows = timelineRows(character, clip, {
        selected,
        animatedOnly: ui.animatedPropertiesOnly,
      })
      for (const id of ids) {
        const row = rows.find((entry) => entry.id === id)
        if (!row || row.contacts) continue
        // A row stops leading once the viewport or outliner selects some other joint. Picking a
        // key on another joint's row leaves the selection alone, so that row still leads.
        if (
          !marquee &&
          row.joint !== null &&
          !row.layer &&
          !selected.includes(row.joint) &&
          selectedSinceRow(selection)
        )
          continue
        // Only built-in controls have channels; chain rings key joint rotations, listed as joints.
        if (row.control && isBuiltinControl(row.control)) controls.push(row.control)
        else channels.push(...rowChannels(row, rows, clip, layerId))
      }
      if (channels.length || controls.length) source = 'timeline'
    }
  }
  if (!source) {
    source = 'selection'
    for (const { joint, control } of refs) {
      if (!control) {
        channels.push(...jointChannels(clip, joint, layerId))
        continue
      }
      const kind = controlKind(control)
      // FK rings, and IK handles baked to FK, key the rotations of the joints they drive.
      if (kind === 'fk') channels.push(...rotations(joint))
      else if ((kind === 'target' || kind === 'bend') && bakesToFk(clip, control))
        for (const limbJoint of limbJoints(character, control))
          channels.push(...rotations(limbJoint))
      else if (isBuiltinControl(control)) {
        controls.push(control)
        if (kind === 'translation' || isEffector(control)) channels.push(...rotations(joint))
      }
    }
  }

  return { clip, character, frame, source, channels, controls }
}

/** Only channels with a key before and after the playhead count. */
export function tweenTarget(
  state: EditorState = editor.getState(),
  ui: UiState = useUi.getState(),
): TweenTarget | undefined {
  const picked = pickChannels(state, ui)
  if (!picked) return undefined
  const { clip, character, frame, source } = picked
  let { channels, controls } = picked
  // Controls keyed as curves tween on their axes, like any other curve.
  const curved = (control: BuiltinControlId) => Boolean(clip.controls?.[control]?.curves)
  for (const control of controls.filter(curved)) {
    const joint = controlJoint(character.skeleton, character.rig, control)
    if (joint !== undefined) channels.push(...controlChannels(control, joint))
  }
  controls = controls.filter((control) => !curved(control))
  const groups = channelGroups(clip, channels)
  channels = uniqueChannels(channels).filter((channel) =>
    tweenCurveKeys(groups.get(groupKey(channel))!.curves[channel.axis], frame, 0.5),
  )
  controls = [...new Set(controls)].filter((control) => {
    const channel = clip.controls?.[control]
    return (
      channel && !channel.curves && tweenSampledValue(channel, controlStride(control), frame, 0.5)
    )
  })
  if (!channels.length && !controls.length) return undefined
  const bias = channels
    .map((channel) => curveTweenBias(groups.get(groupKey(channel))!.curves[channel.axis], frame))
    .find((value) => value !== undefined)
  return {
    clip,
    character,
    frame,
    source,
    name: channelsName(character, channels, controls),
    channels,
    controls,
    bias,
  }
}

export function channelsName(
  character: Character,
  channels: readonly CurveChannel[],
  controls: readonly BuiltinControlId[],
): string {
  const properties = new Set(channels.map(groupKey))
  const joints = new Set(channels.map(({ joint }) => joint))
  const jointName = (joint: number) =>
    character.skeleton.joints.length === 1
      ? character.name
      : (character.skeleton.joints[joint]?.name ?? character.name)
  if (!channels.length && controls.length === 1) return CONTROL_LABELS[controls[0]!]
  if (!controls.length && properties.size === 1) {
    const { joint, property, axis } = channels[0]!
    const control = propertyControl(property)
    if (control) return CONTROL_LABELS[control] + (channels.length === 1 ? ` ${'XYZ'[axis]}` : '')
    const word =
      property === 'ikTarget'
        ? 'IK target'
        : PROPERTY_LABELS[property as TransformChannel].toLowerCase()
    const axes = channels.length === 1 ? ` ${'XYZ'[axis]}` : ''
    return `${jointName(joint)} ${word}${axes}`
  }
  if (!controls.length && joints.size === 1) return jointName(channels[0]!.joint)
  const count = properties.size + controls.length
  return `${count} properties`
}

/** Keys every channel of the target `bias` of the way from its previous key to its next. */
export function tweenCommand(target: TweenTarget, bias: number): Command {
  const { clip, frame } = target
  const label = `Tween ${target.name} at frame ${frame}`
  const groups = channelGroups(clip, target.channels)
  const edits = new Map<string, ChannelEdit>()
  for (const channel of target.channels) {
    const key = groupKey(channel)
    const group = groups.get(key)!
    const edit = edits.get(key) ?? {
      layerId: group.layerId,
      joint: group.joint,
      property: group.property,
      curves: [...group.curves],
    }
    edit.curves[channel.axis] = tweenCurveKeys(group.curves[channel.axis], frame, bias)!
    edits.set(key, edit)
  }
  const controlKeys = target.controls.map((control): ControlKey => ({
    channel: 'control',
    control,
    value: tweenSampledValue(
      clip.controls![control] as SampledKeyChannel,
      controlStride(control),
      frame,
      bias,
    ) as Vec3 | Quat,
  }))
  const commands: Command[] = []
  if (edits.size) commands.push(curveEditCommand(clip.id, [...edits.values()], label))
  if (controlKeys.length) commands.push(setTransformKeys(clip.id, frame, [], controlKeys, label))
  return commands.length === 1 ? commands[0]! : groupCommands(label, commands)
}

type StagedEdit = UiState['unkeyedTransforms'][number]

/** The channels a live slider rewrites at one frame. */
export type LiveTarget = Pick<TweenTarget, 'clip' | 'character' | 'frame' | 'channels' | 'controls'>

/** Whether the slider keys the channel a staged pose edit is on, which makes the edit moot. */
function keys(target: LiveTarget, { joint, key }: StagedEdit): boolean {
  if (joint.characterId !== target.character.id) return false
  if (key.channel === 'control')
    return (
      target.controls.includes(key.control) ||
      target.channels.some((channel) => channel.property === key.control)
    )
  return target.channels.some(
    (channel) => channel.joint === joint.joint && channel.property === key.channel,
  )
}

/**
 * A slider that rewrites the keys at the playhead while it drags. Calls during one drag replace
 * each other, so the drag lands as one undo step and the viewport, timeline and graph follow it
 * live. Each call undoes the last preview, then puts back the staged pose edits on other
 * channels, which rewriting the clip would drop.
 */
export function liveSlider<T extends LiveTarget>(
  resolve: () => T | undefined,
  build: (target: T, amount: number) => Command,
) {
  let session: { target: T; step: number; staged: readonly StagedEdit[] } | null = null
  return {
    preview(amount: number): boolean {
      const ui = useUi.getState()
      if (ui.rigSetup || ui.transformDraft) return false
      const { history, playhead } = editor.getState()
      const live =
        session &&
        history.current === session.step &&
        playhead.clipId === session.target.clip.id &&
        playhead.frame === session.target.frame
      const staged = live ? session!.staged : ui.unkeyedTransforms
      if (live) editor.undo()
      const target = live ? session!.target : resolve()
      if (!target || activeClip()?.id !== target.clip.id) {
        session = null
        return false
      }
      const kept = staged.filter((edit) => !keys(target, edit))
      ui.setPlaying(false)
      try {
        editor.run(build(target, amount))
      } catch (error) {
        session = null
        ui.setError(error instanceof Error ? error.message : String(error))
        return false
      }
      if (kept.length) useUi.getState().setUnkeyedTransforms(kept)
      session = { target, step: editor.getState().history.current, staged }
      return true
    },
    /** Takes the drag's preview back, leaving the clip and staged edits as the drag found them. */
    cancel(): void {
      if (session && editor.getState().history.current === session.step) {
        editor.undo()
        editor.discardRedo()
        useUi.getState().setUnkeyedTransforms(session.staged)
      }
      session = null
    },
    /** Ends the drag, so the next change is its own undo step. */
    end(): void {
      session = null
    },
  }
}

const tween = liveSlider(() => tweenTarget(), tweenCommand)

/** Tween the target to `bias`, live while the dial drags. */
export function previewTween(bias: number): boolean {
  return tween.preview(bias)
}

/** Ends the drag, so the next change is its own undo step. */
export function endTween(): void {
  tween.end()
}
