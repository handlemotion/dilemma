import { validCollisions, type Collision } from './collision.ts'
import { validContacts, type Contact } from './contact.ts'
import { validParenting } from './parent.ts'
import {
  DOCUMENT_VERSION,
  type Shot,
  limbRoot,
  validSceneTiming,
  type Character,
  type DilemmaDocument,
  type Skeleton,
} from './document.ts'
import {
  controlKind,
  rigControls,
  rigEffectors,
  validRig,
  type Rig,
  type RigComponent,
} from './rig.ts'
import { validAxisCurves, validLookWeight } from './curves.ts'
import { validShots } from './sequence.ts'

/**
 * One migration per version. `migrations[n]` upgrades a version-n document to
 * version n + 1. Add an entry here every time DOCUMENT_VERSION goes up, and a
 * test that loads a stored document of the old version.
 */
const channels = ['translations', 'rotations', 'scales'] as const

const migrations: Record<number, (doc: Record<string, unknown>) => Record<string, unknown>> = {
  // Version 20 adds collisions to clips. A version 19 clip has none, so it reads as it is.
  19: (doc) => doc,
  // Version 19 types rig components, so any number of limbs can solve with the body. Keys,
  // pins and contacts on a control the typed rig has no slot for are dropped.
  18: (doc) => {
    const rigs = new Map<unknown, Rig>()
    const characters = array(doc['characters']).map((raw) => {
      const character = object(raw)
      if (character['rig'] === undefined) return character
      const rig = object(character['rig'])
      const components = array(rig['components']).flatMap(v18Component)
      rigs.set(character['id'], { confirmed: rig['confirmed'] === true, components })
      return { ...character, rig: { ...rig, components } }
    })
    const clips = array(doc['clips']).map((raw) => {
      const clip = object(raw)
      const rig = rigs.get(clip['characterId'])
      const controls: string[] = rigControls(rig).filter((id) => controlKind(id) !== 'fk')
      const effectors: string[] = rigEffectors(rig)
      const next: Record<string, unknown> = { ...clip }
      for (const [key, ids] of [
        ['controls', controls],
        ['pins', effectors],
      ] as const) {
        if (clip[key] === undefined) continue
        next[key] = Object.fromEntries(
          Object.entries(object(clip[key])).filter(([id]) => ids.includes(id)),
        )
      }
      if (clip['contacts'] !== undefined)
        next['contacts'] = array(clip['contacts']).filter((contact) =>
          effectors.includes(object(contact)['effector'] as string),
        )
      return next
    })
    return { ...doc, characters, clips }
  },
}

/** A version 18 component, typed by its id. A spine fitted without hips has no version 19 form. */
function v18Component(raw: unknown): RigComponent[] {
  const component = object(raw)
  const id = string(component['id'])
  const joints = array(component['joints']) as number[]
  const controls = object(component['controls'] ?? {})
  if (id === 'spine')
    return controls['hips'] === undefined ? [] : [{ id, type: 'spine', name: 'Spine', joints }]
  if (id === 'neck') return [{ id, type: 'neck', name: 'Neck', joints }]
  const limb = /^(arm|leg)\.([LR])$/.exec(id)
  if (limb) {
    const name = `${limb[2] === 'L' ? 'Left' : 'Right'} ${limb[1]}`
    return [{ id, type: 'limb', name, joints, end: limb[1] === 'arm' ? 'hand' : 'foot' }]
  }
  const name = typeof component['name'] === 'string' ? component['name'] : id
  return [{ id, type: 'chain', name, joints }]
}

export class DocumentVersionError extends Error {}

export function migrate(raw: unknown): DilemmaDocument {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new DocumentVersionError('A Dilemma document must be an object.')
  }
  let doc = raw as Record<string, unknown>
  let version = doc['version']
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new DocumentVersionError(`Unknown document version: ${String(version)}`)
  }
  if (version > DOCUMENT_VERSION) {
    throw new DocumentVersionError(
      `This document is version ${version}; this build reads up to ${DOCUMENT_VERSION}.`,
    )
  }
  while (version < DOCUMENT_VERSION) {
    const step = migrations[version]
    if (!step) throw new DocumentVersionError(`No migration from version ${version}.`)
    version += 1
    doc = { ...step(doc), version }
  }
  validateDocument(doc)
  return doc as unknown as DilemmaDocument
}

function invalid(): never {
  throw new DocumentVersionError(
    'The project contains invalid scene, character, or animation data.',
  )
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) invalid()
  return value
}

function string(value: unknown): string {
  if (typeof value !== 'string' || !value) invalid()
  return value
}

function integer(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < -0x80000000 ||
    value > 0x7fffffff
  )
    invalid()
  return value
}

function numbers(value: unknown, length: number): void {
  const values = array(value)
  if (values.length !== length || values.some((number) => !Number.isFinite(number))) invalid()
}

function validateChannel(
  raw: unknown,
  width: number,
  start: number,
  end: number,
  allowCurves = true,
): number {
  const channel = object(raw)
  if (channel['curves'] !== undefined) {
    if (
      !allowCurves ||
      channel['frames'] !== undefined ||
      channel['values'] !== undefined ||
      !validAxisCurves(channel['curves'], start, end)
    )
      invalid()
    return 1
  }
  const frames = array(channel['frames'])
  let previous = -Infinity
  for (const value of frames) {
    const frame = integer(value)
    if (frame <= previous || frame < start || frame > end) invalid()
    previous = frame
  }
  numbers(channel['values'], frames.length * width)
  return frames.length
}

function validateContactTransform(value: unknown): void {
  const transform = object(value)
  numbers(transform['position'], 3)
  numbers(transform['rotation'], 4)
}

function validateDocument(doc: Record<string, unknown>): void {
  const { fps: sceneFps, start: sceneStart, end: sceneEnd } = object(doc['sceneTiming'])
  if (
    typeof sceneFps !== 'number' ||
    typeof sceneStart !== 'number' ||
    typeof sceneEnd !== 'number' ||
    !validSceneTiming({ fps: sceneFps, start: sceneStart, end: sceneEnd })
  ) {
    invalid()
  }
  if (doc['workArea'] !== undefined) {
    const area = object(doc['workArea'])
    if (integer(area['start']) > integer(area['end'])) invalid()
  }
  {
    const shots = array(doc['shots']).map((raw) => {
      const shot = object(raw)
      return {
        id: string(shot['id']),
        name: string(shot['name']),
        start: integer(shot['start']),
        end: integer(shot['end']),
      } satisfies Shot
    })
    if (!validShots(shots)) invalid()
  }
  const characters = array(doc['characters']) as unknown as Character[]
  const skeletons = new Map<string, number[]>()
  const rigs = new Map<string, Rig | undefined>()
  for (const raw of array(doc['characters'])) {
    const character = object(raw)
    const id = string(character['id'])
    string(character['name'])
    string(object(character['source'])['uri'])
    const joints = array(object(character['skeleton'])['joints'])
    if (skeletons.has(id) || joints.length === 0) invalid()
    const parents = joints.map((rawJoint, index) => {
      const joint = object(rawJoint)
      string(joint['id'])
      string(joint['name'])
      const parent = integer(joint['parent'])
      if (parent < -1 || parent >= index) invalid()
      const rest = object(joint['rest'])
      numbers(rest['translation'], 3)
      numbers(rest['rotation'], 4)
      numbers(rest['scale'], 3)
      return parent
    })
    if (character['hidden'] !== undefined && character['hidden'] !== true) invalid()
    if (character['rig'] !== undefined) {
      const rig = object(character['rig'])
      if (typeof rig['confirmed'] !== 'boolean') invalid()
      array(rig['components'])
      if (!validRig({ joints } as Skeleton, rig as unknown as Rig)) invalid()
    }
    skeletons.set(id, parents)
    rigs.set(id, character['rig'] as Rig | undefined)
  }
  const ids = new Set<string>()
  for (const raw of array(doc['clips'])) {
    const clip = object(raw)
    const id = string(clip['id'])
    const characterId = string(clip['characterId'])
    const parents = skeletons.get(characterId)
    const rig = rigs.get(characterId)
    const effectors: string[] = rigEffectors(rig)
    string(clip['name'])
    const start = integer(clip['start'])
    const end = integer(clip['end'])
    const fps = clip['fps']
    if (ids.has(id) || !parents || end < start || !Number.isFinite(fps) || Number(fps) <= 0) {
      invalid()
    }
    ids.add(id)
    const trackSets = [clip['tracks']]
    const layerIds = new Set<string>()
    if (clip['layers'] !== undefined) {
      for (const rawLayer of array(clip['layers'])) {
        const layer = object(rawLayer)
        const layerId = string(layer['id'])
        if (layerIds.has(layerId) || typeof layer['muted'] !== 'boolean') invalid()
        if (layer['mode'] !== undefined && layer['mode'] !== 'additive') invalid()
        const weight = layer['weight']
        if (weight !== undefined && !(typeof weight === 'number' && weight >= 0 && weight <= 1))
          invalid()
        layerIds.add(layerId)
        string(layer['name'])
        trackSets.push(layer['tracks'])
      }
    }
    for (const rawTracks of trackSets) {
      const joints = new Set<number>()
      for (const rawTrack of array(rawTracks)) {
        const track = object(rawTrack)
        const joint = integer(track['joint'])
        if (joint < 0 || joint >= parents.length || joints.has(joint)) invalid()
        joints.add(joint)
        for (const name of channels) {
          if (track[name] === undefined) continue
          validateChannel(track[name], name === 'rotations' ? 4 : 3, start, end)
        }
      }
    }
    if (clip['controls'] !== undefined) {
      for (const [name, channel] of Object.entries(object(clip['controls']))) {
        const control = rigControls(rig).find((entry) => entry === name)
        if (
          !control ||
          controlKind(control) === 'fk' ||
          !validateChannel(channel, controlKind(control) === 'rotation' ? 4 : 3, start, end)
        )
          invalid()
      }
    }
    if (clip['pins'] !== undefined) {
      for (const [name, rawPin] of Object.entries(object(clip['pins']))) {
        if (!effectors.includes(name)) invalid()
        const pin = object(rawPin)
        numbers(pin['position'], 3)
        numbers(pin['rotation'], 4)
      }
    }
    if (clip['contacts'] !== undefined) {
      const contacts = array(clip['contacts'])
      for (const rawContact of contacts) {
        const contact = object(rawContact)
        string(contact['id'])
        integer(contact['start'])
        integer(contact['end'])
        if (!effectors.includes(contact['effector'] as string)) invalid()
        validateContactTransform(contact['anchor'])
        if (contact['prop'] !== undefined) validateContactTransform(contact['prop'])
      }
      if (!validContacts({ start, end, contacts: contacts as Contact[] }, rig)) invalid()
    }
    if (clip['lookWeight'] !== undefined && !validLookWeight(clip['lookWeight'], start, end))
      invalid()
    if (clip['parents'] !== undefined) {
      for (const rawSpan of array(clip['parents'])) {
        const span = object(rawSpan)
        string(span['id'])
        string(span['characterId'])
        integer(span['start'])
        integer(span['end'])
        integer(span['joint'])
        validateContactTransform(span['offset'])
      }
    }
    if (clip['collisions'] !== undefined) {
      const character = characters.find((entry) => entry.id === characterId)!
      array(clip['collisions']).forEach(object)
      if (
        !validCollisions(
          { start, end, collisions: clip['collisions'] as Collision[] },
          character,
          characters,
        )
      )
        invalid()
    }
    if (clip['limb'] !== undefined) {
      const limb = object(clip['limb'])
      if (limbRoot(parents, integer(limb['tip'])) < 0) invalid()
      if (!validateChannel(limb['targets'], 3, start, end)) invalid()
    }
  }
  if (!validParenting(doc as unknown as DilemmaDocument)) invalid()
}
