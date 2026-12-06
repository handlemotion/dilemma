import { sequenceLength } from '@dilemma/core'
import { useEffect } from 'react'
import { keyframeInDirection } from './components/timeline-tracks.ts'
import { editor, useEditorState } from './editor.ts'
import { seekSequence, useViewTiming } from './sequence.ts'
import { resolveWorkArea, useUi } from './ui-store.ts'

/**
 * While playing, advance the playhead on wall-clock time: within the work area inside a shot,
 * or through every shot in edit order while the timeline shows the whole edit.
 */
export function usePlayback(): void {
  const playing = useUi((s) => s.playing)
  const atScene = useUi((s) => s.atScene)
  const doc = useEditorState((s) => s.doc)
  const timing = useViewTiming()
  const workArea = useUi((s) => s.workArea)
  const editLength = sequenceLength(doc.shots)
  const area = resolveWorkArea(timing, workArea ?? doc.workArea)
  const start = atScene ? 0 : area.start
  const end = atScene ? Math.max(0, editLength - 1) : area.end
  const fps = timing.fps

  useEffect(() => {
    if (!playing) return
    const frame = atScene ? useUi.getState().sequenceFrame : editor.getState().playhead.frame
    const length = end - start + 1
    const startFrame = frame < start || frame >= end ? start : frame
    let offset = startFrame - start
    let lastTick = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const ui = useUi.getState()
      if (!ui.playing) return
      const elapsed = Math.max(0, now - lastTick) / 1000
      lastTick = now
      offset += elapsed * fps * ui.playbackSpeed
      const finished = !ui.loopPlayback && offset >= length
      if (ui.loopPlayback) offset %= length
      const next = Math.min(end, start + Math.floor(offset))
      if (atScene) seekSequence(next)
      else editor.setPlayhead({ frame: next })
      if (finished) {
        ui.setPlaying(false)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, atScene, start, end, fps])
}

/** Stop playback and move the playhead to the selection's previous or next key, or the clip's. */
export function seekKeyframe(direction: -1 | 1): void {
  const { playhead, doc, selection } = editor.getState()
  const clip = doc.clips.find((item) => item.id === playhead.clipId)
  if (!clip) return
  useUi.getState().setPlaying(false)
  const frame = keyframeInDirection(
    clip,
    playhead.frame,
    direction,
    selection.joints,
    doc.characters.find((character) => character.id === clip.characterId),
  )
  if (frame !== undefined) editor.setPlayhead({ frame })
}
