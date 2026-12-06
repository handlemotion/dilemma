import {
  addCharacter,
  emptyDocument,
  type AxisCurves,
  type Clip,
  type CurveKey,
} from '@dilemma/core'
import { createPrimitive } from '@dilemma/io'
import { describe, expect, it } from 'vitest'
import {
  channelColors,
  channelEdits,
  channelGroups,
  channelId,
  curveEditCommand,
  rowChannels,
  uniqueChannels,
} from './curve-channels.ts'
import { timelineRows } from './timeline-tracks.ts'

const key = (frame: number, value: number): CurveKey => ({ frame, value, interpolation: 'linear' })
const y = (...keys: CurveKey[]): AxisCurves => [[], keys, []]
const cube = createPrimitive('cube', 'Cube')
const clip: Clip = {
  id: 'study',
  name: 'Study',
  characterId: cube.id,
  fps: 30,
  start: 0,
  end: 90,
  tracks: [],
  layers: [
    {
      id: 'turn',
      name: 'Turn',
      muted: false,
      tracks: [{ joint: 0, rotations: { curves: y(key(0, 0), key(90, 180)) } }],
    },
    {
      id: 'bounce',
      name: 'Bounce',
      muted: false,
      tracks: [
        {
          joint: 0,
          translations: { curves: y(key(0, 0), key(15, 1)) },
          scales: { curves: y(key(0, 1), key(15, 1.2)) },
        },
      ],
    },
  ],
}
const rows = timelineRows(cube, clip)
// The keyed row of that name: every layer also lists its unkeyed Transform axes.
const row = (name: string) =>
  rows.find((entry) => entry.name === name && (entry.layer || entry.frames.length))!

describe('curve channels', () => {
  it('draws one curve per property row and every keyed axis of a layer row', () => {
    expect(rowChannels(row('Position Y'), rows, clip, 'bounce')).toEqual([
      { layerId: 'bounce', joint: 0, property: 'translations', axis: 1 },
    ])
    const layer = rowChannels(row('Bounce'), rows, clip, 'bounce')
    expect(layer.map(({ property, axis }) => [property, axis])).toEqual([
      ['translations', 1],
      ['scales', 1],
    ])
    const picked = uniqueChannels([
      ...rowChannels(row('Position Y'), rows, clip, undefined),
      ...layer,
      ...rowChannels(row('Rotation Y'), rows, clip, undefined),
    ])
    expect(picked.map(channelId)).toEqual([
      '["bounce",0,"translations",1]',
      '["bounce",0,"scales",1]',
      '["turn",0,"rotations",1]',
    ])
  })

  it('keeps axis colors for one property and gives mixed properties their own', () => {
    const position = rowChannels(row('Position Y'), rows, clip, undefined)
    expect(channelColors(position)).toEqual(['#65bd8e'])
    const mixed = [...position, ...rowChannels(row('Rotation Y'), rows, clip, undefined)]
    const colors = channelColors(mixed)
    expect(new Set(colors).size).toBe(2)
  })

  it('commits edits across layers as one undo step', () => {
    const channels = [
      ...rowChannels(row('Position Y'), rows, clip, undefined),
      ...rowChannels(row('Rotation Y'), rows, clip, undefined),
    ]
    const groups = channelGroups(clip, channels)
    const next = [
      [key(0, 0), key(15, 2)],
      [key(0, 0), key(90, 90)],
    ]
    const edits = channelEdits(channels, groups, next)
    expect(edits.map(({ layerId, property }) => [layerId, property])).toEqual([
      ['bounce', 'translations'],
      ['turn', 'rotations'],
    ])
    expect(
      channelEdits(channels, groups, [
        groups.get('["bounce",0,"translations"]')!.curves[1],
        groups.get('["turn",0,"rotations"]')!.curves[1],
      ]),
    ).toEqual([])

    const doc = addCharacter(cube, [clip]).apply(emptyDocument()).doc
    const command = curveEditCommand(clip.id, edits, 'Move curve keys')
    expect(command.label).toBe('Move curve keys')
    const edited = command.apply(doc).doc
    const result = edited.clips.find(({ id }) => id === clip.id)!
    const layer = (id: string) => result.layers!.find((entry) => entry.id === id)!.tracks[0]!
    expect(layer('bounce').translations).toEqual({ curves: y(key(0, 0), key(15, 2)) })
    expect(layer('turn').rotations).toEqual({ curves: y(key(0, 0), key(90, 90)) })
  })
})
