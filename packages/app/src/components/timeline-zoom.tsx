import type { SceneTiming } from '@dilemma/core'
import { useRef, type ReactNode } from 'react'
import { useUi } from '../ui-store.ts'
import {
  panTimelineView,
  resizeTimelineView,
  resolveTimelineView,
  viewAtZoomLevel,
  zoomLevel,
  type FrameSpan,
} from './timeline-view.ts'

export const FOOTER_HEIGHT = 22
/** How close to a thumb end a press grabs that end instead of the thumb. */
const EDGE = 6
/** The narrowest the navigator thumb draws, so it can always be grabbed and dragged. */
const MIN_THUMB = 16

interface TimelineZoomProps {
  scene: Pick<SceneTiming, 'start' | 'end'>
  frame: number
  /** The resolved view, and what is stored for it. */
  view: FrameSpan
  stored: FrameSpan | null
  zoom(factor: number): void
  canvasId: string
  /** Status shown after the navigator. */
  children?: ReactNode
}

const set = (next: FrameSpan | null) => useUi.getState().setTimelineView(next)

type NavDrag = { pointer: number; x: number; from: FrameSpan; part: 'start' | 'end' | 'move' }

/** The zoom slider and navigator under the frames, as in After Effects. */
export function TimelineZoom({
  scene,
  frame,
  view,
  stored,
  zoom,
  canvasId,
  children,
}: TimelineZoomProps) {
  const span = Math.max(1, scene.end - scene.start)
  const level = zoomLevel(scene, stored)
  const drag = useRef<NavDrag | null>(null)
  const thumb = useRef<HTMLDivElement>(null)
  const left = ((view.start - scene.start) / span) * 100
  const width = ((view.end - view.start) / span) * 100
  const zoomedIn = stored !== null

  function anchor() {
    return frame >= view.start && frame <= view.end ? frame : (view.start + view.end) / 2
  }

  return (
    <div
      className="flex min-w-0 items-center border-t border-line"
      style={{ height: FOOTER_HEIGHT }}
    >
      <div
        role="group"
        aria-label="Timeline zoom"
        className="flex w-40 shrink-0 items-center gap-1 px-1.5"
      >
        <button
          type="button"
          className="shell-icon size-5 rounded-sm"
          aria-label="Zoom out"
          title="Zoom out (-)"
          disabled={!zoomedIn}
          onClick={() => zoom(0.5)}
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
            <path d="M3 10.5 7 6.5l4 4Z" />
          </svg>
        </button>
        <input
          type="range"
          className="timeline-zoom min-w-0 flex-1"
          min={0}
          max={1}
          step={0.001}
          value={level}
          aria-label="Timeline zoom"
          title="Timeline zoom"
          aria-valuetext={`${Math.round(view.end - view.start)} frames in view`}
          onChange={(event) =>
            set(viewAtZoomLevel(scene, stored, Number(event.currentTarget.value), anchor()))
          }
        />
        <button
          type="button"
          className="shell-icon size-5 rounded-sm"
          aria-label="Zoom in"
          title="Zoom in (=)"
          disabled={level >= 0.999}
          onClick={() => zoom(2)}
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
            <path d="M0.5 11.5 5 5.5l2.5 3L9.5 3l4 8.5Z" />
          </svg>
        </button>
      </div>
      <div
        role="scrollbar"
        aria-label="Visible frames"
        aria-controls={canvasId}
        aria-orientation="horizontal"
        aria-valuemin={scene.start}
        aria-valuemax={scene.end}
        aria-valuenow={Math.round(view.start)}
        aria-valuetext={`Frames ${Math.round(view.start)} to ${Math.round(view.end)}`}
        title="Drag to pan the timeline. Drag an end to zoom. Double-click to show the whole scene."
        tabIndex={0}
        className="relative min-w-0 flex-1 self-stretch touch-none outline-none focus-visible:ring-1 focus-visible:ring-primary focus-visible:ring-inset"
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const step = ((view.end - view.start) / 4) * (event.key === 'ArrowLeft' ? -1 : 1)
          set(panTimelineView(scene, stored, step))
        }}
        onDoubleClick={() => set(null)}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const rect = event.currentTarget.getBoundingClientRect()
          const perPixel = span / Math.max(1, rect.width)
          // Hit test the thumb as drawn, which keeps a minimum width when zoomed far in.
          const drawn = thumb.current?.getBoundingClientRect()
          const thumbLeft = drawn?.left ?? rect.left
          const thumbRight = drawn?.right ?? rect.right
          const resizable = thumbRight - thumbLeft > EDGE * 3
          let from = view
          let part: NavDrag['part'] = 'move'
          if (resizable && Math.abs(event.clientX - thumbLeft) <= EDGE) part = 'start'
          else if (resizable && Math.abs(event.clientX - thumbRight) <= EDGE) part = 'end'
          else if (event.clientX < thumbLeft || event.clientX > thumbRight) {
            // A press beside the thumb centers the view there, and the drag goes on from it.
            const center = scene.start + (event.clientX - rect.left) * perPixel
            from = resolveTimelineView(scene, {
              start: center - (view.end - view.start) / 2,
              end: center + (view.end - view.start) / 2,
            })
            set(panTimelineView(scene, from, 0))
          }
          drag.current = { pointer: event.pointerId, x: event.clientX, from, part }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const current = drag.current
          if (!current || current.pointer !== event.pointerId) return
          const rect = event.currentTarget.getBoundingClientRect()
          const delta = ((event.clientX - current.x) * span) / Math.max(1, rect.width)
          const { from, part } = current
          set(
            part === 'move'
              ? panTimelineView(scene, from, delta)
              : resizeTimelineView(scene, from, part, from[part] + delta),
          )
        }}
        onPointerUp={(event) => {
          if (drag.current?.pointer === event.pointerId) drag.current = null
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
      >
        <div
          ref={thumb}
          className="timeline-navigator absolute top-1/2 h-2 -translate-y-1/2 rounded-full"
          style={{
            left: `min(calc(${left}% + 2px), calc(100% - ${MIN_THUMB + 2}px))`,
            width: `max(${MIN_THUMB}px, calc(${width}% - 4px))`,
          }}
        />
      </div>
      {children}
    </div>
  )
}
