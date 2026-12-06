import { expect, it } from 'vitest'
import { DOCUMENT_VERSION, type Skeleton } from './document.ts'
import { buildRig, rigPicks, suggestRig, validRig, validRigPicks } from './rig.ts'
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

it('fits components along the hierarchy and reads the same picks back', () => {
  const picks = {
    'spine/hips': 1,
    'spine/chest': 3,
    'neck/head': 5,
    'arm.L/ik': 9,
    'leg.L/ik': 12,
  } as const
  const rig = buildRig(humanoid, picks)
  expect(rig.components).toEqual([
    { id: 'spine', joints: [1, 2, 3], controls: { hips: 1, chest: 3 } },
    { id: 'neck', joints: [4, 5], controls: { head: 5 } },
    {
      id: 'arm.L',
      joints: [6, 7, 8, 9],
      controls: { ik: 9, pole: 8, shoulder: 7, elbow: 8, wrist: 9, clavicle: 6 },
    },
    {
      id: 'leg.L',
      joints: [10, 11, 12],
      controls: { ik: 12, pole: 11, hip: 10, knee: 11, ankle: 12 },
    },
  ])
  expect(rigPicks(rig)).toEqual(picks)
  expect(validRig(humanoid, rig)).toBe(true)
  expect(validRig(humanoid, { ...rig, components: rig.components.slice(0, 1) })).toBe(true)
  const moved = structuredClone(rig)
  moved.components[2]!.joints = [7, 8, 9]
  expect(validRig(humanoid, moved)).toBe(false)
  // A chest that is not above the hips cannot form a spine.
  const unrelated = { 'spine/hips': 10, 'spine/chest': 3 } as const
  expect(validRigPicks(humanoid, unrelated)).toBe(false)
  expect(rigPicks(buildRig(humanoid, unrelated))).toEqual({ 'spine/hips': 10 })
})

it('loads a version-seven rig, its control keys, pins and contacts under the new names', () => {
  const pose = { position: [0, 0, 0], rotation: [0, 0, 0, 1] }
  const doc = migrate({
    version: 7,
    sceneTiming: { fps: 30, start: 0, end: 10 },
    characters: [
      {
        id: 'a',
        name: 'a',
        source: { uri: 'a.glb' },
        skeleton: humanoid,
        rig: { confirmed: true, joints: { hips: 1, chest: 3, head: 5, leftHand: 9, leftFoot: 12 } },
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
        controls: {
          hips: { frames: [0], values: [0, 1, 0] },
          leftElbow: { frames: [2], values: [0, 1, 1] },
        },
        pins: { leftHand: pose },
        contacts: [{ id: 'plant', effector: 'leftFoot', start: 2, end: 5, anchor: pose }],
      },
    ],
  })
  expect(doc.version).toBe(DOCUMENT_VERSION)
  expect(doc.characters[0]?.rig).toEqual(
    buildRig(humanoid, {
      'spine/hips': 1,
      'spine/chest': 3,
      'neck/head': 5,
      'arm.L/ik': 9,
      'leg.L/ik': 12,
    }),
  )
  expect(doc.clips[0]).toMatchObject({
    controls: {
      'spine/hips': { frames: [0], values: [0, 1, 0] },
      'arm.L/pole': { frames: [2], values: [0, 1, 1] },
    },
    pins: { 'arm.L/ik': pose },
    contacts: [{ effector: 'leg.L/ik' }],
  })
})

it('loads a version-eight rig saved before limbs had FK controls', () => {
  const picks = { 'spine/hips': 1, 'spine/chest': 3, 'leg.L/ik': 12 } as const
  const current = buildRig(humanoid, picks)
  const saved = structuredClone(current)
  for (const component of saved.components) {
    const { ik, pole } = component.controls
    if (ik !== undefined) component.controls = { ik, pole }
  }
  const doc = migrate({
    version: 8,
    sceneTiming: { fps: 30, start: 0, end: 10 },
    characters: [{ id: 'a', name: 'a', source: { uri: 'a.glb' }, skeleton: humanoid, rig: saved }],
    clips: [],
  })
  expect(doc.version).toBe(DOCUMENT_VERSION)
  expect(doc.characters[0]?.rig).toEqual(current)
})
