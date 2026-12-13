import { clipForRig, type Command } from './commands.ts'
import type { Character, Clip, JointTrack, Skeleton } from './document.ts'
import { componentProblem, rigProblem, type Rig } from './rig.ts'
import { skeletonProblem, type SkeletonEdit } from './skeleton.ts'

/**
 * Run a skeleton edit on a character as one undoable step. Keys follow their joints, and a
 * removed joint's keys go with it. Rig parts that lose a joint or no longer run down one
 * chain go, with their control keys; a rig that no longer holds together goes whole. Props
 * riding on a removed joint stop riding there. Rest edits keep keys as they are: a key holds
 * a joint's local transform, so it means the same pose after a rename and plays against the
 * new rest after a move.
 */
export function editSkeleton(
  id: string,
  label: string,
  edit: (skeleton: Skeleton) => SkeletonEdit,
): Command {
  return {
    label,
    apply(doc) {
      const index = doc.characters.findIndex((character) => character.id === id)
      const character = doc.characters[index]
      if (!character) throw new Error(`No character ${id}.`)
      const { skeleton, remap } = edit(character.skeleton)
      const problem = skeletonProblem(skeleton)
      if (problem) throw new Error(problem)
      if (remap.length !== character.skeleton.joints.length) {
        throw new Error('A skeleton edit has to say where every joint went.')
      }
      const rig = remapRig(character.rig, remap, skeleton)
      const updated: Character = { ...character, skeleton }
      if (rig) updated.rig = rig
      else delete updated.rig
      const characters = [...doc.characters]
      characters[index] = updated
      const clips = doc.clips.map((clip) =>
        clip.characterId === id
          ? clipForRig(remapClip(clip, remap, skeleton), rig)
          : remapRiders(clip, id, remap),
      )
      const changed = doc.clips.filter((clip, position) => clips[position] !== clip)
      return {
        doc: { ...doc, characters, clips },
        inverse: restore(label, character, changed),
      }
    },
  }
}

/** Put a character and some of its clips back as they were. */
function restore(label: string, character: Character, clips: readonly Clip[]): Command {
  return {
    label,
    apply(doc) {
      const index = doc.characters.findIndex((entry) => entry.id === character.id)
      const current = doc.characters[index]
      if (!current) throw new Error(`No character ${character.id}.`)
      const saved = new Map(clips.map((clip) => [clip.id, clip]))
      const replaced = doc.clips.filter((clip) => saved.has(clip.id))
      const characters = [...doc.characters]
      characters[index] = character
      return {
        doc: { ...doc, characters, clips: doc.clips.map((clip) => saved.get(clip.id) ?? clip) },
        inverse: restore(label, current, replaced),
      }
    },
  }
}

/** The rig on the edited skeleton: the parts that still hold together, or none. */
export function remapRig(
  rig: Rig | undefined,
  remap: readonly number[],
  skeleton: Skeleton,
): Rig | undefined {
  if (!rig) return undefined
  const components = rig.components.flatMap((component) => {
    const joints = component.joints.map((joint) => remap[joint] ?? -1)
    if (joints.some((joint) => joint < 0)) return []
    const moved = { ...component, joints }
    return componentProblem(skeleton, moved) ? [] : [moved]
  })
  if (components.length === 0) return undefined
  const next = { ...rig, components }
  return rigProblem(skeleton, next) ? undefined : next
}

function remapTracks(tracks: JointTrack[], remap: readonly number[]): JointTrack[] {
  if (tracks.every(({ joint }) => remap[joint] === joint)) return tracks
  return tracks.flatMap((track) => {
    const joint = remap[track.joint] ?? -1
    return joint < 0 ? [] : [{ ...track, joint }]
  })
}

function remapClip(clip: Clip, remap: readonly number[], skeleton: Skeleton): Clip {
  const tracks = remapTracks(clip.tracks, remap)
  const layers = clip.layers?.map((layer) => {
    const moved = remapTracks(layer.tracks, remap)
    return moved === layer.tracks ? layer : { ...layer, tracks: moved }
  })
  const tip = clip.limb ? (remap[clip.limb.tip] ?? -1) : -1
  const middle = skeleton.joints[tip]?.parent ?? -1
  const limbHolds = tip >= 0 && (skeleton.joints[middle]?.parent ?? -1) >= 0
  const limbSame = !clip.limb || (limbHolds && tip === clip.limb.tip)
  if (
    tracks === clip.tracks &&
    layers?.every((layer, i) => layer === clip.layers![i]) !== false &&
    limbSame
  )
    return clip
  const next: Clip = { ...clip, tracks }
  if (layers) next.layers = layers
  if (clip.limb) {
    if (limbHolds) next.limb = { ...clip.limb, tip }
    else delete next.limb
  }
  return next
}

/** A prop's clip, with its rides on the edited character's joints following them. */
function remapRiders(clip: Clip, characterId: string, remap: readonly number[]): Clip {
  if (!clip.parents?.some((span) => span.characterId === characterId)) return clip
  const parents = clip.parents.flatMap((span) => {
    if (span.characterId !== characterId) return [span]
    const joint = remap[span.joint] ?? -1
    if (joint < 0) return []
    return [joint === span.joint ? span : { ...span, joint }]
  })
  if (
    parents.every((span, i) => span === clip.parents![i]) &&
    parents.length === clip.parents.length
  )
    return clip
  const next = { ...clip }
  if (parents.length) next.parents = parents
  else delete next.parents
  return next
}
