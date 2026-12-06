import type { Character, Clip, Transform } from '@dilemma/core'
import { describe, expect, it } from 'vitest'
import {
  TRACK_HEIGHT,
  formatTransformValue,
  keyframeInDirection,
  marqueeHitsRow,
  timelineRowAt,
  timelineRows,
  type TimelineRow,
} from './timeline-tracks.ts'

const rest: Transform = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }
const character: Character = {
  id: 'dancer',
  name: 'Dancer',
  source: { uri: 'dancer.gltf' },
  skeleton: {
    joints: [
      { id: 'root', name: 'Root', parent: -1, rest },
      { id: 'arm', name: 'Arm', parent: 0, rest },
      { id: 'leg', name: 'Leg', parent: 0, rest },
      { id: 'wrist', name: 'Wrist', parent: 1, rest },
      { id: 'second-root', name: 'Second Root', parent: -1, rest },
    ],
  },
}
const clip: Clip = {
  id: 'wave',
  name: 'Wave',
  characterId: character.id,
  fps: 30,
  start: 10,
  end: 60,
  tracks: [
    { joint: 2, translations: { frames: [5, 10, 20, 65], values: [] } },
    {
      joint: 3,
      rotations: { frames: [20, 32], values: [] },
      scales: { frames: [20, 36], values: [] },
    },
    { joint: 4, translations: { frames: [60], values: [] } },
  ],
}

const rowShape = (rows: TimelineRow[]) =>
  rows.slice(1).map((row) => [row.name, row.depth, row.frames.length])
const transform = (depth: number) => [
  ['Position', depth, 0],
  ['Position X', depth, 0],
  ['Position Y', depth, 0],
  ['Position Z', depth, 0],
  ['Rotation', depth, 0],
  ['Rotation X', depth, 0],
  ['Rotation Y', depth, 0],
  ['Rotation Z', depth, 0],
  ['Scale', depth, 1],
  ['Scale X', depth, 1],
  ['Scale Y', depth, 1],
  ['Scale Z', depth, 1],
]

describe('timeline tracks', () => {
  it('selects only visible key glyphs across the pinned and scrolled regions', () => {
    const indices = Array.from({ length: 8 }, (_, i) => i)
    // Scrolled five rows: row 5 hides under the pinned first row and row 6 sits just below it.
    const hits = (top: number, bottom: number) =>
      indices.filter((i) =>
        marqueeHitsRow(i, 5 * TRACK_HEIGHT, top * TRACK_HEIGHT, bottom * TRACK_HEIGHT),
      )
    expect(hits(0.85, 1.6)).toEqual([6])
    expect(hits(0.4, 1.6)).toEqual([0, 6])
  })

  it('keeps the character summary complete while showing only each joint’s own keys', () => {
    const rows = timelineRows(character, clip)
    expect(rows.map(({ name, depth, frames }) => ({ name, depth, frames }))).toEqual([
      { name: 'Dancer', depth: 0, frames: [10, 20, 32, 36, 60] },
      { name: 'Root', depth: 1, frames: [] },
      { name: 'Arm', depth: 2, frames: [] },
      { name: 'Wrist', depth: 3, frames: [20, 32, 36] },
      { name: 'Leg', depth: 2, frames: [10, 20] },
      { name: 'Second Root', depth: 1, frames: [60] },
    ])
    expect(rows.find(({ id }) => id === 'joint:wrist')?.joint).toBe(3)
  })

  it('lists one layer straight under its object and groups layers once there are two', () => {
    const cube = {
      ...character,
      source: { uri: 'primitive:cube' },
      skeleton: { joints: [character.skeleton.joints[0]!] },
    }
    const tracks = [{ joint: 0, scales: { frames: [12], values: [2, 1, 3] } }]
    const primitiveClip = { ...clip, tracks }
    expect(rowShape(timelineRows(cube, primitiveClip))).toEqual(transform(1))
    const named = { id: 'custom', name: 'Animation', base: false, muted: false, tracks }
    const layered = { ...primitiveClip, tracks: [], layers: [named] }
    expect(rowShape(timelineRows(cube, layered))).toEqual(transform(1))
    const muted = { ...layered, layers: [{ ...named, muted: true }] }
    expect(rowShape(timelineRows(cube, muted))).toEqual([['Animation', 1, 1], ...transform(2)])
    const second = { ...named, id: 'second', name: 'Second' }
    expect(rowShape(timelineRows(cube, { ...layered, layers: [named, second] }))).toEqual([
      ['Second', 1, 1],
      ...transform(2),
      ['Animation', 1, 1],
      ...transform(2),
    ])
    const animated = timelineRows(cube, primitiveClip, { animatedOnly: true }).slice(1)
    expect(animated.map((row) => row.name)).toEqual(['Scale X', 'Scale Z'])
  })

  it('lists an unanimated object’s Transform group, each property folding its axes', () => {
    const sphere = {
      ...character,
      source: { uri: 'primitive:sphere' },
      skeleton: { joints: [character.skeleton.joints[0]!] },
    }
    const rows = timelineRows(sphere, { ...clip, tracks: [] })
    const position = rows.slice(1, 5)
    expect(position.map((row) => [row.id, row.group, row.axis])).toEqual([
      ['transform:[null,0,"translations"]', undefined, undefined],
      ['axis:[null,0,"translations",0]', 'transform:[null,0,"translations"]', 0],
      ['axis:[null,0,"translations",1]', 'transform:[null,0,"translations"]', 1],
      ['axis:[null,0,"translations",2]', 'transform:[null,0,"translations"]', 2],
    ])
    expect(timelineRows(sphere, { ...clip, tracks: [] }, { animatedOnly: true })).toHaveLength(1)
  })

  it('lists the Transform group of selected joints in each named layer of a rig', () => {
    const layer = { id: 'l1', name: 'Layer 1', base: false, muted: false, tracks: [] }
    const base = { id: 'b', name: 'Object transforms', base: true, muted: false, tracks: [] }
    const layered = { ...clip, tracks: [], layers: [base, layer] }
    expect(timelineRows(character, layered).map((row) => row.name)).toEqual(['Dancer', 'Layer 1'])
    const properties = timelineRows(character, layered, { selected: [3] }).filter(
      (row) => !row.group,
    )
    expect(properties.map((row) => row.name)).toEqual([
      'Dancer',
      'Layer 1',
      'Wrist · Position',
      'Wrist · Rotation',
      'Wrist · Scale',
    ])
  })

  it('formats a property’s three axes on one row', () => {
    expect(formatTransformValue('translations', [0, 1.5, -0.001])).toBe('0, 1.5, 0 m')
    expect(formatTransformValue('rotations', [0, 45, 12.34])).toBe('0, 45, 12.3°')
    expect(formatTransformValue('scales', [1, 1, 1])).toBe('1, 1, 1')
  })

  it('resolves rows correctly at the pinned summary boundary and after a partial scroll', () => {
    const rows = timelineRows(character, clip)
    const scroll = TRACK_HEIGHT + 12
    expect(timelineRowAt(rows, -1, scroll)).toBeUndefined()
    expect(timelineRowAt(rows, TRACK_HEIGHT - 1, scroll)?.id).toBe('character')
    expect(timelineRowAt(rows, TRACK_HEIGHT, scroll)?.id).toBe('joint:arm')
    expect(timelineRowAt(rows, TRACK_HEIGHT * 2 - 12, scroll)?.id).toBe('joint:wrist')
    expect(timelineRowAt(rows, TRACK_HEIGHT * rows.length - scroll, scroll)).toBeUndefined()
    expect(timelineRowAt(rows.slice(0, 1), TRACK_HEIGHT, 0)).toBeUndefined()
  })
})

describe('keyframe navigation', () => {
  it('jumps to the nearest distinct key in the requested direction, within clip bounds', () => {
    expect(keyframeInDirection(clip, 20, 1, [])).toBe(32)
    expect(keyframeInDirection(clip, 20, -1, [])).toBe(10)
    expect(keyframeInDirection(clip, 36, 1, [])).toBe(60)
    expect(keyframeInDirection(clip, 10, -1, [])).toBeUndefined()
    expect(keyframeInDirection(clip, 60, 1, [])).toBeUndefined()
  })

  it('uses selected joints in the active character and leaves the playhead put for unkeyed joints', () => {
    const wrist = { characterId: character.id, joint: 3 }
    const leg = { characterId: character.id, joint: 2 }
    expect(keyframeInDirection(clip, 25, 1, [leg, wrist])).toBe(32)
    expect(keyframeInDirection(clip, 36, 1, [wrist])).toBeUndefined()
    expect(keyframeInDirection(clip, 25, 1, [{ ...wrist, joint: 1 }])).toBeUndefined()
    expect(keyframeInDirection(clip, 25, 1, [{ ...leg, characterId: 'other' }])).toBe(32)
  })
})
