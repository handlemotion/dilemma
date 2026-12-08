import {
  addParentSpan,
  canParent,
  findCharacter,
  groupCommands,
  parentSpanAt,
  removeParentSpan,
  sceneClip,
  setParentSpan,
  type Command,
  type EditorState,
  type ParentSpan,
  type Quat,
  type Vec3,
} from '@dilemma/core'
import { parentOffset } from '@dilemma/solve'
import { blankClip } from './animation.ts'
import { editor } from './editor.ts'
import { solveShown } from './pose-tools.ts'
import { busyReason, useUi } from './ui-store.ts'

const NEEDS_PAIR = 'Select a prop, then the joint to parent it to'

/** The prop picked first and the joint of another object picked second. */
function parentTarget(state: EditorState) {
  const [first, second] = state.selection.joints
  const prop = first && findCharacter(state.doc, first.characterId)
  const carrier = second && findCharacter(state.doc, second.characterId)
  if (state.selection.joints.length !== 2 || !prop || !carrier || !canParent(prop)) return
  if (carrier.id === prop.id) return
  return {
    prop,
    carrier,
    joint: second,
    clip: sceneClip(state, prop.id),
    frame: state.playhead.frame,
  }
}

export function parentBlocked(state: EditorState): string | undefined {
  const busy = busyReason(useUi.getState())
  if (busy) return busy
  const target = parentTarget(state)
  if (!target) return NEEDS_PAIR
  const active = parentSpanAt(target.clip, target.frame)
  if (active?.characterId === target.carrier.id && active.joint === target.joint.joint)
    return 'The prop already rides on this joint here'
  if (
    state.doc.clips.some(({ characterId, parents }) => characterId === target.carrier.id && parents)
  )
    return 'Pick a joint on an object that rides on nothing'
  return undefined
}

/**
 * Parent the prop to the joint from the playhead on, keeping it where it is drawn. While it
 * rides on another joint, this is a handoff: the old span ends the frame before and the new
 * one carries it for the rest of the old span.
 */
export function parentToJoint(state = editor.getState()): void {
  const target = parentTarget(state)
  if (!target || parentBlocked(state)) return
  const { prop, carrier, joint, frame } = target
  const clip = target.clip ?? blankClip(prop.id)
  const shownProp = solveShown(prop, target.clip, frame).pose
  const shownCarrier = solveShown(carrier, sceneClip(state, carrier.id), frame).pose
  const offset = new Float64Array(7)
  parentOffset(shownCarrier.world, joint.joint, shownProp.local, offset)
  const active = parentSpanAt(clip, frame)
  const next = clip.parents?.find(({ start }) => start > frame)
  const span: ParentSpan = {
    id: active?.start === frame ? active.id : crypto.randomUUID(),
    start: frame,
    end: active ? active.end : next ? next.start - 1 : clip.end,
    characterId: carrier.id,
    joint: joint.joint,
    offset: {
      position: [offset[0]!, offset[1]!, offset[2]!] as Vec3,
      rotation: [offset[3]!, offset[4]!, offset[5]!, offset[6]!] as Quat,
    },
  }
  const label = active ? 'Hand off prop' : 'Parent to joint'
  run(
    !active
      ? addParentSpan(target.clip ? clip.id : clip, span)
      : active.start === frame
        ? setParentSpan(clip.id, span, label)
        : groupCommands(label, [
            setParentSpan(clip.id, { ...active, end: frame - 1 }, label),
            addParentSpan(clip.id, span),
          ]),
    prop.id,
  )
}

/** The picked prop with the span it rides in at the playhead. */
function unparentTarget(state: EditorState) {
  const picked = [
    ...state.selection.joints.map(({ characterId }) => characterId),
    ...state.selection.objects,
  ]
  for (const id of new Set(picked)) {
    const clip = sceneClip(state, id)
    const span = parentSpanAt(clip, state.playhead.frame)
    if (clip && span) return { clip, span, frame: state.playhead.frame }
  }
  return undefined
}

export function unparentBlocked(state: EditorState): string | undefined {
  const busy = busyReason(useUi.getState())
  if (busy) return busy
  const target = unparentTarget(state)
  if (!target) return 'Select a prop that rides on a joint at the playhead'
  if (target.span.end === target.frame) return 'The prop already lets go at this frame'
  return undefined
}

/**
 * The prop lets go at the playhead and stays where it is until its next own key. At the first
 * frame of its span, it never rides in that span at all.
 */
export function unparent(state = editor.getState()): void {
  const target = unparentTarget(state)
  if (!target || unparentBlocked(state)) return
  const { clip, span, frame } = target
  run(
    span.start === frame
      ? removeParentSpan(clip.id, span.id)
      : setParentSpan(clip.id, { ...span, end: frame }, 'Unparent'),
  )
}

function run(command: Command, expand?: string): void {
  const ui = useUi.getState()
  ui.setPlaying(false)
  try {
    editor.run(command)
    if (expand) ui.setTimelineObjectExpanded(expand, true)
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
  }
}
