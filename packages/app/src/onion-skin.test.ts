import { WORLD_STRIDE } from '@dilemma/solve'
import type { Character, Clip, EditorState } from '@dilemma/core'
import { expect, test } from 'vitest'
import { onionFrames, onionSkins, onionSkinsAsync } from './onion-skin.ts'

const rest = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const
const character: Character = {
  id: 'rig',
  name: 'Rig',
  source: { uri: 'rig.glb' },
  skeleton: {
    joints: [{ id: 'root', name: 'Root', parent: -1, rest: structuredClone(rest) as never }],
  },
}
/** The root moves 5 m along X every 10 frames, keyed at 0, 10 and 20. */
const clip: Clip = {
  id: 'c',
  name: 'c',
  characterId: 'rig',
  fps: 30,
  start: 0,
  end: 30,
  tracks: [
    { joint: 0, translations: { frames: [0, 10, 20], values: [0, 0, 0, 5, 0, 0, 10, 0, 0] } },
  ],
}

const state = (frame: number, edited = clip, hidden = false) =>
  ({
    doc: { characters: [hidden ? { ...character, hidden: true } : character], clips: [edited] },
    playhead: { clipId: 'c', frame },
  }) as unknown as Pick<EditorState, 'doc' | 'playhead'>

const settings = { shown: true, count: 2, at: 'frames' } as const
const x = (world: Float64Array) => world[12]!

test('frames ghost each frame around the playhead, inside the clip', () => {
  expect(onionFrames(clip, character, 1, settings)).toEqual({ past: [0], future: [2, 3] })
  expect(onionFrames(clip, character, 30, { count: 1, at: 'frames' })).toEqual({
    past: [29],
    future: [],
  })
})

test('keys ghost the neighboring keys, nearest first', () => {
  expect(onionFrames(clip, character, 12, { count: 2, at: 'keys' })).toEqual({
    past: [10, 0],
    future: [20],
  })
  expect(onionFrames(clip, character, 10, { count: 1, at: 'keys' })).toEqual({
    past: [0],
    future: [20],
  })
})

test('ghosts carry the solved pose at their frame, with their side and distance', () => {
  const skins = onionSkins(state(10), { ...settings, at: 'keys' })
  expect(skins.map(({ side, distance }) => [side, distance])).toEqual([
    ['past', 1],
    ['future', 1],
  ])
  expect(skins.map(({ world }) => x(world))).toEqual([0, 10])
  expect(skins[0]!.world.length).toBe(WORLD_STRIDE)
})

test('a frame is solved once per clip, and an edited clip solves again', () => {
  const [first] = onionSkins(state(5), settings)
  const [again] = onionSkins(state(6), settings)
  expect(onionSkins(state(5), settings)[0]!.world).toBe(first!.world)
  expect(again!.world).not.toBe(first!.world)
  const edited: Clip = { ...clip, tracks: [{ joint: 0 }] }
  const [moved] = onionSkins(state(5, edited), settings)
  // The nearest past ghost is frame 4, two fifths of the way to the key at 10.
  expect(x(first!.world)).toBeCloseTo(2)
  expect(x(moved!.world)).toBe(0)
})

test('a carried prop ghosts along the take its carrier plays', () => {
  const cube: Character = {
    id: 'cube',
    name: 'Cube',
    source: { uri: 'primitive:cube' },
    skeleton: structuredClone(character.skeleton),
  }
  const take = (id: string, at: number): Clip => ({
    ...clip,
    id,
    tracks: [{ joint: 0, translations: { frames: [0], values: [at, 0, 0] } }],
  })
  const carry: Clip = {
    ...clip,
    id: 'carry',
    characterId: 'cube',
    tracks: [],
    parents: [
      {
        id: 'ride',
        start: 0,
        end: 30,
        characterId: 'rig',
        joint: 0,
        offset: { position: [0, 1, 0], rotation: [0, 0, 0, 1] },
      },
    ],
  }
  const doc = { characters: [character, cube], clips: [take('a', 0), take('b', 5), carry] }
  const playing = (id: string) =>
    ({
      doc,
      playhead: { clipId: 'carry', frame: 5 },
      sceneClips: new Map([['rig', id]]),
    }) as unknown as EditorState
  expect(onionSkins(playing('a'), settings).map(({ world }) => x(world))).toEqual([0, 0, 0, 0])
  // Picking the other take leaves the document as it was.
  expect(onionSkins(playing('b'), settings).map(({ world }) => x(world))).toEqual([5, 5, 5, 5])
})

test('a hidden object has no ghosts', () => {
  expect(onionSkins(state(5, clip, true), settings)).toEqual([])
})

test('the async ghosts are the sync ghosts, and a newer request wins', async () => {
  const sync = onionSkins(state(10), { ...settings, at: 'keys' })
  const later = onionSkinsAsync(state(11), settings)
  const latest = await onionSkinsAsync(state(10), { ...settings, at: 'keys' })
  expect(await later).toBeNull()
  expect(latest!.map(({ world }) => Array.from(world))).toEqual(
    sync.map(({ world }) => Array.from(world)),
  )
})
