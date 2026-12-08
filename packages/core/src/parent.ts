import { validPin } from './contact.ts'
import {
  isCamera,
  type Character,
  type Clip,
  type DilemmaDocument,
  type EffectorPin,
} from './document.ts'

/**
 * Whole frames in which a prop rides on a joint of another object. `offset` is the prop's root
 * in that joint's space, captured when the span is made, so the prop doesn't pop.
 *
 * Outside its spans the prop plays its own keys, with one rule: after a span ends, the prop
 * stays where it was dropped until its next own position or rotation key.
 */
export interface ParentSpan {
  id: string
  start: number
  end: number
  characterId: string
  joint: number
  offset: EffectorPin
}

/** Only a rigid object, one joint and not a camera, can ride on a joint. */
export function canParent(character: Pick<Character, 'skeleton' | 'source'>): boolean {
  return character.skeleton.joints.length === 1 && !isCamera(character)
}

/** The span holding the prop at `frame`, if any. */
export function parentSpanAt(clip: Pick<Clip, 'parents'> | undefined, frame: number) {
  return clip?.parents?.find((span) => frame >= span.start && frame <= span.end)
}

/**
 * Spans sit in start order on whole frames inside the clip without overlapping, each on a joint
 * of another object. An object either rides or carries, never both, so every prop solves after
 * what it rides on.
 */
export function validParenting(doc: Pick<DilemmaDocument, 'characters' | 'clips'>): boolean {
  const characters = new Map(doc.characters.map((character) => [character.id, character]))
  const riders = new Set<string>()
  const carriers = new Set<string>()
  for (const clip of doc.clips) {
    const spans = clip.parents
    if (!spans) continue
    const rider = characters.get(clip.characterId)
    if (!rider || !canParent(rider)) return false
    riders.add(clip.characterId)
    const ids = new Set<string>()
    let previous = -Infinity
    for (const { id, start, end, characterId, joint, offset } of spans) {
      const carrier = characters.get(characterId)
      if (
        !id ||
        ids.has(id) ||
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start <= previous ||
        start < clip.start ||
        end < start ||
        end > clip.end ||
        !carrier ||
        characterId === clip.characterId ||
        !Number.isInteger(joint) ||
        !carrier.skeleton.joints[joint] ||
        !validPin(offset)
      )
        return false
      ids.add(id)
      carriers.add(characterId)
      previous = end
    }
  }
  return ![...riders].some((id) => carriers.has(id))
}
