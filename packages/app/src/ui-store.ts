import {
  type Clip,
  type ControlKey,
  type Transform,
  type KeyProperty,
  type JointRef,
  type PoseKey,
  type RigChain,
  type RigPicks,
  type RigRole,
  type SceneTiming,
} from '@dilemma/core'
import type {
  TransformMode,
  TransformPreview,
  ViewportDisplay,
  ViewAngle,
  ViewportMarquee,
} from '@dilemma/view'
import type { CharacterAssets } from '@dilemma/io'
import { create } from 'zustand'
import type { TimelineRowId } from './components/timeline-tracks.ts'
import type { FrameSpan } from './components/timeline-view.ts'
import type { ChannelEdit, CurveChannel, CurvePoint } from './components/curve-channels.ts'
import {
  defaultDockLayout,
  dockSide,
  movePanel,
  type DockDrop,
  type DockLayout,
  type DockPanel,
  type DockSide,
  type ViewportPosition,
  type WorkspaceDrag,
} from './dock-layout.ts'

const PROPERTY_TOOLS: Partial<Record<KeyProperty, TransformMode>> = {
  translations: 'translate',
  rotations: 'rotate',
  scales: 'scale',
}

/** The property a transform tool edits. */
export function toolProperty(mode: TransformMode): KeyProperty {
  return mode === 'ik'
    ? 'ikTarget'
    : mode === 'translate'
      ? 'translations'
      : mode === 'scale'
        ? 'scales'
        : 'rotations'
}

export type MotionPathMode = 'off' | 'object' | 'camera'

export interface OnionSkinSettings {
  shown: boolean
  /** Ghosts on each side of the playhead. */
  count: number
  /** Ghost every frame, or the neighboring keys. */
  at: 'frames' | 'keys'
}

export const ONION_SKIN_COUNTS = [1, 2, 3] as const

export const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const

type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number]

export interface PlaybackRate {
  fps: number
  dropping: boolean
}

interface WorkArea {
  start: number
  end: number
}

export function resolveWorkArea(
  sceneTiming: SceneTiming,
  area: WorkArea | null | undefined,
): WorkArea {
  const { start: first, end: last } = sceneTiming
  const start = Math.max(first, Math.min(last, area?.start ?? first))
  const end = Math.max(start, Math.min(last, area?.end ?? last))
  return { start, end }
}

/** Local transforms copied from a character, matched to joints by name when pasted. */
export interface PoseClipboard {
  characterId: string
  joints: { name: string; mode: 'all' | 'rotation'; transform: Transform }[]
  controls: ControlKey[]
}

export interface TimelineRowRef {
  clipId: string | null
  rowId: TimelineRowId
}

export interface TimelineRange extends TimelineRowRef {
  marquee?: { rows: TimelineRowId[]; top: number; bottom: number }
  anchor: number
  edge: number
}

export interface TransformDraft {
  joint: JointRef
  frame: number
  key: PoseKey | null
}

export interface RigSetupDraft {
  characterId: string
  step: number | null
  confirmedSteps: readonly number[]
  joints: RigPicks
  /** FK chains such as fingers and a tail. Suggested from the picks until the person edits them. */
  chains: readonly RigChain[]
  chainsEdited: boolean
  /** Picking a new chain in the viewport: first its root joint, then its tip. */
  chainPick: { root: number | null } | null
  previewRole: RigRole | null
  pickRole: RigRole | null
  error: string | null
}

/** The curves the graph draws. */
export interface CurveTarget {
  clipId: string
  channels: readonly CurveChannel[]
}

/** Key edits in flight in the graph, shown in the viewport before they commit. */
export interface CurveDraft {
  clipId: string
  edits: readonly ChannelEdit[]
}

/** Timeline rows picked for the graph. Empty or stale falls back to the selected joint. */
export interface CurveRows {
  clipId: string
  ids: readonly TimelineRowId[]
}

export interface ViewportSettings extends ViewportDisplay {
  /** The named view last looked from, until the view is turned. Null for a free angle. */
  viewAngle: ViewAngle | null
  /** The projection is orthographic because a named view made it so: turning goes back to perspective. */
  projectionAuto: boolean
  cameraFrame: boolean
  compositionGrid: 'none' | 'thirds' | 'golden'
}

export const SHADING_MODES = [
  { value: 'materials', label: 'Materials' },
  { value: 'clay', label: 'Clay' },
  { value: 'wireframe', label: 'Wireframe' },
] as const

export const COMPOSITION_GRIDS = [
  { value: 'none', label: 'None' },
  { value: 'thirds', label: 'Rule of thirds' },
  { value: 'golden', label: 'Golden ratio' },
] as const

/** UI and render-resource state. Never document state: that lives in the editor. */
interface UiState {
  /** True while the timeline shows the whole edit; false inside a shot. */
  atScene: boolean
  /** The shot the timeline is open in. Null or stale falls back to the first shot. */
  openShotId: string | null
  /** The shot picked in the edit. */
  selectedShotId: string | null
  /** The playhead in edit frames, while the timeline shows the edit. */
  sequenceFrame: number
  selectedLayer: { clipId: string; id: string } | null
  /** Layers picked with Shift or Cmd. The active timeline row stays the lead layer. */
  layerSelection: LayerSelection | null
  renamingLayer: string | null
  layerDisclosure: Record<string, boolean>
  /** Open Transform properties, by `[clipId, rowId]`. Unset: open when the property has keys. */
  propertyDisclosure: Record<string, boolean>

  outlinerFocus: string | null
  setOutlinerFocus(focus: string | null): void
  dockLayout: DockLayout
  collapsedDockPanels: Partial<Record<DockPanel, boolean>>
  outlinerShare: number
  setOutlinerShare(share: number): void
  toggleDockPanel(panel: DockPanel): void
  draggedPanel: WorkspaceDrag | null
  setDraggedPanel(panel: WorkspaceDrag | null): void
  viewportPosition: ViewportPosition
  moveViewport(position: ViewportPosition): void
  activatePanel(panel: DockPanel): void
  moveDockPanel(panel: DockPanel, side: DockSide, drop: DockDrop): void
  inspectorExpansion: Partial<Record<string, boolean>>
  setInspectorExpanded(joint: string, expanded: boolean): void
  /** Panel sizes in pixels; `layers` is the timeline's layer list, beside its keys. */
  panelSizes: Partial<Record<DockSide | 'timeline' | 'layers', number>>
  setPanelSize(panel: keyof UiState['panelSizes'], size: number | undefined): void
  workArea: WorkArea | null
  setWorkArea(workArea: UiState['workArea']): void
  historyPreview: number | null
  timelineMode: 'keys' | 'curves'
  setTimelineMode(mode: UiState['timelineMode']): void
  /**
   * The selected property, one for every panel: the timeline tints its rows, the inspector its
   * section, and the viewport's gizmo edits it. Picking a Transform property picks its tool, and
   * picking a tool picks its property.
   */
  selectedProperty: KeyProperty
  selectProperty(property: KeyProperty): void
  curveRows: CurveRows | null
  setCurveRows(rows: CurveRows | null): void
  curveSelection: CurvePoint[]
  setCurveSelection(points: CurvePoint[]): void
  curveTarget: CurveTarget | null
  setCurveTarget(target: CurveTarget | null): void
  curveDraft: CurveDraft | null
  setCurveDraft(draft: CurveDraft | null): void
  timelineRange: TimelineRange | null
  /** The frames the keys timeline shows when zoomed in, or null for the whole scene. */
  timelineView: FrameSpan | null
  setTimelineView(view: FrameSpan | null): void
  selectedContact: { clipId: string; id: string } | null
  setSelectedContact(contact: UiState['selectedContact']): void
  activeTimelineRow: TimelineRowRef | null
  /** Objects whose rows the timeline lists open. */
  expandedTimelineObjects: readonly string[]
  /** The layer list's scroll offset to restore once the timeline switches to another object. */
  timelineScrollRestore: number | null
  /** Objects the viewport won't pick or pose. A working aid, so it isn't saved with the scene. */
  lockedObjects: readonly string[]
  toggleObjectLock(id: string): void
  /** The timeline lists only properties with keys, like After Effects' U. */
  animatedPropertiesOnly: boolean
  toggleAnimatedPropertiesOnly(): void
  setActiveTimelineRow(row: TimelineRowRef | null): void
  setTimelineObjectExpanded(id: string, expanded: boolean): void
  setTimelineRange(range: TimelineRange | null): void
  playing: boolean
  loopPlayback: boolean
  setLoopPlayback(loopPlayback: boolean): void
  /** Show every frame and fall behind wall-clock time, rather than skip frames to keep it. */
  playEveryFrame: boolean
  setPlayEveryFrame(playEveryFrame: boolean): void
  /** Frames shown per second over the last moment of playback, and whether it skipped any. */
  playbackRate: PlaybackRate | null
  setPlaybackRate(rate: PlaybackRate | null): void
  playbackSpeed: PlaybackSpeed
  setPlaybackSpeed(speed: PlaybackSpeed): void
  autoKey: boolean
  setAutoKey(autoKey: boolean): void
  /** Motion paths drawn on the objects, or around the shot's camera with its view inset. */
  motionPaths: MotionPathMode
  setMotionPaths(mode: MotionPathMode): void
  /** Ghosts of the animated object's pose before and after the playhead, hidden while playing. */
  onionSkin: OnionSkinSettings
  setOnionSkin(settings: Partial<OnionSkinSettings>): void
  /** The Tween dial while it is dragged, from -100 (the previous key) to 100 (the next). */
  tweenDrag: number | null
  setTweenDrag(value: number | null): void
  /** The Overshoot and Anticipate dial's value while it drags, in percent of the move. */
  accentDrag: number | null
  setAccentDrag(value: number | null): void
  unkeyedTransforms: readonly TransformPreview[]
  /** The pose Copy Pose took, for Paste Pose. */
  poseClipboard: PoseClipboard | null
  setPoseClipboard(clipboard: PoseClipboard | null): void
  poseUndo: readonly (readonly TransformPreview[])[]
  poseRedo: readonly (readonly TransformPreview[])[]
  setUnkeyedTransforms(transforms: readonly TransformPreview[]): void
  loading: string | null
  error: string | null
  projectPath: string | null
  projectDirty: boolean
  viewportSettings: ViewportSettings
  setViewportSettings(settings: Partial<ViewportSettings>): void
  viewportMarquee: ViewportMarquee | null
  setViewportMarquee(rect: ViewportMarquee | null): void
  rigSetup: RigSetupDraft | null
  transformMode: TransformMode
  setTransformMode(mode: TransformMode): void
  transformDraft: TransformDraft | null
  /** Meshes and bones per character id, from io. */
  assets: ReadonlyMap<string, CharacterAssets>
  fps: number
  setPlaying(playing: boolean): void
  setLoading(name: string | null): void
  setError(error: string | null): void
  setProjectPath(path: string | null): void
  setTransformDraft(draft: TransformDraft | null): void
  addAssets(id: string, assets: CharacterAssets): void
  setAssets(assets: ReadonlyMap<string, CharacterAssets>): void
  setFps(fps: number): void
}

export const useUi = create<UiState>((set) => ({
  atScene: false,
  openShotId: null,
  selectedShotId: null,
  sequenceFrame: 0,
  selectedLayer: null,
  layerSelection: null,
  renamingLayer: null,
  layerDisclosure: {},
  propertyDisclosure: {},
  outlinerFocus: null,
  setOutlinerFocus: (outlinerFocus) => set({ outlinerFocus }),
  dockLayout: defaultDockLayout,
  collapsedDockPanels: {},
  outlinerShare: 0.5,
  setOutlinerShare: (outlinerShare) => set({ outlinerShare }),
  toggleDockPanel: (panel) =>
    set(({ collapsedDockPanels }) => ({
      collapsedDockPanels: { ...collapsedDockPanels, [panel]: !collapsedDockPanels[panel] },
    })),
  draggedPanel: null,
  setDraggedPanel: (draggedPanel) => set({ draggedPanel }),
  viewportPosition: 'center',
  moveViewport: (viewportPosition) => set({ viewportPosition, draggedPanel: null }),
  activatePanel: (panel) =>
    set(({ dockLayout, collapsedDockPanels }) => {
      const side = dockSide(dockLayout, panel)
      return {
        dockLayout: { ...dockLayout, [side]: { ...dockLayout[side], active: panel } },
        collapsedDockPanels: collapsedDockPanels[panel]
          ? { ...collapsedDockPanels, [panel]: false }
          : collapsedDockPanels,
      }
    }),
  moveDockPanel: (panel, side, drop) =>
    set(({ dockLayout }) => ({
      dockLayout: movePanel(dockLayout, panel, side, drop),
      draggedPanel: null,
    })),
  inspectorExpansion: {},
  setInspectorExpanded: (joint, expanded) =>
    set((state) => ({ inspectorExpansion: { ...state.inspectorExpansion, [joint]: expanded } })),
  panelSizes: {},
  setPanelSize: (panel, size) => set((s) => ({ panelSizes: { ...s.panelSizes, [panel]: size } })),
  workArea: null,
  setWorkArea: (workArea) => set({ workArea, playing: false }),
  historyPreview: null,
  timelineMode: 'keys',
  setTimelineMode: (timelineMode) =>
    set({ timelineMode, timelineRange: null, selectedContact: null, curveSelection: [] }),
  selectedProperty: 'rotations',
  selectProperty: (selectedProperty) =>
    set(({ rigSetup, transformDraft }) => {
      const transformMode = PROPERTY_TOOLS[selectedProperty]
      // Rig setup holds the rotate tool, and a drag in flight keeps the tool it started with.
      const keepTool = !transformMode || rigSetup || transformDraft
      return { selectedProperty, curveSelection: [], ...(!keepTool && { transformMode }) }
    }),
  curveRows: null,
  setCurveRows: (curveRows) => set({ curveRows }),
  curveSelection: [],
  setCurveSelection: (curveSelection) => set({ curveSelection }),
  curveTarget: null,
  setCurveTarget: (curveTarget) => set({ curveTarget, curveSelection: [] }),
  curveDraft: null,
  setCurveDraft: (curveDraft) => set({ curveDraft }),
  timelineRange: null,
  timelineView: null,
  setTimelineView: (timelineView) => set({ timelineView }),
  selectedContact: null,
  setSelectedContact: (selectedContact) => set({ selectedContact }),
  activeTimelineRow: null,
  expandedTimelineObjects: [],
  timelineScrollRestore: null,
  animatedPropertiesOnly: false,
  lockedObjects: [],
  toggleObjectLock: (id) =>
    set(({ lockedObjects }) => ({
      lockedObjects: lockedObjects.includes(id)
        ? lockedObjects.filter((entry) => entry !== id)
        : [...lockedObjects, id],
    })),
  toggleAnimatedPropertiesOnly: () =>
    set((state) => ({ animatedPropertiesOnly: !state.animatedPropertiesOnly })),
  setActiveTimelineRow: (activeTimelineRow) => set({ activeTimelineRow }),
  setTimelineObjectExpanded: (id, expanded) =>
    set(({ expandedTimelineObjects: open }) =>
      open.includes(id) === expanded
        ? {}
        : {
            expandedTimelineObjects: expanded ? [...open, id] : open.filter((item) => item !== id),
          },
    ),
  setTimelineRange: (timelineRange) => set({ timelineRange }),
  playing: false,
  loopPlayback: true,
  setLoopPlayback: (loopPlayback) => set({ loopPlayback }),
  playEveryFrame: false,
  setPlayEveryFrame: (playEveryFrame) => set({ playEveryFrame }),
  playbackRate: null,
  setPlaybackRate: (playbackRate) => set({ playbackRate }),
  playbackSpeed: 1,
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
  autoKey: false,
  setAutoKey: (autoKey) => set({ autoKey }),
  motionPaths: 'off',
  setMotionPaths: (motionPaths) => set({ motionPaths }),
  onionSkin: { shown: false, count: 2, at: 'frames' },
  setOnionSkin: (settings) => set((s) => ({ onionSkin: { ...s.onionSkin, ...settings } })),
  tweenDrag: null,
  setTweenDrag: (tweenDrag) => set({ tweenDrag }),
  accentDrag: null,
  setAccentDrag: (accentDrag) => set({ accentDrag }),
  unkeyedTransforms: [],
  poseClipboard: null,
  setPoseClipboard: (poseClipboard) => set({ poseClipboard }),
  poseUndo: [],
  poseRedo: [],
  setUnkeyedTransforms: (unkeyedTransforms) =>
    set({ unkeyedTransforms, poseUndo: [], poseRedo: [] }),
  loading: null,
  error: null,
  projectPath: null,
  projectDirty: false,
  viewportSettings: {
    cameraLocked: false,
    viewCamera: null,
    projection: 'perspective',
    viewAngle: null,
    projectionAuto: false,
    floorGrid: true,
    shading: 'materials',
    skeletonInPose: false,
    cameraFrame: false,
    compositionGrid: 'none',
  },
  setViewportSettings: (settings) =>
    set((state) => ({ viewportSettings: { ...state.viewportSettings, ...settings } })),
  viewportMarquee: null,
  setViewportMarquee: (viewportMarquee) => set({ viewportMarquee }),
  rigSetup: null,
  transformMode: 'rotate',
  setTransformMode: (transformMode) =>
    set({ transformMode, selectedProperty: toolProperty(transformMode) }),
  transformDraft: null,
  assets: new Map(),
  fps: 0,
  setPlaying: (playing) =>
    set(
      playing
        ? {
            playing,
            playbackRate: null,
            historyPreview: null,
            unkeyedTransforms: [],
            poseUndo: [],
            poseRedo: [],
          }
        : { playing, playbackRate: null },
    ),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
  setProjectPath: (projectPath) => set({ projectPath }),
  setTransformDraft: (transformDraft) => set({ transformDraft }),
  addAssets: (id, assets) => set((s) => ({ assets: new Map(s.assets).set(id, assets) })),
  setAssets: (assets) => set({ assets }),
  setFps: (fps) => set({ fps }),
}))

/** Why a tool cannot run while another edit is in progress, or nothing when it can. */
export function busyReason(ui: { rigSetup: unknown; transformDraft: unknown }): string | undefined {
  if (ui.rigSetup) return 'Finish rig setup first'
  if (ui.transformDraft) return 'Finish the transform first'
  return undefined
}

export interface LayerSelection {
  clipId: string
  ids: readonly string[]
  anchor: string
}

/** The selected layer ids in timeline order, or the lead layer alone when nothing else is picked. */
export function selectedLayerIds(
  clipId: string | null | undefined,
  row: TimelineRowRef | null,
  picked: LayerSelection | null,
): readonly string[] {
  if (!clipId || row?.clipId !== clipId || !row.rowId.startsWith('layer:')) return []
  const lead = row.rowId.slice('layer:'.length)
  return picked?.clipId === clipId && picked.ids.includes(lead) ? picked.ids : [lead]
}

export function editingLayer(clip: Clip | undefined, selected = useUi.getState().selectedLayer) {
  return (
    (selected?.clipId === clip?.id && clip?.layers?.find((l) => l.id === selected?.id)) ||
    clip?.layers?.findLast((layer) => !layer.muted) ||
    clip?.layers?.at(-1)
  )
}
