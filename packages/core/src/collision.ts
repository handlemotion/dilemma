import { curveValue, validCurve } from './curves.ts'
import {
  primitiveShape,
  type Character,
  type Clip,
  type CurveKey,
  type DilemmaDocument,
} from './document.ts'
import type { Rig } from './rig.ts'

/**
 * A collision keeps parts of an object out of a surface, the ground or another object, and can
 * curl them in until they touch it, as fingers wrap around a prop. It is a layer on top of the
 * keys: the solve applies it after the pose, so the keys stay as they were set, and its weight
 * lets the parts clip where the shot needs them to.
 *
 * - On a rigged character, `parts` names rig components. A limb keeps its hand or foot out of
 *   the surface, moving the IK target and tilting the hand or foot. A chain, such as a finger,
 *   turns joint by joint, root first, so each segment ends up touching the surface or clear of it.
 * - On a rigid object, a cube or a sphere, `parts` is empty and the whole object stays above the
 *   ground.
 */
export interface Collision {
  id: string
  /** Rig component ids. Empty on a rigid object, where the object itself collides. */
  parts: string[]
  target: CollisionTarget
  /** `push` only keeps the parts out. `wrap` also curls chains in until they touch. */
  mode: CollisionMode
  /** Meters kept between the joints and the surface: the half thickness of a finger or a sole. */
  thickness: number
  /** How much of the collision applies, from 0 to 1. Absent means 1. Key 0 to let parts clip. */
  weight?: CurveKey[]
}

/** The ground is a level plane at a height in meters. An object collides by its shape. */
export type CollisionTarget = { kind: 'ground'; height: number } | { kind: 'object'; id: string }

export const COLLISION_MODES = ['push', 'wrap'] as const
export type CollisionMode = (typeof COLLISION_MODES)[number]

/** The thickest a part can be, well past a sole or a palm. */
export const MAX_COLLISION_THICKNESS = 1

/** The shapes a collision target can have. Primitive cubes are boxes, spheres are spheres. */
export type ColliderShape = 'box' | 'sphere'

/** The shape an object collides with, or undefined when it can't be a collision target. */
export function colliderShape(character: Pick<Character, 'source' | 'skeleton'>) {
  if (character.skeleton.joints.length !== 1) return undefined
  const shape = primitiveShape(character.source.uri)
  return shape === 'cube' ? 'box' : shape === 'sphere' ? 'sphere' : undefined
}

/** Whether a character's collisions can name no parts: a rigid object that isn't a camera. */
export function collidesWhole(character: Pick<Character, 'source' | 'skeleton'>): boolean {
  return colliderShape(character) !== undefined
}

/** The rig components a collision part can name: limbs and chains. */
export function collisionParts(rig: Rig | undefined): string[] {
  if (!rig?.confirmed) return []
  return rig.components
    .filter(({ type }) => type === 'limb' || type === 'chain')
    .map(({ id }) => id)
}

/** How much of a collision applies at `frame`: 1 until its weight has keys. */
export function collisionWeightAt(collision: Pick<Collision, 'weight'>, frame: number): number {
  const weight = curveValue(collision.weight ?? [], frame) ?? 1
  return Math.min(1, Math.max(0, weight))
}

/**
 * Collisions are valid when each has a unique id, names parts the rig has (or none on a rigid
 * object), a finite thickness and weight keys inside the clip, and a ground or an object other
 * than its own that has a shape.
 */
export function validCollisions(
  clip: Pick<Clip, 'start' | 'end' | 'collisions'>,
  character: Pick<Character, 'id' | 'rig' | 'source' | 'skeleton'>,
  characters: DilemmaDocument['characters'],
): boolean {
  const ids = new Set<string>()
  const parts = new Set(collisionParts(character.rig))
  for (const collision of clip.collisions ?? []) {
    const { id, target, mode, thickness, weight } = collision
    if (typeof id !== 'string' || !id || ids.has(id)) return false
    ids.add(id)
    if (!Array.isArray(collision.parts)) return false
    // A rigid object collides whole, and only with the ground.
    if (
      collision.parts.length === 0
        ? !collidesWhole(character) || target?.kind !== 'ground'
        : !character.rig?.confirmed
    )
      return false
    if (
      new Set(collision.parts).size !== collision.parts.length ||
      collision.parts.some((part) => !parts.has(part))
    )
      return false
    if (!COLLISION_MODES.includes(mode)) return false
    if (
      typeof thickness !== 'number' ||
      !Number.isFinite(thickness) ||
      thickness < 0 ||
      thickness > MAX_COLLISION_THICKNESS
    )
      return false
    if (
      weight !== undefined &&
      !(
        validCurve(weight, clip.start, clip.end) &&
        weight.length > 0 &&
        weight.every(({ value }) => value >= 0 && value <= 1)
      )
    )
      return false
    if (!target || typeof target !== 'object') return false
    if (target.kind === 'ground') {
      if (typeof target.height !== 'number' || !Number.isFinite(target.height)) return false
    } else if (target.kind === 'object') {
      const other = characters.find((entry) => entry.id === target.id)
      if (!other || other.id === character.id || !colliderShape(other)) return false
    } else return false
  }
  return true
}
