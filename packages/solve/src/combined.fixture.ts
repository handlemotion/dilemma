import {
  buildRig,
  type Clip,
  type CurveKey,
  type JointTrack,
  type ParentSpan,
  type Quat,
  type Rig,
  type RigChain,
  type Skeleton,
  type Vec3,
} from '@dilemma/core'
import { parentOffset } from './parenting.ts'
import { solvePose } from './pose.ts'
import {
  compileClip,
  compileSkeleton,
  createPose,
  type CompiledClip,
  type CompiledSkeleton,
} from './skeleton.ts'

/**
 * A scene with every solve feature on at once, for the combined benchmark: a humanoid keyed
 * through three layers, with Bézier curves on every channel control, a look target, two feet
 * mid-blend into and out of contacts, a pinned hand, finger chains, a far reach that makes the
 * body solve run, and a sword carried in the other hand.
 */

const identity: Quat = [0, 0, 0, 1]

/**
 * A humanoid with toes, a three-joint spine, a neck, clavicles and five four-joint fingers per
 * hand: 66 joints, filled up to `count` with face joints and, past 70, a tail and hair.
 */
export function humanoid(count: number) {
  const joints: [parent: number, translation: Vec3][] = []
  const add = (parent: number, translation: Vec3) => joints.push([parent, translation]) - 1
  const run = (parent: number, length: number, step: Vec3) => {
    const chain: number[] = []
    for (let i = 0; i < length; i++) chain.push((parent = add(parent, step)))
    return chain
  }
  const hips = add(-1, [0, 1, 0])
  const legs = [1, -1].map((side) => {
    const thigh = add(hips, [side * 0.1, -0.05, 0])
    const foot = add(add(thigh, [0, -0.42, 0.03]), [0, -0.42, -0.05])
    const toe = add(foot, [0, -0.06, 0.12])
    add(toe, [0, 0, 0.05])
    return { foot, toe }
  })
  const spine = add(hips, [0, 0.1, 0])
  const upperSpine = add(spine, [0, 0.12, 0])
  const chest = add(upperSpine, [0, 0.12, 0])
  const head = add(add(chest, [0, 0.15, 0]), [0, 0.1, 0])
  const arms = [1, -1].map((side) => {
    const shoulder = add(add(chest, [side * 0.03, 0.1, 0]), [side * 0.13, 0, 0])
    const hand = add(add(shoulder, [side * 0.27, 0, -0.03]), [side * 0.25, 0, 0.03])
    const fingers = [0, 1, 2, 3, 4].map((finger) =>
      run(hand, 4, [side * 0.03, -0.004, 0.012 * (finger - 2)]),
    )
    return { hand, fingers }
  })
  // Jaw, eyes and brows, then a tail and hair on a denser rig.
  while (joints.length < Math.min(count, 70)) run(head, 2, [0, 0.03, 0.06])
  const tail = count > 70 ? run(hips, 30, [0, -0.01, -0.04]) : []
  while (joints.length < count) run(head, Math.min(8, count - joints.length), [0, 0.01, -0.02])

  const source: Skeleton = {
    joints: joints.map(([parent, translation], index) => ({
      parent,
      id: `j${index}`,
      name: `j${index}`,
      rest: { translation, rotation: [...identity], scale: [1, 1, 1] },
    })),
  }
  // Each finger's last joint is an end marker, so its chain stops one short.
  const chains: RigChain[] = arms.flatMap(({ fingers }, side) =>
    fingers.map((finger, index) => ({
      id: `finger${index}.${side ? 'R' : 'L'}`,
      name: `Finger ${index}`,
      root: finger[0]!,
      tip: finger[2]!,
    })),
  )
  legs.forEach(({ toe }, side) =>
    chains.push({ id: `toe.${side ? 'R' : 'L'}`, name: 'Toes', root: toe, tip: toe }),
  )
  if (tail.length) chains.push({ id: 'tail', name: 'Tail', root: tail[0]!, tip: tail.at(-1)! })
  const rig = buildRig(
    source,
    {
      'spine/hips': hips,
      'spine/chest': chest,
      'neck/head': head,
      'arm.L/ik': arms[0]!.hand,
      'arm.R/ik': arms[1]!.hand,
      'leg.L/ik': legs[0]!.foot,
      'leg.R/ik': legs[1]!.foot,
    },
    true,
    chains,
  )
  return {
    source,
    rig,
    skeleton: compileSkeleton(source, rig),
    hands: arms.map(({ hand }) => hand),
    feet: legs.map(({ foot }) => foot),
    fingers: arms.flatMap(({ fingers }) => fingers.flatMap((finger) => finger.slice(0, 3))),
    spine: [spine, upperSpine],
  }
}

/** A seeded generator, so every run builds the same clip. */
function generator(seed: number) {
  let state = seed
  return () => ((state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
}

/** A rotation of up to `radians` about a random axis. */
function smallTurn(random: () => number, radians: number): number[] {
  const axis = [random(), random(), random()]
  const length = Math.hypot(...axis) || 1
  const half = (random() * radians) / 2
  return [...axis.map((value) => (value / length) * Math.sin(half)), Math.cos(half)]
}

/** Keys on every joint every `step` frames, as an imported or baked clip has. */
function sampledTracks(source: Skeleton, seed: number, step: number, radians: number) {
  const random = generator(seed)
  const frames = Array.from({ length: Math.floor(120 / step) + 1 }, (_, i) => i * step)
  return source.joints.map(({ rest }, joint): JointTrack => ({
    joint,
    rotations: { frames, values: frames.flatMap(() => smallTurn(random, radians)) },
    translations: { frames, values: frames.flatMap(() => rest.translation) },
  }))
}

/** Bézier keys with automatic tangents through `values` at frames 0, 30, 60, 90 and 120. */
function bezier(values: readonly number[]): CurveKey[] {
  return values.map((value, i) => ({ frame: i * 30, value, interpolation: 'bezier' }))
}

/** Bézier keys with weighted tangents, whose uneven handles need the curve's time solve. */
function weighted(values: readonly number[]): CurveKey[] {
  return values.map((value, i) => ({
    frame: i * 30,
    value,
    interpolation: 'bezier',
    tangent: { mode: 'free', inDx: -18, inDy: 2, outDx: 4, outDy: -3 },
  }))
}

function curves(x: CurveKey[], y: CurveKey[], z: CurveKey[]) {
  return { curves: [x, y, z] as [CurveKey[], CurveKey[], CurveKey[]] }
}

const auto = (x: number[], y: number[], z: number[]) => curves(bezier(x), bezier(y), bezier(z))

/** A far reach for the right hand, well past the arm's length, so the body solve runs. */
export const REACH: Vec3 = [-0.95, 1.3, 0.35]
const LEFT_PIN: Vec3 = [0.45, 1.2, 0.25]
/** Frames inside both feet's blends: the left settles into its plant, the right lets go. */
export const FRAMES = Array.from({ length: 13 }, (_, i) => 12 + i * 0.5)

/** Every solve feature at once: control curves, three layers, look, contacts, a pin, fingers. */
function everything(rig: ReturnType<typeof humanoid>): Clip {
  const { source, fingers, spine } = rig
  const random = generator(7)
  const five = (scale: number) => [0, 1, 2, 3, 4].map(() => random() * scale)
  // The editing pass curls each finger joint about Z alone, so X and Y come from the layers.
  const editing: JointTrack[] = [
    ...fingers.map((joint) => ({ joint, rotations: curves([], [], bezier(five(40))) })),
    ...spine.map((joint) => ({
      joint,
      rotations: curves(weighted(five(12)), weighted(five(8)), weighted(five(6))),
    })),
  ]
  return {
    id: 'everything',
    name: 'Everything',
    characterId: 'hero',
    fps: 30,
    start: 0,
    end: 120,
    layers: [
      {
        id: 'mocap',
        name: 'Mocap',
        muted: false,
        weight: 0.6,
        tracks: sampledTracks(source, 11, 1, 0.3),
      },
      {
        id: 'polish',
        name: 'Polish',
        muted: false,
        mode: 'additive',
        weight: 0.4,
        tracks: sampledTracks(source, 12, 4, 0.15),
      },
    ],
    tracks: editing,
    controls: {
      'spine/hips': auto(
        [0, 0.02, -0.01, 0.03, 0],
        [1, 0.97, 0.95, 0.98, 1],
        [0, 0.05, 0.1, 0.05, 0],
      ),
      'spine/chest': auto([0, 8, 12, 6, 0], [0, -10, 5, 12, 0], [0, 4, -6, 3, 0]),
      'neck/head': auto([0, -6, 4, 8, 0], [0, 15, -10, 5, 0], [0, 2, 3, -4, 0]),
      'arm.L/ik': auto(
        [0.6, 0.55, 0.5, 0.55, 0.6],
        [1.3, 1.25, 1.2, 1.25, 1.3],
        [0, 0.1, 0.2, 0.1, 0],
      ),
      // Equal keys with automatic tangents hold the hand's target at the far reach to frame 60.
      'arm.R/ik': auto(
        [REACH[0], REACH[0], REACH[0], -0.9, -0.7],
        [REACH[1], REACH[1], REACH[1], 1.3, 1.3],
        [REACH[2], REACH[2], REACH[2], 0.3, 0],
      ),
      'leg.L/ik': auto(
        [0.1, 0.12, 0.1, 0.08, 0.1],
        [0.12, 0.25, 0.12, 0.2, 0.12],
        [0, 0.2, 0.3, 0.1, 0],
      ),
      'leg.R/ik': auto(
        [-0.1, -0.1, -0.12, -0.1, -0.1],
        [0.12, 0.2, 0.12, 0.25, 0.12],
        [0, -0.2, -0.1, 0.1, 0],
      ),
      'arm.L/pole': auto(
        [0.4, 0.4, 0.45, 0.4, 0.4],
        [1.2, 1.1, 1.2, 1.1, 1.2],
        [-0.4, -0.4, -0.3, -0.4, -0.4],
      ),
      'arm.R/pole': auto(
        [-0.4, -0.4, -0.45, -0.4, -0.4],
        [1.2, 1.1, 1.2, 1.1, 1.2],
        [-0.4, -0.4, -0.3, -0.4, -0.4],
      ),
      'leg.L/pole': auto(
        [0.1, 0.12, 0.1, 0.12, 0.1],
        [0.55, 0.55, 0.6, 0.55, 0.55],
        [0.5, 0.5, 0.6, 0.5, 0.5],
      ),
      'leg.R/pole': auto(
        [-0.1, -0.12, -0.1, -0.12, -0.1],
        [0.55, 0.55, 0.6, 0.55, 0.55],
        [0.5, 0.5, 0.6, 0.5, 0.5],
      ),
      'neck/look': auto([-0.5, 0.8, 0.2, -0.3, 0], [1.6, 1.8, 1.5, 1.7, 1.6], [1, 0.8, 1.2, 1, 1]),
    },
    lookWeight: [
      { frame: 0, value: 0.3, interpolation: 'bezier' },
      { frame: 30, value: 0.9, interpolation: 'bezier' },
      { frame: 120, value: 0.6, interpolation: 'bezier' },
    ],
    pins: { 'arm.L/ik': { position: LEFT_PIN, rotation: [...identity] } },
    contacts: [
      {
        id: 'plant',
        effector: 'leg.L/ik',
        start: 20,
        end: 60,
        blendIn: 12,
        anchor: { position: [0.1, 0.12, 0.05], rotation: [...identity] },
      },
      {
        id: 'lift',
        effector: 'leg.R/ik',
        start: 0,
        end: 8,
        blendOut: 12,
        anchor: { position: [-0.1, 0.12, -0.05], rotation: [...identity] },
      },
    ],
  }
}

/** A sword: grip, blade and tip. */
const sword: Skeleton = {
  joints: [
    ['grip', -1, [-0.7, 1.3, 0.1]],
    ['blade', 0, [0, 0.1, 0]],
    ['tip', 1, [0, 0.8, 0]],
  ].map(([name, parent, translation]) => ({
    id: name as string,
    name: name as string,
    parent: parent as number,
    rest: { translation: translation as Vec3, rotation: [...identity], scale: [1, 1, 1] },
  })),
}

export interface Scene {
  skeleton: CompiledSkeleton
  clip: CompiledClip
  /** The sword, which rides on `hand` for the whole shot. */
  prop: CompiledSkeleton
  propClip: CompiledClip
  hand: number
  spine: readonly number[]
  /** The humanoid as the document has it, for compiling its collisions. */
  character: { source: { uri: string }; skeleton: Skeleton; rig: Rig }
}

export function scene(count: number): Scene {
  const rig = humanoid(count)
  const { skeleton } = rig
  const clip = compileClip(everything(rig), skeleton)
  const prop = compileSkeleton(sword)
  const hand = rig.hands[1]!
  // Pick the sword up where it rests at frame 0, the way a parent key captures its offset.
  const pose = createPose(skeleton)
  solvePose(skeleton, clip, 0, pose)
  const grip = createPose(prop)
  solvePose(prop, null, 0, grip)
  const offset = new Float64Array(7)
  parentOffset(pose.world, hand, grip.local, offset)
  const span: ParentSpan = {
    id: 'carry',
    start: 0,
    end: 120,
    characterId: 'hero',
    joint: hand,
    offset: {
      position: [...offset.subarray(0, 3)] as Vec3,
      rotation: [...offset.subarray(3)] as Quat,
    },
  }
  const propClip = compileClip(
    {
      id: 'sword',
      name: 'Sword',
      characterId: 'sword',
      fps: 30,
      start: 0,
      end: 120,
      tracks: [],
      parents: [span],
    },
    prop,
  )
  return {
    skeleton,
    clip,
    prop,
    propClip,
    hand,
    spine: rig.spine,
    character: { source: { uri: 'hero.glb' }, skeleton: rig.source, rig: rig.rig },
  }
}
