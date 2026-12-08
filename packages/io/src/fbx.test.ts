import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { compileClip, compileSkeleton, createPose, solvePose, WORLD_STRIDE } from '@dilemma/solve'
import { Texture, Vector3, type SkinnedMesh } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { fbxToGlb, parseFbx } from './fbx.ts'
import { SOURCE_HASH } from './fbx-wasm.ts'
import type { ImportedCharacter } from './gltf.ts'
import { compareWithThree } from './testing.ts'

const MM = 1e-3
const FIXTURES = path.resolve(import.meta.dirname, '../../../fixtures/ufbx')
const has = (name: string) => existsSync(path.join(FIXTURES, name))
const bytes = (name: string) => {
  const data = readFileSync(path.join(FIXTURES, name))
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
}

/** Node can't decode images, and these tests only need skeletons and skinning. */
function blankTextures(loader: GLTFLoader) {
  loader.register(() => ({
    name: 'BLANK_TEXTURES',
    loadTexture: () => Promise.resolve(new Texture()),
  }))
  return loader
}

async function importFbx(name: string, skipAnimations = false) {
  return parseFbx(bytes(name), name, '', { id: name, skipAnimations })
}

/** The converted file as three.js loads it, to play its animation as the reference. */
async function reference(name: string) {
  const gltf = await blankTextures(new GLTFLoader()).parseAsync(await fbxToGlb(bytes(name)), '')
  return { root: gltf.scene, animations: gltf.animations }
}

/** World positions of every skinned vertex, posed by Dilemma's solve at `frame` of a clip. */
function posedVertices(imported: ImportedCharacter, clipIndex: number | null, frame: number) {
  const skeleton = compileSkeleton(imported.character.skeleton)
  const pose = createPose(skeleton)
  const clip = clipIndex === null ? null : imported.clips[clipIndex]!
  solvePose(skeleton, clip ? compileClip(clip, skeleton.count) : null, frame, pose)
  imported.assets.bones.forEach((bone, i) => {
    bone.matrixAutoUpdate = false
    bone.matrixWorldAutoUpdate = false
    bone.matrixWorld.fromArray(pose.world, i * WORLD_STRIDE)
  })
  imported.assets.root.updateMatrixWorld(true)
  const out: Vector3[] = []
  imported.assets.root.traverse((object) => {
    const mesh = object as SkinnedMesh
    if (!mesh.isSkinnedMesh) return
    // getVertexPosition applies the skin on a SkinnedMesh.
    for (let v = 0; v < mesh.geometry.attributes['position']!.count; v++)
      out.push(mesh.getVertexPosition(v, new Vector3()).applyMatrix4(mesh.matrixWorld))
  })
  return out
}

function readObj(name: string): Vector3[] {
  return readFileSync(path.join(FIXTURES, name), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('v '))
    .map((line) => {
      const [x, y, z] = line.slice(2).trim().split(/\s+/).map(Number)
      return new Vector3(x, y, z)
    })
}

/** The largest distance from a reference point to the nearest of ours. */
function farthest(expected: Vector3[], ours: Vector3[]): number {
  let worst = 0
  for (const point of expected) {
    let nearest = Infinity
    for (const candidate of ours) nearest = Math.min(nearest, point.distanceToSquared(candidate))
    worst = Math.max(worst, Math.sqrt(nearest))
  }
  return worst
}

describe('FBX import', () => {
  it('runs a converter built from the C sources in packages/io/fbx', () => {
    const hash = createHash('sha256')
    for (const file of ['convert.c', 'ufbx.c', 'ufbx.h'])
      hash.update(readFileSync(path.resolve(import.meta.dirname, '../fbx', file)))
    // If this fails, rebuild with `pnpm --filter @dilemma/io build:fbx`.
    expect(SOURCE_HASH).toBe(hash.digest('hex'))
  })

  it('says why a file is not FBX', async () => {
    await expect(fbxToGlb(new TextEncoder().encode('not an fbx file').buffer)).rejects.toThrow(
      /Could not read this FBX file/,
    )
  })

  it.skipIf(!has('blender_279_sausage_7400_binary.fbx') || !has('blender_279_sausage_spin_15.obj'))(
    'deforms the mesh the way Blender did, in the bind pose and at frame 15 of a take',
    async () => {
      const imported = await importFbx('blender_279_sausage_7400_binary.fbx')
      expect(imported.character.skeleton.joints.map((j) => j.name)).toEqual([
        'Bottom',
        'Middle',
        'Top',
        'Top_end',
      ])
      const clip = (name: string) => imported.clips.findIndex((c) => c.name === name)
      expect(imported.clips[clip('Skeleton|Spin')]).toMatchObject({ fps: 24, start: 0, end: 19 })
      const base = posedVertices(imported, clip('Skeleton|Base'), 0)
      expect(farthest(readObj('blender_279_sausage_base_0.obj'), base)).toBeLessThan(MM / 10)
      const spin = posedVertices(imported, clip('Skeleton|Spin'), 15)
      expect(farthest(readObj('blender_279_sausage_spin_15.obj'), spin)).toBeLessThan(MM / 10)
    },
  )

  for (const name of [
    'blender_279_sausage_7400_binary.fbx',
    'maya_game_sausage_7500_binary_wiggle.fbx',
    'max_transformed_skin_7500_binary.fbx',
  ]) {
    it.skipIf(!has(name))(
      `bakes ${name} so the solve matches the file at every frame`,
      async () => {
        const divergence = compareWithThree(await importFbx(name), await reference(name))
        expect(divergence.joint).toBeLessThan(MM / 10)
        expect(divergence.vertex).toBeLessThan(MM / 10)
      },
    )
  }

  it.skipIf(!has('maya_game_sausage_7500_binary_wiggle.fbx'))(
    'converts centimeters to meters',
    async () => {
      const imported = await importFbx('maya_game_sausage_7500_binary_wiggle.fbx')
      const heights = posedVertices(imported, null, 0).map((p) => p.y)
      // The sausage is about 3.3 cm tall in Maya.
      expect(Math.max(...heights) - Math.min(...heights)).toBeCloseTo(0.033, 3)
    },
  )

  it.skipIf(!has('maya_character_7500_binary.fbx') || !has('maya_character_6100_ascii.fbx'))(
    'reads a skeleton with no mesh, the same from binary FBX 7.5 and ASCII FBX 6.1',
    async () => {
      const binary = await importFbx('maya_character_7500_binary.fbx', true)
      const ascii = await importFbx('maya_character_6100_ascii.fbx', true)
      const joints = binary.character.skeleton.joints
      expect(joints.length).toBeGreaterThan(20)
      expect(ascii.character.skeleton.joints.map((j) => [j.name, j.parent])).toEqual(
        joints.map((j) => [j.name, j.parent]),
      )
      ascii.character.skeleton.joints.forEach((joint, i) => {
        joint.rest.translation.forEach((value, axis) =>
          expect(value).toBeCloseTo(joints[i]!.rest.translation[axis]!, 5),
        )
      })
    },
  )

  it.skipIf(!has('maya_blend_shape_cube_7700_binary.fbx'))(
    'keeps blend shapes, and poses a mesh with no bones by its own node',
    async () => {
      const imported = await importFbx('maya_blend_shape_cube_7700_binary.fbx')
      expect(imported.character.skeleton.joints.map((j) => j.name)).toEqual(['pCube1'])
      let names: unknown
      imported.assets.root.traverse((object) => {
        const mesh = object as SkinnedMesh
        if (mesh.isSkinnedMesh) names = Object.keys(mesh.morphTargetDictionary ?? {})
      })
      expect(names).toEqual(['Squish.TopH', 'Squish.TopV'])
    },
  )

  it.skipIf(!has('blender_340_mirrored_normals_7400_binary.fbx'))(
    'keeps faces facing out on a mirrored mesh',
    async () => {
      const imported = await importFbx('blender_340_mirrored_normals_7400_binary.fbx')
      let faces = 0
      let outward = 0
      imported.assets.root.traverse((object) => {
        const mesh = object as SkinnedMesh
        if (!mesh.isSkinnedMesh) return
        const position = mesh.geometry.attributes['position']!
        const normal = mesh.geometry.attributes['normal']!
        const index = mesh.geometry.index!
        const [a, b, c, n] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()]
        for (let i = 0; i < index.count; i += 3) {
          const [ia, ib, ic] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)]
          a.fromBufferAttribute(position, ia)
          b.fromBufferAttribute(position, ib).sub(a)
          c.fromBufferAttribute(position, ic).sub(a)
          n.fromBufferAttribute(normal, ia)
            .add(new Vector3().fromBufferAttribute(normal, ib))
            .add(new Vector3().fromBufferAttribute(normal, ic))
          faces++
          if (b.cross(c).dot(n) > 0) outward++
        }
      })
      expect(faces).toBeGreaterThan(0)
      expect(outward).toBe(faces)
    },
  )

  it.skipIf(!has('maya_game_sausage_7500_binary_wiggle.fbx'))('is deterministic', async () => {
    const name = 'maya_game_sausage_7500_binary_wiggle.fbx'
    const [a, b] = await Promise.all([fbxToGlb(bytes(name)), fbxToGlb(bytes(name))])
    expect(new Uint8Array(a)).toEqual(new Uint8Array(b))
  })
})
