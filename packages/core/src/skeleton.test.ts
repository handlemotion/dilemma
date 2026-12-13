import { describe, expect, it } from 'vitest'
import type { Clip, DilemmaDocument, Quat, Skeleton, Transform, Vec3 } from './document.ts'
import { emptyDocument } from './document.ts'
import { HUMANOID_HEIGHT, humanoidSkeleton } from './humanoid.ts'
import { rotate } from './math.ts'
import { buildRig, rigProblem, suggestChains, suggestRig } from './rig.ts'
import { editSkeleton } from './skeleton-commands.ts'
import {
  addJoint,
  addJointAt,
  descendants,
  insertJoint,
  isAuthoredSkeleton,
  mirrorSkeletonJoints,
  moveJoint,
  orientJoints,
  removeJoints,
  renameJoint,
  reparentJoint,
  SKELETON_SOURCE,
  skeletonProblem,
  worldRest,
  type SkeletonEdit,
} from './skeleton.ts'

const ids = () => {
  let n = 0
  return () => `id${n++}`
}
const rest = (translation: Vec3, rotation: Quat = [0, 0, 0, 1]): Transform => ({
  translation,
  rotation,
  scale: [1, 1, 1],
})

/** Hips, a spine of two, and an arm of three off the chest, with a turned shoulder. */
function sample(): Skeleton {
  const s = Math.SQRT1_2
  return {
    joints: [
      { id: 'hips', name: 'Hips', parent: -1, rest: rest([0, 1, 0]) },
      { id: 'spine', name: 'Spine', parent: 0, rest: rest([0, 0.2, 0]) },
      { id: 'chest', name: 'Chest', parent: 1, rest: rest([0, 0.2, 0], [0, 0, s, s]) },
      { id: 'arm', name: 'LeftArm', parent: 2, rest: rest([0.2, 0, 0]) },
      { id: 'fore', name: 'LeftForeArm', parent: 3, rest: rest([0.3, 0, 0], [0, s, 0, s]) },
      { id: 'hand', name: 'LeftHand', parent: 4, rest: rest([0, 0, 0.25]) },
      { id: 'leg', name: 'LeftUpLeg', parent: 0, rest: rest([0.1, -0.05, 0]) },
    ],
  }
}

const positionOf = (skeleton: Skeleton, id: string) => {
  const index = skeleton.joints.findIndex((joint) => joint.id === id)
  return worldRest(skeleton)[index]!.translation
}
const rotationOf = (skeleton: Skeleton, id: string) => {
  const index = skeleton.joints.findIndex((joint) => joint.id === id)
  return worldRest(skeleton)[index]!.rotation
}
function expectVec(actual: readonly number[], expected: readonly number[], digits = 9) {
  expect(actual.length).toBe(expected.length)
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, digits))
}
function expectSameRotation(a: Quat, b: Quat, digits = 9) {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  expect(d).toBeCloseTo(1, digits)
}
/** Every joint the edit kept is where it was in the world, turned as it was. */
function expectWorldKept(before: Skeleton, edit: SkeletonEdit, digits = 9) {
  expect(skeletonProblem(edit.skeleton)).toBeUndefined()
  const was = worldRest(before)
  const now = worldRest(edit.skeleton)
  edit.remap.forEach((index, old) => {
    if (index < 0) return
    expect(edit.skeleton.joints[index]!.id).toBe(before.joints[old]!.id)
    expectVec(now[index]!.translation, was[old]!.translation, digits)
    expectSameRotation(now[index]!.rotation, was[old]!.rotation, digits)
  })
}

const broken = (change: (s: Skeleton) => void) => {
  const s = structuredClone(sample())
  change(s)
  return skeletonProblem(s)
}

describe('skeleton checks', () => {
  it('accepts the sample and the humanoid', () => {
    expect(skeletonProblem(sample())).toBeUndefined()
    expect(skeletonProblem(humanoidSkeleton(ids()))).toBeUndefined()
  })

  it('catches what would break the solve or the tools', () => {
    expect(skeletonProblem({ joints: [] })).toMatch(/at least one/)
    expect(broken((s) => (s.joints[1]!.id = 'hips'))).toMatch(/share the id/)
    expect(broken((s) => (s.joints[1]!.name = 'Hips'))).toMatch(/named Hips/)
    expect(broken((s) => (s.joints[1]!.name = '  '))).toMatch(/no name/)
    expect(broken((s) => (s.joints[1]!.parent = 3))).toMatch(/after its parent/)
    expect(broken((s) => (s.joints[1]!.parent = 1))).toMatch(/after its parent/)
    expect(broken((s) => (s.joints[1]!.rest.translation[0] = Number.NaN))).toMatch(/number/)
    expect(broken((s) => (s.joints[1]!.rest.rotation = [0, 0, 0, 0]))).toMatch(/rotation/)
    expect(broken((s) => (s.joints[1]!.rest.scale[1] = 0))).toMatch(/zero/)
  })

  it('tells authored skeletons from loaded ones', () => {
    expect(isAuthoredSkeleton({ source: { uri: SKELETON_SOURCE } })).toBe(true)
    expect(isAuthoredSkeleton({ source: { uri: 'hero.glb' } })).toBe(false)
  })
})

describe('adding joints', () => {
  it('puts a new joint after everything below its parent, and moves later joints along', () => {
    const before = sample()
    const edit = addJoint(before, { id: 'thumb', name: 'LeftThumb', parent: 4 }, rest([0, 0, 0.1]))
    expect(edit.skeleton.joints.map(({ id }) => id)).toEqual([
      'hips',
      'spine',
      'chest',
      'arm',
      'fore',
      'hand',
      'thumb',
      'leg',
    ])
    expect(edit.remap).toEqual([0, 1, 2, 3, 4, 5, 7])
    expect(edit.skeleton.joints[6]!.parent).toBe(4)
    expect(edit.skeleton.joints[7]!.parent).toBe(0)
    expectWorldKept(before, edit)
  })

  it('adds a root at the end', () => {
    const edit = addJoint(sample(), { id: 'prop', name: 'Prop', parent: -1 }, rest([1, 0, 0]))
    expect(edit.skeleton.joints.at(-1)!).toMatchObject({ id: 'prop', parent: -1 })
  })

  it('places a joint at a point in the world, turned as its parent is', () => {
    const before = sample()
    const edit = addJointAt(before, { id: 'tip', name: 'LeftHandTip', parent: 5 }, [1, 2, 3])
    expectVec(positionOf(edit.skeleton, 'tip'), [1, 2, 3])
    expectSameRotation(rotationOf(edit.skeleton, 'tip'), rotationOf(before, 'hand'))
  })

  it('refuses a taken name or id, a blank name and a missing parent', () => {
    const s = sample()
    expect(() => addJoint(s, { id: 'x', name: 'Spine', parent: 0 }, rest([0, 0, 0]))).toThrow(
      /named/,
    )
    expect(() => addJoint(s, { id: 'arm', name: 'X', parent: 0 }, rest([0, 0, 0]))).toThrow(/id/)
    expect(() => addJoint(s, { id: 'x', name: ' ', parent: 0 }, rest([0, 0, 0]))).toThrow(/name/)
    expect(() => addJoint(s, { id: 'x', name: 'X', parent: 99 }, rest([0, 0, 0]))).toThrow(/parent/)
  })
})

describe('removing joints', () => {
  it('hangs what was below a removed joint from the joint above it, where it was', () => {
    const before = sample()
    const edit = removeJoints(before, [3])
    expect(edit.remap).toEqual([0, 1, 2, -1, 3, 4, 5])
    expect(edit.skeleton.joints[3]).toMatchObject({ id: 'fore', parent: 2 })
    expectWorldKept(before, edit)
  })

  it('removes a whole run of joints, and a root with several children leaves several roots', () => {
    const before = sample()
    const run = removeJoints(before, [3, 4, 5])
    expect(run.skeleton.joints.map(({ id }) => id)).toEqual(['hips', 'spine', 'chest', 'leg'])
    expectWorldKept(before, run)
    const root = removeJoints(before, [0])
    expect(root.skeleton.joints.filter(({ parent }) => parent < 0).map(({ id }) => id)).toEqual([
      'spine',
      'leg',
    ])
    expectWorldKept(before, root)
  })

  it('keeps at least one joint', () => {
    expect(() => removeJoints(sample(), [0, 1, 2, 3, 4, 5, 6])).toThrow(/at least one/)
    expect(() => removeJoints(sample(), [7])).toThrow(/no joint/)
  })
})

describe('reparenting joints', () => {
  it('moves a joint and what is below it under a later joint, keeping parents first', () => {
    const before = sample()
    // The arm goes under the leg, which comes after it in the list.
    const edit = reparentJoint(before, 3, 6)
    expect(edit.skeleton.joints.map(({ id }) => id)).toEqual([
      'hips',
      'spine',
      'chest',
      'leg',
      'arm',
      'fore',
      'hand',
    ])
    expect(edit.skeleton.joints[4]!.parent).toBe(3)
    expectWorldKept(before, edit)
  })

  it('makes a joint a root where it stands', () => {
    const before = sample()
    const edit = reparentJoint(before, 4, -1)
    expect(edit.skeleton.joints[edit.remap[4]!]!.parent).toBe(-1)
    expectWorldKept(before, edit)
  })

  it('refuses to hang a joint from itself or from below it', () => {
    expect(() => reparentJoint(sample(), 3, 3)).toThrow(/itself/)
    expect(() => reparentJoint(sample(), 1, 5)).toThrow(/below/)
  })
})

describe('renaming and moving joints', () => {
  it('renames, trims, and refuses a name another joint has', () => {
    expect(renameJoint(sample(), 3, '  LeftUpperArm ').skeleton.joints[3]!.name).toBe(
      'LeftUpperArm',
    )
    expect(renameJoint(sample(), 3, 'LeftArm').skeleton.joints[3]!.name).toBe('LeftArm')
    expect(() => renameJoint(sample(), 3, 'Hips')).toThrow(/named Hips/)
    expect(() => renameJoint(sample(), 3, '')).toThrow(/name/)
  })

  it('moves a joint and leaves the joints right below it in place, or takes them along', () => {
    const before = sample()
    const kept = moveJoint(before, 4, [0.1, 1.5, 0.2])
    expectVec(positionOf(kept.skeleton, 'fore'), [0.1, 1.5, 0.2])
    expectVec(positionOf(kept.skeleton, 'hand'), positionOf(before, 'hand'))
    expectSameRotation(rotationOf(kept.skeleton, 'hand'), rotationOf(before, 'hand'))
    const along = moveJoint(before, 4, [0.1, 1.5, 0.2], false)
    const shift = positionOf(along.skeleton, 'fore').map(
      (v, i) => v - positionOf(before, 'fore')[i]!,
    )
    expectVec(
      positionOf(along.skeleton, 'hand'),
      positionOf(before, 'hand').map((v, i) => v + shift[i]!),
    )
    expect(() => moveJoint(before, 4, [Number.NaN, 0, 0])).toThrow(/numbers/)
  })

  it('splits a bone with a new joint and keeps the child where it was', () => {
    const before = sample()
    const edit = insertJoint(before, 4, { id: 'elbowTwist', name: 'LeftArmTwist' }, 0.25)
    const twist = edit.skeleton.joints.findIndex(({ id }) => id === 'elbowTwist')
    expect(edit.skeleton.joints[twist]!.parent).toBe(edit.remap[3])
    expect(edit.skeleton.joints[edit.remap[4]!]!.parent).toBe(twist)
    const arm = positionOf(before, 'arm')
    const fore = positionOf(before, 'fore')
    expectVec(
      positionOf(edit.skeleton, 'elbowTwist'),
      arm.map((v, i) => v + (fore[i]! - v) * 0.25),
    )
    expectWorldKept(before, edit)
    expect(() => insertJoint(before, 0, { id: 'x', name: 'X' })).toThrow(/root/)
    expect(() => insertJoint(before, 4, { id: 'x', name: 'X' }, 1)).toThrow(/between/)
  })
})

const axis = (q: Quat, local: Vec3) => rotate(q, local)
const along = (skeleton: Skeleton, from: string, to: string) => {
  const a = positionOf(skeleton, from)
  const b = positionOf(skeleton, to)
  const d = b.map((v, i) => v - a[i]!)
  const l = Math.hypot(...d)
  return d.map((v) => v / l) as Vec3
}

describe('orienting joints', () => {
  it('points the aim axis at the child and the up axis as near the world up as it can', () => {
    const before = sample()
    const all = before.joints.map((_, i) => i)
    const edit = orientJoints(before, all, { aim: '+x', up: '+y', worldUp: [0, 1, 0] })
    expect(skeletonProblem(edit.skeleton)).toBeUndefined()
    for (const [from, to] of [
      ['arm', 'fore'],
      ['fore', 'hand'],
    ] as const) {
      const q = rotationOf(edit.skeleton, from)
      expectVec(axis(q, [1, 0, 0]), along(edit.skeleton, from, to))
      // The up axis lies in the plane of the aim and the world up, on the up side.
      const up = axis(q, [0, 1, 0])
      expect(up[1]).toBeGreaterThan(-1e-9)
    }
  })

  it('moves no joint in the world and turns no joint it was not asked to', () => {
    const before = sample()
    const edit = orientJoints(before, [2, 3], { aim: '-z', up: '+x', worldUp: [0, 0, 1] })
    before.joints.forEach(({ id }) =>
      expectVec(positionOf(edit.skeleton, id), positionOf(before, id)),
    )
    for (const id of ['hips', 'spine', 'fore', 'hand', 'leg']) {
      expectSameRotation(rotationOf(edit.skeleton, id), rotationOf(before, id))
    }
    expectVec(
      axis(rotationOf(edit.skeleton, 'arm'), [0, 0, -1]),
      along(edit.skeleton, 'arm', 'fore'),
    )
  })

  it('aims down the straightest child and gives an end joint its parent turn', () => {
    const humanoid = humanoidSkeleton(ids())
    const index = (name: string) => humanoid.joints.findIndex((joint) => joint.name === name)
    const hand = worldRest(humanoid)[index('LeftHand')]!
    const middle = worldRest(humanoid)[index('LeftHandMiddle1')]!
    const toMiddle = middle.translation.map((v, i) => v - hand.translation[i]!)
    const length = Math.hypot(...toMiddle)
    expectVec(
      rotate(hand.rotation, [0, 1, 0]),
      toMiddle.map((v) => v / length),
      9,
    )
    const tip = worldRest(humanoid)[index('LeftHandMiddle4')]!
    const last = worldRest(humanoid)[index('LeftHandMiddle3')]!
    expectSameRotation(tip.rotation, last.rotation)
  })

  it('copes with a bone straight along the world up, and refuses matching axes', () => {
    const s: Skeleton = {
      joints: [
        { id: 'a', name: 'A', parent: -1, rest: rest([0, 0, 0]) },
        { id: 'b', name: 'B', parent: 0, rest: rest([0, 1, 0]) },
      ],
    }
    const edit = orientJoints(s, [0], { aim: '+x', up: '+y', worldUp: [0, 1, 0] })
    expect(skeletonProblem(edit.skeleton)).toBeUndefined()
    expectVec(rotate(worldRest(edit.skeleton)[0]!.rotation, [1, 0, 0]), [0, 1, 0])
    expect(() => orientJoints(s, [0], { aim: '+x', up: '-x', worldUp: [0, 1, 0] })).toThrow(
      /differ/,
    )
    expect(() => orientJoints(s, [0], { aim: '+x', up: '+y', worldUp: [0, 0, 0] })).toThrow(
      /length/,
    )
  })
})

describe('mirroring joints', () => {
  it('copies a side across, named and placed for the other side, posed as its mirror image', () => {
    const before = sample()
    const edit = mirrorSkeletonJoints(before, [3, 6], { newId: ids() })
    expect(edit.remap).toEqual([0, 1, 2, 3, 4, 5, 6])
    const names = edit.skeleton.joints.map(({ name }) => name)
    expect(names.slice(7)).toEqual(['RightArm', 'RightForeArm', 'RightHand', 'RightUpLeg'])
    const right = (name: string) => edit.skeleton.joints.find((joint) => joint.name === name)!
    expect(edit.skeleton.joints[right('RightArm').parent]!.name).toBe('Chest')
    expect(edit.skeleton.joints[right('RightForeArm').parent]!.name).toBe('RightArm')
    const worlds = worldRest(edit.skeleton)
    for (const [left, other] of [
      ['LeftArm', 'RightArm'],
      ['LeftForeArm', 'RightForeArm'],
      ['LeftHand', 'RightHand'],
      ['LeftUpLeg', 'RightUpLeg'],
    ] as const) {
      const a = worlds[names.indexOf(left)]!
      const b = worlds[names.indexOf(other)]!
      expectVec(b.translation, [-a.translation[0], a.translation[1], a.translation[2]])
      // Behavior: the same local turn on each side moves them as mirror images.
      const [x, y, z, w] = a.rotation
      expectSameRotation(b.rotation, [x, -y, -z, w])
    }
    expectWorldKept(before, edit)
  })

  it('refuses a joint with no side in its name, or a side that is already there', () => {
    expect(() => mirrorSkeletonJoints(sample(), [1], { newId: ids() })).toThrow(/no side/)
    const twice = mirrorSkeletonJoints(sample(), [6], { newId: ids() }).skeleton
    expect(() => mirrorSkeletonJoints(twice, [6], { newId: ids() })).toThrow(/already/)
  })
})

describe('the humanoid template', () => {
  const skeleton = humanoidSkeleton(ids())
  const names = skeleton.joints.map(({ name }) => name)
  const worlds = worldRest(skeleton)
  const at = (name: string) => worlds[names.indexOf(name)]!

  it('stands on the ground, as tall as it says, symmetric left to right', () => {
    expect(skeleton.joints).toHaveLength(65)
    expect(Math.min(...worlds.map(({ translation }) => translation[1]))).toBeCloseTo(0.02, 9)
    expect(at('HeadTop_End').translation[1]).toBeCloseTo(HUMANOID_HEIGHT, 9)
    for (const name of names.filter((n) => n.startsWith('Left'))) {
      const left = at(name)
      const right = at(name.replace('Left', 'Right'))
      expectVec(right.translation, [-left.translation[0], left.translation[1], left.translation[2]])
    }
    // Facing +Z: the toes are in front of the ankles, and the left side is +X.
    expect(at('LeftToeBase').translation[2]).toBeGreaterThan(at('LeftFoot').translation[2])
    expect(at('LeftHand').translation[0]).toBeGreaterThan(0)
  })

  it('runs each bone down its Y axis with Z forward', () => {
    for (const [from, to] of [
      ['Spine', 'Spine1'],
      ['LeftArm', 'LeftForeArm'],
      ['RightForeArm', 'RightHand'],
      ['LeftUpLeg', 'LeftLeg'],
      ['RightHandIndex1', 'RightHandIndex2'],
    ] as const) {
      const a = at(from)
      const d = at(to).translation.map((v, i) => v - a.translation[i]!)
      const l = Math.hypot(...d)
      expectVec(
        rotate(a.rotation, [0, 1, 0]),
        d.map((v) => v / l),
        9,
      )
    }
    expect(rotate(at('Spine').rotation, [0, 0, 1])[2]).toBeGreaterThan(0.99)
  })

  it('fits a whole rig by itself: spine, neck, both arms and legs, and all ten fingers', () => {
    const suggestion = suggestRig(skeleton)
    expect(suggestion.confirmed).toBe(true)
    const chains = suggestChains(skeleton, suggestion.joints)
    const fingers = chains
      .map(({ id }) => id)
      .filter((id) => /^(thumb|index|middle|ring|pinky)/.test(id))
    expect(fingers.toSorted()).toEqual(
      [
        'index.L',
        'index.R',
        'middle.L',
        'middle.R',
        'pinky.L',
        'pinky.R',
        'ring.L',
        'ring.R',
        'thumb.L',
        'thumb.R',
      ].toSorted(),
    )
    const rig = buildRig(skeleton, suggestion.joints, true, chains)
    expect(rigProblem(skeleton, rig)).toBeUndefined()
    const types = rig.components.map(({ id, type }) => `${id}:${type}`)
    for (const part of [
      'spine:spine',
      'neck:neck',
      'arm.L:limb',
      'arm.R:limb',
      'leg.L:limb',
      'leg.R:limb',
    ])
      expect(types).toContain(part)
  })

  it('gives every joint a fresh id', () => {
    expect(new Set(skeleton.joints.map(({ id }) => id)).size).toBe(skeleton.joints.length)
  })
})

// A small deterministic generator, so a failure always reproduces.
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

describe('random edits', () => {
  it('always leave a sound skeleton that keeps surviving joints in place', () => {
    for (let run = 0; run < 40; run++) {
      const next = random(run + 1)
      const newId = ids()
      let skeleton = humanoidSkeleton(newId)
      for (let step = 0; step < 25; step++) {
        const count = skeleton.joints.length
        const pick = () => Math.floor(next() * count)
        const before = skeleton
        let edit: SkeletonEdit | undefined
        const kind = Math.floor(next() * 5)
        try {
          if (kind === 0) edit = removeJoints(skeleton, [pick(), pick()])
          else if (kind === 1) edit = reparentJoint(skeleton, pick(), next() < 0.1 ? -1 : pick())
          else if (kind === 2) {
            const id = newId()
            edit = addJointAt(skeleton, { id, name: `Extra_${id}`, parent: pick() }, [
              next(),
              next() * 2,
              next(),
            ])
          } else if (kind === 3) {
            const id = newId()
            edit = insertJoint(skeleton, pick(), { id, name: `Split_${id}` }, 0.1 + next() * 0.8)
          } else {
            const joints = [pick(), pick(), pick()]
            edit = orientJoints(skeleton, joints, { aim: '+y', up: '+z', worldUp: [0, 0, 1] })
          }
        } catch (error) {
          // Refusals are fine; anything else is a bug.
          expect(String(error)).toMatch(/at least one|itself|below|root|between/)
          continue
        }
        expect(skeletonProblem(edit.skeleton)).toBeUndefined()
        // Positions survive every edit but a move; rotations survive all but an orient.
        const was = worldRest(before)
        const now = worldRest(edit.skeleton)
        edit.remap.forEach((index, old) => {
          if (index < 0) return
          expect(edit!.skeleton.joints[index]!.id).toBe(before.joints[old]!.id)
          expectVec(now[index]!.translation, was[old]!.translation, 7)
          if (kind !== 4) expectSameRotation(now[index]!.rotation, was[old]!.rotation, 7)
        })
        skeleton = edit.skeleton
      }
    }
  })

  it('keep descendants together under their joint', () => {
    const skeleton = humanoidSkeleton(ids())
    const hand = skeleton.joints.findIndex(({ name }) => name === 'LeftHand')
    expect(descendants(skeleton, hand).size).toBe(21)
  })
})

const jointName = (doc: DilemmaDocument, joint: number) =>
  doc.characters[0]!.skeleton.joints[joint]!.name

function rigged(): DilemmaDocument {
  const skeleton = humanoidSkeleton(ids())
  const suggestion = suggestRig(skeleton)
  const rig = buildRig(
    skeleton,
    suggestion.joints,
    true,
    suggestChains(skeleton, suggestion.joints),
  )
  const index = (name: string) => skeleton.joints.findIndex((joint) => joint.name === name)
  const clip: Clip = {
    id: 'take',
    name: 'Take',
    characterId: 'hero',
    fps: 30,
    start: 0,
    end: 10,
    tracks: [
      { joint: index('LeftHandIndex2'), rotations: { frames: [0], values: [0, 0, 0, 1] } },
      { joint: index('RightHand'), rotations: { frames: [0], values: [0, 0, 0, 1] } },
      { joint: index('LeftHandIndex3'), rotations: { frames: [0], values: [0, 0, 0, 1] } },
    ],
    controls: {
      'neck/look': { frames: [0], values: [0, 1.7, 1] },
      'arm.R/ik': { frames: [0], values: [0, 1, 0] },
    },
  }
  const prop: Clip = {
    id: 'cup-take',
    name: 'Cup',
    characterId: 'cup',
    fps: 30,
    start: 0,
    end: 10,
    tracks: [],
    parents: [
      {
        id: 'grab',
        start: 0,
        end: 5,
        characterId: 'hero',
        joint: index('LeftHandIndex3'),
        offset: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      },
      {
        id: 'hold',
        start: 6,
        end: 10,
        characterId: 'hero',
        joint: index('RightHand'),
        offset: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      },
    ],
  }
  return {
    ...emptyDocument(),
    characters: [
      { id: 'hero', name: 'Hero', source: { uri: SKELETON_SOURCE }, skeleton, rig },
      {
        id: 'cup',
        name: 'Cup',
        source: { uri: 'primitive:cube' },
        skeleton: {
          joints: [{ id: 'object', name: 'Object', parent: -1, rest: rest([0, 0, 0]) }],
        },
      },
    ],
    clips: [clip, prop],
  }
}

describe('the skeleton edit command', () => {
  it('carries keys, rig parts and rides along with the joints, and undoes exactly', () => {
    const doc = rigged()
    const original = structuredClone(doc)
    const index3 = doc.characters[0]!.skeleton.joints.findIndex((j) => j.name === 'LeftHandIndex3')
    const { doc: edited, inverse } = editSkeleton('hero', 'Remove joint', (s) =>
      removeJoints(s, [index3]),
    ).apply(doc)
    const take = edited.clips[0]!
    // The removed joint's keys go; the others still name the same joints.
    expect(take.tracks.map(({ joint }) => jointName(edited, joint))).toEqual([
      'LeftHandIndex2',
      'RightHand',
    ])
    // The index finger chain lost a joint, so it goes with its keys; the arm stays.
    const rig = edited.characters[0]!.rig!
    expect(rig.components.some(({ id }) => id === 'index.L')).toBe(false)
    expect(rig.components.some(({ id }) => id === 'arm.R')).toBe(true)
    expect(Object.keys(take.controls ?? {}).toSorted()).toEqual(['arm.R/ik', 'neck/look'])
    expect(rigProblem(edited.characters[0]!.skeleton, rig)).toBeUndefined()
    // The ride on the removed joint goes; the other follows its joint.
    const spans = edited.clips[1]!.parents!
    expect(spans.map(({ id }) => id)).toEqual(['hold'])
    expect(jointName(edited, spans[0]!.joint)).toBe('RightHand')
    // Undo gives back the very document.
    const undone = inverse.apply(edited)
    expect(undone.doc).toEqual(original)
    // And redo the same edit again.
    expect(undone.inverse.apply(undone.doc).doc).toEqual(edited)
  })

  it('keeps everything on a rename, and drops a limb whose chain a reparent breaks', () => {
    const doc = rigged()
    const s = doc.characters[0]!.skeleton
    const index = (name: string) => s.joints.findIndex((joint) => joint.name === name)
    const renamed = editSkeleton('hero', 'Rename', (sk) =>
      renameJoint(sk, index('LeftHand'), 'LeftWrist'),
    ).apply(doc).doc
    expect(renamed.characters[0]!.rig).toEqual(doc.characters[0]!.rig)
    expect(renamed.clips).toEqual(doc.clips)
    const reparented = editSkeleton('hero', 'Reparent', (sk) =>
      reparentJoint(sk, index('RightForeArm'), index('Spine2')),
    ).apply(doc).doc
    const rig = reparented.characters[0]!.rig
    expect(rig?.components.some(({ id }) => id === 'arm.R') ?? false).toBe(false)
    expect(Object.keys(reparented.clips[0]!.controls ?? {})).not.toContain('arm.R/ik')
  })

  it('refuses an edit that would leave a broken skeleton, and changes nothing', () => {
    const doc = rigged()
    expect(() =>
      editSkeleton('hero', 'Bad', (s) => ({
        skeleton: { joints: s.joints.map((joint) => ({ ...joint, name: 'Same' })) },
        remap: s.joints.map((_, i) => i),
      })).apply(doc),
    ).toThrow(/named Same/)
    expect(() =>
      editSkeleton('hero', 'Bad', (s) => ({ skeleton: s, remap: [] })).apply(doc),
    ).toThrow(/every joint/)
    expect(() => editSkeleton('nobody', 'Bad', (s) => removeJoints(s, [0])).apply(doc)).toThrow(
      /No character/,
    )
  })
})
