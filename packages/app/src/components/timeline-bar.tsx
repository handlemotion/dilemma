import type { MenuAction } from '../../electron/ipc.ts'
import { useEditorState } from '../editor.ts'
import { Icon } from '../icons/central.tsx'
import {
  canSplitAtPlayhead,
  deleteSelectedShot,
  openShot,
  showScene,
  splitAtPlayhead,
  useActiveShot,
} from '../sequence.ts'
import { useUi } from '../ui-store.ts'
import {
  AccentTools,
  KeyTools,
  MotionDisplayTools,
  CollisionTools,
  ParentTools,
  PoseTools,
  ResetTools,
  TweenTools,
} from './animation-toolbar.tsx'
import { PlaybackRate } from './playback-rate.tsx'
import { ToolButton, ToolTip, ToolTipGroup } from './tool-button.tsx'
import { EffectorTools } from './transform-tools.tsx'

/** The project's name, as the title bar shows it, without its extension. */
function sceneName(path: string | null): string {
  const file = path?.split(/[/\\]/).at(-1)
  return file?.replace(/\.[^.]+$/u, '') || 'Untitled'
}

/**
 * Sits above the timeline. Crumbs on the left say where the timeline is, the scene's edit or
 * one shot inside it, and beside them how fast playback runs while it plays; the tools on the
 * right are for what the timeline shows.
 */
export function TimelineBar({ run }: { run(action: MenuAction): void }) {
  const atScene = useUi((s) => s.atScene)
  const shot = useActiveShot()
  const scene = sceneName(useUi((s) => s.projectPath))
  return (
    <div className="flex h-9 min-w-0 items-center justify-between gap-2 border-t border-line bg-panel px-2">
      <nav aria-label="Timeline location" className="min-w-0">
        <ol className="flex min-w-0 items-center gap-0.5">
          <li className="flex min-w-0 items-center">
            <ToolTipGroup>
              <ToolTip
                label="Scene"
                hint={atScene ? 'Every shot in the edit' : 'Show every shot in the edit'}
              >
                <button
                  type="button"
                  className="timeline-crumb"
                  aria-current={atScene ? 'location' : undefined}
                  onClick={showScene}
                >
                  {scene}
                </button>
              </ToolTip>
            </ToolTipGroup>
          </li>
          {shot && (
            <li className="flex min-w-0 items-center">
              <Icon name="chevronRight" size={13} className="shrink-0 text-faint" />
              <span className="timeline-crumb" aria-current="location">
                {shot.name}
              </span>
            </li>
          )}
        </ol>
      </nav>
      <PlaybackRate />
      <div
        data-animation-tools
        role="toolbar"
        aria-label={atScene ? 'Edit tools' : 'Animation tools'}
        className="workspace-tools flex min-w-0 items-center overflow-x-auto"
      >
        <ToolTipGroup>{atScene ? <EditTools /> : <AnimationTools run={run} />}</ToolTipGroup>
      </div>
    </div>
  )
}

function AnimationTools({ run }: { run(action: MenuAction): void }) {
  return (
    <>
      <KeyTools run={run} />
      <TweenTools />
      <AccentTools />
      <EffectorTools />
      <PoseTools />
      <ParentTools />
      <CollisionTools />
      <ResetTools />
      <MotionDisplayTools />
    </>
  )
}

function EditTools() {
  const doc = useEditorState((s) => s.doc)
  const frame = useUi((s) => s.sequenceFrame)
  const selected = useUi((s) => s.selectedShotId)
  const hasSelection = doc.shots.some(({ id }) => id === selected)
  const canSplit = canSplitAtPlayhead(doc, frame)
  return (
    <div role="group" aria-label="Shots">
      <ToolButton
        label="Split Shot"
        shortcut="⌘B"
        keys="Meta+B"
        hint={canSplit ? 'Cut the shot at the playhead' : undefined}
        demo="splitShot"
        icon="splitShot"
        blocked={canSplit ? undefined : 'Move the playhead inside a shot'}
        onClick={splitAtPlayhead}
      />
      <ToolButton
        label="Delete Shot"
        shortcut="⌫"
        keys="Delete"
        hint={hasSelection ? 'The shots after it close the gap' : undefined}
        demo="deleteShot"
        icon="deleteShot"
        blocked={hasSelection ? undefined : 'Select a shot first'}
        onClick={deleteSelectedShot}
      />
      <ToolButton
        label="Open Shot"
        shortcut="↵"
        keys="Enter"
        hint={hasSelection ? 'Animate inside the selected shot' : undefined}
        icon="openShot"
        blocked={hasSelection ? undefined : 'Select a shot first'}
        onClick={() => selected && openShot(selected)}
      />
    </div>
  )
}
