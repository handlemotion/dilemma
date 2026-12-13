import { collisionParts, validCollisions, type Collision } from './collision.ts'
import { validContacts, type Contact } from './contact.ts'
import { validParenting, type ParentSpan } from './parent.ts'
import {
  clipForLayer,
  isAdditiveLayer,
  type TransformLayer,
  TRANSFORM_CHANNELS,
  validSceneTiming,
  type CurveKey,
  type AxisCurves,
  type Character,
  type Clip,
  type DilemmaDocument,
  type ControlKey,
  type EffectorPin,
  type JointTrack,
  type KeyChannel,
  type KeyProperty,
  type Quat,
  type SampledKeyChannel,
  type SceneTiming,
  type TransformChannel,
  type Transform,
  type TransformKey,
  type Vec3,
} from './document.ts'
import {
  controlJoint,
  controlLabel,
  controlKind,
  LOOK_CONTROL,
  handEffector,
  rigControls,
  rigEffectors,
  rigProblem,
  type ControlId,
  type Effector,
  type Rig,
} from './rig.ts'
import { curveValue, keyFrames, propertyControl, rotationAxes, validAxisCurves } from './curves.ts'
import { setShots } from './sequence.ts'

/**
 * Every change to the document is a command. `apply` returns the next
 * document and the command that undoes it. Documents are never mutated:
 * commands return new objects and share untouched parts.
 */
export interface Command {
  readonly label: string
  apply(doc: DilemmaDocument): { doc: DilemmaDocument; inverse: Command }
}

export function groupCommands(label: string, commands: readonly Command[]): Command {
  return {
    label,
    apply(doc) {
      const inverses: Command[] = []
      for (const command of commands) {
        const result = command.apply(doc)
        doc = result.doc
        inverses.push(result.inverse)
      }
      return { doc, inverse: groupCommands(label, inverses.toReversed()) }
    },
  }
}

export function setSceneTiming(timing: Partial<SceneTiming>): Command {
  return {
    label: 'Set scene timing',
    apply(doc) {
      const sceneTiming = { ...doc.sceneTiming, ...timing }
      if (!validSceneTiming(sceneTiming)) {
        throw new Error(
          'Enter a positive frame rate and a whole-frame range in start-to-end order.',
        )
      }
      const old = doc.sceneTiming
      // A shot that covered the whole scene keeps covering it.
      const shots = doc.shots.map((shot) =>
        shot.start === old.start && shot.end === old.end
          ? { ...shot, start: sceneTiming.start, end: sceneTiming.end }
          : shot,
      )
      const changed = shots.some((shot, index) => shot !== doc.shots[index])
      return {
        doc: { ...doc, sceneTiming, ...(changed && { shots }) },
        inverse: changed
          ? groupCommands('Set scene timing', [
              setSceneTiming(old),
              setShots('Set scene timing', doc.shots),
            ])
          : setSceneTiming(old),
      }
    },
  }
}

export function setSceneWorkArea(area: DilemmaDocument['workArea']): Command {
  return {
    label: 'Set scene work area',
    apply(doc) {
      if (
        area &&
        (!Number.isInteger(area.start) || !Number.isInteger(area.end) || area.start > area.end)
      )
        throw new Error('Enter a whole-frame work area in start-to-end order.')
      const { workArea, ...rest } = doc
      return { doc: area ? { ...rest, workArea: area } : rest, inverse: setSceneWorkArea(workArea) }
    },
  }
}

export function addCharacter(character: Character, clips: Clip[] = []): Command {
  return {
    label: `Add ${character.name}`,
    apply(doc) {
      if (doc.characters.some((c) => c.id === character.id)) {
        throw new Error(`Character ${character.id} already exists.`)
      }
      return {
        doc: {
          ...doc,
          characters: [...doc.characters, character],
          clips: [...doc.clips, ...clips],
        },
        inverse: removeCharacter(character.id),
      }
    },
  }
}

/**
 * Fit a character's rig. Keys, pins and contacts on controls the new rig no longer has are
 * dropped in the same step, and undo brings them back with the old rig.
 */
export function setRig(id: string, rig: Rig | undefined): Command {
  return fitRig(id, rig)
}

function fitRig(id: string, rig: Rig | undefined, restore?: readonly Clip[]): Command {
  return {
    label: 'Confirm rig',
    apply(doc) {
      const index = doc.characters.findIndex((character) => character.id === id)
      const character = doc.characters[index]
      if (!character) throw new Error(`No character ${id}.`)
      const problem = rig && rigProblem(character.skeleton, rig)
      if (problem) throw new Error(problem)
      const updated = { ...character }
      if (rig) updated.rig = rig
      else delete updated.rig
      const characters = [...doc.characters]
      characters[index] = updated
      const clips = doc.clips.map((clip) =>
        restore
          ? (restore.find((entry) => entry.id === clip.id) ?? clip)
          : clip.characterId === id
            ? clipForRig(clip, rig)
            : clip,
      )
      const changed = doc.clips.filter((clip, i) => clips[i] !== clip)
      return { doc: { ...doc, characters, clips }, inverse: fitRig(id, character.rig, changed) }
    },
  }
}

/** The clip without keys, pins or contacts on controls the rig lacks. Unchanged, the same clip. */
export function clipForRig(clip: Clip, rig: Rig | undefined): Clip {
  const controls = new Set<string>(rigControls(rig).filter((id) => controlKind(id) !== 'fk'))
  const effectors = new Set<string>(rigEffectors(rig))
  const keys = Object.entries(clip.controls ?? {})
  const pins = Object.entries(clip.pins ?? {})
  const contacts = clip.contacts?.filter(
    ({ effector, prop }) =>
      effectors.has(effector) && handEffector(rig, effector) === Boolean(prop),
  )
  const keptKeys = keys.filter(([id]) => controls.has(id))
  const keptPins = pins.filter(([id]) => effectors.has(id))
  // A collision keeps the parts the rig still has, and goes when it has none left.
  const parts = new Set(collisionParts(rig))
  const collisions = clip.collisions?.flatMap((collision) => {
    if (!collision.parts.length) return [collision]
    const kept = collision.parts.filter((part) => parts.has(part))
    if (kept.length === collision.parts.length) return [collision]
    return kept.length ? [{ ...collision, parts: kept }] : []
  })
  if (
    keptKeys.length === keys.length &&
    keptPins.length === pins.length &&
    contacts?.length === clip.contacts?.length &&
    collisions?.every((collision, index) => collision === clip.collisions![index]) !== false &&
    collisions?.length === clip.collisions?.length
  )
    return clip
  const next = { ...clip }
  if (clip.controls) next.controls = Object.fromEntries(keptKeys)
  if (clip.pins) next.pins = Object.fromEntries(keptPins)
  if (contacts) next.contacts = contacts
  if (collisions) next.collisions = collisions
  return next
}

export function setCharacterHidden(id: string, hidden: boolean): Command {
  return {
    label: hidden ? 'Hide object' : 'Show object',
    apply(doc) {
      const index = doc.characters.findIndex((character) => character.id === id)
      const character = doc.characters[index]
      if (!character) throw new Error(`No character ${id}.`)
      const updated = { ...character }
      if (hidden) updated.hidden = true
      else delete updated.hidden
      const characters = [...doc.characters]
      characters[index] = updated
      return {
        doc: { ...doc, characters },
        inverse: setCharacterHidden(id, character.hidden === true),
      }
    },
  }
}

/** Where a joint sits with no keys on it. A camera keeps an unkeyed move here. */
export function setJointRest(
  id: string,
  joint: number,
  rest: Transform,
  label = 'Move object',
): Command {
  return {
    label,
    apply(doc) {
      const index = doc.characters.findIndex((character) => character.id === id)
      const character = doc.characters[index]
      const previous = character?.skeleton.joints[joint]
      if (!character || !previous) throw new Error(`No joint ${joint} on ${id}.`)
      if (![...rest.translation, ...rest.rotation, ...rest.scale].every(Number.isFinite)) {
        throw new Error('A rest transform needs finite numbers.')
      }
      const joints = [...character.skeleton.joints]
      joints[joint] = {
        ...previous,
        rest: {
          translation: [...rest.translation],
          rotation: [...rest.rotation],
          scale: [...rest.scale],
        },
      }
      const characters = [...doc.characters]
      characters[index] = { ...character, skeleton: { ...character.skeleton, joints } }
      return {
        doc: { ...doc, characters },
        inverse: setJointRest(id, joint, previous.rest, label),
      }
    },
  }
}

/** An edit can extend an older take into the scene's working range. */
function includeSceneFrames(clip: Clip, timing: SceneTiming, first: number, last = first): Clip {
  const start = first >= timing.start ? Math.min(first, clip.start) : clip.start
  const end = last <= timing.end ? Math.max(last, clip.end) : clip.end
  return start === clip.start && end === clip.end ? clip : { ...clip, start, end }
}

export function setControlKey(target: Clip | string, frame: number, key: ControlKey): Command {
  return editPoseClip(target, 'Set pose key', (source, character, timing) => {
    const clip = includeSceneFrames(source, timing, frame)
    if (controlJoint(character.skeleton, character.rig, key.control) === undefined) {
      throw new Error('Confirm the rig before keying this control.')
    }
    if (controlKind(key.control) === 'fk') {
      throw new Error('FK controls key their joint rotation track.')
    }
    if (!Number.isInteger(frame) || frame < clip.start || frame > clip.end) {
      throw new Error('The key must be on an integer frame within the clip.')
    }
    const width = controlKind(key.control) === 'rotation' ? 4 : 3
    if (key.value.length !== width || !key.value.every(Number.isFinite)) {
      throw new Error('The pose key has invalid values.')
    }
    return {
      ...clip,
      controls: {
        ...clip.controls,
        [key.control]: insertKey(
          clip.controls?.[key.control],
          frame,
          key.value,
          character.skeleton.joints[controlJoint(character.skeleton, character.rig, key.control)!]
            ?.rest.rotation,
        ),
      },
    }
  })
}

/** Key how far the head turns toward its look target, from 0 to 1. */
export function setLookWeightKey(target: Clip | string, frame: number, weight: number): Command {
  return editPoseClip(target, 'Set look weight key', (source, character, timing) => {
    const clip = includeSceneFrames(source, timing, frame)
    if (controlJoint(character.skeleton, character.rig, LOOK_CONTROL) === undefined) {
      throw new Error('Confirm the rig with a head before keying where it looks.')
    }
    if (!Number.isInteger(frame) || frame < clip.start || frame > clip.end) {
      throw new Error('The key must be on an integer frame within the clip.')
    }
    if (!(weight >= 0 && weight <= 1)) throw new Error('The look weight runs from 0 to 1.')
    const keys = clip.lookWeight ?? []
    const existing = keys.find((key) => key.frame === frame)
    const previous = keys.findLast((key) => key.frame < frame)
    const key: CurveKey = existing
      ? { ...existing, value: weight }
      : { frame, value: weight, interpolation: previous?.interpolation ?? 'linear' }
    return {
      ...clip,
      lookWeight: [...keys.filter((entry) => entry.frame !== frame), key].toSorted(
        (a, b) => a.frame - b.frame,
      ),
    }
  })
}

export function setEffectorPin(
  target: Clip | string,
  control: Effector,
  pin: EffectorPin | undefined,
): Command {
  return editPoseClip(target, pin ? 'Pin effector' : 'Unpin effector', (clip, character) => {
    if (controlJoint(character.skeleton, character.rig, control) === undefined) {
      throw new Error('Confirm the rig before pinning this effector.')
    }
    const pins = { ...clip.pins }
    if (pin) {
      if (
        pin.position.length !== 3 ||
        pin.rotation.length !== 4 ||
        !pin.position.every(Number.isFinite) ||
        !pin.rotation.every(Number.isFinite)
      ) {
        throw new Error('The effector pin has invalid values.')
      }
      pins[control] = pin
    } else delete pins[control]
    return { ...clip, pins }
  })
}

export function setContact(target: Clip | string, id: string, contact?: Contact): Command {
  return editPoseClip(target, contact ? 'Set contact' : 'Delete contact', (clip, character) => {
    const existing = clip.contacts?.find((entry) => entry.id === id)
    if (
      contact &&
      (contact.id !== id ||
        (existing?.effector !== contact.effector &&
          controlJoint(character.skeleton, character.rig, contact.effector) === undefined))
    ) {
      throw new Error('Confirm the rig before adding a contact for this control.')
    }
    const contacts = (clip.contacts ?? []).filter((entry) => entry.id !== id)
    if (contact) contacts.push(contact)
    contacts.sort((a, b) => a.start - b.start)
    const next = { ...clip, contacts }
    if (!validContacts(next, character.rig)) {
      throw new Error(
        'Contacts need whole frames within the clip and cannot overlap on the same control.',
      )
    }
    return next
  })
}

/** Start a span in which a prop rides on a joint of another object. */
export function addParentSpan(target: Clip | string, span: ParentSpan): Command {
  return editParents(target, 'Parent to joint', (spans) => {
    if (spans.some(({ id }) => id === span.id)) throw new Error(`Parent span ${span.id} exists.`)
    return [...spans, span]
  })
}

export function setParentSpan(
  clipId: string,
  span: ParentSpan,
  label = 'Edit parent span',
): Command {
  return editParents(clipId, label, (spans) => {
    if (!spans.some(({ id }) => id === span.id)) throw new Error(`No parent span ${span.id}.`)
    return spans.map((entry) => (entry.id === span.id ? span : entry))
  })
}

export function removeParentSpan(clipId: string, id: string): Command {
  return editParents(clipId, 'Unparent', (spans) => {
    if (!spans.some((entry) => entry.id === id)) throw new Error(`No parent span ${id}.`)
    return spans.filter((entry) => entry.id !== id)
  })
}

function editParents(
  target: Clip | string,
  label: string,
  edit: (spans: ParentSpan[]) => ParentSpan[],
): Command {
  const id = typeof target === 'string' ? target : target.id
  return editClip(id, label, (current, doc) => {
    const clip = current ?? (typeof target === 'string' ? undefined : target)
    if (!clip) throw new Error(`No clip ${id}.`)
    const next = withParents(
      clip,
      edit(clip.parents ?? []).toSorted((a, b) => a.start - b.start),
    )
    const clips = current
      ? doc.clips.map((entry) => (entry.id === id ? next : entry))
      : [...doc.clips, next]
    if (!validParenting({ characters: doc.characters, clips })) {
      throw new Error(
        'Parent spans need whole frames inside the clip, one joint at a time, on an object that rides on nothing.',
      )
    }
    return next
  })
}

/** The clip without parent spans on, or collisions with, the object `id`. */
function withoutObject(clip: Clip, id: string): Clip {
  const next = withParents(
    clip,
    (clip.parents ?? []).filter((span) => span.characterId !== id),
  )
  if (!clip.collisions) return next
  const collisions = clip.collisions.filter(
    ({ target }) => target.kind !== 'object' || target.id !== id,
  )
  if (collisions.length) next.collisions = collisions
  else delete next.collisions
  return next
}

/** Add, replace or, without `collision`, remove the collision `id`. */
export function setCollision(target: Clip | string, id: string, collision?: Collision): Command {
  const label = collision ? 'Set collision' : 'Remove collision'
  const clipId = typeof target === 'string' ? target : target.id
  return editClip(clipId, label, (current, doc) => {
    const clip = current ?? (typeof target === 'string' ? undefined : target)
    const character = doc.characters.find((entry) => entry.id === clip?.characterId)
    if (!clip || !character) throw new Error('The clip has no character.')
    if (collision && collision.id !== id) throw new Error('The collision id does not match.')
    const existing = clip.collisions ?? []
    if (!collision && !existing.some((entry) => entry.id === id))
      throw new Error(`No collision ${id}.`)
    const collisions = collision
      ? existing.some((entry) => entry.id === id)
        ? existing.map((entry) => (entry.id === id ? collision : entry))
        : [...existing, collision]
      : existing.filter((entry) => entry.id !== id)
    const next = { ...clip }
    if (collisions.length) next.collisions = collisions
    else delete next.collisions
    if (!validCollisions(next, character, doc.characters)) {
      throw new Error(
        'A collision needs parts the rig has, a thickness up to 1 m, weights from 0 to 1, and the ground or another cube or sphere.',
      )
    }
    return next
  })
}

/** Key how much of a collision applies, from 0 to 1. At 0 its parts clip freely. */
export function setCollisionWeightKey(
  target: Clip | string,
  id: string,
  frame: number,
  weight: number,
): Command {
  return editPoseClip(target, 'Set collision weight key', (source, _character, timing) => {
    const clip = includeSceneFrames(source, timing, frame)
    const collision = clip.collisions?.find((entry) => entry.id === id)
    if (!collision) throw new Error(`No collision ${id}.`)
    if (!Number.isInteger(frame) || frame < clip.start || frame > clip.end) {
      throw new Error('The key must be on an integer frame within the clip.')
    }
    if (!(weight >= 0 && weight <= 1)) throw new Error('The collision weight runs from 0 to 1.')
    const keys = collision.weight ?? []
    const existing = keys.find((key) => key.frame === frame)
    const previous = keys.findLast((key) => key.frame < frame)
    const key: CurveKey = existing
      ? { ...existing, value: weight }
      : { frame, value: weight, interpolation: previous?.interpolation ?? 'linear' }
    const next: Collision = {
      ...collision,
      weight: [...keys.filter((entry) => entry.frame !== frame), key].toSorted(
        (a, b) => a.frame - b.frame,
      ),
    }
    return {
      ...clip,
      collisions: clip.collisions!.map((entry) => (entry.id === id ? next : entry)),
    }
  })
}

function withParents(clip: Clip, parents: ParentSpan[]): Clip {
  const next = { ...clip }
  if (parents.length) next.parents = parents
  else delete next.parents
  return next
}

function editPoseClip(
  target: Clip | string,
  label: string,
  edit: (clip: Clip, character: Character, timing: SceneTiming) => Clip,
): Command {
  const id = typeof target === 'string' ? target : target.id
  return editClip(id, label, (current, doc) => {
    const clip = current ?? (typeof target === 'string' ? undefined : target)
    const character = doc.characters.find((entry) => entry.id === clip?.characterId)
    if (!clip || !character) throw new Error('The clip has no character.')
    return edit(clip, character, doc.sceneTiming)
  })
}

export function removeCharacter(id: string): Command {
  return {
    label: 'Remove character',
    apply(doc) {
      const index = doc.characters.findIndex((c) => c.id === id)
      const character = doc.characters[index]
      if (!character) throw new Error(`No character ${id}.`)
      const clips = doc.clips.flatMap((clip, position) =>
        clip.characterId === id ? [{ clip, position }] : [],
      )
      // Props riding on the object lose those spans and play their own keys there.
      // Collisions with the object go too.
      const riders = doc.clips.filter(
        (clip) =>
          clip.characterId !== id &&
          (clip.parents?.some((span) => span.characterId === id) ||
            clip.collisions?.some(({ target }) => target.kind === 'object' && target.id === id)),
      )
      const restore = insertCharacter(character, clips, index)
      return {
        doc: {
          ...doc,
          characters: doc.characters.filter((c) => c.id !== id),
          clips: doc.clips.flatMap((clip) =>
            clip.characterId === id
              ? []
              : riders.includes(clip)
                ? [withoutObject(clip, id)]
                : [clip],
          ),
        },
        inverse: riders.length
          ? groupCommands('Remove character', [
              restore,
              ...riders.map((rider) => editClip(rider.id, 'Remove character', () => rider)),
            ])
          : restore,
      }
    },
  }
}

function insertCharacter(
  character: Character,
  clips: { clip: Clip; position: number }[],
  index: number,
): Command {
  return {
    label: `Add ${character.name}`,
    apply(doc) {
      const characters = [...doc.characters]
      characters.splice(index, 0, character)
      const restoredClips = [...doc.clips]
      for (const { clip, position } of clips) restoredClips.splice(position, 0, clip)
      return {
        doc: { ...doc, characters, clips: restoredClips },
        inverse: removeCharacter(character.id),
      }
    },
  }
}

export function addClip(clip: Clip): Command {
  return editClip(clip.id, 'Add clip', (current) => {
    if (current) throw new Error(`Clip ${clip.id} already exists.`)
    return clip
  })
}

export function setClipTiming(
  id: string,
  timing: Partial<Pick<Clip, 'start' | 'end' | 'fps'>>,
): Command {
  return editClip(id, 'Set clip timing', (clip, doc) => {
    if (!clip) throw new Error(`No clip ${id}.`)
    const rig = doc.characters.find((character) => character.id === clip.characterId)?.rig
    const next = { ...clip, ...timing }
    const { start, end, fps } = next
    if ((start | 0) !== start || (end | 0) !== end || start > end)
      throw new Error('Enter whole clip frames with the start at or before the end.')
    if (!Number.isFinite(fps) || fps <= 0) throw new Error('Clip FPS must be greater than zero.')

    if (
      !validContacts(next, rig) ||
      next.parents?.some((span) => span.start < start || span.end > end)
    ) {
      throw new Error('The clip range must include all contacts and parent spans.')
    }
    const excludesKeys = (channel: KeyChannel | undefined) => {
      const frames = keyFrames(channel)
      return frames.length > 0 && (frames[0]! < start || frames[frames.length - 1]! > end)
    }
    const weights = clip.lookWeight ?? []
    if (
      excludesKeys(clip.limb?.targets) ||
      Object.values(clip.controls ?? {}).some(excludesKeys) ||
      weights.some(({ frame }) => frame < start || frame > end) ||
      [clip.tracks, ...(clip.layers ?? []).map((layer) => layer.tracks)].some((tracks) =>
        tracks.some((track) => TRANSFORM_CHANNELS.some((channel) => excludesKeys(track[channel]))),
      )
    ) {
      throw new Error(
        'The clip range must include all keys. Use Preview for a shorter playback range.',
      )
    }
    return next
  })
}

const channelLabel = {
  translations: 'translation',
  rotations: 'rotation',
  scales: 'scale',
  ikTarget: 'IK target',
} satisfies Record<TransformChannel | 'ikTarget', string>

function propertyLabel(property: KeyProperty): string {
  const control = propertyControl(property)
  return control
    ? controlLabel(undefined, control).toLowerCase()
    : channelLabel[property as TransformChannel]
}

/** Replace the independent curves for one property as a single undoable edit. */
export function setAxisCurves(
  id: string,
  joint: number,
  property: KeyProperty,
  curves: AxisCurves,
  label = `Edit ${propertyLabel(property)} curves`,
  layerId?: string,
): Command {
  return editClip(
    id,
    label,
    (source, doc) => {
      if (!source) throw new Error(`No clip ${id}.`)
      const first = Math.min(source.start, ...curves.map((axis) => axis[0]?.frame ?? source.start))
      const last = Math.max(source.end, ...curves.map((axis) => axis.at(-1)?.frame ?? source.end))
      const clip = includeSceneFrames(source, doc.sceneTiming, first, last)
      const empty = curves.every((curve) => curve.length === 0)
      if (!empty && !validAxisCurves(curves, clip.start, clip.end)) {
        throw new Error('Curve keys need unique whole frames within the clip and finite values.')
      }
      const next = { ...clip }
      if (property === 'ikTarget') {
        if (clip.limb?.tip !== joint) throw new Error('The clip has no IK track for this joint.')
        if (empty) delete next.limb
        else next.limb = { tip: joint, targets: { curves } }
        return next
      }
      const control = propertyControl(property)
      if (control) {
        const character = doc.characters.find((entry) => entry.id === clip.characterId)
        if (!character || controlJoint(character.skeleton, character.rig, control) === undefined)
          throw new Error('Confirm the rig before keying this control.')
        const controls = { ...clip.controls }
        if (empty) delete controls[control]
        else controls[control] = { curves }
        next.controls = controls
        return next
      }
      const transform = property as TransformChannel
      const track = clip.tracks.find((item) => item.joint === joint)
      const edited = { ...track, joint }
      if (empty) delete edited[transform]
      else edited[transform] = { curves }
      next.tracks = clip.tracks.flatMap((item) =>
        item === track ? (hasChannels(edited) ? [edited] : []) : [item],
      )
      if (!track && hasChannels(edited)) next.tracks.push(edited)
      return next
    },
    undefined,
    layerId,
  )
}

function hasChannels(track: JointTrack): boolean {
  return Boolean(track.translations || track.rotations || track.scales)
}

export interface JointKey {
  joint: number
  key: TransformKey
}

export function setTransformKey(
  target: Clip | string,
  joint: number,
  frame: number,
  key: TransformKey,
): Command {
  return setTransformKeys(target, frame, [{ joint, key }])
}

/** Key joints, and any control channels the same pose edit moved, as one undo step. */
export function setTransformKeys(
  target: Clip | string,
  frame: number,
  keys: readonly JointKey[],
  controlKeys: readonly ControlKey[] = [],
  name?: string,
  layerId?: string,
): Command {
  const id = typeof target === 'string' ? target : target.id
  const single = keys.length === 1 ? keys[0] : undefined
  const label =
    name ?? (single ? `Set ${channelLabel[single.key.channel]} key` : 'Set transform keys')
  return editClip(
    id,
    label,
    (current, doc) => {
      const source = current ?? (typeof target === 'string' ? undefined : target)
      if (!source) throw new Error(`No clip ${id}.`)
      const clip = includeSceneFrames(source, doc.sceneTiming, frame)
      if (!Number.isInteger(frame) || frame < clip.start || frame > clip.end) {
        throw new Error('The key must be on an integer frame within the clip.')
      }
      const tracks = [...clip.tracks]
      const character = doc.characters.find((item) => item.id === clip.characterId)
      const stack = doc.clips.find((item) => item.id === id) ?? source
      // An additive layer's unkeyed rotation axes read as no turn, not the rest pose.
      const additive = isAdditiveLayer(stack, layerId)
      for (const { joint, key } of keys) {
        if (!key.value.every(Number.isFinite)) throw new Error('The key values must be finite.')
        const index = tracks.findIndex((track) => track.joint === joint)
        const track = tracks[index]
        tracks[index < 0 ? tracks.length : index] = {
          ...track,
          joint,
          [key.channel]: insertKey(
            track?.[key.channel],
            frame,
            key.value,
            additive ? undefined : character?.skeleton.joints[joint]?.rest.rotation,
          ),
        }
      }
      if (!controlKeys.length) return { ...clip, tracks }
      const controls = { ...clip.controls }
      for (const key of controlKeys) {
        const kind = controlKind(key.control)
        if (
          !character ||
          kind === 'fk' ||
          controlJoint(character.skeleton, character.rig, key.control) === undefined ||
          key.value.length !== (kind === 'rotation' ? 4 : 3) ||
          !key.value.every(Number.isFinite)
        )
          throw new Error('The pose key has invalid values.')
        const joint = controlJoint(character.skeleton, character.rig, key.control)!
        controls[key.control] = insertKey(
          controls[key.control],
          frame,
          key.value,
          character.skeleton.joints[joint]?.rest.rotation,
        )
      }
      return { ...clip, tracks, controls }
    },
    undefined,
    layerId,
    typeof target === 'string' ? undefined : target,
  )
}

function insertKey(
  channel: SampledKeyChannel | undefined,
  frame: number,
  value: Vec3 | Quat,
): SampledKeyChannel
function insertKey(
  channel: KeyChannel | undefined,
  frame: number,
  value: Vec3 | Quat,
  restRotation?: Quat,
): KeyChannel
function insertKey(
  channel: KeyChannel | undefined,
  frame: number,
  value: Vec3 | Quat,
  restRotation?: Quat,
): KeyChannel {
  if (channel?.curves) {
    let values: readonly number[] = value
    if (value.length === 4) {
      const fallback = restRotation ? rotationAxes(restRotation) : [0, 0, 0]
      const reference = channel.curves.map(
        (curve, axis) => curveValue(curve, frame) ?? fallback[axis]!,
      ) as Vec3
      values = rotationAxes(value, reference)
    }
    return {
      curves: channel.curves.map((curve, axis) => {
        const keys = [...curve]
        const first = keys.findIndex((existing) => existing.frame >= frame)
        const index = first < 0 ? keys.length : first
        const existing = keys[index]?.frame === frame ? keys[index] : undefined
        keys.splice(index, existing ? 1 : 0, {
          interpolation: keys[index - 1]?.interpolation ?? 'linear',
          ...existing,
          frame,
          value: values[axis]!,
        })
        return keys
      }) as AxisCurves,
    }
  }
  const frames = [...(channel?.frames ?? [])]
  const values = [...(channel?.values ?? [])]
  const first = frames.findIndex((existing) => existing >= frame)
  const offset = first < 0 ? frames.length : first
  const count = frames[offset] === frame ? 1 : 0
  frames.splice(offset, count, frame)
  values.splice(offset * value.length, count * value.length, ...value)
  return { frames, values }
}

export function setLimbTargetKey(target: Clip | string, tip: number, frame: number, value: Vec3) {
  const id = typeof target === 'string' ? target : target.id
  return editClip(id, 'Set IK target key', (current, doc) => {
    const source = current ?? (typeof target === 'string' ? undefined : target)
    if (!source) throw new Error(`No clip ${id}.`)
    const clip = includeSceneFrames(source, doc.sceneTiming, frame)
    if (!Number.isInteger(frame) || frame < clip.start || frame > clip.end) {
      throw new Error('The key must be on an integer frame within the clip.')
    }
    if (clip.limb && clip.limb.tip !== tip) throw new Error('The clip already has an IK limb.')
    if (!value.every(Number.isFinite)) throw new Error('The key values must be finite.')
    const targets = insertKey(clip.limb?.targets, frame, value)
    return { ...clip, limb: { tip, targets } }
  })
}

export function setRotationKey(
  target: Clip | string,
  joint: number,
  frame: number,
  rotation: Quat,
): Command {
  return setTransformKey(target, joint, frame, { channel: 'rotations', value: rotation })
}

export function deleteTransformKeys(
  id: string,
  joints: number[],
  start: number,
  end: number,
  channels: readonly TransformChannel[] = TRANSFORM_CHANNELS,
): Command {
  return deleteClipKeys(id, joints, start, end, { channels })
}

export function deleteClipKeys(
  id: string,
  joints: number[],
  start: number,
  end: number,
  {
    channels = TRANSFORM_CHANNELS,
    layerId,
    limb = false,
    controls = [],
  }: {
    layerId?: string | undefined
    channels?: readonly TransformChannel[]
    limb?: boolean
    controls?: readonly ControlId[]
  } = {},
): Command {
  const label =
    !limb && !controls.length && channels.length === 1
      ? `Delete ${channelLabel[channels[0]!]} keys`
      : 'Delete keys'
  const jointSet = new Set(joints)
  return editClip(
    id,
    label,
    (clip) => {
      if (!clip) throw new Error(`No clip ${id}.`)
      const tracks = clip.tracks.flatMap((track): JointTrack[] => {
        if (!jointSet.has(track.joint)) return [track]
        const next = { ...track }
        for (const name of channels) {
          const channel = track[name]
          if (!channel) continue
          const kept = outsideRange(channel, name === 'rotations' ? 4 : 3, start, end)
          if (kept) next[name] = kept
          else delete next[name]
        }
        return hasChannels(next) ? [next] : []
      })
      const next = { ...clip, tracks }
      if (limb && clip.limb) {
        const targets = outsideRange(clip.limb.targets, 3, start, end)
        if (targets) next.limb = { ...clip.limb, targets }
        else delete next.limb
      }
      if (controls.length && clip.controls) {
        next.controls = { ...clip.controls }
        for (const control of controls) {
          const channel = next.controls[control]
          if (!channel) continue
          const kept = outsideRange(
            channel,
            controlKind(control) === 'rotation' ? 4 : 3,
            start,
            end,
          )
          if (kept) next.controls[control] = kept
          else delete next.controls[control]
        }
      }
      // The look weight's keys sit on the look target's row.
      if (controls.includes(LOOK_CONTROL) && clip.lookWeight) {
        const kept = clip.lookWeight.filter(({ frame }) => frame < start || frame > end)
        if (kept.length) next.lookWeight = kept
        else delete next.lookWeight
      }
      return next
    },
    undefined,
    layerId,
  )
}

/** A linear retime of key frames: `from` maps onto `to`. A zero-length `from` shifts. */
export interface KeyRetime {
  from: readonly [number, number]
  to: readonly [number, number]
}

export function retimeFrame(frame: number, { from: [a, b], to: [c, d] }: KeyRetime): number {
  return b === a ? frame + (c - a) : Math.round(c + ((frame - a) * (d - c)) / (b - a))
}

function retimeScale({ from: [a, b], to: [c, d] }: KeyRetime): number {
  return b === a ? 1 : (d - c) / (b - a)
}

/**
 * Move the keys between `start` and `end` by `delta` frames. A moved key replaces a key it
 * lands on, and the clip grows to hold the moved keys when they stay inside the scene.
 */
export function moveClipKeys(
  id: string,
  joints: number[],
  start: number,
  end: number,
  delta: number,
  options: KeyEditOptions = {},
): Command {
  return retimeClipKeys(
    id,
    joints,
    start,
    end,
    { from: [start, end], to: [start + delta, end + delta] },
    options,
  )
}

interface KeyEditOptions {
  layerId?: string | undefined
  channels?: readonly TransformChannel[]
  limb?: boolean
  controls?: readonly ControlId[]
}

/**
 * Retime the keys between `start` and `end`: move them, or scale their spacing. Keys that land
 * on one frame keep the later one, a retimed key replaces an unselected key it lands on, and
 * bezier tangents stretch with the spacing.
 */
export function retimeClipKeys(
  id: string,
  joints: number[],
  start: number,
  end: number,
  retime: KeyRetime,
  { channels = TRANSFORM_CHANNELS, layerId, limb = false, controls = [] }: KeyEditOptions = {},
): Command {
  const jointSet = new Set(joints)
  const scale = retimeScale(retime)
  return editClip(
    id,
    scale === 1 ? 'Move keys' : 'Scale keys',
    (source, doc) => {
      if (!source) throw new Error(`No clip ${id}.`)
      const [c, d] = retime.to
      if (![...retime.from, c, d].every(Number.isInteger) || c > d || scale <= 0)
        throw new Error('Retime keys onto whole frames, in order.')
      // Grow the clip to the keys that move, not to the selection box around them.
      let first = Infinity
      let last = -Infinity
      const note = (channel: KeyChannel | undefined) => {
        for (const frame of keyFrames(channel)) {
          if (frame < start || frame > end) continue
          first = Math.min(first, retimeFrame(frame, retime))
          last = Math.max(last, retimeFrame(frame, retime))
        }
      }
      for (const track of source.tracks)
        if (jointSet.has(track.joint)) for (const name of channels) note(track[name])
      if (limb) note(source.limb?.targets)
      for (const control of controls) note(source.controls?.[control])
      const weights = controls.includes(LOOK_CONTROL) ? source.lookWeight : undefined
      if (weights) note({ curves: [weights, [], []] })
      const clip = first <= last ? includeSceneFrames(source, doc.sceneTiming, first, last) : source
      if (first < clip.start || last > clip.end) throw new Error('Keys must stay inside the scene.')
      const move = <T extends KeyChannel>(channel: T, stride: number) =>
        retimeRange(channel, stride, start, end, retime)
      const tracks = clip.tracks.map((track): JointTrack => {
        if (!jointSet.has(track.joint)) return track
        const next = { ...track }
        for (const name of channels) {
          const channel = track[name]
          if (channel) next[name] = move(channel, name === 'rotations' ? 4 : 3)
        }
        return next
      })
      const next = { ...clip, tracks }
      if (limb && clip.limb) next.limb = { ...clip.limb, targets: move(clip.limb.targets, 3) }
      if (controls.length && clip.controls) {
        next.controls = { ...clip.controls }
        for (const control of controls) {
          const channel = next.controls[control]
          if (channel)
            next.controls[control] = move(channel, controlKind(control) === 'rotation' ? 4 : 3)
        }
      }
      if (weights) next.lookWeight = retimeCurveKeys(weights, start, end, retime)
      return next
    },
    undefined,
    layerId,
  )
}

/** Move one axis' keys between `start` and `end` by `delta`; a moved key replaces one it lands on. */
export function shiftCurveKeys(
  keys: readonly CurveKey[],
  start: number,
  end: number,
  delta: number,
): CurveKey[] {
  return retimeCurveKeys(keys, start, end, { from: [start, end], to: [start + delta, end + delta] })
}

/** Retime one axis' keys between `start` and `end`, stretching bezier tangents with them. */
export function retimeCurveKeys(
  keys: readonly CurveKey[],
  start: number,
  end: number,
  retime: KeyRetime,
): CurveKey[] {
  const scale = retimeScale(retime)
  const inside = (frame: number) => frame >= start && frame <= end
  const moved = new Map<number, CurveKey>()
  for (const key of keys) {
    if (!inside(key.frame)) continue
    const frame = retimeFrame(key.frame, retime)
    const tangent =
      key.tangent && scale !== 1
        ? { ...key.tangent, inDx: key.tangent.inDx * scale, outDx: key.tangent.outDx * scale }
        : key.tangent
    moved.set(frame, { ...key, frame, ...(tangent && { tangent }) })
  }
  return [
    ...keys.filter(({ frame }) => !inside(frame) && !moved.has(frame)),
    ...moved.values(),
  ].toSorted((a, b) => a.frame - b.frame)
}

function retimeRange<T extends KeyChannel>(
  channel: T,
  stride: number,
  start: number,
  end: number,
  retime: KeyRetime,
): T {
  if (channel.curves)
    return {
      curves: channel.curves.map((keys) => retimeCurveKeys(keys, start, end, retime)) as AxisCurves,
    } as T
  const { frames, values } = channel
  const moved = new Map<number, number[]>()
  const kept: { frame: number; values: number[] }[] = []
  frames.forEach((frame, index) => {
    const entry = values.slice(index * stride, (index + 1) * stride)
    if (frame >= start && frame <= end) moved.set(retimeFrame(frame, retime), entry)
    else kept.push({ frame, values: entry })
  })
  const merged = [
    ...kept.filter(({ frame }) => !moved.has(frame)),
    ...[...moved].map(([frame, entry]) => ({ frame, values: entry })),
  ].toSorted((a, b) => a.frame - b.frame)
  return {
    frames: merged.map(({ frame }) => frame),
    values: merged.flatMap((entry) => entry.values),
  } as T
}

export function deleteRotationKeys(
  id: string,
  joints: number[],
  start: number,
  end: number,
): Command {
  return deleteTransformKeys(id, joints, start, end, ['rotations'])
}

function outsideRange(
  channel: SampledKeyChannel,
  stride: number,
  start: number,
  end: number,
): SampledKeyChannel | undefined
function outsideRange(
  channel: KeyChannel,
  stride: number,
  start: number,
  end: number,
): KeyChannel | undefined
function outsideRange(
  channel: KeyChannel,
  stride: number,
  start: number,
  end: number,
): KeyChannel | undefined {
  if (channel.curves) {
    const curves = channel.curves.map((keys) =>
      keys.filter(({ frame }) => frame < start || frame > end),
    ) as AxisCurves
    return curves.some((curve) => curve.length) ? { curves } : undefined
  }
  const { frames, values } = channel
  const kept = frames.filter((frame) => frame < start || frame > end)
  if (kept.length === frames.length) return channel
  if (kept.length === 0) return undefined
  return {
    frames: kept,
    values: values.filter((_, index) => {
      const frame = frames[Math.floor(index / stride)]!
      return frame < start || frame > end
    }),
  }
}

function editClip(
  id: string,
  label: string,
  edit: (clip: Clip | undefined, doc: DilemmaDocument) => Clip | undefined,
  insertAt?: number,
  layerId?: string,
  initial?: Clip,
): Command {
  return {
    label,
    apply(doc) {
      const clips = [...doc.clips]
      const index = clips.findIndex((clip) => clip.id === id)
      const previous = clips[index]
      const original = previous ?? initial
      const source = original && clipForLayer(original, layerId)
      let next = edit(source, doc)
      if (next) {
        const { characterId } = next
        const character = doc.characters.find((entry) => entry.id === characterId)
        if (!character || next.tracks.some(({ joint }) => !character.skeleton.joints[joint])) {
          throw new Error('The clip refers to a missing character or joint.')
        }
        if (next.limb) {
          const joints = character.skeleton.joints
          const middle = joints[next.limb.tip]?.parent ?? -1
          if ((joints[middle]?.parent ?? -1) < 0) {
            throw new Error('The IK tip needs two parent joints.')
          }
        }
        if (layerId && original?.layers) {
          const tracks = next.tracks
          next = {
            ...next,
            tracks: original.tracks,
            layers: original.layers.map((layer) =>
              layer.id === layerId ? { ...layer, tracks } : layer,
            ),
          }
        }
        clips.splice(index < 0 ? (insertAt ?? clips.length) : index, index < 0 ? 0 : 1, next)
      } else if (index >= 0) clips.splice(index, 1)
      return { doc: { ...doc, clips }, inverse: editClip(id, label, () => previous, index) }
    },
  }
}

/** Preserve the authored transform pass beneath subsequent edits. */
export function storeTransformLayer(clipId: string, id: string): Command {
  return editPoseClip(clipId, 'Store transform layer', (clip) => {
    const layers = clip.layers ?? []
    if (!clip.tracks.length || layers.some((layer) => layer.id === id))
      throw new Error('Choose a new layer for the keyed transforms.')
    return {
      ...clip,
      layers: [
        ...layers,
        { id, name: `Layer ${layers.length + 1}`, muted: false, tracks: clip.tracks },
      ],
      tracks: [],
    }
  })
}

export function toggleTransformLayer(clipId: string, id: string): Command {
  return editPoseClip(clipId, 'Toggle transform layer', (clip) => {
    if (!clip.layers?.some((layer) => layer.id === id)) throw new Error('Missing transform layer.')
    return {
      ...clip,
      layers: clip.layers.map((layer) =>
        layer.id === id ? { ...layer, muted: !layer.muted } : layer,
      ),
    }
  })
}

/**
 * Where each key column lands when one outer edge of a span moves to `to` and the other edge
 * stays put. Every key scales by the same factor, so the timing keeps its proportions in a
 * shorter or longer window. Keys stay on integer frames and never merge. Returns undefined when
 * the span can't hold every key at its new length.
 */
export function retimeSpan(
  frames: readonly number[],
  side: 'start' | 'end',
  to: number,
): Map<number, number> | undefined {
  const ordered = [...new Set(frames)].toSorted((a, b) => a - b)
  const count = ordered.length
  if (count < 2 || !Number.isInteger(to)) return
  const first = ordered[0]!,
    last = ordered.at(-1)!
  const pivot = side === 'start' ? last : first
  const from = side === 'start' ? first : last
  const length = side === 'start' ? pivot - to : to - pivot
  if (length < count - 1) return
  const factor = (to - pivot) / (from - pivot)
  const placed = ordered.map((frame) => pivot + Math.round((frame - pivot) * factor))
  placed[side === 'start' ? 0 : count - 1] = to
  placed[side === 'start' ? count - 1 : 0] = pivot
  // Rounding can land two keys on one frame; nudge them apart inside the fixed edges.
  for (let i = 1; i < count - 1; i++) placed[i] = Math.max(placed[i]!, placed[i - 1]! + 1)
  for (let i = count - 2; i > 0; i--) placed[i] = Math.min(placed[i]!, placed[i + 1]! - 1)
  return new Map(ordered.map((frame, i) => [frame, placed[i]!]))
}

/**
 * Stretch or squash a stored pass or one editable transform channel by moving one outer key
 * column. The opposite edge stays put and every key in between scales with it.
 */
export function moveTransformEdge(
  clipId: string,
  target: { layerId: string } | { joint: number; property: TransformChannel },
  side: 'start' | 'end',
  to: number,
): Command {
  return editPoseClip(clipId, 'Retime transform span', (clip) => {
    const layer =
      'layerId' in target ? clip.layers?.find((entry) => entry.id === target.layerId) : undefined
    if ('layerId' in target && !layer) throw new Error('Missing transform layer.')
    const tracks = layer?.tracks ?? clip.tracks
    const properties = 'property' in target ? [target.property] : TRANSFORM_CHANNELS
    const applies = (track: JointTrack) => !('joint' in target) || track.joint === target.joint
    const frames: number[] = []
    for (const track of tracks.filter(applies))
      for (const property of properties) frames.push(...keyFrames(track[property]))
    const placed = retimeSpan(frames, side, to)
    if (!placed || to < clip.start || to > clip.end)
      throw new Error('The span must stay inside the clip with a frame for every key.')
    const ordered = [...placed.keys()].toSorted((a, b) => a - b)
    const factor =
      (placed.get(ordered.at(-1)!)! - placed.get(ordered[0]!)!) / (ordered.at(-1)! - ordered[0]!)
    const retimeKey = (key: CurveKey): CurveKey => ({
      ...key,
      frame: placed.get(key.frame)!,
      ...(key.tangent && {
        tangent: {
          ...key.tangent,
          inDx: key.tangent.inDx * factor,
          outDx: key.tangent.outDx * factor,
        },
      }),
    })
    const moved = tracks.map((track) => {
      if (!applies(track)) return track
      const next = { ...track }
      for (const property of properties) {
        const channel = track[property]
        if (!channel) continue
        if (channel.curves) {
          const [x, y, z] = channel.curves
          next[property] = { curves: [x.map(retimeKey), y.map(retimeKey), z.map(retimeKey)] }
        } else next[property] = { ...channel, frames: channel.frames.map((f) => placed.get(f)!) }
      }
      return next
    })
    return layer
      ? {
          ...clip,
          layers: clip.layers!.map((entry) =>
            entry === layer ? { ...entry, tracks: moved } : entry,
          ),
        }
      : { ...clip, tracks: moved }
  })
}

export function addTransformLayer(clipId: string, id: string): Command {
  return editPoseClip(clipId, 'Add animation layer', (clip) => {
    const layers = [...(clip.layers ?? [])]
    if (layers.some((layer) => layer.id === id)) throw new Error('Duplicate animation layer.')
    if (clip.tracks.length) {
      let baseId = id + '-base'
      while (layers.some((layer) => layer.id === baseId)) baseId += '-1'
      layers.push({
        id: baseId,
        name: 'Object transforms',
        base: true,
        muted: false,
        tracks: clip.tracks,
      })
    }
    let n = 1
    while (layers.some((layer) => layer.name === 'Layer ' + n)) n++
    layers.push({ id, name: 'Layer ' + n, base: false, muted: false, tracks: [] })
    return { ...clip, tracks: [], layers }
  })
}

export function removeTransformLayer(clipId: string, id: string): Command {
  return editPoseClip(clipId, 'Delete animation layer', (clip) => {
    if (!clip.layers?.some((layer) => layer.id === id)) throw new Error('Missing animation layer.')
    return { ...clip, layers: clip.layers.filter((layer) => layer.id !== id) }
  })
}

export function duplicateTransformLayer(clipId: string, id: string, copyId: string): Command {
  return editPoseClip(clipId, 'Duplicate animation layer', (clip) => {
    const layers = [...(clip.layers ?? [])]
    const index = layers.findIndex((layer) => layer.id === id)
    const source = layers[index]
    if (!source || layers.some((layer) => layer.id === copyId))
      throw new Error('Invalid layer copy.')
    const base = source.name + ' copy'
    let name = base
    for (let n = 2; layers.some((layer) => layer.name === name); n++) name = base + ' ' + n
    layers.splice(index + 1, 0, { ...source, id: copyId, name, base: false })
    return { ...clip, layers }
  })
}

export function setLayerMode(clipId: string, id: string, mode: 'override' | 'additive'): Command {
  return editLayer(
    clipId,
    id,
    mode === 'additive' ? 'Make layer additive' : 'Make layer override',
    (layer) => {
      const next = { ...layer }
      if (mode === 'additive') next.mode = 'additive'
      else delete next.mode
      return next
    },
  )
}

export function setLayerWeight(clipId: string, id: string, weight: number): Command {
  return editLayer(clipId, id, 'Set layer weight', (layer) => {
    if (!(weight >= 0 && weight <= 1)) throw new Error('A layer weight runs from 0 to 1.')
    const next: TransformLayer = { ...layer, weight }
    // Full weight is the default, so a layer dialed back to 1 saves as it did before weights.
    if (weight === 1) delete next.weight
    return next
  })
}

function editLayer(
  clipId: string,
  id: string,
  label: string,
  edit: (layer: TransformLayer) => TransformLayer,
): Command {
  return editPoseClip(clipId, label, (clip) => {
    if (!clip.layers?.some((layer) => layer.id === id)) throw new Error('Missing animation layer.')
    return { ...clip, layers: clip.layers.map((layer) => (layer.id === id ? edit(layer) : layer)) }
  })
}

export function renameTransformLayer(clipId: string, id: string, name: string): Command {
  return editPoseClip(clipId, 'Rename animation layer', (clip) => {
    if (!name.trim() || !clip.layers?.some((l) => l.id === id))
      throw new Error('Enter a layer name.')
    return {
      ...clip,
      layers: clip.layers.map((l) => (l.id === id ? { ...l, name: name.trim(), base: false } : l)),
    }
  })
}
