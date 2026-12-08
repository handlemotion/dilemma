import { emptyDocument, setAxisCurves, type Character } from '@dilemma/core'
import { afterEach, expect, it } from 'vitest'
import { accentTarget, cancelAccent, endAccent, previewAccent } from './accent.ts'
import { selectJoints } from './animation.ts'
import { editor } from './editor.ts'
import { useUi } from './ui-store.ts'

afterEach(() => {
  endAccent()
  editor.load(emptyDocument())
  useUi.setState(useUi.getInitialState())
})

const rest = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const
const character: Character = {
  id: 'rig',
  name: 'Rig',
  source: { uri: 'rig.glb' },
  skeleton: {
    joints: [{ id: 'root', name: 'Root', parent: -1, rest: structuredClone(rest) as never }],
  },
}

/** Root moves along X from 0 to 4 over ten frames from `from`. */
function moving(frame: number, from = 0) {
  editor.load({
    ...emptyDocument(),
    characters: [character],
    clips: [{ id: 'c', name: 'c', characterId: 'rig', fps: 30, start: 0, end: 40, tracks: [] }],
  })
  editor.run(
    setAxisCurves('c', 0, 'translations', [
      [
        { frame: from, value: 0, interpolation: 'bezier' },
        { frame: from + 10, value: 4, interpolation: 'bezier' },
      ],
      [],
      [],
    ]),
  )
  editor.setPlayhead({ clipId: 'c', frame })
  selectJoints([{ characterId: 'rig', joint: 0 }])
}

const xKeys = () =>
  editor
    .getState()
    .doc.clips[0]!.tracks[0]!.translations!.curves![0].map(({ frame, value }) => [frame, value])

it('overshoots and settles in one undo step, and a drag replaces its own preview', () => {
  moving(14)
  const target = accentTarget()
  expect(target).toMatchObject({ overshoot: true, anticipate: false, name: 'Rig position X' })
  expect(previewAccent(0.5)).toBe(true)
  expect(previewAccent(0.25)).toBe(true)
  endAccent()
  expect(xKeys()).toEqual([
    [0, 0],
    [10, 4],
    [14, 5],
    [18, 4],
  ])
  editor.undo()
  expect(xKeys()).toEqual([
    [0, 0],
    [10, 4],
  ])
})

it('anticipates against the move after the playhead, winding up from rest', () => {
  moving(6, 10)
  expect(accentTarget()).toMatchObject({ overshoot: false, anticipate: true })
  expect(previewAccent(-0.5)).toBe(true)
  endAccent()
  expect(xKeys()).toEqual([
    [2, 0],
    [6, -2],
    [10, 0],
    [20, 4],
  ])
})

it('has nothing to accent inside a single move', () => {
  moving(5)
  expect(accentTarget()).toBeUndefined()
})

it('takes the preview back when the drag returns to zero', () => {
  moving(14)
  const before = editor.getState().history.current
  previewAccent(0.5)
  cancelAccent()
  endAccent()
  expect(xKeys()).toEqual([
    [0, 0],
    [10, 4],
  ])
  expect(editor.getState().history.current).toBe(before)
  expect(editor.redo()).toBe(false)
})
