import { axisCurves, type AxisCurves, type KeyChannel, type KeyProperty } from '@dilemma/core'

const sampledCurves = new WeakMap<object, AxisCurves>()

/**
 * The axis curves of a channel, kept per channel. An edit leaves every other channel's object
 * as it was, so the timeline projects only the channel that changed, and a sampled channel is
 * projected once, not on every playhead step. The curves are for reading.
 */
export function sharedAxisCurves(
  channel: KeyChannel | undefined,
  property: KeyProperty,
): AxisCurves {
  if (!channel || channel.curves) return axisCurves(channel, property)
  let curves = sampledCurves.get(channel)
  if (!curves) sampledCurves.set(channel, (curves = axisCurves(channel, property)))
  return curves
}
