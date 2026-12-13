import { expect, it } from 'vitest'
import { type Skeleton } from './document.ts'
import {
  buildRig,
  chainProblem,
  controlJoint,
  controlKind,
  controlLabel,
  rigChains,
  rigControls,
  selectedControl,
  suggestChains,
  suggestRig,
  validRig,
} from './rig.ts'

// hips 1 > spine 2 > chest 3 > neck 4 > head 5, clavicle 6 > upper arm 7 > forearm 8 > hand 9,
// thigh 10 > shin 11 > foot 12, then fingers under the hand, toes under the foot and a tail.
const joints: [string, number][] = [
  ['root', -1],
  ['hips', 0],
  ['spine', 1],
  ['chest', 2],
  ['neck', 3],
  ['head', 4],
  ['clavicle', 3],
  ['upperArm', 6],
  ['forearm', 7],
  ['hand', 8],
  ['thigh', 1],
  ['shin', 10],
  ['foot', 11],
  ['LeftHandIndex1', 9],
  ['LeftHandIndex2', 13],
  ['LeftHandIndex3', 14],
  ['LeftHandIndex4', 15],
  ['LeftHandThumb1', 9],
  ['LeftHandThumb2', 17],
  ['LeftToeBase', 12],
  ['LeftToe_End', 19],
  ['tail_01', 1],
  ['tail_02', 21],
  ['tail_03', 22],
]
const skeleton: Skeleton = {
  joints: joints.map(([name, parent], i) => ({
    id: `j${i}`,
    name,
    parent,
    rest: { translation: [0, 0.2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  })),
}
const picks = {
  'spine/hips': 1,
  'spine/chest': 3,
  'neck/head': 5,
  'arm.L/ik': 9,
  'leg.L/ik': 12,
} as const

it('suggests fingers, toes and a tail, leaving out the end joints', () => {
  expect(suggestChains(skeleton, picks)).toEqual([
    { id: 'index.L', name: 'Left index', root: 13, tip: 15 },
    { id: 'thumb.L', name: 'Left thumb', root: 17, tip: 17 },
    { id: 'toe.L', name: 'Left toes', root: 19, tip: 19 },
    { id: 'tail', name: 'Tail', root: 21, tip: 22 },
  ])
})

it('fits chains as components with one FK ring per joint', () => {
  const chains = suggestChains(skeleton, picks)
  const rig = buildRig(skeleton, picks, true, chains)
  expect(rig.components.at(0)?.id).toBe('spine')
  expect(rig.components.find(({ id }) => id === 'index.L')).toEqual({
    id: 'index.L',
    type: 'chain',
    name: 'Left index',
    joints: [13, 14, 15],
  })
  expect(validRig(skeleton, rig)).toBe(true)
  expect(rigChains(rig)).toEqual(chains)

  const controls = rigControls(rig)
  expect(controls.slice(-7)).toEqual([
    'index.L/1',
    'index.L/2',
    'index.L/3',
    'thumb.L/1',
    'toe.L/1',
    'tail/1',
    'tail/2',
  ])
  expect(controlJoint(skeleton, rig, 'index.L/2')).toBe(14)
  expect(controlKind('index.L/2')).toBe('fk')
  expect(controlLabel(rig, 'index.L/2')).toBe('Left index 2')
  expect(controlLabel(rig, 'thumb.L/1')).toBe('Left thumb')
  expect(controlLabel(rig, 'arm.L/ik')).toBe('Left hand')
  expect(selectedControl(skeleton, rig, { characterId: 'a', joint: 22 })).toBe('tail/2')
})

it('rejects chains that overlap, run backwards or take a joint another control turns', () => {
  const index = { id: 'index.L', name: 'Left index', root: 13, tip: 15 }
  const check = (candidate: typeof index) =>
    chainProblem(skeleton, picks, [index, candidate], candidate)
  expect(check({ id: 'overlap', name: 'Overlap', root: 14, tip: 16 })).toBe(
    'That overlaps Left index.',
  )
  expect(check({ id: 'backwards', name: 'Backwards', root: 15, tip: 13 })).toBeDefined()
  expect(check({ id: 'wrist', name: 'Wrist', root: 9, tip: 13 })).toBe(
    'A chain cannot include a joint another control already turns.',
  )
  expect(check({ id: 'arm.L', name: 'Arm', root: 17, tip: 18 })).toBe('The chain needs its own id.')
  // The joints between the hips and the chest have no control of their own, so a chain may turn them.
  expect(check({ id: 'spine', name: 'Spine', root: 2, tip: 2 })).toBe('The chain needs its own id.')
  expect(check({ id: 'back', name: 'Back', root: 2, tip: 2 })).toBeUndefined()

  const rig = buildRig(skeleton, picks, true, [index])
  const tampered = structuredClone(rig)
  tampered.components.at(-1)!.joints = [13, 15]
  expect(validRig(skeleton, tampered)).toBe(false)
})

it('fits a chain of two bones as an IK limb that ends in a foot', () => {
  // Without the left foot pick, its thigh, shin and foot are free to fit as a chain.
  const { 'leg.L/ik': _, ...rest } = picks
  const leg = { id: 'hind.L', name: 'Hind leg', root: 10, tip: 12, end: 'foot' as const }
  expect(chainProblem(skeleton, rest, [leg], leg)).toBeUndefined()
  const rig = buildRig(skeleton, rest, true, [leg])
  expect(rig.components.at(-1)).toEqual({
    id: 'hind.L',
    type: 'limb',
    name: 'Hind leg',
    joints: [10, 11, 12],
    end: 'foot',
  })
  expect(validRig(skeleton, rig)).toBe(true)
  expect(rigChains(rig)).toEqual([leg])
  expect(rigControls(rig).slice(-5)).toEqual([
    'hind.L/ik',
    'hind.L/pole',
    'hind.L/1',
    'hind.L/2',
    'hind.L/3',
  ])
  const one = { ...leg, root: 12 }
  expect(chainProblem(skeleton, rest, [one], one)).toMatch(/two bones/)
  const humanoid = { ...leg, id: 'leg.L' }
  expect(chainProblem(skeleton, rest, [humanoid], humanoid)).toBe('The chain needs its own id.')
})

it('fits the arms and fingers of a HumanIK character, whose fingers carry the hand’s name', () => {
  // Maya and MotionBuilder name joints Character1_RightHand, Character1_RightHandThumb1 and so on.
  const bones: Skeleton['joints'] = []
  const add = (name: string, parent: number, translation: [number, number, number]) =>
    bones.push({
      id: name,
      name: `Character1_${name}`,
      parent,
      rest: { translation, rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    }) - 1
  const hips = add('Hips', -1, [0, 1, 0])
  const spine = add('Spine', hips, [0, 0.1, 0])
  const chest = add('Spine2', add('Spine1', spine, [0, 0.1, 0]), [0, 0.1, 0])
  add('Head', add('Neck', chest, [0, 0.2, 0]), [0, 0.1, 0])
  for (const [side, x] of [
    ['Left', 1],
    ['Right', -1],
  ] as const) {
    const leg = add(`${side}UpLeg`, hips, [0.1 * x, -0.05, 0])
    const foot = add(`${side}Foot`, add(`${side}Leg`, leg, [0, -0.45, 0]), [0, -0.42, 0])
    add(`${side}ToeBase`, foot, [0, -0.06, 0.12])
    const arm = add(`${side}Arm`, add(`${side}Shoulder`, chest, [0.05 * x, 0.15, 0]), [
      0.1 * x,
      0,
      0,
    ])
    const hand = add(`${side}Hand`, add(`${side}ForeArm`, arm, [0.27 * x, 0, 0]), [0.25 * x, 0, 0])
    for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
      let parent = hand
      for (let i = 1; i <= 4; i++)
        parent = add(`${side}Hand${finger}${i}`, parent, [0.03 * x, 0, 0])
    }
  }
  const hik: Skeleton = { joints: bones }
  const { joints: fit, confirmed } = suggestRig(hik)
  expect(confirmed).toBe(true)
  const name = (joint: number | undefined) => bones[joint ?? -1]?.name
  expect(name(fit['arm.R/ik'])).toBe('Character1_RightHand')
  expect(name(fit['arm.L/ik'])).toBe('Character1_LeftHand')
  expect(name(fit['leg.R/ik'])).toBe('Character1_RightFoot')
  const chains = suggestChains(hik, fit)
  expect(chains.filter(({ id }) => id.endsWith('.R')).map(({ id }) => id)).toEqual([
    'thumb.R',
    'index.R',
    'middle.R',
    'ring.R',
    'pinky.R',
  ])
})

const mixamoJoint = (name: string, parent: number, y: number) => ({
  id: name,
  name: `mixamorig:${name}`,
  parent,
  rest: {
    translation: [0, y, 0] as [number, number, number],
    rotation: [0, 0, 0, 1] as [number, number, number, number],
    scale: [1, 1, 1] as [number, number, number],
  },
})

it('fits the head of a character with an end joint above it, as Mixamo exports', () => {
  const mixamo: Skeleton = {
    joints: [
      mixamoJoint('Hips', -1, 1),
      mixamoJoint('Neck', 0, 0.5),
      mixamoJoint('Head', 1, 0.1),
      mixamoJoint('HeadTop_End', 2, 0.18),
    ],
  }
  const { joints: fit } = suggestRig(mixamo)
  expect(mixamo.joints[fit['neck/head'] ?? -1]?.name).toBe('mixamorig:Head')
})
