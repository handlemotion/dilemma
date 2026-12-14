import { MeshBVH, StaticGeometryGenerator } from 'three-mesh-bvh'
import { solveWasm, type SolveWasm } from '@dilemma/solve'
import {
  BufferGeometry,
  DoubleSide,
  BufferAttribute,
  Matrix4,
  Vector3,
  type Object3D,
  type Ray,
  type SkinnedMesh,
} from 'three'

/** A mesh skinned by the Rust solve: its bone matrices and the positions it writes, in wasm memory. */
interface WasmSkin {
  wasm: SolveWasm
  positions: Float32Array
  skinIndex: Uint16Array
  skinWeight: Float32Array
  bones: Float64Array
  after: Float64Array
  out: Float32Array
}

interface Posed {
  generator: StaticGeometryGenerator | null
  skin: WasmSkin | null
  geometry: BufferGeometry
  bvh: MeshBVH
}

const scratch = new Matrix4()

export interface MeshHit {
  /** Joint index: the bone that weighs most on the vertex nearest the hit. */
  joint: number
  distance: number
}

/**
 * Picks a joint by clicking the skinned mesh. The mesh is posed into a static copy with
 * three-mesh-bvh, which is refit rather than rebuilt on later picks, and the bone that
 * weighs most on the nearest vertex of the hit triangle is the joint.
 */
export class MeshPicker {
  private posed = new Map<SkinnedMesh, Posed>()
  private meshes: SkinnedMesh[] = []
  private boneIndex = new Map<Object3D, number>()

  constructor(root: Object3D, bones: Object3D[]) {
    root.traverse((o) => {
      if ((o as SkinnedMesh).isSkinnedMesh) this.meshes.push(o as SkinnedMesh)
    })
    bones.forEach((bone, i) => this.boneIndex.set(bone, i))
  }

  pick(ray: Ray): MeshHit | null {
    let best: MeshHit | null = null
    for (const mesh of this.meshes) {
      if (!mesh.visible) continue
      const posed = this.pose(mesh)
      const hit = posed.bvh.raycastFirst(ray, DoubleSide)
      if (!hit?.face || (best && hit.distance >= best.distance)) continue
      const joint = this.heaviestBone(mesh, posed.geometry, hit.point, hit.face)
      if (joint !== null) best = { joint, distance: hit.distance }
    }
    return best
  }

  dispose(): void {
    for (const { geometry } of this.posed.values()) geometry.dispose()
    this.posed.clear()
  }

  private pose(mesh: SkinnedMesh): Posed {
    // The generator tells a new pose by the skeleton's bone matrices, which only change
    // once the skeleton is updated: normally at render, so here first.
    mesh.skeleton.update()
    let posed = this.posed.get(mesh)
    if (!posed) {
      const skin = wasmSkin(mesh)
      if (skin) {
        const geometry = new BufferGeometry()
        geometry.setAttribute('position', new BufferAttribute(skin.out, 3))
        if (mesh.geometry.index) geometry.index = mesh.geometry.index.clone()
        skinOnWasm(mesh, skin)
        posed = { generator: null, skin, geometry, bvh: new MeshBVH(geometry) }
        this.posed.set(mesh, posed)
        return posed
      }
      const generator = new StaticGeometryGenerator(mesh)
      generator.applyWorldTransforms = true
      const geometry = generator.generate()
      posed = { generator, skin: null, geometry, bvh: new MeshBVH(geometry) }
      this.posed.set(mesh, posed)
    } else {
      if (posed.skin) skinOnWasm(mesh, posed.skin)
      else posed.generator!.generate(posed.geometry)
      posed.bvh.refit()
    }
    return posed
  }

  private heaviestBone(
    mesh: SkinnedMesh,
    posed: BufferGeometry,
    point: Vector3,
    face: { a: number; b: number; c: number },
  ): number | null {
    const positions = posed.attributes['position']!
    const v = new Vector3()
    let nearest = face.a
    let nearestDistance = Infinity
    for (const index of [face.a, face.b, face.c]) {
      const d = v.fromBufferAttribute(positions, index).distanceToSquared(point)
      if (d < nearestDistance) {
        nearestDistance = d
        nearest = index
      }
    }
    const skinIndex = mesh.geometry.attributes['skinIndex']
    const skinWeight = mesh.geometry.attributes['skinWeight']
    if (!skinIndex || !skinWeight) return null
    let bone = -1
    let weight = -1
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(nearest, k)
      if (w > weight) {
        weight = w
        bone = skinIndex.getComponent(nearest, k)
      }
    }
    const object = mesh.skeleton.bones[bone]
    return object ? (this.boneIndex.get(object) ?? null) : null
  }
}

/**
 * Copies of a mesh's bind pose in wasm memory, or null when the Rust solve is off or the mesh
 * needs what it does not do (morph targets, a mirrored world matrix, a missing skin).
 */
function wasmSkin(mesh: SkinnedMesh): WasmSkin | null {
  const wasm = solveWasm()
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes
  if (!wasm || !position || !skinIndex || !skinWeight) return null
  if (mesh.morphTargetInfluences?.length || mesh.matrixWorld.determinant() < 0) return null
  const count = position.count
  const positions = wasm.arena.f32(count * 3)
  const indices = wasm.arena.copy(new Uint16Array(count * 4))
  const weights = wasm.arena.f32(count * 4)
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) positions[i * 3 + k] = position.getComponent(i, k)
    for (let k = 0; k < 4; k++) {
      indices[i * 4 + k] = skinIndex.getComponent(i, k)
      weights[i * 4 + k] = skinWeight.getComponent(i, k)
    }
  }
  return {
    wasm,
    positions,
    skinIndex: indices,
    skinWeight: weights,
    bones: wasm.arena.f64(mesh.skeleton.bones.length * 16),
    after: wasm.arena.f64(16),
    out: wasm.arena.f32(count * 3),
  }
}

/** Skins the whole mesh in Rust into `skin.out`, in world space. */
function skinOnWasm(mesh: SkinnedMesh, skin: WasmSkin): void {
  const { bones, boneInverses } = mesh.skeleton
  for (let i = 0; i < bones.length; i++) {
    scratch
      .multiplyMatrices(bones[i]!.matrixWorld, boneInverses[i]!)
      .multiply(mesh.bindMatrix)
      .toArray(skin.bones, i * 16)
  }
  scratch.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse).toArray(skin.after)
  skin.wasm.skinPositions(
    skin.positions,
    skin.skinIndex,
    skin.skinWeight,
    skin.bones,
    skin.after,
    skin.out,
  )
}
