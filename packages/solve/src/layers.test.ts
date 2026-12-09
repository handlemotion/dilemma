import {
  layerKeyValue,
  MAX_LAYER_TURN,
  type Clip,
  type JointTrack,
  type TransformLayer,
} from '@dilemma/core'
import { describe, expect, it } from 'vitest'
import { sampleClip } from './pose.ts'
import { compileClip, LOCAL_STRIDE } from './skeleton.ts'

const s = Math.SQRT1_2
/** 90 degrees about Z. */
const quarterZ = [0, 0, s, s]
/** 90 degrees about X. */
const quarterX = [s, 0, 0, s]

const base: TransformLayer = {
  id: 'base',
  name: 'Base',
  muted: false,
  tracks: [
    {
      joint: 0,
      translations: { frames: [0], values: [1, 2, 3] },
      rotations: { frames: [0], values: quarterZ },
      scales: { frames: [0], values: [2, 2, 2] },
    },
  ],
}

function layer(fields: Partial<TransformLayer>, track: Omit<JointTrack, 'joint'>): TransformLayer {
  return { id: 'top', name: 'Top', muted: false, tracks: [{ joint: 0, ...track }], ...fields }
}

/** Joint 0's local transform at frame 0, sampled over a rest of identity. */
function sample(layers: TransformLayer[], tracks: JointTrack[] = []) {
  const clip: Clip = {
    id: 'c',
    name: 'c',
    characterId: 'x',
    fps: 30,
    start: 0,
    end: 10,
    layers,
    tracks,
  }
  const local = new Float64Array(LOCAL_STRIDE)
  local[6] = 1
  local.fill(1, 7)
  sampleClip(compileClip(clip, { count: 1, controlIds: [], effectors: [] }), 0, local)
  return {
    translation: [...local.subarray(0, 3)],
    rotation: [...local.subarray(3, 7)],
    scale: [...local.subarray(7, 10)],
  }
}

function key(value: number) {
  return [{ frame: 0, value, interpolation: 'linear' as const }]
}

function zTurn(degrees: number) {
  const half = (degrees * Math.PI) / 360
  return [0, 0, Math.sin(half), Math.cos(half)]
}

function expectClose(actual: number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length)
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 12))
}

describe('layer modes and weights', () => {
  it('gives the same pose as before when no layer sets a mode or weight', () => {
    const top = layer({}, { translations: { frames: [0, 10], values: [4, 0, 0, 8, 0, 0] } })
    const edit: JointTrack[] = [
      { joint: 0, scales: { curves: [[{ frame: 0, value: 3, interpolation: 'linear' }], [], []] } },
    ]
    const flattened = sample([], [...base.tracks, ...top.tracks, ...edit])
    expect(sample([base, top], edit)).toEqual(flattened)
  })

  it('blends an override layer at half weight from the pose below to its own value', () => {
    const top = layer(
      { weight: 0.5 },
      {
        translations: { frames: [0], values: [3, 4, 5] },
        rotations: { frames: [0], values: [0, 0, 0, 1] },
        scales: { frames: [0], values: [4, 4, 4] },
      },
    )
    const { translation, rotation, scale } = sample([base, top])
    expectClose(translation, [2, 3, 4])
    // Halfway along the shortest arc from 90 degrees about Z back to none.
    expectClose(rotation, [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)])
    expectClose(scale, [3, 3, 3])
  })

  it('leaves the pose below alone in a channel the layer does not key', () => {
    const below = sample([base])
    for (const fields of [{ weight: 0.5 }, { mode: 'additive' as const, weight: 0.5 }]) {
      const top = layer(fields, { translations: { frames: [0], values: [5, 5, 5] } })
      const { rotation, scale } = sample([base, top])
      expect(rotation).toEqual(below.rotation)
      expect(scale).toEqual(below.scale)
    }
  })

  it('keeps the pose below on the axes a weighted override curve leaves unkeyed', () => {
    const top = layer(
      { weight: 0.5 },
      { translations: { curves: [[{ frame: 0, value: 3, interpolation: 'linear' }], [], []] } },
    )
    expectClose(sample([base, top]).translation, [2, 2, 3])
  })

  it('adds an additive layer translation, rotation and scale as offsets', () => {
    const top = layer(
      { mode: 'additive' },
      {
        translations: { frames: [0], values: [0.5, 0, -1] },
        rotations: { frames: [0], values: quarterX },
        scales: { frames: [0], values: [1.5, 1, 0.5] },
      },
    )
    const { translation, rotation, scale } = sample([base, top])
    expectClose(translation, [1.5, 2, 2])
    // The layer turns after the rotation below: 90 about Z, then 90 about the joint's own X.
    expectClose(rotation, [0.5, 0.5, 0.5, 0.5])
    expectClose(scale, [3, 2, 1])
  })

  it('scales an additive offset by the layer weight', () => {
    const top = layer(
      { mode: 'additive', weight: 0.5 },
      {
        translations: { frames: [0], values: [2, 0, 0] },
        rotations: { frames: [0], values: quarterZ },
        scales: { frames: [0], values: [3, 3, 3] },
      },
    )
    const { translation, rotation, scale } = sample([base, top])
    expectClose(translation, [2, 2, 3])
    // 90 about Z, plus half of another 90.
    expectClose(rotation, [0, 0, Math.sin((3 * Math.PI) / 8), Math.cos((3 * Math.PI) / 8)])
    expectClose(scale, [4, 4, 4])
  })

  it("reads an additive curve layer's unkeyed axes as no offset", () => {
    const top = layer(
      { mode: 'additive' },
      {
        translations: { curves: [key(1), [], []] },
        rotations: { curves: [key(90), [], []] },
        scales: { curves: [[], key(2), []] },
      },
    )
    const { translation, rotation, scale } = sample([base, top])
    expectClose(translation, [2, 2, 3])
    expectClose(rotation, [0.5, 0.5, 0.5, 0.5])
    expectClose(scale, [2, 4, 2])
  })

  it('changes nothing with an additive or override layer at weight 0', () => {
    const below = sample([base])
    for (const fields of [{ mode: 'additive' as const }, {}]) {
      const top = layer(
        { ...fields, weight: 0 },
        {
          translations: { frames: [0], values: [9, 9, 9] },
          rotations: { frames: [0], values: quarterX },
          scales: { frames: [0], values: [5, 5, 5] },
        },
      )
      expect(sample([base, top])).toEqual(below)
    }
  })

  it('lets the editing pass override an additive layer below it', () => {
    const top = layer({ mode: 'additive' }, { translations: { frames: [0], values: [1, 1, 1] } })
    const edit: JointTrack[] = [{ joint: 0, translations: { frames: [0], values: [7, 8, 9] } }]
    expect(sample([base, top], edit).translation).toEqual([7, 8, 9])
  })

  it('plays back what a weighted layer keys, capping a turn past its reach', () => {
    const below = sample([base]).rotation
    const turned = (degrees: number) => {
      const [x, y, z, w] = below
      const [, , c, d] = zTurn(degrees)
      // below × a turn about Z
      return [x! * d! + y! * c!, y! * d! - x! * c!, w! * c! + z! * d!, w! * d! - z! * c!]
    }
    for (const mode of ['additive', 'override'] as const) {
      for (const [degrees, played] of [
        [60, 60],
        [120, MAX_LAYER_TURN / 2],
      ]) {
        const { value } = layerKeyValue(mode, 'rotations', below, turned(degrees!), 0.5)
        const top = layer(
          { weight: 0.5, ...(mode === 'additive' && { mode }) },
          { rotations: { frames: [0], values: value } },
        )
        expectClose(sample([base, top]).rotation, turned(played!))
      }
    }
  })
})

it('blends a weighted layer a few degrees off the pose below by a true slerp, so its key lands', () => {
  // A 0.9 degree turn at weight 0.3 keys a 3 degree offset. Blending it back must land on the
  // 0.9 degrees exactly, which a normalized lerp misses.
  const half = (0.45 * Math.PI) / 180
  const shown = [Math.sin(half), 0, 0, Math.cos(half)]
  const below = [0, 0, 0, 1]
  const { value } = layerKeyValue('override', 'rotations', below, shown, 0.3)
  const clip: Clip = {
    id: 'c',
    name: 'C',
    characterId: 'r',
    fps: 30,
    start: 0,
    end: 0,
    tracks: [],
    layers: [
      {
        id: 'top',
        name: 'Top',
        muted: false,
        weight: 0.3,
        tracks: [{ joint: 0, rotations: { frames: [0], values: [...value] } }],
      },
    ],
  }
  const local = new Float64Array(LOCAL_STRIDE)
  local.set([0, 0, 0, 0, 0, 0, 1, 1, 1, 1])
  sampleClip(compileClip(clip, { count: 1, controlIds: [], effectors: [] }), 0, local)
  shown.forEach((component, i) => expect(Math.abs(local[3 + i]! - component)).toBeLessThan(1e-14))
})
