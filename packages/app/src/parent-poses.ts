import { findCharacter, sceneClip, type EditorState } from '@dilemma/core'
import {
  compileClip,
  compileSkeleton,
  createPose,
  solvePose,
  type CompiledClip,
  type CompiledSkeleton,
  type ParentPose,
  type Pose,
} from '@dilemma/solve'

/**
 * Parents solved off the viewport, as it solves them: each object's take in the scene, solved
 * at the frames a prop asks for. The returned pose is reused by the next call for that object.
 */
export function parentPoses(state: Pick<EditorState, 'doc' | 'sceneClips'>): ParentPose {
  const solvers = new Map<
    string,
    { skeleton: CompiledSkeleton; clip: CompiledClip | null; pose: Pose; frame: number }
  >()
  return (id, frame) => {
    let solver = solvers.get(id)
    if (!solver) {
      const character = findCharacter(state.doc, id)
      if (!character) return null
      const skeleton = compileSkeleton(character.skeleton, character.rig)
      const clip = sceneClip(state, id)
      solver = {
        skeleton,
        clip: clip ? compileClip(clip, skeleton.count) : null,
        pose: createPose(skeleton),
        frame: NaN,
      }
      solvers.set(id, solver)
    }
    if (solver.frame !== frame) {
      solvePose(solver.skeleton, solver.clip, frame, solver.pose)
      solver.frame = frame
    }
    return solver.pose
  }
}
