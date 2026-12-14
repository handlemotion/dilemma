import {
  moveTransformEdge,
  retimeSpan,
  retimeFrame,
  type KeyRetime,
  renameTransformLayer,
  setLayerMode,
  setLayerWeight,
  type TransformKey,
  controlLabel,
  CURVE_AXES,
  channelControl,
  findCharacter,
  sceneClip,
  type Character,
  type JointRef,
  type KeyProperty,
  type Clip,
  type Contact,
  type DilemmaDocument,
} from '@dilemma/core'
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import {
  layerPick,
  retimeSelectedKeys,
  selectLayerHeader,
  selectLayer,
  toggleLayers,
  layerKeys,
  editEffectorContact,
  selectJoints,
  selectedContact,
  toggleAxisKey,
  togglePropertyKey,
  toggleObjectHidden,
} from '../animation.ts'
import { commitWorkArea, editor, useEditorState } from '../editor.ts'
import { useViewTiming } from '../sequence.ts'
import { Icon } from '../icons/central.tsx'
import { seekKeyframe } from '../playback.ts'
import {
  editingLayer,
  resolveWorkArea,
  selectedLayerIds,
  useUi,
  type TimelineRange,
  type TimelineRowRef,
} from '../ui-store.ts'
import {
  channelColors,
  channelId,
  channelValue,
  controlChannels,
  formatChannelValue,
  jointChannels,
  rowChannels,
  uniqueChannels,
  type CurveChannel,
} from './curve-channels.ts'
import { CurveWorkspace } from './curve-timeline.tsx'

import {
  PREVIEW_ROW,
  TIMELINE_HEADER_HEIGHT as HEADER,
  TRACK_HEIGHT,
  trackColor,
  timelineRowAt,
  keyframeInDirection,
  marqueeHitsRow,
  timelineRows,
  formatTransformValue,
  restAxes,
  type TimelineRow,
  type TimelineRowId,
} from './timeline-tracks.ts'
import { dragContact, type ContactDragMode } from './timeline-contacts.ts'
import { formatTimelineTime, parseTimelineTime } from './timeline-timecode.ts'
import { HistoryBar } from './history-bar.tsx'
import { NumberField } from './number-field.tsx'
import { ResizeHandle } from './resize-handle.tsx'
import { TimelineStatus } from './status-bar.tsx'
import { FOOTER_HEIGHT, TimelineZoom } from './timeline-zoom.tsx'
import {
  panTimelineView,
  resolveTimelineView,
  revealFrame,
  zoomTimelineView,
  type FrameSpan,
} from './timeline-view.ts'

const PAD = 6
/** One object in the timeline: the one being edited, or another selected object. */
interface TimelineSection {
  character: Character
  clip: Clip | undefined
  /** The rows the list shows, header first. */
  rows: TimelineRow[]
  /** The object being edited. The others show their keys and switch the timeline to them when used. */
  active: boolean
  /** Whether the header opens to rows under it. */
  expandable: boolean
}

/** The rows an object lists: its header, and the rows its disclosures open. */
function visibleRows(
  allRows: TimelineRow[],
  expanded: boolean,
  clipId: string | null,
  disclosure: Readonly<Record<string, boolean>>,
  propertyDisclosure: Readonly<Record<string, boolean>>,
  selectedLayerId: string | undefined,
): TimelineRow[] {
  if (!expanded || allRows.length < 2) return allRows.slice(0, 1)
  const open = (id: string) => disclosure[JSON.stringify([clipId, id])] ?? id === selectedLayerId
  // A Transform property opens to its axes by default once it has keys.
  const headers = new Map(allRows.map((row) => [row.id, row]))
  const openProperty = (id: string) =>
    propertyDisclosure[JSON.stringify([clipId, id])] ??
    Boolean(headers.get(id as TimelineRowId)?.frames.length)
  return allRows
    .filter((row) => !row.owner || row.depth === 1 || open(row.owner))
    .filter((row) => !row.group || openProperty(row.group))
    .map((row) =>
      row.id === 'character'
        ? { ...row, open: true }
        : row.layer
          ? { ...row, open: open(row.layer.id) }
          : row.id.startsWith('transform:')
            ? { ...row, open: openProperty(row.id) }
            : row,
    )
}
const LAYER_OVERHANG = 5
const GRIP_WIDTH = 3
/** Where a row's chevron or key toggle sits: one indent step per level below the object. */
function rowIndent(depth: number) {
  return 8 + Math.min(10, depth) * 16
}
/** The move-and-scale bracket over the selected keys, at the top of the keys area. */
const BRACKET_HEIGHT = 7
const LAYER_BAR_HEIGHT = 20
const CONTACT_BAR_HEIGHT = 14
const MIN_GRIP_SPAN = 24
const WORK_AREA_HEIGHT = 15
const RULER = HEADER - WORK_AREA_HEIGHT
/** The previous and next key buttons with their gaps, which give way when the layer list narrows. */
const KEY_STEPS_WIDTH = 2 * (26 + 6)

export function Timeline() {
  const doc = useEditorState((s) => s.doc)
  const clipId = useEditorState((s) => s.playhead.clipId)
  const clip = doc.clips.find((item) => item.id === clipId) ?? null
  return <TimelineContent key={clip?.id} doc={doc} clip={clip} />
}

type Drag = { pointer: number; anchor: number } & (
  | {
      mode: 'select'
      rowId: TimelineRowId
      /** The active row before this press cleared it, so a Shift or Cmd click on a layer bar extends it. */
      previousRow: TimelineRowRef | null
      keyFrame: number | undefined
      x: number
      y: number
      moved: boolean
    }
  | {
      mode: 'span'
      row: TimelineRow
      side: 'start' | 'end'
      from: number
      edge: number
      clip: Clip
    }
  | { mode: 'scrub' }
  | {
      mode: 'bracket'
      /** Which part of the bracket was pressed: an end scales, the middle moves. */
      part: 'start' | 'end' | 'move'
      low: number
      high: number
      to: [number, number]
    }
  | {
      mode: 'keys'
      rowId: TimelineRowId
      /** The key under the press, and how far the selected keys have been dragged from it. */
      from: number
      delta: number
      /** Whether the key was already selected, so a click without a drag keeps the selection. */
      held: boolean
      /** The earliest and latest selected keys, which bound how far the drag may go. */
      low: number
      high: number
    }
  | { mode: 'contact'; action: ContactDragMode; contact: Contact; edge: number }
  | { mode: 'start' | 'end' | 'move'; workStart: number; workEnd: number }
)

function TimelineContent({ doc, clip }: { doc: DilemmaDocument; clip: Clip | null }) {
  const playheadFrame = useEditorState((s) => s.playhead.frame)
  const selection = useEditorState((s) => s.selection)
  const loop = useUi((s) => s.loopPlayback)
  const playing = useUi((s) => s.playing)
  const setPlaying = useUi((s) => s.setPlaying)
  const character = clip ? findCharacter(doc, clip.characterId) : undefined
  const expandedObjects = useUi((s) => s.expandedTimelineObjects)
  const expanded = !!character && expandedObjects.includes(character.id)
  const sceneClips = useEditorState((s) => s.sceneClips)
  const activeRow = useUi((s) => s.activeTimelineRow)
  const contactSelection = useUi((s) => s.selectedContact)
  const selected = selectedContact(clip ?? undefined, contactSelection)
  const timelineMode = useUi((s) => s.timelineMode)
  const showCurves = timelineMode === 'curves' && clip && character?.skeleton.joints.length
  const restoreSwitcherFocus = useRef(false)
  const controlsBar = useRef<HTMLDivElement>(null)
  const layersWidth = useUi((s) => s.panelSizes.layers)
  /** The layer list's width with every control showing: the default and the width the key buttons need. */
  const [fullWidth, setFullWidth] = useState<number>()
  const keyStepsHidden =
    layersWidth !== undefined && fullWidth !== undefined && layersWidth < fullWidth
  useLayoutEffect(() => {
    const bar = controlsBar.current
    const last = bar?.lastElementChild
    if (!bar || !last || keyStepsHidden) return
    // The bar's own content, its right padding and the list's 1px border.
    const natural = Math.ceil(
      last.getBoundingClientRect().right -
        bar.getBoundingClientRect().left +
        parseFloat(getComputedStyle(bar).paddingRight) +
        1,
    )
    setFullWidth((width) => (width === natural ? width : natural))
    // Measuring forces a layout, so it runs when the bar's controls or its room change, and
    // not on every playhead step.
  }, [character?.id, clip?.id, showCurves, keyStepsHidden, layersWidth])
  const timelineBody = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const timecodeField = useRef<HTMLInputElement>(null)
  const trackList = useRef<HTMLDivElement>(null)
  const paint = useRef<(() => void) | null>(null)
  const gesture = useRef<Drag | null>(null)
  const timelineRange = useUi((s) => s.timelineRange)
  const clipId = clip?.id ?? null
  const timing = useViewTiming()
  const { start, end, fps } = timing
  const workArea = useUi((s) => s.workArea)
  const frame = playheadFrame
  const animatedOnly = useUi((s) => s.animatedPropertiesOnly)
  const staged = useUi((s) => s.unkeyedTransforms)
  const selectedJointList = useMemo(
    () => selection.joints.filter((j) => j.characterId === character?.id).map((j) => j.joint),
    [selection.joints, character?.id],
  )
  const allRows = useMemo(
    () =>
      character && clip
        ? timelineRows(character, clip, {
            selected: selectedJointList,
            animatedOnly,
            characters: doc.characters,
          })
        : [PREVIEW_ROW],
    [character, clip, selectedJointList, animatedOnly, doc.characters],
  )
  const selectedLayer = useUi((s) => editingLayer(clip ?? undefined, s.selectedLayer))
  const renamingLayer = useUi((s) => s.renamingLayer)
  const disclosure = useUi((s) => s.layerDisclosure)
  const propertyDisclosure = useUi((s) => s.propertyDisclosure)
  const rows = useMemo(
    () => visibleRows(allRows, expanded, clipId, disclosure, propertyDisclosure, selectedLayer?.id),
    [allRows, expanded, clipId, disclosure, selectedLayer, propertyDisclosure],
  )
  // Every selected object gets a section, in scene order. The one being edited takes the
  // place of its own; the others list their keys and switch the timeline to them when used.
  const sections = useMemo((): TimelineSection[] => {
    if (!character) return []
    const picked = new Set([
      ...selection.joints.map((ref) => ref.characterId),
      ...selection.objects,
    ])
    return doc.characters.flatMap((object): TimelineSection[] => {
      if (object.id === character.id)
        return [
          {
            character,
            clip: clip ?? undefined,
            rows,
            active: true,
            expandable: allRows.length > 1,
          },
        ]
      if (!picked.has(object.id)) return []
      const take = sceneClip({ doc, sceneClips }, object.id)
      const joints = selection.joints
        .filter((ref) => ref.characterId === object.id)
        .map((ref) => ref.joint)
      const all: TimelineRow[] = take
        ? timelineRows(object, take, { selected: joints, animatedOnly, characters: doc.characters })
        : [{ id: 'character', name: object.name, joint: null, depth: 0, frames: [] }]
      const shown = visibleRows(
        all,
        expandedObjects.includes(object.id),
        take?.id ?? null,
        disclosure,
        propertyDisclosure,
        undefined,
      )
      return [
        {
          character: object,
          clip: take,
          rows: shown.map((row) => ({ ...row, objectId: object.id })),
          active: false,
          expandable: all.length > 1,
        },
      ]
    })
  }, [
    character,
    clip,
    doc,
    sceneClips,
    selection,
    rows,
    allRows.length,
    animatedOnly,
    expandedObjects,
    disclosure,
    propertyDisclosure,
  ])
  /** Every row the list shows, top to bottom, and where the edited object's rows start. */
  const displayRows = useMemo(
    () => (sections.length ? sections.flatMap((section) => section.rows) : rows),
    [sections, rows],
  )
  const activeOffset = Math.max(0, displayRows.indexOf(rows[0]!))
  const summary = allRows[0]!
  const selectedJoints = useMemo(
    () =>
      new Set(selection.joints.filter((j) => j.characterId === character?.id).map((j) => j.joint)),
    [selection.joints, character?.id],
  )
  const lead = selection.joints.findLast((ref) => ref.characterId === character?.id)
  const selectedProperty = useUi((s) => s.selectedProperty)
  const curveRows = useUi((s) => s.curveRows)
  const curveDraft = useUi((s) => s.curveDraft)
  const graph = useMemo(() => {
    if (!showCurves) return null
    const layerId = selectedLayer?.id
    const picked =
      curveRows?.clipId === clip.id
        ? curveRows.ids.filter((id) => allRows.some((row) => row.id === id))
        : []
    let channels = uniqueChannels(
      picked.flatMap((id) =>
        rowChannels(
          allRows.find((row) => row.id === id)!,
          allRows,
          clip,
          layerId,
        ),
      ),
    )
    if (!picked.length) {
      // Nothing picked in the list: show what the selected joint has keyed in the editing layer.
      const joint =
        lead?.joint ??
        clip.tracks.find((item) => character.skeleton.joints[item.joint])?.joint ??
        clip.limb?.tip ??
        0
      const control = lead?.control && channelControl(lead.control)
      channels =
        control && clip.controls?.[control]
          ? controlChannels(control, joint)
          : jointChannels(clip, joint, layerId)
      if (!channels.length) {
        const ik = clip.limb?.tip === joint
        const property: KeyProperty =
          selectedProperty !== 'ikTarget' || ik ? selectedProperty : 'rotations'
        channels = CURVE_AXES.map((axis): CurveChannel => ({ layerId, joint, property, axis }))
      }
    }
    const colors = channelColors(channels)
    const rowColors = new Map(
      channels.map((channel, i) => [`axis:${channelId(channel)}`, colors[i]!]),
    )
    const shown = picked.length
      ? picked
      : [...rowColors.keys()].filter((id) => allRows.some((row) => row.id === id))
    return { channels, colors, rowColors, shown: shown as TimelineRowId[] }
  }, [
    showCurves,
    clip,
    character,
    allRows,
    curveRows,
    selectedLayer,
    lead?.joint,
    selectedProperty,
  ])
  const layerSelection = useUi((s) => s.layerSelection)
  const pickedLayers = useMemo(
    () => new Set(selectedLayerIds(clipId, activeRow, layerSelection)),
    [clipId, activeRow, layerSelection],
  )
  const selectedRows = useMemo(() => {
    if (graph)
      return new Set(
        rows
          .filter((row) => graph.shown.includes(row.id) || graph.rowColors.has(row.id))
          .map((row) => row.id),
      )
    return new Set(
      rows
        .filter((row) => {
          if (row.id === 'character')
            return (
              (!expanded && selectedJoints.size > 0) ||
              selection.objects.includes(character?.id ?? '')
            )
          if (row.layer) return pickedLayers.has(row.layer.id)
          return row.axis !== undefined
            ? row.id === activeRow?.rowId && row.owner === selectedLayer?.id
            : row.contacts
              ? row.control === selected?.effector
              : row.control
                ? selection.joints.some(
                    (ref) => ref.characterId === character?.id && ref.control === row.control,
                  )
                : row.joint !== null &&
                  selectedJoints.has(row.joint) &&
                  (!row.property || row.property === selectedProperty)
        })
        .map((row) => row.id),
    )
  }, [
    rows,
    expanded,
    selectedJoints,
    selectedLayer,
    activeRow,
    pickedLayers,
    selected,
    selection.joints,
    character,
    selectedProperty,
    graph,
  ])
  const selectedRowIndex = rows.findIndex((row) =>
    row.axis !== undefined
      ? row.id === activeRow?.rowId
      : row.contacts
        ? row.control === selected?.effector
        : row.joint === lead?.joint &&
          row.control === lead?.control &&
          (!row.property || row.property === selectedProperty),
  )
  const rangeRow =
    timelineRange?.clipId === clipId
      ? rows.find((row) => row.id === timelineRange.rowId)
      : undefined
  const range = rangeRow ? timelineRange : null
  const keyboardRow =
    (activeRow?.clipId === clipId && rows.find((row) => row.id === activeRow.rowId)) ||
    rows[selectedRowIndex] ||
    summary
  const clamp = (value: number) => Math.min(end, Math.max(start, value))

  const { start: workStart, end: workEnd } = resolveWorkArea(timing, workArea ?? doc.workArea)
  const timecode = formatTimelineTime(frame, fps)
  const storedView = useUi((s) => s.timelineView)
  const view = resolveTimelineView(timing, storedView)
  const { start: viewStart, end: viewEnd } = view
  /** Pixels per frame across a canvas `width` wide. */
  const scaleFor = (width: number) =>
    Math.max(1, width - PAD * 2) / Math.max(1, viewEnd - viewStart)

  useLayoutEffect(() => {
    const field = timecodeField.current
    if (field && document.activeElement !== field) field.value = timecode
  }, [timecode])

  useEffect(() => {
    function clearSelection(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.target instanceof HTMLInputElement) return
      const ui = useUi.getState()
      if (ui.transformDraft || ui.viewportMarquee) return
      const drag = gesture.current
      if (
        drag?.mode !== 'select' &&
        drag?.mode !== 'contact' &&
        drag?.mode !== 'span' &&
        ui.timelineRange?.clipId !== clipId &&
        ui.selectedContact?.clipId !== clipId &&
        !(
          ui.activeTimelineRow?.clipId === clipId && ui.activeTimelineRow.rowId.startsWith('layer:')
        )
      )
        return
      event.preventDefault()
      ui.setActiveTimelineRow(null)
      ui.setTimelineRange(null)
      ui.setSelectedContact(null)
      if (drag?.mode === 'select' || drag?.mode === 'contact' || drag?.mode === 'span') {
        gesture.current = null
        const el = canvas.current
        if (el?.hasPointerCapture(drag.pointer)) el.releasePointerCapture(drag.pointer)
        paint.current?.()
      }
    }
    window.addEventListener('keydown', clearSelection, true)
    return () => window.removeEventListener('keydown', clearSelection, true)
  }, [clipId])

  // Switching to another object rebuilds the timeline: keep the list where it was.
  useLayoutEffect(() => {
    const { timelineScrollRestore: kept } = useUi.getState()
    if (kept === null || !trackList.current) return
    trackList.current.scrollTop = kept
    useUi.setState({ timelineScrollRestore: null })
  }, [])

  useLayoutEffect(() => {
    const list = trackList.current
    if (!list || selectedRowIndex < 0 || selectedRowIndex + activeOffset < 1) return
    const top = (selectedRowIndex + activeOffset) * TRACK_HEIGHT
    if (top < list.scrollTop + TRACK_HEIGHT) list.scrollTop = top - TRACK_HEIGHT
    else if (top + TRACK_HEIGHT > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + TRACK_HEIGHT - list.clientHeight
    }
  }, [selectedRowIndex, activeOffset, selectedJoints, expanded])

  useLayoutEffect(() => {
    const el = canvas.current
    if (!el) return
    paint.current = () => {
      const drag = gesture.current
      const preview =
        clip && drag?.mode === 'contact'
          ? dragContact(clip, drag.contact, drag.action, drag.edge - drag.anchor)
          : undefined
      draw(
        el,
        start,
        end,
        view,
        frame,
        drag?.mode === 'span' ? retimedRows(displayRows, drag) : displayRows,
        selectedRows,
        drag?.mode === 'select' && drag.moved,
        range,
        workStart,
        workEnd,
        trackList.current?.scrollTop ?? 0,
        selected?.id,
        preview,
        dragRetime(drag),
        bracketSpan(drag),
      )
    }
    paint.current()
    return () => {
      paint.current = null
    }
  }, [
    clip,
    start,
    end,
    viewStart,
    viewEnd,
    frame,
    displayRows,
    selectedRows,
    range,
    workStart,
    workEnd,
    selected?.id,
    showCurves,
  ])

  useEffect(() => {
    const redraw = () => paint.current?.()
    const observer = new ResizeObserver(redraw)
    if (canvas.current) observer.observe(canvas.current)
    return () => observer.disconnect()
  }, [showCurves])

  const wheel = useRef<(event: WheelEvent) => void>(() => {})
  wheel.current = (event) => {
    const el = canvas.current
    const list = trackList.current
    if (!el || event.metaKey) return
    const lines = event.deltaMode === 1 ? TRACK_HEIGHT : event.deltaMode === 2 ? el.clientHeight : 1
    const rect = el.getBoundingClientRect()
    const scale = scaleFor(rect.width)
    // A pinch arrives as a wheel with Ctrl held. Alt and a wheel zoom too, as in After Effects.
    if (event.ctrlKey || event.altKey) {
      event.preventDefault()
      const delta = (event.deltaY || event.deltaX) * lines
      const anchor = viewStart + (event.clientX - rect.left - PAD) / scale
      zoomView(2 ** (-delta / (event.ctrlKey ? 100 : 200)), anchor)
      return
    }
    const sideways = event.shiftKey ? event.deltaX || event.deltaY : event.deltaX
    if (Math.abs(sideways) > Math.abs(event.shiftKey ? 0 : event.deltaY)) {
      event.preventDefault()
      const ui = useUi.getState()
      ui.setTimelineView(panTimelineView(timing, ui.timelineView, (sideways * lines) / scale))
      return
    }
    if (list) list.scrollTop += event.deltaY * lines
  }

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const listener = (event: WheelEvent) => wheel.current(event)
    el.addEventListener('wheel', listener, { passive: false })
    return () => el.removeEventListener('wheel', listener)
  }, [showCurves])

  // Page the view along when the playhead leaves it, but not under a drag on the canvas.
  useEffect(() => {
    if (gesture.current) return
    const ui = useUi.getState()
    const next = revealFrame(timing, ui.timelineView, frame)
    if (next !== ui.timelineView) ui.setTimelineView(next)
  }, [frame, timing])

  /** Zoom in by `factor` around `anchor`, or around the playhead when it is in view. */
  function zoomView(factor: number, anchor?: number) {
    const ui = useUi.getState()
    const around =
      anchor ?? (frame >= viewStart && frame <= viewEnd ? frame : (viewStart + viewEnd) / 2)
    ui.setTimelineView(zoomTimelineView(timing, ui.timelineView, factor, around))
  }

  function seek(value: number) {
    setPlaying(false)
    editor.setPlayhead({ frame: clamp(value) })
  }

  function frameAt(clientX: number, rect: DOMRect) {
    return clamp(Math.round(viewStart + (clientX - rect.left - PAD) / scaleFor(rect.width)))
  }

  function keyAt(row: TimelineRow, clientX: number, clientY: number, rect: DOMRect) {
    const index = displayRows.indexOf(row)
    const scrollTop = index === 0 ? 0 : (trackList.current?.scrollTop ?? 0)
    const mid = HEADER + (index + 0.5) * TRACK_HEIGHT - scrollTop
    if (Math.abs(clientY - rect.top - mid) > 8) return undefined
    const scale = scaleFor(rect.width)
    let nearest: number | undefined
    let distance = 6
    for (const key of row.frames) {
      const offset = Math.abs(clientX - rect.left - PAD - (key - viewStart) * scale)
      if (offset <= distance) {
        nearest = key
        distance = offset
      }
    }
    return nearest
  }

  function spanHit(row: TimelineRow | undefined, clientX: number, rect: DOMRect) {
    if (!row?.layer || row.frames.length < 2) return
    const first = row.frames[0]!,
      last = row.frames.at(-1)!
    const scale = scaleFor(rect.width)
    const x = (value: number) => Math.round(PAD + (value - viewStart) * scale)
    if (x(last) - x(first) < MIN_GRIP_SPAN) return
    const offset = clientX - rect.left
    if (Math.abs(offset - x(first)) <= 5) return { side: 'start' as const, from: first }
    if (Math.abs(offset - x(last)) <= 5) return { side: 'end' as const, from: last }
  }

  function spanFrame(drag: Extract<Drag, { mode: 'span' }>, at: number) {
    const delta = at - drag.anchor
    // The span can squash until every key column sits one frame apart.
    const { frames } = drag.row
    const shortest = new Set(frames).size - 1
    return drag.side === 'start'
      ? Math.max(start, drag.clip.start, Math.min(frames.at(-1)! - shortest, drag.from + delta))
      : Math.min(end, drag.clip.end, Math.max(frames[0]! + shortest, drag.from + delta))
  }

  function contactHit(row: TimelineRow | undefined, clientX: number, rect: DOMRect) {
    if (!row?.contacts) return undefined
    const x = (value: number) => rect.left + PAD + (value - viewStart) * scaleFor(rect.width)
    for (const contact of row.contacts) {
      const left = x(contact.start)
      const right = Math.max(left + 6, x(contact.end))
      if (clientX < left - 2 || clientX > right + 2) continue
      const edge = Math.min((right - left) / 3, 6)
      const action: ContactDragMode =
        clientX < left + edge && contact.start !== contact.end
          ? 'start'
          : clientX > right - edge
            ? 'end'
            : 'move'
      return { contact, action }
    }
    return undefined
  }

  function selectTrackedContact(contact: Contact, row: TimelineRow) {
    if (!clip || !character) return
    if (row.joint !== null) {
      selectJoints([
        ...otherPicks(character.id),
        { characterId: character.id, joint: row.joint, control: contact.effector },
      ])
    }
    const ui = useUi.getState()
    ui.setTimelineRange(null)
    ui.setSelectedContact({ clipId: clip.id, id: contact.id })
    activateRow(row.id)
  }

  function modeAt(clientX: number, clientY: number, rect: DOMRect) {
    const row = clientY - rect.top
    if (row >= HEADER) {
      return 'select'
    }
    if (row < RULER) return 'scrub'
    const x = (value: number) => PAD + (value - viewStart) * scaleFor(rect.width)
    const pointer = clientX - rect.left
    const fromStart = Math.abs(pointer - x(workStart))
    const fromEnd = Math.abs(pointer - x(workEnd))
    if (Math.min(fromStart, fromEnd) <= 6) {
      return fromStart < fromEnd || (fromStart === fromEnd && pointer < x(workStart))
        ? 'start'
        : 'end'
    }
    return pointer > x(workStart) && pointer < x(workEnd) ? 'move' : 'scrub'
  }

  /** The earliest and latest keys inside a selection, on the rows it covers. */
  function selectedKeySpan(picked: TimelineRange | null): [number, number] | undefined {
    if (!picked || picked.clipId !== clipId) return undefined
    const ids = new Set(picked.marquee?.rows ?? [picked.rowId])
    const from = Math.min(picked.anchor, picked.edge)
    const to = Math.max(picked.anchor, picked.edge)
    let low = Infinity
    let high = -Infinity
    for (const row of rows) {
      if (
        !ids.has(row.id) &&
        !ids.has('character') &&
        !(row.owner !== undefined && ids.has(`layer:${row.owner}`))
      )
        continue
      for (const key of row.frames) {
        if (key < from || key > to) continue
        low = Math.min(low, key)
        high = Math.max(high, key)
      }
    }
    return low <= high ? [low, high] : undefined
  }

  /** Commit a bracket drag: the selected keys move, or scale from the end that stayed put. */
  function finishBracket(drag: Extract<Drag, { mode: 'bracket' }>) {
    if (gesture.current !== drag) return
    gesture.current = null
    retimeSelectedKeys({ from: [drag.low, drag.high], to: drag.to })
    paint.current?.()
  }

  /** Which part of the move-and-scale bracket is under the pointer. */
  function bracketHit(clientX: number, clientY: number, rect: DOMRect) {
    const span = selectedKeySpan(useUi.getState().timelineRange)
    if (!span || span[1] <= span[0]) return undefined
    const y = clientY - rect.top
    if (y < HEADER || y > HEADER + BRACKET_HEIGHT + 4) return undefined
    const scale = scaleFor(rect.width)
    const px = clientX - rect.left
    const left = PAD + (span[0] - viewStart) * scale - 5
    const right = PAD + (span[1] - viewStart) * scale + 5
    if (px < left - 4 || px > right + 4) return undefined
    if (px <= left + 7) return 'start' as const
    if (px >= right - 7) return 'end' as const
    return 'move' as const
  }

  /** Where the keys being dragged will land, for the preview. */
  function dragRetime(drag: Drag | null): KeyRetime | null {
    if (drag?.mode === 'keys' && drag.delta)
      return { from: [drag.low, drag.high], to: [drag.low + drag.delta, drag.high + drag.delta] }
    if (drag?.mode === 'bracket') return { from: [drag.low, drag.high], to: drag.to }
    return null
  }

  /** The frames the bracket spans: the selected keys, or where a drag is taking them. */
  function bracketSpan(drag: Drag | null): readonly [number, number] | null {
    if (drag?.mode === 'bracket') return drag.to
    const span = selectedKeySpan(useUi.getState().timelineRange)
    if (!span || span[1] <= span[0]) return null
    return drag?.mode === 'keys' ? [span[0] + drag.delta, span[1] + drag.delta] : span
  }

  /** Commit a key drag once, on release or when the pointer capture ends first. */
  function finishKeyDrag(drag: Extract<Drag, { mode: 'keys' }>) {
    if (gesture.current !== drag) return
    gesture.current = null
    if (drag.delta) {
      retimeSelectedKeys({
        from: [drag.low, drag.high],
        to: [drag.low + drag.delta, drag.high + drag.delta],
      })
      seek(drag.from + drag.delta)
    } else {
      const row = rows.find((item) => item.id === drag.rowId)
      if (row && drag.held) selectKey(row, drag.from)
      seek(drag.from)
    }
    paint.current?.()
  }

  /** Select one key, the way a click on it does. */
  function selectKey(row: TimelineRow, key: number) {
    const ui = useUi.getState()
    // Activating the row picks its layer, so later keying lands on the layer the key is on.
    activateRow(row.id)
    ui.setTimelineRange({ clipId, rowId: row.id, anchor: key, edge: key })
    if (row.layer) ui.setActiveTimelineRow(null)
  }

  function activateRow(rowId: TimelineRowId) {
    const row = rows.find((item) => item.id === rowId)
    const id = row?.layer?.id ?? row?.owner
    if (id) selectLayer(id)
    const property = row?.property
    if (property) useUi.getState().selectProperty(property)
    useUi.getState().setActiveTimelineRow({ clipId, rowId })
  }

  /** Picks the row the graph draws. In graph mode Shift, Cmd or Ctrl add or remove it. */
  function pickCurveRow(
    rowId: TimelineRowId,
    event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean },
  ) {
    if (!clipId) return
    const additive = graph && (event.shiftKey || event.metaKey || event.ctrlKey)
    const base = graph?.shown ?? []
    const ids = !additive
      ? [rowId]
      : base.includes(rowId)
        ? base.filter((id) => id !== rowId)
        : [...base, rowId]
    useUi.getState().setCurveRows({ clipId, ids })
  }

  function selectRange(rowId: TimelineRowId, anchor: number, edge: number) {
    useUi.getState().setTimelineRange(anchor === edge ? null : { clipId, rowId, anchor, edge })
  }

  function marquee(
    drag: Extract<Drag, { mode: 'select' }>,
    edge: number,
    y: number,
    rect: DOMRect,
  ) {
    const scroll = trackList.current?.scrollTop ?? 0
    const origin = rect.top + HEADER
    const top = Math.max(0, Math.min(drag.y, y) - origin)
    const bottom = Math.min(rect.height - HEADER, Math.max(drag.y, y) - origin)
    const hitRows = displayRows.filter(
      (row, i) =>
        !row.objectId &&
        !(row.id === 'character' && row.open) &&
        marqueeHitsRow(i, scroll, top, bottom),
    )
    useUi.getState().setTimelineRange({
      clipId,
      rowId: drag.rowId,
      anchor: drag.anchor,
      edge,
      marquee: { rows: hitRows.map((row) => row.id), top, bottom },
    })
  }

  function handleTimelineKey(event: ReactKeyEvent, rowId: TimelineRowId) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a' && !event.altKey) {
      event.preventDefault()
      useUi.setState({
        selectedContact: null,
        activeTimelineRow: null,
        timelineRange: {
          clipId,
          rowId: summary.id,
          anchor: start,
          edge: end,
          marquee: {
            rows: rows
              .filter((row) => !row.contacts && !row.rides && !(row.id === 'character' && row.open))
              .map((row) => row.id),
            top: 0,
            bottom: 0,
          },
        },
      })
      return
    }
    if (
      (event.key === '=' || event.key === '+' || event.key === '-') &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault()
      zoomView(event.key === '-' ? 0.5 : 2)
      return
    }
    if (event.key === '[' || event.key === ']') {
      event.preventDefault()
      commitWorkArea({
        start: event.key === '[' ? Math.min(frame, workEnd) : workStart,
        end: event.key === ']' ? Math.max(frame, workStart) : workEnd,
      })
      return
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const rowRange = range?.rowId === rowId ? range : null
    const offset = event.key === 'ArrowLeft' ? -1 : 1
    if (clip && selected && event.altKey) {
      const moved = dragContact(clip, selected, 'move', offset)
      if (moved.start !== selected.start) editEffectorContact(clip.id, moved.id, moved)
      return
    }
    if (event.shiftKey) useUi.getState().setSelectedContact(null)
    const next = clamp((event.shiftKey && rowRange ? rowRange.edge : frame) + offset)
    if (event.shiftKey) {
      activateRow(rowId)
      selectRange(rowId, rowRange?.anchor ?? frame, next)
    } else seek(next)
  }

  function toggleTracks() {
    if (!character) return
    const ui = useUi.getState()
    if (expanded) {
      if (rangeRow?.joint != null) ui.setTimelineRange(null)
      ui.setSelectedContact(null)
      activateRow(summary.id)
    }
    ui.setTimelineObjectExpanded(character.id, !expanded)
  }

  /**
   * Switches the timeline to another selected object, on the row that was used, and picks
   * `keys` there. The selection stays, so every object stays listed.
   */
  function editObject(row: TimelineRow, keys?: readonly [number, number]) {
    const take = sections.find((section) => section.character.id === row.objectId)?.clip
    if (!take) return
    useUi.setState({ timelineScrollRestore: trackList.current?.scrollTop ?? null })
    editor.setPlayhead({ clipId: take.id })
    const layerId = row.layer?.id ?? row.owner
    if (layerId) selectLayer(layerId)
    const ui = useUi.getState()
    if (row.property) ui.selectProperty(row.property)
    ui.setSelectedContact(null)
    ui.setActiveTimelineRow({ clipId: take.id, rowId: row.id })
    // The graph draws the row that was used, as a click on one of the edited object's rows does.
    ui.setCurveRows({ clipId: take.id, ids: [row.id] })
    ui.setTimelineRange(
      keys ? { clipId: take.id, rowId: row.id, anchor: keys[0], edge: keys[1] } : null,
    )
  }

  /**
   * What stays picked on the other selected objects when a row picks a joint of object `id`:
   * their joints, or the root joint of each object picked whole.
   */
  function otherPicks(id: string): JointRef[] {
    return [
      ...selection.joints.filter((ref) => ref.characterId !== id),
      ...selection.objects.flatMap((objectId) => {
        if (objectId === id) return []
        const root =
          findCharacter(doc, objectId)?.skeleton.joints.findIndex((joint) => joint.parent < 0) ?? -1
        return root < 0 ? [] : [{ characterId: objectId, joint: root }]
      }),
    ]
  }

  const rangeDescription =
    range && rangeRow
      ? range.anchor === range.edge
        ? ` ${rangeRow.name} key selected at frame ${range.anchor}.`
        : ` ${rangeRow.name || 'Preview'} range, frames ${Math.min(range.anchor, range.edge)} to ${Math.max(range.anchor, range.edge)}.`
      : ''
  const contactDescription = selected
    ? ` ${controlLabel(undefined, selected.effector)} contact, frames ${selected.start} to ${selected.end}. Alt and arrows to move. Delete to remove.`
    : ''
  const switchViewLabel = showCurves ? 'Switch to Keys view' : 'Switch to Curves view'

  const keyRefs = selection.joints
  const previousKey = clip ? keyframeInDirection(clip, frame, -1, keyRefs, character) : undefined
  const nextKey = clip ? keyframeInDirection(clip, frame, 1, keyRefs, character) : undefined

  /** One row under an object's header, for the object being edited or another selected one. */
  function trackRow(row: TimelineRow, section: TimelineSection): ReactNode {
    const { clip: take, character: object } = section
    const mine = section.active
    if (row.layer && take) {
      const layer = row.layer
      const action = `${layer.muted ? 'Unmute' : 'Mute'} ${row.name}`
      const additive = layer.mode === 'additive'
      return (
        <div
          key={row.id}
          className="timeline-row relative isolate flex items-center gap-1 border-b border-line pr-2 text-ink"
          data-tinted={mine && selectedRows.has(row.id) ? '' : undefined}
          onMouseDown={(event) => {
            // Shift and Cmd clicks add to the selection: keep focus and text where they are.
            const target = event.target as Element
            if (
              layerPick(event) !== 'replace' &&
              !target.closest('button, input, .inspector-field')
            )
              event.preventDefault()
          }}
          onClick={(event) => {
            if ((event.target as Element).closest('input, .inspector-field')) return
            if (!mine) editObject(row)
            selectLayerHeader(layer.id, layerPick(event))
            if (mine) pickCurveRow(row.id, event)
          }}
          data-layer-header={layer.id}
          style={{
            height: TRACK_HEIGHT,
            paddingLeft: rowIndent(row.depth),
            boxShadow: `inset 3px 0 ${trackColor(row)}`,
          }}
        >
          <button
            type="button"
            className="shell-icon size-5"
            aria-expanded={row.open}
            aria-label={`${row.open ? 'Collapse' : 'Expand'} ${row.name}`}
            title={`${row.open ? 'Collapse' : 'Expand'} ${row.name}`}
            onClick={(e) => {
              e.stopPropagation()
              useUi.setState({
                layerDisclosure: {
                  ...disclosure,
                  [JSON.stringify([take.id, layer.id])]: !row.open,
                },
              })
            }}
          >
            <Icon name="chevronRight" size={13} className={row.open ? 'rotate-90' : ''} />
          </button>
          {renamingLayer === JSON.stringify([take.id, layer.id]) ? (
            <input
              className="min-w-0 flex-1 rounded bg-raised px-1 font-medium outline-primary"
              ref={(node) => {
                if (node) {
                  node.focus()
                  node.select()
                }
              }}
              defaultValue={row.name}
              aria-label={`Rename ${row.name}`}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim()
                useUi.setState({ renamingLayer: null })
                if (name && name !== row.name)
                  editor.run(renameTransformLayer(take.id, layer.id, name))
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') e.currentTarget.value = row.name
                if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          ) : (
            <span
              role="button"
              tabIndex={0}
              aria-label={`Select ${row.name} layer`}
              onFocus={mine ? () => selectLayerHeader(layer.id) : undefined}
              aria-pressed={mine && pickedLayers.has(layer.id)}
              className="min-w-0 flex-1 truncate rounded-sm text-left font-medium outline-primary"
              title={`Select ${row.name}. Double-click or press F2 to rename.`}
              onDoubleClick={() =>
                useUi.setState({ renamingLayer: JSON.stringify([take.id, layer.id]) })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  e.stopPropagation()
                  if (!mine) editObject(row)
                  selectLayerHeader(layer.id, layerPick(e))
                } else if (e.key === 'F2') {
                  e.preventDefault()
                  useUi.setState({ renamingLayer: JSON.stringify([take.id, layer.id]) })
                }
              }}
            >
              {row.name}
            </span>
          )}
          <button
            className="shell-icon size-5"
            type="button"
            aria-label={action}
            title={action}
            aria-pressed={!layer.muted}
            onClick={(e) => {
              e.stopPropagation()
              if (!mine) editObject(row)
              toggleLayers(layer.id)
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M1 9q8-11 16 0-8 11-16 0z" />
              <circle cx="9" cy="9" r="2" />
              {layer.muted && <path d="m2 2 14 14" />}
            </svg>
          </button>
          <button
            className="shell-icon shell-toggle size-5"
            type="button"
            aria-label={`Additive ${row.name}`}
            title={additive ? 'Additive layer' : 'Override layer'}
            aria-pressed={additive}
            onClick={(e) => {
              e.stopPropagation()
              if (!mine) editObject(row)
              editor.run(setLayerMode(take.id, layer.id, additive ? 'override' : 'additive'))
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <path d="M9 4v10M4 9h10" />
            </svg>
          </button>
          <div className="w-[58px] shrink-0">
            <NumberField
              label={`${row.name} weight`}
              value={layer.weight ?? 1}
              min={0}
              max={1}
              step={0.01}
              decimals={2}
              onFocus={() => {
                if (!mine) editObject(row)
              }}
              onCommit={(weight) => {
                if (!mine) editObject(row)
                editor.run(setLayerWeight(take.id, layer.id, weight))
              }}
            />
          </div>
        </div>
      )
    }
    const joint = row.joint
    const rowSelected = mine && selectedRows.has(row.id)
    const rest = joint !== null ? object?.skeleton.joints[joint]?.rest : undefined
    const draft = take && curveDraft?.clipId === take.id ? curveDraft.edits : undefined
    const value =
      take && rest && row.axis !== undefined && row.property && joint !== null
        ? formatChannelValue(
            row.property,
            channelValue(
              take,
              rest,
              { layerId: row.owner, joint, property: row.property, axis: row.axis },
              frame,
              draft,
            ),
          )
        : undefined
    const propertyTarget =
      take && rest && row.id.startsWith('transform:') && row.property && joint !== null
        ? { layerId: row.owner, joint, property: row.property }
        : undefined
    const curveColor = mine ? graph?.rowColors.get(row.id) : undefined
    const keyTarget =
      take && row.axis !== undefined && row.property && joint !== null
        ? { layerId: row.owner, joint, property: row.property, axis: row.axis }
        : undefined
    // A property's key toggle sits under its parent's chevron and its name lines up
    // with the parent's name. The axes of an open property indent one step further.
    const toggleInset = rowIndent(row.depth - 1)
    // The parent's name starts after its 20px chevron and the row's 4px gap.
    const nameInset = toggleInset + 24 + (row.group ? 14 : 0)
    const keyedHere = row.frames.includes(frame)
    const keyAction = `${keyedHere ? 'Remove' : 'Add'} ${row.name} key at frame ${frame}`
    const keyButton = (onClick: () => void) => (
      <button
        type="button"
        className={`shell-icon absolute top-1/2 z-10 size-5 -translate-y-1/2 ${keyedHere ? '[&_path]:fill-current' : 'text-faint'}`}
        style={{ left: toggleInset, ...(keyedHere && { color: row.color }) }}
        aria-label={keyAction}
        aria-pressed={keyedHere}
        title={keyAction}
        onClick={(event) => {
          event.stopPropagation()
          if (!mine) editObject(row)
          onClick()
        }}
      >
        <Icon name="keyframe" size={12} />
      </button>
    )
    if (propertyTarget && take && rest) {
      const { property } = propertyTarget
      const pending = staged.find(
        (edit) =>
          edit.joint.characterId === object!.id &&
          edit.joint.joint === joint &&
          edit.key.channel === property,
      )?.key.value
      const axes = pending
        ? restAxes(
            rest,
            property,
            layerKeys(take, row.owner, frame, [
              {
                joint: propertyTarget.joint,
                key: { channel: property, value: pending } as TransformKey,
              },
            ])[0]!.key.value,
          )
        : CURVE_AXES.map((axis) =>
            channelValue(take, rest, { ...propertyTarget, axis }, frame, draft),
          )
      const axisToggle = `${row.open ? 'Hide' : 'Show'} ${row.name} X, Y and Z`
      const toggleAxes = () =>
        useUi.setState({
          propertyDisclosure: {
            ...propertyDisclosure,
            [JSON.stringify([take.id, row.id])]: !row.open,
          },
        })
      return (
        <div
          key={row.id}
          className="timeline-row relative isolate flex items-center gap-0.5 border-b border-line pr-2 text-muted hover:bg-control"
          style={{
            height: TRACK_HEIGHT,
            boxShadow: `inset 3px 0 ${trackColor(row)}`,
            paddingLeft: nameInset,
          }}
          data-tinted={rowSelected ? '' : undefined}
          // The whole row picks its keys, or opens its axes when it has none.
          onClick={(event) => {
            pickRow(event)
            if (!row.frames.length) toggleAxes()
          }}
          onDoubleClick={(event) => {
            if (row.frames.length && !(event.target as Element).closest('button[aria-expanded]'))
              toggleAxes()
          }}
        >
          {keyButton(() => togglePropertyKey(propertyTarget))}
          <button
            type="button"
            className="min-w-0 truncate text-left outline-primary hover:text-ink"
            data-timeline-track
            aria-pressed={rowSelected}
            title={row.name}
            onKeyDown={mine ? (event) => handleTimelineKey(event, row.id) : undefined}
          >
            {row.name}
          </button>
          <button
            type="button"
            className="shell-icon size-5 text-faint"
            aria-expanded={row.open}
            aria-label={axisToggle}
            title={axisToggle}
            onClick={(event) => {
              event.stopPropagation()
              toggleAxes()
            }}
          >
            <Icon name="chevronRight" size={12} className={row.open ? 'rotate-90' : ''} />
          </button>
          <span
            aria-hidden="true"
            className={`ml-auto shrink-0 pl-2 tabular-nums ${curveColor ? '' : 'text-faint'}`}
            style={curveColor ? { color: curveColor } : undefined}
          >
            {formatTransformValue(property, axes)}
          </span>
        </div>
      )
    }
    const rowButton = (
      <button
        key={row.id}
        type="button"
        className="timeline-row relative isolate block w-full truncate border-b border-line pr-1 text-left text-muted hover:bg-control hover:text-ink"
        style={{
          height: TRACK_HEIGHT,
          boxShadow: `inset 3px 0 ${trackColor(row)}`,
          // Each level indents one step: object, then layer, then property.
          paddingLeft: keyTarget ? nameInset : rowIndent(row.depth) + 24,
          ...(value && { paddingRight: 72 }),
        }}
        data-timeline-track
        aria-pressed={rowSelected}
        data-tinted={rowSelected ? '' : undefined}
        title={row.name}
        onClick={pickRow}
        onKeyDown={mine ? (event) => handleTimelineKey(event, row.id) : undefined}
      >
        {row.group && row.axis !== undefined ? 'XYZ'[row.axis] : row.name}
        {value && (
          <span
            aria-hidden="true"
            className={`absolute top-1/2 right-2 -translate-y-1/2 tabular-nums ${curveColor ? '' : 'text-faint'}`}
            style={curveColor ? { color: curveColor } : undefined}
          >
            {value}
          </span>
        )}
      </button>
    )
    if (!keyTarget) return rowButton
    return (
      <div key={row.id} className="relative isolate">
        {rowButton}
        {keyButton(() => toggleAxisKey(keyTarget))}
      </div>
    )
    /** Picks the row and its keys. A row of another object switches the timeline to that object first. */
    function pickRow(event: ReactMouseEvent) {
      if (mine) {
        clickRow()
        pickCurveRow(row.id, event)
        return
      }
      const first = row.frames[0]
      const last = row.frames.at(-1)
      editObject(row, first === undefined || last === undefined ? undefined : [first, last])
    }
    function clickRow() {
      if (!object) return
      const contact =
        row.contacts?.find((entry) => frame >= entry.start && frame <= entry.end) ??
        row.contacts?.[0]
      if (contact) {
        selectTrackedContact(contact, row)
        seek(contact.start)
        return
      }
      useUi.getState().setSelectedContact(null)
      const ride =
        row.rides?.find(({ span }) => frame >= span.start && frame <= span.end) ?? row.rides?.[0]
      if (ride) {
        seek(ride.span.start)
        return
      }
      if (row.id === 'ik') useUi.getState().selectProperty('ikTarget')
      activateRow(row.id)
      // Picking a property picks every key on it, ready to move or delete.
      const first = row.frames[0]
      const last = row.frames.at(-1)
      if (clipId && first !== undefined && last !== undefined)
        useUi.getState().setTimelineRange({ clipId, rowId: row.id, anchor: first, edge: last })
      if (joint === null) return
      // The other selected objects stay picked, so the timeline keeps listing them.
      selectJoints([
        ...otherPicks(object.id),
        {
          characterId: object.id,
          joint,
          ...(row.control && { control: row.control }),
        },
      ])
    }
  }

  const controls = (
    <div
      ref={controlsBar}
      role="group"
      aria-label="Timeline controls"
      className={`flex shrink-0 items-center gap-2 p-1 ${character ? 'border-b border-line' : ''}`}
      style={{ height: HEADER }}
    >
      <input
        ref={timecodeField}
        type="text"
        defaultValue={timecode}
        autoComplete="off"
        spellCheck={false}
        title={`Frame ${frame} of ${end}`}
        aria-label="Current time"
        aria-description="Enter a frame number, seconds like 1s, or a timecode like 00:01:00."
        className="shrink-0 rounded-md px-2 py-1 text-center font-mono tabular-nums text-ink outline-none select-text ring-muted ring-inset hover:bg-control focus:bg-raised focus-visible:ring-1 group-has-[canvas:focus-visible:not([data-pointer-focus])]/timeline:ring-1"
        style={{ width: `calc(${timecode.length}ch + 1rem)` }}
        onFocus={(event) => {
          setPlaying(false)
          event.currentTarget.select()
        }}
        onChange={(event) => event.currentTarget.setCustomValidity('')}
        onBlur={(event) => {
          const field = event.currentTarget
          const enteredFrame = parseTimelineTime(field.value, fps)
          const next = enteredFrame === undefined ? frame : clamp(enteredFrame)
          field.setCustomValidity('')
          field.value = formatTimelineTime(next, fps)
          if (next !== frame) seek(next)
        }}
        onKeyDown={(event) => {
          const field = event.currentTarget
          if (event.key === 'Enter') {
            event.preventDefault()
            if (parseTimelineTime(field.value, fps) === undefined) {
              field.setCustomValidity('Enter a frame like 24 or a time like 00:01:00.')
              field.reportValidity()
              return
            }
          } else if (event.key === 'Escape') {
            event.preventDefault()
            field.value = timecode
          } else {
            return
          }
          const surface = canvas.current ?? timelineBody.current?.querySelector('canvas')
          surface?.focus({ preventScroll: true })
        }}
      />
      <div role="group" aria-label="Playback" className="flex items-center gap-1.5">
        <TransportButton label="First frame" disabled={frame === start} onClick={() => seek(start)}>
          <Icon name="skip" className="-scale-x-100" />
        </TransportButton>
        {!keyStepsHidden && (
          <TransportButton
            label="Previous key"
            shortcut=","
            disabled={previousKey === undefined}
            onClick={() => seekKeyframe(-1)}
          >
            <Icon name="keyStep" className="-scale-x-100" />
          </TransportButton>
        )}
        <TransportButton
          label={playing ? 'Pause' : 'Play'}
          shortcut="Space"
          onClick={() => setPlaying(!playing)}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </TransportButton>
        {!keyStepsHidden && (
          <TransportButton
            label="Next key"
            shortcut="."
            disabled={nextKey === undefined}
            onClick={() => seekKeyframe(1)}
          >
            <Icon name="keyStep" />
          </TransportButton>
        )}
        <TransportButton label="Last frame" disabled={frame === end} onClick={() => seek(end)}>
          <Icon name="skip" />
        </TransportButton>
        <button
          type="button"
          data-timeline-track
          className="shell-icon"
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
      <button
        ref={(button) => {
          if (!button || !restoreSwitcherFocus.current) return
          restoreSwitcherFocus.current = false
          button.focus({ preventScroll: true })
        }}
        type="button"
        aria-label={switchViewLabel}
        title={switchViewLabel}
        disabled={!clip || !character?.skeleton.joints.length}
        className="shell-icon focus-visible:outline-primary"
        data-timeline-track
        onClick={(event) => {
          restoreSwitcherFocus.current = document.activeElement === event.currentTarget
          useUi.getState().setTimelineMode(showCurves ? 'keys' : 'curves')
        }}
      >
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {showCurves ? (
            <>
              <path d="M3 5.5h14M3 14.5h14" />
              <path
                d="m7 5.5 2.5-2.5 2.5 2.5L9.5 8Zm-2 9L7.5 12l2.5 2.5L7.5 17Z"
                fill="currentColor"
                stroke="none"
              />
            </>
          ) : (
            <>
              <path d="M3.5 3v13.5H17M6.5 13.5c4.5 0 3.5-8 9-8" />
              <path
                d="m5 13.5 1.5-1.5L8 13.5 6.5 15ZM14 5.5 15.5 4 17 5.5 15.5 7Z"
                fill="currentColor"
                stroke="none"
              />
            </>
          )}
        </svg>
      </button>
    </div>
  )

  return (
    <div
      className="group/timeline grid h-full grid-rows-[minmax(0,1fr)_auto] overflow-hidden border-t border-line bg-panel"
      style={{
        gridTemplateColumns: `${layersWidth === undefined ? 'max-content' : `${layersWidth}px`} minmax(0,1fr)`,
      }}
    >
      <div className="relative flex min-h-0 min-w-0 flex-col border-r border-line">
        {controls}
        <ResizeHandle
          label="Resize layer list"
          vertical
          growsPositive
          sizeOf={(target) => target.parentElement!.getBoundingClientRect().width}
          setSize={(size, target) => {
            const ui = useUi.getState()
            if (size === undefined) {
              ui.setPanelSize('layers', undefined)
              return
            }
            const full = fullWidth ?? target.parentElement!.getBoundingClientRect().width
            const min = full - KEY_STEPS_WIDTH
            const max = Math.max(full, target.parentElement!.parentElement!.clientWidth * 0.6)
            ui.setPanelSize('layers', Math.round(Math.min(max, Math.max(min, size))))
          }}
        />
        <div
          ref={trackList}
          hidden={!character}
          onScroll={() => paint.current?.()}
          className="min-h-0 flex-1 overflow-y-auto [contain:inline-size]"
          style={{ scrollPaddingTop: TRACK_HEIGHT }}
        >
          {sections.map((section, index) => {
            const { character: object, clip: take } = section
            const header = section.rows[0]!
            const open = section.active ? expanded : expandedObjects.includes(object.id)
            const tracksId = section.active
              ? 'timeline-joint-tracks'
              : `timeline-joint-tracks-${object.id}`
            return (
              <Fragment key={object.id}>
                <div
                  // The first header stays pinned above the rows that scroll under it.
                  className={`timeline-row ${index === 0 ? 'sticky top-0 z-20' : 'relative'} isolate flex items-center border-b border-line bg-panel ${section.expandable ? 'timeline-row-hover' : ''} ${object.hidden ? '[&_.truncate]:text-faint' : ''}`}
                  data-tinted={
                    (
                      section.active
                        ? selectedRows.has(header.id)
                        : selection.objects.includes(object.id)
                    )
                      ? ''
                      : undefined
                  }
                  style={{ height: TRACK_HEIGHT }}
                >
                  {section.expandable ? (
                    // The toggle spans the whole row, so its highlight does too. The switches sit
                    // above it on the right, and the name stops short of them.
                    <button
                      type="button"
                      className="absolute inset-0 flex min-w-0 items-center gap-1.5 pr-16 pl-2 text-left font-medium text-ink focus-visible:-outline-offset-2"
                      data-timeline-track
                      aria-expanded={open}
                      aria-controls={tracksId}
                      onClick={
                        section.active
                          ? toggleTracks
                          : () => useUi.getState().setTimelineObjectExpanded(object.id, !open)
                      }
                      onKeyDown={
                        section.active ? (e) => handleTimelineKey(e, header.id) : undefined
                      }
                      title={header.name}
                    >
                      <Icon
                        name="chevronRight"
                        size={14}
                        className={`shrink-0 text-faint ${open ? 'rotate-90' : ''}`}
                      />
                      <span className="truncate">{header.name}</span>
                    </button>
                  ) : (
                    <span className="min-w-0 flex-1 truncate px-2 font-medium text-ink">
                      {header.name}
                    </span>
                  )}
                  <ObjectSwitches id={object.id} name={header.name} hidden={!!object.hidden} />
                </div>
                <div
                  id={tracksId}
                  role="group"
                  aria-label={`${header.name} tracks`}
                  hidden={!open || !take}
                >
                  {open && section.rows.slice(1).map((row) => trackRow(row, section))}
                </div>
              </Fragment>
            )
          })}
        </div>
      </div>
      {graph && clip && character ? (
        <CurveWorkspace
          clip={clip}
          character={character}
          channels={graph.channels}
          colors={graph.colors}
          frame={frame}
          workStart={workStart}
          workEnd={workEnd}
          seek={seek}
        />
      ) : (
        <>
          <canvas
            ref={canvas}
            tabIndex={0}
            id="timeline-frames"
            aria-label="Timeline frames"
            aria-description={`Frame ${frame}.${rangeDescription}${contactDescription} Drag a layer edge grip to move its outer key. Drag across rows and frames to select keys. Pinch, or scroll with Alt held, to zoom; scroll sideways or with Shift held to pan; press equals or minus to zoom in or out. Backspace or Delete removes selected keys. Use arrows to seek, Shift and arrows to select, comma and period to jump between keys, B to set the work area start, or N to set its end.`}
            className="block h-full min-h-0 w-full touch-none cursor-default bg-timeline outline-none"
            onKeyDown={(e) => handleTimelineKey(e, keyboardRow.id)}
            onBlur={(e) => delete e.currentTarget.dataset.pointerFocus}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return
              e.preventDefault()
              // A press focuses the canvas without the keyboard focus ring on the time field.
              e.currentTarget.dataset.pointerFocus = ''
              e.currentTarget.focus({ preventScroll: true })
              const rect = e.currentTarget.getBoundingClientRect()
              const anchor = frameAt(e.clientX, rect)
              const mode = modeAt(e.clientX, e.clientY, rect)
              const row = timelineRowAt(
                displayRows,
                e.clientY - rect.top - HEADER,
                trackList.current?.scrollTop ?? 0,
              )
              const pointer = e.pointerId
              const part = bracketHit(e.clientX, e.clientY, rect)
              const keySpan = part && selectedKeySpan(useUi.getState().timelineRange)
              if (part && keySpan) {
                setPlaying(false)
                gesture.current = {
                  pointer,
                  anchor,
                  mode: 'bracket',
                  part,
                  low: keySpan[0],
                  high: keySpan[1],
                  to: [keySpan[0], keySpan[1]],
                }
                e.currentTarget.setPointerCapture(pointer)
                e.currentTarget.style.cursor = part === 'move' ? 'grabbing' : 'ew-resize'
                paint.current?.()
                return
              }
              // Another object's row switches the timeline to it, picking the key under the press.
              if (row?.objectId) {
                if (mode === 'select') {
                  const key = keyAt(row, e.clientX, e.clientY, rect)
                  editObject(row, key === undefined ? undefined : [key, key])
                  seek(key ?? anchor)
                }
                return
              }
              const span = spanHit(row, e.clientX, rect)
              if (span && row && clip) {
                setPlaying(false)
                gesture.current = {
                  pointer,
                  anchor,
                  mode: 'span',
                  row,
                  clip,
                  ...span,
                  edge: span.from,
                }
                e.currentTarget.setPointerCapture(pointer)
                e.currentTarget.style.cursor = 'ew-resize'
                return
              }
              const hit = contactHit(row, e.clientX, rect)
              if (hit && row && clip) {
                gesture.current = { pointer, anchor, mode: 'contact', edge: anchor, ...hit }
                selectTrackedContact(hit.contact, row)
                seek(Math.min(hit.contact.end, Math.max(hit.contact.start, anchor)))
                e.currentTarget.style.cursor = cursorFor(hit.action, true)
                e.currentTarget.setPointerCapture(pointer)
                paint.current?.()
                return
              }
              useUi.getState().setSelectedContact(null)
              const key =
                mode === 'select' && row ? keyAt(row, e.clientX, e.clientY, rect) : undefined
              if (row && key !== undefined) {
                const current = useUi.getState().timelineRange
                const held = Boolean(
                  current &&
                  current.clipId === clipId &&
                  key >= Math.min(current.anchor, current.edge) &&
                  key <= Math.max(current.anchor, current.edge) &&
                  (current.marquee?.rows ?? [current.rowId]).some(
                    (id) =>
                      id === row.id ||
                      id === 'character' ||
                      (row.owner !== undefined && id === `layer:${row.owner}`),
                  ),
                )
                if (!held) selectKey(row, key)
                const [low, high] = selectedKeySpan(useUi.getState().timelineRange) ?? [key, key]
                gesture.current = {
                  pointer,
                  anchor: key,
                  mode: 'keys',
                  rowId: row.id,
                  from: key,
                  delta: 0,
                  held,
                  low,
                  high,
                }
                e.currentTarget.style.cursor = cursorFor('keys', true)
                e.currentTarget.setPointerCapture(pointer)
                paint.current?.()
                return
              }
              if (mode === 'select') {
                gesture.current = {
                  pointer,
                  anchor,
                  mode,
                  rowId: row?.id ?? summary.id,
                  previousRow: useUi.getState().activeTimelineRow,
                  keyFrame: row && keyAt(row, e.clientX, e.clientY, rect),
                  x: e.clientX,
                  y: e.clientY,
                  moved: false,
                }
                useUi.getState().setActiveTimelineRow(null)
                if (row && !row.layer && !row.owner) activateRow(row.id)
                useUi.getState().setTimelineRange(null)
                seek(anchor)
              } else if (mode === 'scrub') {
                gesture.current = { pointer, anchor, mode }
                seek(anchor)
              } else {
                gesture.current = { pointer, anchor, mode, workStart, workEnd }
              }
              e.currentTarget.style.cursor = cursorFor(mode, true)
              e.currentTarget.setPointerCapture(pointer)
            }}
            onPointerMove={(e) => {
              const drag = gesture.current
              const rect = e.currentTarget.getBoundingClientRect()
              if (!drag) {
                const row = timelineRowAt(
                  displayRows,
                  e.clientY - rect.top - HEADER,
                  trackList.current?.scrollTop ?? 0,
                )
                const part = bracketHit(e.clientX, e.clientY, rect)
                if (part) {
                  e.currentTarget.style.cursor = part === 'move' ? 'grab' : 'ew-resize'
                  return
                }
                if (row?.objectId) {
                  e.currentTarget.style.cursor = 'default'
                  return
                }
                if (spanHit(row, e.clientX, rect)) {
                  e.currentTarget.style.cursor = 'ew-resize'
                  return
                }
                if (row && keyAt(row, e.clientX, e.clientY, rect) !== undefined) {
                  e.currentTarget.style.cursor = cursorFor('keys')
                  return
                }
                const hit = contactHit(row, e.clientX, rect)
                e.currentTarget.style.cursor = cursorFor(
                  hit?.action ?? modeAt(e.clientX, e.clientY, rect),
                )
                return
              }
              if (drag.pointer !== e.pointerId) return
              const edge = frameAt(e.clientX, rect)
              const setWorkArea = useUi.getState().setWorkArea
              switch (drag.mode) {
                case 'span':
                  drag.edge = spanFrame(drag, edge)
                  paint.current?.()
                  break
                case 'contact':
                  drag.edge = edge
                  paint.current?.()
                  break
                case 'select':
                  drag.moved ||= Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4
                  if (drag.moved)
                    marquee(drag, edge, e.clientY, e.currentTarget.getBoundingClientRect())
                  break
                case 'scrub':
                  seek(edge)
                  break
                case 'bracket': {
                  const { low, high } = drag
                  const to: [number, number] =
                    drag.part === 'move'
                      ? ((delta) => [low + delta, high + delta])(
                          Math.max(start - low, Math.min(end - high, edge - drag.anchor)),
                        )
                      : drag.part === 'start'
                        ? [Math.max(start, Math.min(high - 1, edge)), high]
                        : [low, Math.min(end, Math.max(low + 1, edge))]
                  if (to[0] !== drag.to[0] || to[1] !== drag.to[1]) {
                    drag.to = to
                    paint.current?.()
                  }
                  break
                }
                case 'keys': {
                  const delta = Math.max(
                    start - drag.low,
                    Math.min(end - drag.high, edge - drag.from),
                  )
                  if (delta !== drag.delta) {
                    drag.delta = delta
                    paint.current?.()
                  }
                  break
                }
                case 'start':
                  setWorkArea({ start: Math.min(edge, drag.workEnd), end: drag.workEnd })
                  break
                case 'end':
                  setWorkArea({ start: drag.workStart, end: Math.max(edge, drag.workStart) })
                  break
                case 'move': {
                  const delta = Math.max(
                    start - drag.workStart,
                    Math.min(end - drag.workEnd, edge - drag.anchor),
                  )
                  setWorkArea({ start: drag.workStart + delta, end: drag.workEnd + delta })
                  break
                }
              }
            }}
            onPointerUp={(e) => {
              const drag = gesture.current
              if (!drag || drag.pointer !== e.pointerId) return
              if (drag.mode === 'start' || drag.mode === 'end' || drag.mode === 'move') {
                const area = useUi.getState().workArea
                if (area) commitWorkArea(area)
                return
              }
              if (drag.mode === 'keys') {
                finishKeyDrag(drag)
                return
              }
              if (drag.mode === 'bracket') {
                finishBracket(drag)
                return
              }
              if (drag.mode === 'span') {
                gesture.current = null
                const to = spanFrame(
                  drag,
                  frameAt(e.clientX, e.currentTarget.getBoundingClientRect()),
                )
                const { row } = drag
                const target = row.layer
                  ? { layerId: row.layer.id }
                  : row.property && row.joint !== null
                    ? { joint: row.joint, property: row.property }
                    : null
                if (target && clip === drag.clip && to !== drag.from)
                  editor.run(moveTransformEdge(clip.id, target, drag.side, to))
                if (clip === drag.clip) {
                  activateRow(row.id)
                  const ui = useUi.getState()
                  const pickedKey = !row.layer || (!row.open && to === drag.from)
                  ui.setSelectedContact(null)
                  ui.setTimelineRange(
                    pickedKey ? { clipId, rowId: row.id, anchor: to, edge: to } : null,
                  )
                  if (pickedKey && row.layer) ui.setActiveTimelineRow(null)
                  seek(to)
                }
                paint.current?.()
                return
              }
              if (drag.mode === 'contact' && clip) {
                gesture.current = null
                const edge = frameAt(e.clientX, e.currentTarget.getBoundingClientRect())
                const original = clip.contacts?.find(({ id }) => id === drag.contact.id)
                if (original === drag.contact) {
                  const next = dragContact(clip, original, drag.action, edge - drag.anchor)
                  if (next.start !== original.start || next.end !== original.end) {
                    editEffectorContact(clip.id, original.id, next)
                    seek(Math.min(next.end, Math.max(next.start, frame)))
                  }
                }
                paint.current?.()
                return
              }
              if (drag.mode !== 'select') return
              const moved = drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4
              if (!moved && drag.keyFrame !== undefined) activateRow(drag.rowId)
              const clickedRow = rows.find((row) => row.id === drag.rowId)
              if (
                !moved &&
                clickedRow?.layer &&
                drag.keyFrame === undefined &&
                clickedRow.frames.length &&
                drag.anchor >= clickedRow.frames[0]! &&
                drag.anchor <= clickedRow.frames.at(-1)!
              ) {
                const pick = layerPick(e)
                if (pick !== 'replace') useUi.getState().setActiveTimelineRow(drag.previousRow)
                selectLayerHeader(clickedRow.layer.id, pick)
              }
              if (!moved && drag.keyFrame !== undefined) {
                useUi.getState().setTimelineRange({
                  clipId,
                  rowId: drag.rowId,
                  anchor: drag.keyFrame,
                  edge: drag.keyFrame,
                })
                if (clickedRow?.layer) useUi.getState().setActiveTimelineRow(null)
                seek(drag.keyFrame)
              } else if (moved) {
                const edge = frameAt(e.clientX, e.currentTarget.getBoundingClientRect())
                marquee(drag, edge, e.clientY, e.currentTarget.getBoundingClientRect())
              }
            }}
            onPointerCancel={(e) => {
              useUi.getState().setWorkArea(null)
              const drag = gesture.current
              if (drag?.mode === 'select' && drag.pointer === e.pointerId) {
                useUi.getState().setTimelineRange(null)
              }
            }}
            onDoubleClick={(e) => {
              const y = e.clientY - e.currentTarget.getBoundingClientRect().top
              if (y >= RULER && y < HEADER) commitWorkArea(null)
            }}
            title={`Work area ${workStart}–${workEnd}. Press B to set the start or N to set the end. Drag handles to trim or double-click to reset.`}
            onLostPointerCapture={(e) => {
              const drag = gesture.current
              // The browser can drop the capture before the release reaches the canvas. A key drag
              // still lands where it was let go instead of snapping back.
              if (drag?.mode === 'keys' && drag.pointer === e.pointerId) {
                finishKeyDrag(drag)
                return
              }
              if (drag?.mode === 'bracket' && drag.pointer === e.pointerId) {
                finishBracket(drag)
                return
              }
              if (gesture.current?.pointer === e.pointerId) {
                gesture.current = null
                paint.current?.()
              }
              e.currentTarget.style.cursor = cursorFor(
                modeAt(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect()),
              )
            }}
          />
        </>
      )}
      <div
        className="flex min-w-0 items-center border-t border-r border-line px-2"
        style={{ height: FOOTER_HEIGHT }}
      >
        <HistoryBar />
      </div>
      {graph ? (
        <div
          className="flex min-w-0 items-center justify-end border-t border-line"
          style={{ height: FOOTER_HEIGHT }}
        >
          <TimelineStatus />
        </div>
      ) : (
        <TimelineZoom
          scene={timing}
          frame={frame}
          view={view}
          stored={storedView}
          zoom={zoomView}
          canvasId="timeline-frames"
        >
          <TimelineStatus />
        </TimelineZoom>
      )}
    </div>
  )
}

/** Preview a span drag: the layer bar and every key under it scale from the fixed edge. */
function retimedRows(
  rows: TimelineRow[],
  drag: { row: TimelineRow; side: 'start' | 'end'; edge: number },
) {
  const placed = retimeSpan(drag.row.frames, drag.side, drag.edge)
  if (!placed) return rows
  const layerId = drag.row.layer?.id
  return rows.map((row) =>
    row === drag.row || (layerId !== undefined && !row.objectId && row.owner === layerId)
      ? { ...row, frames: row.frames.map((f) => placed.get(f) ?? f) }
      : row,
  )
}

function cursorFor(mode: string, dragging = false): string {
  if (mode === 'start' || mode === 'end') return 'ew-resize'
  if (mode === 'move' || mode === 'keys') return dragging ? 'grabbing' : 'grab'
  return mode === 'scrub' ? 'ew-resize' : 'default'
}

function draw(
  el: HTMLCanvasElement,
  start: number,
  end: number,
  view: FrameSpan,
  frame: number,
  rows: readonly TimelineRow[],
  selectedRows: ReadonlySet<TimelineRowId>,
  draggingMarquee: boolean,
  range: TimelineRange | null,
  workStart: number,
  workEnd: number,
  scrollTop: number,
  selectedContactId: string | undefined,
  preview: Contact | undefined,
  /** Where a drag in flight puts the selected keys, or null. */
  keyMap: KeyRetime | null,
  /** The frames the selected keys span, for the move-and-scale bracket, or null. */
  bracket: readonly [number, number] | null,
): void {
  const dpr = window.devicePixelRatio
  const width = el.clientWidth
  const height = el.clientHeight
  const pixelWidth = Math.round(width * dpr)
  const pixelHeight = Math.round(height * dpr)
  if (el.width !== pixelWidth || el.height !== pixelHeight) {
    el.width = pixelWidth
    el.height = pixelHeight
  }
  const ctx = el.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const usableWidth = Math.max(1, width - PAD * 2)
  const pxPerFrame = usableWidth / Math.max(1, view.end - view.start)
  const x = (f: number) => Math.round(PAD + (f - view.start) * pxPerFrame)
  const minStep = 44 / pxPerFrame
  const scale = 10 ** Math.max(0, Math.floor(Math.log10(minStep)))
  const step = ([1, 2, 5, 10].find((n) => n * scale >= minStep) ?? 10) * scale
  const minor = Math.max(1, step % 5 === 0 ? step / 5 : step / 2)
  const palette = getComputedStyle(el)
  ctx.fillStyle = palette.getPropertyValue('--color-timeline')
  ctx.fillRect(0, HEADER, width, height - HEADER)
  ctx.fillStyle = palette.getPropertyValue('--color-panel')
  ctx.fillRect(0, 0, width, HEADER)
  if (height > HEADER) {
    ctx.fillStyle = palette.getPropertyValue('--color-line')
    ctx.fillRect(0, HEADER - 1, width, 1)
  }

  ctx.font = '10px ui-monospace, SF Mono, Menlo, monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  const firstTick = start + Math.max(0, Math.floor((view.start - start) / minor) * minor)
  const lastTick = Math.min(end, Math.ceil(view.end))
  for (let f = firstTick; f <= lastTick; f += minor) {
    const major = (f - start) % step === 0
    const tick = x(f)
    ctx.fillStyle = palette.getPropertyValue(major ? '--color-faint' : '--color-control-divider')
    ctx.fillRect(tick, RULER - (major ? 6 : 3), 1, major ? 5 : 2)
    if (major) {
      ctx.fillStyle = palette.getPropertyValue('--color-line')
      ctx.fillRect(tick, HEADER, 1, height - HEADER)
      ctx.fillStyle = palette.getPropertyValue('--color-muted')
      ctx.textAlign =
        f === start || tick < 16 ? 'left' : f === end || width - tick < 16 ? 'right' : 'center'
      if (f === start || f === end || x(end) - tick >= 34) ctx.fillText(String(f), tick, 6)
    }
  }

  if (end > start && (end - start) % step !== 0 && end <= view.end) {
    ctx.fillStyle = palette.getPropertyValue('--color-faint')
    ctx.fillRect(x(end), RULER - 6, 1, 5)
    ctx.fillStyle = palette.getPropertyValue('--color-muted')
    ctx.textAlign = 'right'
    ctx.fillText(String(end), x(end), 6)
  }

  const blue = palette.getPropertyValue('--color-primary').trim()
  const selectionOpacity = Number(palette.getPropertyValue('--selection-tint-opacity'))
  const stripTop = RULER + 3
  const stripHeight = 9
  const workX = x(workStart)
  const workRight = x(workEnd)
  const sceneLeft = Math.max(0, x(start))
  ctx.fillStyle = palette.getPropertyValue('--color-control')
  ctx.fillRect(sceneLeft, stripTop, Math.min(width, x(end)) - sceneLeft, stripHeight)
  ctx.fillStyle = palette.getPropertyValue('--color-control-divider')
  ctx.fillRect(workX, stripTop, Math.max(1, workRight - workX), stripHeight)
  ctx.fillStyle = palette.getPropertyValue('--color-faint')
  ctx.fillRect(workX - 1, stripTop, 3, stripHeight)
  ctx.fillRect(workRight - 1, stripTop, 3, stripHeight)
  const keySize = 4.5
  const selectedTracks = new Set(range?.marquee?.rows ?? (range ? [range.rowId] : []))
  const rowHighlight = palette.getPropertyValue('--timeline-row-highlight')
  function drawRow(row: TimelineRow, top: number) {
    // Another object's rows show their keys but none of the edited object's selection.
    const mine = !row.objectId
    if (mine && selectedRows.has(row.id)) {
      ctx.fillStyle = rowHighlight
      ctx.fillRect(0, top, width, TRACK_HEIGHT)
    }
    // Every row ends on a divider, matching the row list beside it.
    ctx.fillStyle = palette.getPropertyValue('--color-line')
    ctx.fillRect(0, top + TRACK_HEIGHT - 1, width, 1)
    ctx.fillStyle = blue
    const mid = top + (TRACK_HEIGHT - 1) / 2
    const color = trackColor(row)
    const first = row.frames[0]
    const last = row.frames.at(-1)
    const spanWidth = first === undefined || last === undefined ? 0 : x(last) - x(first)
    const hasGrips = Boolean(row.layer) && spanWidth >= MIN_GRIP_SPAN
    if (row.layer && first !== undefined && last !== undefined && spanWidth > 0) {
      const overhang = hasGrips ? LAYER_OVERHANG : 2
      const left = x(first) - overhang
      const barWidth = spanWidth + 2 * overhang
      const barHeight = LAYER_BAR_HEIGHT
      const barTop = mid - barHeight / 2
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(left, barTop, barWidth, barHeight, 4)
      ctx.fill()
      ctx.strokeStyle = 'rgba(29, 17, 66, 0.16)'
      ctx.lineWidth = 1
      ctx.stroke()
      if (hasGrips) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)'
        ctx.beginPath()
        for (const center of [x(first), x(last)])
          ctx.roundRect(
            center - GRIP_WIDTH / 2,
            barTop + 4,
            GRIP_WIDTH,
            barHeight - 8,
            GRIP_WIDTH / 2,
          )
        ctx.fill()
      }
    }
    for (const contact of row.contacts ?? []) {
      const span = preview?.id === contact.id ? preview : contact
      const left = x(span.start)
      const right = Math.max(left + 6, x(span.end))
      const barHeight = CONTACT_BAR_HEIGHT
      const barTop = mid - barHeight / 2
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(left, barTop, right - left, barHeight, 3)
      ctx.fill()
      ctx.fillStyle = '#ccfff1'
      ctx.fillRect(left + 1, barTop + 5, 2, barHeight - 10)
      ctx.fillRect(right - 3, barTop + 5, 2, barHeight - 10)
      if (right - left >= 44) {
        ctx.fillStyle = '#092f28'
        ctx.textAlign = 'left'
        ctx.fillText(contact.prop ? 'Grip' : 'Plant', left + 7, mid - 6)
      }
      if (selectedContactId === contact.id) {
        ctx.save()
        ctx.globalAlpha = selectionOpacity
        ctx.fillStyle = blue
        ctx.fill()
        ctx.restore()
      }
    }
    for (const { span, joint } of row.rides ?? []) {
      const left = x(span.start)
      const right = Math.max(left + 6, x(span.end))
      const barTop = mid - CONTACT_BAR_HEIGHT / 2
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(left, barTop, right - left, CONTACT_BAR_HEIGHT, 3)
      ctx.fill()
      ctx.fillStyle = '#ffe8c4'
      ctx.fillRect(left + 1, barTop + 5, 2, CONTACT_BAR_HEIGHT - 10)
      ctx.fillRect(right - 3, barTop + 5, 2, CONTACT_BAR_HEIGHT - 10)
      if (right - left >= 44) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(left + 6, barTop, right - left - 12, CONTACT_BAR_HEIGHT)
        ctx.clip()
        ctx.fillStyle = '#2f1c03'
        ctx.textAlign = 'left'
        ctx.fillText(joint, left + 7, mid - 6)
        ctx.restore()
      }
    }

    if (draggingMarquee && range?.marquee) {
      const y1 = Math.max(top, HEADER + range.marquee.top)
      const y2 = Math.min(top + TRACK_HEIGHT, HEADER + range.marquee.bottom)
      if (y2 >= y1) {
        const left = x(Math.min(range.anchor, range.edge))
        const span = Math.max(1, Math.abs(x(range.edge) - x(range.anchor)))
        ctx.save()
        ctx.fillStyle = blue
        ctx.globalAlpha = 0.22
        ctx.fillRect(left, y1, span, Math.max(1, y2 - y1))
        ctx.restore()
      }
    }
    if (row.id === 'character' && row.open) return
    const included =
      mine &&
      (selectedTracks.has(row.id) ||
        selectedTracks.has('character') ||
        (row.owner && selectedTracks.has(`layer:${row.owner}`)))
    const idleKeys = new Path2D()
    const selectedKeys = new Path2D()
    for (const f of row.frames) {
      const selected =
        included &&
        range &&
        f >= Math.min(range.anchor, range.edge) &&
        f <= Math.max(range.anchor, range.edge)
      // A layer bar marks its first and last keys with its grips, and an open layer lists its keys below.
      if (!selected && (row.open || (hasGrips && (f === first || f === last)))) continue
      const path = selected ? selectedKeys : idleKeys
      const radius = selected ? keySize + 0.5 : keySize
      const cx = x(selected && keyMap ? retimeFrame(f, keyMap) : f)
      path.moveTo(cx, mid - radius)
      path.lineTo(cx + radius, mid)
      path.lineTo(cx, mid + radius)
      path.lineTo(cx - radius, mid)
      path.closePath()
    }
    ctx.save()
    ctx.lineJoin = 'round'
    // Keys sit inside a closed layer's bar, so they are white to read against its color.
    ctx.fillStyle = row.layer ? '#ffffff' : `color-mix(in srgb, ${color} 35%, #c6c6c8)`
    // These fills use the Canvas Path2D overload.
    /* oxlint-disable unicorn/no-array-fill-with-reference-type */
    ctx.fill(idleKeys)
    ctx.strokeStyle = row.layer ? 'rgba(29, 17, 66, 0.35)' : 'rgba(0,0,0,0.45)'
    ctx.lineWidth = 1
    ctx.stroke(idleKeys)
    ctx.fill(selectedKeys)
    ctx.globalCompositeOperation = 'multiply'
    ctx.globalAlpha = selectionOpacity
    ctx.fillStyle = blue
    ctx.fill(selectedKeys)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.lineWidth = 1.5
    /* oxlint-enable unicorn/no-array-fill-with-reference-type */
    ctx.strokeStyle = '#40a7ff'
    ctx.stroke(selectedKeys)
    ctx.restore()
  }

  if (height > HEADER) drawRow(rows[0]!, HEADER)
  const jointTop = HEADER + TRACK_HEIGHT
  if (height > jointTop && rows.length > 1) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, jointTop, width, height - jointTop)
    ctx.clip()
    for (let index = 1 + Math.floor(scrollTop / TRACK_HEIGHT); index < rows.length; index++) {
      const top = HEADER + index * TRACK_HEIGHT - scrollTop
      if (top >= height) break
      drawRow(rows[index]!, top)
    }
    ctx.restore()
  }

  if (bracket && height > HEADER) {
    const left = x(bracket[0]) - 5
    const right = x(bracket[1]) + 5
    ctx.save()
    ctx.fillStyle = blue
    ctx.globalAlpha = 0.07
    ctx.fillRect(left, HEADER, right - left, height - HEADER)
    ctx.globalAlpha = 0.85
    ctx.beginPath()
    ctx.roundRect(left, HEADER + 1, right - left, BRACKET_HEIGHT, 3)
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(left + 2, HEADER + 2.5, 2, BRACKET_HEIGHT - 3)
    ctx.fillRect(right - 4, HEADER + 2.5, 2, BRACKET_HEIGHT - 3)
    ctx.restore()
  }

  const px = x(frame)
  if (px < -8 || px > width + 8) return
  const frameLabel = String(frame)
  const badgeWidth = Math.ceil(ctx.measureText(frameLabel).width) + 8
  const badgeLeft = Math.max(0, Math.min(px - badgeWidth / 2, width - badgeWidth))
  ctx.fillStyle = '#fa4c4d'
  ctx.fillRect(px, RULER, 1, height - RULER)
  ctx.beginPath()
  ctx.roundRect(badgeLeft, 2, badgeWidth, 16, 3)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(px - 3, RULER - 5)
  ctx.lineTo(px + 4, RULER - 5)
  ctx.lineTo(px + 0.5, RULER + 1)
  ctx.closePath()
  ctx.fill()
  ctx.textAlign = 'center'
  ctx.fillStyle = '#ffffff'
  ctx.fillText(frameLabel, badgeLeft + badgeWidth / 2, 6)
}

function TransportButton(props: {
  label: string
  shortcut?: string
  disabled?: boolean
  onClick(): void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className="shell-icon rounded-sm"
      disabled={props.disabled}
      onClick={props.onClick}
      aria-label={props.label}
      title={props.shortcut ? `${props.label} (${props.shortcut})` : props.label}
    >
      {props.children}
    </button>
  )
}

/** The object's eye and lock, at the right of its timeline row. */
function ObjectSwitches({ id, name, hidden }: { id: string; name: string; hidden: boolean }) {
  const locked = useUi((s) => s.lockedObjects.includes(id))
  const eye = `${hidden ? 'Show' : 'Hide'} ${name}`
  const lock = `${locked ? 'Unlock' : 'Lock'} ${name}`
  return (
    <div className="relative z-[1] ml-auto flex shrink-0 items-center gap-0.5 pr-1.5">
      <button
        type="button"
        className="shell-icon size-6"
        aria-label={eye}
        title={eye}
        aria-pressed={!hidden}
        onClick={() => toggleObjectHidden(id)}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M1 9q8-11 16 0-8 11-16 0z" />
          <circle cx="9" cy="9" r="2" />
          {hidden && <path d="m2 2 14 14" />}
        </svg>
      </button>
      <button
        type="button"
        className="shell-icon shell-toggle size-6"
        aria-label={lock}
        title={`${lock}. A locked object can't be picked or posed in the viewport.`}
        aria-pressed={locked}
        onClick={() => useUi.getState().toggleObjectLock(id)}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="3.5" y="8" width="11" height="8" rx="1.5" />
          <path d={locked ? 'M6 8V5.5a3 3 0 0 1 6 0V8' : 'M6 8V5.5a3 3 0 0 1 5.8-1.1'} />
        </svg>
      </button>
    </div>
  )
}
