import { sequenceLength } from '@dilemma/core'
import { useEffect } from 'react'
import { keyframeInDirection } from './components/timeline-tracks.ts'
import { editor, useEditorState } from './editor.ts'
import { stepPlayback } from './playback-step.ts'
import { seekSequence, useViewTiming } from './sequence.ts'
import { resolveWorkArea, useUi } from './ui-store.ts'

/** How long the frame rate readout averages over. */
const RATE_WINDOW_MS = 500

/**
 * While playing, advance the playhead on wall-clock time: within the work area inside a shot,
 * or through every shot in edit order while the timeline shows the whole edit. Measures the frames
 * it shows per second, so the transport can say when playback falls behind or skips.
 */
export function usePlayback(): void {
  const playing = useUi((s) => s.playing)
  const atScene = useUi((s) => s.atScene)
  const shots = useEditorState((s) => s.doc.shots)
  const savedArea = useEditorState((s) => s.doc.workArea)
  const timing = useViewTiming()
  const workArea = useUi((s) => s.workArea)
  const editLength = sequenceLength(shots)
  const area = resolveWorkArea(timing, workArea ?? savedArea)
  const start = atScene ? 0 : area.start
  const end = atScene ? Math.max(0, editLength - 1) : area.end
  const fps = timing.fps

  useEffect(() => {
    if (!playing) return
    const frame = atScene ? useUi.getState().sequenceFrame : editor.getState().playhead.frame
    const startFrame = frame < start || frame >= end ? start : frame
    let offset = startFrame - start
    let lastTick = performance.now()
    let raf = 0
    let measureFrom = lastTick
    let shown = 0
    let skipped = 0
    const tick = (now: number) => {
      const ui = useUi.getState()
      if (!ui.playing) return
      const step = stepPlayback(offset, (now - lastTick) / 1000, {
        start,
        end,
        fps,
        speed: ui.playbackSpeed,
        loop: ui.loopPlayback,
        everyFrame: ui.playEveryFrame,
      })
      lastTick = now
      offset = step.offset
      if (step.advanced > 0) {
        shown += 1
        skipped += step.advanced - 1
      }
      if (now - measureFrom >= RATE_WINDOW_MS) {
        ui.setPlaybackRate({ fps: (shown * 1000) / (now - measureFrom), dropping: skipped > 0 })
        measureFrom = now
        shown = 0
        skipped = 0
      }
      if (atScene) seekSequence(step.frame)
      else editor.setPlayhead({ frame: step.frame })
      if (step.finished) {
        ui.setPlaying(false)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      useUi.getState().setPlaybackRate(null)
    }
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
