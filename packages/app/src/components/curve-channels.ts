import {
  channelControl,
  propertyControl,
  rotationProperty,
  clipForLayer,
  CURVE_AXES,
  curveValue,
  eulerFilter,
  rotationAxes,
  groupCommands,
  IDENTITY_TRANSFORM,
  isAdditiveLayer,
  keyChannel,
  setAxisCurves,
  TRANSFORM_CHANNELS,
  type AxisCurves,
  type Clip,
  type Command,
  type CurveAxis,
  type ControlId,
  type CurveKey,
  type KeyChannel,
  type KeyProperty,
  type Transform,
} from '@dilemma/core'
import { sharedAxisCurves } from './axis-curves.ts'
import type { TimelineRow } from './timeline-tracks.ts'

/** One axis of one property, on one joint, in one layer. The graph draws one curve per channel. */
export interface CurveChannel {
  layerId: string | undefined
  joint: number
  property: KeyProperty
  axis: CurveAxis
}

/** A key on a drawn curve. `curve` is the channel id. */
export interface CurvePoint {
  curve: string
  frame: number
}

/** The keyed property a group of channels shares, with its current curves. */
export interface ChannelGroup {
  layerId: string | undefined
  joint: number
  property: KeyProperty
  channel: KeyChannel | undefined
  curves: AxisCurves
}

export interface ChannelEdit {
  layerId: string | undefined
  joint: number
  property: KeyProperty
  curves: AxisCurves
}

export const AXIS_COLORS = ['#ee8290', '#65bd8e', '#829ef3'] as const
const MIXED_COLORS = [
  '#e7b453',
  '#c48cf2',
  '#5cc9d2',
  '#ee8290',
  '#9fd16a',
  '#829ef3',
  '#f19763',
  '#65bd8e',
] as const

/** Matches the payload of the timeline's `axis:` row ids. */
export function channelId({ layerId, joint, property, axis }: CurveChannel): string {
  return JSON.stringify([layerId ?? null, joint, property, axis])
}

export function groupKey({ layerId, joint, property }: Omit<CurveChannel, 'axis'>): string {
  return JSON.stringify([layerId ?? null, joint, property])
}

export function hasPoint(points: readonly CurvePoint[], curve: string, frame: number): boolean {
  return points.some((point) => point.curve === curve && point.frame === frame)
}

function layerExists(clip: Clip, layerId: string | undefined): boolean {
  return !layerId || Boolean(clip.layers?.some((layer) => layer.id === layerId))
}

/** Every keyed axis of a joint, in the given layer. */
export function jointChannels(clip: Clip, joint: number, layerId: string | undefined) {
  if (!layerExists(clip, layerId)) return []
  const source = clipForLayer(clip, layerId)
  const properties: KeyProperty[] = [...TRANSFORM_CHANNELS]
  if (clip.limb?.tip === joint) properties.push('ikTarget')
  return properties.flatMap((property) => {
    const curves = sharedAxisCurves(keyChannel(source, joint, property), property)
    return CURVE_AXES.filter((axis) => curves[axis].length).map((axis): CurveChannel => ({
      layerId,
      joint,
      property,
      axis,
    }))
  })
}

/** The curves a timeline row stands for: an axis row is one curve, a layer or joint row all of its keyed axes. */
export function rowChannels(
  row: TimelineRow,
  rows: readonly TimelineRow[],
  clip: Clip,
  layerId: string | undefined,
): CurveChannel[] {
  if (row.axis !== undefined && row.property && row.joint !== null) {
    return [{ layerId: row.owner, joint: row.joint, property: row.property, axis: row.axis }]
  }
  if (row.id.startsWith('transform:') && row.property && row.joint !== null) {
    const { property, joint } = row
    return CURVE_AXES.map((axis) => ({ layerId: row.owner, joint, property, axis }))
  }
  if (row.layer) {
    const id = row.layer.id
    return rows
      .filter((child) => child.owner === id && child.axis !== undefined && child.frames.length)
      .flatMap((child) => rowChannels(child, rows, clip, layerId))
  }
  if (row.id === 'ik' && row.joint !== null) {
    return CURVE_AXES.map((axis) => ({ layerId, joint: row.joint!, property: 'ikTarget', axis }))
  }
  if (row.id.startsWith('control:') && row.control && row.joint !== null)
    return controlChannels(row.control, row.joint)
  if (row.id.startsWith('joint:') && row.joint !== null)
    return jointChannels(clip, row.joint, layerId)
  return []
}

/** A control's X, Y and Z curves. Control keys live on the clip, outside its layers. */
export function controlChannels(id: ControlId, joint: number): CurveChannel[] {
  const property = channelControl(id)
  return property ? CURVE_AXES.map((axis) => ({ layerId: undefined, joint, property, axis })) : []
}

export function uniqueChannels(channels: readonly CurveChannel[]): CurveChannel[] {
  const seen = new Set<string>()
  return channels.filter((channel) => {
    const id = channelId(channel)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

/** Axis colors while the graph shows one property, a distinct color per curve once it mixes properties. */
export function channelColors(channels: readonly CurveChannel[]): string[] {
  const mixed = new Set(channels.map(groupKey)).size > 1
  return channels.map((channel, index) =>
    mixed ? MIXED_COLORS[index % MIXED_COLORS.length]! : AXIS_COLORS[channel.axis],
  )
}

export function channelGroups(clip: Clip, channels: readonly CurveChannel[]) {
  const groups = new Map<string, ChannelGroup>()
  for (const { layerId, joint, property } of channels) {
    const key = groupKey({ layerId, joint, property })
    if (groups.has(key)) continue
    const channel = layerExists(clip, layerId)
      ? keyChannel(clipForLayer(clip, layerId), joint, property)
      : undefined
    groups.set(key, {
      layerId,
      joint,
      property,
      channel,
      curves: sharedAxisCurves(channel, property),
    })
  }
  return groups
}

/** The properties whose keys differ from `next`, which holds one key list per channel. */
export function channelEdits(
  channels: readonly CurveChannel[],
  groups: ReadonlyMap<string, ChannelGroup>,
  next: readonly (readonly CurveKey[])[],
): ChannelEdit[] {
  const edits = new Map<string, ChannelEdit>()
  channels.forEach((channel, index) => {
    const key = groupKey(channel)
    const group = groups.get(key)
    const keys = next[index]
    if (!group || !keys || JSON.stringify(keys) === JSON.stringify(group.curves[channel.axis]))
      return
    const edit = edits.get(key) ?? {
      layerId: group.layerId,
      joint: group.joint,
      property: group.property,
      curves: [...group.curves] as AxisCurves,
    }
    edit.curves[channel.axis] = [...keys]
    edits.set(key, edit)
  })
  return [...edits.values()]
}

/** The value a channel's own curve holds at `frame`, or its rest value when it has no keys. */
export function channelValue(
  clip: Clip,
  rest: Transform,
  channel: CurveChannel,
  frame: number,
  draft: readonly ChannelEdit[] = [],
): number {
  const { property, axis } = channel
  const key = groupKey(channel)
  const edited = draft.find((edit) => groupKey(edit) === key)
  const keys = edited ? edited.curves[axis] : channelGroups(clip, [channel]).get(key)!.curves[axis]
  const control = propertyControl(property)
  const unkeyed = isAdditiveLayer(clip, channel.layerId) ? IDENTITY_TRANSFORM : rest
  const fallback = rotationProperty(property)
    ? rotationAxes(unkeyed.rotation)[axis]
    : property === 'scales'
      ? unkeyed.scale[axis]
      : property === 'translations' || control === 'spine/hips'
        ? unkeyed.translation[axis]
        : 0
  return curveValue(keys, frame) ?? fallback
}

export function formatChannelValue(property: KeyProperty, value: number): string {
  if (rotationProperty(property)) return `${value.toFixed(1)}°`
  if (property === 'scales') return value.toFixed(2)
  return `${value.toFixed(2)} m`
}

/** Sampled rotations slerp as quaternions and never flip, so only authored curves are filtered. */
function authoredRotations(clip: Clip, channels: readonly CurveChannel[]): ChannelGroup[] {
  return [...channelGroups(clip, channels).values()].filter(
    ({ property, channel }) => property === 'rotations' && channel?.curves,
  )
}

export function canEulerFilter(clip: Clip, channels: readonly CurveChannel[]): boolean {
  return authoredRotations(clip, channels).length > 0
}

/** The rotation curves among `channels` that the Euler filter changes. */
export function eulerFilterEdits(clip: Clip, channels: readonly CurveChannel[]): ChannelEdit[] {
  return authoredRotations(clip, channels).flatMap(({ layerId, joint, property, curves }) => {
    const filtered = eulerFilter(curves)
    return JSON.stringify(filtered) === JSON.stringify(curves)
      ? []
      : [{ layerId, joint, property, curves: filtered }]
  })
}

/** One undo step for edits that may span several properties and layers. */
export function curveEditCommand(
  clipId: string,
  edits: readonly ChannelEdit[],
  label?: string,
): Command {
  const commands = edits.map(({ joint, property, curves, layerId }) =>
    setAxisCurves(clipId, joint, property, curves, label, layerId),
  )
  return commands.length === 1 ? commands[0]! : groupCommands(label ?? 'Edit curves', commands)
}
