import {
  addEffectorContact,
  keySelection,
  pinSelection,
  resetSelection,
  resetTarget,
  type ResetKind,
} from '../animation.ts'
import { useEditorState } from '../editor.ts'
import { ActionIcon, type ActionIconName } from '../icons/action.tsx'
import { motionTrailTarget } from '../motion-trail.ts'
import { useUi } from '../ui-store.ts'

const resetActions = [
  { kind: 'position', label: 'Reset Position', icon: 'resetPosition' },
  { kind: 'rotation', label: 'Reset Rotation', icon: 'resetRotation' },
  { kind: 'all', label: 'Reset Selected', icon: 'resetSelected' },
] as const

const poseActions = [
  { label: 'Mirror', icon: 'mirrorPose' },
  { label: 'Copy Pose', icon: 'copyPose' },
  { label: 'Paste Pose', icon: 'pastePose' },
  { label: 'Match World Transform', icon: 'matchWorld' },
] as const

const timingActions = [
  { label: 'Tween', icon: 'tween' },
  { label: 'Hold Pose', icon: 'holdPose' },
] as const

export function AnimationTools() {
  const state = useEditorState()
  const busy = useUi((s) => Boolean(s.rigSetup || s.transformDraft))
  const showTrails = useUi((s) => s.showMotionTrails)
  const rigSetup = useUi((s) => Boolean(s.rigSetup))
  const reset = busy ? undefined : resetTarget(state)
  const canReset: Record<ResetKind, boolean> = {
    position: !!reset?.position,
    rotation: !!reset?.rotation,
    all: !!reset,
  }
  const canTrail = Boolean(motionTrailTarget(state))
  const canAddContact = !busy && Boolean(pinSelection(state))

  return (
    <>
      <div role="group" aria-label="Reset" data-action-group="transform">
        {resetActions.map(({ kind, label, icon }) => (
          <button
            key={kind}
            type="button"
            className="shell-icon shell-rail-icon"
            aria-label={label}
            title={
              canReset[kind]
                ? `${label} to rig defaults`
                : `${label} is unavailable for this selection`
            }
            disabled={!canReset[kind]}
            onClick={() => resetSelection(kind)}
          >
            <ActionIcon name={icon} />
          </button>
        ))}
      </div>
      <div role="group" aria-label="Pose editing" data-action-group="pose">
        <button
          type="button"
          className="shell-icon shell-rail-icon"
          data-action-group="pose"
          aria-label="Add Contact"
          title={canAddContact ? 'Add Contact' : 'Add Contact · Select a hand or foot'}
          disabled={!canAddContact}
          onClick={addEffectorContact}
        >
          <ActionIcon name="addContact" />
        </button>
        {poseActions.map(({ label, icon }) => (
          <PlannedAction key={icon} label={label} icon={icon} />
        ))}
      </div>
      <div role="group" aria-label="Timing" data-action-group="keying">
        <button
          type="button"
          className="shell-icon shell-rail-icon"
          aria-label="Set Key"
          aria-keyshortcuts="S"
          title="Set Key (S)"
          disabled={busy || !state.selection.joints.length}
          onClick={keySelection}
        >
          <ActionIcon name="setKey" />
        </button>
        {timingActions.map(({ label, icon }) => (
          <PlannedAction key={icon} label={label} icon={icon} />
        ))}
      </div>
      <div role="group" aria-label="Motion display">
        <button
          type="button"
          className="shell-icon shell-rail-icon shell-toggle"
          data-action-group="workspace"
          aria-label="Motion Trails"
          aria-pressed={showTrails && !rigSetup}
          title={
            canTrail || showTrails
              ? 'Motion Trails · Show the selected joint’s path over the Preview range'
              : 'Motion Trails · Select one joint or pose control in an active clip'
          }
          disabled={rigSetup || (!canTrail && !showTrails)}
          onClick={() => useUi.getState().setShowMotionTrails(!showTrails)}
        >
          <ActionIcon name="motionTrails" />
        </button>
      </div>
    </>
  )
}

function PlannedAction({ label, icon }: { label: string; icon: ActionIconName }) {
  return (
    <button
      type="button"
      className="shell-icon shell-rail-icon"
      aria-label={label}
      disabled
      title={`${label} · Coming soon`}
    >
      <ActionIcon name={icon} />
    </button>
  )
}
