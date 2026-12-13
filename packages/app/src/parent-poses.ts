import {
  colliderShape,
  findCharacter,
  sceneClip,
  type Character,
  type Clip,
  type EditorState,
} from '@dilemma/core'
import {
  collide,
  compileClip,
  compileCollisions,
  compileSkeleton,
  createPose,
  placeOnParent,
  solvePose,
  type CompiledClip,
  type CompiledSkeleton,
  type Collider,
  type ColliderPose,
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
        clip: clip ? compileClip(clip, skeleton) : null,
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

/**
 * Collision targets solved off the viewport, as it places them: a cube or a sphere at a frame,
 * riding on its parent where it does. The returned collider is reused by the next call for it.
 */
export function colliderPoses(state: Pick<EditorState, 'doc' | 'sceneClips'>): ColliderPose {
  const parents = parentPoses(state)
  const solvers = new Map<
    string,
    { skeleton: CompiledSkeleton; clip: CompiledClip | null; collider: Collider; frame: number }
  >()
  return (id, frame) => {
    let solver = solvers.get(id)
    if (!solver) {
      const character = findCharacter(state.doc, id)
      const shape = character && colliderShape(character)
      if (!character || !shape) return null
      const skeleton = compileSkeleton(character.skeleton, character.rig)
      const clip = sceneClip(state, id)
      solver = {
        skeleton,
        clip: clip ? compileClip(clip, skeleton) : null,
        collider: { shape, pose: createPose(skeleton) },
        frame: NaN,
      }
      solvers.set(id, solver)
    }
    if (solver.frame !== frame) {
      const { skeleton, clip, collider } = solver
      solvePose(skeleton, clip, frame, collider.pose)
      placeOnParent(skeleton, clip, frame, collider.pose, parents)
      solver.frame = frame
    }
    return solver.collider
  }
}

/**
 * A function that applies a clip's collisions to a pose solved and placed at a frame, as the
 * viewport does, or null when the clip has none. Compiled once, it is reused for every frame.
 */
export function sceneCollisions(
  state: Pick<EditorState, 'doc' | 'sceneClips'>,
  character: Character,
  clip: Clip | undefined,
  skeleton: CompiledSkeleton,
): ((frame: number, pose: Pose) => void) | null {
  const collisions = compileCollisions(clip, character, skeleton)
  if (!collisions.length) return null
  const colliders = colliderPoses(state)
  return (frame, pose) => {
    collide(skeleton, collisions, frame, pose, colliders)
  }
}
