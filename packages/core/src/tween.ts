import type { CurveKey, SampledKeyChannel } from './document.ts'

/**
 * Tweening sets an in-between at a frame from the keys on either side of it. A bias of 0 copies
 * the key before, 1 copies the key after and 0.5 lands halfway. Frames strictly before and after
 * count, so re-tweening an existing in-between only changes its value.
 */

/** The nearest keys strictly before and after `frame`, by index. */
function neighbours(frames: readonly number[], frame: number): [number, number] | undefined {
  let before = -1
  let after = -1
  for (let index = 0; index < frames.length; index++) {
    const at = frames[index]!
    if (at < frame) before = index
    else if (at > frame) {
      after = index
      break
    }
  }
  return before < 0 || after < 0 ? undefined : [before, after]
}

/** One axis with a key at `frame`, `bias` of the way between its neighbours. */
export function tweenCurveKeys(
  keys: readonly CurveKey[],
  frame: number,
  bias: number,
): CurveKey[] | undefined {
  const around = neighbours(
    keys.map((key) => key.frame),
    frame,
  )
  if (!around) return undefined
  const before = keys[around[0]]!
  const after = keys[around[1]]!
  const value = before.value + (after.value - before.value) * bias
  const existing = keys.find((key) => key.frame === frame)
  const key: CurveKey = existing
    ? { ...existing, value }
    : { frame, value, interpolation: before.interpolation }
  return [...keys.filter((entry) => entry.frame !== frame), key].toSorted(
    (a, b) => a.frame - b.frame,
  )
}

/** Where the key at `frame` sits between its neighbours, or undefined when they hold one value. */
export function curveTweenBias(keys: readonly CurveKey[], frame: number): number | undefined {
  const key = keys.find((entry) => entry.frame === frame)
  const around = neighbours(
    keys.map((entry) => entry.frame),
    frame,
  )
  if (!key || !around) return undefined
  const span = keys[around[1]]!.value - keys[around[0]]!.value
  return Math.abs(span) < 1e-9 ? undefined : (key.value - keys[around[0]]!.value) / span
}

/**
 * The in-between value of a sampled channel at `frame`: a straight blend for positions, and a
 * shortest-path spherical blend for quaternions, so a rotation never flips the long way round.
 */
export function tweenSampledValue(
  channel: SampledKeyChannel,
  stride: 3 | 4,
  frame: number,
  bias: number,
): number[] | undefined {
  const around = neighbours(channel.frames, frame)
  if (!around) return undefined
  const a = channel.values.slice(around[0] * stride, (around[0] + 1) * stride)
  const b = channel.values.slice(around[1] * stride, (around[1] + 1) * stride)
  if (stride === 3) return a.map((value, axis) => value + (b[axis]! - value) * bias)
  return slerp(a, b, bias)
}

function slerp(a: readonly number[], b: readonly number[], t: number): number[] {
  let dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!
  const sign = dot < 0 ? -1 : 1
  dot *= sign
  let wa = 1 - t
  let wb = t * sign
  if (dot < 1 - 1e-6) {
    const angle = Math.acos(Math.min(1, dot))
    const sin = Math.sin(angle)
    wa = Math.sin((1 - t) * angle) / sin
    wb = (Math.sin(t * angle) / sin) * sign
  }
  const out = a.map((value, i) => value * wa + b[i]! * wb)
  const length = Math.hypot(...out) || 1
  return out.map((value) => value / length)
}
