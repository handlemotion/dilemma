import { sequenceLength, shotEditStart } from '@dilemma/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MenuAction } from '../electron/ipc.ts'
import { exportAnimation, importCharacter, openProject, saveProject } from './actions.ts'
import {
  deleteKeys,
  deleteObjects,
  editSelectedLayer,
  filterEulerCurves,
  selectedLayers,
  selectJoints,
  keySelection,
  toggleAnimatedProperties,
  newAnimationLayer,
} from './animation.ts'
import { bridge } from './bridge.ts'
import { setKeyBlocked } from './components/animation-toolbar.tsx'
import { AppMenuBar } from './components/app-menu-bar.tsx'
import { notify } from './components/viewport-notice.tsx'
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
import { SequenceTimeline } from './components/sequence-timeline.tsx'
import { Timeline } from './components/timeline.tsx'
import { TimelineBar } from './components/timeline-bar.tsx'
import { transformTools } from './components/transform-tools.tsx'
import { DEFAULT_TIMELINE_HEIGHT, MIN_KEY_TIMELINE_HEIGHT } from './components/timeline-tracks.ts'
import { activeViewport, ViewportPanel } from './components/viewport-panel.tsx'
import { ViewportActions } from './components/viewport-tools.tsx'
import { ResizeHandle } from './components/resize-handle.tsx'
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
import { commitWorkArea, editor, stepEditHistory } from './editor.ts'
import { toggleOnionSkin } from './onion-skin.ts'
import { seekKeyframe, usePlayback } from './playback.ts'
import { updateRigSetup } from './rig-setup.ts'
import {
  currentTiming,
  deleteSelectedShot,
  openShot,
  seekSequence,
  splitAtPlayhead,
} from './sequence.ts'
import { resolveWorkArea, useUi } from './ui-store.ts'
import { handleViewKey } from './views.ts'

const SIDE_PANEL_LIMIT = 0.34
const TIMELINE_BAR_HEIGHT = 36
const MIN_TIMELINE_PANEL_HEIGHT = MIN_KEY_TIMELINE_HEIGHT + TIMELINE_BAR_HEIGHT

function focusSelectedLayer() {
  const row = useUi.getState().activeTimelineRow
  if (!row?.rowId.startsWith('layer:')) return
  requestAnimationFrame(() => {
    const id = CSS.escape(row.rowId.slice('layer:'.length))
    document
      .querySelector<HTMLElement>(`[data-layer-header="${id}"] [aria-pressed][tabindex]`)
      ?.focus()
  })
}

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
    else if (action === 'selectAll') {
      const focus = document.activeElement
      if (focus instanceof HTMLCanvasElement) {
        focus.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'a',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        )
      } else document.execCommand('selectAll')
    } else if (action === 'undo' || action === 'redo') {
      const field = document.activeElement
      if (
        field instanceof HTMLElement &&
        (field.isContentEditable ||
          field.matches(
            'input:not([type=button],[type=checkbox],[type=radio],[type=range]),textarea',
          ))
      ) {
        document.execCommand(action)
      } else stepEditHistory(action)
    } else if (action === 'frame') activeViewport()?.frameSelection()
    else if (action === 'deleteLayer' || action === 'duplicateLayer') {
      if (editSelectedLayer(action) && action === 'duplicateLayer') focusSelectedLayer()
    } else if (action === 'newLayer') {
      newAnimationLayer()
      focusSelectedLayer()
    } else if (action === 'keySelection') keySelection()
    else if (action === 'toggleAnimatedProperties') toggleAnimatedProperties()
    else if (action === 'deleteKeys') deleteKeys()
    else if (action === 'eulerFilter') filterEulerCurves()
    else if (action === 'togglePlayback') {
      const ui = useUi.getState()
      ui.setPlaying(!ui.playing)
    } else if (action === 'toggleLoopPlayback') {
      const ui = useUi.getState()
      ui.setLoopPlayback(!ui.loopPlayback)
    } else if (action === 'togglePlayEveryFrame') {
      const ui = useUi.getState()
      ui.setPlayEveryFrame(!ui.playEveryFrame)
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
  const timelineSize = sizes.timeline ?? DEFAULT_TIMELINE_HEIGHT + TIMELINE_BAR_HEIGHT
  const atScene = useUi((s) => s.atScene)
  const loading = useUi((s) => s.loading)
  const [dragging, setDragging] = useState(false)

  return (
    <div
      className="relative grid h-full"
      style={{
        gridTemplateColumns: workspaceColumns[viewportPosition],
        gridTemplateRows: `32px 36px minmax(0, 1fr) min(${timelineSize}px, max(${MIN_TIMELINE_PANEL_HEIGHT}px, 55vh))`,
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
        accept=".glb,.gltf,.fbx"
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
          <ViewportActions />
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
              <p role="status" className="shell-card p-3 text-muted">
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

      <section
        aria-label="Timeline"
        className="relative col-span-full row-start-4 flex min-h-0 min-w-0 flex-col"
      >
        <PanelDivider panel="timeline" label="Resize timeline" min={MIN_TIMELINE_PANEL_HEIGHT} />
        <TimelineBar run={runMenuAction} />
        <div className="min-h-0 flex-1">{atScene ? <SequenceTimeline /> : <Timeline />}</div>
      </section>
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
  panel: DockSide | 'timeline'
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

function useShortcuts(run: (action: MenuAction) => void): void {
  useEffect(() => {
    const step = (delta: number) => {
      const ui = useUi.getState()
      ui.setPlaying(false)
      if (ui.atScene) {
        seekSequence(ui.sequenceFrame + delta)
        return
      }
      const { playhead } = editor.getState()
      const timing = currentTiming()
      editor.setPlayhead({
        frame: Math.min(timing.end, Math.max(timing.start, playhead.frame + delta)),
      })
    }
    /** Jump the edit's playhead to the previous or next cut. */
    const seekCut = (direction: -1 | 1) => {
      const ui = useUi.getState()
      const { shots } = editor.getState().doc
      const cuts = shots.map((_, index) => shotEditStart(shots, index))
      cuts.push(sequenceLength(shots) - 1)
      const frame =
        direction < 0
          ? cuts.findLast((cut) => cut < ui.sequenceFrame)
          : cuts.find((cut) => cut > ui.sequenceFrame)
      ui.setPlaying(false)
      if (frame !== undefined) seekSequence(frame)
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
      if (useUi.getState().atScene && !e.isComposing) {
        const inScene =
          e.target instanceof Element &&
          e.target.closest('.rig-viewport, #outliner-tree, [data-object-tools]')
        if (mod && key === 'b' && !e.altKey && !e.shiftKey) {
          e.preventDefault()
          if (!e.repeat) splitAtPlayhead()
          return
        }
        if ((key === 'delete' || key === 'backspace') && !mod && !inScene) {
          if (!e.repeat && deleteSelectedShot()) e.preventDefault()
          return
        }
        if (key === 'enter' && !mod) {
          const id = useUi.getState().selectedShotId
          if (id && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault()
            openShot(id)
          }
          return
        }
        if ((key === 'arrowup' || key === 'arrowdown') && !mod && !inScene) {
          e.preventDefault()
          seekCut(key === 'arrowup' ? -1 : 1)
          return
        }
        if (key === 'b' || key === 'n') return
      }
      if (!mod && !e.altKey && !e.shiftKey && !e.isComposing && (key === 'b' || key === 'n')) {
        e.preventDefault()
        if (e.repeat) return
        const { doc, playhead } = editor.getState()
        const ui = useUi.getState()
        const timing = currentTiming()
        const area = resolveWorkArea(timing, ui.workArea ?? doc.workArea)
        const frame = Math.max(timing.start, Math.min(timing.end, playhead.frame))
        commitWorkArea({
          start: key === 'b' ? frame : Math.min(frame, area.start),
          end: key === 'n' ? frame : Math.max(frame, area.end),
        })
        return
      }
      const ui = useUi.getState()
      const keyCanvas =
        e.target instanceof Element && e.target.matches('canvas[aria-label="Timeline frames"]')
      const layerHeader =
        e.target instanceof Element ? e.target.closest<HTMLElement>('[data-layer-header]') : null
      if (
        layerHeader &&
        !selectedLayers().includes(layerHeader.dataset.layerHeader ?? '') &&
        (key === 'delete' || key === 'backspace' || (mod && key === 'd'))
      )
        return
      const layerContext =
        layerHeader ||
        ((keyCanvas || e.target === document.body) &&
          ui.timelineMode === 'keys' &&
          !ui.timelineRange &&
          !ui.selectedContact &&
          ui.activeTimelineRow?.rowId.startsWith('layer:'))
      if (layerContext && mod && key === 'd' && !e.altKey) {
        e.preventDefault()
        if (!e.repeat) run('duplicateLayer')
        return
      }
      if (!e.isComposing && handleViewKey(e)) {
        e.preventDefault()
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
        if (
          !viewport?.cancelPathDrag() &&
          !viewport?.cancelTransform() &&
          !viewport?.cancelSelection()
        )
          selectJoints([])
      } else if (e.key.toLowerCase() === 's' && !mod && !e.altKey && !e.repeat) {
        const blocked = setKeyBlocked()
        if (blocked) notify(blocked)
        else keySelection()
      } else if (e.key.toLowerCase() === 'u' && !mod && !e.altKey && !e.repeat)
        toggleAnimatedProperties()
      else if (key === 'o' && !mod && !e.altKey && !e.repeat) toggleOnionSkin()
      else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !mod &&
        !e.altKey &&
        !e.repeat &&
        !e.isComposing
      ) {
        const scene =
          e.target instanceof Element &&
          e.target.closest('.rig-viewport, #outliner-tree, [data-object-tools]')
        const deleted = scene
          ? deleteObjects()
          : layerContext
            ? editSelectedLayer('deleteLayer')
            : deleteKeys() || (e.target === document.body && deleteObjects())
        if (!deleted) return
        e.preventDefault()
      } else if ((e.key === ',' || e.key === '.') && !mod && !e.altKey && !e.isComposing) {
        e.preventDefault()
        seekKeyframe(e.key === ',' ? -1 : 1)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        step(e.key === 'ArrowLeft' ? -1 : 1)
      else if (mod && !e.altKey && ((!bridge && key === 'z') || (key === 'y' && e.ctrlKey))) {
        e.preventDefault()
        run(e.shiftKey || key === 'y' ? 'redo' : 'undo')
      }
    }
    window.addEventListener('keydown', onSpace, true)
    window.addEventListener('keydown', onKey)
    const offMenu = bridge?.onMenu(run)
    const offOpen = bridge?.onOpenFile((file) => void importCharacter(file))
    const offProject = bridge?.onOpenProject((project) => void openProject(project))
    return () => {
      window.removeEventListener('keydown', onSpace, true)
      window.removeEventListener('keydown', onKey)
      offMenu?.()
      offOpen?.()
      offProject?.()
    }
  }, [run])
}
