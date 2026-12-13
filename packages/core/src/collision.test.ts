import { describe, expect, it } from 'vitest'
import { collisionWeightAt, colliderShape, validCollisions, type Collision } from './collision.ts'
import { removeCharacter, setCollision, setCollisionWeightKey, setRig } from './commands.ts'
import {
  DOCUMENT_VERSION,
  emptyDocument,
  layerTransformClips,
  type Character,
  type Clip,
  type DilemmaDocument,
} from './document.ts'
import { Editor } from './editor.ts'
import { migrate } from './migrate.ts'
import type { Rig } from './rig.ts'

const rest = { translation: [0, 0.1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const

function character(id: string, joints: number, uri: string, rig?: Rig): Character {
  return {
    id,
    name: id,
    source: { uri },
    skeleton: {
      joints: Array.from({ length: joints }, (_, i) => ({
        id: `${id}${i}`,
        name: `${id}${i}`,
        parent: i - 1,
        rest: structuredClone(rest) as never,
      })),
    },
    ...(rig ? { rig } : {}),
  }
}

const rig: Rig = {
  confirmed: true,
  components: [
    { id: 'arm', type: 'limb', name: 'Arm', joints: [0, 1, 2], end: 'hand' },
    { id: 'index', type: 'chain', name: 'Index', joints: [3, 4, 5] },
  ],
}

const take = (id: string, characterId: string, extra: Partial<Clip> = {}): Clip => ({
  id,
  name: id,
  characterId,
  fps: 30,
  start: 0,
  end: 60,
  tracks: [],
  ...extra,
})

function scene(): DilemmaDocument {
  return {
    ...emptyDocument(),
    characters: [
      character('body', 6, 'body.glb', rig),
      character('cube', 1, 'primitive:cube'),
      character('ball', 1, 'primitive:sphere'),
      character('cam', 1, 'primitive:camera'),
      character('statue', 1, 'statue.glb'),
    ],
    clips: [take('walk', 'body'), take('drop', 'cube')],
  }
}

const wrap = (extra: Partial<Collision> = {}): Collision => ({
  id: 'grip',
  parts: ['index'],
  target: { kind: 'object', id: 'ball' },
  mode: 'wrap',
  thickness: 0.01,
  ...extra,
})

describe('collisions', () => {
  it('collide with cubes and spheres only', () => {
    const { characters } = scene()
    expect(characters.map(colliderShape)).toEqual([
      undefined,
      'box',
      'sphere',
      undefined,
      undefined,
    ])
  })

  it('validate parts, targets, thickness and weights', () => {
    const doc = scene()
    const [body, cube] = doc.characters as [Character, Character]
    const valid = (collisions: Collision[], who = body) =>
      validCollisions({ start: 0, end: 60, collisions }, who, doc.characters)
    expect(valid([wrap()])).toBe(true)
    expect(valid([wrap({ parts: ['arm', 'index'], mode: 'push' })])).toBe(true)
    expect(valid([wrap({ target: { kind: 'ground', height: -0.5 } })])).toBe(true)
    // Broken ones.
    expect(valid([wrap(), wrap()])).toBe(false)
    expect(valid([wrap({ id: '' })])).toBe(false)
    expect(valid([wrap({ parts: ['tail'] })])).toBe(false)
    expect(valid([wrap({ parts: ['index', 'index'] })])).toBe(false)
    expect(valid([wrap({ parts: [] })])).toBe(false)
    expect(valid([wrap({ thickness: -0.01 })])).toBe(false)
    expect(valid([wrap({ thickness: Number.NaN })])).toBe(false)
    expect(valid([wrap({ thickness: 2 })])).toBe(false)
    expect(valid([wrap({ mode: 'stick' as never })])).toBe(false)
    expect(valid([wrap({ target: { kind: 'object', id: 'cam' } })])).toBe(false)
    expect(valid([wrap({ target: { kind: 'object', id: 'statue' } })])).toBe(false)
    expect(valid([wrap({ target: { kind: 'object', id: 'nobody' } })])).toBe(false)
    expect(valid([wrap({ target: { kind: 'ground', height: Infinity } })])).toBe(false)
    expect(valid([wrap({ target: { kind: 'wall' } as never })])).toBe(false)
    expect(valid([wrap({ weight: [{ frame: 61, value: 1, interpolation: 'linear' }] })])).toBe(
      false,
    )
    expect(valid([wrap({ weight: [{ frame: 5, value: 1.5, interpolation: 'linear' }] })])).toBe(
      false,
    )
    expect(valid([wrap({ weight: [] })])).toBe(false)
    // A rigid object collides whole, but never with itself.
    const ground = wrap({ parts: [], target: { kind: 'ground', height: 0 }, mode: 'push' })
    expect(valid([ground], cube)).toBe(true)
    expect(valid([{ ...ground, parts: ['index'] }], cube)).toBe(false)
    expect(valid([{ ...ground, target: { kind: 'object', id: 'cube' } }], cube)).toBe(false)
  })

  it('weigh 1 until keyed, then follow the keys inside 0 to 1', () => {
    expect(collisionWeightAt(wrap(), 10)).toBe(1)
    const weight = wrap({
      weight: [
        { frame: 10, value: 1, interpolation: 'linear' },
        { frame: 20, value: 0, interpolation: 'constant' },
      ],
    })
    expect(collisionWeightAt(weight, 0)).toBe(1)
    expect(collisionWeightAt(weight, 15)).toBeCloseTo(0.5)
    expect(collisionWeightAt(weight, 40)).toBe(0)
  })

  it('add, edit, key and remove with undo', () => {
    const editor = new Editor(scene())
    editor.run(setCollision('walk', 'grip', wrap()))
    expect(editor.getState().doc.clips[0]!.collisions).toEqual([wrap()])
    editor.run(setCollision('walk', 'grip', wrap({ thickness: 0.02 })))
    editor.run(setCollisionWeightKey('walk', 'grip', 12, 0))
    editor.run(setCollisionWeightKey('walk', 'grip', 12, 0.25))
    expect(editor.getState().doc.clips[0]!.collisions![0]!.weight).toEqual([
      { frame: 12, value: 0.25, interpolation: 'linear' },
    ])
    expect(() => editor.run(setCollisionWeightKey('walk', 'grip', 12, 2))).toThrow()
    expect(() => editor.run(setCollisionWeightKey('walk', 'nope', 12, 1))).toThrow()
    expect(() => editor.run(setCollision('walk', 'other', wrap()))).toThrow()
    expect(() =>
      editor.run(setCollision('walk', 'grip', wrap({ target: { kind: 'object', id: 'cam' } }))),
    ).toThrow()
    editor.run(setCollision('walk', 'grip'))
    expect(editor.getState().doc.clips[0]!.collisions).toBeUndefined()
    editor.undo()
    editor.undo()
    editor.undo()
    editor.undo()
    expect(editor.getState().doc.clips[0]!.collisions).toEqual([wrap()])
  })

  it('go with the object they collide with, and come back on undo', () => {
    const editor = new Editor(scene())
    editor.run(setCollision('walk', 'grip', wrap()))
    editor.run(
      setCollision('walk', 'floor', wrap({ id: 'floor', target: { kind: 'ground', height: 0 } })),
    )
    editor.run(removeCharacter('ball'))
    expect(editor.getState().doc.clips[0]!.collisions!.map(({ id }) => id)).toEqual(['floor'])
    editor.undo()
    expect(editor.getState().doc.clips[0]!.collisions!.map(({ id }) => id)).toEqual([
      'grip',
      'floor',
    ])
  })

  it('keep only the parts a refitted rig still has', () => {
    const editor = new Editor(scene())
    editor.run(setCollision('walk', 'grip', wrap({ parts: ['arm', 'index'] })))
    editor.run(setCollision('walk', 'tip', wrap({ id: 'tip', parts: ['index'] })))
    editor.run(setRig('body', { confirmed: true, components: [rig.components[0]!] }))
    expect(editor.getState().doc.clips[0]!.collisions).toEqual([wrap({ parts: ['arm'] })])
    editor.undo()
    expect(editor.getState().doc.clips[0]!.collisions).toHaveLength(2)
  })

  it('keep a clip out of a layer stack', () => {
    const clips = layerTransformClips([
      take('a', 'cube'),
      take('b', 'cube', {
        collisions: [wrap({ parts: [], target: { kind: 'ground', height: 0 } })],
      }),
    ])
    expect(clips).toHaveLength(2)
  })

  it('load a version 19 document and round-trip a version 20 one', () => {
    const old = { ...scene(), version: 19 }
    expect(migrate(old).version).toBe(DOCUMENT_VERSION)
    const doc = scene()
    doc.clips[0] = { ...doc.clips[0]!, collisions: [wrap()] }
    expect(migrate(JSON.parse(JSON.stringify(doc))).clips[0]!.collisions).toEqual([wrap()])
    doc.clips[0] = { ...doc.clips[0], collisions: [wrap({ parts: ['tail'] })] }
    expect(() => migrate(JSON.parse(JSON.stringify(doc)))).toThrow()
    doc.clips[0] = { ...doc.clips[0], collisions: 'yes' as never }
    expect(() => migrate(JSON.parse(JSON.stringify(doc)))).toThrow()
  })
})
