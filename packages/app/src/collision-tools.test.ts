import {
  emptyDocument,
  type Character,
  type Clip,
  type DilemmaDocument,
  type Quat,
  type Rig,
  type Vec3,
} from '@dilemma/core'
import { createPrimitive, primitiveAssets } from '@dilemma/io'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const exported: ArrayBuffer[] = []
vi.stubGlobal('window', {
  dilemma: {
    platform: 'darwin',
    setDirty: () => {},
    discardRecovery: () => {},
    exportGlb: async (bytes: ArrayBuffer) => {
      exported.push(bytes)
      return '/tmp/out.glb'
    },
  },
  devicePixelRatio: 1,
})
afterAll(() => {
  vi.unstubAllGlobals()
})

const { exportAnimation } = await import('./actions.ts')
const { editor } = await import('./editor.ts')
const tools = await import('./collision-tools.ts')
const { useUi } = await import('./ui-store.ts')

const identity: Quat = [0, 0, 0, 1]
const joint = (name: string, parent: number, translation: Vec3) => ({
  id: name,
  name,
  parent,
  rest: { translation, rotation: [...identity] as Quat, scale: [1, 1, 1] as Vec3 },
})

/** Hips, one leg with a toe, one arm with two fingers. */
const rig: Rig = {
  confirmed: true,
  components: [
    { id: 'spine', type: 'spine', name: 'Spine', joints: [0] },
    { id: 'leg.L', type: 'limb', name: 'Left leg', joints: [1, 2, 3], end: 'foot' },
    { id: 'toe.L', type: 'chain', name: 'Toes', joints: [4] },
    { id: 'arm.L', type: 'limb', name: 'Left arm', joints: [5, 6, 7], end: 'hand' },
    { id: 'index.L', type: 'chain', name: 'Index', joints: [8, 9] },
    { id: 'thumb.L', type: 'chain', name: 'Thumb', joints: [10, 11] },
  ],
}
const hero: Character = {
  id: 'hero',
  name: 'Hero',
  source: { uri: 'hero.glb' },
  skeleton: {
    joints: [
      joint('hips', -1, [0, 1, 0]),
      joint('thigh', 0, [0.1, -0.05, 0]),
      joint('shin', 1, [0, -0.45, 0.02]),
      joint('foot', 2, [0, -0.42, -0.02]),
      joint('toe', 3, [0, -0.06, 0.12]),
      joint('upperArm', 0, [0.2, 0.4, 0]),
      joint('foreArm', 5, [0.27, 0, -0.02]),
      joint('hand', 6, [0.25, 0, 0.02]),
      joint('index1', 7, [0.08, 0, 0.02]),
      joint('index2', 8, [0.03, 0, 0]),
      joint('thumb1', 7, [0.02, 0, 0.03]),
      joint('thumb2', 10, [0.03, 0, 0.01]),
    ],
  },
  rig,
}
const ball = createPrimitive('sphere', 'Ball')
const crate = createPrimitive('cube', 'Crate')

function scene(): DilemmaDocument {
  const sink: Clip = {
    id: 'sink',
    name: 'Sink',
    characterId: crate.id,
    fps: 30,
    start: 0,
    end: 10,
    // The crate sinks 80 cm into the ground by frame 10.
    tracks: [{ joint: 0, translations: { frames: [0, 10], values: [0, 0.5, 0, 0, -0.3, 0] } }],
  }
  return { ...emptyDocument(), characters: [hero, ball, crate], clips: [sink] }
}

const collisions = (id: string) =>
  editor.getState().doc.clips.find(({ characterId }) => characterId === id)?.collisions ?? []

beforeEach(() => {
  editor.load(scene())
  useUi.getState().setError(null)
})

describe('Collide with Ground', () => {
  it('keeps every foot and its toes up when the hips are picked, once', () => {
    editor.select([{ characterId: 'hero', joint: 0, control: 'spine/hips' }])
    expect(tools.groundBlocked(editor.getState())).toBeUndefined()
    tools.collideWithGround()
    expect(collisions('hero')).toEqual([
      expect.objectContaining({
        parts: ['leg.L', 'toe.L'],
        target: { kind: 'ground', height: 0 },
        mode: 'push',
      }),
    ])
    expect(tools.groundBlocked(editor.getState())).toBe('This already collides with the ground')
    // A hand joins the same ground collision rather than adding a second one.
    editor.select([{ characterId: 'hero', joint: 7, control: 'arm.L/ik' }])
    tools.collideWithGround()
    expect(collisions('hero')).toHaveLength(1)
    expect(collisions('hero')[0]!.parts).toEqual(['leg.L', 'toe.L', 'arm.L'])
    editor.undo()
    expect(collisions('hero')[0]!.parts).toEqual(['leg.L', 'toe.L'])
  })

  it('lifts a picked cube as a whole, and says what to pick otherwise', () => {
    editor.select([])
    expect(tools.groundBlocked(editor.getState())).toMatch(/Select/)
    editor.select([
      { characterId: 'hero', joint: 0 },
      { characterId: crate.id, joint: 0 },
    ])
    expect(tools.groundBlocked(editor.getState())).toMatch(/Select/)
    editor.select([{ characterId: crate.id, joint: 0 }])
    tools.collideWithGround()
    expect(collisions(crate.id)).toEqual([expect.objectContaining({ parts: [] })])
  })

  it('bakes into the export, so the file plays as the viewport shows it', async () => {
    editor.select([{ characterId: crate.id, joint: 0 }])
    tools.collideWithGround()
    useUi.getState().setAssets(new Map([[crate.id, primitiveAssets(crate)]]))
    editor.setPlayhead({ clipId: 'sink', frame: 0 })
    exported.length = 0
    await exportAnimation('glb')
    expect(useUi.getState().error).toBeNull()
    const heights = translationHeights(exported[0]!)
    // Keyed down to -0.3, the unit cube still rests on the ground at 0.5.
    expect(Math.min(...heights)).toBeCloseTo(0.5, 5)
    expect(heights[0]).toBeCloseTo(0.5, 5)
  })
})

describe('Wrap Around Object', () => {
  it('wraps all of a hand’s fingers around the picked ball, in either pick order', () => {
    editor.select([
      { characterId: ball.id, joint: 0 },
      { characterId: 'hero', joint: 7, control: 'arm.L/ik' },
    ])
    expect(tools.wrapBlocked(editor.getState())).toBeUndefined()
    tools.wrapAroundObject()
    const [wrap] = collisions('hero')
    expect(wrap).toMatchObject({
      parts: ['index.L', 'thumb.L'],
      target: { kind: 'object', id: ball.id },
      mode: 'wrap',
    })
    expect(wrap!.thickness).toBeGreaterThan(0.002)
    expect(wrap!.thickness).toBeLessThan(0.03)
    expect(tools.wrapBlocked(editor.getState())).toMatch(/already/)
  })

  it('wraps one picked finger, and needs a cube or sphere', () => {
    editor.select([{ characterId: 'hero', joint: 8, control: 'index.L/1' }])
    expect(tools.wrapBlocked(editor.getState())).toMatch(/Select/)
    editor.select([
      { characterId: 'hero', joint: 8, control: 'index.L/1' },
      { characterId: crate.id, joint: 0 },
    ])
    tools.wrapAroundObject()
    expect(collisions('hero')[0]!.parts).toEqual(['index.L'])
  })

  it('edits, keys and removes a collision from the inspector', () => {
    editor.select([
      { characterId: 'hero', joint: 7, control: 'arm.L/ik' },
      { characterId: ball.id, joint: 0 },
    ])
    tools.wrapAroundObject()
    const clip = editor.getState().doc.clips.find(({ characterId }) => characterId === 'hero')!
    const wrap = collisions('hero')[0]!
    tools.editCollision(clip.id, { ...wrap, mode: 'push', thickness: 0.004 })
    editor.setPlayhead({ clipId: clip.id, frame: 6 })
    tools.keyCollisionWeight(clip.id, wrap.id, 0)
    expect(collisions('hero')[0]).toMatchObject({
      mode: 'push',
      thickness: 0.004,
      weight: [{ frame: 6, value: 0 }],
    })
    // A thickness past the limit is refused with a message, and nothing changes.
    tools.editCollision(clip.id, { ...wrap, thickness: 5 })
    expect(useUi.getState().error).toMatch(/thickness/)
    expect(collisions('hero')[0]!.thickness).toBe(0.004)
    tools.removeCollision(clip.id, wrap.id)
    expect(collisions('hero')).toEqual([])
  })
})

/** The Y of every translation sample in a GLB's first animation. */
function translationHeights(bytes: ArrayBuffer): number[] {
  const view = new DataView(bytes)
  const jsonLength = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)))
  const binStart = 20 + jsonLength + 8
  const animation = json.animations[0]
  const channel = animation.channels.find(
    ({ target }: { target: { path: string } }) => target.path === 'translation',
  )
  const accessor = json.accessors[animation.samplers[channel.sampler].output]
  const bufferView = json.bufferViews[accessor.bufferView]
  const start = binStart + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  const values = new Float32Array(bytes.slice(start, start + accessor.count * 12))
  return Array.from({ length: accessor.count }, (_, i) => values[i * 3 + 1]!)
}
