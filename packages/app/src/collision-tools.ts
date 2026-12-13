import {
  colliderShape,
  collidesWhole,
  collisionParts,
  findCharacter,
  sceneClip,
  setCollision,
  setCollisionWeightKey,
  type Character,
  type Clip,
  type Collision,
  type Command,
  type EditorState,
  type JointRef,
  type RigComponent,
} from '@dilemma/core'
import { blankClip } from './animation.ts'
import { editor } from './editor.ts'
import { busyReason, useUi } from './ui-store.ts'

/**
 * Collide with Ground and Wrap Around Object. Each adds a collision to the picked object's
 * take, or adds parts to the one it already has with that target, as one undo step.
 */

const NEEDS_GROUND_PICK = 'Select a foot, a hand, a chain or a cube or sphere'
const NEEDS_WRAP_PICK = 'Select a hand or fingers, then the cube or sphere to wrap around'

/** The finger thickness Wrap starts with, against the length of the chain's joints. */
const FINGER_THICKNESS = 0.22

/** The rig component a joint pick belongs to, limbs before chains. */
function pickedComponent(character: Character, ref: JointRef): RigComponent | undefined {
  const parts = new Set(collisionParts(character.rig))
  const components = character.rig?.components.filter(({ id }) => parts.has(id)) ?? []
  const named = ref.control?.split('/')[0]
  return (
    components.find(({ id }) => id === named) ??
    components.find(({ joints }) => joints.includes(ref.joint))
  )
}

/** The chains that hang below a limb's hand or foot: its fingers or toes. */
function chainsBelow(character: Character, limb: RigComponent): RigComponent[] {
  const tip = limb.joints.at(-1)!
  const joints = character.skeleton.joints
  const under = (joint: number) => {
    for (let at = joints[joint]?.parent ?? -1; at >= 0; at = joints[at]?.parent ?? -1)
      if (at === tip) return true
    return false
  }
  return (character.rig?.components ?? []).filter(
    ({ type, joints: chain }) => type === 'chain' && under(chain[0]!),
  )
}

interface GroundTarget {
  character: Character
  clip: Clip | undefined
  parts: string[]
}

function groundTarget(state: EditorState): GroundTarget | undefined {
  const ids = [
    ...new Set([
      ...state.selection.joints.map(({ characterId }) => characterId),
      ...state.selection.objects,
    ]),
  ]
  if (ids.length !== 1) return undefined
  const character = findCharacter(state.doc, ids[0]!)
  if (!character) return undefined
  const clip = sceneClip(state, character.id)
  if (collidesWhole(character)) return { character, clip, parts: [] }
  if (!character.rig?.confirmed) return undefined
  const parts = new Set<string>()
  const picks = state.selection.joints
  for (const ref of picks) {
    const component = pickedComponent(character, ref)
    if (!component) continue
    parts.add(component.id)
    // A foot brings its toes along, so the whole foot stays on the ground.
    if (component.type === 'limb' && component.end === 'foot')
      for (const chain of chainsBelow(character, component)) parts.add(chain.id)
  }
  // The hips or a whole character: every foot and its toes.
  if (!parts.size) {
    for (const limb of character.rig.components) {
      if (limb.type !== 'limb' || limb.end !== 'foot') continue
      parts.add(limb.id)
      for (const chain of chainsBelow(character, limb)) parts.add(chain.id)
    }
  }
  if (!parts.size) return undefined
  return { character, clip, parts: [...parts] }
}

function groundCollision(clip: Clip | undefined, parts: readonly string[]) {
  return clip?.collisions?.find(
    (entry) =>
      entry.target.kind === 'ground' && (entry.parts.length === 0) === (parts.length === 0),
  )
}

export function groundBlocked(state: EditorState): string | undefined {
  const busy = busyReason(useUi.getState())
  if (busy) return busy
  const target = groundTarget(state)
  if (!target) return NEEDS_GROUND_PICK
  const existing = groundCollision(target.clip, target.parts)
  if (existing && target.parts.every((part) => existing.parts.includes(part)))
    return 'This already collides with the ground'
  return undefined
}

/** Keep the picked feet, hands or chains, or the picked cube or sphere, above the ground. */
export function collideWithGround(state = editor.getState()): void {
  const target = groundTarget(state)
  if (!target || groundBlocked(state)) return
  const { character, parts } = target
  const clip = target.clip ?? blankClip(character.id)
  const existing = groundCollision(target.clip, parts)
  const collision: Collision = existing
    ? { ...existing, parts: [...new Set([...existing.parts, ...parts])] }
    : {
        id: crypto.randomUUID(),
        parts,
        target: { kind: 'ground', height: 0 },
        mode: 'push',
        thickness: 0,
      }
  run(setCollision(target.clip ? clip.id : clip, collision.id, collision), character.id)
}

interface WrapTarget {
  character: Character
  object: Character
  clip: Clip | undefined
  parts: string[]
}

/** The rigged character's pick and the cube or sphere, in either order. */
function wrapTarget(state: EditorState): WrapTarget | undefined {
  const refs = state.selection.joints
  const objectRef = refs.find(({ characterId }) => {
    const entry = findCharacter(state.doc, characterId)
    return entry && colliderShape(entry)
  })
  const object = objectRef && findCharacter(state.doc, objectRef.characterId)
  const picks = refs.filter(({ characterId }) => characterId !== objectRef?.characterId)
  const ids = new Set(picks.map(({ characterId }) => characterId))
  if (!object || ids.size !== 1) return undefined
  const character = findCharacter(state.doc, picks[0]!.characterId)
  if (!character?.rig?.confirmed) return undefined
  const parts = new Set<string>()
  for (const ref of picks) {
    const component = pickedComponent(character, ref)
    if (!component) continue
    // A hand wraps with all its fingers. A chain wraps on its own.
    if (component.type === 'limb')
      for (const chain of chainsBelow(character, component)) parts.add(chain.id)
    else parts.add(component.id)
  }
  if (!parts.size) return undefined
  return { character, object, clip: sceneClip(state, character.id), parts: [...parts] }
}

function wrapCollision(clip: Clip | undefined, object: string) {
  return clip?.collisions?.find(
    (entry) => entry.target.kind === 'object' && entry.target.id === object,
  )
}

export function wrapBlocked(state: EditorState): string | undefined {
  const busy = busyReason(useUi.getState())
  if (busy) return busy
  const target = wrapTarget(state)
  if (!target) return NEEDS_WRAP_PICK
  const existing = wrapCollision(target.clip, target.object.id)
  if (existing?.mode === 'wrap' && target.parts.every((part) => existing.parts.includes(part)))
    return 'These fingers already wrap around it'
  return undefined
}

/**
 * Curl the picked fingers around the cube or sphere until each touches it, and push out any
 * that start inside it. The fingers keep their keys; the wrap is applied on top of them.
 */
export function wrapAroundObject(state = editor.getState()): void {
  const target = wrapTarget(state)
  if (!target || wrapBlocked(state)) return
  const { character, object, parts } = target
  const clip = target.clip ?? blankClip(character.id)
  const existing = wrapCollision(target.clip, object.id)
  const collision: Collision = existing
    ? { ...existing, mode: 'wrap', parts: [...new Set([...existing.parts, ...parts])] }
    : {
        id: crypto.randomUUID(),
        parts,
        target: { kind: 'object', id: object.id },
        mode: 'wrap',
        thickness: fingerThickness(character, parts),
      }
  run(setCollision(target.clip ? clip.id : clip, collision.id, collision), character.id)
}

/** About the half thickness of a finger: a share of its joints' average length, to the mm. */
export function fingerThickness(character: Character, parts: readonly string[]): number {
  const lengths = (character.rig?.components ?? [])
    .filter(({ id }) => parts.includes(id))
    .flatMap(({ joints }) => joints.slice(1))
    .map((joint) => Math.hypot(...character.skeleton.joints[joint]!.rest.translation))
    .filter((length) => length > 0)
  if (!lengths.length) return 0.008
  const average = lengths.reduce((sum, length) => sum + length, 0) / lengths.length
  return Math.round(Math.min(0.03, Math.max(0.002, average * FINGER_THICKNESS)) * 1000) / 1000
}

/** Change a collision's mode, thickness or ground height. */
export function editCollision(clipId: string, collision: Collision): void {
  run(setCollision(clipId, collision.id, collision))
}

export function removeCollision(clipId: string, id: string): void {
  run(setCollision(clipId, id))
}

/** Key how much of a collision applies at the playhead. */
export function keyCollisionWeight(clipId: string, id: string, weight: number): void {
  run(setCollisionWeightKey(clipId, id, editor.getState().playhead.frame, weight))
}

function run(command: Command, expand?: string): void {
  const ui = useUi.getState()
  if (busyReason(ui)) return
  ui.setPlaying(false)
  try {
    editor.run(command)
    if (expand) ui.setTimelineObjectExpanded(expand, true)
  } catch (error) {
    ui.setError(error instanceof Error ? error.message : String(error))
  }
}
