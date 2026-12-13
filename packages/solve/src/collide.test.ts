import type { Character, Clip, Collision, Quat, Rig, Skeleton, Vec3 } from '@dilemma/core'
import { describe, expect, it } from 'vitest'
import { collide, compileCollisions, type Collider } from './collide.ts'
import { solvePose } from './pose.ts'
import { WORLD_STRIDE, compileClip, compileSkeleton, createPose, type Pose } from './skeleton.ts'

const identity: Quat = [0, 0, 0, 1]

function zTurn(degrees: number): Quat {
  const half = (degrees * Math.PI) / 360
  return [0, 0, Math.sin(half), Math.cos(half)]
}

function skeleton(joints: [parent: number, translation: Vec3, rotation?: Quat][]): Skeleton {
  return {
    joints: joints.map(([parent, translation, rotation = identity], i) => ({
      id: `j${i}`,
      name: `j${i}`,
      parent,
      rest: { translation, rotation: [...rotation], scale: [1, 1, 1] },
    })),
  }
}

function character(id: string, source: Skeleton, rig?: Rig, uri = `${id}.glb`): Character {
  return { id, name: id, source: { uri }, skeleton: source, ...(rig ? { rig } : {}) }
}

/** A hand at 1 m with one finger along +X that curls a little toward -Y in its rest pose. */
const hand = character(
  'hand',
  skeleton([
    [-1, [0, 1, 0]],
    [0, [0.04, 0, 0], zTurn(-8)],
    [1, [0.03, 0, 0], zTurn(-8)],
    [2, [0.025, 0, 0], zTurn(-8)],
    [3, [0.02, 0, 0]],
  ]),
  {
    confirmed: true,
    components: [{ id: 'index', type: 'chain', name: 'Index', joints: [1, 2, 3] }],
  },
)

/** A leg standing on the ground: ankle 8 cm up, ball 2 cm up, toe tip on the ground. */
const legs = character(
  'legs',
  skeleton([
    [-1, [0, 1, 0]],
    [0, [0.1, -0.05, 0]],
    [1, [0, -0.45, 0.02]],
    [2, [0, -0.42, -0.02]],
    [3, [0, -0.06, 0.12]],
    [4, [0, -0.02, 0.05]],
  ]),
  {
    confirmed: true,
    components: [
      { id: 'spine', type: 'spine', name: 'Spine', joints: [0] },
      { id: 'leg', type: 'limb', name: 'Leg', joints: [1, 2, 3], end: 'foot' },
    ],
  },
)

function object(id: string, uri: string, translation: Vec3, scale: number): Character {
  const source = skeleton([[-1, translation]])
  source.joints[0]!.rest.scale = [scale, scale, scale]
  return character(id, source, undefined, uri)
}

function solved(who: Character, clip?: Clip) {
  const compiled = compileSkeleton(who.skeleton, who.rig)
  const pose = createPose(compiled)
  solvePose(compiled, clip ? compileClip(clip, compiled) : null, 0, pose)
  return { skeleton: compiled, pose }
}

function colliderOf(who: Character): Collider {
  const shape = who.source.uri === 'primitive:sphere' ? 'sphere' : 'box'
  return { shape, pose: solved(who).pose }
}

const collision = (extra: Partial<Collision>): Collision => ({
  id: 'c',
  parts: ['index'],
  target: { kind: 'object', id: 'ball' },
  mode: 'wrap',
  thickness: 0.008,
  ...extra,
})

const at = (pose: Pose, joint: number): Vec3 => {
  const o = joint * WORLD_STRIDE + 12
  return [pose.world[o]!, pose.world[o + 1]!, pose.world[o + 2]!]
}
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => a.map((v, i) => v + (b[i]! - v) * t) as Vec3
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** The finger's segments, sampled finely, and how far each sample is from the sphere's surface. */
function fingerGaps(pose: Pose, center: Vec3, radius: number): number[] {
  const gaps: number[] = []
  for (let joint = 1; joint <= 3; joint++) {
    for (let t = 0.25; t <= 1; t += 0.25)
      gaps.push(distance(lerp(at(pose, joint), at(pose, joint + 1), t), center) - radius)
  }
  return gaps
}

function apply(
  who: Character,
  collisions: Collision[],
  objects: Character[] = [],
  clip?: Clip,
  frame = 0,
) {
  const { skeleton: compiled, pose } = solved(who, clip)
  const before = pose.world.slice()
  const compiledCollisions = compileCollisions({ collisions }, who, compiled)
  const colliders = new Map(objects.map((entry) => [entry.id, colliderOf(entry)]))
  const changed = collide(
    compiled,
    compiledCollisions,
    frame,
    pose,
    (id) => colliders.get(id) ?? null,
  )
  return { pose, before, changed, compiled }
}

describe('collide', () => {
  const center: Vec3 = [0.075, 0.95, 0]
  const ball = object('ball', 'primitive:sphere', center, 0.07)

  it('wraps a finger around a sphere until each segment touches it', () => {
    const { pose, before, changed } = apply(hand, [collision({})], [ball])
    expect(changed).toBe(true)
    const gaps = fingerGaps(pose, center, 0.035)
    // Nothing passes into the finger's thickness, and the finger ends up touching.
    expect(Math.min(...gaps)).toBeGreaterThan(0.008 - 1e-3)
    expect(Math.min(...gaps)).toBeLessThan(0.008 + 2e-3)
    // The tip curled down toward the ball.
    expect(at(pose, 4)[1]).toBeLessThan(before[4 * WORLD_STRIDE + 13]!)
    // The hand itself never moves.
    expect(at(pose, 0)).toEqual([0, 1, 0])
  })

  it('pushes a finger out of a sphere it starts inside, without wrapping in push mode', () => {
    const inside = object('ball', 'primitive:sphere', [0.085, 0.98, 0], 0.07)
    const { pose: start } = solved(hand)
    expect(Math.min(...fingerGaps(start, [0.085, 0.98, 0], 0.035))).toBeLessThan(0)
    const { pose, changed } = apply(hand, [collision({ mode: 'push' })], [inside])
    expect(changed).toBe(true)
    expect(Math.min(...fingerGaps(pose, [0.085, 0.98, 0], 0.035))).toBeGreaterThan(0.008 - 1e-3)
  })

  it('leaves a finger alone when the object is out of its reach, or the weight is 0', () => {
    const far = object('ball', 'primitive:sphere', [2, 0, 0], 0.07)
    const away = apply(hand, [collision({})], [far])
    expect(away.changed).toBe(false)
    expect(away.pose.world).toEqual(away.before)
    const off = apply(
      hand,
      [collision({ weight: [{ frame: 0, value: 0, interpolation: 'linear' }] })],
      [ball],
    )
    expect(off.changed).toBe(false)
    expect(off.pose.world).toEqual(off.before)
    // A target that isn't in the scene is skipped.
    const missing = apply(hand, [collision({})], [])
    expect(missing.changed).toBe(false)
  })

  it('blends by its keyed weight', () => {
    const weight = [
      { frame: 0, value: 0, interpolation: 'linear' as const },
      { frame: 10, value: 1, interpolation: 'linear' as const },
    ]
    const tip = (frame: number) =>
      at(apply(hand, [collision({ weight })], [ball], undefined, frame).pose, 4)[1]
    const [open, half, closed] = [tip(0), tip(5), tip(10)]
    expect(half).toBeLessThan(open)
    expect(half).toBeGreaterThan(closed)
  })

  it('wraps around a box and pushes out of one', () => {
    const box = object('box', 'primitive:cube', [0.07, 0.93, 0], 0.08)
    const { pose } = apply(hand, [collision({ target: { kind: 'object', id: 'box' } })], [box])
    // Every sample stays above the box's top face, at y 0.97, by about the thickness.
    for (let joint = 1; joint <= 3; joint++) {
      for (let t = 0.25; t <= 1; t += 0.25) {
        const [x, y] = lerp(at(pose, joint), at(pose, joint + 1), t)
        if (x > 0.03 && x < 0.11) expect(y).toBeGreaterThan(0.97 + 0.008 - 1e-3)
      }
    }
    expect(at(pose, 4)[1]).toBeLessThan(0.99)
  })

  it('keeps a foot and its toes above the ground, with the leg solving to it', () => {
    // The hips drop 20 cm, which would put the ankle 12 cm under the ground.
    const crouch: Clip = {
      id: 'crouch',
      name: 'crouch',
      characterId: 'legs',
      fps: 30,
      start: 0,
      end: 10,
      tracks: [{ joint: 0, translations: { frames: [0], values: [0, 0.8, 0] } }],
    }
    const ground = collision({
      parts: ['leg'],
      target: { kind: 'ground', height: 0 },
      mode: 'push',
      thickness: 0,
    })
    const { pose: sunk } = solved(legs, crouch)
    expect(at(sunk, 3)[1]).toBeCloseTo(-0.12, 6)
    const { pose, changed } = apply(legs, [ground], [], crouch)
    expect(changed).toBe(true)
    // The ankle keeps its 8 cm and the toe its place on the ground, and the knee bends for it.
    expect(at(pose, 3)[1]).toBeCloseTo(0.08, 4)
    expect(at(pose, 5)[1]).toBeGreaterThan(-1e-3)
    expect(distance(at(pose, 1), at(pose, 2))).toBeCloseTo(distance(at(sunk, 1), at(sunk, 2)), 9)
    // The foot keeps its world rotation: its ball stays 12 cm ahead of the ankle.
    expect(at(pose, 4)[2] - at(pose, 3)[2]).toBeCloseTo(0.12, 6)
    // A raised ground lifts it further, and thickness adds a sole.
    const raised = apply(
      legs,
      [{ ...ground, target: { kind: 'ground', height: 0.1 }, thickness: 0.01 }],
      [],
      crouch,
    )
    expect(at(raised.pose, 3)[1]).toBeCloseTo(0.19, 4)
  })

  it('tilts a foot pointing into the ground up at the ankle', () => {
    // The foot points 50 degrees down, its toe 7 cm under the ground.
    const point: Clip = {
      id: 'point',
      name: 'point',
      characterId: 'legs',
      fps: 30,
      start: 0,
      end: 10,
      tracks: [
        {
          joint: 3,
          rotations: {
            frames: [0],
            values: [Math.sin((50 * Math.PI) / 360), 0, 0, Math.cos((50 * Math.PI) / 360)],
          },
        },
      ],
    }
    const { pose: sunk } = solved(legs, point)
    expect(at(sunk, 5)[1]).toBeLessThan(-0.05)
    const ground = collision({
      parts: ['leg'],
      target: { kind: 'ground', height: 0 },
      mode: 'push',
      thickness: 0,
    })
    const { pose } = apply(legs, [ground], [], point)
    expect(at(pose, 4)[1]).toBeGreaterThan(0.02 - 1e-3)
    expect(at(pose, 5)[1]).toBeGreaterThan(-1e-3)
  })

  it('stands a character in its rest pose on the ground without moving it', () => {
    const ground = collision({
      parts: ['leg'],
      target: { kind: 'ground', height: 0 },
      mode: 'wrap',
      thickness: 0,
    })
    const { pose, before, changed } = apply(legs, [ground])
    expect(changed).toBe(false)
    expect(pose.world).toEqual(before)
  })

  it('lifts a cube or a sphere that sinks into the ground', () => {
    for (const [uri, scale, bottom] of [
      ['primitive:cube', 0.5, 0.25],
      ['primitive:sphere', 0.5, 0.25],
    ] as const) {
      const sunk = object('prop', uri, [0, 0.1, 0], scale)
      const lifted = apply(sunk, [
        collision({ parts: [], target: { kind: 'ground', height: 0 }, mode: 'push', thickness: 0 }),
      ])
      expect(lifted.changed).toBe(true)
      expect(at(lifted.pose, 0)[1]).toBeCloseTo(bottom, 9)
    }
    // A cube turned 45 degrees about Z reaches lower, by half its diagonal.
    const turned = object('prop', 'primitive:cube', [0, 0.1, 0], 1)
    turned.skeleton.joints[0]!.rest.rotation = zTurn(45)
    const lifted = apply(turned, [
      collision({ parts: [], target: { kind: 'ground', height: 0 }, mode: 'push', thickness: 0 }),
    ])
    expect(at(lifted.pose, 0)[1]).toBeCloseTo(Math.SQRT1_2, 9)
  })

  it('survives degenerate input: a sphere of no size, a zero-length bone, a finger aimed into a face', () => {
    const point = object('ball', 'primitive:sphere', center, 0)
    expect(() => apply(hand, [collision({})], [point])).not.toThrow()
    const stub = character(
      'stub',
      skeleton([
        [-1, [0, 0.01, 0]],
        [0, [0, 0, 0]],
        [1, [0, -0.05, 0]],
      ]),
      {
        confirmed: true,
        components: [{ id: 'index', type: 'chain', name: 'Stub', joints: [1, 2] }],
      },
    )
    const { pose } = apply(stub, [
      collision({ target: { kind: 'ground', height: 0 }, mode: 'push' }),
    ])
    for (const value of pose.world) expect(Number.isFinite(value)).toBe(true)
    // The chain points straight down into the ground and still comes out of it.
    expect(at(pose, 2)[1]).toBeGreaterThan(-1e-3)
  })

  it('gives the same pose for the same input every time', () => {
    const first = apply(hand, [collision({})], [ball]).pose.world
    for (let i = 0; i < 3; i++)
      expect(apply(hand, [collision({})], [ball]).pose.world).toEqual(first)
  })
})
