import { describe, expect, it } from 'vitest'
import type { Clip, CurveKey } from '@dilemma/core'
import { changedFrames } from './clip-dirty.ts'

const key = (frame: number, value: number): CurveKey => ({ frame, value, interpolation: 'linear' })
const clip = (keys: CurveKey[]): Clip => ({
  id: 'c',
  name: 'c',
  characterId: 'x',
  fps: 24,
  start: 0,
  end: 100,
  tracks: [{ joint: 1, translations: { curves: [keys, [], []] } }],
})

describe('changedFrames', () => {
  const keys = [0, 10, 20, 30, 40, 50, 60].map((frame) => key(frame, frame))
  it('is empty for the same clip', () => {
    const same = clip(keys)
    expect(changedFrames(same, { ...same })).toBeNull()
  })
  it('spans two keys either side of an edited key', () => {
    const moved = keys.map((k) => (k.frame === 30 ? key(30, 99) : k))
    expect(changedFrames(clip(keys), clip(moved))).toEqual([10, 50])
  })
  it('is open at the ends of the clip', () => {
    const moved = keys.map((k) => (k.frame === 0 ? key(0, 99) : k))
    expect(changedFrames(clip(keys), clip(moved))).toEqual([-Infinity, 20])
  })
  it('is every frame for a change it does not narrow', () => {
    expect(changedFrames(clip(keys), { ...clip(keys), end: 90 })).toEqual([-Infinity, Infinity])
  })
})
