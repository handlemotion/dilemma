import {
  axisCurves,
  CURVE_AXES,
  curveHandles,
  curveValue,
  evaluatedTracks,
  findCharacter,
  isAdditiveLayer,
  isFkControl,
  keyFrames,
  sceneClip,
  selectedControl,
  type AxisCurves,
  type Character,
  type Clip,
  type CurveKey,
  type EditorState,
  type JointRef,
  type KeyChannel,
  type Vec3,
} from '@dilemma/core'
import {
  compileCollisions,
  LOCAL_STRIDE,
  solvePose,
  WORLD_STRIDE,
  type CompiledClip,
  type CompiledSkeleton,
} from '@dilemma/solve'
import type { MotionPathData, MotionPathKey, MotionPathPart, MotionPathTarget } from '@dilemma/view'
import type { ChannelEdit } from './components/curve-channels.ts'
import { changedFrames } from './clip-dirty.ts'
import { cachedClip, cachedPose, cachedSkeleton } from './compiled-cache.ts'
import { colliderPoses, parentPoses } from './parent-poses.ts'
import { activeShot, viewTiming } from './sequence.ts'
import { beginRange, solveRangeAsync } from './solve-client.ts'
import { resolveWorkArea, useUi } from './ui-store.ts'

/** Paths drawn at once, so a wide selection can't stall the viewport. */
const MAX_PATHS = 8
/** Joint solves spent sampling one character's paths. */
const SOLVE_BUDGET = 60_000
/** Frames kept per clip in the world-matrix cache. */
const CACHE_FRAMES = 6000

/**
 * Every joint's world matrix at the frames already solved for a clip. A frame solves on its own,
 * so an edit only drops the frames it can change and a new selection reads what is kept.
 */
interface FrameCache {
  skeleton: CompiledSkeleton
  clip: Clip
  frames: Map<number, Float64Array>
}
const frameCaches = new Map<string, FrameCache>()

function frameCache(
  id: string,
  skeleton: CompiledSkeleton,
  clip: Clip,
  compiled: CompiledClip,
  volatile: boolean,
): FrameCache {
  let cache = frameCaches.get(id)
  if (!cache || cache.skeleton !== skeleton) {
    cache = { skeleton, clip, frames: new Map() }
    if (frameCaches.size >= 16) frameCaches.clear()
    frameCaches.set(id, cache)
  } else if (compiled.parents || volatile) {
    // What a parent or a collision does depends on where the other object is, which the clip
    // does not say.
    cache.frames.clear()
  } else {
    const span = changedFrames(cache.clip, clip)
    if (span)
      for (const frame of cache.frames.keys())
        if (frame >= span[0] && frame <= span[1]) cache.frames.delete(frame)
    cache.clip = clip
  }
  if (cache.frames.size > CACHE_FRAMES) cache.frames.clear()
  return cache
}

/** The step, in frames, for one-sided slopes at a key. */
const EPSILON = 1 / 64

interface PathSource {
  character: Character
  clip: Clip
  joint: JointRef
}

type Mat3 = [number, number, number, number, number, number, number, number, number]
const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]

/** The clip each selected joint moves in: the open clip for its character, or its scene clip. */
export function motionPathSources(state: EditorState): PathSource[] {
  const open = state.doc.clips.find(({ id }) => id === state.playhead.clipId)
  // A picked object travels by its root joint.
  const objects = state.selection.objects.flatMap((characterId): JointRef[] => {
    const root = findCharacter(state.doc, characterId)?.skeleton.joints.findIndex(
      ({ parent }) => parent < 0,
    )
    return root === undefined || root < 0 ? [] : [{ characterId, joint: root }]
  })
  return [...state.selection.joints, ...objects].slice(0, MAX_PATHS).flatMap((joint) => {
    const character = findCharacter(state.doc, joint.characterId)
    const clip =
      open?.characterId === joint.characterId ? open : sceneClip(state, joint.characterId)
    return character && clip ? [{ character, clip, joint }] : []
  })
}

/** The pass whose translation keys the joint follows: the last evaluated one that has them. */
export function translationOwner(
  clip: Clip,
  joint: number,
): { layerId: string | undefined; channel: KeyChannel } | undefined {
  const own = clip.tracks.find((track) => track.joint === joint)?.translations
  if (own) return { layerId: undefined, channel: own }
  const layer = clip.layers?.findLast(
    (pass) =>
      !pass.muted && pass.tracks.some((track) => track.joint === joint && track.translations),
  )
  const channel = layer?.tracks.find((track) => track.joint === joint)?.translations
  return layer && channel ? { layerId: layer.id, channel } : undefined
}

/** Whole frames that hold a translation key on any axis. */
function unionFrames(curves: AxisCurves): number[] {
  return [...new Set(curves.flatMap((keys) => keys.map(({ frame }) => frame)))].toSorted(
    (a, b) => a - b,
  )
}

function axisValue(keys: readonly CurveKey[], frame: number, fallback: number): number {
  return curveValue(keys, frame) ?? fallback
}

/**
 * The local offset from a key to one of its handles: the path's slope leaving (or reaching) the
 * key, over a third of the frames to the next (or previous) key. For a Bézier segment whose
 * handles sit a third of the way along in time, that is exactly its control point.
 */
export function handleOffset(
  curves: AxisCurves,
  rest: Vec3,
  frame: number,
  neighbor: number,
): Vec3 {
  const side = Math.sign(neighbor - frame)
  const reach = Math.abs(neighbor - frame) / 3
  return CURVE_AXES.map((axis) => {
    const keys = curves[axis]
    if (!keys.length) return 0
    // A second-order one-sided difference, so curvature near the key barely bends the slope.
    const at = (step: number) => axisValue(keys, frame + side * step * EPSILON, rest[axis])
    // The change per frame stepping toward the neighbour, so it already carries the side.
    const change = (4 * at(1) - 3 * at(0) - at(2)) / (2 * EPSILON)
    return change * reach
  }) as Vec3
}

const length = ([x, y, z]: Vec3) => Math.hypot(x, y, z)

function transform(m: Mat3, [x, y, z]: Vec3): Vec3 {
  return [
    m[0] * x + m[3] * y + m[6] * z,
    m[1] * x + m[4] * y + m[7] * z,
    m[2] * x + m[5] * y + m[8] * z,
  ]
}

function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-12) return IDENTITY
  const s = 1 / det
  return [
    A * s,
    -(b * i - c * h) * s,
    (b * f - c * e) * s,
    B * s,
    (a * i - c * g) * s,
    -(a * f - c * d) * s,
    C * s,
    -(a * h - b * g) * s,
    (a * e - b * d) * s,
  ]
}

/** The 3x3 of a world matrix in column-major order, or identity for a root. */
function linearPart(world: ArrayLike<number>, joint: number): Mat3 {
  if (joint < 0) return IDENTITY
  const o = joint * WORLD_STRIDE
  return [
    world[o]!,
    world[o + 1]!,
    world[o + 2]!,
    world[o + 4]!,
    world[o + 5]!,
    world[o + 6]!,
    world[o + 8]!,
    world[o + 9]!,
    world[o + 10]!,
  ]
}

/**
 * Sample the selected joints' paths over the Preview range, with their keys and handles. The
 * frames are solved in the worker. Null when a newer refresh took over before this one finished.
 */
export async function sampleMotionPaths(
  state: EditorState,
  workArea: ReturnType<typeof useUi.getState>['workArea'],
): Promise<MotionPathData[] | null> {
  const generation = beginRange('motion-paths')
  const sources = motionPathSources(state)
  if (!sources.length) return []
  const timing = viewTiming(state.doc, activeShot(state.doc))
  const { start, end } = resolveWorkArea(timing, workArea ?? state.doc.workArea)
  const paths: MotionPathData[] = []
  const parentPose = parentPoses(state)
  const groups = new Map<string, PathSource[]>()
  for (const source of sources) {
    const id = source.character.id + '\n' + source.clip.id
    groups.set(id, [...(groups.get(id) ?? []), source])
  }
  for (const group of groups.values()) {
    const { character, clip } = group[0]!
    const skeleton = cachedSkeleton(character)
    const compiled = cachedClip(clip, skeleton)
    const span = end - start
    const samples = Math.max(
      2,
      Math.min(span * 4 + 1, Math.floor(SOLVE_BUDGET / skeleton.count), 2000),
    )
    const step = span / (samples - 1 || 1)
    // What each source keys, which frames those are, and the curves a path edit would move.
    const plans = group.map((source) => {
      const { joint } = source
      const control = selectedControl(character.skeleton, character.rig, joint)
      const owner = control ? undefined : translationOwner(clip, joint.joint)
      const curves = owner ? axisCurves(owner.channel, 'translations') : undefined
      const frames = new Set<number>()
      if (curves) for (const frame of unionFrames(curves)) frames.add(frame)
      else {
        const tracks = evaluatedTracks(clip).filter((track) => track.joint === joint.joint)
        for (const channel of [
          ...tracks.flatMap((track) => [track.translations, track.rotations, track.scales]),
          control && !isFkControl(control) ? clip.controls?.[control] : undefined,
          clip.limb?.tip === joint.joint ? clip.limb.targets : undefined,
        ])
          for (const frame of keyFrames(channel)) frames.add(frame)
      }
      const all = [...frames].toSorted((a, b) => a - b)
      return { source, curves, all, keyed: all.filter((frame) => frame >= start && frame <= end) }
    })
    // One range per group: the samples, then every keyed frame of every path.
    const keyFramesAll = [...new Set(plans.flatMap((plan) => plan.keyed))]
    const frames = Float64Array.from([
      ...Array.from({ length: samples }, (_, i) => start + i * step),
      ...keyFramesAll,
    ])
    // Frames not solved yet, for every joint, so a later selection needs no solve.
    const collisions = compileCollisions(clip, character, skeleton)
    const cache = frameCache(
      character.id + '\n' + clip.id,
      skeleton,
      clip,
      compiled,
      collisions.length > 0,
    )
    const missing = [...new Set(frames)].filter((frame) => !cache.frames.has(frame))
    if (missing.length) {
      const out = await solveRangeAsync('motion-paths', generation, {
        request: {
          skeleton,
          clip: compiled,
          frames: Float64Array.from(missing),
          joints: Int32Array.from({ length: skeleton.count }, (_, i) => i),
          matrices: true,
          collisions,
        },
        parentPose,
        objects: collisions.length ? colliderPoses(state) : undefined,
      })
      if (!out) return null
      const width = skeleton.count * WORLD_STRIDE
      // A newer edit may have moved the cache on while this solved.
      if (cache.clip !== clip) return null
      missing.forEach((frame, i) =>
        cache.frames.set(frame, out.subarray(i * width, (i + 1) * width)),
      )
    }
    const matrix = (frame: number, joint: number) =>
      cache.frames.get(frame)!.subarray(joint * WORLD_STRIDE, (joint + 1) * WORLD_STRIDE)
    for (const { source, curves, all } of plans) {
      const { joint } = source
      const rest = character.skeleton.joints[joint.joint]!.rest.translation
      const line = new Float32Array(samples * 3)
      for (let i = 0; i < samples; i++)
        line.set(matrix(frames[i]!, joint.joint).subarray(12, 15), i * 3)
      const parent = skeleton.parents[joint.joint] ?? -1
      const keys = all.flatMap((frame, index): MotionPathKey[] => {
        if (frame < start || frame > end) return []
        const world = matrix(frame, joint.joint)
        const position: Vec3 = [world[12]!, world[13]!, world[14]!]
        const key: MotionPathKey = { frame, position }
        if (!curves) return [key]
        const linear = linearPart(parent < 0 ? world : matrix(frame, parent), parent < 0 ? -1 : 0)
        const handle = (neighbor: number | undefined) => {
          if (neighbor === undefined) return undefined
          const offset = handleOffset(curves, rest, frame, neighbor)
          if (length(offset) < 1e-6) return undefined
          const moved = transform(linear, offset)
          return [position[0] + moved[0], position[1] + moved[1], position[2] + moved[2]] as const
        }
        // A side curves when any axis leaves (or reaches) this key on a Bézier segment.
        const curvedSide = (side: 'in' | 'out') =>
          curves.some((axis) => {
            const at = axis.findIndex((entry) => entry.frame === frame)
            const from = side === 'out' ? axis[at] : axis[at - 1]
            return (
              at >= 0 && from?.interpolation === 'bezier' && !!axis[at + (side === 'out' ? 1 : -1)]
            )
          })
        return [
          {
            ...key,
            in: handle(all[index - 1]),
            out: handle(all[index + 1]),
            curved: { in: curvedSide('in'), out: curvedSide('out') },
          },
        ]
      })
      paths.push({ joint, start, end, points: line, keys, editable: Boolean(curves) })
    }
  }
  return paths
}

/** Everything a drag on a path needs, fixed when it begins. */
export interface PathEditStart {
  clipId: string
  layerId: string | undefined
  joint: number
  frame: number
  part: MotionPathPart
  curves: AxisCurves
  /** The joint's local translation at the key. */
  value: Vec3
  /**
   * The joint's evaluated local translation at each keyed frame, lower layers included, so an
   * axis the pass leaves unkeyed starts from what it already inherits.
   */
  inherited: ReadonlyMap<number, Vec3>
  prev: number | undefined
  next: number | undefined
  /** The handle's local offset from its key, when a handle is dragged. */
  handle: Vec3
  /** World to the joint's parent space, at the key. */
  toLocal: Mat3
}

/** Read what a drag on a path key or handle starts from. */
export function beginPathEdit(state: EditorState, target: MotionPathTarget): PathEditStart | null {
  const source = motionPathSources(state).find(
    ({ joint }) =>
      joint.characterId === target.joint.characterId && joint.joint === target.joint.joint,
  )
  if (!source) return null
  const { character, clip, joint } = source
  if (selectedControl(character.skeleton, character.rig, joint)) return null
  const owner = translationOwner(clip, joint.joint)
  if (!owner) return null
  const curves = axisCurves(owner.channel, 'translations')
  const rest = character.skeleton.joints[joint.joint]!.rest.translation
  const frames = unionFrames(curves)
  const index = frames.indexOf(target.frame)
  if (index < 0) return null
  const prev = frames[index - 1]
  const next = frames[index + 1]
  const skeleton = cachedSkeleton(character)
  const compiled = cachedClip(clip, skeleton)
  const pose = cachedPose(character)
  const inherited = new Map<number, Vec3>()
  const local = joint.joint * LOCAL_STRIDE
  // An additive layer's unkeyed axes hold no offset rather than the pose they sit on, and a
  // layer's weight scales what it keys, so the path follows the drag at any weight.
  const additive = isAdditiveLayer(clip, owner.layerId)
  const gain = 1 / (clip.layers?.find((l) => l.id === owner.layerId)?.weight || 1)
  for (const frame of frames) {
    solvePose(skeleton, compiled, frame, pose)
    inherited.set(
      frame,
      additive ? [0, 0, 0] : [pose.local[local]!, pose.local[local + 1]!, pose.local[local + 2]!],
    )
  }
  solvePose(skeleton, compiled, target.frame, pose)
  const evaluated = inherited.get(target.frame)!
  const neighbor = target.part === 'in' ? prev : target.part === 'out' ? next : undefined
  return {
    clipId: clip.id,
    layerId: owner.layerId,
    joint: joint.joint,
    frame: target.frame,
    part: target.part,
    curves,
    value: CURVE_AXES.map((axis) => axisValue(curves[axis], target.frame, evaluated[axis])) as Vec3,
    inherited,
    prev,
    next,
    handle: neighbor === undefined ? [0, 0, 0] : handleOffset(curves, rest, target.frame, neighbor),
    toLocal: invert(linearPart(pose.world, skeleton.parents[joint.joint] ?? -1)).map(
      (value) => value * gain,
    ) as Mat3,
  }
}

function insertKey(keys: readonly CurveKey[], key: CurveKey): CurveKey[] {
  const index = keys.findIndex(({ frame }) => frame > key.frame)
  return index < 0 ? [...keys, key] : keys.toSpliced(index, 0, key)
}

function cubicPoint(a: number, b: number, c: number, d: number, t: number): number {
  const u = 1 - t
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d
}

/**
 * Add a key at `frame` without changing the curve: a Bézier segment is split where it passes
 * the frame (de Casteljau), so both halves trace the same shape as before.
 */
export function splitCurve(keys: readonly CurveKey[], frame: number): CurveKey[] {
  if (keys.some((key) => key.frame === frame)) return [...keys]
  const after = keys.findIndex((key) => key.frame > frame)
  const value = curveValue(keys, frame)!
  const a = keys[after - 1]
  const b = keys[after]
  if (!a || !b || a.interpolation !== 'bezier') {
    const interpolation = a?.interpolation ?? b?.interpolation ?? 'linear'
    return insertKey(keys, { frame, value, interpolation })
  }
  const left = curveHandles(keys, after - 1)
  const right = curveHandles(keys, after)
  const span = b.frame - a.frame
  const x = [
    a.frame,
    a.frame + Math.min(span, Math.max(0, left.outDx)),
    b.frame + Math.max(-span, Math.min(0, right.inDx)),
    b.frame,
  ] as const
  const y = [a.value, a.value + left.outDy, b.value + right.inDy, b.value] as const
  let lo = 0
  let hi = 1
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2
    if (cubicPoint(...x, mid) < frame) lo = mid
    else hi = mid
  }
  const t = (lo + hi) / 2
  const lerp = (p: number, q: number) => p + (q - p) * t
  const split = (p: readonly [number, number, number, number]) => {
    const p01 = lerp(p[0], p[1])
    const p12 = lerp(p[1], p[2])
    const p23 = lerp(p[2], p[3])
    const p012 = lerp(p01, p12)
    const p123 = lerp(p12, p23)
    return { p01, p012, mid: lerp(p012, p123), p123, p23 }
  }
  const sx = split(x)
  const sy = split(y)
  const tangent = (key: CurveKey, handles: typeof left) => ({
    mode: key.tangent?.mode ?? ('aligned' as const),
    inDx: handles.inDx,
    inDy: handles.inDy,
    outDx: handles.outDx,
    outDy: handles.outDy,
  })
  const before: CurveKey = {
    ...a,
    tangent: { ...tangent(a, left), outDx: sx.p01 - x[0], outDy: sy.p01 - y[0] },
  }
  const inserted: CurveKey = {
    frame,
    value: sy.mid,
    interpolation: 'bezier',
    tangent: {
      mode: 'aligned',
      inDx: sx.p012 - frame,
      inDy: sy.p012 - sy.mid,
      outDx: sx.p123 - frame,
      outDy: sy.p123 - sy.mid,
    },
  }
  const next: CurveKey = {
    ...b,
    tangent: { ...tangent(b, right), inDx: sx.p23 - x[3], inDy: sy.p23 - y[3] },
  }
  return [...keys.slice(0, after - 1), before, inserted, next, ...keys.slice(after + 1)]
}

/**
 * Give one axis a key at the frame, keeping its shape. An axis the pass leaves unkeyed gets a
 * key at every keyed frame, holding what it inherits there, so a key moves on its own.
 */
function keyAxis(
  curves: AxisCurves,
  axis: (typeof CURVE_AXES)[number],
  frame: number,
  inherited: ReadonlyMap<number, Vec3>,
): CurveKey[] {
  const keys = curves[axis]
  if (keys.length) return splitCurve(keys, frame)
  const interpolation = (at: number) =>
    curves.flatMap((other) => other.filter((key) => key.frame === at))[0]?.interpolation ?? 'linear'
  return unionFrames(curves).map((at) => ({
    frame: at,
    value: inherited.get(at)?.[axis] ?? 0,
    interpolation: interpolation(at),
  }))
}

/**
 * The translation curves after moving a path key, or one of its handles, by `delta` in world
 * meters. Only the axes the drag moves change. A handle drag makes the segments it shapes Bézier and keeps the opposite handle in
 * line with it unless `free` breaks them.
 */
export function editPathCurves(start: PathEditStart, delta: Vec3, free: boolean): AxisCurves {
  const local = transform(start.toLocal, delta)
  const { frame, part, prev, next } = start
  return CURVE_AXES.map((axis) => {
    // An axis the drag doesn't move keeps its keys exactly as they were, unless it has to turn
    // the opposite handle to keep the pair in line.
    const turns = part !== 'key' && !free && Math.abs(start.handle[axis]) > 1e-9
    if (Math.abs(local[axis]) < 1e-9 && !turns) return start.curves[axis]
    const keys = keyAxis(start.curves, axis, frame, start.inherited)
    const index = keys.findIndex((key) => key.frame === frame)
    const key = keys[index]!
    if (part === 'key') {
      keys[index] = { ...key, value: start.value[axis] + local[axis] }
      return keys
    }
    const offset = start.handle[axis] + local[axis]
    const base = curveHandles(keys, index)
    const before = keys[index - 1]
    const after = keys[index + 1]
    let { inDy, outDy } = base
    // Handle offsets span a third of the gap to the neighbouring key on any axis.
    if (part === 'out' && next !== undefined) {
      outDy = (offset * 3 * base.outDx) / (next - frame)
      if (!free && prev !== undefined && base.outDx > 0)
        inDy = (-outDy * Math.abs(base.inDx)) / base.outDx
    }
    if (part === 'in' && prev !== undefined) {
      inDy = (offset * 3 * Math.abs(base.inDx)) / (frame - prev)
      if (!free && next !== undefined && base.inDx < 0)
        outDy = (-inDy * base.outDx) / Math.abs(base.inDx)
    }
    const shapesOut = part === 'out' || !free
    const shapesIn = part === 'in' || !free
    keys[index] = {
      ...key,
      interpolation:
        shapesOut && after && key.interpolation !== 'constant' ? 'bezier' : key.interpolation,
      tangent: { mode: free ? 'free' : 'aligned', inDx: base.inDx, inDy, outDx: base.outDx, outDy },
    }
    if (shapesIn && before && before.interpolation !== 'constant')
      keys[index - 1] = { ...before, interpolation: 'bezier' }
    return keys
  }) as AxisCurves
}

/** The curve edit a path drag makes, for the draft and for the command it commits. */
export function pathEdit(start: PathEditStart, delta: Vec3, free: boolean): ChannelEdit {
  return {
    layerId: start.layerId,
    joint: start.joint,
    property: 'translations',
    curves: editPathCurves(start, delta, free),
  }
}
