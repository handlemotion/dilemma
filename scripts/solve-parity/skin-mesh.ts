import {
  Bone,
  BufferGeometry,
  Euler,
  Float32BufferAttribute,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
} from 'three'

/**
 * A skinned sheet of `side` x `side` vertices bent over a chain of `boneCount` bones, four
 * weights per vertex, with a bind matrix and a mesh transform that are not the identity.
 */
export function skinnedSheet(side: number, boneCount = 70) {
  let s = 7
  const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const count = side * side
  const position: number[] = []
  const skinIndex: number[] = []
  const skinWeight: number[] = []
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      position.push((x / side - 0.5) * 2, (y / side) * 1.8, Math.sin(x * 0.3) * 0.05)
      const b = Math.min(boneCount - 4, Math.floor((y / side) * (boneCount - 3)))
      const w = [random() + 0.1, random(), random() * 0.5, random() * 0.2]
      const total = w[0]! + w[1]! + w[2]! + w[3]!
      for (let k = 0; k < 4; k++) {
        skinIndex.push(b + k)
        skinWeight.push(w[k]! / total)
      }
    }
  }
  const index: number[] = []
  for (let y = 0; y < side - 1; y++) {
    for (let x = 0; x < side - 1; x++) {
      const a = y * side + x
      index.push(a, a + 1, a + side, a + 1, a + side + 1, a + side)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndex, 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(skinWeight, 4))
  geometry.setIndex(index)
  const bones = Array.from({ length: boneCount }, (_, i) => {
    const bone = new Bone()
    bone.position.y = i ? 1.8 / boneCount : 0
    return bone
  })
  bones.forEach((bone, i) => i && bones[i - 1]!.add(bone))
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial())
  mesh.position.set(0.3, -0.2, 0.1)
  mesh.rotation.set(0.1, 0.4, -0.2)
  mesh.scale.setScalar(1.5)
  mesh.add(bones[0]!)
  mesh.updateMatrixWorld(true)
  mesh.bind(new Skeleton(bones), mesh.matrixWorld.clone().multiply(mesh.matrixWorld))
  /** Bends the chain; a different `t` is a different pose. */
  const pose = (t: number) => {
    bones.forEach((bone, i) => {
      bone.rotation.copy(new Euler(Math.sin(t + i * 0.7) * 0.15, 0, Math.cos(t * 1.3 + i) * 0.1))
    })
    mesh.updateMatrixWorld(true)
  }
  pose(0)
  return { mesh, bones, pose, count }
}
