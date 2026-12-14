import { setSceneWorkArea, Editor, sceneClip, type EditorState, type JointRef } from '@dilemma/core'
import { useRef, useSyncExternalStore } from 'react'
import { timelineRows } from './components/timeline-tracks.ts'
import { useUi, type TimelineRowRef } from './ui-store.ts'

/** The one editor for this window. Document, command log, selection and playhead live here. */
export const editor = new Editor()

/** The joint a timeline row stands for, as the timeline listed it in `state`. */
function rowJoint(state: EditorState, { clipId, rowId }: TimelineRowRef): JointRef | null {
  const clip = state.doc.clips.find(({ id }) => id === clipId)
  const character = clip && state.doc.characters.find(({ id }) => id === clip.characterId)
  if (!clip || !character) return null
  const selected = state.selection.joints
    .filter((ref) => ref.characterId === character.id)
    .map((ref) => ref.joint)
  const joint = timelineRows(character, clip, { selected }).find(({ id }) => id === rowId)?.joint
  return joint == null ? null : { characterId: character.id, joint }
}

/**
 * Keep the timeline's picks on what the editor selects. Picking a joint in any panel lets go of
 * a row or keys that belong to a joint no longer selected, and opening another object's take
 * lets go of the last take's picks, even while the timeline is closed.
 */
function followSelection(state: EditorState, before: EditorState) {
  const ui = useUi.getState()
  const clipId = state.playhead.clipId
  const kept = (ref: TimelineRowRef) => {
    if (ref.clipId !== clipId) return false
    if (state.selection === before.selection) return true
    const joint = rowJoint(before, ref)
    return (
      !joint ||
      state.selection.joints.some(
        (pick) => pick.characterId === joint.characterId && pick.joint === joint.joint,
      )
    )
  }
  const patch: Partial<typeof ui> = {}
  if (ui.activeTimelineRow && !kept(ui.activeTimelineRow)) patch.activeTimelineRow = null
  if (ui.timelineRange && !kept(ui.timelineRange)) patch.timelineRange = null
  // Curve points name a joint, property and axis but not a take, so they'd land on the next one.
  if (ui.curveSelection.length && clipId !== before.playhead.clipId) patch.curveSelection = []
  if (Object.keys(patch).length) useUi.setState(patch)
}

let previous = editor.getState()
editor.subscribe((state) => {
  if (state.selection !== previous.selection || state.playhead.clipId !== previous.playhead.clipId)
    followSelection(state, previous)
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

const subscribeEditor = (listener: () => void) => editor.subscribe(listener)

/**
 * The editor state, or a slice of it. With a selector the component renders only when the
 * selected value changes by `equal` (identity by default), so one that reads the document
 * leaves the playhead alone and one that reads the playhead leaves edits to other fields alone.
 */
export function useEditorState(): EditorState
export function useEditorState<T>(
  select: (state: EditorState) => T,
  equal?: (a: T, b: T) => boolean,
): T
export function useEditorState<T>(
  select?: (state: EditorState) => T,
  equal: (a: T, b: T) => boolean = Object.is,
): T | EditorState {
  const cache = useRef<{ state: EditorState; select: unknown; result: T | EditorState } | null>(
    null,
  )
  const snapshot = () => {
    const state = editor.getState()
    const last = cache.current
    if (last && last.state === state && last.select === select) return last.result
    const result = select ? select(state) : state
    // Keep the old value when the new one is equal, so React sees no change.
    const kept = last && select && equal(last.result as T, result as T) ? last.result : result
    cache.current = { state, select, result: kept }
    return kept
  }
  return useSyncExternalStore(subscribeEditor, snapshot)
}

export function commitWorkArea(area: EditorState['doc']['workArea'] | null) {
  const saved = editor.getState().doc.workArea
  const ui = useUi.getState()
  ui.setWorkArea(null)
  if (saved?.start !== area?.start || saved?.end !== area?.end)
    editor.run(setSceneWorkArea(area ?? undefined))
}
