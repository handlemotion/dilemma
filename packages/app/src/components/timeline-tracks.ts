import {
  primitiveShape,
  CURVE_AXES,
  rotationAxes,
  type CurveAxis,
  evaluatedTracks,
  type TransformChannel,
  controlLabel,
  rigControls,
  rigEffectors,
  controlJoint,
  controlKeyFrames,
  handEffector,
  type Contact,
  type Effector,
  type ParentSpan,
  keyFrames,
  TRANSFORM_CHANNELS,
  type ControlId,
  type Character,
  type Clip,
  type JointRef,
  type JointTrack,
  type TransformLayer,
  type Transform,
  type Vec3,
  type Quat,
} from '@dilemma/core'
import { sharedAxisCurves } from './axis-curves.ts'

/** Track rows match the header and the bar above the timeline, so every row lines up at 36 px. */
export const TIMELINE_HEADER_HEIGHT = 36
export const TRACK_HEIGHT = TIMELINE_HEADER_HEIGHT
export const MIN_KEY_TIMELINE_HEIGHT = TIMELINE_HEADER_HEIGHT + TRACK_HEIGHT + 1
export const DEFAULT_TIMELINE_HEIGHT = MIN_KEY_TIMELINE_HEIGHT + 6 * TRACK_HEIGHT

export type TimelineRowId =
  | `layer:${string}`
  | `axis:${string}`
  | `transform:${string}`
  | `property:${TransformChannel}`
  | 'preview'
  | 'character'
  | 'ik'
  | 'rides'
  | `contact:${Effector}`
  | `joint:${string}`
  | `control:${ControlId}`

export interface TimelineRow {
  id: TimelineRowId
  name: string
  joint: number | null
  layer?: Pick<TransformLayer, 'id' | 'muted' | 'mode' | 'weight'>
  owner?: string
  /** The property row an axis row sits under in the Transform group. */
  group?: TimelineRowId
  axis?: CurveAxis
  color?: string
  open?: boolean
  property?: TransformChannel
  control?: ControlId
  depth: number
  frames: readonly number[]
  contacts?: Contact[]
  /** A prop's parent spans, with the name of the joint each rides on. */
  rides?: { span: ParentSpan; joint: string }[]
  /** Set on the rows of another selected object, which the timeline lists without editing. */
  objectId?: string
}

export const PREVIEW_ROW: TimelineRow = {
  id: 'preview',
  name: '',
  joint: null,
  depth: 0,
  frames: [],
}

export const PROPERTY_LABELS: Record<TransformChannel, string> = {
  translations: 'Position',
  rotations: 'Rotation',
  scales: 'Scale',
}

export interface TimelineRowOptions {
  /** Joints whose Transform group shows when the clip has layers: the selection. */
  selected?: readonly number[]
  /** List only properties with keys, as before the Transform group showed. */
  animatedOnly?: boolean
  /** The scene's objects, to name the joints a prop rides on. */
  characters?: readonly Character[]
}

/**
 * The rows for one object. A primitive, and each selected joint when the clip has layers,
 * always lists Position, Rotation and Scale, keyed or not. Each property row is followed by
 * its X, Y and Z rows, which carry `group` so the timeline can fold them away.
 */
export function timelineRows(
  character: Character,
  clip: Clip,
  { selected = [], animatedOnly = false, characters = [] }: TimelineRowOptions = {},
): TimelineRow[] {
  const joints = character.skeleton.joints
  const summary = new Set<number>()
  const framesByJoint = new Map<number, Set<number>>()
  for (const track of clip.tracks) {
    if (!joints[track.joint]) continue
    const frames = framesByJoint.get(track.joint) ?? new Set<number>()
    framesByJoint.set(track.joint, frames)
    for (const channel of TRANSFORM_CHANNELS) {
      for (const frame of keyFrames(track[channel])) {
        if (frame < clip.start || frame > clip.end) continue
        summary.add(frame)
        frames.add(frame)
      }
    }
  }

  const limb = clip.limb
  const tip = limb && joints[limb.tip]
  const targetFrames = keyFrames(limb?.targets)
  for (const frame of targetFrames) summary.add(frame)
  const controls = rigControls(character.rig).flatMap((id): TimelineRow[] => {
    const frames = controlKeyFrames(clip, id)
    if (!frames.length) return []
    for (const frame of frames) summary.add(frame)
    return [
      {
        id: `control:${id}`,
        name: controlLabel(character.rig, id),
        control: id,
        depth: 1,
        frames,
        joint: controlJoint(character.skeleton, character.rig, id) ?? null,
      },
    ]
  })
  const contacts = rigEffectors(character.rig).flatMap((effector): TimelineRow[] => {
    const entries = clip.contacts?.filter((contact) => contact.effector === effector)
    if (!entries?.length) return []
    return [
      {
        id: `contact:${effector}`,
        name: `${controlLabel(character.rig, effector)} ${handEffector(character.rig, effector) ? 'grips' : 'plants'}`,
        control: effector,
        joint: controlJoint(character.skeleton, character.rig, effector) ?? null,
        depth: 1,
        frames: [],
        contacts: entries,
      },
    ]
  })
  const rides: TimelineRow[] = clip.parents?.length
    ? [
        {
          id: 'rides',
          name: 'Rides on',
          joint: null,
          depth: 1,
          frames: [],
          rides: clip.parents.map((span) => ({
            span,
            joint:
              characters.find(({ id }) => id === span.characterId)?.skeleton.joints[span.joint]
                ?.name ?? 'Joint',
          })),
        },
      ]
    : []
  const rows: TimelineRow[] = [
    { id: 'character', name: character.name, joint: null, depth: 0, frames: sortedFrames(summary) },
    ...rides,
    ...contacts,
    ...controls,
  ]
  if (limb && tip) {
    rows.push({
      id: 'ik',
      name: `${tip.name} IK target`,
      joint: limb.tip,
      depth: 1,
      frames: targetFrames,
    })
  }
  const palette = ['#8745e8', '#4089e5', '#ce584a', '#29937d', '#bc8519']
  const primitive = primitiveShape(character.source.uri)
  // An object with one layer lists its properties straight under it; layers show once there
  // are two. A muted sole layer keeps its row, which holds its only unmute control.
  const isGrouped = (layer: TransformLayer) =>
    ((clip.layers?.length ?? 0) > 1 || layer.muted) &&
    !layer.base &&
    !(
      primitive &&
      layer.base === undefined &&
      clip.layers?.length === 1 &&
      !layer.muted &&
      layer.name === 'Animation'
    )
  // The Transform group sits in every named layer, or in the object's own tracks when it has none.
  const anyGrouped = clip.layers?.some(isGrouped) ?? false
  const transform = animatedOnly
    ? []
    : primitive
      ? [0]
      : clip.layers?.length
        ? selected.filter((joint) => joints[joint])
        : []
  function appendTracks(tracks: JointTrack[], index: number, layer?: TransformLayer) {
    const grouped = layer && isGrouped(layer)
    const always =
      grouped || (!anyGrouped && (layer ? clip.layers?.length === 1 : !clip.layers?.length))
        ? transform
        : []
    const frames = new Set<number>()
    const children: TimelineRow[] = []
    const byJoint = new Map<number, JointTrack>()
    for (const track of tracks) if (!byJoint.has(track.joint)) byJoint.set(track.joint, track)
    const color = layer?.muted ? '#9093a2' : palette[index % palette.length]!
    const order = [
      ...tracks.map((track) => track.joint),
      ...always.filter((joint) => !byJoint.has(joint)),
    ]
    for (const jointIndex of order) {
      const joint = joints[jointIndex]
      if (!joint) continue
      const track = byJoint.get(jointIndex)
      const prefix = joints.length === 1 ? '' : joint.name + ' · '
      for (const property of TRANSFORM_CHANNELS) {
        const channel = track?.[property]
        const label = PROPERTY_LABELS[property]
        const depth = grouped ? 2 : 1
        const owner = layer && { owner: layer.id }
        if (channel) for (const f of keyFrames(channel)) frames.add(f)
        if (always.includes(jointIndex)) {
          // The Transform group: a property row that opens into its X, Y and Z rows.
          const curves = sharedAxisCurves(channel, property)
          const header: TimelineRowId = `transform:${JSON.stringify([layer?.id ?? null, jointIndex, property])}`
          children.push({
            id: header,
            name: prefix + label,
            ...owner,
            joint: jointIndex,
            property,
            color,
            depth,
            frames: sortedFrames(new Set(curves.flatMap((keys) => keys.map((k) => k.frame)))),
          })
          for (const axis of CURVE_AXES)
            children.push({
              id: `axis:${JSON.stringify([layer?.id ?? null, jointIndex, property, axis])}`,
              name: prefix + label + ' ' + 'XYZ'[axis],
              ...owner,
              group: header,
              joint: jointIndex,
              property,
              axis,
              color,
              depth,
              frames: curves[axis].map((k) => k.frame),
            })
          continue
        }
        if (!channel) continue
        const curves = sharedAxisCurves(channel, property)
        const rest =
          property === 'rotations'
            ? rotationAxes(joint.rest.rotation)
            : property === 'scales'
              ? joint.rest.scale
              : joint.rest.translation
        const varying = CURVE_AXES.filter((axis) =>
          curves[axis].some((key) => Math.abs(key.value - rest[axis]) > 1e-6),
        )
        const axes = channel.curves || !varying.length ? CURVE_AXES : varying
        for (const axis of axes) {
          if (!curves[axis].length) continue
          children.push({
            id: `axis:${JSON.stringify([layer?.id ?? null, jointIndex, property, axis])}`,
            name: prefix + label + ' ' + 'XYZ'[axis],
            ...owner,
            joint: jointIndex,
            property,
            axis,
            color,
            depth,
            frames: curves[axis].map((k) => k.frame),
          })
        }
      }
    }
    for (const f of frames) summary.add(f)
    if (grouped)
      rows.push({
        id: `layer:${layer.id}`,
        name: layer.name,
        joint: null,
        depth: 1,
        layer,
        color,
        frames: sortedFrames(frames),
      })
    rows.push(...children)
  }
  for (const [index, layer] of [...(clip.layers ?? []).entries()].toReversed()) {
    appendTracks(layer.tracks, index, layer)
  }
  if (primitive) appendTracks(clip.tracks, 0)
  rows[0]!.frames = sortedFrames(summary)
  if (primitive || clip.layers?.length) return rows
  const roots: number[] = []
  const children: number[][] = joints.map(() => [])
  joints.forEach(({ parent }, index) => {
    if (parent < 0) roots.push(index)
    else children[parent]!.push(index)
  })

  const pending = roots.toReversed().map((joint) => ({ joint, depth: 1 }))
  while (pending.length > 0) {
    const { joint, depth } = pending.pop()!
    const { id, name } = joints[joint]!
    rows.push({
      id: `joint:${id}`,
      name,
      joint,
      depth,
      frames: sortedFrames(framesByJoint.get(joint)),
    })
    for (const child of children[joint]!.toReversed())
      pending.push({ joint: child, depth: depth + 1 })
  }
  return rows
}

/** A property's three axes on one row, such as `0, 1.5, 0 m` or `0, 45, 0°`. */
export function formatTransformValue(property: TransformChannel, axes: readonly number[]): string {
  const digits = property === 'rotations' ? 1 : 2
  const text = axes
    .map((value) => {
      const fixed = Number(value.toFixed(digits))
      return String(Object.is(fixed, -0) ? 0 : fixed)
    })
    .join(', ')
  return text + { translations: ' m', rotations: '°', scales: '' }[property]
}

/** The axes a property shows with no keys: a staged edit, or the joint's rest pose. Rotations in degrees. */
export function restAxes(
  rest: Transform,
  property: TransformChannel,
  staged?: readonly number[],
): Vec3 {
  if (property === 'rotations')
    return rotationAxes(staged?.length === 4 ? (staged as Quat) : rest.rotation)
  if (staged?.length === 3) return staged as Vec3
  return property === 'scales' ? rest.scale : rest.translation
}

function sortedFrames(frames?: Set<number>): number[] {
  return frames ? [...frames].toSorted((a, b) => a - b) : []
}

/** The first row stays pinned. Only joint rows move with the scroll offset. */
export function marqueeHitsRow(
  index: number,
  scroll: number,
  top: number,
  bottom: number,
): boolean {
  const center = (index + 0.5) * TRACK_HEIGHT - (index ? scroll : 0)
  const visibleTop = index ? TRACK_HEIGHT : 0
  return Math.max(visibleTop, top, center - 5) <= Math.min(bottom, center + 5)
}

export function timelineRowAt(
  rows: readonly TimelineRow[],
  bodyY: number,
  scrollTop: number,
): TimelineRow | undefined {
  if (bodyY < 0) return undefined
  const index = bodyY < TRACK_HEIGHT ? 0 : Math.floor((bodyY + scrollTop) / TRACK_HEIGHT)
  return rows[index]
}

/** The closest key strictly before or after the playhead, in the active clip. */
export function keyframeInDirection(
  clip: Clip,
  frame: number,
  direction: -1 | 1,
  selection: readonly JointRef[],
  character?: Character,
): number | undefined {
  const joints = new Set(
    selection.filter((ref) => ref.characterId === clip.characterId).map((ref) => ref.joint),
  )
  const inClip = (key: number) => key >= clip.start && key <= clip.end
  let nearest: number | undefined
  function consider(frames: readonly number[]) {
    const candidate =
      direction === -1
        ? frames.findLast((key) => key < frame && inClip(key))
        : frames.find((key) => key > frame && inClip(key))
    if (candidate !== undefined && (nearest === undefined || (candidate - nearest) * direction < 0))
      nearest = candidate
  }
  for (const id of rigControls(character?.rig)) {
    const joint = character ? controlJoint(character.skeleton, character.rig, id) : undefined
    if (
      joints.size === 0 ||
      selection.some(
        (ref) =>
          ref.characterId === clip.characterId &&
          (ref.control ? ref.control === id : ref.joint === joint),
      )
    )
      consider(controlKeyFrames(clip, id))
  }
  const limb = clip.limb
  if (limb && (joints.size === 0 || joints.has(limb.tip))) consider(keyFrames(limb.targets))
  for (const track of evaluatedTracks(clip)) {
    if (joints.size > 0 && !joints.has(track.joint)) continue
    for (const channel of TRANSFORM_CHANNELS) consider(keyFrames(track[channel]))
  }
  return nearest
}

export function trackColor(row: TimelineRow): string {
  if (row.color) return row.color
  if (row.layer) return row.layer.muted ? '#9093a2' : '#8745e8'
  if (row.contacts) return '#159c81'
  if (row.rides) return '#c47f26'
  // Objects head their rows in neutral grey, so their color never reads as a layer's.
  if (row.id === 'character') return '#a3a5ad'
  if (row.property === 'rotations' || row.control) return '#ec6860'
  if (row.property === 'scales' || row.id === 'ik') return '#edaa12'
  return '#4289e9'
}
