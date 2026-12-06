import type { MenuAction } from '../../electron/ipc.ts'
import { keySelection, resetSelection, resetTarget } from '../animation.ts'
import { useEditorState } from '../editor.ts'
import { motionTrailTarget } from '../motion-trail.ts'
import { useUi } from '../ui-store.ts'
import { ToolButton } from './tool-button.tsx'

const poseActions = [
  { label: 'Copy Pose', icon: 'copyPose' },
  { label: 'Paste Pose', icon: 'pastePose' },
  { label: 'Mirror', icon: 'mirrorPose' },
  { label: 'Match World Transform', icon: 'matchWorld' },
] as const

const timingActions = [
  { label: 'Tween', icon: 'tween', demo: 'tween' },
  { label: 'Hold Pose', icon: 'holdPose', demo: 'holdPose' },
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
      {timingActions.map(({ label, icon, demo }) => (
        <ToolButton key={icon} label={label} badge="Soon" demo={demo} icon={icon} disabled />
      ))}
    </div>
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
