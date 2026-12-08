import { type Clip, type Contact } from '@dilemma/core'
import { describe, expect, it } from 'vitest'
import { sampleContact } from './contacts.ts'
import { compileClip } from './skeleton.ts'

const identity = [0, 0, 0, 1] as const

function plant(id: string, start: number, end: number, x: number, blends: Partial<Contact> = {}) {
  return {
    id,
    effector: 'leg.L/ik',
    start,
    end,
    anchor: { position: [x, 0, 0], rotation: [...identity] },
    ...blends,
  } satisfies Contact
}

function track(...contacts: Contact[]): Float64Array {
  const clip: Clip = {
    id: 'c',
    name: 'c',
    characterId: 'x',
    fps: 30,
    start: 0,
    end: 60,
    tracks: [],
  }
  return compileClip({ ...clip, contacts }, { count: 1, controlIds: [], effectors: ['leg.L/ik'] })
    .contacts[0]!
}

/** The hold's weight and the x it holds at each frame. */
function sample(data: Float64Array, frame: number): [number, number] {
  const out = new Float64Array(7)
  const weight = new Float64Array(1)
  sampleContact(data, frame, out, weight, 0)
  return [weight[0]!, out[0]!]
}

describe('contact blends', () => {
  it('settles over its own blend-in and lets go over its own blend-out', () => {
    const data = track(plant('a', 10, 20, 0, { blendIn: 2, blendOut: 8 }))
    expect(sample(data, 7)[0]).toBe(0)
    expect(sample(data, 8)[0]).toBe(0)
    expect(sample(data, 9)[0]).toBeCloseTo(0.5, 12)
    expect(sample(data, 10)[0]).toBe(1)
    expect(sample(data, 20)[0]).toBe(1)
    expect(sample(data, 24)[0]).toBeCloseTo(0.5, 12)
    expect(sample(data, 27)[0]).toBeGreaterThan(0)
    expect(sample(data, 28)[0]).toBe(0)
  })

  it('blends over four frames when a contact names no length', () => {
    const data = track(plant('a', 10, 20, 0))
    expect(sample(data, 6)[0]).toBe(0)
    expect(sample(data, 8)[0]).toBeCloseTo(0.5, 12)
    expect(sample(data, 22)[0]).toBeCloseTo(0.5, 12)
    expect(sample(data, 24)[0]).toBe(0)
  })

  it('snaps on and off with a blend of 0', () => {
    const data = track(plant('a', 10, 20, 0, { blendIn: 0, blendOut: 0 }))
    expect(sample(data, 9.999)[0]).toBe(0)
    expect(sample(data, 10)[0]).toBe(1)
    expect(sample(data, 20)[0]).toBe(1)
    expect(sample(data, 20.001)[0]).toBe(0)
  })

  it('hands off directly between holds closer than their blends', () => {
    // Blending out over 2 and in over 10 hands off across any gap up to 6 frames.
    const data = track(
      plant('a', 0, 10, 0, { blendOut: 2 }),
      plant('b', 15, 20, 1, { blendIn: 10 }),
    )
    for (const frame of [10.5, 12.5, 14.5]) expect(sample(data, frame)[0]).toBe(1)
    expect(sample(data, 12.5)[1]).toBeCloseTo(0.5, 12)
    expect(sample(data, 11)[1]).toBeLessThan(0.5)
    expect(sample(data, 14)[1]).toBeGreaterThan(0.5)
  })

  it('shrinks overlapping blends in proportion so they meet between the holds', () => {
    // A 6-frame gap is shorter than 2 + 6 frames of blend: the release takes 1.5, the settle 4.5.
    const data = track(plant('a', 0, 10, 0, { blendOut: 2 }), plant('b', 16, 20, 1, { blendIn: 6 }))
    expect(sample(data, 10.75)).toEqual([0.5, 0])
    expect(sample(data, 11.5)[0]).toBe(0)
    expect(sample(data, 13.75)).toEqual([0.5, 1])
  })
})
