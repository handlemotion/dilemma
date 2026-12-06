import { expect, it } from 'vitest'
import {
  addCharacter,
  moveClipKeys,
  setAxisCurves,
  setTransformKey,
  retimeClipKeys,
  shiftCurveKeys,
} from './commands.ts'
import { emptyDocument, type Character, type Clip } from './document.ts'
import { Editor } from './editor.ts'

const rest = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const
const character: Character = {
  id: 'a',
  name: 'a',
  source: { uri: 'a.glb' },
  skeleton: {
    joints: [{ id: 'root', name: 'root', parent: -1, rest: structuredClone(rest) as never }],
  },
}
const clip: Clip = { id: 'c', name: 'c', characterId: 'a', fps: 30, start: 0, end: 30, tracks: [] }

it('moves keys in a range, replacing keys they land on, and undoes', () => {
  const editor = new Editor(emptyDocument())
  editor.run(addCharacter(character, [clip]))
  for (const frame of [2, 5, 8])
    editor.run(setTransformKey('c', 0, frame, { channel: 'translations', value: [frame, 0, 0] }))
  const before = editor.getState().doc
  editor.run(moveClipKeys('c', [0], 5, 8, 3))
  const track = editor.getState().doc.clips[0]!.tracks[0]!
  expect(track.translations?.frames).toEqual([2, 8, 11])
  expect(track.translations?.values?.slice(3)).toEqual([5, 0, 0, 8, 0, 0])
  expect(() => editor.run(moveClipKeys('c', [0], 2, 2, -5))).toThrow('inside the scene')
  // A selection box wider than its keys, as Select All makes, still grows the clip to the moved keys.
  editor.run(moveClipKeys('c', [0], 0, 120, 25))
  expect(editor.getState().doc.clips[0]!.end).toBe(36)
  editor.undo()
  editor.undo()
  expect(editor.getState().doc).toEqual(before)
})

it('moves curve keys with their tangents', () => {
  const editor = new Editor(emptyDocument())
  editor.run(addCharacter(character, [clip]))
  editor.run(
    setAxisCurves('c', 0, 'scales', [
      [],
      [
        { frame: 0, value: 1, interpolation: 'linear' },
        {
          frame: 10,
          value: 2,
          interpolation: 'bezier',
          tangent: { mode: 'aligned', inDx: -2, inDy: 0, outDx: 2, outDy: 0 },
        },
      ],
      [],
    ]),
  )
  editor.run(moveClipKeys('c', [0], 10, 10, 6, { channels: ['scales'] }))
  const keys = editor.getState().doc.clips[0]!.tracks[0]!.scales!.curves![1]
  expect(keys.map((key) => key.frame)).toEqual([0, 16])
  expect(keys[1]!.tangent?.outDx).toBe(2)
  expect(shiftCurveKeys(keys, 0, 0, 16).map((key) => key.frame)).toEqual([16])
})

it('scales key spacing towards a pivot, merging keys that land together', () => {
  const editor = new Editor(emptyDocument())
  editor.run(addCharacter(character, [clip]))
  for (const frame of [0, 10, 11, 20])
    editor.run(setTransformKey('c', 0, frame, { channel: 'translations', value: [frame, 0, 0] }))
  editor.run(retimeClipKeys('c', [0], 0, 20, { from: [0, 20], to: [0, 10] }))
  const track = editor.getState().doc.clips[0]!.tracks[0]!
  expect(track.translations?.frames).toEqual([0, 5, 6, 10])
  editor.run(retimeClipKeys('c', [0], 0, 10, { from: [0, 10], to: [0, 1] }))
  expect(editor.getState().doc.clips[0]!.tracks[0]!.translations?.frames).toEqual([0, 1])
  expect(() => editor.run(retimeClipKeys('c', [0], 0, 1, { from: [0, 1], to: [1, 0] }))).toThrow(
    'in order',
  )
})

it('stretches bezier tangents when scaling curve keys', () => {
  const editor = new Editor(emptyDocument())
  editor.run(addCharacter(character, [clip]))
  editor.run(
    setAxisCurves('c', 0, 'scales', [
      [],
      [
        {
          frame: 0,
          value: 1,
          interpolation: 'bezier',
          tangent: { mode: 'free', inDx: -2, inDy: 0, outDx: 4, outDy: 1 },
        },
        { frame: 10, value: 2, interpolation: 'linear' },
      ],
      [],
    ]),
  )
  editor.run(
    retimeClipKeys('c', [0], 0, 10, { from: [0, 10], to: [0, 20] }, { channels: ['scales'] }),
  )
  const keys = editor.getState().doc.clips[0]!.tracks[0]!.scales!.curves![1]
  expect(keys.map((key) => key.frame)).toEqual([0, 20])
  expect(keys[0]!.tangent).toMatchObject({ inDx: -4, outDx: 8, outDy: 1 })
})
