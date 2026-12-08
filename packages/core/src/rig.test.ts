import { expect, it } from 'vitest'
import { setRig } from './commands.ts'
import {
  DOCUMENT_VERSION,
  emptyDocument,
  type Clip,
  type Quat,
  type Skeleton,
  type Vec3,
} from './document.ts'
import { Editor } from './editor.ts'
import {
  buildRig,
  controlLabel,
  rigControls,
  rigEffectors,
  rigPicks,
  rigProblem,
  suggestRig,
  validRig,
  validRigPicks,
  type Rig,
} from './rig.ts'
import { migrate } from './migrate.ts'

it('matches a Maya-style deform rig without choosing its similarly named helper joints', () => {
  const names = [
    'asset:root_JNT',
    'asset:hip_JNT',
    'L_hip_partial_JNT',
    'spine_3_JNT',
    'chest_JNT',
    'chest_up_JNT',
    'head_JNT',
    'L_upleg_JNT',
    'L_lowleg_JNT',
    'L_foot_JNT',
    'L_ankle_JNT',
    'R_upleg_JNT',
    'R_lowleg_JNT',
    'R_foot_JNT',
    'L_uparm_JNT',
    'L_lowarm_JNT',
    'L_hand_JNT',
    'L_wrist_JNT',
    'R_uparm_JNT',
    'R_lowarm_JNT',
    'R_hand_JNT',
    'foot_secondary_mid',
  ]
  const parents = [-1, 0, 1, 1, 3, 4, 5, 1, 7, 8, 8, 1, 11, 12, 5, 14, 15, 15, 5, 18, 19, -1]
  const skeleton: Skeleton = {
    joints: names.map((name, i) => ({
      id: `j${i}`,
      name,
      parent: parents[i]!,
      rest: { translation: [0, 0.1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    })),
  }
  expect(suggestRig(skeleton)).toEqual({
    confirmed: true,
    joints: {
      'spine/hips': 1,
      'spine/chest': 5,
      'neck/head': 6,
      'arm.L/ik': 16,
      'arm.R/ik': 20,
      'leg.L/ik': 9,
      'leg.R/ik': 13,
    },
  })
  skeleton.joints.push({ ...skeleton.joints[9]!, id: 'duplicate', name: 'second:L_foot_JNT' })
  const ambiguous = suggestRig(skeleton)
  expect(ambiguous.confirmed).toBe(false)
  expect(ambiguous.joints['leg.L/ik']).toBeUndefined()
  expect(ambiguous.joints['leg.R/ik']).toBe(13)
})

// hips 1 > spine 2 > chest 3 > neck 4 > head 5, clavicle 6 > upper arm 7 > forearm 8 > hand 9,
// thigh 10 > shin 11 > foot 12.
const parents = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 1, 10, 11]
const humanoid: Skeleton = {
  joints: parents.map((parent, i) => ({
    id: `j${i}`,
    name: `joint${i}`,
    parent,
    rest: { translation: [0, 0.2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  })),
}

it('fits typed components along the hierarchy and reads the same picks back', () => {
  const picks = {
    'spine/hips': 1,
    'spine/chest': 3,
    'neck/head': 5,
    'arm.L/ik': 9,
    'leg.L/ik': 12,
  } as const
  const rig = buildRig(humanoid, picks)
  expect(rig.components).toEqual([
    { id: 'spine', type: 'spine', name: 'Spine', joints: [1, 2, 3] },
    { id: 'neck', type: 'neck', name: 'Neck', joints: [4, 5] },
    { id: 'arm.L', type: 'limb', name: 'Left arm', joints: [6, 7, 8, 9], end: 'hand' },
    { id: 'leg.L', type: 'limb', name: 'Left leg', joints: [10, 11, 12], end: 'foot' },
  ])
  expect(rigControls(rig)).toEqual([
    'spine/hips',
    'spine/chest',
    'neck/head',
    'neck/look',
    'arm.L/ik',
    'arm.L/pole',
    'arm.L/1',
    'arm.L/2',
    'arm.L/3',
    'arm.L/4',
    'leg.L/ik',
    'leg.L/pole',
    'leg.L/1',
    'leg.L/2',
    'leg.L/3',
  ])
  expect(
    ['arm.L/1', 'arm.L/4', 'arm.L/ik', 'leg.L/1', 'leg.L/pole'].map((id) =>
      controlLabel(rig, id as 'arm.L/1'),
    ),
  ).toEqual(['Left clavicle', 'Left wrist', 'Left hand', 'Left hip', 'Left knee bend'])
  expect(rigPicks(rig)).toEqual(picks)
  expect(validRig(humanoid, rig)).toBe(true)
  expect(validRig(humanoid, { ...rig, components: rig.components.slice(0, 1) })).toBe(true)
  const broken = structuredClone(rig)
  broken.components[2]!.joints = [6, 8, 9]
  expect(rigProblem(humanoid, broken)).toBe('Each joint must be the parent of the next.')
  // A chest that is not above the hips cannot form a spine.
  expect(validRigPicks(humanoid, { 'spine/hips': 10, 'spine/chest': 3 })).toBe(false)
})

it('fits any number of limbs, so a quadruped stands on four feet', () => {
  // Hips 0, with four legs of hip, knee and foot, and a chest 13 with a head 14.
  const quadrupedParents = [-1, 0, 1, 2, 0, 4, 5, 0, 7, 8, 0, 10, 11, 0, 13]
  const quadruped: Skeleton = {
    joints: quadrupedParents.map((parent, i) => ({
      id: `q${i}`,
      name: `q${i}`,
      parent,
      rest: { translation: [0, 0.3, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    })),
  }
  const legs = ['front.L', 'front.R', 'back.L', 'back.R'].map((id, index) => ({
    id,
    type: 'limb' as const,
    name: id,
    joints: [1 + index * 3, 2 + index * 3, 3 + index * 3],
    end: 'foot' as const,
  }))
  const rig: Rig = {
    confirmed: true,
    components: [{ id: 'spine', type: 'spine', name: 'Spine', joints: [0, 13] }, ...legs],
  }
  expect(rigProblem(quadruped, rig)).toBeUndefined()
  expect(rigEffectors(rig)).toEqual(['front.L/ik', 'front.R/ik', 'back.L/ik', 'back.R/ik'])
  expect(controlLabel(rig, 'back.R/pole')).toBe('back.R bend')
  // A joint turns with one control, so two limbs cannot share one.
  const shared = structuredClone(rig)
  shared.components[2]!.joints = [1, 2, 3]
  expect(rigProblem(quadruped, shared)).toMatch(/another control already turns/)
  const named = structuredClone(rig)
  named.components[1]!.id = 'neck'
  expect(rigProblem(quadruped, named)).toMatch(/spine and the neck/)
  const short = structuredClone(rig)
  short.components[1]!.joints = [2, 3]
  expect(rigProblem(quadruped, short)).toMatch(/two bones/)
})

it('loads a version-18 rig as typed components', () => {
  const doc = migrate({
    version: 18,
    sceneTiming: { fps: 30, start: 0, end: 10 },
    shots: [{ id: 'sh', name: 'SH010', start: 0, end: 10 }],
    characters: [
      {
        id: 'a',
        name: 'a',
        source: { uri: 'a.glb' },
        skeleton: humanoid,
        rig: {
          confirmed: true,
          components: [
            { id: 'spine', joints: [1, 2, 3], controls: { hips: 1, chest: 3 } },
            { id: 'neck', joints: [4, 5], controls: { head: 5 } },
            {
              id: 'arm.L',
              joints: [6, 7, 8, 9],
              controls: { ik: 9, pole: 8, clavicle: 6, shoulder: 7, elbow: 8, wrist: 9 },
            },
            { id: 'leg.L', joints: [10, 11, 12], controls: { ik: 12, pole: 11 } },
          ],
        },
      },
    ],
    clips: [
      {
        id: 'walk',
        name: 'walk',
        characterId: 'a',
        fps: 30,
        start: 0,
        end: 10,
        tracks: [],
        // The rig has no right arm, so its keys and pins have nowhere to go.
        controls: {
          'spine/hips': { frames: [0], values: [0, 1, 0] },
          'arm.R/ik': { frames: [0], values: [0, 1, 0] },
        },
        pins: { 'arm.R/ik': { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      },
    ],
  })
  expect(doc.version).toBe(DOCUMENT_VERSION)
  expect(doc.clips[0]?.controls).toEqual({ 'spine/hips': { frames: [0], values: [0, 1, 0] } })
  expect(doc.clips[0]?.pins).toEqual({})
  expect(doc.characters[0]?.rig).toEqual(
    buildRig(humanoid, {
      'spine/hips': 1,
      'spine/chest': 3,
      'neck/head': 5,
      'arm.L/ik': 9,
      'leg.L/ik': 12,
    }),
  )
})

it('drops keys, pins and contacts on a removed limb when refitting, and undo restores them', () => {
  const picks = { 'spine/hips': 1, 'arm.L/ik': 9, 'leg.L/ik': 12 } as const
  const pin = { position: [0, 0, 0] as Vec3, rotation: [0, 0, 0, 1] as Quat }
  const clip: Clip = {
    id: 'walk',
    name: 'walk',
    characterId: 'a',
    fps: 30,
    start: 0,
    end: 10,
    tracks: [],
    controls: {
      'spine/hips': { frames: [0], values: [0, 1, 0] },
      'arm.L/pole': { frames: [2], values: [0, 1, 1] },
    },
    pins: { 'arm.L/ik': pin },
    contacts: [{ id: 'plant', effector: 'leg.L/ik', start: 2, end: 5, anchor: pin }],
  }
  const editor = new Editor({
    ...emptyDocument(),
    characters: [
      {
        id: 'a',
        name: 'a',
        source: { uri: 'a.glb' },
        skeleton: humanoid,
        rig: buildRig(humanoid, picks),
      },
    ],
    clips: [clip],
  })
  editor.run(setRig('a', buildRig(humanoid, { 'spine/hips': 1, 'leg.L/ik': 12 })))
  const saved = JSON.parse(JSON.stringify(editor.getState().doc))
  expect(saved.clips[0].controls).toEqual({ 'spine/hips': { frames: [0], values: [0, 1, 0] } })
  expect(saved.clips[0].pins).toEqual({})
  expect(saved.clips[0].contacts).toEqual(clip.contacts)
  // The refit project still loads.
  expect(migrate(saved).clips[0]).toEqual(saved.clips[0])
  editor.undo()
  expect(editor.getState().doc.clips[0]).toBe(clip)
})
