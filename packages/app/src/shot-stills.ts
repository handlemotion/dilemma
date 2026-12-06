import { useEffect, useState } from 'react'
import { activeViewport } from './components/viewport-panel.tsx'
import { useEditorState } from './editor.ts'
import { useUi } from './ui-store.ts'

/** Pixel size of one filmstrip still, drawn at twice its on-screen size. */
export const STILL_WIDTH = 72
export const STILL_HEIGHT = 40
const BATCH = 6

const stills = new Map<number, string>()
let drawnFor: unknown[] = []

/**
 * Filmstrip images of scene frames, drawn by the viewport a few per animation frame. They are
 * redrawn when the animation or the characters change, and whenever the edit is opened.
 */
export function useStills(frames: readonly number[]): ReadonlyMap<number, string> {
  const clips = useEditorState((s) => s.doc.clips)
  const characters = useEditorState((s) => s.doc.characters)
  const assets = useUi((s) => s.assets)
  const shading = useUi((s) => s.viewportSettings.shading)
  const [, redraw] = useState(0)
  const key = frames.join(',')

  useEffect(() => {
    const deps = [clips, characters, assets, shading]
    if (deps.some((dep, index) => dep !== drawnFor[index])) {
      stills.clear()
      drawnFor = deps
    }
    const missing = [...new Set(frames)].filter((frame) => !stills.has(frame))
    if (!missing.length) return
    let raf = requestAnimationFrame(function draw() {
      const viewport = activeViewport()
      if (!viewport || useUi.getState().playing) {
        raf = requestAnimationFrame(draw)
        return
      }
      const batch = missing.splice(0, BATCH)
      const images = viewport.renderStills(batch, STILL_WIDTH * 2, STILL_HEIGHT * 2)
      batch.forEach((frame, index) => {
        const image = images[index]
        if (image) stills.set(frame, image)
      })
      redraw((count) => count + 1)
      if (missing.length && images.length) raf = requestAnimationFrame(draw)
    })
    return () => cancelAnimationFrame(raf)
    // `key` stands for `frames`, which is a new array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, clips, characters, assets, shading])

  return stills
}

/** Forget every still, so the next filmstrip draws from the current camera. */
export function clearStills(): void {
  stills.clear()
}
