// Tangent and Bézier evaluation adapted from real-timeline-editor, MIT.
// Copyright (c) 2026 Illia Komsa. See NOTICE.md and licenses/real-timeline-editor.txt.
import {
  CURVE_INTERPOLATIONS,
  TRANSFORM_CHANNELS,
  type ChannelControlId,
  type AxisCurves,
  type Clip,
  type CurveKey,
  type KeyChannel,
  type KeyProperty,
  type Quat,
  type TransformChannel,
  type Vec3,
} from './document.ts'
import {
  controlKind,
  isBuiltinControl,
  LOOK_CONTROL,
  type BuiltinControlId,
  type ControlId,
} from './rig.ts'

/** The control as a curve property, when it keys a channel of its own rather than joint rotations. */
export function channelControl(id: ControlId): ChannelControlId | undefined {
  return isBuiltinControl(id) && controlKind(id) !== 'fk' ? (id as ChannelControlId) : undefined
}

/** The built-in control a curve property keys, or undefined for a joint's own property. */
export function propertyControl(property: KeyProperty): ChannelControlId | undefined {
  return property === 'ikTarget' || TRANSFORM_CHANNELS.includes(property as TransformChannel)
    ? undefined
    : (property as ChannelControlId)
}

/** Rotation properties store quaternions when sampled and XYZ degrees as curves. */
export function rotationProperty(property: KeyProperty): boolean {
  const control = propertyControl(property)
  return control ? controlKind(control) === 'rotation' : property === 'rotations'
}

export function keyChannel(
  clip: Clip,
  joint: number,
  property: KeyProperty,
): KeyChannel | undefined {
  if (property === 'ikTarget') return clip.limb?.tip === joint ? clip.limb.targets : undefined
  const control = propertyControl(property)
  if (control) return clip.controls?.[control]
  return clip.tracks.find((track) => track.joint === joint)?.[property as TransformChannel]
}

export function validAxisCurves(raw: unknown, start: number, end: number): raw is AxisCurves {
  return (
    Array.isArray(raw) &&
    raw.length === 3 &&
    raw.some((curve) => Array.isArray(curve) && curve.length > 0) &&
    Array.from(raw).every((curve: unknown) => validCurve(curve, start, end))
  )
}

/** Keys on whole, increasing frames inside the clip, with finite values and tangents. */
export function validCurve(raw: unknown, start: number, end: number): raw is CurveKey[] {
  if (!Array.isArray(raw)) return false
  let previous = -Infinity
  return Array.from(raw).every((key: CurveKey) => {
    if (
      !key ||
      !Number.isInteger(key.frame) ||
      key.frame < start ||
      key.frame > end ||
      key.frame <= previous ||
      !Number.isFinite(key.value) ||
      !CURVE_INTERPOLATIONS.includes(key.interpolation)
    )
      return false
    previous = key.frame
    const tangent = key.tangent
    return (
      tangent === undefined ||
      (!!tangent &&
        (tangent.mode === 'free' || tangent.mode === 'aligned') &&
        [tangent.inDx, tangent.inDy, tangent.outDx, tangent.outDy].every(Number.isFinite) &&
        tangent.inDx <= 0 &&
        tangent.outDx >= 0)
    )
  })
}

/** The look weight is a fraction of the turn toward the target. */
export function validLookWeight(raw: unknown, start: number, end: number): raw is CurveKey[] {
  return (
    validCurve(raw, start, end) &&
    raw.length > 0 &&
    raw.every(({ value }) => value >= 0 && value <= 1)
  )
}

/** How far the head turns toward its target at `frame`: 1 until the weight has keys. */
export function lookWeightAt(clip: Pick<Clip, 'lookWeight'> | undefined, frame: number): number {
  const weight = curveValue(clip?.lookWeight ?? [], frame) ?? 1
  return Math.min(1, Math.max(0, weight))
}

/** A control's key frames. The look target's row carries its weight keys too. */
export function controlKeyFrames(clip: Clip, id: BuiltinControlId): readonly number[] {
  const frames = keyFrames(clip.controls?.[id])
  if (id !== LOOK_CONTROL || !clip.lookWeight?.length) return frames
  return Array.from(new Set([...frames, ...clip.lookWeight.map(({ frame }) => frame)])).toSorted(
    (a, b) => a - b,
  )
}

export function keyFrames(channel: KeyChannel | undefined): readonly number[] {
  if (!channel) return []
  return channel.curves
    ? Array.from(
        new Set(channel.curves.flatMap((curve) => curve.map(({ frame }) => frame))),
      ).toSorted((a, b) => a - b)
    : channel.frames
}

export const CURVE_AXES = [0, 1, 2] as const
export type CurveAxis = (typeof CURVE_AXES)[number]

/** Project sampled keys for editing. Untouched rotation tracks continue to use quaternion slerp. */
export function axisCurves(channel: KeyChannel | undefined, property: KeyProperty): AxisCurves {
  if (channel?.curves) return channel.curves
  const curves: AxisCurves = [[], [], []]
  if (!channel) return curves
  let previous: Vec3 | undefined
  const rotation = rotationProperty(property)
  for (const [index, frame] of channel.frames.entries()) {
    const width = rotation ? 4 : 3
    const offset = index * width
    const value = channel.values.slice(offset, offset + width)
    const axes = rotation ? rotationAxes(value as Quat, previous) : (value as Vec3)
    for (const axis of CURVE_AXES) {
      curves[axis].push({ frame, value: axes[axis], interpolation: 'linear' })
    }
    previous = axes
  }
  return curves
}

const degrees = 180 / Math.PI

/** XYZ Euler angles, with the equivalent representation nearest to an existing Euler key. */
export function rotationAxes(quaternion: Quat, reference?: Vec3): Vec3 {
  const primary: Vec3 = [
    rotationAxis(...quaternion, 0),
    rotationAxis(...quaternion, 1),
    rotationAxis(...quaternion, 2),
  ]
  if (!reference) return primary
  if (Math.abs(Math.sin(primary[1] / degrees)) >= 1 - 1e-12) {
    // At gimbal lock only X + Z (or X - Z at -90 degrees) is determined.
    const sign = Math.sign(primary[1])
    primary[0] -= sign * reference[2]
    primary[2] = reference[2]
  }
  const alternate: Vec3 = [primary[0] + 180, 180 - primary[1], primary[2] + 180]
  const unwrap = (value: Vec3) =>
    value.map((angle, axis) => angle + 360 * Math.round((reference[axis]! - angle) / 360)) as Vec3
  const first = unwrap(primary)
  const second = unwrap(alternate)
  const distance = (value: Vec3) =>
    value.reduce((sum, angle, axis) => sum + (angle - reference[axis]!) ** 2, 0)
  return distance(first) <= distance(second) ? first : second
}

/**
 * Rewrites XYZ Euler rotation keys so each one takes the equivalent angles nearest the key
 * before it: whole turns on any axis, or the flipped solution [x + 180, 180 - y, z + 180].
 * The orientation at every keyed frame stays the same. Tangent handles are kept, except that
 * a flipped Y key mirrors its handles along with its value.
 *
 * A span that another axis keys inside of is interpolated there, so its two keys have to take
 * the same correction, and so do the neighbors an automatic tangent reads. The flip changes
 * all three axes at once, so it can only change between frames that key all three.
 */
export function eulerFilter(curves: AxisCurves): AxisCurves {
  const frames = Array.from(new Set(curves.flat().map(({ frame }) => frame))).toSorted(
    (a, b) => a - b,
  )
  const order = new Map(frames.map((frame, index) => [frame, index]))
  const bound = curves.map((keys) => {
    const tied = keys.map(() => false)
    for (let i = 0; i + 1 < keys.length; i++) {
      const a = keys[i]!
      const b = keys[i + 1]!
      if (order.get(b.frame)! - order.get(a.frame)! < 2) continue
      tied[i + 1] = true
      if (a.interpolation !== 'bezier') continue
      if (!a.tangent && i > 0) tied[i] = true
      if (!b.tangent && i + 2 < keys.length) tied[i + 2] = true
    }
    return tied
  })
  const next = curves.map((keys) => keys.slice()) as AxisCurves
  const cursor = [0, 0, 0]
  const turns = [0, 0, 0]
  let flipped = false

  for (const frame of frames) {
    const keyed = CURVE_AXES.filter((axis) => curves[axis][cursor[axis]!]?.frame === frame)
    const free = (axis: CurveAxis) => !bound[axis]![cursor[axis]!]
    const previous = (axis: CurveAxis) => next[axis][cursor[axis]! - 1]?.value
    const candidate = (flip: boolean) =>
      keyed.map((axis) => {
        const authored = curves[axis][cursor[axis]!]!.value
        const base = flip ? flipAngle(authored, axis) : authored
        const reference = previous(axis)
        const turn = !free(axis)
          ? turns[axis]!
          : reference === undefined
            ? 0
            : Math.round((reference - base) / 360)
        return { axis, turn, value: base + 360 * turn }
      })
    const distance = (values: ReturnType<typeof candidate>) =>
      values.reduce((sum, { axis, value }) => sum + (value - previous(axis)!) ** 2, 0)
    let chosen = candidate(flipped)
    const canFlip = keyed.length === 3 && keyed.every((axis) => cursor[axis]! > 0 && free(axis))
    if (canFlip) {
      const other = candidate(!flipped)
      if (distance(other) < distance(chosen) - 1e-9) {
        chosen = other
        flipped = !flipped
      }
    }
    for (const { axis, turn, value } of chosen) {
      const key = curves[axis][cursor[axis]!]!
      turns[axis] = turn
      if (axis === 1 && flipped && key.tangent) {
        const { inDy, outDy } = key.tangent
        next[axis][cursor[axis]!] = {
          ...key,
          value,
          tangent: { ...key.tangent, inDy: -inDy, outDy: -outDy },
        }
      } else if (value !== key.value) next[axis][cursor[axis]!] = { ...key, value }
      cursor[axis]!++
    }
  }
  return next
}

const flipAngle = (angle: number, axis: CurveAxis) => (axis === 1 ? 180 - angle : angle + 180)

export function rotationAxis(x: number, y: number, z: number, w: number, axis: CurveAxis): number {
  const length = Math.hypot(x, y, z, w) || 1
  x /= length
  y /= length
  z /= length
  w /= length
  const sinY = Math.max(-1, Math.min(1, 2 * (x * z + y * w)))
  if (axis === 1) return Math.asin(sinY) * degrees
  const regular = Math.abs(sinY) < 1 - 1e-12
  if (axis === 2) {
    return regular ? Math.atan2(2 * (z * w - x * y), 1 - 2 * (y * y + z * z)) * degrees : 0
  }
  return (
    Math.atan2(
      regular ? 2 * (x * w - y * z) : 2 * (x * w + y * z),
      1 - 2 * (x * x + (regular ? y * y : z * z)),
    ) * degrees
  )
}

export interface CurveHandles {
  inDx: number
  inDy: number
  outDx: number
  outDy: number
}

/** Automatic tangents follow adjacent slopes and flatten at the ends and at extrema. */
export function curveHandles(keys: readonly CurveKey[], index: number): CurveHandles {
  const key = keys[index]!
  if (key.tangent) return key.tangent
  const prev = keys[index - 1]
  const next = keys[index + 1]
  const before = prev ? key.frame - prev.frame : 0
  const after = next ? next.frame - key.frame : 0
  let slope = 0
  if (prev && next) {
    const a = (key.value - prev.value) / before
    const b = (next.value - key.value) / after
    if (a * b > 0) {
      slope = (before * b + after * a) / (before + after)
      slope = Math.sign(slope) * Math.min(Math.abs(slope), 3 * Math.min(Math.abs(a), Math.abs(b)))
    }
  }
  return {
    inDx: -before / 3,
    inDy: (-slope * before) / 3,
    outDx: after / 3,
    outDy: (slope * after) / 3,
  }
}

function cubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3
}

/**
 * The curve parameter whose time is `fraction`, on a time curve from 0 to 1 with inner
 * control points `x1` and `x2` in [0, 1]. Newton steps inside a shrinking bracket, as in
 * WebKit's UnitBezier: usually four steps, and a halving wherever Newton would leave the
 * bracket, so flat spots (x1 = 1, x2 = 0) still converge.
 */
function bezierParameter(fraction: number, x1: number, x2: number): number {
  const a = 3 * x1 - 3 * x2 + 1
  const b = 3 * x2 - 6 * x1
  const c = 3 * x1
  let lo = 0
  let hi = 1
  let t = fraction
  for (let i = 0; i < 40; i++) {
    const error = ((a * t + b) * t + c) * t - fraction
    if (Math.abs(error) < 1e-12) break
    if (error < 0) lo = t
    else hi = t
    if (hi - lo < 1e-15) break
    const slope = (3 * a * t + 2 * b) * t + c
    const next = slope > 0 ? t - error / slope : lo
    t = next > lo && next < hi ? next : (lo + hi) / 2
  }
  return t
}

/** The handle time offsets are divided by the segment length before sampling. */
export function bezierValue(
  fraction: number,
  outTime: number,
  inTime: number,
  start: number,
  outValue: number,
  inValue: number,
  end: number,
): number {
  const x1 = Math.max(0, Math.min(1, outTime))
  const x2 = 1 + Math.min(0, Math.max(-1, inTime))
  const t =
    Math.abs(x1 - 1 / 3) > 1e-12 || Math.abs(x2 - 2 / 3) > 1e-12
      ? bezierParameter(fraction, x1, x2)
      : fraction
  return cubic(start, start + outValue, end + inValue, end, t)
}

export function curveValue(keys: readonly CurveKey[], frame: number): number | undefined {
  const first = keys[0]
  if (!first || frame <= first.frame) return first?.value
  let lo = 0
  let hi = keys.length
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (keys[mid]!.frame <= frame) lo = mid
    else hi = mid
  }
  const a = keys[lo]
  const b = keys[hi]
  if (!a || !b || a.frame === frame || a.interpolation === 'constant') return a?.value
  const span = b.frame - a.frame
  const t = (frame - a.frame) / span
  if (a.interpolation === 'linear') return a.value + (b.value - a.value) * t
  const left = curveHandles(keys, lo)
  const right = curveHandles(keys, hi)
  return bezierValue(
    t,
    left.outDx / span,
    right.inDx / span,
    a.value,
    left.outDy,
    right.inDy,
    b.value,
  )
}
