import { isAuthoredSkeleton, type Character } from '@dilemma/core'
import { Bone, Group } from 'three'
import type { CharacterAssets } from './gltf.ts'

/**
 * Bones for a skeleton made in Dilemma, one per joint in joint order, nested as the joints
 * are and placed at rest. There is no mesh: the viewport draws the joints, and export writes
 * the bones and their animation.
 */
export function skeletonAssets(character: Character): CharacterAssets {
  if (!isAuthoredSkeleton(character)) throw new Error('Not a skeleton made in Dilemma.')
  const root = new Group()
  root.name = character.name
  const bones = character.skeleton.joints.map(({ name, rest }) => {
    const bone = new Bone()
    bone.name = name
    // Export finds a skeleton's bones by this mark, as it does a mesh-less file's.
    bone.userData['dilemmaJoint'] = true
    bone.position.fromArray(rest.translation)
    bone.quaternion.fromArray(rest.rotation)
    bone.scale.fromArray(rest.scale)
    return bone
  })
  character.skeleton.joints.forEach(({ parent }, index) => {
    ;(parent < 0 ? root : bones[parent]!).add(bones[index]!)
  })
  root.updateMatrixWorld(true)
  return { root, bones }
}
