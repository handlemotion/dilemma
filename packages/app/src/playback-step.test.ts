import { describe, expect, it } from 'vitest'
import { stepPlayback, type PlaybackOptions } from './playback-step.ts'

const at24: PlaybackOptions = {
  start: 0,
  end: 47,
  fps: 24,
  speed: 1,
  loop: true,
  everyFrame: false,
}

/** Ticks of the given lengths in seconds from frame 0, and the frames each shows. */
function play(ticks: number[], options: PlaybackOptions) {
  let offset = 0
  return ticks.map((seconds) => {
    const step = stepPlayback(offset, seconds, options)
    offset = step.offset
    return step
  })
}

describe('stepPlayback', () => {
  it('keeps wall-clock speed in real time by skipping frames', () => {
    const steps = play([0.125, 0.125], at24)
    expect(steps.map((step) => step.frame)).toEqual([3, 6])
    expect(steps.map((step) => step.advanced)).toEqual([3, 3])
  })

  it('shows every frame once per slow tick and falls behind instead', () => {
    const steps = play([0.125, 0.125, 0.125], { ...at24, everyFrame: true })
    expect(steps.map((step) => step.frame)).toEqual([1, 2, 3])
    expect(steps.every((step) => step.advanced === 1)).toBe(true)
  })

  it('plays every frame at the frame rate when ticks keep up', () => {
    // A 60 Hz display at 24 fps: a second of ticks, and one more for rounding, shows 24 frames.
    const steps = play(Array<number>(61).fill(1 / 60), { ...at24, everyFrame: true })
    const shown = steps.filter((step) => step.advanced > 0).map((step) => step.frame)
    expect(shown).toEqual(Array.from({ length: 24 }, (_, i) => i + 1))
    expect(Math.max(...steps.map((step) => step.advanced))).toBe(1)
  })

  it('does not burst to catch up after a stall in every-frame mode', () => {
    const steps = play([2, 1 / 60, 1 / 60], { ...at24, everyFrame: true })
    expect(steps.map((step) => step.advanced)).toEqual([1, 0, 0])
  })

  it('wraps a loop within the range and counts frames across the wrap', () => {
    const range = { ...at24, start: 10, end: 13 }
    const steps = play([3 / 24, 2 / 24], range)
    expect(steps.map((step) => step.frame)).toEqual([13, 11])
    expect(steps[1]!.advanced).toBe(2)
    const once = play([1 / 24, 1 / 24, 1 / 24, 1 / 24], { ...range, everyFrame: true })
    expect(once.map((step) => step.frame)).toEqual([11, 12, 13, 10])
  })

  it('stops on the last frame when playing once', () => {
    const steps = play([1 / 24, 1 / 24, 1 / 24], { ...at24, end: 1, loop: false })
    expect(steps.map((step) => [step.frame, step.finished])).toEqual([
      [1, false],
      [1, true],
      [1, true],
    ])
    expect(steps[1]!.advanced).toBe(0)
    const skipped = stepPlayback(0, 10, { ...at24, end: 1, loop: false })
    expect([skipped.frame, skipped.advanced, skipped.finished]).toEqual([1, 1, true])
  })

  it('scales both modes by the playback speed', () => {
    expect(play([0.25], { ...at24, speed: 0.5 })[0]!.frame).toBe(3)
    const half = play(Array<number>(4).fill(1 / 24), { ...at24, speed: 0.5, everyFrame: true })
    expect(half.map((step) => step.frame)).toEqual([0, 1, 1, 2])
  })

  it('ignores a clock that runs backwards', () => {
    expect(stepPlayback(2.5, -1, at24)).toEqual({
      offset: 2.5,
      frame: 2,
      advanced: 0,
      finished: false,
    })
  })
})
