import { useMemo, useRef } from 'react'
import type { MenuAction } from '../../electron/ipc.ts'
import { keySelection, resetSelection, resetTarget } from '../animation.ts'
import { editor, useEditorState } from '../editor.ts'
import { motionPathSources } from '../motion-path.ts'
import { parentBlocked, parentToJoint, unparent, unparentBlocked } from '../parent-tools.ts'
import {
  copyBlocked,
  copyPose,
  holdBlocked,
  holdPose,
  matchBlocked,
  matchWorldTransform,
  mirrorBlocked,
  mirrorPose,
  pasteBlocked,
  pastePose,
} from '../pose-tools.ts'
import { endTween, previewTween, tweenTarget } from '../tween.ts'
import { busyReason, useUi } from '../ui-store.ts'
import { ToolButton, ToolTip } from './tool-button.tsx'
import { notify } from './viewport-notice.tsx'

function useBusy() {
  return useUi(busyReason)
}

const NEEDS_JOINT = 'Select a joint or control first'

export function KeyTools({ run }: { run(action: MenuAction): void }) {
  const state = useEditorState()
  const { doc, selection } = state
  const busy = useBusy()
  return (
    <div role="group" aria-label="Keys">
      <ToolButton
        label="Add Animation Layer"
        demo="addLayer"
        icon="newClip"
        blocked={doc.characters.length ? undefined : 'Import a character first'}
        onClick={() => run('newLayer')}
      />
      <ToolButton
        label="Set Key"
        shortcut="S"
        icon="setKey"
        blocked={busy ?? (selection.joints.length ? undefined : NEEDS_JOINT)}
        onClick={keySelection}
      />
      <ToolButton
        label="Hold Pose"
        demo="holdPose"
        icon="holdPose"
        blocked={holdBlocked(state)}
        onClick={() => holdPose()}
      />
    </div>
  )
}

/** Dial units: -100 copies the previous key, 0 lands halfway, 100 copies the next key. */
const DIAL_REACH = 100
/** Shift drags past either key by up to half the gap, as an overshoot. */
const DIAL_OVERSHOOT = 150
const DIAL_TICKS = [-100, -75, -50, -25, 25, 50, 75, 100]
const DIAL_SNAPS = [-100, -50, 0, 50, 100]

const toBias = (value: number) => 0.5 + value / (2 * DIAL_REACH)
const toDial = (bias: number) => Math.round((bias - 0.5) * 2 * DIAL_REACH)

/**
 * Tween as a dial in the toolbar, after the tween sliders animators know from Maya and
 * Blender: drag the handle left to favor the previous key or right to favor the next, and it
 * keys an in-between at the playhead live. It snaps to halfway and the quarters, Shift
 * overshoots past either key, and the handle springs back to the middle on release.
 * Arrow keys nudge the in-between already on the frame. It works on what is picked: curves in
 * the graph, a property or control row in the timeline, or the selection in the outliner or
 * viewport.
 */
export function TweenTools() {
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
  const drag = useUi((s) => s.tweenDrag)
  const setDrag = useUi((s) => s.setTweenDrag)
  const gesture = useRef<{ pointer: number; x: number; rect: DOMRect } | null>(null)
  const blocked =
    target || drag !== null
      ? undefined
      : (busy ?? 'Select a control or property with keys on both sides of the playhead')
  const value = drag ?? 0
  const resting = target?.bias === undefined ? 0 : toDial(target.bias)
  const shown = drag ?? resting
  const percent = Math.round(toBias(shown) * 100)
  const where =
    target?.source === 'curves'
      ? 'the picked curves'
      : target?.source === 'timeline'
        ? 'the timeline selection'
        : 'the selection'

  function apply(next: number) {
    setDrag(next)
    previewTween(toBias(next))
  }

  function release() {
    gesture.current = null
    endTween()
    setDrag(null)
  }

  /** One keyboard step: its own undo step, from the in-between the frame already holds. */
  function nudge(next: number) {
    previewTween(toBias(Math.max(-DIAL_OVERSHOOT, Math.min(DIAL_OVERSHOOT, next))))
    endTween()
  }

  return (
    <div role="group" aria-label="Tween" className="tween-group">
      <ToolTip
        label="Tween"
        demo="tween"
        disabled={drag !== null}
        hint={
          target
            ? `Drag to key an in-between of ${target.name} at frame ${target.frame}, from ${where}. Shift overshoots.`
            : 'Select a control, or a property in the timeline, with keys before and after the playhead'
        }
      >
        <div
          role="slider"
          tabIndex={0}
          aria-label="Tween"
          aria-orientation="horizontal"
          aria-valuemin={-DIAL_OVERSHOOT}
          aria-valuemax={DIAL_OVERSHOOT}
          aria-valuenow={shown}
          aria-valuetext={`${percent} percent of the way from the previous key to the next`}
          className="tween-dial"
          data-dragging={drag !== null || undefined}
          data-blocked={blocked ? '' : undefined}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            if (blocked) return notify(blocked)
            // No focus on a press, so the keyboard focus ring stays for the keyboard.
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            const rect = event.currentTarget.getBoundingClientRect()
            gesture.current = { pointer: event.pointerId, x: event.clientX, rect }
            apply(0)
          }}
          onPointerMove={(event) => {
            const start = gesture.current
            if (!start || start.pointer !== event.pointerId) return
            // The track spans previous to next key, so a full-width drag crosses the whole gap.
            let next = ((event.clientX - start.x) / start.rect.width) * 2 * DIAL_REACH
            const reach = event.shiftKey ? DIAL_OVERSHOOT : DIAL_REACH
            next = Math.max(-reach, Math.min(reach, next))
            const snap = DIAL_SNAPS.find((stop) => Math.abs(stop - next) <= 4)
            next = Math.round(snap ?? next)
            if (next !== value) apply(next)
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={() => gesture.current && release()}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 25 : 5
            const moves: Record<string, number> = {
              ArrowLeft: resting - step,
              ArrowDown: resting - step,
              ArrowRight: resting + step,
              ArrowUp: resting + step,
              Home: -DIAL_REACH,
              End: DIAL_REACH,
            }
            const next = moves[event.key]
            if (next === undefined) return
            event.preventDefault()
            if (blocked) return notify(blocked)
            nudge(next)
          }}
        >
          <span aria-hidden="true" className="tween-dial-ruler">
            {DIAL_TICKS.map((tick) => {
              const lit =
                drag !== null &&
                tick !== 0 &&
                Math.sign(tick) === Math.sign(value) &&
                Math.abs(tick) <= Math.abs(value)
              return (
                <span
                  key={tick}
                  className="tween-dial-tick"
                  data-major={Math.abs(tick) === DIAL_REACH || undefined}
                  data-lit={lit || undefined}
                  style={{ left: `${50 + tick / 2}%` }}
                />
              )
            })}
          </span>
          <span
            aria-hidden="true"
            className="tween-dial-handle"
            style={{
              left: `calc(8px + (100% - 16px) * ${0.5 + Math.max(-DIAL_REACH, Math.min(DIAL_REACH, value)) / (2 * DIAL_REACH)})`,
            }}
          />
          {drag !== null && gesture.current && (
            // Fixed, since the toolbar scrolls sideways and would clip anything below it.
            <span
              aria-hidden="true"
              className="tween-dial-readout"
              style={{
                left:
                  gesture.current.rect.left +
                  8 +
                  (gesture.current.rect.width - 16) *
                    (0.5 + Math.max(-DIAL_REACH, Math.min(DIAL_REACH, value)) / (2 * DIAL_REACH)),
                top: gesture.current.rect.bottom + 4,
              }}
            >
              {percent}%
            </span>
          )}
        </div>
      </ToolTip>
    </div>
  )
}

export function PoseTools() {
  const state = useEditorState()
  // Subscribed so the buttons follow the clipboard and busy state, which the checks read.
  useUi((s) => s.poseClipboard)
  useBusy()
  return (
    <div role="group" aria-label="Pose editing">
      <ToolButton
        label="Copy Pose"
        icon="copyPose"
        blocked={copyBlocked(state)}
        onClick={() => copyPose()}
      />
      <ToolButton
        label="Paste Pose"
        icon="pastePose"
        blocked={pasteBlocked(state)}
        onClick={() => pastePose()}
      />
      <ToolButton
        label="Mirror"
        hint={
          mirrorBlocked(state)
            ? undefined
            : 'Keys the mirror image of the selection on the other side'
        }
        icon="mirrorPose"
        blocked={mirrorBlocked(state)}
        onClick={() => mirrorPose()}
      />
      <ToolButton
        label="Match World Transform"
        hint={matchBlocked(state) ? undefined : 'Moves the first selection onto the second'}
        icon="matchWorld"
        blocked={matchBlocked(state)}
        onClick={() => matchWorldTransform()}
      />
    </div>
  )
}

export function ParentTools() {
  const state = useEditorState()
  useBusy()
  const parent = parentBlocked(state)
  const release = unparentBlocked(state)
  return (
    <div role="group" aria-label="Parenting">
      <ToolButton
        label="Parent to Joint"
        hint={
          parent
            ? undefined
            : 'The first selection rides on the second from the playhead. Pick the other hand later to hand it off'
        }
        icon="parentToJoint"
        blocked={parent}
        onClick={() => parentToJoint()}
      />
      <ToolButton
        label="Unparent"
        hint={
          release ? undefined : 'Lets go at the playhead. The prop stays there until its next key'
        }
        icon="unparent"
        blocked={release}
        onClick={() => unparent()}
      />
    </div>
  )
}

export function ResetTools() {
  const state = useEditorState()
  const busy = useBusy()
  const blocked = busy ?? (resetTarget(state) ? undefined : NEEDS_JOINT)
  return (
    <div role="group" aria-label="Reset">
      <ToolButton
        label="Reset Transforms"
        hint={blocked ? undefined : 'Clears position, rotation and scale'}
        icon="resetTransforms"
        blocked={blocked}
        onClick={resetSelection}
      />
    </div>
  )
}

export function MotionDisplayTools() {
  const state = useEditorState()
  const mode = useUi((s) => s.motionPaths)
  const rigSetup = useUi((s) => Boolean(s.rigSetup))
  const canShow = motionPathSources(state).length > 0
  const toggle = (next: 'object' | 'camera') =>
    useUi.getState().setMotionPaths(mode === next ? 'off' : next)
  const blocked = (next: 'object' | 'camera') =>
    rigSetup
      ? 'Finish rig setup first'
      : canShow || mode === next
        ? undefined
        : 'Select an object or joint with animation'
  return (
    <div role="group" aria-label="Motion display">
      <ToolButton
        label="Motion Paths"
        demo="motionTrails"
        icon="motionTrails"
        pressed={mode === 'object' && !rigSetup}
        blocked={blocked('object')}
        onClick={() => toggle('object')}
      />
      <ToolButton
        label="Motion Paths Only"
        hint={
          blocked('camera') ??
          'Hides the objects to show their paths alone, with the shot through its camera at the top left'
        }
        icon="motionPathView"
        pressed={mode === 'camera' && !rigSetup}
        blocked={blocked('camera')}
        onClick={() => toggle('camera')}
      />
    </div>
  )
}

/** Why Set Key cannot run now, for the S shortcut. */
export function setKeyBlocked(): string | undefined {
  return (
    busyReason(useUi.getState()) ??
    (editor.getState().selection.joints.length ? undefined : NEEDS_JOINT)
  )
}
