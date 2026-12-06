import { describe, expect, it } from 'vitest'
import { setSceneTiming } from './commands.ts'
import { DOCUMENT_VERSION, emptyDocument, type Shot } from './document.ts'
import { Editor } from './editor.ts'
import { migrate } from './migrate.ts'
import {
  editFrameOf,
  moveShot,
  nextShotName,
  removeShot,
  reorderShots,
  renameShot,
  sequenceLength,
  sequencePosition,
  splitShot,
  trimShot,
} from './sequence.ts'

const shots: Shot[] = [
  { id: 'a', name: 'SH010', start: 0, end: 9 },
  { id: 'b', name: 'SH020', start: 40, end: 44 },
  { id: 'c', name: 'SH030', start: 10, end: 19 },
]

describe('the edit', () => {
  it('maps edit frames through shots played back to back', () => {
    expect(sequenceLength(shots)).toBe(25)
    expect(sequencePosition(shots, 0)).toMatchObject({ index: 0, sceneFrame: 0 })
    expect(sequencePosition(shots, 10)).toMatchObject({ index: 1, offset: 0, sceneFrame: 40 })
    expect(sequencePosition(shots, 15)).toMatchObject({ index: 2, sceneFrame: 10 })
    expect(sequencePosition(shots, 99)).toMatchObject({ index: 2, sceneFrame: 19 })
    expect(sequencePosition([], 0)).toBeNull()
    expect(editFrameOf(shots, 'b', 42)).toBe(12)
    expect(editFrameOf(shots, 'b', 99)).toBe(14)
  })

  it('splits, ripple trims, moves, renames and ripple deletes shots, each undoable', () => {
    const editor = new Editor({ ...emptyDocument(), shots })
    editor.run(splitShot('a', 5, 'd'))
    expect(editor.getState().doc.shots.slice(0, 2)).toEqual([
      { id: 'a', name: 'SH010', start: 0, end: 4 },
      { id: 'd', name: 'SH040', start: 5, end: 9 },
    ])
    expect(() => editor.run(splitShot('a', 0, 'e'))).toThrow()
    editor.run(trimShot('b', 'end', 49))
    expect(sequenceLength(editor.getState().doc.shots)).toBe(30)
    expect(() => editor.run(trimShot('b', 'start', 50))).toThrow()
    editor.run(moveShot('c', 0))
    expect(editor.getState().doc.shots.map(({ id }) => id)).toEqual(['c', 'a', 'd', 'b'])
    editor.run(renameShot('c', ' Opening '))
    expect(editor.getState().doc.shots[0]?.name).toBe('Opening')
    editor.run(removeShot('d'))
    expect(editor.getState().doc.shots.map(({ id }) => id)).toEqual(['c', 'a', 'b'])
    for (let i = 0; i < 5; i++) editor.undo()
    expect(editor.getState().doc.shots).toEqual(shots)
  })

  it('moves a dragged shot past a neighbour only once it crosses the neighbour centre', () => {
    const even: Shot[] = ['a', 'b', 'c'].map((id, index) => ({
      id,
      name: id,
      start: index * 100,
      end: index * 100 + 99,
    }))
    const order = (id: string, centre: number) =>
      reorderShots(even, id, centre).map((shot) => shot.id)
    expect(order('a', 55)).toEqual(['a', 'b', 'c'])
    expect(order('a', 149)).toEqual(['a', 'b', 'c'])
    expect(order('a', 151)).toEqual(['b', 'a', 'c'])
    expect(order('a', 251)).toEqual(['b', 'c', 'a'])
    expect(order('b', 160)).toEqual(['a', 'b', 'c'])
    expect(order('b', 251)).toEqual(['a', 'c', 'b'])
    expect(order('c', 49)).toEqual(['c', 'a', 'b'])
  })

  it('numbers new shots after the highest SH number', () => {
    expect(nextShotName([])).toBe('SH010')
    expect(nextShotName(shots)).toBe('SH040')
    expect(nextShotName([{ ...shots[0]!, name: 'Intro' }])).toBe('SH020')
  })

  it('keeps a whole-scene shot covering the scene when the scene timing changes', () => {
    const editor = new Editor()
    editor.run(setSceneTiming({ end: 200 }))
    expect(editor.getState().doc.shots).toEqual([
      { id: 'shot-1', name: 'SH010', start: 0, end: 200 },
    ])
    editor.undo()
    expect(editor.getState().doc).toEqual(emptyDocument())
  })

  it('loads a version-12 scene as one shot spanning its timeline', () => {
    const { shots: _, ...rest } = emptyDocument()
    const doc = migrate({ ...rest, version: 12, sceneTiming: { fps: 24, start: 1001, end: 1100 } })
    expect(doc.version).toBe(DOCUMENT_VERSION)
    expect(doc.shots).toEqual([{ id: 'shot-1', name: 'SH010', start: 1001, end: 1100 }])
    expect(() =>
      migrate({ ...doc, shots: [{ id: 'x', name: 'SH010', start: 5, end: 4 }] }),
    ).toThrow()
    expect(() => migrate({ ...rest, version: DOCUMENT_VERSION })).toThrow()
  })
})
