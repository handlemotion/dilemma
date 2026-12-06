import { moveShot, sequencePosition, setShots, splitShot } from '@dilemma/core'
import { expect, it } from 'vitest'
import { editor } from './editor.ts'
import { seekSequence, showScene } from './sequence.ts'
import { useUi } from './ui-store.ts'

it('keeps the viewport on the edit playhead when undo or redo reorders the shots', () => {
  editor.run(setShots('Reset', [{ id: 'a', name: 'SH010', start: 0, end: 99 }]))
  editor.run(splitShot('a', 50, 'b'))
  showScene()
  editor.run(moveShot('b', 0))
  seekSequence(0)
  expect(editor.getState().playhead.frame).toBe(50)
  editor.undo()
  expect(useUi.getState().sequenceFrame).toBe(0)
  const { doc, playhead } = editor.getState()
  expect(playhead.frame).toBe(sequencePosition(doc.shots, 0)?.sceneFrame)
  expect(playhead.frame).toBe(0)
  editor.redo()
  expect(editor.getState().playhead.frame).toBe(50)
})
