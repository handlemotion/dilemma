import type { Character, Clip, Rig } from '@dilemma/core'
import {
  compileClip,
  compileSkeleton,
  createPose,
  type CompiledClip,
  type CompiledSkeleton,
  type Pose,
} from '@dilemma/solve'

/**
 * Compiled skeletons, clips and scratch poses, kept per document object so repeated solves of an
 * unchanged character or clip do not compile again. A command gives an edited part a new object,
 * which starts a new entry.
 */

const NO_RIG = {}
const skeletons = new WeakMap<
  object,
  WeakMap<object, { skeleton: CompiledSkeleton; pose?: Pose }>
>()
const clips = new WeakMap<Clip, { layout: unknown; compiled: CompiledClip }>()

function entry(character: Pick<Character, 'skeleton'> & { rig?: Rig }) {
  let byRig = skeletons.get(character.skeleton)
  if (!byRig) skeletons.set(character.skeleton, (byRig = new WeakMap()))
  const key = character.rig ?? NO_RIG
  let cached = byRig.get(key)
  if (!cached)
    byRig.set(key, (cached = { skeleton: compileSkeleton(character.skeleton, character.rig) }))
  return cached
}

export function cachedSkeleton(character: Pick<Character, 'skeleton'> & { rig?: Rig }) {
  return entry(character).skeleton
}

/** A pose shared by every caller of this skeleton, for solves whose result is read before the next. */
export function cachedPose(character: Pick<Character, 'skeleton'> & { rig?: Rig }): Pose {
  const cached = entry(character)
  return (cached.pose ??= createPose(cached.skeleton))
}

export function cachedClip(clip: Clip, skeleton: CompiledSkeleton): CompiledClip {
  let cached = clips.get(clip)
  if (cached?.layout !== skeleton.controlIds) {
    cached = { layout: skeleton.controlIds, compiled: compileClip(clip, skeleton) }
    clips.set(clip, cached)
  }
  return cached.compiled
}
