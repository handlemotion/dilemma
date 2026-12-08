import { expect, it } from 'vitest'
import { setLayerMode, setLayerWeight, setTransformKeys } from './commands.ts'
import { layerKeyValue, MAX_LAYER_TURN } from './pose.ts'
import { DOCUMENT_VERSION, emptyDocument, type Character, type Clip } from './document.ts'
import { Editor } from './editor.ts'
import { DocumentVersionError, migrate } from './migrate.ts'

const character: Character = {
  id: 'a',
  name: 'a',
  source: { uri: 'a.glb' },
  skeleton: {
    joints: [
      {
        id: 'j0',
        name: 'j0',
        parent: -1,
        // Rested at -170 degrees about Z, so a key that unwraps against the rest lands near it.
        rest: { translation: [0, 0, 0], rotation: zTurn(-170), scale: [1, 1, 1] },
      },
    ],
  },
}

function zTurn(degrees: number): [number, number, number, number] {
  const half = (degrees * Math.PI) / 360
  return [0, 0, Math.sin(half), Math.cos(half)]
}

const clip: Clip = {
  id: 'c',
  name: 'c',
  characterId: 'a',
  fps: 30,
  start: 0,
  end: 10,
  tracks: [],
  layers: [{ id: 'polish', name: 'Polish', muted: false, tracks: [] }],
}

function editor() {
  return new Editor({ ...emptyDocument(), characters: [character], clips: [structuredClone(clip)] })
}

const layerOf = (e: Editor) => e.getState().doc.clips[0]!.layers![0]!

it('makes a layer additive and back as undoable steps', () => {
  const e = editor()
  const before = e.getState().doc
  e.run(setLayerMode('c', 'polish', 'additive'))
  expect(layerOf(e).mode).toBe('additive')
  e.run(setLayerMode('c', 'polish', 'override'))
  expect(layerOf(e)).not.toHaveProperty('mode')
  e.undo()
  expect(layerOf(e).mode).toBe('additive')
  e.undo()
  expect(e.getState().doc).toEqual(before)
  expect(() => e.run(setLayerMode('c', 'missing', 'additive'))).toThrow('Missing animation layer')
})

it('sets a layer weight from 0 to 1 and saves full weight as no weight at all', () => {
  const e = editor()
  const before = e.getState().doc
  e.run(setLayerWeight('c', 'polish', 0.25))
  expect(layerOf(e).weight).toBe(0.25)
  e.run(setLayerWeight('c', 'polish', 1))
  expect(layerOf(e)).not.toHaveProperty('weight')
  e.undo()
  e.undo()
  expect(e.getState().doc).toEqual(before)
  for (const weight of [-0.1, 1.5, Number.NaN])
    expect(() => e.run(setLayerWeight('c', 'polish', weight))).toThrow('from 0 to 1')
})

/** Key a 170 degree turn about Z into a rotation curve layer, and read back its Z key. */
function keyedZ(mode?: 'additive') {
  const curves = { curves: [[], [], []] as [[], [], []] }
  const layer = {
    ...clip.layers![0]!,
    ...(mode && { mode }),
    tracks: [{ joint: 0, rotations: curves }],
  }
  const e = new Editor({
    ...emptyDocument(),
    characters: [character],
    clips: [{ ...clip, layers: [layer] }],
  })
  const key = { joint: 0, key: { channel: 'rotations' as const, value: zTurn(170) } }
  e.run(setTransformKeys('c', 4, [key], [], undefined, 'polish'))
  return layerOf(e).tracks[0]!.rotations!.curves![2][0]!.value
}

it('keys an additive layer rotation curve against no turn rather than the rest pose', () => {
  const keyed = keyedZ
  expect(keyed('additive')).toBeCloseTo(170, 9)
})

it('loads a version-15 scene with its layers overriding at full weight', () => {
  const layers = [
    {
      id: 'pass',
      name: 'Pass',
      muted: false,
      tracks: [{ joint: 0, translations: { frames: [0], values: [1, 2, 3] } }],
    },
  ]
  const raw = {
    version: 15,
    sceneTiming: { fps: 30, start: 0, end: 10 },
    characters: [character],
    clips: [{ ...clip, layers }],
    shots: [{ id: 'shot-1', name: 'SH010', start: 0, end: 10 }],
  }
  const doc = migrate(structuredClone(raw))
  expect(doc.version).toBe(DOCUMENT_VERSION)
  expect(doc.clips[0]?.layers).toEqual(layers)
})

function stored(layer: Record<string, unknown>) {
  return {
    ...emptyDocument(),
    characters: [character],
    clips: [{ ...clip, layers: [{ ...clip.layers![0], ...layer }] }],
  }
}

it('rejects a layer with an unknown mode or a weight outside 0 to 1', () => {
  expect(migrate(stored({ mode: 'additive', weight: 0.5 })).clips[0]?.layers?.[0]).toMatchObject({
    mode: 'additive',
    weight: 0.5,
  })
  for (const layer of [{ mode: 'override' }, { weight: 2 }, { weight: -1 }, { weight: '1' }])
    expect(() => migrate(stored(layer))).toThrow(DocumentVersionError)
})

/** Keys a position or scale into a half-weight layer of the given mode. */
function halfWeightKey(mode: 'additive' | 'override') {
  return (channel: 'translations' | 'scales', below: number[], shown: number[]) =>
    layerKeyValue(mode, channel, below, shown, 0.5).value
}

function expectTurn(actual: readonly number[], degrees: number) {
  zTurn(degrees).forEach((value, axis) => expect(actual[axis]).toBeCloseTo(value, 12))
}

it('keys an additive offset that puts a channel back where it was shown', () => {
  const key = halfWeightKey('additive')
  expect(key('translations', [1, 2, 3], [2, 2, 1])).toEqual([2, 0, -4])
  expect(key('scales', [2, 1, 0], [3, 1, 5])).toEqual([2, 1, 1])
  // Shown at 30 degrees over 20 below: 10 more, which a half-weight layer keys as 20.
  expectTurn(layerKeyValue('additive', 'rotations', zTurn(20), zTurn(30), 0.5).value, 20)
  // At weight 0 nothing shows, so the layer keeps the whole offset.
  expect(layerKeyValue('additive', 'translations', [1, 2, 3], [2, 2, 1], 0).value).toEqual([
    1, 0, -2,
  ])
})

it('keys a weighted override layer past the shown pose so its blend lands there', () => {
  const key = halfWeightKey('override')
  expect(key('translations', [0, 1, 0], [2, 1, -1])).toEqual([4, 1, -2])
  expect(key('scales', [2, 1, 1], [3, 1, 1])).toEqual([4, 1, 1])
  expectTurn(layerKeyValue('override', 'rotations', zTurn(20), zTurn(30), 0.5).value, 40)
  // At full weight, or at weight 0, an override layer keys the pose as shown.
  for (const weight of [1, 0])
    expect(layerKeyValue('override', 'translations', [0, 0, 0], [2, 1, 0], weight).value).toEqual([
      2, 1, 0,
    ])
})

it('caps a turn a weighted layer cannot blend to, and says so', () => {
  // A half-weight layer shows half its turn, and the blend takes the short way round, so +120
  // would need a 240 degree key that blends back as -60.
  for (const mode of ['additive', 'override'] as const) {
    const { value, clamped } = layerKeyValue(mode, 'rotations', zTurn(0), zTurn(120), 0.5)
    expect(clamped).toBe(true)
    expectTurn(value, MAX_LAYER_TURN)
    expect(layerKeyValue(mode, 'rotations', zTurn(0), zTurn(80), 0.5).clamped).toBe(false)
  }
  // At full weight there is no blend, so any turn keys as it is.
  expect(layerKeyValue('additive', 'rotations', zTurn(0), zTurn(179.9), 1).clamped).toBe(false)
})
