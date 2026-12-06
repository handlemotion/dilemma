import {
  moveShot,
  sequenceLength,
  shotEditStart,
  shotLength,
  trimShot,
  type Shot,
} from '@dilemma/core'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { editor, useEditorState } from '../editor.ts'
import { Icon } from '../icons/central.tsx'
import { openShot, seekSequence } from '../sequence.ts'
import { clearStills, STILL_HEIGHT, STILL_WIDTH, useStills } from '../shot-stills.ts'
import { useUi } from '../ui-store.ts'
import { HistoryBar } from './history-bar.tsx'
import { TIMELINE_HEADER_HEIGHT as HEADER } from './timeline-tracks.ts'
import { formatTimelineTime } from './timeline-timecode.ts'
import { FOOTER_HEIGHT } from './timeline-zoom.tsx'

const PAD = 12
const LABEL_HEIGHT = 18
const BLOCK_HEIGHT = STILL_HEIGHT + LABEL_HEIGHT
const STORY_TOP = 14
const DRAG_SLOP = 4
/** Ruler steps in frames: single frames, then halves and multiples of a second. */
function tickSteps(fps: number): number[] {
  const second = Math.max(1, Math.round(fps))
  const half = Math.max(1, Math.round(second / 2))
  const steps = [1, 2, 5].filter((step) => step < half)
  return [...steps, half, ...[1, 2, 5, 10, 15, 30, 60, 120].map((n) => n * second)]
}

type Drag =
  | { mode: 'scrub'; pointer: number }
  | {
      mode: 'move'
      pointer: number
      id: string
      x: number
      dx: number
      moved: boolean
      scale: number
    }
  | {
      mode: 'trim'
      pointer: number
      id: string
      edge: 'start' | 'end'
      x: number
      origin: Shot
      frames: number
      scale: number
    }

/** Where each shot sits, in edit frames, for a given order. */
function layout(shots: readonly Shot[]) {
  return shots.map((shot, index) => ({ shot, start: shotEditStart(shots, index) }))
}

/** The order the edit takes when `id` is dropped with its centre at edit frame `centre`. */
function reorder(shots: readonly Shot[], id: string, centre: number): Shot[] {
  const moving = shots.find((shot) => shot.id === id)
  if (!moving) return [...shots]
  const rest = shots.filter((shot) => shot.id !== id)
  let index = 0
  let start = 0
  for (const shot of rest) {
    if (start + shotLength(shot) / 2 > centre) break
    start += shotLength(shot)
    index++
  }
  rest.splice(index, 0, moving)
  return rest
}

function preview(shots: readonly Shot[], drag: Drag | null): Shot[] {
  if (drag?.mode === 'trim') {
    return shots.map((shot) =>
      shot.id === drag.id ? { ...shot, [drag.edge]: trimmedEdge(drag) } : shot,
    )
  }
  if (drag?.mode === 'move' && drag.moved) {
    const index = shots.findIndex((shot) => shot.id === drag.id)
    const shot = shots[index]
    if (!shot) return [...shots]
    const centre = shotEditStart(shots, index) + shotLength(shot) / 2 + drag.dx / drag.scale
    return reorder(shots, drag.id, centre)
  }
  return [...shots]
}

function setSelected(id: string | null) {
  useUi.setState({ selectedShotId: id })
}

function trimmedEdge(drag: Extract<Drag, { mode: 'trim' }>): number {
  const { origin, edge, frames } = drag
  return edge === 'start'
    ? Math.min(origin.end, origin.start + frames)
    : Math.max(origin.start, origin.end + frames)
}

/**
 * The edit, like a magnetic storyline: shots sit back to back, trimming an edge ripples the
 * shots after it, and dragging a shot moves it to a new place in the order.
 */
export function SequenceTimeline() {
  const doc = useEditorState((s) => s.doc)
  const { shots } = doc
  const { fps } = doc.sceneTiming
  const frame = useUi((s) => s.sequenceFrame)
  const selectedId = useUi((s) => s.selectedShotId)
  const playing = useUi((s) => s.playing)
  const loop = useUi((s) => s.loopPlayback)
  const body = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [drag, setDrag] = useState<Drag | null>(null)

  useEffect(() => clearStills(), [])
  useLayoutEffect(() => {
    const element = body.current
    if (!element) return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    setWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [])

  const length = sequenceLength(shots)
  const fitScale = Math.max(0.05, (width - PAD * 2) / Math.max(1, length))
  const scale = drag && drag.mode !== 'scrub' ? drag.scale : fitScale
  const shown = preview(shots, drag)
  const placed = layout(shown)
  const shownLength = sequenceLength(shown)
  const contentWidth = Math.max(width, PAD * 2 + shownLength * scale)
  const xOf = (editFrame: number) => PAD + editFrame * scale
  const frameAt = (clientX: number) => {
    const rect = body.current!.getBoundingClientRect()
    return Math.floor((clientX - rect.left + body.current!.scrollLeft - PAD) / scale)
  }

  const tiles = placed.flatMap(({ shot }) => {
    const count = Math.max(1, Math.ceil((shotLength(shot) * scale) / STILL_WIDTH))
    return Array.from({ length: count }, (_, tile) =>
      Math.min(shot.end, shot.start + Math.floor((tile * STILL_WIDTH) / scale)),
    )
  })
  const stills = useStills(drag ? [] : tiles)

  const steps = tickSteps(fps)
  const step = steps.find((candidate) => candidate * scale >= 72) ?? steps.at(-1)!
  const ticks: number[] = []
  for (let tick = 0; tick <= shownLength; tick += step) ticks.push(tick)

  function begin(event: PointerEvent<HTMLElement>, next: Drag) {
    event.preventDefault()
    event.stopPropagation()
    useUi.getState().setPlaying(false)
    body.current?.focus({ preventScroll: true })
    body.current?.setPointerCapture(event.pointerId)
    setDrag(next)
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!drag || drag.pointer !== event.pointerId) return
    if (drag.mode === 'scrub') {
      seekSequence(frameAt(event.clientX))
    } else if (drag.mode === 'move') {
      const dx = event.clientX - drag.x
      setDrag({ ...drag, dx, moved: drag.moved || Math.abs(dx) > DRAG_SLOP })
    } else {
      const frames = Math.round((event.clientX - drag.x) / drag.scale)
      if (frames === drag.frames) return
      const next = { ...drag, frames }
      setDrag(next)
      // Show the frame under the edge being trimmed, like the viewer during a trim.
      editor.setPlayhead({ frame: trimmedEdge(next) })
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!drag || drag.pointer !== event.pointerId) return
    setDrag(null)
    if (drag.mode === 'move' && drag.moved) {
      const order = preview(shots, drag)
      const to = order.findIndex((shot) => shot.id === drag.id)
      if (to !== shots.findIndex((shot) => shot.id === drag.id)) editor.run(moveShot(drag.id, to))
      seekSequence(useUi.getState().sequenceFrame)
    } else if (drag.mode === 'trim') {
      const edge = trimmedEdge(drag)
      if (edge !== drag.origin[drag.edge]) {
        editor.run(trimShot(drag.id, drag.edge, edge))
        const trimmed = editor.getState().doc.shots
        const index = trimmed.findIndex((shot) => shot.id === drag.id)
        const shot = trimmed[index]!
        seekSequence(
          shotEditStart(trimmed, index) + (drag.edge === 'start' ? 0 : shotLength(shot) - 1),
        )
      } else seekSequence(useUi.getState().sequenceFrame)
    }
  }

  const playheadX = xOf(Math.min(frame, Math.max(0, length - 1)))
  return (
    <div className="grid h-full grid-cols-[max-content_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] overflow-hidden border-t border-line bg-panel">
      <div className="flex min-h-0 min-w-0 flex-col border-r border-line">
        <div
          role="group"
          aria-label="Edit controls"
          className="flex shrink-0 items-center gap-2 border-b border-line p-1"
          style={{ height: HEADER }}
        >
          <output
            aria-label="Current time"
            title={`Frame ${frame} of the edit`}
            className="shrink-0 rounded-md px-2 py-1 text-center font-mono tabular-nums text-ink"
          >
            {formatTimelineTime(frame, fps)}
          </output>
          <div role="group" aria-label="Playback" className="flex items-center gap-1.5">
            <button
              type="button"
              className="shell-icon rounded-sm"
              aria-label="First frame"
              title="First frame"
              disabled={frame === 0}
              onClick={() => seekSequence(0)}
            >
              <Icon name="skip" className="-scale-x-100" />
            </button>
            <button
              type="button"
              className="shell-icon rounded-sm"
              aria-label={playing ? 'Pause' : 'Play'}
              title={`${playing ? 'Pause' : 'Play'} (Space)`}
              disabled={!length}
              onClick={() => useUi.getState().setPlaying(!playing)}
            >
              <Icon name={playing ? 'pause' : 'play'} />
            </button>
            <button
              type="button"
              className="shell-icon shell-toggle rounded-sm"
              aria-pressed={loop}
              aria-label="Loop playback"
              title={loop ? 'Looping on. Switch to play once.' : 'Playing once. Switch to loop.'}
              onClick={() => useUi.getState().setLoopPlayback(!loop)}
            >
              <svg
                aria-hidden="true"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {loop ? (
                  <path d="M3 11V9a3 3 0 0 1 3-3h14m-3-3 3 3-3 3m4 4v2a3 3 0 0 1-3 3H4m3-3-3 3 3 3" />
                ) : (
                  <path d="M3 15v-3a3 3 0 0 1 3-3h14m-4-4 4 4-4 4" />
                )}
              </svg>
            </button>
          </div>
        </div>
        <div
          className="flex items-center gap-1.5 px-2 font-medium text-ink"
          style={{ height: BLOCK_HEIGHT + STORY_TOP * 2 }}
        >
          <span className="min-w-0 flex-1 truncate">Shots</span>
          <span className="shrink-0 text-faint tabular-nums">{shots.length}</span>
        </div>
      </div>

      <div
        ref={body}
        tabIndex={0}
        role="region"
        aria-label="Edit"
        aria-description="Drag a shot to move it, drag its edge to trim, double-click or press Enter to open it. Command B splits at the playhead, Delete removes the selected shot, up and down arrows jump between cuts."
        className="relative min-h-0 touch-none overflow-x-auto overflow-y-hidden bg-timeline outline-none select-none focus-visible:ring-1 focus-visible:ring-muted focus-visible:ring-inset"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return
          begin(event, { mode: 'scrub', pointer: event.pointerId })
          seekSequence(frameAt(event.clientX))
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onLostPointerCapture={() => setDrag(null)}
        onDoubleClick={(event) => {
          // The storyline holds the pointer during a press, so find the shot under it by position.
          const block = document
            .elementsFromPoint(event.clientX, event.clientY)
            .find(
              (element): element is HTMLElement =>
                element instanceof HTMLElement && 'shot' in element.dataset,
            )
          if (block?.dataset.shot) openShot(block.dataset.shot)
        }}
      >
        <div className="relative h-full" style={{ width: contentWidth }}>
          <div className="absolute inset-x-0 top-0 border-b border-line" style={{ height: HEADER }}>
            {ticks.map((tick) => (
              <div
                key={tick}
                className="absolute bottom-0 h-2 border-l border-control-divider"
                style={{ left: xOf(tick) }}
              >
                <span className="absolute bottom-2 left-1 font-mono text-[11px] text-faint tabular-nums">
                  {formatTimelineTime(tick, fps)}
                </span>
              </div>
            ))}
          </div>

          <div
            role="list"
            aria-label="Shots"
            className="absolute inset-x-0"
            style={{ top: HEADER + STORY_TOP }}
          >
            {placed.map(({ shot, start }) => {
              const selected = shot.id === selectedId
              const moving = drag?.mode === 'move' && drag.moved && drag.id === shot.id
              const trimming = drag?.mode === 'trim' && drag.id === shot.id ? drag : null
              const left = moving
                ? xOf(
                    shotEditStart(
                      shots,
                      shots.findIndex(({ id }) => id === shot.id),
                    ),
                  ) + drag.dx
                : xOf(start)
              const blockWidth = Math.max(4, shotLength(shot) * scale)
              const count = Math.max(1, Math.ceil(blockWidth / STILL_WIDTH))
              return (
                <div
                  key={shot.id}
                  role="listitem"
                  aria-current={selected || undefined}
                  aria-label={`${shot.name}, ${shotLength(shot)} frames, scene frames ${shot.start} to ${shot.end}`}
                  data-shot={shot.id}
                  data-tinted={selected ? '' : undefined}
                  className={`selection-tint absolute top-0 cursor-grab overflow-hidden rounded-md bg-raised ${
                    moving ? 'z-20 cursor-grabbing opacity-90 shadow-lg' : ''
                  } ${selected ? 'z-10 ring-2 ring-primary' : 'ring-1 ring-control-divider'}`}
                  style={{
                    left,
                    width: blockWidth,
                    height: BLOCK_HEIGHT,
                    transition:
                      drag?.mode === 'move' && !moving ? 'left 120ms ease-out' : undefined,
                  }}
                  title={`${shot.name}: frames ${shot.start}–${shot.end}. Double-click to open.`}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || !event.isPrimary) return
                    setSelected(shot.id)
                    begin(event, {
                      mode: 'move',
                      pointer: event.pointerId,
                      id: shot.id,
                      x: event.clientX,
                      dx: 0,
                      moved: false,
                      scale,
                    })
                  }}
                >
                  <div className="flex overflow-hidden" style={{ height: STILL_HEIGHT }}>
                    {Array.from({ length: count }, (_, tile) => {
                      const still = stills.get(
                        Math.min(shot.end, shot.start + Math.floor((tile * STILL_WIDTH) / scale)),
                      )
                      return (
                        <div
                          key={tile}
                          className="h-full shrink-0 border-r border-black/30 bg-viewport bg-cover bg-center"
                          style={{
                            width: STILL_WIDTH,
                            backgroundImage: still ? `url(${still})` : undefined,
                          }}
                        />
                      )
                    })}
                  </div>
                  <div
                    className="flex items-center gap-1.5 px-1.5 text-[11px] leading-none"
                    style={{ height: LABEL_HEIGHT }}
                  >
                    <span className="truncate font-medium text-ink">{shot.name}</span>
                    <span className="shrink-0 text-faint tabular-nums">{shotLength(shot)}f</span>
                  </div>
                  {(['start', 'end'] as const).map((edge) => (
                    <div
                      key={edge}
                      aria-hidden="true"
                      className={`group/handle absolute inset-y-0 z-30 flex w-2.5 cursor-ew-resize items-center justify-center ${
                        edge === 'start' ? 'left-0' : 'right-0'
                      }`}
                      onPointerDown={(event) => {
                        if (event.button !== 0 || !event.isPrimary) return
                        setSelected(shot.id)
                        begin(event, {
                          mode: 'trim',
                          pointer: event.pointerId,
                          id: shot.id,
                          edge,
                          x: event.clientX,
                          origin: shot,
                          frames: 0,
                          scale,
                        })
                      }}
                    >
                      <span
                        className={`h-5 w-[3px] rounded-full bg-white shadow ${
                          selected || trimming
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/handle:opacity-70'
                        }`}
                      />
                    </div>
                  ))}
                  {trimming && (
                    <span
                      className={`absolute top-1 z-40 rounded-sm bg-black/75 px-1 font-mono text-[11px] text-white tabular-nums ${
                        trimming.edge === 'start' ? 'left-3' : 'right-3'
                      }`}
                    >
                      {trimming.frames > 0 ? '+' : ''}
                      {trimming.frames}
                    </span>
                  )}
                </div>
              )
            })}
          </div>

          {length > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0 z-40 w-px bg-[#fa4c4d]"
              style={{ left: playheadX }}
            >
              <span className="absolute top-0.5 left-1/2 -translate-x-1/2 rounded-[3px] bg-[#fa4c4d] px-1 font-mono text-[11px] leading-4 text-white tabular-nums">
                {frame}
              </span>
            </div>
          )}
          {!shots.length && (
            <p
              className="absolute inset-x-0 text-center text-muted"
              style={{ top: HEADER + STORY_TOP * 2 }}
            >
              The edit is empty.
            </p>
          )}
        </div>
      </div>
      <div
        className="flex min-w-0 items-center border-t border-r border-line px-2"
        style={{ height: FOOTER_HEIGHT }}
      >
        <HistoryBar />
      </div>
      <div className="border-t border-line" style={{ height: FOOTER_HEIGHT }} />
    </div>
  )
}
