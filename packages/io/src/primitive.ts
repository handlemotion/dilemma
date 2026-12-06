import { primitiveShape, type Character, type PrimitiveShape } from '@dilemma/core'
import {
  Bone,
  BoxGeometry,
  Float32BufferAttribute,
  Group,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Uint16BufferAttribute,
} from 'three'
import type { CharacterAssets } from './gltf.ts'

export function createPrimitive(shape: PrimitiveShape, name: string): Character {
  return {
    id: crypto.randomUUID(),
    name,
    source: { uri: `primitive:${shape}` },
    skeleton: {
      joints: [
        {
          id: 'object',
          name: 'Object',
          parent: -1,
          rest: { translation: [0, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ],
    },
  }
}

/** A single rigid skin lets primitives share picking, transforms and baked export with rigs. */
export function primitiveAssets(character: Character): CharacterAssets {
  const shape = primitiveShape(character.source.uri)
  if (!shape || character.skeleton.joints.length !== 1) throw new Error('Invalid primitive source.')
  const geometry = shape === 'cube' ? new BoxGeometry() : new SphereGeometry(0.5, 32, 24)
  geometry.translate(0, 0.5, 0)
  const count = geometry.getAttribute('position').count
  const weights = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) weights[i * 4] = 1
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(count * 4), 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
  const bone = new Bone()
  bone.name = 'Object'
  bone.position.y = 0.5
  bone.updateMatrixWorld()
  const mesh = new SkinnedMesh(
    geometry,
    new MeshStandardMaterial({ color: shape === 'cube' ? 0x9992de : 0x7ba8dd, roughness: 0.65 }),
  )
  mesh.name = character.name
  const root = new Group()
  root.add(mesh, bone)
  mesh.bind(new Skeleton([bone]))
  return { root, bones: [bone] }
}
