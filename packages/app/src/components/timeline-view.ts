import type { SceneTiming } from '@dilemma/core'

/** The frames the keys timeline shows, as a span of the scene. Fractional while zooming. */
export interface FrameSpan {
  start: number
  end: number
}

/** The fewest frames the timeline zooms in to. */
export const MIN_VIEW_FRAMES = 6

type Scene = Pick<SceneTiming, 'start' | 'end'>

const sceneSpan = (scene: Scene) => Math.max(0, scene.end - scene.start)
const minSpan = (scene: Scene) => Math.min(sceneSpan(scene), MIN_VIEW_FRAMES)

/** The span to draw: the whole scene when `view` is null, else `view` kept inside the scene. */
export function resolveTimelineView(scene: Scene, view: FrameSpan | null): FrameSpan {
  const full = sceneSpan(scene)
  if (!view) return { start: scene.start, end: scene.end }
  const span = Math.max(minSpan(scene), Math.min(full, view.end - view.start))
  if (span >= full) return { start: scene.start, end: scene.end }
  const start = Math.max(scene.start, Math.min(scene.end - span, view.start))
  return { start, end: start + span }
}

/** Null when `view` shows the whole scene, so that a later scene length change still fits. */
function store(scene: Scene, view: FrameSpan): FrameSpan | null {
  const next = resolveTimelineView(scene, view)
  return next.end - next.start >= sceneSpan(scene) ? null : next
}

/** Zoom in by `factor` (below 1 zooms out), keeping `anchor` where it is on screen. */
export function zoomTimelineView(
  scene: Scene,
  view: FrameSpan | null,
  factor: number,
  anchor: number,
): FrameSpan | null {
  const current = resolveTimelineView(scene, view)
  const span = current.end - current.start
  const next = Math.max(minSpan(scene), Math.min(sceneSpan(scene), span / factor))
  const ratio = span > 0 ? (anchor - current.start) / span : 0
  const start = anchor - ratio * next
  return store(scene, { start, end: start + next })
}

/** Slide the view by `frames`. */
export function panTimelineView(
  scene: Scene,
  view: FrameSpan | null,
  frames: number,
): FrameSpan | null {
  const current = resolveTimelineView(scene, view)
  return store(scene, { start: current.start + frames, end: current.end + frames })
}

/** Move the view as little as a page so it shows `frame`. */
export function revealFrame(scene: Scene, view: FrameSpan | null, frame: number): FrameSpan | null {
  if (!view) return null
  const current = resolveTimelineView(scene, view)
  const span = current.end - current.start
  if (frame > current.end) return store(scene, { start: frame, end: frame + span })
  if (frame < current.start) return store(scene, { start: frame - span, end: frame })
  return view
}

/** Drag one end of the view to `frame`, keeping the other end where it is. */
export function resizeTimelineView(
  scene: Scene,
  view: FrameSpan | null,
  side: 'start' | 'end',
  frame: number,
): FrameSpan | null {
  const { start, end } = resolveTimelineView(scene, view)
  const least = minSpan(scene)
  return side === 'start'
    ? store(scene, { start: Math.max(scene.start, Math.min(end - least, frame)), end })
    : store(scene, { start, end: Math.min(scene.end, Math.max(start + least, frame)) })
}

/** How far in the view is zoomed, from 0 (the whole scene) to 1 (the closest). */
export function zoomLevel(scene: Scene, view: FrameSpan | null): number {
  const full = sceneSpan(scene)
  const least = minSpan(scene)
  if (least >= full || least <= 0) return 0
  const { start, end } = resolveTimelineView(scene, view)
  return Math.log(full / (end - start)) / Math.log(full / least)
}

/** The view at zoom `level` (see zoomLevel), keeping `anchor` where it is on screen. */
export function viewAtZoomLevel(
  scene: Scene,
  view: FrameSpan | null,
  level: number,
  anchor: number,
): FrameSpan | null {
  const full = sceneSpan(scene)
  const least = minSpan(scene)
  if (least >= full || least <= 0) return null
  const span = full / (full / least) ** Math.max(0, Math.min(1, level))
  const current = resolveTimelineView(scene, view)
  return zoomTimelineView(scene, view, (current.end - current.start) / span, anchor)
}
