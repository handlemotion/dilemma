import {
  evaluatedTracks,
  findCharacter,
  isBuiltinControl,
  keyFrames,
  selectedControl,
  type EditorState,
} from '@dilemma/core'
import { compileClip, compileSkeleton, createPose, solvePose, WORLD_STRIDE } from '@dilemma/solve'
import type { MotionTrailData } from '@dilemma/view'
import { activeShot, viewTiming } from './sequence.ts'
import { resolveWorkArea, useUi } from './ui-store.ts'

export function motionTrailTarget({ doc, playhead, selection }: EditorState) {
  const joint = selection.joints.length === 1 ? selection.joints[0] : undefined
  const clip = doc.clips.find(({ id }) => id === playhead.clipId)
  if (!joint || !clip || clip.characterId !== joint.characterId) return undefined
  const character = findCharacter(doc, joint.characterId)
  if (character) return { character, clip, joint }
}

export function sampleMotionTrail(
  state: EditorState,
  workArea: ReturnType<typeof useUi.getState>['workArea'],
): MotionTrailData | null {
  const target = motionTrailTarget(state)
  if (!target) return null
  const { character, clip, joint } = target
  const timing = viewTiming(state.doc, activeShot(state.doc))
  const { start, end } = resolveWorkArea(timing, workArea ?? state.doc.workArea)
  const control = selectedControl(character.skeleton, character.rig, joint)
  const tracks = evaluatedTracks(clip).filter((track) => track.joint === joint.joint)
  const keys = new Set<number>()
  for (const channel of [
    ...tracks.flatMap((track) => [track.translations, track.rotations, track.scales]),
    control && isBuiltinControl(control) ? clip.controls?.[control] : undefined,
    clip.limb?.tip === joint.joint ? clip.limb.targets : undefined,
  ]) {
    for (const frame of keyFrames(channel)) {
      if (frame >= start && frame <= end) keys.add(frame)
    }
  }

  // Bound solver work for long clips while retaining the endpoints and sampled keys.
  const sortedKeys = [...keys].toSorted((a, b) => a - b)
  const keyStep = Math.max(1, Math.ceil(sortedKeys.length / 120))
  const marked = new Set(
    sortedKeys.filter((_, index) => index % keyStep === 0 || index === sortedKeys.length - 1),
  )
  const samples = new Set([end, ...marked])
  const step = Math.max(1, Math.ceil((end - start) / 240))
  for (let frame = start; frame < end; frame += step) samples.add(frame)

  const skeleton = compileSkeleton(character.skeleton, character.rig)
  const compiled = compileClip(clip, skeleton.count)
  const pose = createPose(skeleton)
  const points = new Float32Array(samples.size * 3)
  const keyPoints = new Float32Array(marked.size * 3)
  const worldOffset = joint.joint * WORLD_STRIDE + 12
  let offset = 0
  let keyOffset = 0
  for (const frame of [...samples].toSorted((a, b) => a - b)) {
    solvePose(skeleton, compiled, frame, pose)
    const point = pose.world.subarray(worldOffset, worldOffset + 3)
    points.set(point, offset)
    offset += 3
    if (marked.has(frame)) {
      keyPoints.set(point, keyOffset)
      keyOffset += 3
    }
  }
  return { joint, start, end, points, keyPoints }
}
