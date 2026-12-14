import type { Clip, JointTrack, KeyChannel } from '@dilemma/core'

/** The frames an edit can change, inclusive, or every frame. */
export type Span = readonly [number, number]
const ALL: Span = [-Infinity, Infinity]
const NONE = null

const merge = (a: Span | null, b: Span | null): Span | null =>
  !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.max(a[1], b[1])]

/**
 * The span of frames between two lists of keys that differ: the changed keys, and two keys of
 * margin on each side, since a key's handles read its neighbours.
 */
function listSpan(
  before: readonly string[],
  after: readonly string[],
  beforeFrames: ArrayLike<number>,
  afterFrames: ArrayLike<number>,
): Span | null {
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  if (head === before.length && head === after.length) return NONE
  let tail = 0
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++
  const lo = head >= 2 ? beforeFrames[head - 2]! : -Infinity
  const hi = Math.max(
    beforeFrames[before.length - tail + 1] ?? Infinity,
    afterFrames[after.length - tail + 1] ?? Infinity,
  )
  return [lo, hi]
}

function channelKeys(channel: KeyChannel): { lists: string[][]; frames: number[][] } {
  if (channel.curves)
    return {
      lists: channel.curves.map((keys) => keys.map((key) => JSON.stringify(key))),
      frames: channel.curves.map((keys) => keys.map(({ frame }) => frame)),
    }
  const width = channel.frames.length ? channel.values.length / channel.frames.length : 0
  return {
    lists: [
      channel.frames.map((frame, k) =>
        JSON.stringify([frame, channel.values.slice(k * width, (k + 1) * width)]),
      ),
    ],
    frames: [[...channel.frames]],
  }
}

function channelSpan(a: KeyChannel | undefined, b: KeyChannel | undefined): Span | null {
  if (a === b) return NONE
  if (!a || !b || Boolean(a.curves) !== Boolean(b.curves)) return ALL
  const x = channelKeys(a)
  const y = channelKeys(b)
  let span: Span | null = NONE
  for (let i = 0; i < x.lists.length; i++)
    span = merge(span, listSpan(x.lists[i]!, y.lists[i]!, x.frames[i]!, y.frames[i]!))
  return span
}

function tracksSpan(a: JointTrack[], b: JointTrack[]): Span | null {
  if (a === b) return NONE
  if (a.length !== b.length) return ALL
  let span: Span | null = NONE
  for (let i = 0; i < a.length; i++) {
    const [p, q] = [a[i]!, b[i]!]
    if (p === q) continue
    if (p.joint !== q.joint) return ALL
    for (const channel of ['translations', 'rotations', 'scales'] as const)
      span = merge(span, channelSpan(p[channel], q[channel]))
  }
  return span
}

/**
 * The frames whose pose can differ between two versions of a clip. Only keyed channels (joint
 * tracks, layer tracks, rig controls, limb targets) are narrowed; any other change is every frame.
 */
export function changedFrames(before: Clip, after: Clip): Span | null {
  if (before === after) return NONE
  const keys = new Set([...Object.keys(before), ...Object.keys(after)] as (keyof Clip)[])
  for (const key of ['tracks', 'layers', 'controls', 'limb'] as const) keys.delete(key)
  for (const key of keys) if (before[key] !== after[key]) return ALL
  let span = tracksSpan(before.tracks, after.tracks)
  const [a, b] = [before.layers ?? [], after.layers ?? []]
  if (a !== b) {
    if (a.length !== b.length) return ALL
    for (let i = 0; i < a.length; i++) {
      const [p, q] = [a[i]!, b[i]!]
      if (p === q) continue
      for (const key of new Set([...Object.keys(p), ...Object.keys(q)]) as Set<keyof typeof p>)
        if (key !== 'tracks' && p[key] !== q[key]) return ALL
      span = merge(span, tracksSpan(p.tracks, q.tracks))
    }
  }
  if (before.controls !== after.controls) {
    const [p, q] = [before.controls ?? {}, after.controls ?? {}]
    for (const id of new Set([...Object.keys(p), ...Object.keys(q)]) as Set<keyof typeof p>)
      span = merge(span, channelSpan(p[id], q[id]))
  }
  if (before.limb !== after.limb) {
    if (!before.limb || !after.limb || before.limb.tip !== after.limb.tip) return ALL
    span = merge(span, channelSpan(before.limb.targets, after.limb.targets))
  }
  return span
}
