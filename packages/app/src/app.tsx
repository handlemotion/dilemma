import { primitiveShape } from '@dilemma/core'
import { debugLog } from './debug-log.ts'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { MenuAction } from '../electron/ipc.ts'
import { exportAnimation, importCharacter, openProject, saveProject } from './actions.ts'
import { deleteKeys, keySelection, newClip } from './animation.ts'
import { bridge } from './bridge.ts'
import { AppMenuBar } from './components/app-menu-bar.tsx'
import { Inspector } from './components/inspector.tsx'
import { Outliner } from './components/outliner.tsx'
import {
  PanelContent,
  PanelDropTarget,
  PanelHeader,
  SideDockTabs,
  SidePanel,
  ViewportDropTargets,
  ViewportGrip,
} from './components/panel-header.tsx'
import { StatusBar } from './components/status-bar.tsx'
import { Timeline } from './components/timeline.tsx'
import { transformTools } from './components/transform-tools.tsx'
import {
  DEFAULT_CURVE_TIMELINE_HEIGHT,
  MIN_KEY_TIMELINE_HEIGHT,
  TIMELINE_HEADER_HEIGHT,
  MIN_CURVE_TIMELINE_HEIGHT,
  TRACK_HEIGHT,
  keyframeInDirection,
  timelineHeight,
} from './components/timeline-tracks.ts'
import { activeViewport, ViewportPanel } from './components/viewport-panel.tsx'
import { ViewportActions } from './components/viewport-tools.tsx'
import { ProjectTitleBar } from './components/window-controls.tsx'
import { WorkspaceToolbar } from './components/workspace-toolbar.tsx'
import {
  MIN_DOCK_PANE_HEIGHT,
  dockBeforeViewport,
  dockPanelSlots,
  dockSide,
  panelTitles,
  type DockSide,
} from './dock-layout.ts'
import { editor, useEditorState } from './editor.ts'
import { usePlayback } from './playback.ts'
import { updateRigSetup } from './rig-setup.ts'
import { resolveWorkArea, useUi } from './ui-store.ts'

const SIDE_PANEL_LIMIT = 0.34

export function App() {
  const fileInput = useRef<HTMLInputElement>(null)
  const runMenuAction = useCallback((action: MenuAction) => {
    if (action === 'open') {
      if (bridge) void importCharacter()
      else fileInput.current?.click()
    } else if (action === 'openProject') void openProject()
    else if (action === 'saveProject' || action === 'saveProjectAs') {
      void saveProject(action === 'saveProjectAs')
    } else if (action === 'exportGlb') void exportAnimation()
    else if (action === 'exportFbx') void exportAnimation('fbx')
    else if (action === 'undo') debugLog('undo', { applied: editor.undo() })
    else if (action === 'redo') editor.redo()
    else if (action === 'frame') activeViewport()?.frameSelection()
    else if (action === 'newClip') newClip()
    else if (action === 'keySelection') keySelection()
    else if (action === 'deleteKeys') deleteKeys()
    else if (action === 'togglePlayback') {
      const ui = useUi.getState()
      ui.setPlaying(!ui.playing)
    } else if (action === 'toggleLoopPlayback') {
      const ui = useUi.getState()
      ui.setLoopPlayback(!ui.loopPlayback)
    }
  }, [])
  usePlayback()
  useShortcuts(runMenuAction)
  const sizes = useUi((s) => s.panelSizes)
  const layout = useUi((s) => s.dockLayout)
  const draggedPanel = useUi((s) => s.draggedPanel)
  const viewportPosition = useUi((s) => s.viewportPosition)
  const panelDragging = draggedPanel !== null && draggedPanel !== 'viewport'
  const leftWidth = sizes.left === undefined ? 'clamp(248px, 25vw, 360px)' : `${sizes.left}px`
  const rightWidth = sizes.right === undefined ? 'clamp(272px, 32vw, 430px)' : `${sizes.right}px`
  const sideLimit = `${SIDE_PANEL_LIMIT * 100}vw`
  const leftOpen = layout.left.panels.length > 0
  const rightOpen = layout.right.panels.length > 0
  const leftColumn = `[left-dock] ${leftOpen ? `min(${leftWidth}, ${sideLimit})` : '0px'}`
  const rightColumn = `[right-dock] ${rightOpen ? `min(${rightWidth}, ${sideLimit})` : '0px'}`
  const viewportColumn = '[viewport] minmax(0, 1fr)'
  const workspaceColumns = {
    left: `${viewportColumn} ${leftColumn} ${rightColumn}`,
    center: `${leftColumn} ${viewportColumn} ${rightColumn}`,
    right: `${leftColumn} ${rightColumn} ${viewportColumn}`,
  }
  const timelineCharacter = useEditorState(({ doc, playhead }) => {
    const clip = doc.clips.find((item) => item.id === playhead.clipId)
    return doc.characters.find((character) => character.id === clip?.characterId)
  })
  const timelineExpanded = useUi((s) => s.expandedTimelineCharacterId === timelineCharacter?.id)
  const timelineMode = useUi((s) => s.timelineMode)
  const timelineClipLayers = useEditorState(
    ({ doc, playhead }) => doc.clips.find((c) => c.id === playhead.clipId)?.layers?.length,
  )
  const jointCount = timelineCharacter?.skeleton.joints.length ?? 0
  const showCurves = timelineMode === 'curves' && jointCount > 0
  const keyTimelineMin = timelineCharacter
    ? MIN_KEY_TIMELINE_HEIGHT + (timelineExpanded && jointCount ? TRACK_HEIGHT : 0)
    : TIMELINE_HEADER_HEIGHT + 1
  const timelineMin = showCurves ? MIN_CURVE_TIMELINE_HEIGHT : keyTimelineMin
  const timelineSize = showCurves
    ? Math.max(timelineMin, sizes.curves ?? DEFAULT_CURVE_TIMELINE_HEIGHT)
    : Math.max(
        timelineMin,
        timelineHeight(
          (timelineCharacter && primitiveShape(timelineCharacter.source.uri) ? 3 : jointCount) +
            (timelineClipLayers ?? 0),
          timelineExpanded,
          sizes.timeline,
        ),
      )
  const timelinePanel = showCurves ? 'curves' : 'timeline'
  const loading = useUi((s) => s.loading)
  const [dragging, setDragging] = useState(false)

  return (
    <div
      className="relative grid h-full"
      style={{
        gridTemplateColumns: workspaceColumns[viewportPosition],
        gridTemplateRows: `32px 40px minmax(0, 1fr) min(${timelineSize}px, max(${timelineMin}px, 55vh)) minmax(22px, auto)`,
      }}
      onClick={(event) => {
        if (event.detail === 0 || !(event.target instanceof Element)) return
        const button = event.target.closest<HTMLElement>(
          'button, input[type=checkbox], input[type=radio]',
        )
        if (button && document.activeElement === button) button.blur()
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        const file = e.dataTransfer.files[0]
        if (!file) return
        e.preventDefault()
        setDragging(false)
        void importCharacter(file)
      }}
    >
      <input
        ref={fileInput}
        type="file"
        accept=".glb,.gltf"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) void importCharacter(file)
          event.currentTarget.value = ''
        }}
      />
      <ProjectTitleBar />
      <WorkspaceToolbar run={runMenuAction} />
      <SidePanel panel="outliner">
        <Outliner />
      </SidePanel>

      <main className="@container col-start-[viewport] row-start-3 flex min-h-0 min-w-0 flex-col overflow-hidden bg-workspace-header">
        <div className="workspace-header justify-between border-b-0">
          <div className="flex shrink-0 items-center gap-1">
            <ViewportGrip />
            <AppMenuBar run={runMenuAction} />
          </div>
          <ViewportActions
            onFrame={() => runMenuAction('frame')}
            beginCameraDrag={(action) => activeViewport()?.beginCameraDrag(action) ?? null}
          />
        </div>
        <div className="relative mx-1 mb-1 min-h-0 flex-1 overflow-hidden bg-viewport">
          <ViewportPanel />
          {dragging && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-2 rounded-md border border-dashed border-accent"
            />
          )}
          {loading && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <p role="status" className="rounded-md bg-raised p-3 text-muted">
                {loading}
              </p>
            </div>
          )}
          {panelDragging && !leftOpen && (
            <PanelDropTarget
              side="left"
              drop="stack"
              label="Dock left"
              className={`absolute inset-y-0 z-20 w-20 ${dockBeforeViewport('left', viewportPosition) ? 'left-0' : 'right-0'}`}
            />
          )}
          {panelDragging && !rightOpen && (
            <PanelDropTarget
              side="right"
              drop="stack"
              label="Dock right"
              className={`absolute inset-y-0 z-20 w-20 ${dockBeforeViewport('right', viewportPosition) ? 'left-0' : 'right-0'}`}
            />
          )}
        </div>
      </main>

      <SidePanel panel="inspector">
        <PanelHeader panel="inspector" />
        <PanelContent panel="inspector" className="min-h-0 flex-1 overflow-auto">
          <Inspector />
        </PanelContent>
      </SidePanel>
      <SideDockFrame side="left" />
      <SideDockFrame side="right" />
      {draggedPanel === 'viewport' && <ViewportDropTargets />}

      <section aria-label="Timeline" className="relative col-span-full row-start-4 min-h-0 min-w-0">
        <PanelDivider panel={timelinePanel} label="Resize timeline" min={timelineMin} />
        <Timeline />
      </section>
      <StatusBar />
    </div>
  )
}

function SideDockFrame({ side }: { side: DockSide }) {
  const layout = useUi((s) => s.dockLayout)
  const collapsed = useUi((s) => s.collapsedDockPanels)
  const outlinerShare = useUi((s) => s.outlinerShare)
  const dragged = useUi((s) => s.draggedPanel)
  const viewportPosition = useUi((s) => s.viewportPosition)
  const dock = layout[side]
  const { panels } = dock
  if (!panels.length) return null
  const beforeViewport = dockBeforeViewport(side, viewportPosition)
  const title = panelTitles[dock.active ?? panels[0]!]
  const receivingDrop = dragged && dragged !== 'viewport' && dockSide(layout, dragged) !== side
  const [first, second] = panels
  const split = dockPanelSlots(panels, collapsed, outlinerShare)[1]
  return (
    <div
      className={`pointer-events-none relative z-10 row-start-3 min-h-0 min-w-0 border-line ${beforeViewport ? 'border-r' : 'border-l'}`}
      style={{ gridColumnStart: side === 'left' ? 'left-dock' : 'right-dock' }}
    >
      <PanelDivider panel={side} label={`Resize ${title}`} min={144} growsRight={beforeViewport} />
      {dock.panels.length > 1 && <SideDockTabs side={side} beforeViewport={beforeViewport} />}
      {split && first && second && !collapsed[first] && !collapsed[second] && (
        <ResizeHandle
          label={`Resize ${panelTitles[first]} and ${panelTitles[second]}`}
          growsPositive
          className="-translate-y-1/2"
          style={{ top: split.top }}
          sizeOf={(target) => target.offsetTop}
          setSize={(size, target) => {
            const height = target.parentElement!.clientHeight
            const min = Math.min(MIN_DOCK_PANE_HEIGHT, height / 2)
            const topShare =
              size === undefined || height === 0
                ? 0.5
                : Math.min(height - min, Math.max(min, size)) / height
            useUi.getState().setOutlinerShare(first === 'outliner' ? topShare : 1 - topShare)
          }}
        />
      )}
      {receivingDrop && (
        <div
          className={`pointer-events-auto absolute inset-x-0 top-8 bottom-0 z-20 flex ${beforeViewport ? '' : 'flex-row-reverse'}`}
        >
          <PanelDropTarget side={side} drop="swap" label="Swap" className="w-12 shrink-0" />
          <PanelDropTarget
            side={side}
            drop="stack"
            label="Stack vertically"
            className="min-w-0 flex-1"
          />
        </div>
      )}
    </div>
  )
}

function PanelDivider({
  panel,
  label,
  min,
  growsRight = false,
}: {
  panel: DockSide | 'timeline' | 'curves'
  label: string
  min: number
  growsRight?: boolean
}) {
  const vertical = panel === 'left' || panel === 'right'
  return (
    <ResizeHandle
      label={label}
      vertical={vertical}
      growsPositive={growsRight}
      sizeOf={(target) => {
        const rect = target.parentElement!.getBoundingClientRect()
        return vertical ? rect.width : rect.height
      }}
      setSize={(size) => {
        const max = vertical ? window.innerWidth * SIDE_PANEL_LIMIT : window.innerHeight * 0.55
        useUi
          .getState()
          .setPanelSize(
            panel,
            size === undefined
              ? undefined
              : Math.round(Math.min(Math.max(min, max), Math.max(min, size))),
          )
      }}
    />
  )
}

function ResizeHandle({
  label,
  vertical = false,
  growsPositive = false,
  sizeOf,
  setSize,
  className = '',
  style,
}: {
  label: string
  vertical?: boolean
  growsPositive?: boolean
  sizeOf(target: HTMLElement): number
  setSize(size: number | undefined, target: HTMLElement): void
  className?: string
  style?: CSSProperties
}) {
  const drag = useRef<{ pointer: number; origin: number; size: number; moved: boolean } | null>(
    null,
  )
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      title="Drag to resize. Click to reset."
      style={style}
      className={`pointer-events-auto absolute z-10 touch-none outline-none before:pointer-events-none before:absolute before:content-[''] hover:before:bg-accent data-resizing:before:bg-accent focus-visible:before:bg-accent ${
        vertical
          ? `inset-y-0 w-2 cursor-col-resize before:inset-y-0 before:w-px ${growsPositive ? '-right-1 before:right-[3px]' : '-left-1 before:left-[3px]'}`
          : 'inset-x-0 -top-1 h-2 cursor-row-resize before:inset-x-0 before:h-px before:top-1'
      } ${className}`}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return
        event.preventDefault()
        const origin = vertical ? event.clientX : event.clientY
        drag.current = {
          pointer: event.pointerId,
          origin,
          size: sizeOf(event.currentTarget),
          moved: false,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        event.currentTarget.dataset.resizing = ''
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointer !== event.pointerId) return
        const current = vertical ? event.clientX : event.clientY
        const delta = growsPositive ? current - drag.current.origin : drag.current.origin - current
        if (!drag.current.moved && Math.abs(delta) < 3) return
        drag.current.moved = true
        setSize(drag.current.size + delta, event.currentTarget)
      }}
      onPointerUp={(event) => {
        if (drag.current?.pointer !== event.pointerId) return
        const current = vertical ? event.clientX : event.clientY
        if (!drag.current.moved && Math.abs(drag.current.origin - current) < 3) {
          setSize(undefined, event.currentTarget)
        }
      }}
      onLostPointerCapture={(event) => {
        delete event.currentTarget.dataset.resizing
        drag.current = null
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          setSize(undefined, event.currentTarget)
          return
        }
        const positive = vertical ? 'ArrowRight' : 'ArrowDown'
        const negative = vertical ? 'ArrowLeft' : 'ArrowUp'
        if (event.key !== positive && event.key !== negative) return
        event.preventDefault()
        const delta = (event.key === positive) === growsPositive ? 16 : -16
        setSize(sizeOf(event.currentTarget) + delta, event.currentTarget)
      }}
    />
  )
}

function useShortcuts(run: (action: MenuAction) => void): void {
  useEffect(() => {
    const step = (delta: number) => {
      const { playhead, doc } = editor.getState()
      const clip = doc.clips.find((c) => c.id === playhead.clipId)
      const ui = useUi.getState()
      ui.setPlaying(false)
      if (!clip) {
        const { start, end } = doc.sceneTiming
        ui.setPreviewFrame(Math.min(end, Math.max(start, ui.previewFrame + delta)))
        return
      }
      editor.setPlayhead({
        frame: Math.min(clip.end, Math.max(clip.start, playhead.frame + delta)),
      })
    }
    const seekKeyframe = (direction: -1 | 1) => {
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
    const isEditing = (target: EventTarget | null, allowToggleShortcut = false) =>
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        (target instanceof HTMLInputElement &&
          !(allowToggleShortcut && target.matches('[type="checkbox"], [type="radio"]'))) ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.closest('[role="dialog"]') !== null)
    const onSpace = (e: KeyboardEvent) => {
      if (useUi.getState().rigSetup || (e.code !== 'Space' && e.key !== ' ')) return
      if (
        e.target instanceof Element &&
        e.target.closest('[role="listbox"], [role="menu"], [role="combobox"][aria-expanded="true"]')
      )
        return
      if (isEditing(e.target, true) || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      const ui = useUi.getState()
      ui.setPlaying(!ui.playing)
    }
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        isEditing(e.target) ||
        (e.target instanceof Element && e.target.closest('[role="menu"], [role="menubar"]'))
      )
        return
      const mod = e.metaKey || e.ctrlKey
      const setup = useUi.getState().rigSetup
      if (setup && !mod) {
        if (e.key === 'Escape' && setup.pickRole) {
          updateRigSetup({ pickRole: null, error: null })
        } else if (e.key.toLowerCase() === 'f') run('frame')
        return
      }
      const key = e.key.toLowerCase()
      if (!mod && !e.altKey && !e.shiftKey && !e.isComposing && (key === 'b' || key === 'n')) {
        e.preventDefault()
        if (e.repeat) return
        const { doc, playhead } = editor.getState()
        const clip = doc.clips.find((item) => item.id === playhead.clipId)
        const ui = useUi.getState()
        const area = resolveWorkArea(clip, doc.sceneTiming, ui.workArea)
        const timing = clip ?? doc.sceneTiming
        const frame = Math.max(
          timing.start,
          Math.min(timing.end, clip ? playhead.frame : ui.previewFrame),
        )
        ui.setWorkArea({
          clipId: area.clipId,
          start: key === 'b' ? frame : Math.min(frame, area.start),
          end: key === 'n' ? frame : Math.max(frame, area.end),
        })
        return
      }
      const tool =
        !mod && !e.altKey && !e.isComposing
          ? transformTools.find(({ shortcut }) => shortcut === e.key.toLowerCase())
          : undefined
      if (tool) {
        e.preventDefault()
        useUi.getState().setTransformMode(tool.mode)
      } else if (e.key === 'f' && !mod) run('frame')
      else if (e.key === 'Escape') {
        const viewport = activeViewport()
        if (!viewport?.cancelTransform() && !viewport?.cancelSelection()) editor.select([])
      } else if (e.key.toLowerCase() === 's' && !mod && !e.altKey && !e.repeat) keySelection()
      else if ((e.key === 'Delete' || e.key === 'Backspace') && !mod && deleteKeys()) {
        e.preventDefault()
      } else if ((e.key === ',' || e.key === '.') && !mod && !e.altKey && !e.isComposing) {
        e.preventDefault()
        seekKeyframe(e.key === ',' ? -1 : 1)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        step(e.key === 'ArrowLeft' ? -1 : 1)
      else if (!bridge && mod && e.key === 'z') run(e.shiftKey ? 'redo' : 'undo')
    }
    window.addEventListener('keydown', onSpace, true)
    window.addEventListener('keydown', onKey)
    const offMenu = bridge?.onMenu(run)
    const offOpen = bridge?.onOpenFile((file) => void importCharacter(file))
    return () => {
      window.removeEventListener('keydown', onSpace, true)
      window.removeEventListener('keydown', onKey)
      offMenu?.()
      offOpen?.()
    }
  }, [run])
}
