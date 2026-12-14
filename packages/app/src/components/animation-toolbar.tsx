import { useRef } from 'react'
import type { MenuAction } from '../../electron/ipc.ts'
import { keySelection, resetSelection, resetTarget } from '../animation.ts'
import { editor, useEditorState } from '../editor.ts'
import { motionPathSources } from '../motion-path.ts'
import {
  collideWithGround,
  groundBlocked,
  wrapAroundObject,
  wrapBlocked,
} from '../collision-tools.ts'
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
import { accentTarget, cancelAccent, endAccent, previewAccent } from '../accent.ts'
import { endTween, previewTween, tweenTarget } from '../tween.ts'
import { busyReason, useUi } from '../ui-store.ts'
import { ToolButton, ToolTip } from './tool-button.tsx'
import { notify } from './viewport-notice.tsx'

function useBusy() {
  return useUi(busyReason)
}

/** Whether two dial targets read the same: a new take of the same keys renders nothing new. */
function sameTarget<T extends { name: string; frame: number; source: string }>(
  a: T | undefined,
  b: T | undefined,
): boolean {
  if (!a || !b) return a === b
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  return ['name', 'frame', 'source', 'bias', 'overshoot', 'anticipate'].every((k) => x[k] === y[k])
}

const NEEDS_JOINT = 'Select a joint or control first'

export function KeyTools({ run }: { run(action: MenuAction): void }) {
  const hasCharacters = useEditorState((s) => s.doc.characters.length > 0)
  const hasJoints = useEditorState((s) => s.selection.joints.length > 0)
  const hold = useEditorState((s) => holdBlocked(s))
  const busy = useBusy()
  return (
    <div role="group" aria-label="Keys">
      <ToolButton
        label="Add Animation Layer"
        demo="addLayer"
        icon="newClip"
        blocked={hasCharacters ? undefined : 'Import a character first'}
        onClick={() => run('newLayer')}
      />
      <ToolButton
        label="Set Key"
        shortcut="S"
        icon="setKey"
        blocked={busy ?? (hasJoints ? undefined : NEEDS_JOINT)}
        onClick={keySelection}
      />
      <ToolButton
        label="Hold Pose"
        demo="holdPose"
        icon="holdPose"
        blocked={hold}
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
  const busy = useBusy()
  // The target reads these from the store, so they are subscribed to render and pick it again.
  useUi((s) => s.timelineMode)
  useUi((s) => s.curveTarget)
  useUi((s) => s.curveSelection)
  useUi((s) => s.timelineRange)
  useUi((s) => s.activeTimelineRow)
  useUi((s) => s.selectedLayer)
  useUi((s) => s.animatedPropertiesOnly)
  // The selector reads the ui fields above, so a change in them renders and picks the target again.
  const target = useEditorState(
    (s) => (busy ? undefined : tweenTarget(s, useUi.getState())),
    sameTarget,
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

/**
 * The accent dial reads like Tween's, on the same ruler and snaps. Its full reach is half the
 * move, so each dial unit is half a percent, and Shift doubles the reach to the whole move.
 */
const ACCENT_SHIFT_REACH = 2 * DIAL_REACH
const toAccent = (value: number) => value / (2 * DIAL_REACH)
const accentPercent = (value: number) => Math.round(Math.abs(value) / 2)

/**
 * Overshoot and Anticipate as one dial beside Tween. Drag right to key the playhead past the
 * move that arrives at the key before it, and left to pull back against the move that leaves
 * the key after. With nothing on the far side it adds the settle key too, so one drag makes a
 * whole overshoot or wind-up. It picks its target the way Tween does, and springs back to the
 * middle on release. Arrow keys key a 10% accent, 25% with Shift.
 */
export function AccentTools() {
  const busy = useBusy()
  // The target reads these from the store, so they are subscribed to render and pick it again.
  useUi((s) => s.timelineMode)
  useUi((s) => s.curveTarget)
  useUi((s) => s.curveSelection)
  useUi((s) => s.timelineRange)
  useUi((s) => s.activeTimelineRow)
  useUi((s) => s.selectedLayer)
  useUi((s) => s.animatedPropertiesOnly)
  const target = useEditorState(
    (s) => (busy ? undefined : accentTarget(s, useUi.getState())),
    sameTarget,
  )
  const drag = useUi((s) => s.accentDrag)
  const setDrag = useUi((s) => s.setAccentDrag)
  const gesture = useRef<{ pointer: number; x: number; rect: DOMRect } | null>(null)
  const blocked =
    target || drag !== null
      ? undefined
      : (busy ?? 'Select a control or property with a move into or out of the playhead')
  const value = drag ?? 0
  const side = (amount: number) =>
    amount > 0 ? target?.overshoot : amount < 0 ? target?.anticipate : true
  const word = value < 0 ? 'Anticipate' : 'Overshoot'
  const handle = 0.5 + Math.max(-DIAL_REACH, Math.min(DIAL_REACH, value)) / (2 * DIAL_REACH)

  function apply(next: number) {
    setDrag(next)
    if (next === 0) cancelAccent()
    else previewAccent(toAccent(next))
  }

  function release() {
    gesture.current = null
    endAccent()
    setDrag(null)
  }

  return (
    <div role="group" aria-label="Accent" className="tween-group">
      <ToolTip
        label="Overshoot and Anticipate"
        disabled={drag !== null}
        hint={
          target
            ? `Drag right to overshoot ${target.name} at frame ${target.frame}, left to anticipate. Shift goes further.`
            : 'Select a control, or a property in the timeline, with a move into or out of the playhead'
        }
      >
        <div
          role="slider"
          tabIndex={0}
          aria-label="Overshoot and Anticipate"
          aria-orientation="horizontal"
          aria-valuemin={-ACCENT_SHIFT_REACH}
          aria-valuemax={ACCENT_SHIFT_REACH}
          aria-valuenow={value}
          aria-valuetext={
            value ? `${word} ${accentPercent(value)} percent of the move` : 'No accent'
          }
          className="tween-dial"
          data-dragging={drag !== null || undefined}
          data-blocked={blocked ? '' : undefined}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            if (blocked) return notify(blocked)
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            const rect = event.currentTarget.getBoundingClientRect()
            gesture.current = { pointer: event.pointerId, x: event.clientX, rect }
            setDrag(0)
          }}
          onPointerMove={(event) => {
            const start = gesture.current
            if (!start || start.pointer !== event.pointerId) return
            let next = ((event.clientX - start.x) / start.rect.width) * 2 * DIAL_REACH
            const reach = event.shiftKey ? ACCENT_SHIFT_REACH : DIAL_REACH
            next = Math.max(-reach, Math.min(reach, next))
            // A side with no move to accent holds at the middle.
            if (!side(next)) next = 0
            const snap = DIAL_SNAPS.find((stop) => Math.abs(stop - next) <= 4)
            next = Math.round(snap ?? next)
            if (next !== value) apply(next)
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={() => gesture.current && release()}
          onKeyDown={(event) => {
            // 10% of the move, or 25% with Shift.
            const step = event.shiftKey ? 50 : 20
            const next = { ArrowLeft: -step, ArrowRight: step }[event.key]
            if (next === undefined) return
            event.preventDefault()
            if (blocked) return notify(blocked)
            if (!side(next))
              return notify(
                next > 0
                  ? 'No move into the playhead to overshoot'
                  : 'No move out of the playhead to anticipate',
              )
            previewAccent(toAccent(next))
            endAccent()
          }}
        >
          <span aria-hidden="true" className="tween-dial-ruler">
            {DIAL_TICKS.map((tick) => {
              const lit =
                drag !== null &&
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
            style={{ left: `calc(8px + (100% - 16px) * ${handle})` }}
          />
          {drag !== null && gesture.current && (
            <span
              aria-hidden="true"
              className="tween-dial-readout"
              style={{
                left: gesture.current.rect.left + 8 + (gesture.current.rect.width - 16) * handle,
                top: gesture.current.rect.bottom + 4,
              }}
            >
              {value ? `${word} ${accentPercent(value)}%` : '0%'}
            </span>
          )}
        </div>
      </ToolTip>
    </div>
  )
}

export function PoseTools() {
  const copy = useEditorState((s) => copyBlocked(s))
  const paste = useEditorState((s) => pasteBlocked(s))
  const mirror = useEditorState((s) => mirrorBlocked(s))
  const match = useEditorState((s) => matchBlocked(s))
  // Subscribed so the buttons follow the clipboard and busy state, which the checks read.
  useUi((s) => s.poseClipboard)
  useBusy()
  return (
    <div role="group" aria-label="Pose editing">
      <ToolButton label="Copy Pose" icon="copyPose" blocked={copy} onClick={() => copyPose()} />
      <ToolButton label="Paste Pose" icon="pastePose" blocked={paste} onClick={() => pastePose()} />
      <ToolButton
        label="Mirror"
        hint={mirror ? undefined : 'Keys the mirror image of the selection on the other side'}
        icon="mirrorPose"
        blocked={mirror}
        onClick={() => mirrorPose()}
      />
      <ToolButton
        label="Match World Transform"
        hint={match ? undefined : 'Moves the first selection onto the second'}
        icon="matchWorld"
        blocked={match}
        onClick={() => matchWorldTransform()}
      />
    </div>
  )
}

export function ParentTools() {
  useBusy()
  const parent = useEditorState((s) => parentBlocked(s))
  const release = useEditorState((s) => unparentBlocked(s))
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

export function CollisionTools() {
  useBusy()
  const ground = useEditorState((s) => groundBlocked(s))
  const wrap = useEditorState((s) => wrapBlocked(s))
  return (
    <div role="group" aria-label="Collisions">
      <ToolButton
        label="Collide with Ground"
        hint={
          ground
            ? undefined
            : 'Keeps the feet, hands or object above the ground. The keys stay as they are'
        }
        icon="collideGround"
        blocked={ground}
        onClick={() => collideWithGround()}
      />
      <ToolButton
        label="Wrap Around Object"
        hint={
          wrap
            ? undefined
            : 'Curls the fingers in until they touch the cube or sphere, and pushes out any inside it'
        }
        icon="wrapObject"
        blocked={wrap}
        onClick={() => wrapAroundObject()}
      />
    </div>
  )
}

export function ResetTools() {
  const resettable = useEditorState((s) => Boolean(resetTarget(s)))
  const busy = useBusy()
  const blocked = busy ?? (resettable ? undefined : NEEDS_JOINT)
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
  const canShow = useEditorState((s) => motionPathSources(s).length > 0)
  const mode = useUi((s) => s.motionPaths)
  const rigSetup = useUi((s) => Boolean(s.rigSetup))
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
