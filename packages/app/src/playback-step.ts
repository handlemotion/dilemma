/** What playback covers and how it moves. Frames are scene frames, inclusive. */
export interface PlaybackOptions {
  start: number
  end: number
  fps: number
  speed: number
  loop: boolean
  /** Show every frame, one per tick at most, and fall behind wall-clock time rather than skip. */
  everyFrame: boolean
}

export interface PlaybackStep {
  /** Frames played past `start`, fractional between frames. Carried to the next tick. */
  offset: number
  /** The frame to show. */
  frame: number
  /** Whole frames moved this tick, through a loop's wrap. More than one means frames were skipped. */
  advanced: number
  /** Playing once and past the last frame: stop. */
  finished: boolean
}

/**
 * One playback tick. Real time moves by the wall-clock time since the last tick and skips the
 * frames it had no tick for. Every frame moves at the same rate but never more than one frame a
 * tick, keeping less than a frame of the time it is owed, so a slow tick plays late, not skipped.
 */
export function stepPlayback(
  offset: number,
  elapsedSeconds: number,
  { start, end, fps, speed, loop, everyFrame }: PlaybackOptions,
): PlaybackStep {
  const length = end - start + 1
  const from = Math.floor(offset)
  const due = offset + Math.max(0, elapsedSeconds) * fps * speed
  let next = everyFrame && Math.floor(due) > from ? from + 1 + (due - Math.floor(due)) : due
  const finished = !loop && next >= length
  const reached = finished ? length - 1 : Math.floor(next)
  if (loop) next %= length
  return {
    offset: next,
    frame: Math.min(end, start + Math.floor(next)),
    advanced: Math.max(0, reached - from),
    finished,
  }
}
