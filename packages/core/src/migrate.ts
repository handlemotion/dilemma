import { validContacts, type Contact } from './contact.ts'
import { validParenting } from './parent.ts'
import {
  DEFAULT_SCENE_TIMING,
  DOCUMENT_VERSION,
  sceneShot,
  type Shot,
  layerTransformClips,
  type Clip,
  limbRoot,
  validSceneTiming,
  type DilemmaDocument,
  type Skeleton,
} from './document.ts'
import {
  buildRig,
  CONTROL_IDS,
  controlKind,
  EFFECTORS,
  rigPicks,
  validRig,
  type ControlId,
  type Rig,
  type RigPicks,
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
  // Version 18 lets a prop's clip ride on another object's joints. Older props ride on none.
  17: (doc) => doc,
  // Version 17 adds contact blend lengths, a head look-at control and its weight. Older clips have none.
  16: (doc) => doc,
  // Version 16 adds additive layers and layer weight. Older layers override at full weight.
  15: (doc) => doc,
  // Version 15 lets rig controls hold editable curves. Older control keys stay sampled.
  14: (doc) => doc,
  // Version 14 lets a rig hold FK chains, such as fingers and tails. Older rigs have none.
  13: (doc) => doc,
  // Version 13 adds the edit. An older scene becomes one shot spanning its whole timeline.
  12: (doc) => {
    const timing = object(doc['sceneTiming'])
    return {
      ...doc,
      shots: [
        sceneShot({
          fps: Number(timing['fps']),
          start: integer(timing['start']),
          end: integer(timing['end']),
        }),
      ],
    }
  },
  1: (doc) => ({
    ...doc,
    clips: array(doc['clips']).map((rawClip) => {
      const clip = object(rawClip)
      return {
        ...clip,
        tracks: array(clip['tracks']).map((rawTrack) => {
          const track = object(rawTrack)
          const next: Record<string, unknown> = { joint: track['joint'] }
          for (const channel of channels) {
            if (track[channel] !== undefined) {
              next[channel] = { frames: track['frames'], values: track[channel] }
            }
          }
          return next
        }),
      }
    }),
  }),
  // Version 3 adds an optional IK target track. Existing clips are FK.
  2: (doc) => doc,
  3: (doc) => ({ ...doc, sceneTiming: { ...DEFAULT_SCENE_TIMING } }),
  // Version 5 adds optional rig mappings, control tracks and pins.
  4: (doc) => doc,
  // Version 6 adds optional contact clips. Whole-clip pins retain their behavior.
  5: (doc) => doc,
  // Version 7 adds independently timed axis curves. Sampled channels keep their interpolation.
  6: (doc) => doc,
  // Version 8 fits rigs as components and names controls `component/control`.
  7: (doc) => ({
    ...doc,
    characters: Array.isArray(doc['characters'])
      ? doc['characters'].map((raw) => {
          const character = raw as Record<string, unknown>
          const rig = character?.['rig'] as Record<string, unknown> | undefined
          const picks = rig?.['joints']
          const skeleton = character?.['skeleton'] as Skeleton | undefined
          if (!rig || !picks || typeof picks !== 'object' || !Array.isArray(skeleton?.joints)) {
            return raw
          }
          const renamed: RigPicks = {}
          for (const [name, joint] of Object.entries(picks)) {
            const id = v7Control(name)
            if (!id || !Number.isInteger(joint) || !skeleton.joints[joint as number]) return raw
            renamed[id as keyof RigPicks] = joint as number
          }
          try {
            return { ...character, rig: buildRig(skeleton, renamed, rig['confirmed'] === true) }
          } catch {
            return raw
          }
        })
      : doc['characters'],
    clips: Array.isArray(doc['clips'])
      ? doc['clips'].map((raw) => {
          const clip = { ...(raw as Record<string, unknown>) }
          for (const key of ['controls', 'pins'] as const) {
            const entries = clip[key]
            if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
              clip[key] = Object.fromEntries(
                Object.entries(entries).map(([name, value]) => [v7Control(name) ?? name, value]),
              )
            }
          }
          if (Array.isArray(clip['contacts'])) {
            clip['contacts'] = clip['contacts'].map((contact: Record<string, unknown>) => ({
              ...contact,
              effector: v7Control(String(contact?.['effector'])) ?? contact?.['effector'],
            }))
          }
          return clip
        })
      : doc['clips'],
  }),
  11: (doc) => {
    validateDocument(doc)
    return { ...doc, clips: layerTransformClips(doc['clips'] as Clip[]) }
  },
  // Keep the former editable pass above its stored layers, preserving playback order.
  10: (doc) => {
    return {
      ...doc,
      clips: array(doc['clips']).map((raw) => {
        const clip = object(raw)
        const layers = clip['layers'] === undefined ? [] : array(clip['layers']).map(object)
        if (!layers.length) return clip
        const tracks = array(clip['tracks'])
        if (!tracks.length && layers.length) return clip
        let id = 'animation'
        while (layers.some((layer) => layer['id'] === id)) id += '-1'
        return {
          ...clip,
          tracks: [],
          layers: [...layers, { id, name: 'Object transforms', base: true, muted: false, tracks }],
        }
      }),
    }
  },
  // Version 10 keeps existing tracks as the editable top layer.
  9: (doc) => doc,
  // Version 9 adds FK controls to limbs. Refit each rig from its own picks.
  8: (doc) => ({
    ...doc,
    characters: Array.isArray(doc['characters'])
      ? doc['characters'].map((raw) => {
          const character = raw as Record<string, unknown>
          const rig = character?.['rig'] as Rig | undefined
          const skeleton = character?.['skeleton'] as Skeleton | undefined
          if (!rig || !Array.isArray(rig.components) || !Array.isArray(skeleton?.joints)) return raw
          try {
            return { ...character, rig: buildRig(skeleton, rigPicks(rig), rig.confirmed === true) }
          } catch {
            return raw
          }
        })
      : doc['characters'],
  }),
}

const V7_CONTROLS: Record<string, ControlId> = {
  hips: 'spine/hips',
  chest: 'spine/chest',
  head: 'neck/head',
  leftHand: 'arm.L/ik',
  rightHand: 'arm.R/ik',
  leftFoot: 'leg.L/ik',
  rightFoot: 'leg.R/ik',
  leftElbow: 'arm.L/pole',
  rightElbow: 'arm.R/pole',
  leftKnee: 'leg.L/pole',
  rightKnee: 'leg.R/pole',
}

function v7Control(name: string): ControlId | undefined {
  return Object.hasOwn(V7_CONTROLS, name) ? V7_CONTROLS[name] : undefined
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
  // Migrations before version 13 validate documents that have no edit yet.
  if (doc['version'] === DOCUMENT_VERSION || doc['shots'] !== undefined) {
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
  const skeletons = new Map<string, number[]>()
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
  }
  const ids = new Set<string>()
  for (const raw of array(doc['clips'])) {
    const clip = object(raw)
    const id = string(clip['id'])
    const parents = skeletons.get(string(clip['characterId']))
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
        const control = CONTROL_IDS.find((entry) => entry === name)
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
        if (!EFFECTORS.some((effector) => effector === name)) invalid()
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
        if (!EFFECTORS.some((effector) => effector === contact['effector'])) invalid()
        validateContactTransform(contact['anchor'])
        if (contact['prop'] !== undefined) validateContactTransform(contact['prop'])
      }
      if (!validContacts({ start, end, contacts: contacts as Contact[] })) invalid()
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
    if (clip['limb'] !== undefined) {
      const limb = object(clip['limb'])
      if (limbRoot(parents, integer(limb['tip'])) < 0) invalid()
      if (!validateChannel(limb['targets'], 3, start, end)) invalid()
    }
  }
  if (!validParenting(doc as unknown as DilemmaDocument)) invalid()
}
