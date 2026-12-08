import type { Clip, EffectorPin } from './document.ts'
import { handEffector, rigEffectors, type Effector, type Rig } from './rig.ts'

export interface Contact {
  id: string
  effector: Effector
  start: number
  end: number
  /** World-space foot pose or a grip pose in the prop's local space. */
  anchor: EffectorPin
  /** Rigid transform of the contact prop in world space. */
  prop?: EffectorPin
  /** Whole frames the hold takes to settle before `start`. Absent means CONTACT_TRANSITION_FRAMES. */
  blendIn?: number
  /** Whole frames the hold takes to let go after `end`. Absent means CONTACT_TRANSITION_FRAMES. */
  blendOut?: number
}

export const CONTACT_TRANSITION_FRAMES = 4
export const MAX_CONTACT_BLEND = 24

function validBlend(frames: number | undefined): boolean {
  return (
    frames === undefined || (Number.isInteger(frames) && frames >= 0 && frames <= MAX_CONTACT_BLEND)
  )
}

export function validPin(pin: EffectorPin): boolean {
  return (
    Array.isArray(pin.position) &&
    pin.position.length === 3 &&
    Array.isArray(pin.rotation) &&
    pin.rotation.length === 4 &&
    pin.position.every(Number.isFinite) &&
    pin.rotation.every(Number.isFinite) &&
    Math.abs(Math.hypot(...pin.rotation) - 1) < 1e-4
  )
}

/** Contacts are valid for a rig when each holds one of its limbs, a hand gripping a prop or a foot planting. */
export function validContacts(
  clip: Pick<Clip, 'start' | 'end' | 'contacts'>,
  rig: Rig | undefined,
): boolean {
  const effectors = rigEffectors(rig)
  const ids = new Set<string>()
  const ends = new Map<Effector, number>()
  for (const contact of (clip.contacts ?? []).toSorted((a, b) => a.start - b.start)) {
    const { id, effector, start, end, anchor, prop, blendIn, blendOut } = contact
    if (
      !id ||
      ids.has(id) ||
      !effectors.includes(effector) ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < clip.start ||
      end < start ||
      end > clip.end ||
      start <= (ends.get(effector) ?? -Infinity) ||
      !validPin(anchor) ||
      !validBlend(blendIn) ||
      !validBlend(blendOut) ||
      (handEffector(rig, effector) ? !prop || !validPin(prop) : prop !== undefined)
    )
      return false
    ids.add(id)
    ends.set(effector, end)
  }
  return true
}

export function contactAt(clip: Clip | undefined, effector: Effector, frame: number) {
  return clip?.contacts?.find(
    (contact) => contact.effector === effector && frame >= contact.start && frame <= contact.end,
  )
}
