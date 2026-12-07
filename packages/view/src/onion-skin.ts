import { WORLD_STRIDE } from '@dilemma/solve'
import {
  Bone,
  Color,
  Group,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Skeleton,
  SkinnedMesh,
  type Material,
  type Object3D,
} from 'three'

/** A character's solved pose at a frame before or after the playhead, to draw as a ghost. */
export interface OnionSkin {
  characterId: string
  /** World matrices, `WORLD_STRIDE` floats per joint, as the solve writes them. */
  world: Float64Array
  side: 'past' | 'future'
  /** 1 for the ghost nearest the playhead on its side, counting out. */
  distance: number
}

/** The meshes and joints of a character, in joint order. */
interface Body {
  root: Object3D
  bones: readonly Object3D[]
}

interface Ghost {
  group: Group
  bones: Bone[]
  material: MeshLambertMaterial
  /** Each ghost mesh beside the mesh it copies, to follow where that mesh sits. */
  parts: { source: SkinnedMesh; skeleton: Skeleton; meshes: SkinnedMesh[] }[]
}

const TINTS = { past: new Color('#e07f86'), future: new Color('#62bd9c') }
/** The nearest ghost's opacity, and what each step further out keeps of it. */
const NEAREST = 0.4
const FALLOFF = 0.6
/**
 * How far back along the view ray a ghost is drawn, as a fraction of its distance. Neighboring
 * frames nearly meet the live mesh, so without this they would show through it in patches; set
 * back, a ghost shows only where it stands clear of the live pose, and keeps its outline.
 */
const SET_BACK = 0.03

function setBack(material: Material): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      mvPosition.xyz *= ${(1 + SET_BACK).toFixed(3)};
      gl_Position = projectionMatrix * mvPosition;`,
    )
  }
}
/** Ghosts draw after the scene's own meshes and before every overlay. */
const RENDER_ORDER = -1000

/**
 * Ghosts of characters' meshes, each posed from a solved pose it is handed. Every ghost draws
 * its nearest surface only, so a ghost reads as one translucent shape and not as layers.
 * Holds render resources only: the poses come in with each `set`.
 */
export class OnionSkins {
  readonly group = new Group()
  /** Writes a ghost's depth first, so only its front surface takes the tint. */
  private depth = new MeshBasicMaterial({ colorWrite: false, transparent: true })
  private bodies = new Map<string, { body: Body; ghosts: Ghost[] }>()

  constructor() {
    this.depth.allowOverride = false
    setBack(this.depth)
  }

  set(skins: readonly OnionSkin[], bodyOf: (characterId: string) => Body | undefined): void {
    // A character that left the viewport, or came back with new meshes, lets its ghosts go.
    for (const [id, { body, ghosts }] of this.bodies) {
      if (bodyOf(id)?.root === body.root) continue
      ghosts.forEach((ghost) => this.drop(ghost))
      this.bodies.delete(id)
    }
    const used = new Map<string, number>()
    for (const skin of skins) {
      const body = bodyOf(skin.characterId)
      if (!body) continue
      const index = used.get(skin.characterId) ?? 0
      used.set(skin.characterId, index + 1)
      const ghost = this.ghost(skin.characterId, body, index)
      for (let joint = 0; joint < ghost.bones.length; joint++) {
        const bone = ghost.bones[joint]!
        bone.matrixWorld.fromArray(skin.world, joint * WORLD_STRIDE)
      }
      ghost.material.color.copy(TINTS[skin.side])
      ghost.material.opacity = NEAREST * FALLOFF ** (skin.distance - 1)
      ghost.group.visible = true
    }
    for (const [id, { ghosts }] of this.bodies) {
      ghosts.forEach((ghost, index) => (ghost.group.visible = index < (used.get(id) ?? 0)))
    }
  }

  /** Put each ghost where its mesh is, before a draw. */
  update(): void {
    for (const { ghosts } of this.bodies.values()) {
      for (const ghost of ghosts) {
        if (!ghost.group.visible) continue
        for (const { source, meshes } of ghost.parts)
          for (const mesh of meshes) mesh.matrixWorld.copy(source.matrixWorld)
      }
    }
  }

  dispose(): void {
    for (const { ghosts } of this.bodies.values()) ghosts.forEach((ghost) => this.drop(ghost))
    this.bodies.clear()
    this.depth.dispose()
  }

  private ghost(id: string, body: Body, index: number): Ghost {
    let entry = this.bodies.get(id)
    if (entry?.body.root !== body.root) {
      entry?.ghosts.forEach((ghost) => this.drop(ghost))
      entry = { body, ghosts: [] }
      this.bodies.set(id, entry)
    }
    return (entry.ghosts[index] ??= this.build(body, index))
  }

  private build({ root, bones }: Body, index: number): Ghost {
    const group = new Group()
    const ghostBones = bones.map(() => {
      const bone = new Bone()
      bone.matrixAutoUpdate = false
      bone.matrixWorldAutoUpdate = false
      return bone
    })
    const material = new MeshLambertMaterial({ transparent: true, depthWrite: false })
    material.allowOverride = false
    setBack(material)
    const parts: Ghost['parts'] = []
    root.traverse((object) => {
      const source = object as SkinnedMesh
      if (!source.isSkinnedMesh || !(source.material as Material).visible) return
      const skeleton = new Skeleton(
        source.skeleton.bones.map((bone) => ghostBones[bones.indexOf(bone)] ?? new Bone()),
        source.skeleton.boneInverses,
      )
      // The depth pass of every ghost comes before its color, and nearer slots after further.
      const meshes = [this.depth, material].map((pass, step) => {
        const mesh = new SkinnedMesh(source.geometry, pass)
        mesh.bindMode = source.bindMode
        mesh.bind(skeleton, source.bindMatrix)
        mesh.matrixAutoUpdate = false
        mesh.matrixWorldAutoUpdate = false
        mesh.frustumCulled = false
        mesh.renderOrder = RENDER_ORDER - index * 2 + step
        group.add(mesh)
        return mesh
      })
      parts.push({ source, skeleton, meshes })
    })
    this.group.add(group)
    return { group, bones: ghostBones, material, parts }
  }

  private drop(ghost: Ghost): void {
    this.group.remove(ghost.group)
    ghost.material.dispose()
    for (const { skeleton } of ghost.parts) skeleton.dispose()
  }
}
