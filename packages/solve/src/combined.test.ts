import { describe, expect, it } from 'vitest'
import { FRAMES, REACH, scene, type Scene } from './combined.fixture.ts'
import type { Collision } from '@dilemma/core'
import { collide, compileCollisions, type Collider } from './collide.ts'
import { placeOnParent } from './parenting.ts'
import { solvePose } from './pose.ts'
import {
  compileSkeleton,
  CONTROL_KINDS,
  WORLD_STRIDE,
  controlIndex,
  createPose,
  type CompiledSkeleton,
  type Pose,
} from './skeleton.ts'

const scenes = { 70: scene(70), 150: scene(150) }

/** Solve the character, then ride the sword on its hand, as the viewport does each frame. */
function frameOf({ skeleton, clip, prop, propClip }: Scene, pose: Pose, carried: Pose) {
  const parentPose = () => pose
  return (frame: number) => {
    solvePose(skeleton, clip, frame, pose)
    solvePose(prop, propClip, frame, carried)
    return placeOnParent(prop, propClip, frame, carried, parentPose)
  }
}

/**
 * Median time per call in ms over batches, after a warm-up. A median of batches, unlike one
 * long mean, shrugs off a garbage collection or a busy machine landing in a single batch.
 */
function medianMs(run: (i: number) => void, batches = 31, size = 40): number {
  for (let i = 0; i < 1000; i++) run(i)
  const times: number[] = []
  for (let b = 0; b < batches; b++) {
    const start = performance.now()
    for (let i = 0; i < size; i++) run(b * size + i)
    times.push((performance.now() - start) / size)
  }
  times.sort((a, b) => a - b)
  return times[times.length >> 1]!
}

/**
 * The fewest bytes the heap grew by over a window of `calls` calls, from up to `windows`
 * windows with no garbage collection in them, since a collection hides what the calls
 * allocated. Null when every window saw a collection, which steady allocation causes: an idle
 * young generation doesn't fill up. Later windows let the compiler finish optimizing first.
 */
async function heapGrowth(run: (i: number) => void, calls: number, windows = 4) {
  let least: number | null = null
  for (let window = 0; window < windows; window++) {
    let collections = 0
    const observer = new PerformanceObserver((list) => (collections += list.getEntries().length))
    observer.observe({ entryTypes: ['gc'] })
    const before = process.memoryUsage().heapUsed
    for (let i = 0; i < calls; i++) run(i)
    const after = process.memoryUsage().heapUsed
    // Collection entries arrive asynchronously, so let them land before reading the count.
    await new Promise((resolve) => setTimeout(resolve, 20))
    observer.disconnect()
    if (!collections) least = Math.min(least ?? Infinity, after - before)
    if (least !== null && least < 32_000) break
  }
  return least
}

/** The controls with channels of their own, by control index; FK rings key joint tracks. */
function channelControls(skeleton: CompiledSkeleton): number[] {
  return skeleton.controlIds.flatMap((_, index) =>
    CONTROL_KINDS[skeleton.kinds[index]!] === 'fk' ? [] : [index],
  )
}

describe('the full solve with every feature on at once', () => {
  it.each([70, 150] as const)('turns every feature on in the %i-joint scene', (count) => {
    const source = scenes[count]
    const { skeleton, clip, prop, hand } = source
    expect(skeleton.count).toBe(count)
    // Three layers: an override at 0.6, an additive layer at 0.4 and the editing pass.
    expect(clip.layers.map(({ additive, weight }) => [additive, weight])).toEqual([
      [false, 0.6],
      [true, 0.4],
    ])
    expect(clip.tracks.length).toBeGreaterThan(0)
    // Curves on hips, chest, head, the four targets, the four bends and the look target.
    const channels = channelControls(skeleton)
    expect(channels).toHaveLength(12)
    for (const index of channels) expect(clip.controls[index]?.curves).toBeDefined()
    expect(clip.lookWeight).not.toBeNull()
    // Finger chains have rings of their own.
    expect(controlIndex(skeleton, 'finger1.L/3')).toBeGreaterThan(0)

    const pose = createPose(skeleton)
    const carried = createPose(prop)
    const solve = frameOf(source, pose, carried)
    for (const frame of FRAMES) {
      expect(solve(frame)).toBe(true)
      // The left hand is pinned, and both feet are partway through their blends.
      expect(pose.pinWeights[skeleton.effectors.indexOf('arm.L/ik')]).toBe(1)
      for (const foot of ['leg.L/ik', 'leg.R/ik'] as const) {
        expect(pose.pinWeights[skeleton.effectors.indexOf(foot)]).toBeGreaterThan(0)
        expect(pose.pinWeights[skeleton.effectors.indexOf(foot)]).toBeLessThan(1)
      }
      expect(pose.look.weight).toBeGreaterThan(0)
      expect(pose.look.weight).toBeLessThan(1)
      // The hand's target is past its arm's length, so the body solve leans the torso in.
      const target = pose.targets[skeleton.effectors.indexOf('arm.R/ik')]!
      // The Bézier sum between equal keys rounds in the last bits.
      REACH.forEach((value, axis) => expect(target[axis]).toBeCloseTo(value, 12))
      expect(pose.body.parameters.some((value) => value !== 0)).toBe(true)
      expect(pose.local).not.toEqual(pose.controlLocal)
      const h = hand * WORLD_STRIDE + 12
      expect(
        Math.hypot(
          pose.world[h]! - REACH[0],
          pose.world[h + 1]! - REACH[1],
          pose.world[h + 2]! - REACH[2],
        ),
      ).toBeLessThan(0.06)
    }
  })

  it('gives the same pose for the same frame, whatever was solved before', () => {
    const source = scenes[70]
    const fresh = FRAMES.map((frame) => {
      const pose = createPose(source.skeleton)
      const carried = createPose(source.prop)
      frameOf(source, pose, carried)(frame)
      return [...pose.world, ...pose.controlPositions, ...carried.world]
    })
    const pose = createPose(source.skeleton)
    const carried = createPose(source.prop)
    const solve = frameOf(source, pose, carried)
    const reused = FRAMES.toReversed().map((frame) => {
      solve(frame)
      return [...pose.world, ...pose.controlPositions, ...carried.world]
    })
    expect(reused.toReversed()).toEqual(fresh)
  })

  it('solves the 70-joint scene and carries the prop in under 2 ms a frame', () => {
    const source = scenes[70]
    const solve = frameOf(source, createPose(source.skeleton), createPose(source.prop))
    expect(medianMs((i) => solve(FRAMES[i % FRAMES.length]!))).toBeLessThan(2)
  })

  it('solves the 150-joint scene and carries the prop in under 2 ms a frame', () => {
    // The 2 ms is the solve's share of a frame, and a denser rig doesn't make the frame longer,
    // so a 150-joint production rig gets the same budget. Sampling and composing grow with the
    // joints while the limb and body solves don't, so it costs about twice the 70-joint scene.
    const source = scenes[150]
    const solve = frameOf(source, createPose(source.skeleton), createPose(source.prop))
    expect(medianMs((i) => solve(FRAMES[i % FRAMES.length]!))).toBeLessThan(2)
  })

  it.each([70, 150] as const)(
    'allocates nothing over 10,000 frames of the %i-joint scene',
    async (count) => {
      const source = scenes[count]
      const solve = frameOf(source, createPose(source.skeleton), createPose(source.prop))
      // Mixed elements hold the frames as numbers already on the heap. Read from a number
      // array, each fractional frame would be boxed for the call: the caller's allocation.
      const frames: unknown[] = [...FRAMES, 'end']
      const run = (i: number) => solve(frames[i % FRAMES.length] as number)
      for (let i = 0; i < 10_000; i++) run(i)
      const growth = await heapGrowth(run, 10_000)
      // One boxed number a frame would grow the heap by 160 kB. The 32 kB allowed covers the
      // measurement's own objects and code the compiler installs late.
      expect(growth).not.toBeNull()
      expect(growth!).toBeLessThan(32_000)
    },
    // Up to 50,000 solves: the warm-up and four windows. At CI runner speed, well under a
    // millisecond each, that is most of a minute.
    90_000,
  )
})

/**
 * Every finger of both hands wraps a ball held at the right hand's reach, and both feet and
 * their toes keep out of the ground, after the full solve.
 */
function collidingFrameOf(source: Scene, pose: Pose, carried: Pose) {
  const solve = frameOf(source, pose, carried)
  const parts = source.character.rig.components
  const fingers = parts.filter(({ id }) => id.startsWith('finger')).map(({ id }) => id)
  const collisions: Collision[] = [
    {
      id: 'grip',
      parts: fingers,
      target: { kind: 'object', id: 'ball' },
      mode: 'wrap',
      thickness: 0.01,
    },
    {
      id: 'floor',
      parts: ['leg.L', 'leg.R', 'toe.L', 'toe.R'],
      target: { kind: 'ground', height: 0.02 },
      mode: 'push',
      thickness: 0.01,
    },
  ]
  const compiled = compileCollisions({ collisions }, source.character, source.skeleton)
  const ballSkeleton = compileSkeleton({
    joints: [
      {
        id: 'ball',
        name: 'ball',
        parent: -1,
        // Just past the right hand's fingers, a little below them.
        rest: {
          translation: [REACH[0] - 0.07, REACH[1] - 0.05, REACH[2]],
          rotation: [0, 0, 0, 1],
          scale: [0.08, 0.08, 0.08],
        },
      },
    ],
  })
  const ball: Collider = { shape: 'sphere', pose: createPose(ballSkeleton) }
  solvePose(ballSkeleton, null, 0, ball.pose)
  const objects = () => ball
  return (frame: number) => {
    solve(frame)
    return collide(source.skeleton, compiled, frame, pose, objects)
  }
}

describe('the full solve with collisions on top', () => {
  it('wraps the fingers and keeps the feet up, the same way every time', () => {
    const source = scenes[70]
    const pose = createPose(source.skeleton)
    const solve = collidingFrameOf(source, pose, createPose(source.prop))
    expect(FRAMES.map((frame) => solve(frame)).every(Boolean)).toBe(true)
    // The right hand's fingers curl around the ball: they differ from the plain solve.
    const plain = createPose(source.skeleton)
    const fingers = source.character.rig.components
      .filter(({ id }) => id.startsWith('finger') && id.endsWith('.R'))
      .flatMap(({ joints }) => joints)
    for (const frame of FRAMES) {
      solve(frame)
      solvePose(source.skeleton, source.clip, frame, plain)
      const moved = fingers.filter((joint) =>
        [0, 1, 2, 3].some(
          (i) =>
            Math.abs(pose.local[joint * 10 + 3 + i]! - plain.local[joint * 10 + 3 + i]!) > 1e-4,
        ),
      )
      expect(moved.length).toBeGreaterThan(5)
    }
    const first = FRAMES.map((frame) => (solve(frame), [...pose.world]))
    const again = FRAMES.toReversed().map((frame) => (solve(frame), [...pose.world]))
    expect(again.toReversed()).toEqual(first)
    for (const value of pose.world) expect(Number.isFinite(value)).toBe(true)
  })

  it('solves the 70-joint scene with collisions in under 2 ms a frame', () => {
    const source = scenes[70]
    const solve = collidingFrameOf(source, createPose(source.skeleton), createPose(source.prop))
    expect(medianMs((i) => solve(FRAMES[i % FRAMES.length]!))).toBeLessThan(2)
  })

  it('allocates nothing over 10,000 frames with collisions', async () => {
    const source = scenes[70]
    const solve = collidingFrameOf(source, createPose(source.skeleton), createPose(source.prop))
    const frames: unknown[] = [...FRAMES, 'end']
    const run = (i: number) => solve(frames[i % FRAMES.length] as number)
    for (let i = 0; i < 10_000; i++) run(i)
    const growth = await heapGrowth(run, 10_000)
    expect(growth).not.toBeNull()
    expect(growth!).toBeLessThan(32_000)
  }, 90_000)
})
