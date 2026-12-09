import { CONTACT_BLEND_IN, CONTACT_BLEND_OUT, CONTACT_STRIDE } from './skeleton.ts'

/**
 * Sample the neighboring holds into `out` and write how strongly they constrain the effector,
 * from 0 to 1, to `weights[at]`. Numbers go out through arrays, so sampling allocates nothing.
 */
export function sampleContact(
  track: Float64Array,
  frame: number,
  out: Float64Array,
  weights: Float64Array,
  at: number,
): void {
  let lo = 0
  let hi = track.length / CONTACT_STRIDE
  while (lo < hi) {
    const middle = (lo + hi) >>> 1
    if (track[middle * CONTACT_STRIDE + 1]! < frame) lo = middle + 1
    else hi = middle
  }

  const next = lo * CONTACT_STRIDE
  const previous = next - CONTACT_STRIDE
  const nextStart = track[next] ?? Infinity
  const previousEnd = track[previous + 1] ?? -Infinity
  weights[at] = 1
  if (frame >= nextStart) {
    copyContact(track, next, out)
    return
  }

  // The previous hold lets go over its blend-out, the next settles over its blend-in.
  const blendOut = track[previous + CONTACT_BLEND_OUT] ?? 0
  const blendIn = track[next + CONTACT_BLEND_IN] ?? 0
  const gap = nextStart - previousEnd
  // Holds closer than their blends pass the effector straight from one to the next.
  if (gap <= (blendIn + blendOut) / 2) {
    const t = ease((frame - previousEnd) / gap)
    for (let axis = 0; axis < 3; axis++) {
      const from = track[previous + 2 + axis]!
      const to = track[next + 2 + axis]!
      out[axis] = from + (to - from) * t
    }
    fraction[0] = t
    blendRotation(out, 3, track, previous + 5, track, next + 5, fraction, 0)
    return
  }

  // Blends that would overlap shrink in proportion, so they meet between the holds.
  const scale = Math.min(1, gap / (blendIn + blendOut))
  const release = blendOut * scale
  const sincePrevious = frame - previousEnd
  if (sincePrevious < release) {
    copyContact(track, previous, out)
    weights[at] = ease(1 - sincePrevious / release)
    return
  }
  const settle = blendIn * scale
  const untilNext = nextStart - frame
  if (untilNext < settle) {
    copyContact(track, next, out)
    weights[at] = ease(1 - untilNext / settle)
    return
  }
  weights[at] = 0
}

/** The fraction a contact blends its rotation by, handed to `blendRotation` in memory. */
const fraction = new Float64Array(1)

function copyContact(track: Float64Array, offset: number, out: Float64Array): void {
  for (let i = 0; i < out.length; i++) out[i] = track[offset + 2 + i]!
}

function ease(t: number): number {
  return t * t * (3 - 2 * t)
}

/**
 * Blend the rotation at `from[a]` toward `to[b]` by the fraction at `fractions[f]`, the short
 * way round, into `out[offset]`. The fraction is read from memory: V8 would box a double
 * argument on the heap for a call it doesn't inline.
 */
export function blendRotation(
  out: Float64Array,
  offset: number,
  from: Float64Array,
  a: number,
  to: Float64Array,
  b: number,
  fractions: Float64Array,
  f: number,
): void {
  const t = fractions[f]!
  let dot = 0
  for (let i = 0; i < 4; i++) dot += from[a + i]! * to[b + i]!
  const weight = dot < 0 ? -t : t
  let lengthSquared = 0
  for (let i = 0; i < 4; i++) {
    const value = (1 - t) * from[a + i]! + weight * to[b + i]!
    out[offset + i] = value
    lengthSquared += value * value
  }
  const inverse = 1 / (Math.sqrt(lengthSquared) || 1)
  for (let i = 0; i < 4; i++) out[offset + i] = out[offset + i]! * inverse
}
