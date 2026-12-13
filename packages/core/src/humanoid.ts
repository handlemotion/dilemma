import type { Skeleton, Vec3 } from './document.ts'
import { addJointAt, mirrorSkeletonJoints, orientJoints } from './skeleton.ts'

/**
 * A humanoid skeleton to start a rig from, in a T-pose facing +Z with its feet on the ground.
 * Names follow the common game-engine convention (Hips, Spine, LeftArm, LeftHandIndex1), so
 * `suggestRig` and `suggestChains` fit arms, legs, spine, neck and fingers without help. Each
 * bone's Y axis runs down it and Z faces forward, the convention glTF tools and Blender use.
 * Elbows and knees bend a little at rest so the limbs know which way they bend.
 */

/** The height the template is drawn at, to the top of the head, in meters. */
export const HUMANOID_HEIGHT = 1.8

type Placement = [name: string, parent: string | null, position: Vec3]

const FINGERS: [name: string, base: Vec3, step: Vec3][] = [
  ['Thumb', [0.035, -0.02, 0.035], [0.024, -0.006, 0.02]],
  ['Index', [0.09, 0, 0.026], [0.038, -0.004, 0.001]],
  ['Middle', [0.095, 0, 0.003], [0.042, -0.004, 0]],
  ['Ring', [0.09, -0.002, -0.019], [0.037, -0.004, -0.001]],
  ['Pinky', [0.08, -0.004, -0.038], [0.03, -0.004, -0.002]],
]

function placements(): Placement[] {
  const hand: Vec3 = [0.72, 1.46, -0.01]
  const list: Placement[] = [
    ['Hips', null, [0, 1.0, 0]],
    ['Spine', 'Hips', [0, 1.1, 0]],
    ['Spine1', 'Spine', [0, 1.22, 0]],
    ['Spine2', 'Spine1', [0, 1.34, 0]],
    ['Neck', 'Spine2', [0, 1.52, 0]],
    ['Head', 'Neck', [0, 1.62, 0.02]],
    ['HeadTop_End', 'Head', [0, HUMANOID_HEIGHT, 0.02]],
    ['LeftShoulder', 'Spine2', [0.06, 1.47, 0]],
    ['LeftArm', 'LeftShoulder', [0.17, 1.46, -0.02]],
    ['LeftForeArm', 'LeftArm', [0.45, 1.46, -0.045]],
    ['LeftHand', 'LeftForeArm', hand],
  ]
  for (const [finger, base, step] of FINGERS) {
    let parent = 'LeftHand'
    let at: Vec3 = [hand[0] + base[0], hand[1] + base[1], hand[2] + base[2]]
    for (let segment = 1; segment <= 4; segment++) {
      const name = `LeftHand${finger}${segment}`
      list.push([name, parent, at])
      parent = name
      at = [at[0] + step[0], at[1] + step[1], at[2] + step[2]]
    }
  }
  list.push(
    ['LeftUpLeg', 'Hips', [0.09, 0.95, 0]],
    ['LeftLeg', 'LeftUpLeg', [0.1, 0.52, 0.025]],
    ['LeftFoot', 'LeftLeg', [0.11, 0.09, -0.02]],
    ['LeftToeBase', 'LeftFoot', [0.11, 0.02, 0.1]],
    ['LeftToe_End', 'LeftToeBase', [0.11, 0.02, 0.18]],
  )
  return list
}

/** A new humanoid skeleton. `newId` gives each joint its id. */
export function humanoidSkeleton(newId: () => string): Skeleton {
  let skeleton: Skeleton = { joints: [] }
  const index = (name: string) => skeleton.joints.findIndex((joint) => joint.name === name)
  for (const [name, parent, position] of placements()) {
    const above = parent === null ? -1 : index(parent)
    skeleton = addJointAt(skeleton, { id: newId(), name, parent: above }, position).skeleton
  }
  const all = skeleton.joints.map((_, joint) => joint)
  skeleton = orientJoints(skeleton, all, { aim: '+y', up: '+z', worldUp: [0, 0, 1] }).skeleton
  skeleton = mirrorSkeletonJoints(skeleton, [index('LeftShoulder'), index('LeftUpLeg')], {
    newId,
  }).skeleton
  return skeleton
}
