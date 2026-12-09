/**
 * Write `Math.hypot` of `values[offset..offset + count)` to `out[at]`, equal to it bit for bit.
 * V8's builtin allocates an array of its arguments and a boxed result on every call, and V8 boxes
 * any double passed to or returned from a call it doesn't inline, so a per-frame solve measures
 * lengths here, with every number in memory. It runs V8's algorithm step for step: an infinite
 * value wins over NaN, then each value is divided by the largest magnitude and the squares are
 * added in order with Kahan summation. `out` may be `values`, at any slot.
 */
export function hypotInto(
  values: Float64Array,
  offset: number,
  count: number,
  out: Float64Array,
  at: number,
): void {
  let max = 0
  let nan = false
  for (let i = offset; i < offset + count; i++) {
    const magnitude = Math.abs(values[i]!)
    if (Number.isNaN(magnitude)) nan = true
    else if (magnitude > max) max = magnitude
  }
  if (max === Infinity || nan || max === 0) {
    out[at] = max === Infinity ? Infinity : nan ? NaN : 0
    return
  }
  let sum = 0
  let compensation = 0
  for (let i = offset; i < offset + count; i++) {
    const scaled = Math.abs(values[i]!) / max
    const summand = scaled * scaled - compensation
    const preliminary = sum + summand
    compensation = preliminary - sum - summand
    sum = preliminary
  }
  out[at] = Math.sqrt(sum) * max
}
