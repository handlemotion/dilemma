import type { MenuAction } from '../../electron/ipc.ts'
import { keySelection, resetSelection, resetTarget, type ResetKind } from '../animation.ts'
import { useEditorState } from '../editor.ts'
import { motionTrailTarget } from '../motion-trail.ts'
import { useUi } from '../ui-store.ts'
import { ToolButton } from './tool-button.tsx'

const resetActions = [
  { kind: 'position', label: 'Reset Position', icon: 'resetPosition' },
  { kind: 'rotation', label: 'Reset Rotation', icon: 'resetRotation' },
  { kind: 'all', label: 'Reset Selected', icon: 'resetSelected' },
] as const

const poseActions = [
  { label: 'Copy Pose', icon: 'copyPose' },
  { label: 'Paste Pose', icon: 'pastePose' },
  { label: 'Mirror', icon: 'mirrorPose' },
  { label: 'Match World Transform', icon: 'matchWorld' },
] as const

const timingActions = [
  { label: 'Tween', icon: 'tween' },
  { label: 'Hold Pose', icon: 'holdPose' },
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
      {timingActions.map(({ label, icon }) => (
        <ToolButton key={icon} label={label} hint={COMING_SOON} icon={icon} disabled />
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
  const reset = busy ? undefined : resetTarget(state)
  const canReset: Record<ResetKind, boolean> = {
    position: !!reset?.position,
    rotation: !!reset?.rotation,
    all: !!reset,
  }
  return (
    <div role="group" aria-label="Reset">
      {resetActions.map(({ kind, label, icon }) => (
        <ToolButton
          key={kind}
          label={label}
          hint={canReset[kind] ? 'Back to rig defaults' : 'Unavailable for this selection'}
          icon={icon}
          disabled={!canReset[kind]}
          onClick={() => resetSelection(kind)}
        />
      ))}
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
          canTrail || showTrails
            ? 'Show the selected joint’s path over the Preview range'
            : 'Select one joint or pose control in an active clip'
        }
        icon="motionTrails"
        pressed={showTrails && !rigSetup}
        disabled={rigSetup || (!canTrail && !showTrails)}
        onClick={() => useUi.getState().setShowMotionTrails(!showTrails)}
      />
    </div>
  )
}
