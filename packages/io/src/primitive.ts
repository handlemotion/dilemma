import { primitiveShape, type Character, type PrimitiveShape, type Transform } from '@dilemma/core'
import {
  Bone,
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  Float32BufferAttribute,
  Group,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Uint16BufferAttribute,
} from 'three'
import type { CharacterAssets } from './gltf.ts'

const RESTS: Record<PrimitiveShape, Transform> = {
  cube: { translation: [0, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  sphere: { translation: [0, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  // Back from the origin at about eye height, looking down -Z at it.
  camera: { translation: [0, 1.5, 6], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
}

export function createPrimitive(
  shape: PrimitiveShape,
  name: string,
  rest: Transform = RESTS[shape],
): Character {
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
          rest: {
            translation: [...rest.translation],
            rotation: [...rest.rotation],
            scale: [...rest.scale],
          },
        },
      ],
    },
  }
}

/**
 * The tip of a camera's view cone, opening down -Z from the pivot at the lens. The viewport draws
 * the camera as lines; this surface is never drawn and is only there to be clicked, so it stays
 * short and doesn't catch clicks meant for what the camera looks at.
 */
function cameraGeometry(): BufferGeometry {
  const depth = 0.3
  return new ConeGeometry(depth * 0.3, depth, 4)
    .rotateY(Math.PI / 4)
    .rotateX(Math.PI / 2)
    .translate(0, 0, -depth / 2)
    .scale(16 / 9, 1, 1)
}

/** A single rigid skin lets primitives share picking, transforms and baked export with rigs. */
export function primitiveAssets(character: Character): CharacterAssets {
  const shape = primitiveShape(character.source.uri)
  if (!shape || character.skeleton.joints.length !== 1) throw new Error('Invalid primitive source.')
  const camera = shape === 'camera'
  const geometry = camera
    ? cameraGeometry()
    : (shape === 'cube' ? new BoxGeometry() : new SphereGeometry(0.5, 32, 24)).translate(0, 0.5, 0)
  const count = geometry.getAttribute('position').count
  const weights = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) weights[i * 4] = 1
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(count * 4), 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
  const bone = new Bone()
  bone.name = 'Object'
  if (!camera) bone.position.y = 0.5
  bone.updateMatrixWorld()
  const mesh = new SkinnedMesh(
    geometry,
    new MeshStandardMaterial(camera ? { visible: false } : { color: 0xb6b6b6, roughness: 0.85 }),
  )
  mesh.name = character.name
  const root = new Group()
  root.add(mesh, bone)
  mesh.bind(new Skeleton([bone]))
  return { root, bones: [bone] }
}
