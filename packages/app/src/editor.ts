import { setSceneWorkArea, Editor, sceneClip, type EditorState } from '@dilemma/core'
import { useSyncExternalStore } from 'react'
import { useUi } from './ui-store.ts'

/** The one editor for this window. Document, command log, selection and playhead live here. */
export const editor = new Editor()

let previous = editor.getState()
editor.subscribe((state) => {
  const ui = useUi.getState()
  if (ui.historyPreview !== null && state.history !== previous.history)
    useUi.setState({ historyPreview: null })
  if (ui.rigSetup && !state.doc.characters.some(({ id }) => id === ui.rigSetup?.characterId)) {
    useUi.setState({ rigSetup: null })
  }
  if (
    ui.selectedContact &&
    (state.playhead.clipId !== ui.selectedContact.clipId ||
      !state.doc.clips
        .find(({ id }) => id === ui.selectedContact?.clipId)
        ?.contacts?.some(({ id }) => id === ui.selectedContact?.id))
  )
    ui.setSelectedContact(null)
  if (
    ui.curveDraft &&
    (state.doc !== previous.doc || state.playhead.clipId !== previous.playhead.clipId)
  ) {
    ui.setCurveDraft(null)
  }
  if (
    ui.curveRows &&
    state.selection.joints !== previous.selection.joints &&
    JSON.stringify(state.selection.joints) !== JSON.stringify(previous.selection.joints)
  ) {
    // A new joint selection picks the graph's curves again, from the selected joint.
    useUi.setState({ curveRows: null })
  }
  if (state.doc.sceneTiming !== previous.doc.sceneTiming) {
    const { start, end } = state.doc.sceneTiming
    const range = ui.timelineRange
    if (
      range?.clipId === null &&
      (Math.min(range.anchor, range.edge) < start || Math.max(range.anchor, range.edge) > end)
    ) {
      ui.setTimelineRange(null)
    }
  }
  if (
    (ui.poseUndo.length || ui.poseRedo.length) &&
    (state.doc !== previous.doc ||
      state.playhead.frame !== previous.playhead.frame ||
      state.playhead.clipId !== previous.playhead.clipId)
  ) {
    useUi.setState({ poseUndo: [], poseRedo: [] })
  }
  if (ui.unkeyedTransforms.length) {
    if (state.playhead.frame !== previous.playhead.frame) ui.setUnkeyedTransforms([])
    else if (state.doc !== previous.doc || state.playhead.clipId !== previous.playhead.clipId) {
      const remaining = ui.unkeyedTransforms.filter(({ joint }) => {
        const id = joint.characterId
        return (
          state.doc.characters.find((c) => c.id === id) ===
            previous.doc.characters.find((c) => c.id === id) &&
          sceneClip(state, id) === sceneClip(previous, id)
        )
      })
      if (remaining.length !== ui.unkeyedTransforms.length) ui.setUnkeyedTransforms(remaining)
    }
  }
  previous = state
})

/** The joint selection as it stood when the active timeline row was picked. */
let rowSelection = editor.getState().selection
useUi.subscribe((ui, prev) => {
  if (ui.activeTimelineRow !== prev.activeTimelineRow) rowSelection = editor.getState().selection
})

/** Whether the joint selection changed after the active timeline row was picked. */
export function selectedSinceRow(selection = editor.getState().selection): boolean {
  return selection !== rowSelection
}

/** Finish undoing a manual pose on this frame before stepping through document edits. */
export function stepEditHistory(direction: 'undo' | 'redo'): boolean {
  const ui = useUi.getState()
  const undo = direction === 'undo'
  const stack = undo ? ui.poseUndo : ui.poseRedo
  const pose = stack.at(-1)
  if (!pose) {
    const stepped = undo ? editor.undo() : editor.redo()
    // A key selection is a frame span: after the keys move back it would cover the wrong ones.
    if (stepped) ui.setTimelineRange(null)
    return stepped
  }
  useUi.setState({
    unkeyedTransforms: pose,
    poseUndo: undo ? stack.slice(0, -1) : [...ui.poseUndo, ui.unkeyedTransforms],
    poseRedo: undo ? [...ui.poseRedo, ui.unkeyedTransforms] : stack.slice(0, -1),
  })
  return true
}

export function useEditorState(): EditorState
export function useEditorState<T>(select: (state: EditorState) => T): T
export function useEditorState<T>(select?: (state: EditorState) => T): T | EditorState {
  const state = useSyncExternalStore(
    (listener) => editor.subscribe(listener),
    () => editor.getState(),
  )
  return select ? select(state) : state
}

export function commitWorkArea(area: EditorState['doc']['workArea'] | null) {
  const saved = editor.getState().doc.workArea
  const ui = useUi.getState()
  ui.setWorkArea(null)
  if (saved?.start !== area?.start || saved?.end !== area?.end)
    editor.run(setSceneWorkArea(area ?? undefined))
}
