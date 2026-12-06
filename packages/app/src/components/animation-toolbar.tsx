import { Popover } from '@base-ui/react/popover'
import { Slider } from '@base-ui/react/slider'
import { useEffect, useMemo } from 'react'
import type { MenuAction } from '../../electron/ipc.ts'
import { keySelection, resetSelection, resetTarget } from '../animation.ts'
import { useEditorState } from '../editor.ts'
import { ActionIcon } from '../icons/action.tsx'
import { motionTrailTarget } from '../motion-trail.ts'
import { endTween, previewTween, tweenTarget } from '../tween.ts'
import { useUi } from '../ui-store.ts'
import { ToolButton, ToolTip } from './tool-button.tsx'

const poseActions = [
  { label: 'Copy Pose', icon: 'copyPose' },
  { label: 'Paste Pose', icon: 'pastePose' },
  { label: 'Mirror', icon: 'mirrorPose' },
  { label: 'Match World Transform', icon: 'matchWorld' },
] as const

const COMING_SOON = 'Coming soon'

function useBusy() {
  return useUi((s) => Boolean(s.rigSetup || s.transformDraft))
}

export function KeyTools({ run }: { run(action: MenuAction): void }) {
  const { doc, selection } = useEditorState()
  const busy = useBusy()
  return (
    <div role="group" aria-label="Keys">
      <ToolButton
        label="Add Animation Layer"
        hint={doc.characters.length ? undefined : 'Import a character first'}
        demo="addLayer"
        icon="newClip"
        disabled={!doc.characters.length}
        onClick={() => run('newLayer')}
      />
      <ToolButton
        label="Set Key"
        shortcut="S"
        hint={selection.joints.length ? undefined : 'Select a joint or control'}
        icon="setKey"
        disabled={busy || !selection.joints.length}
        onClick={keySelection}
      />
      <TweenTool />
      <ToolButton label="Hold Pose" badge="Soon" demo="holdPose" icon="holdPose" disabled />
    </div>
  )
}

const TWEEN_TICKS = [0, 25, 50, 75, 100] as const

/**
 * Tween opens a slider that keys an in-between at the playhead, from the previous key to the
 * next. It works on what is picked: curves in the graph, a property or control row in the
 * timeline, or the joints and controls selected in the outliner or viewport.
 */
function TweenTool() {
  const state = useEditorState()
  const busy = useBusy()
  const mode = useUi((s) => s.timelineMode)
  const curveTarget = useUi((s) => s.curveTarget)
  const curveSelection = useUi((s) => s.curveSelection)
  const range = useUi((s) => s.timelineRange)
  const row = useUi((s) => s.activeTimelineRow)
  const layer = useUi((s) => s.selectedLayer)
  const animatedOnly = useUi((s) => s.animatedPropertiesOnly)
  const target = useMemo(
    () => (busy ? undefined : tweenTarget(state, useUi.getState())),
    // The ui fields are listed so the target follows them; tweenTarget reads them from the store.
    [state, busy, mode, curveTarget, curveSelection, range, row, layer, animatedOnly],
  )
  const { open, percent } = useUi((s) => s.tween)
  const setTween = useUi((s) => s.setTween)
  const shown = open && !!target
  const frame = target?.frame
  const startBias = target?.bias
  // Each frame opens at the in-between it already holds, or halfway.
  useEffect(() => {
    if (shown) setTween({ percent: Math.round((startBias ?? 0.5) * 100) })
  }, [shown, frame])

  const where =
    target?.source === 'curves'
      ? 'Graph curves'
      : target?.source === 'timeline'
        ? 'Timeline selection'
        : 'Selected in the viewport and outliner'

  return (
    <Popover.Root
      open={shown}
      onOpenChange={(next) => {
        if (!next) endTween()
        setTween({ open: next })
      }}
    >
      <ToolTip
        label="Tween"
        demo="tween"
        hint={
          target
            ? undefined
            : 'Select a control, or a property in the timeline, with keys before and after the playhead'
        }
      >
        <Popover.Trigger
          render={
            <button
              type="button"
              className="shell-icon shell-rail-icon shell-toggle"
              aria-label="Tween"
              aria-pressed={shown}
              disabled={!target}
            />
          }
        >
          <ActionIcon name="tween" />
        </Popover.Trigger>
      </ToolTip>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
          <Popover.Popup className="tween-popup">
            {target && (
              <>
                <Popover.Title className="flex items-baseline gap-3">
                  <span
                    className="min-w-0 flex-1 truncate font-medium text-ink"
                    title={target.name}
                  >
                    {target.name}
                  </span>
                  <span className="shrink-0 text-faint tabular-nums">Frame {target.frame}</span>
                </Popover.Title>
                <Popover.Description className="mt-0.5 text-faint">{where}</Popover.Description>
                <Slider.Root
                  className="mt-3"
                  value={percent}
                  min={0}
                  max={100}
                  step={1}
                  largeStep={25}
                  onValueChange={(value) => {
                    setTween({ percent: value })
                    previewTween(value / 100)
                  }}
                  onValueCommitted={endTween}
                >
                  <Slider.Control className="tween-slider">
                    <Slider.Track className="tween-track">
                      {TWEEN_TICKS.map((tick) => (
                        <span
                          key={tick}
                          aria-hidden="true"
                          className="tween-tick"
                          style={{ left: tick + '%' }}
                        />
                      ))}
                      <Slider.Indicator className="tween-indicator" />
                      <Slider.Thumb
                        className="tween-thumb"
                        aria-label={'Tween ' + target.name}
                        getAriaValueText={(value) =>
                          value + ' percent of the way from the previous key to the next'
                        }
                      />
                    </Slider.Track>
                  </Slider.Control>
                </Slider.Root>
                <div className="mt-1.5 flex items-center justify-between text-faint">
                  <span>Previous key</span>
                  <span className="text-ink tabular-nums">{percent}%</span>
                  <span>Next key</span>
                </div>
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function PoseTools() {
  return (
    <div role="group" aria-label="Pose editing">
      {poseActions.map(({ label, icon }) => (
        <ToolButton key={icon} label={label} hint={COMING_SOON} icon={icon} disabled />
      ))}
    </div>
  )
}

export function ResetTools() {
  const state = useEditorState()
  const busy = useBusy()
  const canReset = !busy && !!resetTarget(state)
  return (
    <div role="group" aria-label="Reset">
      <ToolButton
        label="Reset Transforms"
        hint={canReset ? 'Clears position, rotation and scale' : 'Select a joint or control'}
        icon="resetTransforms"
        disabled={!canReset}
        onClick={resetSelection}
      />
    </div>
  )
}

export function MotionDisplayTools() {
  const state = useEditorState()
  const showTrails = useUi((s) => s.showMotionTrails)
  const rigSetup = useUi((s) => Boolean(s.rigSetup))
  const canTrail = Boolean(motionTrailTarget(state))
  return (
    <div role="group" aria-label="Motion display">
      <ToolButton
        label="Motion Trails"
        hint={
          canTrail || showTrails ? undefined : 'Select one joint or pose control in an active clip'
        }
        demo="motionTrails"
        icon="motionTrails"
        pressed={showTrails && !rigSetup}
        disabled={rigSetup || (!canTrail && !showTrails)}
        onClick={() => useUi.getState().setShowMotionTrails(!showTrails)}
      />
    </div>
  )
}
