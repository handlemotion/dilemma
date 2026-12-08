import { accentCurveKeys, controlJoint, type Command } from '@dilemma/core'
import {
  channelGroups,
  controlChannels,
  curveEditCommand,
  groupKey,
  uniqueChannels,
  type ChannelEdit,
  type CurveChannel,
} from './components/curve-channels.ts'
import { editor } from './editor.ts'
import { channelsName, liveSlider, pickChannels, type LiveTarget } from './tween.ts'
import { useUi } from './ui-store.ts'

type UiState = ReturnType<typeof useUi.getState>

/** What Overshoot and Anticipate key at the playhead: the picked axes with a move to accent. */
export interface AccentTarget extends LiveTarget {
  name: string
  source: 'curves' | 'timeline' | 'selection'
  /** Some axis has a move into the key before the playhead to carry on past. */
  overshoot: boolean
  /** Some axis has a move out of the key after the playhead to pull back from. */
  anticipate: boolean
  /** Settle keys stay inside the scene. */
  start: number
  end: number
}

/**
 * The accent target at the playhead, picked the way Tween picks. Controls always accent on
 * their curves, so a sampled control becomes curves the first time it is accented.
 */
export function accentTarget(
  state = editor.getState(),
  ui: UiState = useUi.getState(),
): AccentTarget | undefined {
  const picked = pickChannels(state, ui)
  if (!picked) return undefined
  const { clip, character, frame, source } = picked
  const channels: CurveChannel[] = [...picked.channels]
  for (const control of picked.controls) {
    const joint = controlJoint(character.skeleton, character.rig, control)
    if (joint !== undefined) channels.push(...controlChannels(control, joint))
  }
  const { start, end } = state.doc.sceneTiming
  const groups = channelGroups(clip, channels)
  const accents = (channel: CurveChannel, amount: number) =>
    Boolean(
      accentCurveKeys(
        groups.get(groupKey(channel))!.curves[channel.axis],
        frame,
        amount,
        start,
        end,
      ),
    )
  const unique = uniqueChannels(channels)
  const overshoot = unique.some((channel) => accents(channel, 0.5))
  const anticipate = unique.some((channel) => accents(channel, -0.5))
  const kept = unique.filter((channel) => accents(channel, 0.5) || accents(channel, -0.5))
  if (!kept.length) return undefined
  return {
    clip,
    character,
    frame,
    source,
    name: channelsName(character, kept, []),
    channels: kept,
    controls: [],
    overshoot,
    anticipate,
    start,
    end,
  }
}

/** Keys every axis of the target past its move by `amount`: above 0 overshoots, below anticipates. */
export function accentCommand(target: AccentTarget, amount: number): Command {
  const { clip, frame, start, end } = target
  const word = amount < 0 ? 'Anticipate' : 'Overshoot'
  const label = `${word} ${target.name} at frame ${frame}`
  const groups = channelGroups(clip, target.channels)
  const edits = new Map<string, ChannelEdit>()
  for (const channel of target.channels) {
    const key = groupKey(channel)
    const group = groups.get(key)!
    const accented = accentCurveKeys(group.curves[channel.axis], frame, amount, start, end)
    if (!accented) continue
    const edit = edits.get(key) ?? {
      layerId: group.layerId,
      joint: group.joint,
      property: group.property,
      curves: [...group.curves],
    }
    edit.curves[channel.axis] = accented
    edits.set(key, edit)
  }
  if (!edits.size) throw new Error(`Nothing to ${word.toLowerCase()} at frame ${frame}.`)
  return curveEditCommand(clip.id, [...edits.values()], label)
}

const accent = liveSlider(() => accentTarget(), accentCommand)

/** Accent the target by `amount` of its move, live while the dial drags. */
export function previewAccent(amount: number): boolean {
  return accent.preview(amount)
}

/** Back to no accent mid-drag: the drag's preview comes off. */
export function cancelAccent(): void {
  accent.cancel()
}

export function endAccent(): void {
  accent.end()
}
