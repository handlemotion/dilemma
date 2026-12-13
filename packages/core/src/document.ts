/**
 * The Dilemma document: plain serializable data. No classes, no typed arrays,
 * no functions. Conventions follow glTF: meters, Y up, right-handed,
 * rotations as unit quaternions [x, y, z, w]. Key times are integer frames.
 */

import type { Collision } from './collision.ts'
import type { Contact } from './contact.ts'
import type { ParentSpan } from './parent.ts'
import type { ControlId, Effector, Rig } from './rig.ts'

export const DOCUMENT_VERSION = 20

export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]

export interface Transform {
  translation: Vec3
  rotation: Quat
  scale: Vec3
}

export interface Joint {
  id: string
  name: string
  /** Index of the parent joint in `Skeleton.joints`, or -1 for a root. Parents always precede children. */
  parent: number
  rest: Transform
}

export interface Skeleton {
  joints: Joint[]
}

export interface Character {
  id: string
  name: string
  /** Where the mesh, skin weights and shapes come from. The document stores the reference, not the data. */
  source: { uri: string }
  skeleton: Skeleton
  rig?: Rig
  /** Left out of the viewport, its renders and picking. Absent means shown. */
  hidden?: true
}

/** Integer frames in ascending order, with one flattened value per frame. */
export interface SampledKeyChannel {
  frames: number[]
  values: number[]
  curves?: never
}

export const CURVE_INTERPOLATIONS = ['constant', 'linear', 'bezier'] as const
export type CurveInterpolation = (typeof CURVE_INTERPOLATIONS)[number]

export interface CurveTangent {
  mode: 'aligned' | 'free'
  inDx: number
  inDy: number
  outDx: number
  outDy: number
}

export interface CurveKey {
  frame: number
  value: number
  /** Interpolation of the segment leaving this key. An omitted tangent is automatic. */
  interpolation: CurveInterpolation
  tangent?: CurveTangent
}

export type AxisCurves = [CurveKey[], CurveKey[], CurveKey[]]

export interface CurveKeyChannel {
  /** X, Y and Z can be keyed independently. Authored rotation curves use XYZ degrees. */
  curves: AxisCurves
  frames?: never
  values?: never
}

export type KeyChannel = SampledKeyChannel | CurveKeyChannel
export type KeyProperty = TransformChannel | 'ikTarget' | ControlId

export const TRANSFORM_CHANNELS = ['translations', 'rotations', 'scales'] as const
export type TransformChannel = (typeof TRANSFORM_CHANNELS)[number]
export type TransformKey =
  | { channel: 'translations'; value: Vec3 }
  | { channel: 'rotations'; value: Quat }
  | { channel: 'scales'; value: Vec3 }

/** Every control but an FK ring keys a channel of its own. FK rings key joint rotation tracks. */
export type ControlKey = { channel: 'control'; control: ControlId; value: Vec3 | Quat }
export type PoseKey = TransformKey | ControlKey | { channel: 'ikTarget'; value: Vec3 }

export interface EffectorPin {
  position: Vec3
  rotation: Quat
}

/** One two-bone limb per clip. The target is a world-space position in meters. */
export interface LimbTrack {
  tip: number
  targets: KeyChannel
}

export function limbRoot(parents: ArrayLike<number>, tip: number): number {
  const middle = parents[tip] ?? -1
  return middle < 0 ? -1 : (parents[middle] ?? -1)
}

/** Each channel has its own key times so edits to one preserve the others. */
export interface JointTrack {
  joint: number
  translations?: KeyChannel
  rotations?: KeyChannel
  scales?: KeyChannel
}

export interface TransformLayer {
  /** Object tracks retained beneath an explicitly added layer. */
  base?: boolean
  id: string
  name: string
  muted: boolean
  /** Additive layers offset the pose below them. Absent, the layer overrides the channels it keys. */
  mode?: 'additive'
  /** How much of the layer plays, from 0 to 1. Absent means 1. */
  weight?: number
  tracks: JointTrack[]
}

/** What an additive layer's unkeyed axes hold: no offset at all. */
export const IDENTITY_TRANSFORM: Readonly<Transform> = {
  translation: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
}

export function isAdditiveLayer(clip: Clip, layerId: string | undefined): boolean {
  return Boolean(layerId && clip.layers?.find((layer) => layer.id === layerId)?.mode === 'additive')
}

export interface Clip {
  id: string
  name: string
  characterId: string
  /** Frames per second the integer key frames are counted against. */
  fps: number
  start: number
  end: number
  layers?: TransformLayer[]
  tracks: JointTrack[]
  limb?: LimbTrack
  /** Keyed by control id. FK rings have none: they key their joint's rotation track. */
  controls?: Partial<Record<ControlId, KeyChannel>>
  pins?: Partial<Record<Effector, EffectorPin>>
  contacts?: Contact[]
  /**
   * How far the head turns toward the look target, from 0 to 1. A weight is one number, so it
   * is one curve. Absent means 1 wherever the look target has keys.
   */
  lookWeight?: CurveKey[]
  /** On a prop's clip: when it rides on another object's joint, in start order. */
  parents?: ParentSpan[]
  /** What keeps the object's parts out of the ground or another object, applied after the pose. */
  collisions?: Collision[]
}

export type SceneTiming = Pick<Clip, 'fps' | 'start' | 'end'>

export const DEFAULT_SCENE_TIMING: Readonly<SceneTiming> = { fps: 30, start: 0, end: 120 }

export function validSceneTiming({ fps, start, end }: SceneTiming): boolean {
  return (
    Number.isFinite(fps) && fps > 0 && (start | 0) === start && (end | 0) === end && start <= end
  )
}

/**
 * A shot is a window onto the scene timeline, the way an edit's clip points at a span of its
 * source. `start` and `end` are inclusive scene frames. Shots play in array order, back to back.
 */
export interface Shot {
  id: string
  name: string
  start: number
  end: number
}

export interface DilemmaDocument {
  version: typeof DOCUMENT_VERSION
  sceneTiming: SceneTiming
  workArea?: { start: number; end: number }
  characters: Character[]
  clips: Clip[]
  /** The edit, in playback order. */
  shots: Shot[]
}

export const FIRST_SHOT_NAME = 'SH010'

/** The one shot a new or migrated scene starts with: the whole scene timeline. */
export function sceneShot({ start, end }: SceneTiming): Shot {
  return { id: 'shot-1', name: FIRST_SHOT_NAME, start, end }
}

export function emptyDocument(): DilemmaDocument {
  return {
    version: DOCUMENT_VERSION,
    sceneTiming: { ...DEFAULT_SCENE_TIMING },
    characters: [],
    clips: [],
    shots: [sceneShot(DEFAULT_SCENE_TIMING)],
  }
}

export function findCharacter(doc: DilemmaDocument, id: string): Character | undefined {
  return doc.characters.find((c) => c.id === id)
}

export function clipsFor(doc: DilemmaDocument, characterId: string): Clip[] {
  return doc.clips.filter((c) => c.characterId === characterId)
}

/** Objects the app builds itself rather than loading from a file. A camera is one too. */
export type PrimitiveShape = 'cube' | 'sphere' | 'camera'

export function primitiveShape(uri: string): PrimitiveShape | undefined {
  if (uri === 'primitive:cube') return 'cube'
  if (uri === 'primitive:sphere') return 'sphere'
  if (uri === 'primitive:camera') return 'camera'
  return undefined
}

/** A camera looks down its joint's -Z with +Y up, as a glTF camera does. */
export function isCamera(character: Pick<Character, 'source'>): boolean {
  return primitiveShape(character.source.uri) === 'camera'
}

/** Bring transform-only clips with the same timebase into one editable layer stack. */
export function layerTransformClips(clips: Clip[]): Clip[] {
  const result: Clip[] = []
  for (const clip of clips) {
    const standalone = (source: Clip) =>
      Boolean(
        source.limb ||
        source.controls ||
        source.pins ||
        source.contacts?.length ||
        source.lookWeight?.length ||
        source.parents?.length ||
        source.collisions?.length,
      )
    const anchor = result.find(
      (item) => item.characterId === clip.characterId && item.fps === clip.fps && !standalone(item),
    )
    if (!anchor || standalone(clip)) {
      result.push(clip)
      continue
    }
    const layers = [...(anchor.layers ?? [])]
    function append(id: string, name: string, tracks: JointTrack[], muted: boolean) {
      while (layers.some((layer) => layer.id === id)) id += '-layer'
      layers.push({ id, name, base: false, muted, tracks })
    }
    if (!layers.length || anchor.tracks.length) append(anchor.id, anchor.name, anchor.tracks, false)
    for (const pass of clip.layers ?? []) {
      const name =
        pass.base || pass.name === 'Animation' ? clip.name : clip.name + ' · ' + pass.name
      append(pass.id, name, pass.tracks, true)
    }
    if (!clip.layers?.length || clip.tracks.length) append(clip.id, clip.name, clip.tracks, true)
    result[result.indexOf(anchor)] = {
      ...anchor,
      start: Math.min(anchor.start, clip.start),
      end: Math.max(anchor.end, clip.end),
      tracks: [],
      layers,
    }
  }
  return result
}

/** Stored passes evaluate bottom to top, followed by the current editing pass. */
export function evaluatedTracks(clip: Clip): JointTrack[] {
  return clip.layers
    ? [
        ...clip.layers.filter((layer) => !layer.muted).flatMap((layer) => layer.tracks),
        ...clip.tracks,
      ]
    : clip.tracks
}

/** The editable pass and its underlying layers, in their evaluation order. */
export function clipForLayer(clip: Clip, layerId: string | undefined): Clip {
  if (!layerId) return clip
  const index = clip.layers?.findIndex((layer) => layer.id === layerId) ?? -1
  if (index < 0) throw new Error('Missing animation layer.')
  return { ...clip, tracks: clip.layers![index]!.tracks, layers: clip.layers!.slice(0, index) }
}
