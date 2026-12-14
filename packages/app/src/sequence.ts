import {
  editFrameOf,
  removeShot,
  sequenceLength,
  sequencePosition,
  splitShot,
  type DilemmaDocument,
  type SceneTiming,
  type Shot,
} from '@dilemma/core'
import { useMemo } from 'react'
import { editor, useEditorState } from './editor.ts'
import { useUi } from './ui-store.ts'

type ShotView = { atScene: boolean; openShotId: string | null }

/** The shot the timeline is open in, or null while it shows the whole edit. */
export function activeShot(
  doc: Pick<DilemmaDocument, 'shots'>,
  ui: ShotView = useUi.getState(),
): Shot | null {
  if (ui.atScene) return null
  return doc.shots.find(({ id }) => id === ui.openShotId) ?? doc.shots[0] ?? null
}

/** The frames the keys timeline works in: the open shot, or the whole scene without one. */
export function viewTiming(doc: DilemmaDocument, shot: Shot | null): SceneTiming {
  return shot ? { fps: doc.sceneTiming.fps, start: shot.start, end: shot.end } : doc.sceneTiming
}

export function currentTiming(): SceneTiming {
  const { doc } = editor.getState()
  return viewTiming(doc, activeShot(doc))
}

export function useActiveShot(): Shot | null {
  const shots = useEditorState((s) => s.doc.shots)
  const atScene = useUi((s) => s.atScene)
  const openShotId = useUi((s) => s.openShotId)
  return activeShot({ shots }, { atScene, openShotId })
}

export function useViewTiming(): SceneTiming {
  const scene = useEditorState((s) => s.doc.sceneTiming)
  const shot = useActiveShot()
  const { fps } = scene
  const start = shot?.start ?? scene.start
  const end = shot?.end ?? scene.end
  // Stable while the numbers hold, so effects keyed on it don't rerun on every edit.
  return useMemo(() => ({ fps, start, end }), [fps, start, end])
}

/** Put the playhead on an edit frame and show that frame of its shot. */
export function seekSequence(frame: number): void {
  const { shots } = editor.getState().doc
  const length = sequenceLength(shots)
  const next = Math.max(0, Math.min(Math.max(0, length - 1), Math.round(frame)))
  useUi.setState({ sequenceFrame: next })
  const position = sequencePosition(shots, next)
  if (position) editor.setPlayhead({ frame: position.sceneFrame })
}

// Undo, redo, inspector trims and loads change the edit too: keep the scene frame under the
// edit playhead whenever the shots change while the timeline shows the edit.
let syncedShots = editor.getState().doc.shots
editor.subscribe(({ doc }) => {
  if (doc.shots === syncedShots) return
  syncedShots = doc.shots
  const ui = useUi.getState()
  if (ui.atScene) seekSequence(ui.sequenceFrame)
})

/** Open a shot in the timeline, keeping the frame on screen when the playhead is in it. */
export function openShot(id: string): void {
  const { doc, playhead } = editor.getState()
  const shot = doc.shots.find((item) => item.id === id)
  if (!shot) return
  const ui = useUi.getState()
  const position = ui.atScene ? sequencePosition(doc.shots, ui.sequenceFrame) : null
  const frame =
    position?.shot.id === id
      ? position.sceneFrame
      : !ui.atScene && playhead.frame >= shot.start && playhead.frame <= shot.end
        ? playhead.frame
        : shot.start
  ui.setPlaying(false)
  useUi.setState({
    atScene: false,
    openShotId: id,
    selectedShotId: id,
    timelineView: null,
    timelineRange: null,
    workArea: null,
  })
  editor.setPlayhead({ frame })
}

/** Show the whole edit, with the playhead where it was in the open shot. */
export function showScene(): void {
  const { doc, playhead } = editor.getState()
  const ui = useUi.getState()
  if (ui.atScene) return
  const shot = activeShot(doc, ui)
  ui.setPlaying(false)
  useUi.setState({
    atScene: true,
    selectedShotId: shot?.id ?? null,
    timelineRange: null,
    sequenceFrame: shot ? editFrameOf(doc.shots, shot.id, playhead.frame) : 0,
  })
  seekSequence(useUi.getState().sequenceFrame)
}

/** Cut the shot under the playhead in two, like the blade at the playhead. */
export function splitAtPlayhead(): boolean {
  const { doc } = editor.getState()
  const position = sequencePosition(doc.shots, useUi.getState().sequenceFrame)
  if (!position || position.offset === 0) return false
  const id = crypto.randomUUID()
  editor.run(splitShot(position.shot.id, position.sceneFrame, id))
  useUi.setState({ selectedShotId: id })
  return true
}

export function canSplitAtPlayhead(doc: DilemmaDocument, sequenceFrame: number): boolean {
  const position = sequencePosition(doc.shots, sequenceFrame)
  return Boolean(position && position.offset > 0)
}

/** Ripple delete the selected shot. */
export function deleteSelectedShot(): boolean {
  const { doc } = editor.getState()
  const id = useUi.getState().selectedShotId
  const index = doc.shots.findIndex((shot) => shot.id === id)
  if (index < 0) return false
  editor.run(removeShot(id!))
  const shots = editor.getState().doc.shots
  useUi.setState({ selectedShotId: shots[Math.min(index, shots.length - 1)]?.id ?? null })
  return true
}
