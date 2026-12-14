import { isCamera, type Character, type Clip, type EditorState } from '@dilemma/core'
import {
  compileClip,
  compileCollisions,
  compileSkeleton,
  createPose,
  placeOnParent,
  solvePose,
  type CompiledClip,
  type CompiledSkeleton,
  type Pose,
  WORLD_STRIDE,
} from '@dilemma/solve'
import type { OnionSkin } from '@dilemma/view'
import { keyframeInDirection } from './components/timeline-tracks.ts'
import { colliderPoses, parentPoses, sceneCollisions } from './parent-poses.ts'
import { beginRange, solveRangeAsync } from './solve-client.ts'
import { useUi, type OnionSkinSettings } from './ui-store.ts'

/** Past this many solved frames for one clip, its cache starts over. */
const CACHED_FRAMES = 120

interface Solver {
  skeleton: CompiledSkeleton
  clip: CompiledClip
  pose: Pose
  frames: Map<number, Float64Array>
  /** The scene a prop's ghosts were solved in, since they move with what it rides on. */
  scene: Pick<EditorState, 'doc' | 'sceneClips'> | null
  /** Applies the clip's collisions, or null when it has none. */
  collisions: ((frame: number, pose: Pose) => void) | null
}

const NO_TAKES: EditorState['sceneClips'] = new Map()

/** Solved world poses by clip, character and frame. An edit makes a new clip, which misses. */
const solvers = new WeakMap<Clip, WeakMap<Character, Solver>>()

export function toggleOnionSkin(): void {
  const { onionSkin, setOnionSkin } = useUi.getState()
  setOnionSkin({ shown: !onionSkin.shown })
}

/** The frames to ghost on either side of `frame`, nearest first, inside the clip. */
export function onionFrames(
  clip: Clip,
  character: Character,
  frame: number,
  { count, at }: Pick<OnionSkinSettings, 'count' | 'at'>,
): { past: number[]; future: number[] } {
  const side = (direction: -1 | 1) => {
    const frames: number[] = []
    let from = frame
    for (let step = 1; step <= count; step++) {
      const next =
        at === 'keys'
          ? keyframeInDirection(clip, from, direction, [], character)
          : frame + step * direction
      if (next === undefined || next < clip.start || next > clip.end) break
      frames.push(next)
      from = next
    }
    return frames
  }
  return { past: side(-1), future: side(1) }
}

/** The ghosts of the object being animated, around the playhead. */
export function onionSkins(
  {
    doc,
    playhead,
    sceneClips = NO_TAKES,
  }: Pick<EditorState, 'doc' | 'playhead'> & Partial<Pick<EditorState, 'sceneClips'>>,
  settings: OnionSkinSettings,
): OnionSkin[] {
  const clip = doc.clips.find(({ id }) => id === playhead.clipId)
  const character = clip && doc.characters.find(({ id }) => id === clip.characterId)
  if (!clip || !character || character.hidden || isCamera(character)) return []
  const { past, future } = onionFrames(clip, character, playhead.frame, settings)
  const ghost = (side: OnionSkin['side']) => (frame: number, index: number) => ({
    characterId: character.id,
    world: solved(clip, character, frame, { doc, sceneClips }),
    side,
    distance: index + 1,
  })
  return [...past.map(ghost('past')), ...future.map(ghost('future'))]
}

/** The solver for a clip and character, with its cache dropped when the scene it rode in changed. */
function solverFor(
  clip: Clip,
  character: Character,
  scene: Pick<EditorState, 'doc' | 'sceneClips'>,
): Solver {
  let byCharacter = solvers.get(clip)
  if (!byCharacter) solvers.set(clip, (byCharacter = new WeakMap()))
  let solver = byCharacter.get(character)
  if (!solver) {
    const skeleton = compileSkeleton(character.skeleton, character.rig)
    solver = {
      skeleton,
      clip: compileClip(clip, skeleton),
      pose: createPose(skeleton),
      frames: new Map(),
      scene: null,
      collisions: null,
    }
    byCharacter.set(character, solver)
  }
  // Picking another take changes what the prop rides on without changing the document.
  if (
    (solver.clip.parents || clip.collisions?.length) &&
    (solver.scene?.doc !== scene.doc || solver.scene.sceneClips !== scene.sceneClips)
  ) {
    solver.frames.clear()
    solver.scene = scene
    solver.collisions = sceneCollisions(scene, character, clip, solver.skeleton)
  }
  return solver
}

function remember(solver: Solver, frame: number, world: Float64Array): void {
  if (solver.frames.size >= CACHED_FRAMES) solver.frames.clear()
  solver.frames.set(frame, world)
}

function solved(
  clip: Clip,
  character: Character,
  frame: number,
  scene: Pick<EditorState, 'doc' | 'sceneClips'>,
): Float64Array {
  const solver = solverFor(clip, character, scene)
  let world = solver.frames.get(frame)
  if (!world) {
    solvePose(solver.skeleton, solver.clip, frame, solver.pose)
    if (solver.scene)
      placeOnParent(solver.skeleton, solver.clip, frame, solver.pose, parentPoses(solver.scene))
    solver.collisions?.(frame, solver.pose)
    world = solver.pose.world.slice()
    remember(solver, frame, world)
  }
  return world
}

/**
 * `onionSkins` with the frames that are not cached yet solved in the worker, in one range.
 * Null when a newer request took over.
 */
export async function onionSkinsAsync(
  {
    doc,
    playhead,
    sceneClips = NO_TAKES,
  }: Pick<EditorState, 'doc' | 'playhead'> & Partial<Pick<EditorState, 'sceneClips'>>,
  settings: OnionSkinSettings,
): Promise<OnionSkin[] | null> {
  const generation = beginRange('onion-skins')
  const clip = doc.clips.find(({ id }) => id === playhead.clipId)
  const character = clip && doc.characters.find(({ id }) => id === clip.characterId)
  if (!clip || !character || character.hidden || isCamera(character)) return []
  const scene = { doc, sceneClips }
  const { past, future } = onionFrames(clip, character, playhead.frame, settings)
  const solver = solverFor(clip, character, scene)
  const missing = [...new Set([...past, ...future])].filter((frame) => !solver.frames.has(frame))
  if (missing.length) {
    const { skeleton } = solver
    const collisions = compileCollisions(clip, character, skeleton)
    const out = await solveRangeAsync('onion-skins', generation, {
      request: {
        skeleton,
        clip: solver.clip,
        frames: Float64Array.from(missing),
        joints: Int32Array.from({ length: skeleton.count }, (_, i) => i),
        matrices: true,
        collisions,
      },
      parentPose: solver.scene ? parentPoses(scene) : undefined,
      objects: collisions.length ? colliderPoses(scene) : undefined,
    })
    if (!out) return null
    const width = skeleton.count * WORLD_STRIDE
    missing.forEach((frame, i) => remember(solver, frame, out.slice(i * width, (i + 1) * width)))
  }
  const ghost = (side: OnionSkin['side']) => (frame: number, index: number) => ({
    characterId: character.id,
    world: solver.frames.get(frame) ?? solved(clip, character, frame, scene),
    side,
    distance: index + 1,
  })
  return [...past.map(ghost('past')), ...future.map(ghost('future'))]
}
